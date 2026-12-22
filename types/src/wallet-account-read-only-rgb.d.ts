/**
 * Returns the address an account signs messages with (BIP-86, m/86'/coin'/0'/0/0).
 *
 * @param {string} accountXpubVanilla - The account xpub of the vanilla keychain.
 * @param {string} network - The bitcoin network.
 * @returns {string} The message address.
 */
export function messageAddress(accountXpubVanilla: string, network: string): string;
/**
 * Wraps a wallet so a read-only account can use it without owning it.
 *
 * @package
 * @param {RgbWallet} wallet - The wallet.
 * @returns {Object} The configuration entry carrying the wallet.
 */
export function sharedWallet(wallet: RgbWallet): any;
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
export function recipientFor(invoice: any, options: TransferOptions): {
    recipient: any;
    witness: boolean;
    witnessScriptHex: string | null;
};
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
export const DEFAULT_FEE_BLOCKS: 6;
/** @implements {IWalletAccountReadOnly} */
export default class WalletAccountReadOnlyRgb extends WalletAccountReadOnly implements IWalletAccountReadOnly {
    /**
     * Creates a new RGB read-only wallet account.
     *
     * @param {string | undefined} address - The account's address. If not set, `getAddress()` asks the wallet.
     * @param {RgbReadOnlyConfig} config - The configuration object.
     * @throws {ValueError} If the network is not supported, or the data directory or the wallet keys are missing.
     */
    constructor(address: string | undefined, config?: RgbReadOnlyConfig);
    /**
     * The wallet's network.
     *
     * @protected
     * @type {RgbNetwork}
     */
    protected _network: RgbNetwork;
    /**
     * The bitcoin network of the wallet's keys and addresses.
     *
     * @protected
     * @type {string}
     */
    protected _bitcoinNetwork: string;
    /**
     * The rgb-lib wallet.
     *
     * @protected
     * @type {RgbWallet | null}
     */
    protected _rgb: RgbWallet | null;
    /** @private */
    private _ownsWallet;
    /** @private */
    private _fixedAddress;
    /**
     * Returns the rgb-lib wallet, opening it on first use.
     *
     * @protected
     * @returns {Promise<any>} The rgb-lib wallet.
     * @throws {DisposalError} If the account has been disposed.
     */
    protected _wallet(): Promise<any>;
    /**
     * Throws if the account has been disposed, or the account it shares the wallet with has.
     *
     * @protected
     * @throws {DisposalError} If the account has been disposed.
     */
    protected _assertNotDisposed(): void;
    /**
     * Returns the wallet's online session, connecting to the indexer on first use.
     *
     * @protected
     * @returns {Promise<Object>} The online session.
     * @throws {DisposalError} If the account has been disposed.
     */
    protected _online(): Promise<any>;
    /**
     * Returns the online session for a read: none when the read skips the sync, as rgb-lib then needs no connection.
     *
     * @protected
     * @param {boolean} skipSync - Whether the read skips the sync.
     * @returns {Promise<Object | null>} The online session, or null.
     * @throws {DisposalError} If the account has been disposed.
     */
    protected _readOnline(skipSync: boolean): Promise<any | null>;
    /**
     * The address the account signs messages with (BIP-322).
     *
     * @type {string}
     */
    get messageAddress(): string;
    /**
     * Returns the account's settled bitcoin balance. Utxos that can hold RGB allocations are not counted.
     *
     * @param {RgbReadOptions} [options] - The read's options.
     * @returns {Promise<bigint>} The bitcoin balance (in satoshis).
     */
    getBalance(options?: RgbReadOptions): Promise<bigint>;
    /**
     * Returns the indexer's fee rate estimate for a confirmation within the given number of blocks.
     *
     * @param {number | bigint | string} [blocks] - The confirmation target (default: 6).
     * @returns {Promise<number>} The fee rate (in sat/vB, at least 1).
     */
    getFeeRate(blocks?: number | bigint | string): Promise<number>;
    /**
     * Returns the given fee rate, or the indexer's estimate if not set.
     *
     * @protected
     * @param {number} [feeRate] - The fee rate (in sat/vB).
     * @returns {Promise<number>} The fee rate (in sat/vB).
     * @throws {ValueError} If the fee rate is lower than 1 sat/vB.
     */
    protected _feeRate(feeRate?: number): Promise<number>;
    /**
     * Quotes the costs of a send transaction operation. No UTXO is reserved.
     *
     * @param {RgbTransaction} tx - The transaction.
     * @returns {Promise<Omit<TransactionResult, 'hash'>>} The transaction's quotes.
     */
    quoteSendTransaction(tx: RgbTransaction): Promise<Omit<TransactionResult, "hash">>;
    /**
     * Quotes the costs of a transfer operation. No allocation is reserved.
     *
     * @param {TransferOptions} options - The transfer's options.
     * @returns {Promise<Omit<TransferResult, 'hash'>>} The transfer's quotes.
     * @throws {ValueError} If the options or the invoice are not valid for this wallet.
     */
    quoteTransfer(options: TransferOptions): Promise<Omit<TransferResult, "hash">>;
    /**
     * Checks a transfer's options and invoice, and returns the parameters of rgb-lib's send.
     *
     * @protected
     * @param {TransferOptions} options - The transfer's options.
     * @returns {Promise<Object>} The send's parameters.
     * @throws {ValueError} If the options or the invoice are not valid for this wallet.
     */
    protected _transferPlan(options: TransferOptions): Promise<any>;
    /**
     * Returns rgb-lib's record of a bitcoin transaction of the wallet.
     *
     * @param {string} hash - The transaction's hash.
     * @param {RgbReadOptions} [options] - The read's options.
     * @returns {Promise<Object | null>} The transaction's record, or null if the wallet has no such transaction.
     */
    getTransactionReceipt(hash: string, options?: RgbReadOptions): Promise<any | null>;
    /**
     * Lists the wallet's RGB assets, grouped by schema.
     *
     * @param {string[]} [schemas] - The schemas to list (default: all).
     * @returns {Promise<Object>} The assets.
     */
    listAssets(schemas?: string[]): Promise<any>;
    /**
     * Returns the full balance of an RGB asset.
     *
     * @param {string} assetId - The asset's id.
     * @returns {Promise<{ settled: bigint, future: bigint, spendable: bigint }>} The balance.
     */
    getAssetBalance(assetId: string): Promise<{
        settled: bigint;
        future: bigint;
        spendable: bigint;
    }>;
    /**
     * Returns the metadata of an RGB asset.
     *
     * @param {string} assetId - The asset's id.
     * @returns {Promise<Object>} The asset's metadata (name, ticker, precision, supply, ...).
     */
    getAssetMetadata(assetId: string): Promise<any>;
    /**
     * Returns the path of the consignment of an RGB operation of the wallet (a transfer, a burn, an issuance's
     * inflation...), as rgb-lib saved it in the data directory.
     *
     * @param {string} assetId - The asset's id.
     * @param {string} txid - The operation's transaction id.
     * @returns {Promise<string>} The consignment file's path.
     * @throws {NoSuchElementError} If the wallet has no single consignment for this asset and transaction.
     * @throws {ValueError} If the consignment is not a file inside the wallet's data directory.
     * @throws {DisposalError} If the account has been disposed.
     */
    getConsignmentPath(assetId: string, txid: string): Promise<string>;
    /**
     * Returns the consignment of an RGB operation of the wallet (e.g. the proof of a burn), as base64.
     *
     * @param {string} assetId - The asset's id.
     * @param {string} txid - The operation's transaction id.
     * @returns {Promise<string>} The consignment file's bytes, in base64.
     * @throws {NoSuchElementError} If the wallet has no single consignment for this asset and transaction.
     * @throws {ValueError} If the consignment is not a file inside the wallet's data directory.
     * @throws {DisposalError} If the account has been disposed.
     */
    getConsignment(assetId: string, txid: string): Promise<string>;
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
     * @returns {Promise<Object>} rgb-lib's consignment inspection.
     * @throws {NoSuchElementError} If the wallet has no single consignment for this asset and transaction.
     * @throws {ValueError} If neither a consignment path nor an asset and a transaction are given.
     * @throws {DisposalError} If the account has been disposed.
     */
    inspectConsignment(options?: {
        consignmentPath?: string;
        assetId?: string;
        txid?: string;
        bundleFilter?: "All" | "Terminals" | {
            Witness: string;
        };
    }): Promise<any>;
    /**
     * Lists the wallet's RGB transfers.
     *
     * @param {string} [assetId] - If set, only lists the transfers of this asset.
     * @returns {Promise<Object[]>} The transfers.
     */
    listTransfers(assetId?: string): Promise<any[]>;
    /**
     * Lists the wallet's bitcoin transactions.
     *
     * @param {RgbReadOptions} [options] - The read's options.
     * @returns {Promise<Object[]>} The transactions.
     */
    listTransactions(options?: RgbReadOptions): Promise<any[]>;
    /**
     * Lists the wallet's UTXOs with their RGB allocations.
     *
     * @param {boolean} [settledOnly] - If true, only lists settled allocations (default: false).
     * @param {RgbReadOptions} [options] - The read's options.
     * @returns {Promise<Object[]>} The UTXOs.
     */
    listUnspents(settledOnly?: boolean, options?: RgbReadOptions): Promise<any[]>;
    /**
     * Decodes an RGB invoice.
     *
     * @param {string} invoice - The invoice.
     * @returns {Promise<Object>} The invoice's data.
     * @throws {Error} rgb-lib's `InvalidInvoice` (as `code`) if the invoice is not valid.
     */
    decodeRgbInvoice(invoice: string): Promise<any>;
    /**
     * Decodes an RGB invoice (the 2.x form of `decodeRgbInvoice`).
     *
     * @param {{ invoice: string } | string} options - The invoice, or an object carrying it.
     * @returns {Promise<Object>} rgb-lib's invoice data.
     */
    decodeRGBInvoice(options: {
        invoice: string;
    } | string): Promise<any>;
    /**
     * Returns the RGB transfer a bitcoin transaction made.
     *
     * @param {string} hash - The transaction's hash.
     * @returns {Promise<Object | null>} The transfer, or null if the wallet has no transfer with this transaction.
     */
    getTransferReceipt(hash: string): Promise<any | null>;
    /**
     * Disposes the account, closing the rgb-lib wallet unless it belongs to the account this one was created from. The
     * wallet closes once the calls already made on it are done, and releases its data directory then.
     *
     * @returns {Promise<void>} Resolves once that wallet is closed and its data directory released; it never rejects.
     *   Await it before another process, or another wallet, opens the same data directory.
     */
    dispose(): Promise<void>;
    /**
     * Resolves once the rgb-lib wallet this account owned is closed and its data directory released.
     *
     * @protected
     * @type {Promise<void> | undefined}
     */
    protected _closing: Promise<void> | undefined;
}
export type IWalletAccountReadOnly = import("@tetherto/wdk-wallet").IWalletAccountReadOnly;
export type TransactionReceipt = import("@tetherto/wdk-wallet").TransactionReceipt;
export type TransactionResult = import("@tetherto/wdk-wallet").TransactionResult;
export type TransferResult = import("@tetherto/wdk-wallet").TransferResult;
export type RgbNetwork = import("./rgb-wallet.js").RgbNetwork;
export type RgbIdentity = import("./rgb-wallet.js").RgbIdentity;
export type AssetSchema = import("./rgb-wallet.js").AssetSchema;
export type EvmChain = import("./rgb-wallet.js").EvmChain;
export type RgbTransaction = {
    /**
     * - The recipient's bitcoin address.
     */
    to: string;
    /**
     * - The amount to send (in satoshis).
     */
    value: number | bigint | string;
    /**
     * - The fee rate (in sat/vB). Defaults to the indexer's estimate for 6 blocks.
     */
    feeRate?: number;
    /**
     * - If true, rgb-lib picks the inputs without syncing the wallet with the indexer first
     * (default: false).
     */
    skipSync?: boolean;
};
export type RgbReadOptions = {
    /**
     * - If true, reads the wallet's database without syncing it with the indexer first,
     * and without connecting to the indexer: the result is as of the last sync (default: false, as in rgb-lib).
     */
    skipSync?: boolean;
};
export type TransferOptions = {
    /**
     * - The id of the RGB asset to transfer.
     */
    token: string;
    /**
     * - The recipient's RGB invoice.
     */
    recipient: string;
    /**
     * - The amount to transfer (in the asset's base unit).
     */
    amount: number | bigint | string;
    /**
     * - The fee rate (in sat/vB). Defaults to the indexer's estimate for 6 blocks.
     */
    feeRate?: number;
    /**
     * - The confirmations required before the transfer settles (default: 1).
     */
    minConfirmations?: number | bigint | string;
    /**
     * - The bitcoin paid to a witness invoice's output (in satoshis, default: 1000).
     */
    witnessAmountSat?: number | bigint | string;
    /**
     * - For a witness invoice, the bitcoin paid to its output and an optional
     * blinding (the 2.x form; `witnessData.amountSat` takes precedence over `witnessAmountSat`).
     */
    witnessData?: WitnessData;
};
export type WitnessData = {
    /**
     * - The bitcoin paid to the witness output (in satoshis, default: 1000).
     */
    amountSat?: number | bigint | string;
    /**
     * - The blinding of the witness output.
     */
    blinding?: number | bigint | string;
};
export type RgbWalletConfig = {
    /**
     * - The network.
     */
    network: RgbNetwork;
    /**
     * - A persistent, app-private directory for the wallet state. Losing it loses every RGB
     * allocation, so pick a path that survives app upgrades and OS cleanup (iOS `Library/Application Support/...`,
     * Android `filesDir/...`).
     */
    dataDir: string;
    /**
     * - The electrum (tcp://, ssl://) or esplora (http://, https://) url (default: the
     * network's default; required on networks other than mainnet, signet and utexo).
     */
    indexerUrl?: string;
    /**
     * - The RGB proxy endpoint (rpc:// or rpcs://) (default: the network's default;
     * required on networks other than mainnet, signet and utexo).
     */
    transportEndpoint?: string;
    /**
     * - If true, the account has one bitcoin address, its first one
     * (m/86'/coin'/0'/0/0), which also receives the bitcoin change; if false, `getAddress()` returns a new address on
     * every call. Fixed when the wallet is created: opening it with another value fails. Default: the value an existing
     * wallet was created with, else false, as in rgb-lib.
     */
    reuseAddress?: boolean;
    /**
     * - The asset schemas the wallet supports (default: all of them, except IFA
     * and BFA on mainnet unless `allowRecklessSchemas` is true).
     */
    supportedSchemas?: AssetSchema[];
    /**
     * - If true, allows supporting IFA and BFA on mainnet, as rgb-lib does
     * (default: false).
     */
    allowRecklessSchemas?: boolean;
    /**
     * - The EVM chains, by EIP-155 chain id, used to check BFA mints.
     * Receiving or minting a BFA asset needs the chain its bridge lives on.
     */
    evmChains?: Record<string, EvmChain>;
    /**
     * - The maximum fee amount for send transaction operations (in satoshis).
     */
    transactionMaxFee?: number | bigint;
    /**
     * - The maximum fee amount for transfer operations (in satoshis).
     */
    transferMaxFee?: number | bigint;
    /**
     * - The maximum fee of any transaction the account signs (in satoshis, default: 1,000,000).
     */
    maxFeeSats?: number | bigint;
    /**
     * - The VSS server to back the wallet's state up to
     * (default: `DEFAULT_VSS_SERVER_URL`, except on regtest and signet_custom, where VSS is off unless `url` is given;
     * null turns VSS off). Used by accounts opened with a seed or seed phrase.
     */
    vss?: import("./vss/index.js").RgbVssConfig | null;
};
export type RgbReadOnlyConfig = RgbWalletConfig & {
    keys: RgbIdentity;
};
import RgbWallet from './rgb-wallet.js';
import { WalletAccountReadOnly } from '@tetherto/wdk-wallet';
