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

// The VSS messages the backup sends and reads, in protobuf wire format. Field numbers match vss-server's proto (and
// rgb-lib-wasm `wallet/vss.rs`). Only what the backup needs is here: no general protobuf support.

/**
 * @typedef {Object} KeyValue
 * @property {string} key - The key.
 * @property {number} version - The expected current version on writes; the stored version on reads.
 * @property {Uint8Array} value - The value.
 */

/** vss-server `ErrorCode`. */
export const VssErrorCode = Object.freeze({
  Unknown: 0,
  Conflict: 1,
  InvalidRequest: 2,
  InternalServer: 3,
  NoSuchKey: 4,
  Auth: 5
})

const VARINT = 0
const FIXED64 = 1
const LENGTH_DELIMITED = 2
const FIXED32 = 5

const utf8 = new TextEncoder()

export class ProtobufError extends Error {
  constructor (message) {
    super(message)
    this.name = 'ProtobufError'
  }
}

class Writer {
  constructor () {
    this.parts = []
    this.length = 0
  }

  push (part) {
    this.parts.push(part)
    this.length += part.length
  }

  varint (value) {
    // int64 is encoded as its 64-bit two's complement, as prost does.
    let v = BigInt.asUintN(64, value)
    const out = []
    while (v >= 0x80n) {
      out.push(Number(v & 0x7fn) | 0x80)
      v >>= 7n
    }
    out.push(Number(v))
    this.push(Uint8Array.from(out))
  }

  tag (field, wireType) {
    this.varint(BigInt((field << 3) | wireType))
  }

  bytes (field, value) {
    this.tag(field, LENGTH_DELIMITED)
    this.varint(BigInt(value.length))
    this.push(value)
  }

  // proto3 scalars at their default value are not written, as in prost.
  string (field, value) {
    if (value.length) this.bytes(field, utf8.encode(value))
  }

  int64 (field, value, always = false) {
    if (!always && value === 0) return
    this.tag(field, VARINT)
    this.varint(BigInt(value))
  }

  finish () {
    const out = new Uint8Array(this.length)
    let offset = 0
    for (const part of this.parts) {
      out.set(part, offset)
      offset += part.length
    }
    return out
  }
}

function encodeKeyValue (kv) {
  const w = new Writer()
  w.string(1, kv.key)
  w.int64(2, kv.version)
  if (kv.value.length) w.bytes(3, kv.value)
  return w.finish()
}

/** @param {{ storeId: string, key: string }} request */
export function encodeGetObjectRequest (request) {
  const w = new Writer()
  w.string(1, request.storeId)
  w.string(2, request.key)
  return w.finish()
}

/** @param {{ storeId: string, globalVersion?: number, transactionItems: KeyValue[], deleteItems: KeyValue[] }} request */
export function encodePutObjectRequest (request) {
  const w = new Writer()
  w.string(1, request.storeId)
  // An optional field: written whenever it is set, 0 included.
  if (request.globalVersion !== undefined) w.int64(2, request.globalVersion, true)
  for (const item of request.transactionItems) w.bytes(3, encodeKeyValue(item))
  for (const item of request.deleteItems) w.bytes(4, encodeKeyValue(item))
  return w.finish()
}

/** @param {{ storeId: string, keyPrefix: string, pageSize?: number, pageToken?: string }} request */
export function encodeListKeyVersionsRequest (request) {
  const w = new Writer()
  w.string(1, request.storeId)
  // Optional fields: written whenever they are set.
  w.bytes(2, utf8.encode(request.keyPrefix))
  if (request.pageSize !== undefined) w.int64(3, request.pageSize, true)
  if (request.pageToken !== undefined) w.bytes(4, utf8.encode(request.pageToken))
  return w.finish()
}

function * fields (bytes) {
  let pos = 0
  const varint = () => {
    let result = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (pos >= bytes.length) throw new ProtobufError('Truncated varint')
      const b = bytes[pos++]
      result |= BigInt(b & 0x7f) << shift
      if (!(b & 0x80)) return BigInt.asUintN(64, result)
    }
    throw new ProtobufError('Varint too long')
  }
  while (pos < bytes.length) {
    const tag = varint()
    const field = Number(tag >> 3n)
    const wireType = Number(tag & 7n)
    if (field === 0) throw new ProtobufError('Invalid field number')
    switch (wireType) {
      case VARINT:
        yield { field, wireType, value: varint() }
        break
      case LENGTH_DELIMITED: {
        const length = varint()
        if (length > BigInt(bytes.length - pos)) throw new ProtobufError('Truncated field')
        const end = pos + Number(length)
        yield { field, wireType, value: bytes.subarray(pos, end) }
        pos = end
        break
      }
      case FIXED64:
      case FIXED32: {
        const size = wireType === FIXED64 ? 8 : 4
        if (pos + size > bytes.length) throw new ProtobufError('Truncated field')
        pos += size
        yield { field, wireType }
        break
      }
      default:
        throw new ProtobufError(`Unsupported wire type ${wireType}`)
    }
  }
}

function int64 (value) {
  const signed = BigInt.asIntN(64, value)
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new ProtobufError('Version out of range')
  }
  return Number(signed)
}

function text (value) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(value)
  } catch {
    throw new ProtobufError('Invalid UTF-8 string')
  }
}

function decodeKeyValue (bytes) {
  const kv = { key: '', version: 0, value: new Uint8Array(0) }
  for (const f of fields(bytes)) {
    if (f.field === 1 && f.wireType === LENGTH_DELIMITED) kv.key = text(f.value)
    else if (f.field === 2 && f.wireType === VARINT) kv.version = int64(f.value)
    // A copy: the response buffer is not kept alive by the value.
    else if (f.field === 3 && f.wireType === LENGTH_DELIMITED) kv.value = f.value.slice()
  }
  return kv
}

/** @returns {{ value?: KeyValue }} */
export function decodeGetObjectResponse (bytes) {
  const response = {}
  for (const f of fields(bytes)) {
    if (f.field === 2 && f.wireType === LENGTH_DELIMITED) response.value = decodeKeyValue(f.value)
  }
  return response
}

/** @returns {{ keyVersions: KeyValue[], nextPageToken?: string }} */
export function decodeListKeyVersionsResponse (bytes) {
  const response = { keyVersions: [] }
  for (const f of fields(bytes)) {
    if (f.field === 1 && f.wireType === LENGTH_DELIMITED) response.keyVersions.push(decodeKeyValue(f.value))
    else if (f.field === 2 && f.wireType === LENGTH_DELIMITED) response.nextPageToken = text(f.value)
  }
  return response
}

/** `PutObjectResponse` is empty; this only checks that the body is valid. */
export function decodePutObjectResponse (bytes) {
  for (const _ of fields(bytes)); // eslint-disable-line no-unused-vars
}

/** @returns {{ errorCode: number, message: string }} */
export function decodeErrorResponse (bytes) {
  const response = { errorCode: 0, message: '' }
  for (const f of fields(bytes)) {
    if (f.field === 1 && f.wireType === VARINT) response.errorCode = int64(f.value)
    else if (f.field === 2 && f.wireType === LENGTH_DELIMITED) response.message = text(f.value)
  }
  return response
}
