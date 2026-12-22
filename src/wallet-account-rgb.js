// Copyright 2024 RGB OS Ltd.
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

import fs from 'fs'
import path from 'path'

import WalletManager, { AssertionError, DisposalError, MaximumFeeExceededError, ValueError } from '@tetherto/wdk-wallet'

import { pbkdf2 } from '@noble/hashes/pbkdf2.js'
import { sha512 } from '@noble/hashes/sha2.js'
import { base58, hex } from '@scure/base'
import { HDKey } from '@scure/bip32'
// eslint-disable-next-line camelcase
import { sodium_memzero } from 'sodium-universal'

import rgblib from '#rgb-lib'

import WalletAccountReadOnlyRgb, { sharedWallet } from './wallet-account-read-only-rgb.js'
import { bitcoinNetworkOf, normalizeNetwork, skipSyncOf, toInteger } from './rgb-wallet.js'
import { deriveOnchainSigner } from './signer.js'
import { addressScript, getPsbtTxid, psbtFee, psbtInputs, psbtOutputs } from './psbt.js'
import {
  deriveVssSecrets,
  forgetVssState,
  holdsWallet,
  readVssState,
  removeStaleTemporaryFiles,
  temporaryPath,
  VSS_STATE_FILE,
  uploadBackup,
  vssClientOf,
  vssSettings,
  writeVssState
} from './vss/index.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */

/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */

/** @typedef {import('./wallet-account-read-only-rgb.js').RgbTransaction} RgbTransaction */
/** @typedef {import('./wallet-account-read-only-rgb.js').TransferOptions} TransferOptions */
/** @typedef {import('./wallet-account-read-only-rgb.js').RgbReadOptions} RgbReadOptions */
/** @typedef {import('./wallet-account-read-only-rgb.js').RgbWalletConfig} RgbWalletConfig */

/**
 * The account's key pair, with the wallet's public identity. Encoded back to strings (base58 for the xpubs, hex for
 * the fingerprint), the three identity fields are the `keys` a {@link WalletAccountReadOnlyRgb} opens with, so a
 * watch-only account can be opened without the seed.
 *
 * @typedef {Object} RgbKeyPair
 * @property {Uint8Array} publicKey - The public key at `m/86'/coin'/0'/0/0`.
 * @property {Uint8Array | null} privateKey - The private key at `m/86'/coin'/0'/0/0` (null once the account is disposed).
 * @property {Uint8Array} accountXpubVanilla - The BIP-86 account xpub of the vanilla (BTC) keychain (the bytes of its
 *   base58 string: `base58.encode(accountXpubVanilla)` gives the xpub back).
 * @property {Uint8Array} accountXpubColored - The BIP-86 account xpub of the colored (RGB) keychain (the bytes of its
 *   base58 string).
 * @property {Uint8Array} masterFingerprint - The master key fingerprint (4 bytes; its hex is the `masterFingerprint` key).
 */

/**
 * @typedef {Object} RgbTransferResult
 * @property {string} hash - The transaction's hash.
 * @property {bigint} fee - The fee paid (in satoshis).
 * @property {number} batchTransferIdx - The index rgb-lib gives the transfer batch.
 */

/**
 * @typedef {Object} RgbOperationResult
 * @property {string} txid - The transaction's id.
 * @property {number} batchTransferIdx - The index rgb-lib gives the transfer batch.
 * @property {bigint} entropy - The entropy of the operation's merkle tree.
 */

/**
 * @typedef {Object} SignPsbtOptions
 * @property {Array<{ address: string, amount: number | bigint | string }>} [approvedOutputs] - The only output that may
 *   pay outside the wallet (at most one): its address and amount (in satoshis). An empty array allows none.
 * @property {number | bigint | string} [maxFee] - The maximum fee (in satoshis).
 */

/**
 * @typedef {Object} PsbtPlan
 * @property {'btc-send' | 'btc-drain' | 'rgb-output' | 'rgb-send' | 'rgb-burn'} kind - The operation checked.
 * @property {string} psbtSha256 - The hash of the PSBT checked (hex).
 * @property {string} txid - The transaction's id (it doesn't change when the PSBT is signed).
 * @property {string} feeSats - The fee (in satoshis).
 * @property {number} vsize - The virtual size once signed (in vbytes).
 * @property {ReadonlyArray<{ outpoint: string, amountSats: string, role: 'vanilla' | 'colored' }>} inputs - The inputs.
 * @property {ReadonlyArray<{ index: number, scriptHex: string, amountSats: string, role: 'approved' | 'rgb-commitment' | 'vanilla' | 'colored' }>} outputs -
 *   The outputs: paying outside the wallet (`approved`), the RGB commitment, or the wallet's own.
 */

/**
 * @typedef {Object} CreateUtxosResult
 * @property {string} hash - The transaction's hash.
 * @property {number} count - The number of UTXOs created.
 * @property {bigint} fee - The fee paid (in satoshis).
 */

const DEFAULT_MAX_FEE_SATS = 1_000_000n

const BURN_REASON_REGEX = /^[0-9a-fA-F]{64}$/

function amountsOf (amounts) {
  if (!Array.isArray(amounts)) {
    throw new ValueError('The amounts must be an array.')
  }
  return amounts.map(amount => toInteger(amount, 'amount'))
}

/**
 * Returns the 64-byte BIP-39 seed of a seed phrase, or the seed itself.
 *
 * @param {string | Uint8Array} seed - The seed phrase or the seed.
 * @returns {Uint8Array} The seed.
 * @throws {ValueError} If the seed phrase is not valid.
 */
function seedOf (seed) {
  if (typeof seed !== 'string') {
    return seed
  }

  if (!WalletManager.isValidSeedPhrase(seed)) {
    throw new ValueError('Invalid seed phrase.')
  }

  return pbkdf2(sha512, seed.normalize('NFKD'), 'mnemonic', { c: 2048, dkLen: 64 })
}

function signedPsbtFee (psbt) {
  try {
    return psbtFee(psbt)
  } catch {
    throw new ValueError('The signed psbt is not valid.')
  }
}

/**
 * Runs the end of a bitcoin operation; if it throws, sets the transaction's id as the error's `txid` and
 * `endAttempted` to true. The inputs stay reserved, as in rgb-lib, which never aborts on a failed end: the
 * transaction may already be on the network, so retry the end with the same signed PSBT or check the transaction's
 * status rather than aborting it.
 *
 * @param {string} psbt - The operation's PSBT, signed or not (base64).
 * @param {() => Promise<T>} end - The end.
 * @returns {Promise<T>} The end's result.
 * @template T
 */
async function endOf (psbt, end) {
  try {
    return await end()
  } catch (error) {
    if (error && typeof error === 'object') {
      error.endAttempted = true

      if (error.txid === undefined) {
        try {
          error.txid = getPsbtTxid(psbt)
        } catch {}
      }
    }

    throw error
  }
}

function operationResult (result) {
  return { ...result, batchTransferIdx: Number(result.batchTransferIdx) }
}

function batchIndexOf (batchTransferIdx) {
  return batchTransferIdx === undefined || batchTransferIdx === null
    ? null
    : toInteger(batchTransferIdx, 'batch transfer index')
}

/**
 * Records that the wallet's state needs a VSS upload, as a new revision of the VSS state.
 *
 * @param {string} walletDir - The wallet directory.
 * @returns {import('./vss/state.js').VssState} The state written.
 */
function markVssBackupDue (walletDir) {
  const current = readVssState(walletDir)
  const state = { ...current, pending: true, revision: current.revision + 1 }
  writeVssState(walletDir, state)
  return state
}

/** @implements {IWalletAccount} */
export default class WalletAccountRgb extends WalletAccountReadOnlyRgb {
  /**
   * Creates the RGB wallet account of a seed. RGB wallets have a single account (index 0). The rgb-lib wallet is
   * opened on first use; `WalletAccountRgb.at` opens it before returning the account.
   *
   * @param {string | Uint8Array} seed - The BIP-39 seed phrase, or the 64-byte seed.
   * @param {RgbWalletConfig} config - The configuration object.
   * @throws {ValueError} If the seed is not valid, the network is not supported, or the data directory is missing.
   */
  constructor (seed, config = {}) {
    const network = normalizeNetwork(config.network)
    const bitcoinNetwork = bitcoinNetworkOf(network)
    const maxFeeSats = toInteger(config.maxFeeSats ?? DEFAULT_MAX_FEE_SATS, 'maximum fee')
    if (maxFeeSats < 0n) throw new ValueError('The maximum fee must not be negative.')
    const vss = vssSettings(config.vss, network)

    const ownsSeed = typeof seed === 'string'
    seed = seedOf(seed)

    if (!(seed instanceof Uint8Array) || seed.length !== 64) {
      throw new ValueError('The seed must be a BIP-39 seed phrase or a 64-byte seed.')
    }

    let signer
    try {
      signer = deriveOnchainSigner(seed, { network: bitcoinNetwork })
    } catch (error) {
      if (ownsSeed) sodium_memzero(seed)
      throw error
    }

    try {
      super(undefined, { ...config, network, keys: signer.identity })
    } catch (error) {
      signer.destroy()
      if (ownsSeed) sodium_memzero(seed)

      throw error
    }

    try {
      /** @private */
      this._signer = signer

      /** @private */
      this._coinType = bitcoinNetwork === 'mainnet' ? 0 : 1

      const { accountXpubVanilla, accountXpubColored, masterFingerprint } = signer.identity

      /** @private */
      this._keyPair = {
        ...WalletAccountRgb._accountKey(seed, this._coinType),
        accountXpubVanilla: base58.decode(accountXpubVanilla),
        accountXpubColored: base58.decode(accountXpubColored),
        masterFingerprint: hex.decode(masterFingerprint)
      }

      /** @private */
      this._maxFeeSats = maxFeeSats

      /**
       * What the PSBTs built by the `*Begin` methods must do, by PSBT, until they are signed.
       *
       * @private
       * @type {Map<string, Object>}
       */
      this._built = new Map()

      /**
       * The VSS configuration, or null when VSS backup is off.
       *
       * @private
       */
      this._vss = vss

      /**
       * The VSS secrets of the seed; null if VSS is off.
       *
       * @private
       * @type {import('./vss/index.js').VssSecrets | null}
       */
      this._vssSecrets = vss ? deriveVssSecrets(seed) : null

      /**
       * The tail of the queue that runs VSS operations one at a time.
       *
       * @private
       * @type {Promise<unknown>}
       */
      this._vssQueue = Promise.resolve()
    } catch (error) {
      this.dispose()
      throw error
    } finally {
      if (ownsSeed) sodium_memzero(seed)
    }
  }

