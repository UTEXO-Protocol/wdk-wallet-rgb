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

import { WalletAccountReadOnly, DisposalError, NoSuchElementError, ValueError } from '@tetherto/wdk-wallet'

import fs from 'fs'

import rgblib from '@utexo/rgb-lib-bare'
import { base64 } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { p2tr } from '@scure/btc-signer'

import RgbWallet, { bitcoinNetworkOf, normalizeNetwork, rgbLibNetworkOf, skipSyncOf, toInteger } from './rgb-wallet.js'
import { bip322Network, verifyMessageBip322 } from './message.js'
import { psbtFee, witnessScript } from './psbt.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('@tetherto/wdk-wallet').TransactionReceipt} TransactionReceipt */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */

/** @typedef {import('./rgb-wallet.js').RgbNetwork} RgbNetwork */
/** @typedef {import('./rgb-wallet.js').RgbIdentity} RgbIdentity */
/** @typedef {import('./rgb-wallet.js').AssetSchema} AssetSchema */
/** @typedef {import('./rgb-wallet.js').EvmChain} EvmChain */

/**
 * @typedef {Object} RgbTransaction
 * @property {string} to - The recipient's bitcoin address.
 * @property {number | bigint | string} value - The amount to send (in satoshis).
 * @property {number} [feeRate] - The fee rate (in sat/vB). Defaults to the indexer's estimate for 6 blocks.
 * @property {boolean} [skipSync] - If true, rgb-lib picks the inputs without syncing the wallet with the indexer first
 *   (default: false).
 */

/**
 * @typedef {Object} RgbReadOptions
 * @property {boolean} [skipSync] - If true, reads the wallet's database without syncing it with the indexer first,
 *   and without connecting to the indexer: the result is as of the last sync (default: false, as in rgb-lib).
 */

/**
 * @typedef {Object} TransferOptions
 * @property {string} token - The id of the RGB asset to transfer.
 * @property {string} recipient - The recipient's RGB invoice.
 * @property {number | bigint | string} amount - The amount to transfer (in the asset's base unit).
 * @property {number} [feeRate] - The fee rate (in sat/vB). Defaults to the indexer's estimate for 6 blocks.
 * @property {number | bigint | string} [minConfirmations] - The confirmations required before the transfer settles (default: 1).
 * @property {number | bigint | string} [witnessAmountSat] - The bitcoin paid to a witness invoice's output (in satoshis, default: 1000).
 * @property {WitnessData} [witnessData] - For a witness invoice, the bitcoin paid to its output and an optional
 *   blinding (the 2.x form; `witnessData.amountSat` takes precedence over `witnessAmountSat`).
 */

/**
 * @typedef {Object} WitnessData
 * @property {number | bigint | string} [amountSat] - The bitcoin paid to the witness output (in satoshis, default: 1000).
 * @property {number | bigint | string} [blinding] - The blinding of the witness output.
 */

/**
 * @typedef {Object} RgbWalletConfig
 * @property {RgbNetwork} network - The network.
 * @property {string} dataDir - A persistent, app-private directory for the wallet state. Losing it loses every RGB
 *   allocation, so pick a path that survives app upgrades and OS cleanup (iOS `Library/Application Support/...`,
 *   Android `filesDir/...`).
 * @property {string} [indexerUrl] - The electrum (tcp://, ssl://) or esplora (http://, https://) url (default: the
 *   network's default; required on networks other than mainnet, signet and utexo).
 * @property {string} [transportEndpoint] - The RGB proxy endpoint (rpc:// or rpcs://) (default: the network's default;
 *   required on networks other than mainnet, signet and utexo).
 * @property {boolean} [reuseAddress] - If true, the account has one bitcoin address, its first one
 *   (m/86'/coin'/0'/0/0), which also receives the bitcoin change; if false, `getAddress()` returns a new address on
 *   every call. Fixed when the wallet is created: opening it with another value fails. Default: the value an existing
 *   wallet was created with, else false, as in rgb-lib.
 * @property {AssetSchema[]} [supportedSchemas] - The asset schemas the wallet supports (default: all of them, except IFA
 *   and BFA on mainnet unless `allowRecklessSchemas` is true).
 * @property {boolean} [allowRecklessSchemas] - If true, allows supporting IFA and BFA on mainnet, as rgb-lib does
 *   (default: false).
 * @property {Record<string, EvmChain>} [evmChains] - The EVM chains, by EIP-155 chain id, used to check BFA mints.
 *   Receiving or minting a BFA asset needs the chain its bridge lives on.
 * @property {number | bigint} [transactionMaxFee] - The maximum fee amount for send transaction operations (in satoshis).
 * @property {number | bigint} [transferMaxFee] - The maximum fee amount for transfer operations (in satoshis).
 * @property {number | bigint} [maxFeeSats] - The maximum fee of any transaction the account signs (in satoshis, default: 1,000,000).
 * @property {import('./vss/index.js').RgbVssConfig | null} [vss] - The VSS server to back the wallet's state up to
 *   (default: `DEFAULT_VSS_SERVER_URL`, except on regtest and signet_custom, where VSS is off unless `url` is given;
 *   null turns VSS off). Used by accounts opened with a seed or seed phrase.
 */

