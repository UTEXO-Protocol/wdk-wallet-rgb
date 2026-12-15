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

// The stored backup is one value, as rgb-lib-wasm (`wallet/backup_store.rs` `encode_backup_blob`) and the React
// Native SDK store it:
//
//   version (1 byte) ‖ salt (32) ‖ nonce (19) ‖ ciphertext
//
// The plaintext is fingerprint length (1 byte) ‖ fingerprint ‖ payload, so the fingerprint is authenticated. Here
// the payload is rgb-lib's backup archive.

import {
  BACKUP_NONCE_LENGTH,
  BACKUP_SALT_LENGTH,
  decryptData,
  encryptData,
  fromHex,
  newEncryptionMetadata,
  randomBytes,
  toHex,
  VSS_BACKUP_VERSION,
  VssDecryptionError
} from './crypto.js'
import { VssError } from './errors.js'

/** The largest stored backup. It is held in memory, more than once. */
export const MAX_BACKUP_SIZE = 256 * 1024 * 1024

const HEADER_LENGTH = 1 + BACKUP_SALT_LENGTH + BACKUP_NONCE_LENGTH

function tooLarge () {
  return new VssError('VSS_ERROR', `The backup is larger than ${MAX_BACKUP_SIZE} bytes`)
}

/**
 * Encrypts a backup archive into a stored blob.
 *
 * @returns {{ id: string, bytes: Uint8Array }} The blob; `id` (its random salt) tells our own upload from any other.
 */
export function encodeBackupBlob (payload, fingerprint, signingKey, random = randomBytes) {
  if (payload.length > MAX_BACKUP_SIZE) throw tooLarge()
  const name = new TextEncoder().encode(fingerprint)
  const plain = new Uint8Array(1 + name.length + payload.length)
  plain[0] = name.length
  plain.set(name, 1)
  plain.set(payload, 1 + name.length)
  const metadata = newEncryptionMetadata(random)
  const encrypted = encryptData(plain, signingKey, metadata)
  const bytes = new Uint8Array(HEADER_LENGTH + encrypted.length)
  if (bytes.length > MAX_BACKUP_SIZE) throw tooLarge()
  bytes[0] = VSS_BACKUP_VERSION
  bytes.set(fromHex(metadata.salt), 1)
  bytes.set(fromHex(metadata.nonce), 1 + BACKUP_SALT_LENGTH)
  bytes.set(encrypted, HEADER_LENGTH)
  return { id: metadata.salt, bytes }
}

/** The `id` of a stored blob; `undefined` when it is not in this format. */
export function backupBlobId (blob) {
  if (blob.length < HEADER_LENGTH || blob[0] !== VSS_BACKUP_VERSION) return undefined
  return toHex(blob.subarray(1, 1 + BACKUP_SALT_LENGTH))
}

/** Decrypts a blob and checks that it belongs to the wallet `fingerprint`; returns the archive. */
export function decodeBackupBlob (blob, fingerprint, signingKey) {
  if (blob.length < HEADER_LENGTH) throw new VssError('INVALID_BACKUP', 'The VSS backup is truncated')
  if (blob[0] !== VSS_BACKUP_VERSION) {
    throw new VssError('INVALID_BACKUP', `Unsupported VSS backup version ${blob[0]}`)
  }
  let plain
  try {
    plain = decryptData(blob.subarray(HEADER_LENGTH), signingKey, {
      salt: toHex(blob.subarray(1, 1 + BACKUP_SALT_LENGTH)),
      nonce: toHex(blob.subarray(1 + BACKUP_SALT_LENGTH, HEADER_LENGTH)),
      version: VSS_BACKUP_VERSION
    })
  } catch (error) {
    throw new VssError('INVALID_BACKUP',
      error instanceof VssDecryptionError ? error.message : 'Backup decryption failed', error)
  }
  const end = 1 + (plain[0] ?? 0)
  if (plain.length < end) throw new VssError('INVALID_BACKUP', 'The VSS backup is truncated')
  const expected = new TextEncoder().encode(fingerprint)
  const stored = plain.subarray(1, end)
  if (stored.length !== expected.length || !stored.every((byte, i) => byte === expected[i])) {
    throw new VssError('INVALID_BACKUP', 'The VSS backup belongs to a different wallet')
  }
  return plain.slice(end)
}
