/** @implements {IWalletAccount} */
export default class WalletAccountRgb extends WalletAccountReadOnlyRgb implements IWalletAccount {
    /**
     * Creates the RGB wallet account of a seed.
     *
     * @param {string | Uint8Array} seed - The BIP-39 seed phrase, or the 64-byte seed.
     * @param {RgbWalletConfig} config - The configuration object.
     * @returns {Promise<WalletAccountRgb>} The wallet account, with its rgb-lib wallet open.
     * @throws {ValueError} If the seed is not valid, the network is not supported, or the data directory is missing.
     * @throws {Error} rgb-lib's error if the wallet does not open (e.g. `WalletAlreadyOpen`, as `code`).
     */
    static at(seed: string | Uint8Array, config?: RgbWalletConfig): Promise<WalletAccountRgb>;
    /**
     * Opens an account's rgb-lib wallet, disposing the account if it does not open.
     *
     * @private
     * @param {WalletAccountRgb} account - The account.
     * @returns {Promise<WalletAccountRgb>} The account.
     */
    private static _opened;
    /**
     * Restores an encrypted backup into the configuration's data directory, then opens the account there.
     *
     * @param {string | Uint8Array} seed - The BIP-39 seed phrase, or the 64-byte seed.
     * @param {RgbWalletConfig & { backupFilePath: string, password: string }} config - The configuration object, with the
     *   backup file's path and its password.
     * @returns {Promise<WalletAccountRgb>} The restored wallet account.
     * @throws {ValueError} If the backup file's path, the password or the data directory is missing.
     */
    static fromBackup(seed: string | Uint8Array, config?: RgbWalletConfig & {
        backupFilePath: string;
        password: string;
    }): Promise<WalletAccountRgb>;
    /** @private */
    private static _accountKey;
    /**
     * Creates the RGB wallet account of a seed. RGB wallets have a single account (index 0). The rgb-lib wallet is
     * opened on first use; `WalletAccountRgb.at` opens it before returning the account.
     *
     * @param {string | Uint8Array} seed - The BIP-39 seed phrase, or the 64-byte seed.
     * @param {RgbWalletConfig} config - The configuration object.
     * @throws {ValueError} If the seed is not valid, the network is not supported, or the data directory is missing.
     */
    constructor(seed: string | Uint8Array, config?: RgbWalletConfig);
    /** @private */
    private _signer;
    /** @private */
    private _coinType;
    /** @private */
    private _keyPair;
    /** @private */
    private _maxFeeSats;
    /**
     * What the psbts built by the `*Begin` methods must do, by psbt, until they are signed.
     *
     * @private
     * @type {Map<string, Object>}
     */
    private _built;
    /**
     * The VSS configuration, or null when VSS backup is off.
     *
     * @private
     */
    private _vss;
    /**
     * The VSS secrets of the seed; null if VSS is off.
     *
     * @private
     * @type {import('./vss/index.js').VssSecrets | null}
     */
    private _vssSecrets;
    /**
     * The tail of the queue that runs VSS operations one at a time.
     *
     * @private
     * @type {Promise<unknown>}
     */
    private _vssQueue;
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
     * The derivation path of the colored (RGB) account (BIP-86, coin 827166 on mainnet and 827167 elsewhere).
     *
     * @type {string}
     */
    get coloredPath(): string;
    /**
     * The account's key pair: the key of the message address (m/86'/coin'/0'/0/0), with the wallet's account xpubs
     * and master fingerprint (the `keys` of a {@link WalletAccountReadOnlyRgb}).
     *
     * The uint8 arrays are bound to the wallet account, so any external change will reflect to the internal
     * representation. Treat the key pair as a read-only view of the keys.
     *
     * @type {RgbKeyPair}
     */
    get keyPair(): RgbKeyPair;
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
     * Builds and signs a bitcoin transaction without sending it. The result can be sent later with
     * `sendTransaction(signedPsbt)`. Its inputs stay reserved until then: to release them without sending it, call
     * `abortPendingVanillaTx` with its id.
     *
     * @param {RgbTransaction} tx - The transaction.
     * @returns {Promise<string>} The signed psbt (base64).
     * @throws {ValueError} If the address is not valid for the wallet's network, or the value is not positive.
     * @throws {MaximumFeeExceededError} If the transaction's fee exceeds the maximum transaction fee option.
     * @throws {DisposalError} If the account has been disposed.
     */
    signTransaction(tx: RgbTransaction): Promise<string>;
    /**
     * Signs a psbt built by the wallet (by `sendBegin`, `sendBtcBegin`, `createUtxosBegin`, `burnBegin`,
     * `inflateBegin` or `drainToBegin`). Before signing, it checks the psbt: every input is the wallet's (taproot, key
     * path), the fee is positive and within the limits, at most one output pays outside the wallet, an RGB commitment
     * only comes with colorable inputs, and colorable inputs are only spent by RGB operations or a drain that destroys
     * assets. A psbt from one of this account's `*Begin` methods is checked against what that call requested (the
     * operation, a witness invoice's output, the recipient, the utxos created); any other psbt only against what its
     * own outputs say. The fee limits are `maxFeeSats`, `transactionMaxFee` for bitcoin sends, `transferMaxFee` for RGB
     * operations and `options.maxFee`; the lowest applies.
     *
     * What a `*Begin` call requested is only kept in memory (the last 32 psbts, until signed). A psbt of unknown origin,
     * e.g. one read back from storage after a restart, may pay its one outside output to any address: pass
     * `approvedOutputs` with the payment's address and amount (an empty array if it must pay none), or start the
     * operation again.
     *
     * @param {string} psbt - The psbt (base64).
     * @param {SignPsbtOptions} [options] - The options.
     * @returns {Promise<string>} The signed psbt (base64).
     * @throws {ValueError} If the psbt is not a transaction the wallet builds, or an option is not valid.
     * @throws {MaximumFeeExceededError} If the psbt's fee exceeds a fee limit.
     * @throws {AssertionError} If the psbt doesn't match what was requested (an `OnchainSigningError`). A refused psbt of
     *   `sendBtcBegin`, `createUtxosBegin` or `drainToBegin` keeps its inputs reserved: release them with
     *   `abortPendingVanillaTx`.
     * @throws {DisposalError} If the account has been disposed.
     */
    signPsbt(psbt: string, options?: SignPsbtOptions): Promise<string>;
    /**
     * Checks a psbt as `signPsbt` does, without signing it, and returns what the signer would sign: the txid, the fee,
     * the virtual size once signed, and the inputs and outputs with their role. Show it before calling `signPsbt`.
     *
     * @param {string} psbt - The psbt (base64).
     * @param {SignPsbtOptions} [options] - The options, as for `signPsbt`.
     * @returns {Promise<PsbtPlan>} The signer's plan.
     * @throws {ValueError} If the psbt is not a transaction the wallet builds, or an option is not valid.
     * @throws {MaximumFeeExceededError} If the psbt's fee exceeds a fee limit.
     * @throws {AssertionError} If the psbt doesn't match what was requested (an `OnchainSigningError`).
     * @throws {DisposalError} If the account has been disposed.
     */
    inspectPsbt(psbt: string, options?: SignPsbtOptions): Promise<PsbtPlan>;
    /**
     * Returns what a psbt is checked against: what its `*Begin` call requested, or else what its outputs say, narrowed by
     * the caller's options.
     *
     * @private
     * @param {string} psbt - The psbt (base64).
     * @param {SignPsbtOptions} options - The options.
     * @returns {{ expectation: Object, limit: { maxFee?: bigint, operation: string } }} The expectation and fee limit.
     */
    private _reviewOf;
    /**
     * Remembers what a psbt built by a `*Begin` method must do. Only the last 32 are kept.
     *
     * @private
     * @param {string} psbt - The psbt (base64).
     * @param {Object} expectation - The signer's expectation, without the maximum fee.
     * @returns {string} The psbt.
     */
    private _remember;
    /**
     * Returns what the signer checks a psbt of unknown origin against, from the psbt's own outputs.
     *
     * @private
     * @param {string} psbt - The psbt (base64).
     * @returns {Object} The signer's expectation, without the maximum fee.
     * @throws {ValueError} If the psbt is not a transaction the wallet builds.
     */
    private _expectationOf;
    /**
     * Builds and signs a bitcoin send.
     *
     * @private
     * @param {RgbTransaction} tx - The transaction.
     * @returns {Promise<{ signedPsbt: string, plan: Object, wallet: Object, online: Object }>} The signed psbt, the
     *   signer's plan, the rgb-lib wallet and the online session.
     */
    private _signedBtcSend;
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
     * Checks a psbt against what the operation should do and against a fee limit.
     *
     * @private
     * @param {string} psbt - The psbt, as built by rgb-lib.
     * @param {Object} expectation - The signer's expectation, without the maximum fee.
     * @param {{ maxFee?: number | bigint, operation?: string }} [limit] - A fee limit from the configuration.
     * @returns {{ signer: Object, full: Object, plan: Object }} The signer, the full expectation and the signer's plan.
     * @throws {MaximumFeeExceededError} If the psbt's fee exceeds `limit.maxFee`.
     * @throws {DisposalError} If the account has been disposed.
     */
    private _inspected;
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
    private _orFail;
    /**
     * Runs the rest of a bitcoin operation begun with rgb-lib; if it fails, aborts the operation, releasing the inputs
     * its begin reserved. An error of the abort is set as the original error's `cleanupError`.
     *
     * @private
     * @param {Object} wallet - The rgb-lib wallet the operation was begun on.
     * @param {string} psbt - The operation's psbt (base64).
     * @param {() => any} fn - The rest of the operation.
     * @returns {Promise<any>} The result of `fn`.
     */
    private _orAbort;
    /**
     * Sends a transaction.
     *
     * @param {RgbTransaction | string} tx - The transaction, or a psbt signed by `signTransaction` (base64).
     * @returns {Promise<TransactionResult>} The transaction's result.
     * @throws {ValueError} If the address is not valid for the wallet's network, the value is not positive, or the signed
     *   psbt is not valid.
     * @throws {MaximumFeeExceededError} If the transaction's fee exceeds the maximum transaction fee option.
     * @throws {DisposalError} If the account has been disposed.
     */
    sendTransaction(tx: RgbTransaction | string): Promise<TransactionResult>;
    /**
     * Quotes the costs of a send transaction operation.
     *
     * @param {RgbTransaction | string} tx - The transaction, or a psbt signed by `signTransaction` (base64).
     * @returns {Promise<Omit<TransactionResult, 'hash'>>} The transaction's quotes.
     * @throws {ValueError} If the transaction or the signed psbt is not valid.
     */
    quoteSendTransaction(tx: RgbTransaction | string): Promise<Omit<TransactionResult, "hash">>;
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
     * Returns what the psbt of a transfer must do: pay a witness invoice's output exactly what was requested.
     *
     * @private
     * @param {string} psbt - The psbt (base64).
     * @param {{ witness: boolean, witnessScriptHex?: string, recipient: Object }} plan - The transfer's plan.
     * @returns {Object} The signer's expectation.
     * @throws {AssertionError} If the psbt doesn't pay a witness invoice's output as requested.
     */
    private _transferExpectation;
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
     * @param {boolean} [options.upTo] - If true, only creates the utxos missing to have `num` free ones (default: false).
     * @param {boolean} [options.skipSync] - If true, rgb-lib picks the inputs without syncing the wallet with the indexer
     *   first (default: false).
     * @returns {Promise<CreateUtxosResult>} The operation's result.
     * @throws {ValueError} If the number of utxos is not between 1 and 255, or an option is not an integer.
     * @throws {AssertionError} If the transaction doesn't create the requested utxos.
     * @throws {DisposalError} If the account has been disposed.
     */
    createUtxos(options?: {
        num?: number | bigint | string;
        size?: number | bigint | string;
        feeRate?: number;
        upTo?: boolean;
        skipSync?: boolean;
    }): Promise<CreateUtxosResult>;
    /**
     * Begins a utxo creation, reserving its inputs, and returns its psbt and what it must do.
     *
     * @private
     * @param {Object} options - The options of `createUtxos`.
     * @returns {Promise<{ psbt: string, expectation: Object, wallet: Object, online: Object }>} The psbt, the signer's
     *   expectation, the rgb-lib wallet and the online session.
     */
    private _createUtxosPsbt;
    /**
     * Sends all the wallet's bitcoin to an address. rgb-lib drains every utxo, including those that can hold RGB
     * allocations; if any is spent, `destroyAssets` must be true, since the assets on it are lost. The wallet is not
     * usable afterwards.
     *
     * A drain also spends the inputs that pending bitcoin sends, UTXO creations or drains reserved. Before draining,
     * check `listPendingVanillaTxs()` and release the ones you don't need with `abortPendingVanillaTx(txid)`, by the
     * rule documented there.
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
     * Begins a drain, reserving its inputs, and returns its psbt and what it must do.
     *
     * @private
     * @param {Object} options - The options of `drainTo`.
     * @returns {Promise<{ psbt: string, expectation: Object, wallet: Object, online: Object }>} The psbt, the signer's
     *   expectation, the rgb-lib wallet and the online session.
     */
    private _drainPsbt;
    /**
     * Creates an invoice to receive an RGB asset.
     *
     * @param {Object} [options] - The options.
     * @param {string} [options.assetId] - The asset to receive. If not set, any asset.
     * @param {number | bigint | string} [options.amount] - The amount to receive. If not set, any amount.
     * @param {boolean} [options.witness] - If true, receives to a new output paid by the sender instead of blinding one
     *   of the wallet's utxos.
     * @param {number | bigint | string} [options.durationSeconds] - The invoice's lifetime (in seconds, default: 86400).
     * @param {number | bigint | string} [options.expirationTimestamp] - The invoice's expiration (unix time, in seconds).
     *   If set, `durationSeconds` is ignored.
     * @param {number | bigint | string} [options.minConfirmations] - The confirmations required (default: 1).
     * @param {string[]} [options.transportEndpoints] - The RGB proxy, at most 1 (default: the configured one).
     * @returns {Promise<Object>} rgb-lib's receive data (invoice, recipient id, expiration timestamp, ...).
     * @throws {DisposalError} If the account has been disposed.
     */
    receiveAsset(options?: {
        assetId?: string;
        amount?: number | bigint | string;
        witness?: boolean;
        durationSeconds?: number | bigint | string;
        expirationTimestamp?: number | bigint | string;
        minConfirmations?: number | bigint | string;
        transportEndpoints?: string[];
    }): Promise<any>;
    /**
     * Issues a non-inflatable asset (NIA).
     *
     * @param {{ ticker: string, name: string, precision: number | bigint | string, amounts: Array<number | bigint | string> }} options - The
     *   asset's ticker, name and precision, and the amounts to issue.
     * @returns {Promise<Object>} The issued asset.
     */
    issueAssetNia(options: {
        ticker: string;
        name: string;
        precision: number | bigint | string;
        amounts: Array<number | bigint | string>;
    }): Promise<any>;
    /**
     * Issues a collectible fungible asset (CFA).
     *
     * @param {{ name: string, details?: string, precision: number | bigint | string, amounts: Array<number | bigint | string>, filePath?: string }} options -
     *   The asset's name, details and precision, the amounts to issue, and an optional media file.
     * @returns {Promise<Object>} The issued asset.
     */
    issueAssetCfa(options: {
        name: string;
        details?: string;
        precision: number | bigint | string;
        amounts: Array<number | bigint | string>;
        filePath?: string;
    }): Promise<any>;
    /**
     * Issues a unique digital asset (UDA).
     *
     * @param {{ ticker: string, name: string, details?: string, precision: number | bigint | string, mediaFilePath?: string, attachmentsFilePaths?: string[] }} options -
     *   The asset's ticker, name, details and precision, and its media and attachment files.
     * @returns {Promise<Object>} The issued asset.
     */
    issueAssetUda(options: {
        ticker: string;
        name: string;
        details?: string;
        precision: number | bigint | string;
        mediaFilePath?: string;
        attachmentsFilePaths?: string[];
    }): Promise<any>;
    /**
     * Issues an inflatable fungible asset (IFA).
     *
     * @param {{ ticker?: string | null, name: string, precision: number | bigint | string, amounts: Array<number | bigint | string>, inflationAmounts?: Array<number | bigint | string>, rejectListUrl?: string, rejectListUrlOpt?: string }} options -
     *   The asset's ticker (optional; rgb-lib checks it as a Unicode ticker, `InvalidTicker` otherwise), name and
     *   precision, the amounts to issue, the inflation rights, and an optional reject list (`rejectListUrlOpt` is the
     *   2.x name of `rejectListUrl`).
     * @returns {Promise<Object>} The issued asset.
     */
    issueAssetIfa(options: {
        ticker?: string | null;
        name: string;
        precision: number | bigint | string;
        amounts: Array<number | bigint | string>;
        inflationAmounts?: Array<number | bigint | string>;
        rejectListUrl?: string;
        rejectListUrlOpt?: string;
    }): Promise<any>;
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
     * Starts an inflation: builds its psbt and reserves its allocations.
     *
     * @private
     * @param {Object} options - The options of `inflate`.
     * @returns {Promise<{ begin: { psbt: string, batchTransferIdx: bigint }, wallet: Object, online: Object }>} rgb-lib's
     *   result, the rgb-lib wallet and the online session.
     */
    private _inflatePsbt;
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
     * Starts a burn: builds its psbt and reserves its allocations.
     *
     * @private
     * @param {Object} options - The options of `burn`.
     * @returns {Promise<{ begin: { psbt: string, batchTransferIdx: bigint }, wallet: Object, online: Object }>} rgb-lib's
     *   result, the rgb-lib wallet and the online session.
     * @throws {ValueError} If the reason is not 32 bytes in hex.
     */
    private _burnPsbt;
    /**
     * Refreshes the pending transfers: fetches consignments and acknowledgements, broadcasts and settles.
     *
     * @param {string} [assetId] - If set, only refreshes the transfers of this asset.
     * @param {Object} [options] - The refresh's options.
     * @param {boolean} [options.skipSync] - If true, does not sync the wallet with the indexer before checking incoming
     *   witness transfers (default: false). The refresh still needs the indexer and the RGB proxy.
     * @returns {Promise<Object>} The refresh's result, per transfer.
     */
    refresh(assetId?: string, options?: {
        skipSync?: boolean;
    }): Promise<any>;
    /**
     * Syncs the wallet with the indexer.
     *
     * @param {Object} options - rgb-lib's sync options (e.g. `{ keychain: 'Colored', strategy: 'FullSync' }`, or
     *   `{ keychain: { Vanilla: { lookback: 20 } }, strategy: 'FullSync' }`).
     * @returns {Promise<void>}
     * @throws {ValueError} If the vanilla keychain's lookback is not an integer.
     */
    sync(options: any): Promise<void>;
    /**
     * Fails pending transfers, releasing their allocations.
     *
     * @param {{ batchTransferIdx?: number | bigint | string, noAssetOnly?: boolean, skipSync?: boolean } | number | bigint | string} [options] -
     *   The transfer to fail, or just its batch transfer index. If not set, all eligible transfers. If `skipSync` is
     *   true, the wallet is not synced with the indexer first (default: false).
     * @returns {Promise<boolean>} True if any transfer was failed.
     */
    failTransfers(options?: {
        batchTransferIdx?: number | bigint | string;
        noAssetOnly?: boolean;
        skipSync?: boolean;
    } | number | bigint | string): Promise<boolean>;
    /**
     * Deletes failed transfers.
     *
     * @param {{ batchTransferIdx?: number | bigint | string, noAssetOnly?: boolean }} [options] - The transfer to delete. If not set, all
     *   failed transfers.
     * @returns {Promise<boolean>} True if any transfer was deleted.
     */
    deleteTransfers(options?: {
        batchTransferIdx?: number | bigint | string;
        noAssetOnly?: boolean;
    }): Promise<boolean>;
    /**
     * Writes an encrypted backup of the wallet's state.
     *
     * @param {{ backupPath: string, password: string }} options - The backup file's path and password.
     * @returns {Promise<void>}
     */
    createBackup(options: {
        backupPath: string;
        password: string;
    }): Promise<void>;
    /**
     * Returns whether the wallet's state changed since the last backup.
     *
     * @returns {Promise<boolean>} True if a new backup is needed.
     */
    backupInfo(): Promise<boolean>;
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
    vssBackup(options?: {
        replaceVersion?: number;
    }): Promise<{
        version: number;
    }>;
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
    vssBackupInfo(options?: {
        offline?: boolean;
    }): Promise<{
        backupExists: boolean | null;
        serverVersion: number | null;
        knownVersion: number | null;
        backupRequired: boolean;
        lastBackupError: string | null;
    }>;
    /**
     * Runs an operation of several rgb-lib calls (build a psbt, sign it, broadcast it) after the account's other such
     * operations, so their calls don't interleave (e.g. two sends picking the same inputs).
     *
     * @private
     * @template T
     * @param {() => Promise<T>} operation - The operation.
     * @returns {Promise<T>} The operation's result.
     * @throws {DisposalError} If the account has been disposed.
     */
    private _exclusive;
    /**
     * Throws if the account has been disposed.
     *
     * @private
     * @throws {DisposalError} If the account has been disposed.
     */
    private _assertOpen;
    /**
     * Records the error of a failed upload in the VSS state.
     *
     * @private
     */
    private _saveVssError;
    /**
     * The rgb-lib wallet's directory.
     *
     * @private
     * @type {string}
     */
    private get _walletDir();
    /** @private */
    private get _vssWallet();
    /**
     * Runs VSS operations one at a time.
     *
     * @private
     */
    private _vssOperation;
    /**
     * Returns the rgb-lib wallet, to reach rgb-lib methods the account does not wrap. Its methods follow rgb-lib's
     * napi bindings (`rgb-lib-bare` on Bare, `rgb-lib` on Node.js): they are async, take the online session
     * first and integers as BigInt, and their errors carry rgb-lib's error name as `code`. A psbt from one of its
     * `*Begin` methods can be signed with `signPsbt`. Don't close it: `dispose()` does.
     *
     * @returns {Promise<Object>} The rgb-lib wallet.
     * @throws {DisposalError} If the account has been disposed.
     */
    getRgbWallet(): Promise<any>;
    /**
     * Returns the rgb-lib online session, connecting to the indexer on first use. Pass it to the rgb-lib wallet's
     * methods that need one.
     *
     * @returns {Promise<Object>} The online session.
     * @throws {DisposalError} If the account has been disposed.
     */
    getRgbOnline(): Promise<any>;
    /**
     * Returns a page of the account's RGB transfers.
     *
     * @param {Object} [options] - The options.
     * @param {string} [options.assetId] - If set, only the transfers of this asset.
     * @param {number} [options.limit] - The number of transfers to return (default: 10).
     * @param {number} [options.skip] - The number of transfers to skip (default: 0).
     * @returns {Promise<Array<Object>>} The transfers.
     */
    getTransfers(options?: {
        assetId?: string;
        limit?: number;
        skip?: number;
    }): Promise<Array<any>>;
    /**
     * Estimates the fee rate for a transaction to confirm within a number of blocks (same as `getFeeRate`).
     *
     * @param {number | bigint | string} [blocks] - The number of blocks (default: 6).
     * @returns {Promise<number>} The fee rate (in sat/vB, at least 1).
     */
    estimateFeeRate(blocks?: number | bigint | string): Promise<number>;
    /**
     * Refreshes all the pending transfers (same as `refresh()`).
     *
     * @returns {Promise<Object>} The refresh's result, per transfer.
     */
    refreshWallet(): Promise<any>;
    /**
     * Syncs both keychains of the wallet with the indexer: the colored one, then the vanilla one.
     */
    syncWallet(): Promise<void>;
    /**
     * Returns the account's address and bitcoin balance.
     *
     * @param {RgbReadOptions} [options] - The read's options.
     * @returns {Promise<{ address: string, btcBalance: Object }>} The address and rgb-lib's bitcoin balance (vanilla and
     *   colored; settled, future and spendable).
     */
    registerWallet(options?: RgbReadOptions): Promise<{
        address: string;
        btcBalance: any;
    }>;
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
    restoreFromBackup(params?: {
        backupFilePath: string;
        password: string;
        dataDir: string;
    }): Promise<void>;
    /**
     * Starts an RGB transfer: builds its psbt and reserves its allocations. Sign it with `signPsbt` and finish it with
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
     * @returns {Promise<{ psbt: string, batchTransferIdx: number }>} The unsigned psbt (base64) and the index of the
     *   transfer batch, for `failTransfers`.
     * @throws {ValueError} If the options or the invoice are not valid for this wallet.
     * @throws {DisposalError} If the account has been disposed.
     */
    sendBegin(options: {
        invoice: string;
        assetId?: string;
        amount: number | bigint | string;
        witnessData?: {
            amountSat: number | bigint | string;
            blinding?: number | bigint | string;
        };
        feeRate?: number;
        minConfirmations?: number | bigint | string;
    }): Promise<{
        psbt: string;
        batchTransferIdx: number;
    }>;
    /**
     * Remembers what the psbt of a started RGB operation must do. If that can't be told, fails the operation.
     *
     * @private
     * @param {Object} wallet - The rgb-lib wallet the operation was started on.
     * @param {Object} online - The online session the operation was started with.
     * @param {{ psbt: string, batchTransferIdx: bigint }} begin - rgb-lib's result.
     * @param {() => Object} expectationOf - Returns the signer's expectation.
     * @returns {Promise<{ psbt: string, batchTransferIdx: number }>} The psbt and the batch transfer index.
     */
    private _begun;
    /**
     * Finishes an RGB transfer started by `sendBegin`: posts the consignment and broadcasts the signed psbt.
     * Keep the signed psbt for retryable failures. `SendCancelled` means the consignment could not be posted and the
     * signed transaction was revoked: the send can no longer complete. Release its allocations with
     * `failTransfers(batchTransferIdx)`, then start a new send. `CannotEndTransfer` means the send was already ended or
     * failed: check its status (`refresh`, `getTransfers`) instead of retrying it.
     *
     * @param {{ signedPsbt: string }} options - The signed psbt (base64).
     * @returns {Promise<RgbOperationResult>} The transaction's id and the batch transfer index.
     * @throws {DisposalError} If the account has been disposed.
     */
    sendEnd(options: {
        signedPsbt: string;
    }): Promise<RgbOperationResult>;
    /**
     * Starts a bitcoin send: builds its psbt and reserves its inputs. Sign it with `signPsbt` and send it with
     * `sendBtcEnd`, or release the inputs with `abortPendingVanillaTx`.
     *
     * @param {{ to?: string, address?: string, value?: number | bigint | string, amount?: number | bigint | string, feeRate?: number, skipSync?: boolean }} options -
     *   The recipient's address (`to` or `address`), the amount in satoshis (`value` or `amount`), the fee rate, and
     *   whether to pick the inputs without syncing the wallet with the indexer first (`skipSync`, default: false).
     * @returns {Promise<string>} The unsigned psbt (base64).
     * @throws {ValueError} If the address is not valid for the wallet's network, or the amount is not positive.
     * @throws {DisposalError} If the account has been disposed.
     */
    sendBtcBegin(options: {
        to?: string;
        address?: string;
        value?: number | bigint | string;
        amount?: number | bigint | string;
        feeRate?: number;
        skipSync?: boolean;
    }): Promise<string>;
    /**
     * Broadcasts a bitcoin send signed with `signPsbt`.
     *
     * @param {{ signedPsbt: string }} options - The signed psbt (base64).
     * @returns {Promise<string>} The transaction's id.
     * @throws {DisposalError} If the account has been disposed.
     */
    sendBtcEnd(options: {
        signedPsbt: string;
    }): Promise<string>;
    /**
     * Starts a utxo creation: builds its psbt and reserves its inputs. Sign it with `signPsbt` and finish it with
     * `createUtxosEnd`, or release the inputs with `abortPendingVanillaTx`.
     *
     * @param {{ upTo?: boolean, num?: number | bigint | string, size?: number | bigint | string, feeRate?: number, skipSync?: boolean }} [options] -
     *   Whether to only create the missing utxos, how many (default: 5), their size (in satoshis, default: 1000), the
     *   fee rate, and whether to pick the inputs without syncing the wallet with the indexer first (`skipSync`,
     *   default: false).
     * @returns {Promise<string>} The unsigned psbt (base64).
     * @throws {ValueError} If the number of utxos is not between 1 and 255, or an option is not an integer.
     * @throws {AssertionError} If the transaction doesn't create the requested utxos.
     * @throws {DisposalError} If the account has been disposed.
     */
    createUtxosBegin(options?: {
        upTo?: boolean;
        num?: number | bigint | string;
        size?: number | bigint | string;
        feeRate?: number;
        skipSync?: boolean;
    }): Promise<string>;
    /**
     * Broadcasts a utxo creation signed with `signPsbt`.
     *
     * @param {{ signedPsbt: string }} options - The signed psbt (base64).
     * @returns {Promise<number>} The number of utxos created.
     * @throws {DisposalError} If the account has been disposed.
     */
    createUtxosEnd(options: {
        signedPsbt: string;
    }): Promise<number>;
    /**
     * Starts a burn: builds its psbt and reserves its allocations. Sign it with `signPsbt` and finish it with `burnEnd`,
     * or release it with `failTransfers(batchTransferIdx)`. Only IFA and BFA assets can be burned.
     *
     * @param {{ assetId: string, amount: number | bigint | string, reason?: string, feeRate?: number, minConfirmations?: number | bigint | string }} options -
     *   The options, as for `burn`.
     * @returns {Promise<{ psbt: string, batchTransferIdx: number }>} The unsigned psbt (base64) and the batch transfer
     *   index.
     * @throws {ValueError} If the reason is not 32 bytes in hex.
     * @throws {DisposalError} If the account has been disposed.
     */
    burnBegin(options: {
        assetId: string;
        amount: number | bigint | string;
        reason?: string;
        feeRate?: number;
        minConfirmations?: number | bigint | string;
    }): Promise<{
        psbt: string;
        batchTransferIdx: number;
    }>;
    /**
     * Finishes a burn started by `burnBegin`: broadcasts the signed psbt.
     *
     * @param {{ signedPsbt: string }} options - The signed psbt (base64).
     * @returns {Promise<RgbOperationResult>} The transaction's id and the batch transfer index.
     * @throws {DisposalError} If the account has been disposed.
     */
    burnEnd(options: {
        signedPsbt: string;
    }): Promise<RgbOperationResult>;
    /**
     * Starts an inflation: builds its psbt and reserves its allocations. Sign it with `signPsbt` and finish it with
     * `inflateEnd`, or release it with `failTransfers(batchTransferIdx)`.
     *
     * @param {{ assetId: string, amounts: Array<number | bigint | string>, feeRate?: number, minConfirmations?: number | bigint | string }} options -
     *   The options, as for `inflate`.
     * @returns {Promise<{ psbt: string, batchTransferIdx: number }>} The unsigned psbt (base64) and the batch transfer
     *   index.
     * @throws {DisposalError} If the account has been disposed.
     */
    inflateBegin(options: {
        assetId: string;
        amounts: Array<number | bigint | string>;
        feeRate?: number;
        minConfirmations?: number | bigint | string;
    }): Promise<{
        psbt: string;
        batchTransferIdx: number;
    }>;
    /**
     * Finishes an inflation started by `inflateBegin`: broadcasts the signed psbt.
     *
     * @param {{ signedPsbt: string }} options - The signed psbt (base64).
     * @returns {Promise<RgbOperationResult>} The transaction's id and the batch transfer index.
     * @throws {DisposalError} If the account has been disposed.
     */
    inflateEnd(options: {
        signedPsbt: string;
    }): Promise<RgbOperationResult>;
    /**
     * Starts a drain: builds its psbt and reserves its inputs. Sign it with `signPsbt` and send it with `drainToEnd`, or
     * release the inputs with `abortPendingVanillaTx`. Like `drainTo`, it also takes the inputs that pending bitcoin
     * operations reserved: check `listPendingVanillaTxs()` first.
     *
     * @param {{ address: string, destroyAssets?: boolean, feeRate?: number }} options - The options, as for `drainTo`.
     * @returns {Promise<string>} The unsigned psbt (base64).
     * @throws {ValueError} If the address is not valid, or the drain spends utxos that can hold RGB allocations and
     *   `destroyAssets` is not true.
     * @throws {AssertionError} If the transaction doesn't pay the requested address.
     * @throws {DisposalError} If the account has been disposed.
     */
    drainToBegin(options: {
        address: string;
        destroyAssets?: boolean;
        feeRate?: number;
    }): Promise<string>;
    /**
     * Broadcasts a drain signed with `signPsbt`.
     *
     * @param {{ signedPsbt: string }} options - The signed psbt (base64).
     * @returns {Promise<string>} The transaction's id.
     * @throws {DisposalError} If the account has been disposed.
     */
    drainToEnd(options: {
        signedPsbt: string;
    }): Promise<string>;
    /**
     * Lists the bitcoin operations begun and not ended (`sendBtcBegin`, `createUtxosBegin`, `drainToBegin`, or a psbt
     * of `signTransaction` not sent yet), whose inputs stay reserved, as rgb-lib's `listPendingVanillaTxs` does.
     *
     * @returns {Promise<Array<{ txid: string, type: string }>>} The operations' transaction ids and types.
     * @throws {DisposalError} If the account has been disposed.
     */
    listPendingVanillaTxs(): Promise<Array<{
        txid: string;
        type: string;
    }>>;
    /**
     * Aborts a bitcoin operation begun and not ended, as rgb-lib's `abortPendingVanillaTx` does: the wallet forgets it
     * and releases the inputs it reserved. Take `txid` from the psbt the begin returned, with `getPsbtTxid`.
     *
     * It does not invalidate a signed psbt, which anyone who has it can still broadcast. Abort only when the psbt was
     * never signed, or every signed copy is gone. Do not abort after an end with an unclear result (an error with
     * `endAttempted`): the transaction may be on the network. Call the end again with the same signed psbt, or check
     * the transaction's status.
     *
     * @param {string} txid - The operation's transaction id.
     * @returns {Promise<void>}
     * @throws {Error} With `code` `CannotAbortPendingVanillaTx` if no such operation is pending: unknown, ended or
     *   already aborted.
     * @throws {DisposalError} If the account has been disposed.
     */
    abortPendingVanillaTx(txid: string): Promise<void>;
    /**
     * Imports an asset's contract (e.g. one exported with `exportContract`), so the wallet knows the asset before
     * receiving it.
     *
     * @param {{ contractPath: string, mediaFilePaths?: string[] }} options - The contract file's path and the paths of
     *   its media files.
     * @returns {Promise<void>}
     */
    importContract(options: {
        contractPath: string;
        mediaFilePaths?: string[];
    }): Promise<void>;
    /**
     * Exports an asset's contract to a directory.
     *
     * @param {{ assetId: string, destinationDir: string }} options - The asset's id and the directory.
     * @returns {Promise<string>} The exported contract file's path.
     */
    exportContract(options: {
        assetId: string;
        destinationDir: string;
    }): Promise<string>;
    /**
     * Returns the mints that the transfer received for a recipient id pays.
     *
     * @param {string} recipientId - The recipient id of a `receiveAsset` invoice.
     * @returns {Promise<Object[]>} rgb-lib's received mints (empty if the transfer pays none).
     */
    getReceivedMint(recipientId: string): Promise<any[]>;
}
export type IWalletAccount = import("@tetherto/wdk-wallet").IWalletAccount;
export type KeyPair = import("@tetherto/wdk-wallet").KeyPair;
export type TransactionResult = import("@tetherto/wdk-wallet").TransactionResult;
export type TransferResult = import("@tetherto/wdk-wallet").TransferResult;
export type RgbTransaction = import("./wallet-account-read-only-rgb.js").RgbTransaction;
export type TransferOptions = import("./wallet-account-read-only-rgb.js").TransferOptions;
export type RgbReadOptions = import("./wallet-account-read-only-rgb.js").RgbReadOptions;
export type RgbWalletConfig = import("./wallet-account-read-only-rgb.js").RgbWalletConfig;
/**
 * The account's key pair, with the wallet's public identity. Encoded back to strings (base58 for the xpubs, hex for
 * the fingerprint), the three identity fields are the `keys` a {@link WalletAccountReadOnlyRgb} opens with, so a
 * watch-only account can be opened without the seed.
 */