  /**
   * Creates the RGB wallet account of a seed.
   *
   * @param {string | Uint8Array} seed - The BIP-39 seed phrase, or the 64-byte seed.
   * @param {RgbWalletConfig} config - The configuration object.
   * @returns {Promise<WalletAccountRgb>} The wallet account, with its rgb-lib wallet open.
   * @throws {ValueError} If the seed is not valid, the network is not supported, or the data directory is missing.
   * @throws {Error} rgb-lib's error if the wallet does not open (e.g. `WalletAlreadyOpen`, as `code`).
   */
  static async at (seed, config = {}) {
    return WalletAccountRgb._opened(new WalletAccountRgb(seed, config))
  }

  /**
   * Opens an account's rgb-lib wallet, disposing the account if it does not open.
   *
   * @private
   * @param {WalletAccountRgb} account - The account.
   * @returns {Promise<WalletAccountRgb>} The account.
   */
  static async _opened (account) {
    try {
      await account._wallet()
    } catch (error) {
      await account.dispose()

      throw error
    }

    return account
  }

  /**
   * Restores an encrypted backup into the configuration's data directory, then opens the account there.
   *
   * @param {string | Uint8Array} seed - The BIP-39 seed phrase, or the 64-byte seed.
   * @param {RgbWalletConfig & { backupFilePath: string, password: string }} config - The configuration object, with the
   *   backup file's path and its password.
   * @returns {Promise<WalletAccountRgb>} The restored wallet account.
   * @throws {ValueError} If the backup file's path, the password or the data directory is missing.
   */
  static async fromBackup (seed, config = {}) {
    if (!config.backupFilePath || !config.password) {
      throw new ValueError('The backup file\'s path and the password are required.')
    }

    if (!config.dataDir) {
      throw new ValueError('The data directory is required: pass a persistent, app-private path for the wallet state.')
    }

    await rgblib.restoreBackup(config.backupFilePath, config.password, config.dataDir)

    const { backupFilePath, password, ...rest } = config

    const account = await WalletAccountRgb._opened(new WalletAccountRgb(seed, rest))

    // The archive's VSS state is that of the wallet it was made from: a file restore knows no server version.
    forgetVssState(account._walletDir)

    return account
  }

  /** @private */
  static _accountKey (seed, coinType) {
    const root = HDKey.fromMasterSeed(Uint8Array.from(seed))
    const child = root.derive(`m/86'/${coinType}'/0'/0/0`)

    const keyPair = { publicKey: child.publicKey, privateKey: Uint8Array.from(child.privateKey) }

    child.wipePrivateData()
    root.wipePrivateData()

    return keyPair
  }

  /**
   * The account's index (always 0).
   *
   * @type {number}
   */
  get index () {
    return 0
  }

  /**
   * The derivation path of the account's key pair (the message key, BIP-86).
   *
   * @type {string}
   */
  get path () {
    return `m/86'/${this._coinType}'/0'/0/0`
  }

  /**
   * The derivation path of the colored (RGB) account (BIP-86, coin 827166 on mainnet and 827167 elsewhere).
   *
   * @type {string}
   */
  get coloredPath () {
    return `m/86'/${this._coinType === 0 ? 827166 : 827167}'/0'`
  }

  /**
   * The account's key pair: the key of the message address (m/86'/coin'/0'/0/0), with the wallet's account xpubs
   * and master fingerprint (the `keys` of a {@link WalletAccountReadOnlyRgb}).
   *
   * The uint8 arrays are bound to the wallet account, so any external change will reflect to the internal
   * representation. Treat the key pair as a read-only view of the keys.
   *
   * @type {RgbKeyPair}
   */
  get keyPair () {
    return this._keyPair
  }

  /**
   * The account's signer.
   *
   * @private
   * @throws {DisposalError} If the account has been disposed.
   */
  get _activeSigner () {
    if (!this._signer) {
      throw new DisposalError('The wallet account has been disposed.')
    }

    return this._signer
  }

  /**
   * Signs a message (BIP-322, simple) with the account's message address.
   *
   * @param {string} message - The message to sign.
   * @returns {Promise<string>} The message's signature.
   * @throws {DisposalError} If the account has been disposed.
   */
  async sign (message) {
    const signer = this._activeSigner

    return signer.signMessageBip322(message, signer.getMessageSigningAddress())
  }

  /**
   * Builds and signs a bitcoin transaction without sending it. The result can be sent later with
   * `sendTransaction(signedPsbt)`. Its inputs stay reserved until then: to release them without sending it, call
   * `abortPendingVanillaTx` with its id.
   *
   * @param {RgbTransaction} tx - The transaction.
   * @returns {Promise<string>} The signed PSBT (base64).
   * @throws {ValueError} If the address is not valid for the wallet's network, or the value is not positive.
   * @throws {MaximumFeeExceededError} If the transaction's fee exceeds the maximum transaction fee option.
   * @throws {DisposalError} If the account has been disposed.
   */
  async signTransaction (tx) {
    const { signedPsbt } = await this._signedBtcSend(tx)

    return signedPsbt
  }

  /**
   * Signs a PSBT built by the wallet (by `sendBegin`, `sendBtcBegin`, `createUtxosBegin`, `burnBegin`,
   * `inflateBegin` or `drainToBegin`). Before signing, it checks the PSBT: every input is the wallet's (taproot, key
   * path), the fee is positive and within the limits, at most one output pays outside the wallet, an RGB commitment
   * only comes with colorable inputs, and colorable inputs are only spent by RGB operations or a drain that destroys
   * assets. A PSBT from one of this account's `*Begin` methods is checked against what that call requested (the
   * operation, a witness invoice's output, the recipient, the UTXOs created); any other PSBT only against what its
   * own outputs say. The fee limits are `maxFeeSats`, `transactionMaxFee` for bitcoin sends, `transferMaxFee` for RGB
   * operations and `options.maxFee`; the lowest applies.
   *
   * What a `*Begin` call requested is only kept in memory (the last 32 PSBTs, until signed). A PSBT of unknown origin,
   * e.g. one read back from storage after a restart, may pay its one outside output to any address: pass
   * `approvedOutputs` with the payment's address and amount (an empty array if it must pay none), or start the
   * operation again.
   *
   * @param {string} psbt - The PSBT (base64).
   * @param {SignPsbtOptions} [options] - The options.
   * @returns {Promise<string>} The signed PSBT (base64).
   * @throws {ValueError} If the PSBT is not a transaction the wallet builds, or an option is not valid.
   * @throws {MaximumFeeExceededError} If the PSBT's fee exceeds a fee limit.
   * @throws {AssertionError} If the PSBT doesn't match what was requested (an `OnchainSigningError`). A refused PSBT of
   *   `sendBtcBegin`, `createUtxosBegin` or `drainToBegin` keeps its inputs reserved: release them with
   *   `abortPendingVanillaTx`.
   * @throws {DisposalError} If the account has been disposed.
   */
  async signPsbt (psbt, options = {}) {
    const { expectation, limit } = this._reviewOf(psbt, options)

    const { signedPsbt } = this._signChecked(psbt, expectation, limit)

    this._built.delete(psbt)

    return signedPsbt
  }

  /**
   * Checks a PSBT as `signPsbt` does, without signing it, and returns what the signer would sign: the txid, the fee,
   * the virtual size once signed, and the inputs and outputs with their role. Show it before calling `signPsbt`.
   *
   * @param {string} psbt - The PSBT (base64).
   * @param {SignPsbtOptions} [options] - The options, as for `signPsbt`.
   * @returns {Promise<PsbtPlan>} The signer's plan.
   * @throws {ValueError} If the PSBT is not a transaction the wallet builds, or an option is not valid.
   * @throws {MaximumFeeExceededError} If the PSBT's fee exceeds a fee limit.
   * @throws {AssertionError} If the PSBT doesn't match what was requested (an `OnchainSigningError`).
   * @throws {DisposalError} If the account has been disposed.
   */
  async inspectPsbt (psbt, options = {}) {
    const { expectation, limit } = this._reviewOf(psbt, options)

    return this._inspected(psbt, expectation, limit).plan
  }