/**
 * @typedef {RgbWalletConfig & { keys: RgbIdentity }} RgbReadOnlyConfig
 */

export const DEFAULT_FEE_BLOCKS = 6

const DEFAULT_WITNESS_AMOUNT_SAT = 1_000

// rgb-lib requires a transfer to expire at least 5 minutes from now and at least 10 minutes before the invoice does;
// both bounds keep a minute of margin.
const TRANSFER_LIFETIME_SECS = 30 * 60
const MIN_TRANSFER_LIFETIME_SECS = 6 * 60
const INVOICE_EXPIRY_MARGIN_SECS = 11 * 60

const SHARED_WALLET = Symbol('rgb-wallet')

const XPUB_VERSIONS = Object.freeze({
  mainnet: { private: 0x0488ade4, public: 0x0488b21e },
  test: { private: 0x04358394, public: 0x043587cf }
})

/**
 * Returns the address an account signs messages with (BIP-86, m/86'/coin'/0'/0/0).
 *
 * @param {string} accountXpubVanilla - The account xpub of the vanilla keychain.
 * @param {string} network - The bitcoin network.
 * @returns {string} The message address.
 */
export function messageAddress (accountXpubVanilla, network) {
  const versions = network === 'mainnet' ? XPUB_VERSIONS.mainnet : XPUB_VERSIONS.test
  const key = HDKey.fromExtendedKey(accountXpubVanilla, versions).deriveChild(0).deriveChild(0)
  return p2tr(key.publicKey.subarray(1), undefined, bip322Network(network)).address
}

/**
 * Wraps a wallet so a read-only account can use it without owning it.
 *
 * @package
 * @param {RgbWallet} wallet - The wallet.
 * @returns {Object} The configuration entry carrying the wallet.
 */
export function sharedWallet (wallet) {
  return { [SHARED_WALLET]: wallet }
}

/**
 * Builds the rgb-lib recipient for an invoice.
 *
 * @package
 * @param {Object} invoice - The decoded invoice (rgb-lib's invoice data).
 * @param {TransferOptions} options - The transfer's options.
 * @returns {{ recipient: Object, witness: boolean, witnessScriptHex: string | null }} The recipient and, for a
 *   witness invoice, the output script it must be paid to.
 * @throws {ValueError} If the invoice's witness recipient id is invalid.
 */
export function recipientFor (invoice, options) {
  const witness = typeof invoice.recipientId === 'string' && invoice.recipientId.includes('wvout:')

  const recipient = {
    recipientId: invoice.recipientId,
    witnessData: witness
      ? {
          amountSat: toInteger(options.witnessData?.amountSat ?? options.witnessAmountSat ?? DEFAULT_WITNESS_AMOUNT_SAT,
            'witness amount'),
          blinding: options.witnessData?.blinding === undefined || options.witnessData?.blinding === null
            ? null
            : toInteger(options.witnessData.blinding, 'witness blinding')
        }
      : null,
    assignment: { Fungible: toInteger(options.amount, 'amount') },
    transportEndpoints: invoice.transportEndpoints,
    publicKey: invoice.publicKey ?? null,
    encryption: invoice.encryption,
    expirationTimestamp: invoice.expirationTimestamp ?? null
  }

  // The witness output's script is decoded from the invoice itself, so the psbt cannot redirect it.
  const witnessScriptHex = witness ? witnessScript(invoice.recipientId) : null

  return { recipient, witness, witnessScriptHex }
}

