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

import { AssertionError, DisposalError, MaximumFeeExceededError, UnsupportedOperationError, ValueError } from '@tetherto/wdk-wallet'

import { HDKey } from '@scure/bip32'
// eslint-disable-next-line camelcase
import { sodium_memzero } from 'sodium-universal'

import WalletAccountReadOnlyRgb, { sharedWallet } from './wallet-account-read-only-rgb.js'
import { bitcoinNetworkOf, normalizeNetwork, toInteger } from './rgb-wallet.js'
import { deriveOnchainSigner } from './signer.js'
import { addressScript, psbtInputs, psbtOutputs } from './psbt.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */

/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */

/** @typedef {import('./wallet-account-read-only-rgb.js').RgbTransaction} RgbTransaction */
/** @typedef {import('./wallet-account-read-only-rgb.js').TransferOptions} TransferOptions */
/** @typedef {import('./wallet-account-read-only-rgb.js').RgbWalletConfig} RgbWalletConfig */

/**
 * @typedef {Object} RgbTransferResult
 * @property {string} hash - The transaction's hash.
 * @property {bigint} fee - The fee paid (in satoshis).
 * @property {number} batchTransferIdx - The index rgb-lib gives the transfer batch.
 */

/**
 * @typedef {Object} CreateUtxosResult
 * @property {string} hash - The transaction's hash.
 * @property {number} count - The number of utxos created.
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

function batchIndexOf (batchTransferIdx) {
  return batchTransferIdx === undefined || batchTransferIdx === null
    ? null
    : toInteger(batchTransferIdx, 'batch transfer index')
}

/** @implements {IWalletAccount} */
export default class WalletAccountRgb extends WalletAccountReadOnlyRgb {
  /**
   * Creates the RGB wallet account of a seed. RGB wallets have a single account (index 0).
   *
   * @param {Uint8Array} seed - The 64-byte BIP-39 seed.
   * @param {RgbWalletConfig} config - The configuration object.
   * @throws {ValueError} If the seed is not 64 bytes, the network is not supported, or the data directory is missing.
   */
  constructor (seed, config = {}) {
    const network = normalizeNetwork(config.network)
    const bitcoinNetwork = bitcoinNetworkOf(network)

    if (!(seed instanceof Uint8Array) || seed.length !== 64) {
      throw new ValueError('The seed must be a 64-byte BIP-39 seed.')
    }

    const signer = deriveOnchainSigner(seed, { network: bitcoinNetwork })

    try {
      super(undefined, { ...config, network, keys: signer.identity })
    } catch (error) {
      signer.destroy()

      throw error
    }

    /** @private */
    this._signer = signer

    /** @private */
    this._coinType = bitcoinNetwork === 'mainnet' ? 0 : 1

    /** @private */
    this._keyPair = WalletAccountRgb._accountKey(seed, this._coinType)

    /** @private */
    this._maxFeeSats = BigInt(config.maxFeeSats ?? DEFAULT_MAX_FEE_SATS)
  }

  /**
   * Creates the RGB wallet account of a seed.
   *
   * @param {Uint8Array} seed - The 64-byte BIP-39 seed.
   * @param {RgbWalletConfig} config - The configuration object.
   * @returns {Promise<WalletAccountRgb>} The wallet account.
   * @throws {ValueError} If the seed is not 64 bytes, the network is not supported, or the data directory is missing.
   */
  static async at (seed, config = {}) {
    return new WalletAccountRgb(seed, config)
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
   * The account's key pair: the key of the message address (m/86'/coin'/0'/0/0).
   *
   * The uint8 arrays are bound to the wallet account, so any external change will reflect to the internal
   * representation. Treat the key pair as a read-only view of the keys.
   *
   * @type {KeyPair}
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
   * Signs a transaction.
   *
   * @param {never} tx - The transaction.
   * @returns {Promise<never>}
   * @throws {UnsupportedOperationError} Always — the account only signs the transactions it builds, after checking
   *   them.
   */
  async signTransaction (tx) {
    throw new UnsupportedOperationError('signTransaction(tx)')
  }