  /**
   * Returns what a PSBT is checked against: what its `*Begin` call requested, or else what its outputs say, narrowed by
   * the caller's options.
   *
   * @private
   * @param {string} psbt - The PSBT (base64).
   * @param {SignPsbtOptions} options - The options.
   * @returns {{ expectation: Object, limit: { maxFee?: bigint, operation: string } }} The expectation and fee limit.
   */
  _reviewOf (psbt, options = {}) {
    const built = this._built.get(psbt)

    let expectation = built ?? this._expectationOf(psbt)

    if (options.approvedOutputs !== undefined) {
      if (!Array.isArray(options.approvedOutputs) || options.approvedOutputs.length > 1) {
        throw new ValueError('The approved outputs must be an array of at most one output.')
      }

      const approvedOutputs = options.approvedOutputs.map(output => {
        const amountSats = toInteger(output?.amount, 'amount')

        if (amountSats < 0n) {
          throw new ValueError('The amount must not be negative.')
        }

        return { scriptHex: addressScript(output.address, this._bitcoinNetwork), amountSats: amountSats.toString() }
      })

      expectation = { ...expectation, approvedOutputs }
    }

    const bitcoin = expectation.kind === 'btc-send' || expectation.kind === 'btc-drain'
    const rgb = expectation.kind === 'rgb-send' || expectation.kind === 'rgb-burn'

    const limits = [
      options.maxFee === undefined ? undefined : toInteger(options.maxFee, 'maximum fee'),
      bitcoin && this._config.transactionMaxFee !== undefined ? BigInt(this._config.transactionMaxFee) : undefined,
      rgb && this._config.transferMaxFee !== undefined ? BigInt(this._config.transferMaxFee) : undefined
    ].filter(limit => limit !== undefined)

    const maxFee = limits.length ? limits.reduce((a, b) => a < b ? a : b) : undefined

    return { expectation, limit: { maxFee, operation: bitcoin ? 'transaction' : rgb ? 'transfer' : 'psbt' } }
  }

  /**
   * Remembers what a PSBT built by a `*Begin` method must do. Only the last 32 are kept.
   *
   * @private
   * @param {string} psbt - The PSBT (base64).
   * @param {Object} expectation - The signer's expectation, without the maximum fee.
   * @returns {string} The PSBT.
   */
  _remember (psbt, expectation) {
    this._built.delete(psbt)

    if (this._built.size >= 32) {
      this._built.delete(this._built.keys().next().value)
    }

    this._built.set(psbt, expectation)

    return psbt
  }

  /**
   * Returns what the signer checks a PSBT of unknown origin against, from the PSBT's own outputs.
   *
   * @private
   * @param {string} psbt - The PSBT (base64).
   * @returns {Object} The signer's expectation, without the maximum fee.
   * @throws {ValueError} If the PSBT is not a transaction the wallet builds.
   */
  _expectationOf (psbt) {
    let outputs
    try {
      outputs = psbtOutputs(psbt, this._bitcoinNetwork)
    } catch {
      throw new ValueError('The psbt is not valid.')
    }

    const foreign = outputs.filter(o => o.owner === 'foreign')

    if (foreign.length > 1) {
      throw new ValueError('The psbt pays more than one output outside the wallet.')
    }

    const approvedOutputs = foreign.map(({ index, scriptHex, amountSats }) => ({ index, scriptHex, amountSats }))

    if (outputs.some(o => o.owner === 'commitment')) {
      return { kind: 'rgb-send', approvedOutputs }
    }

    if (foreign.length === 1) {
      return { kind: 'btc-send', approvedOutputs }
    }

    const colored = outputs.filter(o => o.owner === 'colored')

    if (colored.length > 0 && colored.every(o => o.amountSats === colored[0].amountSats)) {
      return { kind: 'rgb-output', expectedColorableOutputs: { count: colored.length, amountSats: colored[0].amountSats } }
    }

    throw new ValueError('The psbt is not a transaction the wallet builds.')
  }

  /**
   * Builds and signs a bitcoin send.
   *
   * @private
   * @param {RgbTransaction} tx - The transaction.
   * @returns {Promise<{ signedPsbt: string, plan: Object, wallet: Object, online: Object }>} The signed PSBT, the
   *   signer's plan, the rgb-lib wallet and the online session.
   */
  async _signedBtcSend (tx) {
    const skipSync = skipSyncOf(tx)

    const scriptHex = addressScript(tx.to, this._bitcoinNetwork)

    const amountSats = toInteger(tx.value, 'value')

    if (amountSats <= 0n) {
      throw new ValueError('The value must be positive.')
    }

    const feeRate = await this._feeRate(tx.feeRate)

    const online = await this._online()

    // rgb-lib ends only a send it saved, so this is no dry run: it reserves the inputs, released if the PSBT is refused.
    const wallet = await this._wallet()

    const psbt = await wallet.sendBtcBegin(online, tx.to, amountSats, BigInt(feeRate), skipSync, false)

    const { signedPsbt, plan } = await this._orAbort(wallet, psbt, () => this._signChecked(psbt, {
      kind: 'btc-send',
      approvedOutputs: [{ scriptHex, amountSats: amountSats.toString() }]
    }, { maxFee: this._config.transactionMaxFee, operation: 'transaction' }))

    return { signedPsbt, plan, wallet, online }
  }

  /**
   * Checks a PSBT against what the operation should do, then signs it.
   *
   * @private
   * @param {string} psbt - The PSBT, as built by rgb-lib.
   * @param {Object} expectation - The signer's expectation, without the maximum fee.
   * @param {Object} [limit] - A fee limit from the configuration, checked before signing.
   * @param {number | bigint} [limit.maxFee] - The maximum fee (in satoshis).
   * @param {string} [limit.operation] - The operation's name, for the error's message.
   * @returns {{ signedPsbt: string, plan: Object }} The signed PSBT and the signer's plan.
   * @throws {MaximumFeeExceededError} If the PSBT's fee exceeds `limit.maxFee`.
   * @throws {DisposalError} If the account has been disposed.
   */
  _signChecked (psbt, expectation, limit = {}) {
    const { signer, full, plan } = this._inspected(psbt, expectation, limit)

    return { signedPsbt: signer.sign(psbt, full, plan), plan }
  }

  /**
   * Checks a PSBT against what the operation should do and against a fee limit.
   *
   * @private
   * @param {string} psbt - The PSBT, as built by rgb-lib.
   * @param {Object} expectation - The signer's expectation, without the maximum fee.
   * @param {{ maxFee?: number | bigint, operation?: string }} [limit] - A fee limit from the configuration.
   * @returns {{ signer: Object, full: Object, plan: Object }} The signer, the full expectation and the signer's plan.
   * @throws {MaximumFeeExceededError} If the PSBT's fee exceeds `limit.maxFee`.
   * @throws {DisposalError} If the account has been disposed.
   */
  _inspected (psbt, expectation, limit = {}) {
    const signer = this._activeSigner

    const full = { approvedOutputs: [], maxFeeSats: this._maxFeeSats.toString(), ...expectation }

    const plan = signer.inspect(psbt, full)

    if (limit.maxFee !== undefined && BigInt(plan.feeSats) > BigInt(limit.maxFee)) {
      throw new MaximumFeeExceededError(`Exceeded maximum fee cost for ${limit.operation} operation.`)
    }

    return { signer, full, plan }
  }

  /**
   * Runs a function and, if it throws after an RGB operation was started, fails that operation so its allocations
   * are released. If failing it throws too, that error is attached to the original one as `cleanupError`.
   *
   * @private
   * @template T
   * @param {Object} wallet - The rgb-lib wallet the operation was started on.
   * @param {Object} online - The online session the operation was started with.
   * @param {bigint} batchTransferIdx - The operation's batch transfer index.
   * @param {() => Promise<T>} fn - The function.
   * @returns {Promise<T>} The function's result.
   */
  async _orFail (wallet, online, batchTransferIdx, fn) {
    try {
      return await fn()
    } catch (error) {
      if (typeof batchTransferIdx === 'bigint') {
        try {
          // The wallet the operation was started on: after a dispose, this._wallet() would throw instead.
          await wallet.failTransfers(online, batchTransferIdx, false, false)
        } catch (cleanupError) {
          if (error && typeof error === 'object') {
            error.cleanupError = cleanupError
          }
        }
      }

      throw error
    }
  }

  /**
   * Runs the rest of a bitcoin operation begun with rgb-lib; if it fails, aborts the operation, releasing the inputs
   * its begin reserved. An error of the abort is set as the original error's `cleanupError`.
   *
   * @private
   * @param {Object} wallet - The rgb-lib wallet the operation was begun on.
   * @param {string} psbt - The operation's PSBT (base64).
   * @param {() => any} fn - The rest of the operation.
   * @returns {Promise<any>} The result of `fn`.
   */
  async _orAbort (wallet, psbt, fn) {
    try {
      return await fn()
    } catch (error) {
      try {
        // The wallet the operation was begun on: after a dispose, this._wallet() would throw instead.
        await wallet.abortPendingVanillaTx(getPsbtTxid(psbt))
      } catch (cleanupError) {
        if (error && typeof error === 'object') {
          error.cleanupError = cleanupError
        }
      }

      throw error
    }
  }

  /**
   * Sends a transaction.
   *
   * @param {RgbTransaction | string} tx - The transaction, or a PSBT signed by `signTransaction` (base64).
   * @returns {Promise<TransactionResult>} The transaction's result.
   * @throws {ValueError} If the address is not valid for the wallet's network, the value is not positive, or the signed
   *   PSBT is not valid.
   * @throws {MaximumFeeExceededError} If the transaction's fee exceeds the maximum transaction fee option.
   * @throws {DisposalError} If the account has been disposed.
   */
  async sendTransaction (tx) {
    if (typeof tx === 'string') {
      const fee = signedPsbtFee(tx)

      if (this._config.transactionMaxFee !== undefined && fee > BigInt(this._config.transactionMaxFee)) {
        throw new MaximumFeeExceededError('Exceeded maximum fee cost for transaction operation.')
      }

      const wallet = await this._wallet()

      const online = await this._online()

      return { hash: await endOf(tx, () => wallet.sendBtcEnd(online, tx)), fee }
    }

    return this._exclusive(async () => {
      const { signedPsbt, plan, wallet, online } = await this._signedBtcSend(tx)

      const txid = await endOf(signedPsbt, () => wallet.sendBtcEnd(online, signedPsbt))

      return { hash: txid, fee: BigInt(plan.feeSats) }
    })
  }