/** @implements {IWalletAccountReadOnly} */
export default class WalletAccountReadOnlyRgb extends WalletAccountReadOnly {
  /**
   * Creates a new RGB read-only wallet account.
   *
   * @param {string | undefined} address - The account's address. If not set, `getAddress()` asks the wallet.
   * @param {RgbReadOnlyConfig} config - The configuration object.
   * @throws {ValueError} If the network is not supported, or the data directory or the wallet keys are missing.
   */
  constructor (address, config = {}) {
    super(address, config)

    if (!config.keys) {
      throw new ValueError('The wallet keys (accountXpubVanilla, accountXpubColored, masterFingerprint) are required.')
    }

    /**
     * The wallet's network.
     *
     * @protected
     * @type {RgbNetwork}
     */
    this._network = normalizeNetwork(config.network)

    /**
     * The bitcoin network of the wallet's keys and addresses.
     *
     * @protected
     * @type {string}
     */
    this._bitcoinNetwork = bitcoinNetworkOf(this._network)

    /**
     * The rgb-lib wallet.
     *
     * @protected
     * @type {RgbWallet | null}
     */
    this._rgb = config[SHARED_WALLET] ?? new RgbWallet({
      network: this._network,
      dataDir: config.dataDir,
      keys: config.keys,
      indexerUrl: config.indexerUrl,
      transportEndpoint: config.transportEndpoint,
      reuseAddress: config.reuseAddress,
      supportedSchemas: config.supportedSchemas,
      allowRecklessSchemas: config.allowRecklessSchemas,
      evmChains: config.evmChains
    })

    /** @private */
    this._ownsWallet = !config[SHARED_WALLET]

    /** @private */
    this._fixedAddress = address
  }

  /**
   * The rgb-lib-bare wallet.
   *
   * @protected
   * @type {any}
   * @throws {DisposalError} If the account has been disposed.
   */
  get _wallet () {
    if (!this._rgb?.wallet) {
      throw new DisposalError('The wallet account has been disposed.')
    }

    return this._rgb.wallet
  }

  /**
   * Returns the wallet's online session, connecting to the indexer on first use.
   *
   * @protected
   * @returns {Object} The online session.
   * @throws {DisposalError} If the account has been disposed.
   */
  _online () {
    this._wallet // eslint-disable-line no-unused-expressions

    return this._rgb.online()
  }

  /**
   * Returns the online session for a read: none when the read skips the sync, as rgb-lib then needs no connection.
   *
   * @protected
   * @param {boolean} skipSync - Whether the read skips the sync.
   * @returns {Object | null} The online session, or null.
   * @throws {DisposalError} If the account has been disposed.
   */
  _readOnline (skipSync) {
    return skipSync ? null : this._online()
  }

  /**
   * Returns the account's bitcoin receive address, as rgb-lib's `getAddress` does: always the same one, the account's
   * first address, when the wallet reuses its address (`reuseAddress`), or a new one on every call otherwise (the
   * default). An address given to the constructor is returned as is.
   *
   * @returns {Promise<string>} The account's address.
   * @throws {DisposalError} If the account has been disposed.
   */
  async getAddress () {
    return this._fixedAddress ?? this._wallet.getAddress()
  }

  /**
   * The address the account signs messages with (BIP-322).
   *
   * @type {string}
   */
  get messageAddress () {
    return messageAddress(this._config.keys.accountXpubVanilla, this._bitcoinNetwork)
  }

  /**
   * Verifies a message's signature (BIP-322) against the account's message address.
   *
   * @param {string} message - The original message.
   * @param {string} signature - The signature to verify.
   * @returns {Promise<boolean>} True if the signature is valid.
   */
  async verify (message, signature) {
    return verifyMessageBip322(message, this.messageAddress, signature, this._bitcoinNetwork)
  }

  /**
   * Returns the account's settled bitcoin balance. Utxos that can hold RGB allocations are not counted.
   *
   * @param {RgbReadOptions} [options] - The read's options.
   * @returns {Promise<bigint>} The bitcoin balance (in satoshis).
   */
  async getBalance (options) {
    const skipSync = skipSyncOf(options)

    const balance = this._wallet.getBtcBalance(this._readOnline(skipSync), skipSync)

    return balance.vanilla.settled
  }