  /**
   * Checks a psbt against what the operation should do, then signs it.
   *
   * @private
   * @param {string} psbt - The psbt, as built by rgb-lib.
   * @param {Object} expectation - The signer's expectation, without the maximum fee.
   * @param {Object} [limit] - A fee limit from the configuration, checked before signing.
   * @param {number | bigint} [limit.maxFee] - The maximum fee (in satoshis).
   * @param {string} [limit.operation] - The operation's name, for the error's message.
   * @returns {{ signedPsbt: string, plan: Object }} The signed psbt and the signer's plan.
   * @throws {MaximumFeeExceededError} If the psbt's fee exceeds `limit.maxFee`.
   * @throws {DisposalError} If the account has been disposed.
   */
  _signChecked (psbt, expectation, limit = {}) {
    const signer = this._activeSigner

    const full = { approvedOutputs: [], maxFeeSats: this._maxFeeSats.toString(), ...expectation }

    const plan = signer.inspect(psbt, full)

    if (limit.maxFee !== undefined && BigInt(plan.feeSats) > BigInt(limit.maxFee)) {
      throw new MaximumFeeExceededError(`Exceeded maximum fee cost for ${limit.operation} operation.`)
    }

    return { signedPsbt: signer.sign(psbt, full, plan), plan }
  }

