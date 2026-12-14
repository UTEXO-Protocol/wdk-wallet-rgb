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

// VSS backup client, with the storage model of rgb-lib-wasm (`wallet/vss.rs` `VssStore`) and the React Native SDK:
// the whole backup is one value (see blob.js) under `backup/wallet/<fingerprint>/<network>`. `write` takes the
// version the caller knows, so the server refuses to replace any other one.

import { sha256 } from '@noble/hashes/sha2.js'

import { buildAuthToken, vssPublicKey } from './auth.js'
import { backupBlobId, decodeBackupBlob, MAX_BACKUP_SIZE } from './blob.js'
import { randomBytes, toHex } from './crypto.js'
import { VssError } from './errors.js'
import {
  ProtobufError,
  VssErrorCode,
  decodeErrorResponse,
  decodeGetObjectResponse,
  decodeListKeyVersionsResponse,
  decodePutObjectResponse,
  encodeGetObjectRequest,
  encodeListKeyVersionsRequest,
  encodePutObjectRequest
} from './protobuf.js'

/**
 * A request carries the whole backup, and mobile links are slow: an upload gets a minute plus its time at 64 KiB/s.
 * A download's size is not known.
 */
const BASE_TIMEOUT_MS = 60_000
const MIN_UPLOAD_BYTES_PER_MS = 64
const READ_TIMEOUT_MS = 5 * 60_000
const LIST_TIMEOUT_MS = 60_000
/** Room for the protobuf framing around a value, and for error responses. */
const RESPONSE_OVERHEAD = 64 * 1024
const LIST_PAGE_SIZE = 100
const MAX_LIST_PAGES = 100

class ResponseTooLarge extends Error {
  constructor () {
    super('VSS response is too large')
    this.name = 'ResponseTooLarge'
  }
}

/**
 * One POST with a binary body.
 *
 * @typedef {(request: { url: string, body: Uint8Array, headers: Record<string, string>, timeoutMs: number,
 *   maxResponseBytes: number }) => Promise<{ status: number, body: Uint8Array }>} VssTransport
 */

/**
 * `fetch`: global in Node.js, and in Bare through bare-wdk-runtime.
 *
 * @type {VssTransport}
 */
export const fetchTransport = async (request) => {
  if (typeof globalThis.fetch !== 'function') throw new Error('fetch is not available')
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  // The reader of the body, while it is read: bare-fetch's abort cancels the body, which throws (uncaught) on a locked
  // one, so a reader is cancelled and released before the abort.
  const reading = { reader: null }
  const stop = async () => {
    const { reader } = reading
    reading.reader = null
    if (reader) {
      await reader.cancel().catch(() => {})
      try {
        reader.releaseLock()
      } catch {}
    }
    controller?.abort()
  }
  let timer
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('VSS request timed out'))
      stop()
    }, request.timeoutMs)
  })
  try {
    return await Promise.race([timeout, (async () => {
      const response = await globalThis.fetch(request.url, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
        ...(controller ? { signal: controller.signal } : {})
      })
      const declared = Number(response.headers?.get?.('content-length'))
      if (declared > request.maxResponseBytes) {
        await stop()
        throw new ResponseTooLarge()
      }
      const body = await readLimited(response, request.maxResponseBytes, reading, stop)
      return { status: response.status, body }
    })()])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Reads a response body, failing as soon as it passes `max` bytes: a body without `Content-Length` is never held
 * whole before its size is known.
 *
 * @param {Response} response - The response.
 * @param {number} max - The largest body allowed, in bytes.
 * @param {{ reader: ReadableStreamDefaultReader | null }} reading - Holds the reader while the body is read.
 * @param {() => Promise<void>} stop - Cancels the reading and aborts the request.
 * @returns {Promise<Uint8Array>} The body.
 */