  /**
   * Returns the account's settled balance of an RGB asset.
   *
   * @param {string} tokenAddress - The asset's id.
   * @returns {Promise<bigint>} The asset balance (in the asset's base unit).
   */
  async getTokenBalance (tokenAddress) {
    return this._wallet.getAssetBalance(tokenAddress).settled
  }

  /**
   * Returns the indexer's fee rate estimate for a confirmation within the given number of blocks.
   *
   * @param {number | bigint | string} [blocks] - The confirmation target (default: 6).
   * @returns {Promise<number>} The fee rate (in sat/vB, at least 1).
   */
  async getFeeRate (blocks = DEFAULT_FEE_BLOCKS) {
    const rate = Number(this._wallet.getFeeEstimation(this._online(), toInteger(blocks, 'number of blocks')))

    return Math.max(1, Math.ceil(Number.isFinite(rate) ? rate : 1))
  }

  /**
   * Returns the given fee rate, or the indexer's estimate if not set.
   *
   * @protected
   * @param {number} [feeRate] - The fee rate (in sat/vB).
   * @returns {Promise<number>} The fee rate (in sat/vB).
   * @throws {ValueError} If the fee rate is lower than 1 sat/vB.
   */
  async _feeRate (feeRate) {
    if (feeRate === undefined || feeRate === null) {
      return this.getFeeRate()
    }

    const rate = Number(feeRate)

    if (!Number.isFinite(rate) || rate < 1) {
      throw new ValueError('The fee rate must be at least 1 sat/vB.')
    }

    return Math.ceil(rate)
  }

  /**
   * Quotes the costs of a send transaction operation. No utxo is reserved.
   *
   * @param {RgbTransaction} tx - The transaction.
   * @returns {Promise<Omit<TransactionResult, 'hash'>>} The transaction's quotes.
   */
  async quoteSendTransaction (tx) {
    const skipSync = skipSyncOf(tx)
    const feeRate = await this._feeRate(tx.feeRate)

    const psbt = this._wallet.sendBtcBegin(this._online(), tx.to, toInteger(tx.value, 'value'), BigInt(feeRate), skipSync,
      true)

    return { fee: psbtFee(psbt) }
  }

  /**
   * Quotes the costs of a transfer operation. No allocation is reserved.
   *
   * @param {TransferOptions} options - The transfer's options.
   * @returns {Promise<Omit<TransferResult, 'hash'>>} The transfer's quotes.
   * @throws {ValueError} If the options or the invoice are not valid for this wallet.
   */
  async quoteTransfer (options) {
    const { recipientMap, feeRate, minConfirmations, expirationTimestamp } = await this._transferPlan(options)

    const begin = this._wallet.sendBegin(this._online(), recipientMap, false, BigInt(feeRate),
      toInteger(minConfirmations, 'number of confirmations'), BigInt(expirationTimestamp), this._rgb.transportEndpoint,
      true)

    return { fee: psbtFee(begin.psbt) }
  }

  /**
   * Checks a transfer's options and invoice, and returns the parameters of rgb-lib's send.
   *
   * @protected
   * @param {TransferOptions} options - The transfer's options.
   * @returns {Promise<Object>} The send's parameters.
   * @throws {ValueError} If the options or the invoice are not valid for this wallet.
   */
  async _transferPlan (options) {
    if (!options?.token || !options?.recipient) {
      throw new ValueError('The token (asset id) and the recipient (RGB invoice) are required.')
    }

    if (toInteger(options.amount ?? 0, 'amount') <= 0n) {
      throw new ValueError('The amount must be positive.')
    }

    const invoice = rgblib.invoiceData(options.recipient)

    const network = rgbLibNetworkOf(this._network)
    if (String(invoice.network).toLowerCase() !== network.toLowerCase()) {
      throw new ValueError(`The invoice is for ${invoice.network}, but the wallet is on ${network}.`)
    }

    if (invoice.assetId && invoice.assetId !== options.token) {
      throw new ValueError('The invoice requests a different asset.')
    }

    const { recipient, witness, witnessScriptHex } = recipientFor(invoice, options)

    const now = Math.floor(Date.now() / 1000)

    let expirationTimestamp = now + TRANSFER_LIFETIME_SECS

    if (invoice.expirationTimestamp) {
      expirationTimestamp = Math.min(expirationTimestamp, Number(invoice.expirationTimestamp) - INVOICE_EXPIRY_MARGIN_SECS)
    }

    if (expirationTimestamp < now + MIN_TRANSFER_LIFETIME_SECS) {
      throw new ValueError('The invoice expires too soon to send to it safely.')
    }

    return {
      invoice,
      recipient,
      witness,
      witnessScriptHex,
      recipientMap: { [options.token]: [recipient] },
      feeRate: await this._feeRate(options.feeRate),
      minConfirmations: options.minConfirmations ?? 1,
      expirationTimestamp
    }
  }