export type RgbKeyPair = {
    /**
     * - The public key at `m/86'/coin'/0'/0/0`.
     */
    publicKey: Uint8Array;
    /**
     * - The private key at `m/86'/coin'/0'/0/0` (null once the account is disposed).
     */
    privateKey: Uint8Array | null;
    /**
     * - The BIP-86 account xpub of the vanilla (BTC) keychain (the bytes of its
     * base58 string: `base58.encode(accountXpubVanilla)` gives the xpub back).
     */
    accountXpubVanilla: Uint8Array;
    /**
     * - The BIP-86 account xpub of the colored (RGB) keychain (the bytes of its
     * base58 string).
     */
    accountXpubColored: Uint8Array;
    /**
     * - The master key fingerprint (4 bytes; its hex is the `masterFingerprint` key).
     */
    masterFingerprint: Uint8Array;
};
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
export type RgbOperationResult = {
    /**
     * - The transaction's id.
     */
    txid: string;
    /**
     * - The index rgb-lib gives the transfer batch.
     */
    batchTransferIdx: number;
    /**
     * - The entropy of the operation's merkle tree.
     */
    entropy: bigint;
};
export type SignPsbtOptions = {
    /**
     * - The only output that may
     * pay outside the wallet (at most one): its address and amount (in satoshis). An empty array allows none.
     */
    approvedOutputs?: Array<{
        address: string;
        amount: number | bigint | string;
    }>;
    /**
     * - The maximum fee (in satoshis).
     */
    maxFee?: number | bigint | string;
};
export type PsbtPlan = {
    /**
     * - The operation checked.
     */
    kind: "btc-send" | "btc-drain" | "rgb-output" | "rgb-send" | "rgb-burn";
    /**
     * - The hash of the psbt checked (hex).
     */
    psbtSha256: string;
    /**
     * - The transaction's id (it doesn't change when the psbt is signed).
     */
    txid: string;
    /**
     * - The fee (in satoshis).
     */
    feeSats: string;
    /**
     * - The virtual size once signed (in vbytes).
     */
    vsize: number;
    /**
     * - The inputs.
     */
    inputs: ReadonlyArray<{
        outpoint: string;
        amountSats: string;
        role: "vanilla" | "colored";
    }>;
    /**
     * -
     * The outputs: paying outside the wallet (`approved`), the RGB commitment, or the wallet's own.
     */
    outputs: ReadonlyArray<{
        index: number;
        scriptHex: string;
        amountSats: string;
        role: "approved" | "rgb-commitment" | "vanilla" | "colored";
    }>;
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
