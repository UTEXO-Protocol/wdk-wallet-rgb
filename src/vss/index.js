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
import { randomBytes, toHex } from './crypto.js'
import { VssError } from './errors.js'
import { parseVssState } from './state.js'
import { hasRgbLibCode } from '../rgb-wallet.js'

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
 * @property {string} [url] - The VSS server's url (`http://` or `https://`), e.g. `https://vss.example.com/vss`
 *   (default: `DEFAULT_VSS_SERVER_URL`; required on regtest and signet_custom).
 * @property {string} [storeId] - The store id (default: `wallet_<masterFingerprint>_<network>_taproot_wdk`).
 * @property {import('./client.js').VssTransport} [transport] - Sends the requests (default: `fetch`).
 */

/**
 * @typedef {Object} VssSecrets
 * @property {Uint8Array} signingKey - The 32-byte signing key.
 * @property {string} password - The password of rgb-lib's backup archive.
 */

/**
 * The default VSS server: UTEXO's development server, as in the RGB React Native and web SDKs, until a production
 * server exists. Used on every network but regtest and signet_custom, which have none.
 */
export const DEFAULT_VSS_SERVER_URL = 'https://dev.vss-server.mint.utexo.com/vss'

// The networks without a default VSS server: VSS is off on them unless the configuration names a server.
const NO_DEFAULT_VSS = ['regtest', 'signet_custom']

/**
 * Checks the `vss` option of the wallet configuration, and fills in the default server.
 *
 * @param {RgbVssConfig | null | undefined} vss - The option: null turns VSS off, undefined is the default server.
 * @param {string} network - The wallet's network.
 * @returns {Readonly<RgbVssConfig> | null} The configuration, or null when VSS is off.
 * @throws {ValueError} If the option is not valid.
 */
export function vssSettings (vss, network) {
  if (vss === null) return null
  if (vss === undefined) {
    return NO_DEFAULT_VSS.includes(network) ? null : Object.freeze({ url: DEFAULT_VSS_SERVER_URL })
  }
  if (typeof vss !== 'object') throw new ValueError('vss must be an object ({ url?, storeId? }) or null.')
  const { storeId, transport } = vss
  const url = vss.url ?? (NO_DEFAULT_VSS.includes(network) ? undefined : DEFAULT_VSS_SERVER_URL)
  if (typeof url !== 'string' || !/^https?:\/\/[^/\s]+/i.test(url)) {
    throw new ValueError(vss.url === undefined
      ? `vss.url is required on ${network}, which has no default VSS server.`
      : 'vss.url must be an http:// or https:// url.')
  }
  if (storeId !== undefined && (typeof storeId !== 'string' || storeId.length === 0)) {
    throw new ValueError('vss.storeId must be a non-empty string.')
  }
  if ('signingKey' in vss) {
    // The key comes from the seed only, so that the seed alone restores the backup.
    throw new ValueError('vss.signingKey is not supported: the key is derived from the seed.')
  }
  if (transport !== undefined && typeof transport !== 'function') {
    throw new ValueError('vss.transport must be a function.')
  }
  return Object.freeze({ url, storeId, transport })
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
    throw new VssError('VSS_DISABLED', 'VSS backup is off: on regtest and signet_custom pass the vss option ({ url }), ' +
      'and do not pass vss: null.')
  }
  if (!secrets) {
    throw new VssError('VSS_DISABLED', 'VSS backup needs the seed.')
  }
  const client = new VssBackupClient({
    serverUrl: settings.url,
    storeId: settings.storeId ?? vssStoreId(masterFingerprint, network),
    signingKey: secrets.signingKey,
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
  // Synced before the rename, and the directory after it: the state must survive a power loss once written.
  const fd = fs.openSync(temporary, 'w')
  try {
    fs.writeSync(fd, JSON.stringify(state))
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(temporary, file)
  syncDirectory(walletDir)
}

/** Syncs a directory's entries, where the platform allows it. */
export function syncDirectory (dir) {
  let fd
  try {
    fd = fs.openSync(dir, 'r')
    fs.fsyncSync(fd)
  } catch {
    // Some platforms cannot open or sync a directory.
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

/** Removes the VSS state of a wallet directory: the wallet then knows no server version. */
export function forgetVssState (walletDir) {
  fs.rmSync(join(walletDir, VSS_STATE_FILE), { force: true })
}

/** A path for a temporary file in a directory. */
export function temporaryPath (dir, name) {
  return join(dir, `.${name}-${toHex(randomBytes(8))}.tmp`)
}

// The files rgb-lib keeps in a wallet directory that holds no wallet: its lock, and the marker of an interrupted
// restore (rgb-lib cleans that restore up on the next one).
const WALLET_LOCK_FILE = 'wallet.lock'
const WALLET_RESTORE_MARKER = 'restore.in_progress'

/** The suffix of a wallet directory that a VSS restore is replacing. */
export const RESTORING_SUFFIX = '.vss-restoring'

/**
 * Tells whether a directory holds a wallet. rgb-lib restores into a missing or empty directory, one holding only its
 * lock, or one left by an interrupted restore.
 *
 * @param {string} walletDir - The wallet directory.
 * @returns {boolean} True if the directory holds a wallet.
 */
export function holdsWallet (walletDir) {
  if (!fs.existsSync(walletDir)) return false

  const entries = fs.readdirSync(walletDir)

  if (entries.includes(WALLET_RESTORE_MARKER)) return false

  return entries.some((entry) => entry !== WALLET_LOCK_FILE)
}

// A temporary file older than this is left from a stopped process.
const STALE_TEMPORARY_MS = 60 * 60_000

/**
 * Removes the temporary files a stopped process left in a directory: the archives of VSS backups and restores, and
 * unfinished writes of the VSS state. Recent ones are kept, as another wallet may be using them.
 *
 * @param {string} dir - The directory.
 */
export function removeStaleTemporaryFiles (dir) {
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return
  }
  const now = Date.now()
  for (const name of names) {
    if (!/^\.vss-(backup|restore)-[0-9a-f]+\.tmp$/.test(name) && !/^wdk-vss-state\.json\.[0-9a-f]+\.tmp$/.test(name)) continue
    try {
      const file = join(dir, name)
      if (now - fs.statSync(file).mtimeMs > STALE_TEMPORARY_MS) fs.rmSync(file, { force: true })
    } catch {}
  }
}

/** True if an rgb-lib error says that a backup archive does not open (wrong password, damaged, other wallet). */
export function isBackupRejection (error) {
  return hasRgbLibCode(error, 'WrongPassword', 'UnsupportedBackupVersion', 'InvalidFilePath', 'FingerprintMismatch')
}