  /**
   * Returns rgb-lib's record of a bitcoin transaction of the wallet.
   *
   * @param {string} hash - The transaction's hash.
   * @param {RgbReadOptions} [options] - The read's options.
   * @returns {Promise<Object | null>} The transaction's record, or null if the wallet has no such transaction.
   */
  async getTransactionReceipt (hash, options) {
    const transactions = this.listTransactions(options)

    return transactions.find(t => t.txid === hash) ?? null
  }

  /**
   * Returns the receipt of a bitcoin transaction of the wallet.
   *
   * @param {string} hash - The transaction's hash.
   * @returns {Promise<TransactionReceipt>} The transaction's receipt.
   * @throws {NoSuchElementError} If the wallet has no such transaction.
   */
  async getTransaction (hash) {
    const tx = await this.getTransactionReceipt(hash)

    if (!tx) {
      throw new NoSuchElementError(`No transaction found with hash "${hash}".`)
    }

    const confirmed = !!tx.confirmationTime

    return {
      hash: tx.txid,
      finality: confirmed ? 'confirmed' : 'pending',
      ...(confirmed && { success: true, block: Number(tx.confirmationTime.height) }),
      fee: tx.fee
    }
  }

  /**
   * Lists the wallet's RGB assets, grouped by schema.
   *
   * @param {string[]} [schemas] - The schemas to list (default: all).
   * @returns {Object} The assets.
   */
  listAssets (schemas = []) {
    return this._wallet.listAssets(schemas)
  }

  /**
   * Returns the full balance of an RGB asset.
   *
   * @param {string} assetId - The asset's id.
   * @returns {{ settled: number | bigint, future: number | bigint, spendable: number | bigint }} The balance.
   */
  getAssetBalance (assetId) {
    return this._wallet.getAssetBalance(assetId)
  }

  /**
   * Returns the metadata of an RGB asset.
   *
   * @param {string} assetId - The asset's id.
   * @returns {Object} The asset's metadata (name, ticker, precision, supply, ...).
   */
  getAssetMetadata (assetId) {
    return this._wallet.getAssetMetadata(assetId)
  }

  /**
   * Returns the path of the consignment of an RGB operation of the wallet (a transfer, a burn, an issuance's
   * inflation...), as rgb-lib saved it in the data directory.
   *
   * @param {string} assetId - The asset's id.
   * @param {string} txid - The operation's transaction id.
   * @returns {string} The consignment file's path.
   * @throws {NoSuchElementError} If the wallet has no single consignment for this asset and transaction.
   * @throws {ValueError} If the consignment is not a file inside the wallet's data directory.
   * @throws {DisposalError} If the account has been disposed.
   */
  getConsignmentPath (assetId, txid) {
    if (typeof assetId !== 'string' || typeof txid !== 'string') {
      throw new ValueError('The asset id and the transaction id are required.')
    }

    const paths = new Set(this._wallet.listTransfers({ Id: assetId }, { Txid: txid })
      .map(transfer => transfer.consignmentPath)
      .filter(path => typeof path === 'string' && path.length > 0))

    if (paths.size !== 1) {
      throw new NoSuchElementError('The wallet has no single consignment for this asset and transaction.')
    }

    let file
    let root

    try {
      file = fs.realpathSync([...paths][0])
      root = fs.realpathSync(this._rgb.dataDir)
    } catch {
      throw new NoSuchElementError('The consignment file is missing.')
    }

    if (!file.startsWith(root.endsWith('/') ? root : root + '/') || !fs.statSync(file).isFile()) {
      throw new ValueError('The consignment is not a file inside the wallet\'s data directory.')
    }

    return file
  }

