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

import { ValueError } from '@tetherto/wdk-wallet'

import { sha256 } from '@noble/hashes/sha2.js'
import { base64, hex } from '@scure/base'
import { Address, NETWORK, OutScript, TEST_NETWORK, Transaction } from '@scure/btc-signer'

const HARDENED = 0x80000000
const TX_OPTIONS = Object.freeze({ allowUnknownOutputs: true, unknown: 'strict', proprietary: 'ignore' })

const ADDRESS_NETWORKS = new Map([
  ['mainnet', NETWORK],
  ['testnet', TEST_NETWORK],
  ['testnet4', TEST_NETWORK],
  ['signet', TEST_NETWORK],
  ['regtest', { ...TEST_NETWORK, bech32: 'bcrt' }]
])

/**
 * Returns the output script paying to a bitcoin address.
 *
 * @param {string} address - The address.
 * @param {string} network - The bitcoin network ('mainnet', 'testnet', 'testnet4', 'signet' or 'regtest').
 * @returns {string} The output script (hex).
 * @throws {ValueError} If the address is not valid for the network.
 */
export function addressScript (address, network) {
  const params = ADDRESS_NETWORKS.get(network)
  if (!params || typeof address !== 'string') throw new ValueError('A bitcoin address for the wallet\'s network is required.')
  try {
    return hex.encode(OutScript.encode(Address(params).decode(address)))
  } catch {
    throw new ValueError(`"${address}" is not a valid bitcoin address for ${network}.`)
  }
}

/**
 * Lists the outputs of an unsigned psbt with their owner, as declared by the psbt itself. The signer verifies every
 * claim before signing; this is only used to build the expectation it checks against.
 *
 * @param {string} psbt - The psbt (base64).
 * @param {string} network - The bitcoin network.
 * @returns {Array<{ index: number, scriptHex: string, amountSats: string, owner: 'vanilla' | 'colored' | 'commitment' | 'foreign' }>} The outputs.
 */
export function psbtOutputs (psbt, network) {
  const coloredCoin = HARDENED + (network === 'mainnet' ? 827166 : 827167)
  const tx = Transaction.fromPSBT(base64.decode(psbt), TX_OPTIONS)
  const outputs = []
  for (let i = 0; i < tx.outputsLength; i++) {
    const output = tx.getOutput(i)
    const scriptHex = hex.encode(output.script)
    const derivation = output.tapBip32Derivation
    let owner = 'foreign'
    if (scriptHex.startsWith('6a')) {
      owner = 'commitment'
    } else if (Array.isArray(derivation) && derivation.length === 1) {
      owner = derivation[0][1].der.path[1] === coloredCoin ? 'colored' : 'vanilla'
    }
    outputs.push({ index: i, scriptHex, amountSats: output.amount.toString(), owner })
  }
  return outputs
}

/**
 * Lists the inputs of an unsigned psbt with their keychain, as declared by the psbt itself.
 *
 * @param {string} psbt - The psbt (base64).
 * @param {string} network - The bitcoin network.
 * @returns {Array<{ index: number, owner: 'vanilla' | 'colored' | 'foreign' }>} The inputs.
 */
export function psbtInputs (psbt, network) {
  const coloredCoin = HARDENED + (network === 'mainnet' ? 827166 : 827167)
  const tx = Transaction.fromPSBT(base64.decode(psbt), TX_OPTIONS)
  const inputs = []
  for (let i = 0; i < tx.inputsLength; i++) {
    const derivation = tx.getInput(i).tapBip32Derivation
    let owner = 'foreign'
    if (Array.isArray(derivation) && derivation.length === 1) {
      owner = derivation[0][1].der.path[1] === coloredCoin ? 'colored' : 'vanilla'
    }
    inputs.push({ index: i, owner })
  }
  return inputs
}

/**
 * Returns the fee of an unsigned psbt whose inputs carry their previous outputs.
 *
 * @param {string} psbt - The psbt (base64).
 * @returns {bigint} The fee (in satoshis).
 */
export function psbtFee (psbt) {
  return Transaction.fromPSBT(base64.decode(psbt), TX_OPTIONS).fee
}

const PSBT_MAGIC = [0x70, 0x73, 0x62, 0x74, 0xff]
const BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

function invalidPsbt (detail) {
  throw new ValueError(`Invalid PSBT: ${detail}`)
}

// Reads a PSBT's bytes in order; sizes are Bitcoin's CompactSize (2^32 and above never fit a PSBT here).
function psbtReader (bytes) {
  let offset = 0

  const reader = {
    get done () {
      return offset === bytes.length
    },
    take (length) {
      const end = offset + length
      if (end > bytes.length) invalidPsbt('it ends too early')
      const taken = bytes.subarray(offset, end)
      offset = end
      return taken
    },
    size () {
      const first = reader.take(1)[0]
      if (first < 0xfd) return first
      if (first === 0xff) invalidPsbt('a size is too large')
      return reader.take(first === 0xfd ? 2 : 4).reduceRight((sum, byte) => sum * 256 + byte, 0)
    }
  }

  return reader
}