  /**
   * Quotes the costs of a send transaction operation.
   *
   * @param {RgbTransaction | string} tx - The transaction, or a PSBT signed by `signTransaction` (base64).
   * @returns {Promise<Omit<TransactionResult, 'hash'>>} The transaction's quotes.
   * @throws {ValueError} If the transaction or the signed PSBT is not valid.
   */
  async quoteSendTransaction (tx) {
    if (typeof tx === 'string') {
      return { fee: signedPsbtFee(tx) }
    }

    return super.quoteSendTransaction(tx)
  }

  /**
   * Transfers an RGB asset to the recipient of an invoice.
   *
   * @param {TransferOptions} options - The transfer's options.
   * @returns {Promise<RgbTransferResult>} The transfer's result.
   * @throws {ValueError} If the options or the invoice are not valid for this wallet.
   * @throws {AssertionError} If the transaction doesn't pay a witness invoice's output as requested.
   * @throws {MaximumFeeExceededError} If the transfer's fee exceeds the maximum transfer fee option.
   * @throws {DisposalError} If the account has been disposed.
   */
  async transfer (options) {
    return this._exclusive(async () => {
      const plan = await this._transferPlan(options)

      const { recipientMap, feeRate, minConfirmations, expirationTimestamp, witness, witnessScriptHex, recipient } = plan

      const online = await this._online()

      const wallet = await this._wallet()

      const begin = await wallet.sendBegin(online, recipientMap, false, BigInt(feeRate),
        toInteger(minConfirmations, 'number of confirmations'), BigInt(expirationTimestamp), this._rgb.transportEndpoint,
        false)

      return this._orFail(wallet, online, begin.batchTransferIdx, async () => {
        const expectation = this._transferExpectation(begin.psbt, { witness, witnessScriptHex, recipient })

        const { signedPsbt, plan } = this._signChecked(begin.psbt, expectation,
          { maxFee: this._config.transferMaxFee, operation: 'transfer' })

        const result = await wallet.sendEnd(online, signedPsbt)

        return { hash: result.txid, fee: BigInt(plan.feeSats), batchTransferIdx: Number(result.batchTransferIdx) }
      })
    })
  }

  /**
   * Returns what the PSBT of a transfer must do: pay a witness invoice's output exactly what was requested.
   *
   * @private
   * @param {string} psbt - The PSBT (base64).
   * @param {{ witness: boolean, witnessScriptHex?: string, recipient: Object }} plan - The transfer's plan.
   * @returns {Object} The signer's expectation.
   * @throws {AssertionError} If the PSBT doesn't pay a witness invoice's output as requested.
   */
  _transferExpectation (psbt, { witness, witnessScriptHex, recipient }) {
    const approvedOutputs = []

    if (witness) {
      const amountSats = recipient.witnessData.amountSat.toString()

      const paying = psbtOutputs(psbt, this._bitcoinNetwork).filter(o => o.scriptHex === witnessScriptHex)

      if (paying.length !== 1 || paying[0].amountSats !== amountSats) {
        throw new AssertionError('The transfer does not pay the witness invoice the requested amount.')
      }

      approvedOutputs.push({ index: paying[0].index, scriptHex: witnessScriptHex, amountSats })
    }

    return { kind: 'rgb-send', approvedOutputs }
  }

  /**
   * Returns a read-only copy of the account. It uses the same rgb-lib wallet.
   *
   * @returns {Promise<WalletAccountReadOnlyRgb>} The read-only account.
   * @throws {DisposalError} If the account has been disposed.
   */
  async toReadOnlyAccount () {
    this._assertNotDisposed()

    return new WalletAccountReadOnlyRgb(undefined, {
      ...this._config,
      network: this._network,
      keys: this._activeSigner.identity,
      ...sharedWallet(this._rgb)
    })
  }

  /**
   * Disposes the wallet account, erasing the private keys from the memory and freeing the rgb-lib wallet. The keys are
   * erased before it returns; the wallet closes once the calls already made on it are done.
   *
   * Wait for the account's running operations (sends, transfers, a `*Begin` and its `*End`, `refresh`, `sync`) to
   * finish before disposing: `dispose()` waits only for the rgb-lib calls already made, not for the steps an
   * operation has still to make (signing, the end). An operation cut off this way fails and may leave its inputs
   * reserved: after opening the wallet again, check `listPendingVanillaTxs()` and release a PSBT that was never signed
   * with `abortPendingVanillaTx(txid)`, by the rule documented there.
   *
   * @returns {Promise<void>} Resolves once the rgb-lib wallet is closed and its data directory released; it never
   *   rejects. Await it before another process, or another wallet, opens the same data directory.
   */
  dispose () {
    if (this._keyPair?.privateKey) {
      sodium_memzero(this._keyPair.privateKey)

      this._keyPair.privateKey = null
    }

    if (this._signer) {
      this._signer.destroy()

      this._signer = null
    }

    if (this._vssSecrets) {
      sodium_memzero(this._vssSecrets.signingKey)

      this._vssSecrets = null
    }

    return super.dispose()
  }

  /**
   * Creates UTXOs that can hold RGB allocations. If the funds are short, fewer UTXOs are created.
   *
   * @param {Object} [options] - The options.
   * @param {number | bigint | string} [options.num] - The number of UTXOs to create (default: 5).
   * @param {number | bigint | string} [options.size] - The size of each UTXO (in satoshis, default: 1000).
   * @param {number} [options.feeRate] - The fee rate (in sat/vB).
   * @param {boolean} [options.upTo] - If true, only creates the UTXOs missing to have `num` free ones (default: false).
   * @param {boolean} [options.skipSync] - If true, rgb-lib picks the inputs without syncing the wallet with the indexer
   *   first (default: false).
   * @returns {Promise<CreateUtxosResult>} The operation's result.
   * @throws {ValueError} If the number of UTXOs is not between 1 and 255, or an option is not an integer.
   * @throws {AssertionError} If the transaction doesn't create the requested UTXOs.
   * @throws {DisposalError} If the account has been disposed.
   */
  async createUtxos (options = {}) {
    return this._exclusive(async () => {
      const { psbt, expectation, wallet, online } = await this._createUtxosPsbt(options)

      const { signedPsbt, plan } = await this._orAbort(wallet, psbt, () => this._signChecked(psbt, expectation))

      await endOf(signedPsbt, () => wallet.createUtxosEnd(online, signedPsbt))

      return { hash: plan.txid, count: expectation.expectedColorableOutputs.count, fee: BigInt(plan.feeSats) }
    })
  }

  /**
   * Begins a UTXO creation, reserving its inputs, and returns its PSBT and what it must do.
   *
   * @private
   * @param {Object} options - The options of `createUtxos`.
   * @returns {Promise<{ psbt: string, expectation: Object, wallet: Object, online: Object }>} The PSBT, the signer's
   *   expectation, the rgb-lib wallet and the online session.
   */
  async _createUtxosPsbt (options = {}) {
    const skipSync = skipSyncOf(options)
    const num = toInteger(options.num ?? 5, 'number of utxos')
    const size = toInteger(options.size ?? 1_000, 'utxo size')

    if (num < 1n || num > 255n) {
      throw new ValueError('The number of utxos must be between 1 and 255.')
    }

    const feeRate = await this._feeRate(options.feeRate)

    const online = await this._online()

    // rgb-lib ends only a UTXO creation it saved, so this is no dry run: it reserves the inputs, released if the PSBT
    // is refused.
    const wallet = await this._wallet()

    const psbt = await wallet.createUtxosBegin(online, !!options.upTo, num, size, BigInt(feeRate), skipSync, false)

    const count = psbtOutputs(psbt, this._bitcoinNetwork).filter(o => o.owner === 'colored').length

    if (count < 1 || count > num) {
      await this._orAbort(wallet, psbt, () => {
        throw new AssertionError('The transaction does not create the requested utxos.')
      })
    }

    return {
      psbt,
      expectation: { kind: 'rgb-output', expectedColorableOutputs: { count, amountSats: String(size) } },
      wallet,
      online
    }
  }

  /**
   * Sends all the wallet's bitcoin to an address. rgb-lib drains every UTXO, including those that can hold RGB
   * allocations; if any is spent, `destroyAssets` must be true, since the assets on it are lost. The wallet is not
   * usable afterwards.
   *
   * A drain also spends the inputs that pending bitcoin sends, UTXO creations or drains reserved. Before draining,
   * check `listPendingVanillaTxs()` and release the ones you don't need with `abortPendingVanillaTx(txid)`, by the
   * rule documented there.
   *
   * @param {Object} options - The options.
   * @param {string} options.address - The recipient's bitcoin address.
   * @param {boolean} [options.destroyAssets] - If true, allows spending UTXOs that can hold RGB allocations.
   * @param {number} [options.feeRate] - The fee rate (in sat/vB).
   * @returns {Promise<TransactionResult>} The transaction's result.
   * @throws {ValueError} If the address is not valid, or the drain spends UTXOs that can hold RGB allocations and
   *   `destroyAssets` is not true.
   * @throws {AssertionError} If the transaction doesn't pay the requested address.
   * @throws {DisposalError} If the account has been disposed.
   */
  async drainTo (options) {
    return this._exclusive(async () => {
      const { psbt, expectation, wallet, online } = await this._drainPsbt(options)

      const { signedPsbt, plan } = await this._orAbort(wallet, psbt, () => this._signChecked(psbt, expectation,
        { maxFee: this._config.transactionMaxFee, operation: 'transaction' }))

      const txid = await endOf(signedPsbt, () => wallet.drainToEnd(online, signedPsbt))

      return { hash: txid, fee: BigInt(plan.feeSats) }
    })
  }

