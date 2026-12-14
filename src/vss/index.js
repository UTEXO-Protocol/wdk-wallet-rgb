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

// VSS (Versioned Storage Service) backup of the wallet's state: rgb-lib's encrypted backup archive, encrypted again
// and stored on a VSS server (lightningdevkit vss-server API). rgb-lib master has no VSS: the client is JavaScript,
// with the storage format of rgb-lib-wasm and the React Native SDK.
//
// Every secret comes from the 64-byte BIP-39 seed, so a backup restores with the seed (or its phrase) alone, and a
// wallet opened from a seed has VSS too:
// - signing key: HMAC-SHA256("utexo-vss-signing-key-v1", seed). It authenticates to the server and keys the VSS layer
//   encryption;
// - archive password: hex(HMAC-SHA256("utexo-vss-backup-password-v1", seed)). A separate domain, so the server key
//   alone does not open the archive.
// The web and React Native SDKs still derive theirs from the phrase; they are to move to these.

import fs from 'fs'
import { join } from 'path'

import { ValueError } from '@tetherto/wdk-wallet'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'

import { VssBackupClient } from './client.js'
import { fromHex, randomBytes, toHex } from './crypto.js'
import { VssError } from './errors.js'
import { parseVssState } from './state.js'

export { VssError } from './errors.js'
export { restoredVssState, uploadBackup } from './state.js'

const SIGNING_KEY_DOMAIN = 'utexo-vss-signing-key-v1'
const BACKUP_PASSWORD_DOMAIN = 'utexo-vss-backup-password-v1'

/** The file of the VSS state, in the wallet directory. */
export const VSS_STATE_FILE = 'wdk-vss-state.json'

/**
 * The VSS backup configuration.
 *
 * @typedef {Object} RgbVssConfig
 * @property {string} url - The VSS server's url (`http://` or `https://`), e.g. `https://vss.example.com/vss`.
 * @property {string} [storeId] - The store id (default: `wallet_<masterFingerprint>_<network>_taproot_wdk`).
 * @property {string} [signingKey] - The signing key, 64 hex characters (default: derived from the seed).
 * @property {import('./client.js').VssTransport} [transport] - Sends the requests (default: `fetch`).
 */

/**
 * @typedef {Object} VssSecrets
 * @property {Uint8Array} signingKey - The 32-byte signing key.
 * @property {string} password - The password of rgb-lib's backup archive.
 */

/**
 * Checks the `vss` option of the wallet configuration.
 *
 * @param {RgbVssConfig | null | undefined} vss - The option.
 * @returns {Readonly<RgbVssConfig> | null} The configuration, or null when VSS is off.
 * @throws {ValueError} If the option is not valid.
 */
export function vssSettings (vss) {
  if (vss === undefined || vss === null) return null
  if (typeof vss !== 'object') throw new ValueError('vss must be an object: { url, storeId?, signingKey? }.')
  const { url, storeId, signingKey, transport } = vss
  if (typeof url !== 'string' || !/^https?:\/\/[^/\s]+/i.test(url)) {
    throw new ValueError('vss.url must be an http:// or https:// url.')
  }
  if (storeId !== undefined && (typeof storeId !== 'string' || storeId.length === 0)) {
    throw new ValueError('vss.storeId must be a non-empty string.')
  }
  if (signingKey !== undefined && (typeof signingKey !== 'string' || !/^[0-9a-fA-F]{64}$/.test(signingKey))) {
    throw new ValueError('vss.signingKey must be 64 hex characters (32 bytes).')
  }
  if (transport !== undefined && typeof transport !== 'function') {
    throw new ValueError('vss.transport must be a function.')
  }
  return Object.freeze({ url, storeId, signingKey, transport })
}

/**
 * Derives the VSS secrets of a seed.
 *
 * @param {Uint8Array} seed - The 64-byte BIP-39 seed.
 * @returns {VssSecrets} The secrets.
 */
export function deriveVssSecrets (seed) {
  if (!(seed instanceof Uint8Array) || seed.length !== 64) {
    throw new ValueError('The VSS secrets need the 64-byte seed.')
  }
  const encoder = new TextEncoder()
  return {
    signingKey: hmac(sha256, encoder.encode(SIGNING_KEY_DOMAIN), seed),
    password: toHex(hmac(sha256, encoder.encode(BACKUP_PASSWORD_DOMAIN), seed))
  }
}

/** The default store id of a wallet. The React Native SDK uses the same with `_rn`, the web SDK `wallet_<fp>`. */
export function vssStoreId (masterFingerprint, network) {
  return `wallet_${masterFingerprint}_${network}_taproot_wdk`
}

/**
 * Returns the client of a wallet's backup, and the archive password.
 *
 * @param {Readonly<RgbVssConfig> | null} settings - The VSS configuration.
 * @param {VssSecrets | null} secrets - The secrets of the seed.
 * @param {{ masterFingerprint: string, network: string }} wallet - The wallet.
 * @returns {{ client: VssBackupClient, password: string }} The client and the password.
 * @throws {VssError} With code `VSS_DISABLED` if VSS is not configured.
 */
export function vssClientOf (settings, secrets, { masterFingerprint, network }) {
  if (!settings) {
    throw new VssError('VSS_DISABLED', 'VSS backup is off: pass the vss option ({ url }) in the wallet configuration.')
  }
  if (!secrets) {
    throw new VssError('VSS_DISABLED', 'VSS backup needs the seed.')
  }
  const client = new VssBackupClient({
    serverUrl: settings.url,
    storeId: settings.storeId ?? vssStoreId(masterFingerprint, network),
    signingKey: settings.signingKey ? fromHex(settings.signingKey, 32) : secrets.signingKey,
    fingerprint: masterFingerprint,
    network
  }, { transport: settings.transport })
  return { client, password: secrets.password }
}

/** Reads the VSS state of a wallet directory. */
export function readVssState (walletDir) {
  let text = null
  try {
    text = fs.readFileSync(join(walletDir, VSS_STATE_FILE), 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') text = ''
  }
  return parseVssState(text)
}

/** Writes the VSS state of a wallet directory, atomically. */
export function writeVssState (walletDir, state) {
  fs.mkdirSync(walletDir, { recursive: true })
  const file = join(walletDir, VSS_STATE_FILE)
  const temporary = `${file}.${toHex(randomBytes(6))}.tmp`
  fs.writeFileSync(temporary, JSON.stringify(state))
  fs.renameSync(temporary, file)
}

/** Removes the VSS state of a wallet directory: the wallet then knows no server version. */
export function forgetVssState (walletDir) {
  fs.rmSync(join(walletDir, VSS_STATE_FILE), { force: true })
}

/** A path for a temporary file in a directory. */
export function temporaryPath (dir, name) {
  return join(dir, `.${name}-${toHex(randomBytes(8))}.tmp`)
}

/** True if an rgb-lib error says that a backup archive does not open (wrong password, damaged, other wallet). */
export function isBackupRejection (error) {
  return /RgbLib\((WrongPassword|UnsupportedBackupVersion|InvalidFilePath|FingerprintMismatch)\b/
    .test(String(error?.message ?? error))
}
