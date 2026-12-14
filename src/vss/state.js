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

// What a wallet knows about its VSS backup, and the upload that relies on it (as the React Native SDK).
//
// The state is kept in the wallet directory, so a new wallet (or one whose directory was deleted) has no known version
// and can never replace a server copy it has not restored. Every restore replaces the state that came inside the
// archive: a VSS restore sets the version it downloaded, a local file restore sets none.

import { encodeBackupBlob } from './blob.js'
import { VssError } from './errors.js'

/**
 * @typedef {Object} VssTargetState
 * @property {number} [version] - The server version this wallet last uploaded or restored.
 * @property {string[]} attempts - The ids of uploads whose result is unknown, saved before each is sent. A stored
 *   backup with one of them is our own, so a lost response does not turn into a conflict with ourselves.
 */

/**
 * @typedef {Object} VssState
 * @property {boolean} pending - An upload was started and has not completed, or the wallet changed since its last one.
 * @property {number} revision - Counts the marks of a due upload: an upload clears `pending` only if none came after
 *   its archive was made.
 * @property {string | null} lastError - The error of the last failed upload; null after one that succeeded.
 * @property {Record<string, VssTargetState>} targets - By `VssBackupClient.target`: server, store, key owner and key.
 */

/** Dropping the oldest can only lead to a conflict, never to an overwrite. */
const MAX_ATTEMPTS = 16
const HEX_32 = /^[0-9a-f]{64}$/

/**
 * Parses a stored state. `null` is a wallet that never used VSS. A damaged state is read as one with no known version
 * and a backup due: an upload then only creates a backup, and conflicts with an existing one.
 *
 * @param {string | null} text - The stored state.
 * @returns {VssState} The state.
 */
export function parseVssState (text) {
  if (text === null) return { pending: false, revision: 0, lastError: null, targets: {} }
  const damaged = { pending: true, revision: 0, lastError: null, targets: {} }
  try {
    const value = JSON.parse(text)
    if (typeof value?.pending !== 'boolean' || typeof value.targets !== 'object' || value.targets === null ||
      (value.revision !== undefined && (!Number.isSafeInteger(value.revision) || value.revision < 0)) ||
      (value.lastError !== undefined && value.lastError !== null && typeof value.lastError !== 'string')) {
      return damaged
    }
    const targets = {}
    for (const [target, entry] of Object.entries(value.targets)) {
      const { version, attempts } = entry ?? {}
      if (!HEX_32.test(target) ||
        (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) ||
        !Array.isArray(attempts) ||
        !attempts.every((id) => typeof id === 'string' && HEX_32.test(id))) {
        return damaged
      }
      targets[target] = { version, attempts }
    }
    return { pending: value.pending, revision: value.revision ?? 0, lastError: value.lastError ?? null, targets }
  } catch {
    return damaged
  }
}

/** The state of a wallet just restored from `target` at `version`. */
export function restoredVssState (target, version) {
  return { pending: false, revision: 0, lastError: null, targets: { [target]: { version, attempts: [] } } }
}

function conflict (known, cause) {
  return new VssError('VSS_VERSION_CONFLICT', known === undefined
    ? 'The VSS server already has a backup that this wallet has not restored'
    : `The VSS backup changed since this wallet last uploaded or restored it (version ${known})`, cause)
}

/**
 * Uploads `archive` over the version this wallet knows, never over one it only read from the server. `save` must
 * store the state durably: the upload is not sent unless it resolves. Returns the state to save afterwards; if that
 * save is lost, the next upload finds this one by its id.
 *
 * @param {import('./client.js').VssBackupClient} client - The client.
 * @param {Uint8Array} archive - rgb-lib's backup archive.
 * @param {VssState} state - The wallet's state.
 * @param {(state: VssState) => Promise<void>} save - Stores the state.
 * @returns {Promise<{ version: number, state: VssState }>} The new server version and the state to save.
 */
export async function uploadBackup (client, archive, state, save) {
  const { target } = client
  const entry = state.targets[target]
  let known = entry?.version
  let attempts = entry?.attempts ?? []
  const withTarget = (pending, next) => ({ ...state, pending, targets: { ...state.targets, [target]: next } })

  // Settle earlier uploads with an unknown result first.
  if (attempts.length > 0) {
    const stored = await client.read()
    if (stored?.id !== undefined && attempts.includes(stored.id)) {
      known = stored.version
      attempts = []
    } else if (stored && stored.version !== known) {
      throw conflict(known)
    }
  }

  const blob = encodeBackupBlob(archive, client.fingerprint, client.signingKey, client.random)
  attempts = [...attempts, blob.id].slice(-MAX_ATTEMPTS)
  await save(withTarget(true, { version: known, attempts }))

  let version
  try {
    version = await client.write(blob.bytes, known)
  } catch (error) {
    if (!(error instanceof VssError) || error.code !== 'VSS_VERSION_CONFLICT') throw error
    const stored = await client.read()
    if (!stored && known !== undefined) {
      // The server lost the backup: create it again, as rgb-lib-wasm.
      version = await client.write(blob.bytes, undefined)
    } else if (stored?.id === blob.id) {
      // The HTTP stack sent the request twice; the first one was stored.
      version = stored.version
    } else if (stored?.id !== undefined && attempts.includes(stored.id)) {
      // An earlier upload of ours arrived late.
      version = await client.write(blob.bytes, stored.version)
    } else {
      throw conflict(known, error)
    }
  }
  return { version, state: withTarget(false, { version, attempts: [] }) }
}