  /**
   * Begins a drain, reserving its inputs, and returns its PSBT and what it must do.
   *
   * @private
   * @param {Object} options - The options of `drainTo`.
   * @returns {Promise<{ psbt: string, expectation: Object, wallet: Object, online: Object }>} The PSBT, the signer's
   *   expectation, the rgb-lib wallet and the online session.
   */
  async _drainPsbt (options) {
    const scriptHex = addressScript(options.address, this._bitcoinNetwork)

    const feeRate = await this._feeRate(options.feeRate)

    const online = await this._online()

    // rgb-lib ends only a drain it saved, so this is no dry run: it reserves the inputs, released if the drain is
    // refused.
    const wallet = await this._wallet()

    const psbt = await wallet.drainToBegin(online, options.address, BigInt(feeRate), false)

    const expectation = await this._orAbort(wallet, psbt, () => {
      const spendsColored = psbtInputs(psbt, this._bitcoinNetwork).some(i => i.owner === 'colored')

      if (spendsColored && options.destroyAssets !== true) {
        throw new ValueError('The drain spends utxos that can hold RGB assets: set destroyAssets to true to accept losing them.')
      }

      const outputs = psbtOutputs(psbt, this._bitcoinNetwork).filter(o => o.owner === 'foreign')

      if (outputs.length !== 1 || outputs[0].scriptHex !== scriptHex) {
        throw new AssertionError('The drain transaction does not pay the requested address.')
      }

      return {
        kind: spendsColored ? 'btc-drain' : 'btc-send',
        approvedOutputs: [{ index: outputs[0].index, scriptHex, amountSats: outputs[0].amountSats }]
      }
    })

    return { psbt, expectation, wallet, online }
  }

  /**
   * Creates an invoice to receive an RGB asset.
   *
   * @param {Object} [options] - The options.
   * @param {string} [options.assetId] - The asset to receive. If not set, any asset.
   * @param {number | bigint | string} [options.amount] - The amount to receive. If not set, any amount.
   * @param {boolean} [options.witness] - If true, receives to a new output paid by the sender instead of blinding one
   *   of the wallet's UTXOs.
   * @param {number | bigint | string} [options.durationSeconds] - The invoice's lifetime (in seconds, default: 86400).
   * @param {number | bigint | string} [options.expirationTimestamp] - The invoice's expiration (unix time, in seconds).
   *   If set, `durationSeconds` is ignored.
   * @param {number | bigint | string} [options.minConfirmations] - The confirmations required (default: 1).
   * @param {string[]} [options.transportEndpoints] - The RGB proxy, at most 1 (default: the configured one).
   * @returns {Promise<Object>} rgb-lib's receive data (invoice, recipient id, expiration timestamp, ...).
   * @throws {DisposalError} If the account has been disposed.
   */
  async receiveAsset (options = {}) {
    const assignment = options.amount === undefined ? 'Any' : { Fungible: toInteger(options.amount, 'amount') }
    const policy = options.amount === undefined ? 'Whatever' : 'Exact'

    const expiration = options.expirationTimestamp !== undefined && options.expirationTimestamp !== null
      ? toInteger(options.expirationTimestamp, 'expiration timestamp')
      : BigInt(Math.floor(Date.now() / 1000)) + toInteger(options.durationSeconds ?? 86_400, 'duration')

    const endpoints = options.transportEndpoints ?? [this._rgb.transportEndpoint]

    // The proxies reserve the recipient id, so they need the online session.
    const online = endpoints.length ? await this._online() : null

    const args = [online, options.assetId ?? null, assignment, policy, expiration, endpoints,
      toInteger(options.minConfirmations ?? 1, 'number of confirmations'), null, null]

    return options.witness ? await (await this._wallet()).witnessReceive(...args, null) : await (await this._wallet()).blindReceive(...args)
  }

  /**
   * Issues a non-inflatable asset (NIA).
   *
   * @param {{ ticker: string, name: string, precision: number | bigint | string, amounts: Array<number | bigint | string> }} options - The
   *   asset's ticker, name and precision, and the amounts to issue.
   * @returns {Promise<Object>} The issued asset.
   */
  async issueAssetNia (options) {
    return (await this._wallet()).issueAssetNia(options.ticker, options.name, toInteger(options.precision, 'precision'),
      amountsOf(options.amounts))
  }

  /**
   * Issues a collectible fungible asset (CFA).
   *
   * @param {{ name: string, details?: string, precision: number | bigint | string, amounts: Array<number | bigint | string>, filePath?: string }} options -
   *   The asset's name, details and precision, the amounts to issue, and an optional media file.
   * @returns {Promise<Object>} The issued asset.
   */
  async issueAssetCfa (options) {
    return (await this._wallet()).issueAssetCfa(options.name, options.details ?? null, toInteger(options.precision, 'precision'),
      amountsOf(options.amounts), options.filePath ?? null)
  }

  /**
   * Issues a unique digital asset (UDA).
   *
   * @param {{ ticker: string, name: string, details?: string, precision: number | bigint | string, mediaFilePath?: string, attachmentsFilePaths?: string[] }} options -
   *   The asset's ticker, name, details and precision, and its media and attachment files.
   * @returns {Promise<Object>} The issued asset.
   */
  async issueAssetUda (options) {
    return (await this._wallet()).issueAssetUda(options.ticker, options.name, options.details ?? null,
      toInteger(options.precision, 'precision'), options.mediaFilePath ?? null, options.attachmentsFilePaths ?? [])
  }

  /**
   * Issues an inflatable fungible asset (IFA).
   *
   * @param {{ ticker?: string | null, name: string, precision: number | bigint | string, amounts: Array<number | bigint | string>, inflationAmounts?: Array<number | bigint | string>, rejectListUrl?: string, rejectListUrlOpt?: string }} options -
   *   The asset's ticker (optional; rgb-lib checks it as a Unicode ticker, `InvalidTicker` otherwise), name and
   *   precision, the amounts to issue, the inflation rights, and an optional reject list (`rejectListUrlOpt` is the
   *   2.x name of `rejectListUrl`).
   * @returns {Promise<Object>} The issued asset.
   */
  async issueAssetIfa (options) {
    return (await this._wallet()).issueAssetIfa(options.ticker ?? null, options.name, toInteger(options.precision, 'precision'),
      amountsOf(options.amounts), amountsOf(options.inflationAmounts ?? []),
      options.rejectListUrl ?? options.rejectListUrlOpt ?? null, false, null,
      false)
  }

  /**
   * Inflates an inflatable fungible asset (IFA).
   *
   * @param {{ assetId: string, amounts: Array<number | bigint | string>, feeRate?: number, minConfirmations?: number | bigint | string }} options -
   *   The asset's id, the amounts to issue, the fee rate (in sat/vB) and the confirmations required.
   * @returns {Promise<RgbTransferResult>} The operation's result.
   * @throws {DisposalError} If the account has been disposed.
   */
  async inflate (options) {
    return this._exclusive(async () => {
      const { begin, wallet, online } = await this._inflatePsbt(options)

      return this._orFail(wallet, online, begin.batchTransferIdx, async () => {
        const { signedPsbt, plan } = this._signChecked(begin.psbt, { kind: 'rgb-send' },
          { maxFee: this._config.transferMaxFee, operation: 'transfer' })

        const result = await wallet.inflateEnd(online, signedPsbt)

        return { hash: result.txid, fee: BigInt(plan.feeSats), batchTransferIdx: Number(result.batchTransferIdx) }
      })
    })
  }

  /**
   * Starts an inflation: builds its PSBT and reserves its allocations.
   *
   * @private
   * @param {Object} options - The options of `inflate`.
   * @returns {Promise<{ begin: { psbt: string, batchTransferIdx: bigint }, wallet: Object, online: Object }>} rgb-lib's
   *   result, the rgb-lib wallet and the online session.
   */
  async _inflatePsbt (options) {
    const feeRate = await this._feeRate(options.feeRate)

    const online = await this._online()

    const wallet = await this._wallet()

    const begin = await wallet.inflateBegin(online, options.assetId, amountsOf(options.amounts), BigInt(feeRate),
      toInteger(options.minConfirmations ?? 1, 'number of confirmations'), false)

    return { begin, wallet, online }
  }

  /**
   * Burns an amount of an RGB asset. Only IFA and BFA assets can be burned.
   *
   * @param {{ assetId: string, amount: number | bigint | string, reason?: string, feeRate?: number, minConfirmations?: number | bigint | string }} options -
   *   The asset's id, the amount to burn, the reason (32 bytes, hex), the fee rate (in sat/vB) and the confirmations
   *   required.
   * @returns {Promise<RgbTransferResult>} The operation's result.
   * @throws {ValueError} If the reason is not 32 bytes in hex.
   * @throws {DisposalError} If the account has been disposed.
   */
  async burn (options) {
    return this._exclusive(async () => {
      const { begin, wallet, online } = await this._burnPsbt(options)

      return this._orFail(wallet, online, begin.batchTransferIdx, async () => {
        const { signedPsbt, plan } = this._signChecked(begin.psbt, { kind: 'rgb-burn' },
          { maxFee: this._config.transferMaxFee, operation: 'transfer' })

        const result = await wallet.burnEnd(online, signedPsbt)

        return { hash: result.txid, fee: BigInt(plan.feeSats), batchTransferIdx: Number(result.batchTransferIdx) }
      })
    })
  }

  /**
   * Starts a burn: builds its PSBT and reserves its allocations.
   *
   * @private
   * @param {Object} options - The options of `burn`.
   * @returns {Promise<{ begin: { psbt: string, batchTransferIdx: bigint }, wallet: Object, online: Object }>} rgb-lib's
   *   result, the rgb-lib wallet and the online session.
   * @throws {ValueError} If the reason is not 32 bytes in hex.
   */
  async _burnPsbt (options) {
    if (options.reason !== undefined && options.reason !== null && !BURN_REASON_REGEX.test(options.reason)) {
      throw new ValueError('The burn reason must be 32 bytes, in hex (64 characters).')
    }

    const feeRate = await this._feeRate(options.feeRate)

    const online = await this._online()

    const wallet = await this._wallet()

    const begin = await wallet.burnBegin(online, options.assetId, toInteger(options.amount, 'amount'),
      options.reason ?? null, BigInt(feeRate), toInteger(options.minConfirmations ?? 1, 'number of confirmations'), false)

    return { begin, wallet, online }
  }