async function readLimited (response, max, reading, stop) {
  if (typeof response.body?.getReader !== 'function') {
    const body = new Uint8Array(await response.arrayBuffer())
    if (body.length > max) throw new ResponseTooLarge()
    return body
  }
  const reader = response.body.getReader()
  reading.reader = reader
  const chunks = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > max) {
        await stop()
        throw new ResponseTooLarge()
      }
      chunks.push(value)
    }
  } finally {
    if (reading.reader === reader) reading.reader = null
  }
  const body = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

function invalidResponse (error) {
  return new VssError('VSS_ERROR',
    `Invalid VSS response: ${error instanceof ProtobufError ? error.message : String(error)}`, error)
}

/** The low-level VSS calls: getObject, putObjects. */
class VssHttpClient {
  constructor (baseUrl, signingKey, transport, now) {
    this._baseUrl = baseUrl
    this._signingKey = signingKey
    this._transport = transport
    this._now = now
  }

  async _post (endpoint, body, timeoutMs, maxValueBytes = 0) {
    let response
    try {
      response = await this._transport({
        url: `${this._baseUrl}/${endpoint}`,
        body,
        headers: {
          'content-type': 'application/octet-stream',
          authorization: buildAuthToken(this._signingKey, this._now())
        },
        timeoutMs,
        maxResponseBytes: maxValueBytes + RESPONSE_OVERHEAD
      })
    } catch (error) {
      if (error instanceof ResponseTooLarge) throw new VssError('VSS_ERROR', error.message, error)
      throw new VssError('VSS_NETWORK',
        `VSS server unreachable: ${error instanceof Error ? error.message : String(error)}`, error)
    }
    if (response.status === 200) return response.body
    let decoded
    try {
      decoded = decodeErrorResponse(response.body)
    } catch {
      throw new VssError(response.status === 401 || response.status === 403 ? 'VSS_AUTH' : 'VSS_ERROR',
        `VSS server returned HTTP ${response.status}`)
    }
    const message = decoded.message || `HTTP ${response.status}`
    switch (decoded.errorCode) {
      case VssErrorCode.NoSuchKey:
        throw new VssError('VSS_BACKUP_NOT_FOUND', `VSS key not found: ${message}`)
      case VssErrorCode.Conflict:
        throw new VssError('VSS_VERSION_CONFLICT', `VSS version conflict: ${message}`)
      case VssErrorCode.Auth:
        throw new VssError('VSS_AUTH', `VSS authentication failed: ${message}`)
      case VssErrorCode.InvalidRequest:
        throw new VssError('VSS_ERROR', `VSS invalid request: ${message}`)
      default:
        throw new VssError('VSS_ERROR', `VSS server error: ${message}`)
    }
  }

  async getObject (storeId, key, maxValueBytes) {
    let body
    try {
      body = await this._post('getObject', encodeGetObjectRequest({ storeId, key }), READ_TIMEOUT_MS, maxValueBytes)
    } catch (error) {
      if (error instanceof VssError && error.code === 'VSS_BACKUP_NOT_FOUND') return undefined
      throw error
    }
    let value
    try {
      value = decodeGetObjectResponse(body).value
    } catch (error) {
      throw invalidResponse(error)
    }
    if (value && value.value.length > maxValueBytes) throw new VssError('VSS_ERROR', 'VSS value is too large')
    return value
  }

  // The version of a key, without its value; undefined when there is none.
  async keyVersion (storeId, key) {
    let pageToken
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const body = await this._post('listKeyVersions',
        encodeListKeyVersionsRequest({ storeId, keyPrefix: key, pageSize: LIST_PAGE_SIZE, pageToken }), LIST_TIMEOUT_MS,
        LIST_PAGE_SIZE * 1024)
      let response
      try {
        response = decodeListKeyVersionsResponse(body)
      } catch (error) {
        throw invalidResponse(error)
      }
      // A prefix: `testnet` also lists `testnet4`.
      const entry = response.keyVersions.find((kv) => kv.key === key)
      if (entry) return entry.version
      if (!response.nextPageToken) return undefined
      pageToken = response.nextPageToken
    }
    throw new VssError('VSS_ERROR', 'VSS listed too many keys')
  }

  async putObject (storeId, item) {
    const body = await this._post('putObjects',
      encodePutObjectRequest({ storeId, transactionItems: [item], deleteItems: [] }),
      BASE_TIMEOUT_MS + Math.ceil(item.value.length / MIN_UPLOAD_BYTES_PER_MS))
    try {
      decodePutObjectResponse(body)
    } catch (error) {
      throw invalidResponse(error)
    }
  }
}

