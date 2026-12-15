// Copyright 2026 UTEXO
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
'use strict'

// Encryption of the VSS payload, byte for byte as rgb-lib-wasm (`wallet/vss.rs` `encrypt_data` / `decrypt_data`) and
// the React Native SDK:
//
// - key = HKDF-SHA256(salt, IKM = signing key, info = HKDF_INFO), 32 bytes;
// - XChaCha20-Poly1305 over 239-byte plaintext blocks (255 bytes sealed);
// - block nonce = 19-byte nonce ‖ block index (u32 BE) ‖ 1 on the last block.
//
// The plaintext always ends with a (possibly empty) last block, so an empty payload still has one sealed block.

import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import sodium from 'sodium-universal'

export const VSS_BACKUP_VERSION = 1
export const BACKUP_SALT_LENGTH = 32
export const BACKUP_NONCE_LENGTH = 19

const BACKUP_KEY_LENGTH = 32
const TAG_LENGTH = 16
const BLOCK_PLAIN = 239
const BLOCK_SEALED = BLOCK_PLAIN + TAG_LENGTH
const HKDF_INFO = new TextEncoder().encode('rgb-lib-vss-backup-encryption-v1')

export class VssDecryptionError extends Error {
  constructor (message) {
    super(message)
    this.name = 'VssDecryptionError'
  }
}

export function toHex (bytes) {
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

export function fromHex (hex, length) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex) ||
    (length !== undefined && hex.length !== length * 2)) {
    throw new VssDecryptionError('Invalid hex value')
  }
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

/** Random bytes from libsodium. */
export function randomBytes (length) {
  const out = new Uint8Array(length)
  sodium.randombytes_buf(out)
  return out
}

/**
 * New metadata with a random salt and nonce, for one backup.
 *
 * @param {(length: number) => Uint8Array} [random] - The source of random bytes.
 * @returns {{ salt: string, nonce: string, version: number }} The hex salt and nonce, and the format version.
 */
export function newEncryptionMetadata (random = randomBytes) {
  const salt = random(BACKUP_SALT_LENGTH)
  const nonce = random(BACKUP_NONCE_LENGTH)
  if (salt.length !== BACKUP_SALT_LENGTH || nonce.length !== BACKUP_NONCE_LENGTH) {
    throw new Error('Random source returned the wrong length')
  }
  return { salt: toHex(salt), nonce: toHex(nonce), version: VSS_BACKUP_VERSION }
}

function keyAndNonce (signingKey, metadata) {
  const salt = fromHex(metadata.salt, BACKUP_SALT_LENGTH)
  const nonce = fromHex(metadata.nonce, BACKUP_NONCE_LENGTH)
  return { key: hkdf(sha256, signingKey, salt, HKDF_INFO, BACKUP_KEY_LENGTH), nonce }
}

function blockNonce (base, index, last) {
  const nonce = new Uint8Array(24)
  nonce.set(base, 0)
  new DataView(nonce.buffer).setUint32(19, index, false)
  nonce[23] = last ? 1 : 0
  return nonce
}

export function encryptData (data, signingKey, metadata) {
  const { key, nonce } = keyAndNonce(signingKey, metadata)
  const full = Math.floor(data.length / BLOCK_PLAIN)
  const out = new Uint8Array(data.length + (full + 1) * TAG_LENGTH)
  let offset = 0
  try {
    for (let i = 0; i <= full; i++) {
      const last = i === full
      const block = data.subarray(i * BLOCK_PLAIN, last ? data.length : (i + 1) * BLOCK_PLAIN)
      const sealed = out.subarray(offset, offset + block.length + TAG_LENGTH)
      sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(sealed, block, null, null, blockNonce(nonce, i, last), key)
      offset += sealed.length
    }
  } finally {
    sodium.sodium_memzero(key)
  }
  return out
}

export function decryptData (encrypted, signingKey, metadata) {
  const { key, nonce } = keyAndNonce(signingKey, metadata)
  const full = Math.floor(encrypted.length / BLOCK_SEALED)
  const rest = encrypted.length % BLOCK_SEALED
  // encryptData always ends with a shorter block marked last (16 to 254 bytes), so a length that is a multiple of 255
  // was cut at a block boundary.
  if (rest < TAG_LENGTH) {
    sodium.sodium_memzero(key)
    throw new VssDecryptionError('Truncated encrypted payload')
  }
  const out = new Uint8Array(encrypted.length - (full + 1) * TAG_LENGTH)
  let offset = 0
  try {
    for (let i = 0; i <= full; i++) {
      const last = i === full
      const block = encrypted.subarray(i * BLOCK_SEALED, Math.min((i + 1) * BLOCK_SEALED, encrypted.length))
      const plain = out.subarray(offset, offset + block.length - TAG_LENGTH)
      try {
        sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(plain, null, block, null, blockNonce(nonce, i, last), key)
      } catch {
        throw new VssDecryptionError('Decryption failed: wrong signing key or corrupted data')
      }
      offset += plain.length
    }
  } finally {
    sodium.sodium_memzero(key)
  }
  return out
}