  /**
   * Refreshes the pending transfers: fetches consignments and acknowledgements, broadcasts and settles.
   *
   * @param {string} [assetId] - If set, only refreshes the transfers of this asset.
   * @param {Object} [options] - The refresh's options.
   * @param {boolean} [options.skipSync] - If true, does not sync the wallet with the indexer before checking incoming
   *   witness transfers (default: false). The refresh still needs the indexer and the RGB proxy.
   * @returns {Promise<Object>} The refresh's result, per transfer.
   */
  async refresh (assetId, options) {
    const skipSync = skipSyncOf(options)

    return (await this._wallet()).refresh(await this._online(), assetId ?? null, [], skipSync)
  }

  /**
   * Syncs the wallet with the indexer.
   *
   * @param {Object} options - rgb-lib's sync options (e.g. `{ keychain: 'Colored', strategy: 'FullSync' }`, or
   *   `{ keychain: { Vanilla: { lookback: 20 } }, strategy: 'FullSync' }`).
   * @returns {Promise<void>}
   * @throws {ValueError} If the vanilla keychain's lookback is not an integer.
   */
  async sync (options) {
    const vanilla = options?.keychain?.Vanilla

    // rgb-lib takes the lookback as BigInt; the caller's object is left as is
    const syncOptions = vanilla
      ? { ...options, keychain: { Vanilla: { ...vanilla, lookback: toInteger(vanilla.lookback, 'lookback') } } }
      : options

    return (await this._wallet()).sync(await this._online(), syncOptions)
  }

  /**
   * Fails pending transfers, releasing their allocations.
   *
   * @param {{ batchTransferIdx?: number | bigint | string, noAssetOnly?: boolean, skipSync?: boolean } | number | bigint | string} [options] -
   *   The transfer to fail, or just its batch transfer index. If not set, all eligible transfers. If `skipSync` is
   *   true, the wallet is not synced with the indexer first (default: false).
   * @returns {Promise<boolean>} True if any transfer was failed.
   */
  async failTransfers (options = {}) {
    if (typeof options !== 'object' || options === null) {
      options = { batchTransferIdx: options }
    }

    const skipSync = skipSyncOf(options)

    return (await this._wallet()).failTransfers(await this._online(), batchIndexOf(options.batchTransferIdx),
      !!options.noAssetOnly, skipSync)
  }

  /**
   * Deletes failed transfers.
   *
   * @param {{ batchTransferIdx?: number | bigint | string, noAssetOnly?: boolean }} [options] - The transfer to delete. If not set, all
   *   failed transfers.
   * @returns {Promise<boolean>} True if any transfer was deleted.
   */
  async deleteTransfers (options = {}) {
    return (await this._wallet()).deleteTransfers(batchIndexOf(options.batchTransferIdx), !!options.noAssetOnly)
  }

  /**
   * Writes an encrypted backup of the wallet's state.
   *
   * @param {{ backupPath: string, password: string }} options - The backup file's path and password.
   * @returns {Promise<void>}
   */
  async createBackup (options) {
    const wallet = await this._wallet()

    // rgb-lib's backup() clears its backup-required flag, which does not tell a file from a VSS upload: a VSS upload
    // is recorded as due first. Always, not only if backupInfo() says the wallet changed: another operation can
    // change it between the two calls, and the file backup would then clear the flag of a change the VSS server has
    // not got.
    if (this._vss || fs.existsSync(path.join(this._walletDir, VSS_STATE_FILE))) {
      markVssBackupDue(this._walletDir)
    }

    await wallet.backup(options.backupPath, options.password)
  }

  /**
   * Returns whether the wallet's state changed since the last backup.
   *
   * @returns {Promise<boolean>} True if a new backup is needed.
   */
  async backupInfo () {
    return (await this._wallet()).backupInfo()
  }

  /**
   * Uploads the wallet's state to the VSS server of the configuration's `vss` option: rgb-lib's encrypted backup
   * archive, encrypted again with a key derived from the seed.
   *
   * The upload replaces only the server version this wallet last uploaded or restored. If the server holds another
   * one, it rejects with `VSS_VERSION_CONFLICT` and the server copy stays. If this wallet's state is the one to keep
   * (it is the only install, and lost track of the server version, e.g. after a restore from a backup file), read the
   * server version with `vssBackupInfo()` and upload over it with `replaceVersion`. If another install holds the newer
   * state, restore it with `WalletManagerRgb#restoreAccountFromVss({ overwrite: true })` instead.
   *
   * @param {{ replaceVersion?: number }} [options] - `replaceVersion`: the server version to replace, as
   *   `vssBackupInfo()` returned it; the upload still conflicts if the server holds another one.
   * @returns {Promise<{ version: number }>} The server version of the new backup.
   * @throws {VssError} `VSS_DISABLED` if VSS is off (`vss: null`, or regtest and signet_custom without `vss.url`); `VSS_VERSION_CONFLICT`, `VSS_AUTH`,
   *   `VSS_NETWORK` or `VSS_ERROR` if the upload fails.
   * @throws {ValueError} If `replaceVersion` is not a positive integer.
   * @throws {DisposalError} If the account has been disposed.
   */
  vssBackup (options = {}) {
    if (options === null || typeof options !== 'object') throw new ValueError('The options must be an object.')

    const { replaceVersion } = options

    if (replaceVersion !== undefined && (!Number.isSafeInteger(replaceVersion) || replaceVersion < 1)) {
      throw new ValueError('replaceVersion must be a positive integer: a server version from vssBackupInfo().')
    }

    return this._vssOperation(async () => {
      const wallet = await this._wallet()
      const walletDir = this._walletDir
      const { client, password } = vssClientOf(this._vss, this._vssSecrets, this._vssWallet)

      try {
        removeStaleTemporaryFiles(this._config.dataDir)
        removeStaleTemporaryFiles(walletDir)

        // rgb-lib's backup() marks the wallet as backed up, so the pending upload is recorded first: an upload that
        // fails, or that the app is killed in, still reads as a backup due.
        let state = markVssBackupDue(walletDir)

        if (replaceVersion !== undefined) {
          // The caller's server version takes the place of the one this wallet lost track of.
          state = { ...state, targets: { ...state.targets, [client.target]: { version: replaceVersion, attempts: [] } } }
        }

        const revision = state.revision

        // Saves the upload's progress over the state on disk: a change marked while the upload runs (a file backup's
        // mark, by `createBackup`) keeps the backup due. Nothing is saved, nor sent, once the account is disposed.
        const save = (next, done = false) => {
          this._assertOpen()

          const current = readVssState(walletDir)
          const changed = current.revision !== revision

          writeVssState(walletDir, {
            ...next,
            revision: current.revision,
            pending: next.pending || changed,
            lastError: done ? null : current.lastError
          })
        }

        const file = temporaryPath(this._config.dataDir, 'vss-backup')
        let archive
        try {
          await wallet.backup(file, password)
          archive = new Uint8Array(fs.readFileSync(file))
        } finally {
          fs.rmSync(file, { force: true })
        }

        let uploaded
        try {
          uploaded = await uploadBackup(client, archive, state, async (next) => save(next))
        } catch (error) {
          this._saveVssError(walletDir, error)

          throw error
        }

        try {
          save(uploaded.state, true)
        } catch {
          // The upload is done. If this is not saved, a backup reads as due, and the next upload recognizes this one
          // as its own.
        }

        return { version: uploaded.version }
      } finally {
        client.dispose()
      }
    })
  }

  /**
   * Returns what the VSS server holds for this wallet, and whether the local state needs a new upload. The server is
   * asked for its version only, not the backup.
   *
   * @param {{ offline?: boolean }} [options] - `offline`: answer from the local state only, without the server
   *   (`backupExists` and `serverVersion` are then null).
   * @returns {Promise<{ backupExists: boolean | null, serverVersion: number | null, knownVersion: number | null,
   *   backupRequired: boolean, lastBackupError: string | null }>} `knownVersion` is the server version this wallet
   *   last uploaded or restored; an upload conflicts unless it equals `serverVersion`.
   * @throws {VssError} `VSS_DISABLED` if VSS is off (`vss: null`, or regtest and signet_custom without `vss.url`); `VSS_AUTH`, `VSS_NETWORK` or
   *   `VSS_ERROR` if the server can't be read.
   * @throws {DisposalError} If the account has been disposed.
   */
  async vssBackupInfo (options = {}) {
    if (options === null || typeof options !== 'object') throw new ValueError('The options must be an object.')

    const local = async () => {
      const wallet = await this._wallet()
      const { client } = vssClientOf(this._vss, this._vssSecrets, this._vssWallet)
      client.dispose()
      const state = readVssState(this._walletDir)
      const knownVersion = state.targets[client.target]?.version ?? null
      return {
        knownVersion,
        // Due if no upload is known, one is pending (also one a file backup took over), or the wallet changed since
        // its last backup.
        backupRequired: knownVersion === null || state.pending || !!(await wallet.backupInfo()),
        lastBackupError: state.lastError
      }
    }

    if (options.offline) {
      return { backupExists: null, serverVersion: null, ...(await local()) }
    }

    return this._vssOperation(async () => {
      const { client } = vssClientOf(this._vss, this._vssSecrets, this._vssWallet)
      let serverVersion
      try {
        serverVersion = await client.version()
      } finally {
        client.dispose()
      }
      const info = await local()

      return {
        backupExists: serverVersion !== undefined,
        serverVersion: serverVersion ?? null,
        ...info,
        // Also due if the server holds no copy, or not the one this wallet uploaded or restored.
        backupRequired: info.backupRequired || serverVersion !== info.knownVersion
      }
    })
  }

