/** @implements {IWalletAccount} */
export default class WalletAccountRgb extends WalletAccountReadOnlyRgb implements IWalletAccount {
    /**
     * Creates the RGB wallet account of a seed.
     *
     * @param {Uint8Array} seed - The 64-byte BIP-39 seed.
     * @param {RgbWalletConfig} config - The configuration object.
     * @returns {Promise<WalletAccountRgb>} The wallet account.
     * @throws {ValueError} If the seed is not 64 bytes, the network is not supported, or the data directory is missing.
     */
    static at(seed: Uint8Array, config?: RgbWalletConfig): Promise<WalletAccountRgb>;
    /** @private */
    private static _accountKey;
    /**
     * Creates the RGB wallet account of a seed. RGB wallets have a single account (index 0).
     *
     * @param {Uint8Array} seed - The 64-byte BIP-39 seed.
     * @param {RgbWalletConfig} config - The configuration object.
     * @throws {ValueError} If the seed is not 64 bytes, the network is not supported, or the data directory is missing.
     */
    constructor(seed: Uint8Array, config?: RgbWalletConfig);
    /** @private */
    private _signer;
    /** @private */
    private _coinType;
    /** @private */
    private _keyPair;
    /** @private */
    private _maxFeeSats;
    /**
     * The account's index (always 0).
     *
     * @type {number}
     */
    get index(): number;
    /**
     * The derivation path of the account's key pair (the message key, BIP-86).
     *
     * @type {string}
     */
    get path(): string;
    /**
     * The account's key pair: the key of the message address (m/86'/coin'/0'/0/0).
     *
     * The uint8 arrays are bound to the wallet account, so any external change will reflect to the internal
     * representation. Treat the key pair as a read-only view of the keys.
     *
     * @type {KeyPair}
     */
    get keyPair(): KeyPair;
    /**
     * The account's signer.
     *
     * @private
     * @throws {DisposalError} If the account has been disposed.
     */
    private get _activeSigner();
    /**
     * Signs a message (BIP-322, simple) with the account's message address.
     *
     * @param {string} message - The message to sign.
     * @returns {Promise<string>} The message's signature.
     * @throws {DisposalError} If the account has been disposed.
     */
    sign(message: string): Promise<string>;
    /**
     * Signs a transaction.
     *
     * @param {never} tx - The transaction.
     * @returns {Promise<never>}
     * @throws {UnsupportedOperationError} Always — the account only signs the transactions it builds, after checking
     *   them.
     */
    signTransaction(tx: never): Promise<never>;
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
    private _signChecked;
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
    private _orFail;
    /**
     * Sends a transaction.
     *
     * @param {RgbTransaction} tx - The transaction.
     * @returns {Promise<TransactionResult>} The transaction's result.
     * @throws {ValueError} If the address is not valid for the wallet's network, or the value is not positive.
     * @throws {MaximumFeeExceededError} If the transaction's fee exceeds the maximum transaction fee option.
     * @throws {DisposalError} If the account has been disposed.
     */
    sendTransaction(tx: RgbTransaction): Promise<TransactionResult>;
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
    transfer(options: TransferOptions): Promise<RgbTransferResult>;
    /**
     * Returns a read-only copy of the account. It uses the same rgb-lib wallet.
     *
     * @returns {Promise<WalletAccountReadOnlyRgb>} The read-only account.
     * @throws {DisposalError} If the account has been disposed.
     */
    toReadOnlyAccount(): Promise<WalletAccountReadOnlyRgb>;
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
    createUtxos(options?: {
        num?: number | bigint | string;
        size?: number | bigint | string;
        feeRate?: number;
    }): Promise<CreateUtxosResult>;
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
    drainTo(options: {
        address: string;
        destroyAssets?: boolean;
        feeRate?: number;
    }): Promise<TransactionResult>;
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
    receiveAsset(options?: {
        assetId?: string;
        amount?: number | bigint | string;
        witness?: boolean;
        durationSeconds?: number | bigint | string;
        minConfirmations?: number | bigint | string;
        transportEndpoints?: string[];
    }): Promise<any>;
    /**
     * Issues a non-inflatable asset (NIA).
     *
     * @param {{ ticker: string, name: string, precision: number | bigint | string, amounts: Array<number | bigint | string> }} options - The
     *   asset's ticker, name and precision, and the amounts to issue.
     * @returns {Object} The issued asset.
     */
    issueAssetNia(options: {
        ticker: string;
        name: string;
        precision: number | bigint | string;
        amounts: Array<number | bigint | string>;
    }): any;
    /**
     * Issues a collectible fungible asset (CFA).
     *
     * @param {{ name: string, details?: string, precision: number | bigint | string, amounts: Array<number | bigint | string>, filePath?: string }} options -
     *   The asset's name, details and precision, the amounts to issue, and an optional media file.
     * @returns {Object} The issued asset.
     */
    issueAssetCfa(options: {
        name: string;
        details?: string;
        precision: number | bigint | string;
        amounts: Array<number | bigint | string>;
        filePath?: string;
    }): any;
    /**
     * Issues a unique digital asset (UDA).
     *
     * @param {{ ticker: string, name: string, details?: string, precision: number | bigint | string, mediaFilePath?: string, attachmentsFilePaths?: string[] }} options -
     *   The asset's ticker, name, details and precision, and its media and attachment files.
     * @returns {Object} The issued asset.
     */
    issueAssetUda(options: {
        ticker: string;
        name: string;
        details?: string;
        precision: number | bigint | string;
        mediaFilePath?: string;
        attachmentsFilePaths?: string[];
    }): any;
    /**
     * Issues an inflatable fungible asset (IFA).
     *
     * @param {{ ticker: string, name: string, precision: number | bigint | string, amounts: Array<number | bigint | string>, inflationAmounts?: Array<number | bigint | string>, rejectListUrl?: string }} options -
     *   The asset's ticker, name and precision, the amounts to issue, the inflation rights, and an optional reject list.
     * @returns {Object} The issued asset.
     */
    issueAssetIfa(options: {
        ticker: string;
        name: string;
        precision: number | bigint | string;
        amounts: Array<number | bigint | string>;
        inflationAmounts?: Array<number | bigint | string>;
        rejectListUrl?: string;
    }): any;
    /**
     * Inflates an inflatable fungible asset (IFA).
     *
     * @param {{ assetId: string, amounts: Array<number | bigint | string>, feeRate?: number, minConfirmations?: number | bigint | string }} options -
     *   The asset's id, the amounts to issue, the fee rate (in sat/vB) and the confirmations required.
     * @returns {Promise<RgbTransferResult>} The operation's result.
     * @throws {DisposalError} If the account has been disposed.
     */
    inflate(options: {
        assetId: string;
        amounts: Array<number | bigint | string>;
        feeRate?: number;
        minConfirmations?: number | bigint | string;
    }): Promise<RgbTransferResult>;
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
    burn(options: {
        assetId: string;
        amount: number | bigint | string;
        reason?: string;
        feeRate?: number;
        minConfirmations?: number | bigint | string;
    }): Promise<RgbTransferResult>;
    /**
     * Refreshes the pending transfers: fetches consignments and acknowledgements, broadcasts and settles.
     *
     * @param {string} [assetId] - If set, only refreshes the transfers of this asset.
     * @returns {Object} The refresh's result, per transfer.
     */
    refresh(assetId?: string): any;
    /**
     * Syncs the wallet with the indexer.
     *
     * @param {Object} options - rgb-lib's sync options (e.g. `{ keychain: 'Colored', strategy: 'FullSync' }`, or
     *   `{ keychain: { Vanilla: { lookback: 20 } }, strategy: 'FullSync' }`).
     * @returns {Object} The sync's result.
     * @throws {ValueError} If the vanilla keychain's lookback is not an integer.
     */
    sync(options: any): any;
    /**
     * Fails pending transfers, releasing their allocations.
     *
     * @param {{ batchTransferIdx?: number | bigint | string, noAssetOnly?: boolean }} [options] - The transfer to fail. If not set, all
     *   eligible transfers.
     * @returns {boolean} True if any transfer was failed.
     */
    failTransfers(options?: {
        batchTransferIdx?: number | bigint | string;
        noAssetOnly?: boolean;
    }): boolean;
    /**
     * Deletes failed transfers.
     *
     * @param {{ batchTransferIdx?: number | bigint | string, noAssetOnly?: boolean }} [options] - The transfer to delete. If not set, all
     *   failed transfers.
     * @returns {boolean} True if any transfer was deleted.
     */
    deleteTransfers(options?: {
        batchTransferIdx?: number | bigint | string;
        noAssetOnly?: boolean;
    }): boolean;
    /**
     * Writes an encrypted backup of the wallet's state.
     *
     * @param {{ backupPath: string, password: string }} options - The backup file's path and password.
     */
    createBackup(options: {
        backupPath: string;
        password: string;
    }): void;
    /**
     * Returns whether the wallet's state changed since the last backup.
     *
     * @returns {boolean} True if a new backup is needed.
     */
    backupInfo(): boolean;
}
export type IWalletAccount = import("@tetherto/wdk-wallet").IWalletAccount;
export type KeyPair = import("@tetherto/wdk-wallet").KeyPair;
export type TransactionResult = import("@tetherto/wdk-wallet").TransactionResult;
export type TransferResult = import("@tetherto/wdk-wallet").TransferResult;
export type RgbTransaction = import("./wallet-account-read-only-rgb.js").RgbTransaction;
export type TransferOptions = import("./wallet-account-read-only-rgb.js").TransferOptions;
export type RgbWalletConfig = import("./wallet-account-read-only-rgb.js").RgbWalletConfig;
export type RgbTransferResult = {
    /**
     * - The transaction's hash.
     */
    hash: string;
    /**
     * - The fee paid (in satoshis).
     */
    fee: bigint;
    /**
     * - The index rgb-lib gives the transfer batch.
     */
    batchTransferIdx: number;
};
export type CreateUtxosResult = {
    /**
     * - The transaction's hash.
     */
    hash: string;
    /**
     * - The number of utxos created.
     */
    count: number;
    /**
     * - The fee paid (in satoshis).
     */
    fee: bigint;
};
import WalletAccountReadOnlyRgb from './wallet-account-read-only-rgb.js';