/**
 * @typedef {Object} VssClientConfig
 * @property {string} serverUrl - The VSS server's url.
 * @property {string} storeId - The store id.
 * @property {Uint8Array} signingKey - The 32-byte signing key.
 * @property {string} fingerprint - The wallet's master fingerprint (hex).
 * @property {string} network - The wallet's network.
 */

/**
 * @typedef {Object} StoredBackup
 * @property {number} version - The server version.
 * @property {string | undefined} id - The blob's id (see blob.js); undefined for a value in another format.
 * @property {Uint8Array} blob - The stored value.
 */

export class VssBackupClient {
  /**
   * @param {VssClientConfig} config - The configuration.
   * @param {{ transport?: VssTransport, now?: () => number, random?: (length: number) => Uint8Array }} [options] -
   *   The transport, the clock (unix seconds) and the source of random bytes.
   */
  constructor (config, options = {}) {
    const serverUrl = config.serverUrl.replace(/\/+$/, '')
    this.fingerprint = config.fingerprint
    // A copy, erased by `dispose()`: the caller may erase its own while a request runs.
    this.signingKey = Uint8Array.from(config.signingKey)
    this.random = options.random ?? randomBytes
    this._storeId = config.storeId
    this._key = `backup/wallet/${config.fingerprint}/${config.network}`
    /**
     * Names what a known version belongs to. A hash: the state it is kept in is part of local backups, and the
     * server url may hold credentials.
     *
     * @type {string}
     */
    this.target = toHex(sha256(new TextEncoder().encode(JSON.stringify([
      serverUrl, config.storeId, toHex(vssPublicKey(this.signingKey)), this._key
    ]))))
    this._http = new VssHttpClient(serverUrl, this.signingKey, options.transport ?? fetchTransport,
      options.now ?? (() => Math.floor(Date.now() / 1000)))
  }

  /**
   * The stored backup, not decrypted, or undefined when there is none.
   *
   * @returns {Promise<StoredBackup | undefined>}
   */
  async read () {
    const kv = await this._http.getObject(this._storeId, this._key, MAX_BACKUP_SIZE)
    if (!kv) return undefined
    if (kv.key !== this._key || kv.version < 1) throw new VssError('VSS_ERROR', 'VSS returned an invalid object')
    return { version: kv.version, id: backupBlobId(kv.value), blob: kv.value }
  }

  /**
   * The server version of the backup, without downloading it; undefined when there is none.
   *
   * @returns {Promise<number | undefined>}
   */
  async version () {
    const version = await this._http.keyVersion(this._storeId, this._key)
    if (version !== undefined && version < 1) throw new VssError('VSS_ERROR', 'VSS returned an invalid version')
    return version
  }

  /**
   * Replaces version `expected` of the backup, or creates it when `expected` is undefined. Any other stored version
   * is a conflict. Returns the new version (the server adds one; its response does not carry it).
   *
   * @returns {Promise<number>}
   */
  async write (blob, expected) {
    const version = expected ?? 0
    await this._http.putObject(this._storeId, { key: this._key, version, value: blob })
    return version + 1
  }

  /** Erases the signing key. */
  dispose () {
    this.signingKey.fill(0)
  }

  /**
   * Downloads, decrypts and checks this wallet's backup.
   *
   * @returns {Promise<{ archive: Uint8Array, version: number }>}
   */
  async download () {
    const stored = await this.read()
    if (!stored) throw new VssError('VSS_BACKUP_NOT_FOUND', 'No VSS backup for this wallet')
    return { archive: decodeBackupBlob(stored.blob, this.fingerprint, this.signingKey), version: stored.version }
  }
}