  /**
   * Runs an operation of several rgb-lib calls (build a PSBT, sign it, broadcast it) after the account's other such
   * operations, so their calls don't interleave (e.g. two sends picking the same inputs).
   *
   * @private
   * @template T
   * @param {() => Promise<T>} operation - The operation.
   * @returns {Promise<T>} The operation's result.
   * @throws {DisposalError} If the account has been disposed.
   */
  _exclusive (operation) {
    this._assertNotDisposed()

    return this._rgb.exclusive(operation)
  }

  /**
   * Throws if the account has been disposed.
   *
   * @private
   * @throws {DisposalError} If the account has been disposed.
   */
  _assertOpen () {
    this._assertNotDisposed()
  }

  /**
   * Records the error of a failed upload in the VSS state.
   *
   * @private
   */
  _saveVssError (walletDir, error) {
    try {
      this._assertOpen()

      writeVssState(walletDir, { ...readVssState(walletDir), lastError: error instanceof Error ? error.message : String(error) })
    } catch {
      // Disposed, or the state can't be written: the error is still thrown to the caller.
    }
  }

  /**
   * The rgb-lib wallet's directory.
   *
   * @private
   * @type {string}
   */
  get _walletDir () {
    return path.join(this._config.dataDir, this._activeSigner.identity.masterFingerprint)
  }

  /** @private */
  get _vssWallet () {
    return { masterFingerprint: this._activeSigner.identity.masterFingerprint, network: this._network }
  }

  /**
   * Runs VSS operations one at a time.
   *
   * @private
   */
  _vssOperation (work) {
    const run = this._vssQueue.then(() => work())

    this._vssQueue = run.catch(() => undefined)

    return run
  }

  // ==========================================================================
  // Methods of the 2.x API, kept on top of rgb-lib master
  // ==========================================================================

  /**
   * Returns the rgb-lib wallet, to reach rgb-lib methods the account does not wrap. Its methods follow rgb-lib's
   * napi bindings (`rgb-lib-bare` on Bare, `rgb-lib` on Node.js): they are async, take the online session
   * first and integers as BigInt, and their errors carry rgb-lib's error name as `code`. A PSBT from one of its
   * `*Begin` methods can be signed with `signPsbt`. Don't close it: `dispose()` does.
   *
   * @returns {Promise<Object>} The rgb-lib wallet.
   * @throws {DisposalError} If the account has been disposed.
   */
  async getRgbWallet () {
    return this._wallet()
  }

  /**
   * Returns the rgb-lib online session, connecting to the indexer on first use. Pass it to the rgb-lib wallet's
   * methods that need one.
   *
   * @returns {Promise<Object>} The online session.
   * @throws {DisposalError} If the account has been disposed.
   */
  async getRgbOnline () {
    return this._online()
  }

  /**
   * Returns a page of the account's RGB transfers.
   *
   * @param {Object} [options] - The options.
   * @param {string} [options.assetId] - If set, only the transfers of this asset.
   * @param {number} [options.limit] - The number of transfers to return (default: 10).
   * @param {number} [options.skip] - The number of transfers to skip (default: 0).
   * @returns {Promise<Array<Object>>} The transfers.
   */
  async getTransfers (options = {}) {
    const { assetId, limit = 10, skip = 0 } = options

    return (await this.listTransfers(assetId)).slice(skip, skip + limit)
  }

  /**
   * Estimates the fee rate for a transaction to confirm within a number of blocks (same as `getFeeRate`).
   *
   * @param {number | bigint | string} [blocks] - The number of blocks (default: 6).
   * @returns {Promise<number>} The fee rate (in sat/vB, at least 1).
   */
  async estimateFeeRate (blocks) {
    return this.getFeeRate(blocks)
  }

  /**
   * Refreshes all the pending transfers (same as `refresh()`).
   *
   * @returns {Promise<Object>} The refresh's result, per transfer.
   */
  async refreshWallet () {
    return this.refresh()
  }

  /**
   * Syncs both keychains of the wallet with the indexer: the colored one, then the vanilla one.
   */
  async syncWallet () {
    await this.sync({ keychain: 'Colored', strategy: 'FullSync' })
    await this.sync({ keychain: { Vanilla: { lookback: 0 } }, strategy: 'FullSync' })
  }

  /**
   * Returns the account's address and bitcoin balance.
   *
   * @param {RgbReadOptions} [options] - The read's options.
   * @returns {Promise<{ address: string, btcBalance: Object }>} The address and rgb-lib's bitcoin balance (vanilla and
   *   colored; settled, future and spendable).
   */
  async registerWallet (options) {
    const skipSync = skipSyncOf(options)
    const address = await this.getAddress()
    const btcBalance = await (await this._wallet()).getBtcBalance(await this._readOnline(skipSync), skipSync)

    return { address, btcBalance }
  }

  /**
   * Restores an encrypted backup into a directory. To open the account on it, use `WalletAccountRgb.fromBackup` or
   * `WalletManagerRgb#restoreAccountFromBackup`. The target wallet must be closed; rgb-lib rejects an open wallet.
   * After `WalletRestoreIncomplete`, restore the backup again before opening it.
   *
   * @param {{ backupFilePath: string, password: string, dataDir: string }} params - The backup file's path, its password
   *   and the directory to restore into.
   * @returns {Promise<void>}
   * @throws {ValueError} If a parameter is missing.
   */
  async restoreFromBackup (params = {}) {
    if (!params.backupFilePath || !params.password || !params.dataDir) {
      throw new ValueError('The backup file\'s path, the password and the data directory are required.')
    }

    const walletDir = path.join(params.dataDir, this._activeSigner.identity.masterFingerprint)
    const held = holdsWallet(walletDir)

    const result = await rgblib.restoreBackup(params.backupFilePath, params.password, params.dataDir)

    // The archive's VSS state is that of the wallet it was made from: a file restore knows no server version.
    if (!held) forgetVssState(walletDir)

    return result
  }

  /**
   * Starts an RGB transfer: builds its PSBT and reserves its allocations. Sign it with `signPsbt` and finish it with
   * `sendEnd`, or release it with `failTransfers`.
   *
   * @param {Object} options - The options.
   * @param {string} options.invoice - The recipient's RGB invoice.
   * @param {string} [options.assetId] - The asset to send (default: the invoice's).
   * @param {number | bigint | string} options.amount - The amount to send.
   * @param {{ amountSat: number | bigint | string, blinding?: number | bigint | string }} [options.witnessData] - For a
   *   witness invoice, the bitcoin paid to its output and an optional blinding.
   * @param {number} [options.feeRate] - The fee rate (in sat/vB).
   * @param {number | bigint | string} [options.minConfirmations] - The confirmations required (default: 1).
   * @returns {Promise<{ psbt: string, batchTransferIdx: number }>} The unsigned PSBT (base64) and the index of the
   *   transfer batch, for `failTransfers`.
   * @throws {ValueError} If the options or the invoice are not valid for this wallet.
   * @throws {DisposalError} If the account has been disposed.
   */
  async sendBegin (options) {
    const assetId = options?.assetId ?? (options?.invoice ? (await rgblib.invoiceData(options.invoice)).assetId : undefined)

    const plan = await this._transferPlan({ ...options, token: assetId, recipient: options?.invoice })

    const wallet = await this._wallet()

    const online = await this._online()

    const begin = await wallet.sendBegin(online, plan.recipientMap, false, BigInt(plan.feeRate),
      toInteger(plan.minConfirmations, 'number of confirmations'), BigInt(plan.expirationTimestamp),
      this._rgb.transportEndpoint, false)

    return this._begun(wallet, online, begin, () => this._transferExpectation(begin.psbt, plan))
  }

  /**
   * Remembers what the PSBT of a started RGB operation must do. If that can't be told, fails the operation.
   *
   * @private
   * @param {Object} wallet - The rgb-lib wallet the operation was started on.
   * @param {Object} online - The online session the operation was started with.
   * @param {{ psbt: string, batchTransferIdx: bigint }} begin - rgb-lib's result.
   * @param {() => Object} expectationOf - Returns the signer's expectation.
   * @returns {Promise<{ psbt: string, batchTransferIdx: number }>} The PSBT and the batch transfer index.
   */
  async _begun (wallet, online, begin, expectationOf) {
    return this._orFail(wallet, online, begin.batchTransferIdx, async () => {
      this._remember(begin.psbt, expectationOf())

      return { psbt: begin.psbt, batchTransferIdx: Number(begin.batchTransferIdx) }
    })
  }

  /**
   * Finishes an RGB transfer started by `sendBegin`: posts the consignment and broadcasts the signed PSBT.
   * Keep the signed PSBT for retryable failures. `SendCancelled` means the consignment could not be posted and the
   * signed transaction was revoked: the send can no longer complete. Release its allocations with
   * `failTransfers(batchTransferIdx)`, then start a new send. `CannotEndTransfer` means the send was already ended or
   * failed: check its status (`refresh`, `getTransfers`) instead of retrying it.
   *
   * @param {{ signedPsbt: string }} options - The signed PSBT (base64).
   * @returns {Promise<RgbOperationResult>} The transaction's id and the batch transfer index.
   * @throws {DisposalError} If the account has been disposed.
   */
  async sendEnd (options) {
    return operationResult(await (await this._wallet()).sendEnd(await this._online(), options.signedPsbt))
  }