  /**
   * Runs a function and, if it throws after an RGB operation was started, fails that operation so its allocations
   * are released. If failing it throws too, that error is attached to the original one as `cleanupError`.
   *
   * @private
   * @template T
   * @param {bigint} batchTransferIdx - The operation's batch transfer index.
   * @param {() => Promise<T>} fn - The function.
   * @returns {Promise<T>} The function's result.
   */
  async _orFail (batchTransferIdx, fn) {
    try {
      return await fn()
    } catch (error) {
      if (typeof batchTransferIdx === 'bigint') {
        try {
          this._wallet.failTransfers(this._online(), batchTransferIdx, false, false)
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
   * Sends a transaction.
   *
   * @param {RgbTransaction} tx - The transaction.
   * @returns {Promise<TransactionResult>} The transaction's result.
   * @throws {ValueError} If the address is not valid for the wallet's network, or the value is not positive.
   * @throws {MaximumFeeExceededError} If the transaction's fee exceeds the maximum transaction fee option.
   * @throws {DisposalError} If the account has been disposed.
   */
  async sendTransaction (tx) {
    const scriptHex = addressScript(tx.to, this._bitcoinNetwork)

    const amountSats = toInteger(tx.value, 'value')

    if (amountSats <= 0n) {
      throw new ValueError('The value must be positive.')
    }

    const feeRate = await this._feeRate(tx.feeRate)

    const online = this._online()

    // A dry run reserves no input, so a refused psbt leaves nothing behind. Its psbt can still be completed.
    const psbt = this._wallet.sendBtcBegin(online, tx.to, amountSats, BigInt(feeRate), false, true)

    const { signedPsbt, plan } = this._signChecked(psbt, {
      kind: 'btc-send',
      approvedOutputs: [{ scriptHex, amountSats: amountSats.toString() }]
    }, { maxFee: this._config.transactionMaxFee, operation: 'transaction' })

    const txid = this._wallet.sendBtcEnd(online, signedPsbt)

    return { hash: txid, fee: BigInt(plan.feeSats) }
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
    const plan = await this._transferPlan(options)

    const { recipientMap, feeRate, minConfirmations, expirationTimestamp, witness, witnessScriptHex, recipient } = plan

    const online = this._online()

    const begin = this._wallet.sendBegin(online, recipientMap, false, BigInt(feeRate),
      toInteger(minConfirmations, 'number of confirmations'), BigInt(expirationTimestamp), this._rgb.transportEndpoint,
      false)

    return this._orFail(begin.batchTransferIdx, async () => {
      const approvedOutputs = []

      if (witness) {
        const amountSats = recipient.witnessData.amountSat.toString()

        const paying = psbtOutputs(begin.psbt, this._bitcoinNetwork).filter(o => o.scriptHex === witnessScriptHex)

        if (paying.length !== 1 || paying[0].amountSats !== amountSats) {
          throw new AssertionError('The transfer does not pay the witness invoice the requested amount.')
        }

        approvedOutputs.push({ index: paying[0].index, scriptHex: witnessScriptHex, amountSats })
      }

      const { signedPsbt, plan } = this._signChecked(begin.psbt, { kind: 'rgb-send', approvedOutputs },
        { maxFee: this._config.transferMaxFee, operation: 'transfer' })

      const result = this._wallet.sendEnd(online, signedPsbt)

      return { hash: result.txid, fee: BigInt(plan.feeSats), batchTransferIdx: Number(result.batchTransferIdx) }
    })
  }

  /**
   * Returns a read-only copy of the account. It uses the same rgb-lib wallet.
   *
   * @returns {Promise<WalletAccountReadOnlyRgb>} The read-only account.
   * @throws {DisposalError} If the account has been disposed.
   */
  async toReadOnlyAccount () {
    this._wallet // eslint-disable-line no-unused-expressions

    return new WalletAccountReadOnlyRgb(undefined, {
      ...this._config,
      network: this._network,
      keys: this._activeSigner.identity,
      ...sharedWallet(this._rgb)
    })
  }

  /**
   * Disposes the wallet account, erasing the private keys from the memory and freeing the rgb-lib wallet.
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

    super.dispose()
  }

  /**
   * Creates utxos that can hold RGB allocations. If the funds are short, fewer utxos are created.
   *
   * @param {Object} [options] - The options.
   * @param {number | bigint | string} [options.num] - The number of utxos to create (default: 5).
   * @param {number | bigint | string} [options.size] - The size of each utxo (in satoshis, default: 1000).
   * @param {number} [options.feeRate] - The fee rate (in sat/vB).
   * @returns {Promise<CreateUtxosResult>} The operation's result.
   * @throws {ValueError} If the number of utxos is not between 1 and 255, or an option is not an integer.
   * @throws {AssertionError} If the transaction doesn't create the requested utxos.
   * @throws {DisposalError} If the account has been disposed.
   */
  async createUtxos (options = {}) {
    const num = toInteger(options.num ?? 5, 'number of utxos')
    const size = toInteger(options.size ?? 1_000, 'utxo size')

    if (num < 1n || num > 255n) {
      throw new ValueError('The number of utxos must be between 1 and 255.')
    }

    const feeRate = await this._feeRate(options.feeRate)

    const online = this._online()

    // A dry run reserves no input, so a refused psbt leaves nothing behind.
    const psbt = this._wallet.createUtxosBegin(online, false, num, size, BigInt(feeRate), false, true)

    const count = psbtOutputs(psbt, this._bitcoinNetwork).filter(o => o.owner === 'colored').length

    if (count < 1 || count > num) {
      throw new AssertionError('The transaction does not create the requested utxos.')
    }

    const { signedPsbt, plan } = this._signChecked(psbt, {
      kind: 'rgb-output',
      expectedColorableOutputs: { count, amountSats: String(size) }
    })

    this._wallet.createUtxosEnd(online, signedPsbt)

    return { hash: plan.txid, count, fee: BigInt(plan.feeSats) }
  }

  /**
   * Sends all the wallet's bitcoin to an address. rgb-lib drains every utxo, including those that can hold RGB
   * allocations; if any is spent, `destroyAssets` must be true, since the assets on it are lost. The wallet is not
   * usable afterwards.
   *
   * @param {Object} options - The options.
   * @param {string} options.address - The recipient's bitcoin address.
   * @param {boolean} [options.destroyAssets] - If true, allows spending utxos that can hold RGB allocations.
   * @param {number} [options.feeRate] - The fee rate (in sat/vB).
   * @returns {Promise<TransactionResult>} The transaction's result.
   * @throws {ValueError} If the address is not valid, or the drain spends utxos that can hold RGB allocations and
   *   `destroyAssets` is not true.
   * @throws {AssertionError} If the transaction doesn't pay the requested address.
   * @throws {DisposalError} If the account has been disposed.
   */
  async drainTo (options) {
    const scriptHex = addressScript(options.address, this._bitcoinNetwork)

    const feeRate = await this._feeRate(options.feeRate)

    const online = this._online()

    // A dry run reserves no input, so a refused drain leaves nothing behind. Its psbt can still be completed.
    const psbt = this._wallet.drainToBegin(online, options.address, BigInt(feeRate), true)

    const spendsColored = psbtInputs(psbt, this._bitcoinNetwork).some(i => i.owner === 'colored')

    if (spendsColored && options.destroyAssets !== true) {
      throw new ValueError('The drain spends utxos that can hold RGB assets: set destroyAssets to true to accept losing them.')
    }

    const outputs = psbtOutputs(psbt, this._bitcoinNetwork).filter(o => o.owner === 'foreign')

    if (outputs.length !== 1 || outputs[0].scriptHex !== scriptHex) {
      throw new AssertionError('The drain transaction does not pay the requested address.')
    }

    const { signedPsbt, plan } = this._signChecked(psbt, {
      kind: spendsColored ? 'btc-drain' : 'btc-send',
      approvedOutputs: [{ index: outputs[0].index, scriptHex, amountSats: outputs[0].amountSats }]
    })

    const txid = this._wallet.drainToEnd(online, signedPsbt)

    return { hash: txid, fee: BigInt(plan.feeSats) }
  }

  /**
   * Creates an invoice to receive an RGB asset.
   *
   * @param {Object} [options] - The options.
   * @param {string} [options.assetId] - The asset to receive. If not set, any asset.
   * @param {number | bigint | string} [options.amount] - The amount to receive. If not set, any amount.
   * @param {boolean} [options.witness] - If true, receives to a new output paid by the sender instead of blinding one
   *   of the wallet's utxos.
   * @param {number | bigint | string} [options.durationSeconds] - The invoice's lifetime (in seconds, default: 86400).
   * @param {number | bigint | string} [options.minConfirmations] - The confirmations required (default: 1).
   * @param {string[]} [options.transportEndpoints] - The RGB proxies (default: the configured one).
   * @returns {Promise<Object>} rgb-lib's receive data (invoice, recipient id, expiration timestamp, ...).
   * @throws {DisposalError} If the account has been disposed.
   */
  async receiveAsset (options = {}) {
    const assignment = options.amount === undefined ? 'Any' : { Fungible: toInteger(options.amount, 'amount') }
    const policy = options.amount === undefined ? 'Whatever' : 'Exact'

    const expiration = BigInt(Math.floor(Date.now() / 1000)) + toInteger(options.durationSeconds ?? 86_400, 'duration')

    const endpoints = options.transportEndpoints ?? [this._rgb.transportEndpoint]

    // The proxies reserve the recipient id, so they need the online session.
    const online = endpoints.length ? this._online() : null

    const args = [online, options.assetId ?? null, assignment, policy, expiration, endpoints,
      toInteger(options.minConfirmations ?? 1, 'number of confirmations'), null, null]

    return options.witness ? this._wallet.witnessReceive(...args, null) : this._wallet.blindReceive(...args)
  }

  /**
   * Issues a non-inflatable asset (NIA).
   *
   * @param {{ ticker: string, name: string, precision: number | bigint | string, amounts: Array<number | bigint | string> }} options - The
   *   asset's ticker, name and precision, and the amounts to issue.
   * @returns {Object} The issued asset.
   */
  issueAssetNia (options) {
    return this._wallet.issueAssetNIA(options.ticker, options.name, toInteger(options.precision, 'precision'),
      amountsOf(options.amounts))
  }

  /**
   * Issues a collectible fungible asset (CFA).
   *
   * @param {{ name: string, details?: string, precision: number | bigint | string, amounts: Array<number | bigint | string>, filePath?: string }} options -
   *   The asset's name, details and precision, the amounts to issue, and an optional media file.
   * @returns {Object} The issued asset.
   */
  issueAssetCfa (options) {
    return this._wallet.issueAssetCFA(options.name, options.details ?? null, toInteger(options.precision, 'precision'),
      amountsOf(options.amounts), options.filePath ?? null)
  }

  /**
   * Issues a unique digital asset (UDA).
   *
   * @param {{ ticker: string, name: string, details?: string, precision: number | bigint | string, mediaFilePath?: string, attachmentsFilePaths?: string[] }} options -
   *   The asset's ticker, name, details and precision, and its media and attachment files.
   * @returns {Object} The issued asset.
   */
  issueAssetUda (options) {
    return this._wallet.issueAssetUDA(options.ticker, options.name, options.details ?? null,
      toInteger(options.precision, 'precision'), options.mediaFilePath ?? null, options.attachmentsFilePaths ?? [])
  }

  /**
   * Issues an inflatable fungible asset (IFA).
   *
   * @param {{ ticker: string, name: string, precision: number | bigint | string, amounts: Array<number | bigint | string>, inflationAmounts?: Array<number | bigint | string>, rejectListUrl?: string }} options -
   *   The asset's ticker, name and precision, the amounts to issue, the inflation rights, and an optional reject list.
   * @returns {Object} The issued asset.
   */
  issueAssetIfa (options) {
    return this._wallet.issueAssetIFA(options.ticker, options.name, toInteger(options.precision, 'precision'),
      amountsOf(options.amounts), amountsOf(options.inflationAmounts ?? []), options.rejectListUrl ?? null, false, null,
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
    const feeRate = await this._feeRate(options.feeRate)

    const online = this._online()

    const begin = this._wallet.inflateBegin(online, options.assetId, amountsOf(options.amounts), BigInt(feeRate),
      toInteger(options.minConfirmations ?? 1, 'number of confirmations'), false)

    return this._orFail(begin.batchTransferIdx, async () => {
      const { signedPsbt, plan } = this._signChecked(begin.psbt, { kind: 'rgb-send' })

      const result = this._wallet.inflateEnd(online, signedPsbt)

      return { hash: result.txid, fee: BigInt(plan.feeSats), batchTransferIdx: Number(result.batchTransferIdx) }
    })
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
    if (options.reason !== undefined && options.reason !== null && !BURN_REASON_REGEX.test(options.reason)) {
      throw new ValueError('The burn reason must be 32 bytes, in hex (64 characters).')
    }

    const feeRate = await this._feeRate(options.feeRate)

    const online = this._online()

    const begin = this._wallet.burnBegin(online, options.assetId, toInteger(options.amount, 'amount'),
      options.reason ?? null, BigInt(feeRate), toInteger(options.minConfirmations ?? 1, 'number of confirmations'), false)

    return this._orFail(begin.batchTransferIdx, async () => {
      const { signedPsbt, plan } = this._signChecked(begin.psbt, { kind: 'rgb-burn' })

      const result = this._wallet.burnEnd(online, signedPsbt)

      return { hash: result.txid, fee: BigInt(plan.feeSats), batchTransferIdx: Number(result.batchTransferIdx) }
    })
  }

  /**
   * Refreshes the pending transfers: fetches consignments and acknowledgements, broadcasts and settles.
   *
   * @param {string} [assetId] - If set, only refreshes the transfers of this asset.
   * @returns {Object} The refresh's result, per transfer.
   */
  refresh (assetId) {
    return this._wallet.refresh(this._online(), assetId ?? null, [], false)
  }

  /**
   * Syncs the wallet with the indexer.
   *
   * @param {Object} options - rgb-lib's sync options (e.g. `{ keychain: 'Colored', strategy: 'FullSync' }`, or
   *   `{ keychain: { Vanilla: { lookback: 20 } }, strategy: 'FullSync' }`).
   * @returns {Object} The sync's result.
   * @throws {ValueError} If the vanilla keychain's lookback is not an integer.
   */
  sync (options) {
    const vanilla = options?.keychain?.Vanilla

    // rgb-lib-bare takes the lookback as BigInt; the caller's object is left as is
    const syncOptions = vanilla
      ? { ...options, keychain: { Vanilla: { ...vanilla, lookback: toInteger(vanilla.lookback, 'lookback') } } }
      : options

    return this._wallet.sync(this._online(), syncOptions)
  }

  /**
   * Fails pending transfers, releasing their allocations.
   *
   * @param {{ batchTransferIdx?: number | bigint | string, noAssetOnly?: boolean }} [options] - The transfer to fail. If not set, all
   *   eligible transfers.
   * @returns {boolean} True if any transfer was failed.
   */
  failTransfers (options = {}) {
    return this._wallet.failTransfers(this._online(), batchIndexOf(options.batchTransferIdx), !!options.noAssetOnly, false)
  }

  /**
   * Deletes failed transfers.
   *
   * @param {{ batchTransferIdx?: number | bigint | string, noAssetOnly?: boolean }} [options] - The transfer to delete. If not set, all
   *   failed transfers.
   * @returns {boolean} True if any transfer was deleted.
   */
  deleteTransfers (options = {}) {
    return this._wallet.deleteTransfers(batchIndexOf(options.batchTransferIdx), !!options.noAssetOnly)
  }

  /**
   * Writes an encrypted backup of the wallet's state.
   *
   * @param {{ backupPath: string, password: string }} options - The backup file's path and password.
   */
  createBackup (options) {
    this._wallet.backup(options.backupPath, options.password)
  }

  /**
   * Returns whether the wallet's state changed since the last backup.
   *
   * @returns {boolean} True if a new backup is needed.
   */
  backupInfo () {
    return this._wallet.backupInfo()
  }
}