  /**
   * Returns the consignment of an RGB operation of the wallet (e.g. the proof of a burn), as base64.
   *
   * @param {string} assetId - The asset's id.
   * @param {string} txid - The operation's transaction id.
   * @returns {string} The consignment file's bytes, in base64.
   * @throws {NoSuchElementError} If the wallet has no single consignment for this asset and transaction.
   * @throws {ValueError} If the consignment is not a file inside the wallet's data directory.
   * @throws {DisposalError} If the account has been disposed.
   */
  getConsignment (assetId, txid) {
    return base64.encode(new Uint8Array(fs.readFileSync(this.getConsignmentPath(assetId, txid))))
  }

  /**
   * Inspects a consignment: the asset, and the operations committed by the selected bundles' witness transactions,
   * with their inputs and outputs. It does not validate the consignment.
   *
   * @param {Object} options - The options.
   * @param {string} [options.consignmentPath] - The consignment file. If not set, the wallet's consignment of
   *   `assetId` and `txid`.
   * @param {string} [options.assetId] - The asset's id, to find the wallet's consignment.
   * @param {string} [options.txid] - The operation's transaction id, to find the wallet's consignment.
   * @param {'All' | 'Terminals' | { Witness: string }} [options.bundleFilter] - The bundles to inspect (default: the
   *   bundle of `txid` if set, otherwise `'Terminals'`, the bundles nothing in the consignment builds on).
   * @returns {Object} rgb-lib's consignment inspection.
   * @throws {NoSuchElementError} If the wallet has no single consignment for this asset and transaction.
   * @throws {ValueError} If neither a consignment path nor an asset and a transaction are given.
   * @throws {DisposalError} If the account has been disposed.
   */
  inspectConsignment (options = {}) {
    const path = options.consignmentPath ?? this.getConsignmentPath(options.assetId, options.txid)

    const bundleFilter = options.bundleFilter ?? (options.txid ? { Witness: options.txid } : 'Terminals')

    return rgblib.inspectConsignment(path, bundleFilter)
  }

  /**
   * Lists the wallet's RGB transfers.
   *
   * @param {string} [assetId] - If set, only lists the transfers of this asset.
   * @returns {Object[]} The transfers.
   */
  listTransfers (assetId) {
    return this._wallet.listTransfers(assetId ? { Id: assetId } : 'AnyOrNone', null)
  }

  /**
   * Lists the wallet's bitcoin transactions.
   *
   * @param {RgbReadOptions} [options] - The read's options.
   * @returns {Object[]} The transactions.
   */
  listTransactions (options) {
    const skipSync = skipSyncOf(options)

    return this._wallet.listTransactions(this._readOnline(skipSync), skipSync)
  }

  /**
   * Lists the wallet's utxos with their RGB allocations.
   *
   * @param {boolean} [settledOnly] - If true, only lists settled allocations (default: false).
   * @param {RgbReadOptions} [options] - The read's options.
   * @returns {Object[]} The utxos.
   */
  listUnspents (settledOnly = false, options) {
    const skipSync = skipSyncOf(options)

    return this._wallet.listUnspents(this._readOnline(skipSync), settledOnly, skipSync)
  }

  /**
   * Decodes an RGB invoice.
   *
   * @param {string} invoice - The invoice.
   * @returns {Object} The invoice's data.
   */
  decodeRgbInvoice (invoice) {
    return rgblib.invoiceData(invoice)
  }

  /**
   * Decodes an RGB invoice (the 2.x form of `decodeRgbInvoice`).
   *
   * @param {{ invoice: string } | string} options - The invoice, or an object carrying it.
   * @returns {Object} rgb-lib's invoice data.
   */
  decodeRGBInvoice (options) {
    return this.decodeRgbInvoice(typeof options === 'string' ? options : options?.invoice)
  }

  /**
   * Returns the RGB transfer a bitcoin transaction made.
   *
   * @param {string} hash - The transaction's hash.
   * @returns {Promise<Object | null>} The transfer, or null if the wallet has no transfer with this transaction.
   */
  async getTransferReceipt (hash) {
    return this.listTransfers().find(t => t.txid === hash) ?? null
  }

  /**
   * Disposes the account, freeing the native wallet unless it belongs to the account this one was created from.
   */
  dispose () {
    if (this._ownsWallet && this._rgb) {
      this._rgb.dispose()
    }

    this._rgb = null
  }
}