// The unsigned transaction (key 0x00) of the global map.
function unsignedTx (reader) {
  let tx

  for (;;) {
    const keyLength = reader.size()
    if (keyLength === 0) break
    const key = reader.take(keyLength)
    const value = reader.take(reader.size())
    if (keyLength !== 1 || key[0] !== 0x00) continue
    if (tx) invalidPsbt('a key is repeated')
    tx = value
  }

  return tx ?? invalidPsbt('it has no unsigned transaction')
}

// Only a whole transaction without signatures hashes to the txid.
function checkUnsignedTx (tx) {
  const reader = psbtReader(tx)
  reader.take(4)
  const inputs = reader.size()
  if (inputs === 0) invalidPsbt('the transaction has no inputs')
  for (let i = 0; i < inputs; i++) {
    reader.take(36)
    if (reader.size() !== 0) invalidPsbt('an input is already signed')
    reader.take(4)
  }
  const outputs = reader.size()
  for (let i = 0; i < outputs; i++) {
    reader.take(8)
    reader.take(reader.size())
  }
  reader.take(4)
  if (!reader.done) invalidPsbt('the transaction has trailing data')
}

/**
 * Returns the txid of a psbt (BIP-174 version 0, base64). With segwit inputs, such as the wallet's own, signing does
 * not change it. Use it to keep the txid of a `sendBtcBegin`, `createUtxosBegin` or `drainToBegin` result, or of a
 * psbt of `signTransaction`, for `abortPendingVanillaTx`.
 *
 * @param {string} psbt - The psbt (base64).
 * @returns {string} The transaction's id (hex).
 * @throws {ValueError} If `psbt` is not such a psbt.
 */
export function getPsbtTxid (psbt) {
  if (typeof psbt !== 'string' || psbt.length === 0 || !BASE64_REGEX.test(psbt)) {
    invalidPsbt('it must be a base64 string')
  }

  const reader = psbtReader(base64.decode(psbt))

  if (!PSBT_MAGIC.every(byte => !reader.done && reader.take(1)[0] === byte)) {
    invalidPsbt('the header is wrong')
  }

  const tx = unsignedTx(reader)

  checkUnsignedTx(tx)

  return hex.encode(sha256(sha256(tx)).reverse())
}

const BAID64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_~'
const WVOUT_HRI = 'wvout'

function baid64Decode (text) {
  const bytes = []
  let buffer = 0
  let bits = 0
  for (const char of text) {
    const value = BAID64_ALPHABET.indexOf(char)
    if (value < 0) throw new Error('invalid character')
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 0xff)
    }
  }
  if (bits >= 6 || (buffer & ((1 << bits) - 1)) !== 0) throw new Error('invalid padding')
  return Uint8Array.from(bytes)
}

/**
 * Returns the output script a witness invoice must be paid to, read from its recipient id
 * (`<network>:wvout:<baid64>[+<internal key>]`). The baid64 payload is one address-type byte and the address' hash or
 * taproot output key, followed by a checksum keyed by the "wvout" tag.
 *
 * @param {string} recipientId - The invoice's recipient id.
 * @returns {string} The output script (hex).
 * @throws {ValueError} If the recipient id is not a valid witness recipient id.
 */
export function witnessScript (recipientId) {
  const fail = () => { throw new ValueError('The invoice has an invalid witness recipient id.') }
  const parts = typeof recipientId === 'string' ? recipientId.split(':') : []
  if (parts.length !== 3 || parts[1] !== WVOUT_HRI) fail()
  const encoded = parts[2].split('+')[0].replace(/-/g, '')
  let data
  try { data = baid64Decode(encoded) } catch { fail() }
  if (data.length !== 37) fail()
  const payload = data.subarray(0, 33)
  const digest = sha256(Uint8Array.from([...sha256(new TextEncoder().encode(WVOUT_HRI)), ...payload]))
  const checksum = [digest[0], digest[1], digest[1], digest[2]]
  if (checksum.some((byte, i) => byte !== data[33 + i])) fail()
  const hash20 = hex.encode(payload.subarray(1, 21))
  const hash32 = hex.encode(payload.subarray(1, 33))
  switch (payload[0]) {
    case 1: return `76a914${hash20}88ac`
    case 2: return `a914${hash20}87`
    case 3: return `0014${hash20}`
    case 4: return `0020${hash32}`
    case 5: return `5120${hash32}`
    default: return fail()
  }
}
