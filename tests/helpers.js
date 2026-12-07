// Builds PSBTs shaped like the ones rgb-lib returns for this wallet, so the
// account's signing path runs against real data.

import { sha256 } from '@noble/hashes/sha2.js'
import { base64 } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { p2tr, p2wpkh, Transaction, TEST_NETWORK } from '@scure/btc-signer'

export const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
export const REGTEST = { ...TEST_NETWORK, bech32: 'bcrt' }
/** Regtest has no default endpoints. */
export const ENDPOINTS = { indexerUrl: 'tcp://127.0.0.1:50001', transportEndpoint: 'rpc://127.0.0.1:3000/json-rpc' }
const OTHER = HDKey.fromMasterSeed(new Uint8Array(32).fill(7)).derive("m/84'/1'/0'/0/0")
/** A regtest address that does not belong to the test wallet. */
export const RECIPIENT = p2wpkh(OTHER.publicKey, REGTEST).address
export const RECIPIENT_SCRIPT = p2wpkh(OTHER.publicKey, REGTEST).script

const H = 0x80000000

function walletKey (seed, coin, index) {
  const root = HDKey.fromMasterSeed(seed)
  const key = root.derive(`m/86'/${coin}'/0'/0/${index}`)
  const xonly = key.publicKey.subarray(1)
  return {
    xonly,
    script: p2tr(xonly, undefined, REGTEST).script,
    derivation: [[xonly, { hashes: [], der: { fingerprint: root.fingerprint, path: [H + 86, H + coin, H, 0, index] } }]]
  }
}

/**
 * @param {Uint8Array} seed
 * @param {Object} plan
 * @param {Array<{coin: number, index: number, amount: bigint}>} plan.inputs
 * @param {Array<{coin?: number, index?: number, script?: Uint8Array, amount: bigint}>} plan.outputs
 * @returns {string} base64 PSBT
 */
export function buildPsbt (seed, { inputs, outputs }) {
  const tx = new Transaction({ allowUnknownOutputs: true })
  inputs.forEach((input, i) => {
    const key = walletKey(seed, input.coin, input.index)
    tx.addInput({
      txid: new Uint8Array(32).fill(i + 1),
      index: 0,
      witnessUtxo: { script: key.script, amount: input.amount },
      tapInternalKey: key.xonly,
      tapBip32Derivation: key.derivation
    })
  })
  for (const output of outputs) {
    if (output.script) {
      tx.addOutput({ script: output.script, amount: output.amount })
    } else {
      const key = walletKey(seed, output.coin, output.index)
      tx.addOutput({ script: key.script, amount: output.amount, tapInternalKey: key.xonly, tapBip32Derivation: key.derivation })
    }
  }
  return base64.encode(tx.toPSBT())
}

export function isFinalized (psbt) {
  const tx = Transaction.fromPSBT(base64.decode(psbt), { allowUnknownOutputs: true })
  for (let i = 0; i < tx.inputsLength; i++) {
    if (!tx.getInput(i).finalScriptWitness) return false
  }
  return true
}

const BAID64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_~'

/**
 * Encodes a P2WPKH witness recipient ID the way rgb-invoicing does
 * (`bcrt:wvout:<baid64 of type byte, hash, zero padding and checksum>`).
 *
 * @param {Uint8Array} script - A P2WPKH output script.
 */
export function witnessRecipientId (script) {
  const payload = new Uint8Array(33)
  payload[0] = 3
  payload.set(script.subarray(2), 1)
  const digest = sha256(Uint8Array.from([...sha256(new TextEncoder().encode('wvout')), ...payload]))
  const data = [...payload, digest[0], digest[1], digest[1], digest[2]]
  let text = ''
  let buffer = 0
  let bits = 0
  for (const byte of data) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 6) {
      bits -= 6
      text += BAID64[(buffer >> bits) & 63]
    }
  }
  if (bits > 0) text += BAID64[(buffer << (6 - bits)) & 63]
  const chunks = [text.slice(0, 8)]
  for (let i = 8; i < text.length; i += 7) chunks.push(text.slice(i, i + 7))
  return `bcrt:wvout:${chunks.join('-')}`
}