  /**
   * Starts a bitcoin send: builds its PSBT and reserves its inputs. Sign it with `signPsbt` and send it with
   * `sendBtcEnd`, or release the inputs with `abortPendingVanillaTx`.
   *
   * @param {{ to?: string, address?: string, value?: number | bigint | string, amount?: number | bigint | string, feeRate?: number, skipSync?: boolean }} options -
   *   The recipient's address (`to` or `address`), the amount in satoshis (`value` or `amount`), the fee rate, and
   *   whether to pick the inputs without syncing the wallet with the indexer first (`skipSync`, default: false).
   * @returns {Promise<string>} The unsigned PSBT (base64).
   * @throws {ValueError} If the address is not valid for the wallet's network, or the amount is not positive.
   * @throws {DisposalError} If the account has been disposed.
   */
  async sendBtcBegin (options) {
    const skipSync = skipSyncOf(options)
    const address = options.to ?? options.address
    const amountSats = toInteger(options.value ?? options.amount, 'value')

    const scriptHex = addressScript(address, this._bitcoinNetwork)

    if (amountSats <= 0n) {
      throw new ValueError('The value must be positive.')
    }

    const feeRate = await this._feeRate(options.feeRate)

    const psbt = await (await this._wallet()).sendBtcBegin(await this._online(), address, amountSats, BigInt(feeRate),
      skipSync, false)

    return this._remember(psbt, { kind: 'btc-send', approvedOutputs: [{ scriptHex, amountSats: amountSats.toString() }] })
  }

  /**
   * Broadcasts a bitcoin send signed with `signPsbt`.
   *
   * @param {{ signedPsbt: string }} options - The signed PSBT (base64).
   * @returns {Promise<string>} The transaction's id.
   * @throws {DisposalError} If the account has been disposed.
   */
  async sendBtcEnd (options) {
    const wallet = await this._wallet()

    const online = await this._online()

    return endOf(options.signedPsbt, () => wallet.sendBtcEnd(online, options.signedPsbt))
  }

  /**
   * Starts a UTXO creation: builds its PSBT and reserves its inputs. Sign it with `signPsbt` and finish it with
   * `createUtxosEnd`, or release the inputs with `abortPendingVanillaTx`.
   *
   * @param {{ upTo?: boolean, num?: number | bigint | string, size?: number | bigint | string, feeRate?: number, skipSync?: boolean }} [options] -
   *   Whether to only create the missing UTXOs, how many (default: 5), their size (in satoshis, default: 1000), the
   *   fee rate, and whether to pick the inputs without syncing the wallet with the indexer first (`skipSync`,
   *   default: false).
   * @returns {Promise<string>} The unsigned PSBT (base64).
   * @throws {ValueError} If the number of UTXOs is not between 1 and 255, or an option is not an integer.
   * @throws {AssertionError} If the transaction doesn't create the requested UTXOs.
   * @throws {DisposalError} If the account has been disposed.
   */
  async createUtxosBegin (options = {}) {
    const { psbt, expectation } = await this._createUtxosPsbt(options)

    return this._remember(psbt, expectation)
  }

  /**
   * Broadcasts a UTXO creation signed with `signPsbt`.
   *
   * @param {{ signedPsbt: string }} options - The signed PSBT (base64).
   * @returns {Promise<number>} The number of UTXOs created.
   * @throws {DisposalError} If the account has been disposed.
   */
  async createUtxosEnd (options) {
    const wallet = await this._wallet()

    const online = await this._online()

    return Number(await endOf(options.signedPsbt, () => wallet.createUtxosEnd(online, options.signedPsbt)))
  }

  /**
   * Starts a burn: builds its PSBT and reserves its allocations. Sign it with `signPsbt` and finish it with `burnEnd`,
   * or release it with `failTransfers(batchTransferIdx)`. Only IFA and BFA assets can be burned.
   *
   * @param {{ assetId: string, amount: number | bigint | string, reason?: string, feeRate?: number, minConfirmations?: number | bigint | string }} options -
   *   The options, as for `burn`.
   * @returns {Promise<{ psbt: string, batchTransferIdx: number }>} The unsigned PSBT (base64) and the batch transfer
   *   index.
   * @throws {ValueError} If the reason is not 32 bytes in hex.
   * @throws {DisposalError} If the account has been disposed.
   */
  async burnBegin (options) {
    const { begin, wallet, online } = await this._burnPsbt(options)

    return this._begun(wallet, online, begin, () => ({ kind: 'rgb-burn' }))
  }

  /**
   * Finishes a burn started by `burnBegin`: broadcasts the signed PSBT.
   *
   * @param {{ signedPsbt: string }} options - The signed PSBT (base64).
   * @returns {Promise<RgbOperationResult>} The transaction's id and the batch transfer index.
   * @throws {DisposalError} If the account has been disposed.
   */
  async burnEnd (options) {
    return operationResult(await (await this._wallet()).burnEnd(await this._online(), options.signedPsbt))
  }

  /**
   * Starts an inflation: builds its PSBT and reserves its allocations. Sign it with `signPsbt` and finish it with
   * `inflateEnd`, or release it with `failTransfers(batchTransferIdx)`.
   *
   * @param {{ assetId: string, amounts: Array<number | bigint | string>, feeRate?: number, minConfirmations?: number | bigint | string }} options -
   *   The options, as for `inflate`.
   * @returns {Promise<{ psbt: string, batchTransferIdx: number }>} The unsigned PSBT (base64) and the batch transfer
   *   index.
   * @throws {DisposalError} If the account has been disposed.
   */
  async inflateBegin (options) {
    const { begin, wallet, online } = await this._inflatePsbt(options)

    return this._begun(wallet, online, begin, () => ({ kind: 'rgb-send' }))
  }

  /**
   * Finishes an inflation started by `inflateBegin`: broadcasts the signed PSBT.
   *
   * @param {{ signedPsbt: string }} options - The signed PSBT (base64).
   * @returns {Promise<RgbOperationResult>} The transaction's id and the batch transfer index.
   * @throws {DisposalError} If the account has been disposed.
   */
  async inflateEnd (options) {
    return operationResult(await (await this._wallet()).inflateEnd(await this._online(), options.signedPsbt))
  }

  /**
   * Starts a drain: builds its PSBT and reserves its inputs. Sign it with `signPsbt` and send it with `drainToEnd`, or
   * release the inputs with `abortPendingVanillaTx`. Like `drainTo`, it also takes the inputs that pending bitcoin
   * operations reserved: check `listPendingVanillaTxs()` first.
   *
   * @param {{ address: string, destroyAssets?: boolean, feeRate?: number }} options - The options, as for `drainTo`.
   * @returns {Promise<string>} The unsigned PSBT (base64).
   * @throws {ValueError} If the address is not valid, or the drain spends UTXOs that can hold RGB allocations and
   *   `destroyAssets` is not true.
   * @throws {AssertionError} If the transaction doesn't pay the requested address.
   * @throws {DisposalError} If the account has been disposed.
   */
  async drainToBegin (options) {
    const { psbt, expectation } = await this._drainPsbt(options)

    return this._remember(psbt, expectation)
  }

  /**
   * Broadcasts a drain signed with `signPsbt`.
   *
   * @param {{ signedPsbt: string }} options - The signed PSBT (base64).
   * @returns {Promise<string>} The transaction's id.
   * @throws {DisposalError} If the account has been disposed.
   */
  async drainToEnd (options) {
    const wallet = await this._wallet()

    const online = await this._online()

    return endOf(options.signedPsbt, () => wallet.drainToEnd(online, options.signedPsbt))
  }

  /**
   * Lists the bitcoin operations begun and not ended (`sendBtcBegin`, `createUtxosBegin`, `drainToBegin`, or a PSBT
   * of `signTransaction` not sent yet), whose inputs stay reserved, as rgb-lib's `listPendingVanillaTxs` does.
   *
   * @returns {Promise<Array<{ txid: string, type: string }>>} The operations' transaction ids and types.
   * @throws {DisposalError} If the account has been disposed.
   */
  async listPendingVanillaTxs () {
    return (await this._wallet()).listPendingVanillaTxs()
  }

  /**
   * Aborts a bitcoin operation begun and not ended, as rgb-lib's `abortPendingVanillaTx` does: the wallet forgets it
   * and releases the inputs it reserved. Take `txid` from the PSBT the begin returned, with `getPsbtTxid`.
   *
   * It does not invalidate a signed PSBT, which anyone who has it can still broadcast. Abort only when the PSBT was
   * never signed, or every signed copy is gone. Do not abort after an end with an unclear result (an error with
   * `endAttempted`): the transaction may be on the network. Call the end again with the same signed PSBT, or check
   * the transaction's status.
   *
   * @param {string} txid - The operation's transaction id.
   * @returns {Promise<void>}
   * @throws {Error} With `code` `CannotAbortPendingVanillaTx` if no such operation is pending: unknown, ended or
   *   already aborted.
   * @throws {DisposalError} If the account has been disposed.
   */
  async abortPendingVanillaTx (txid) {
    await (await this._wallet()).abortPendingVanillaTx(txid)
  }

  /**
   * Imports an asset's contract (e.g. one exported with `exportContract`), so the wallet knows the asset before
   * receiving it.
   *
   * @param {{ contractPath: string, mediaFilePaths?: string[] }} options - The contract file's path and the paths of
   *   its media files.
   * @returns {Promise<void>}
   */
  async importContract (options) {
    await (await this._wallet()).importContract(options.contractPath, options.mediaFilePaths ?? [])
  }

  /**
   * Exports an asset's contract to a directory.
   *
   * @param {{ assetId: string, destinationDir: string }} options - The asset's id and the directory.
   * @returns {Promise<string>} The exported contract file's path.
   */
  async exportContract (options) {
    return (await this._wallet()).exportContract(options.assetId, options.destinationDir)
  }

  /**
   * Returns the mints that the transfer received for a recipient id pays.
   *
   * @param {string} recipientId - The recipient id of a `receiveAsset` invoice.
   * @returns {Promise<Object[]>} rgb-lib's received mints (empty if the transfer pays none).
   */
  async getReceivedMint (recipientId) {
    return (await this._wallet()).getReceivedMint(recipientId)
  }
}
