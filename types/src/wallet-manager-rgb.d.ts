/**
 * @typedef {Object} RgbVssRestoreOptions
 * @property {boolean} [overwrite] - If true, replaces a wallet the data directory already holds (default: false).
 */
export default class WalletManagerRgb extends WalletManager<import("@tetherto/wdk-wallet").ISigner> {
    /**
     * Creates a new wallet manager for RGB from a BIP-39 seed.
     *
     * The manager keeps its own copy of the seed and erases it on {@link dispose}; a seed buffer passed by the caller is
     * left intact.
     *
     * @param {string | Uint8Array} seed - A [BIP-39](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki) mnemonic seed phrase, or a 64-byte BIP-39 seed.
     * @param {RgbWalletConfig} config - The configuration object.
     * @throws {ValueError} If the seed phrase is invalid, the network is not supported, or the data directory is missing.
     */
    constructor(seed: string | Uint8Array, config?: RgbWalletConfig);
    /**
     * The wallet's network.
     *
     * @private
     * @type {import('./rgb-wallet.js').RgbNetwork}
     */
    private _network;
    /**
     * The VSS secrets of the seed; null if VSS is off.
     *
     * @private
     * @type {import('./vss/index.js').VssSecrets | null}
     */
    private _vssSecrets;
    /**
     * The account's opening, shared by concurrent `getAccount()` calls.
     *
     * @private
     * @type {Promise<WalletAccountRgb> | null}
     */
    private _accountOpening;
    /**
     * The closing of the account's rgb-lib wallet, set by `dispose()`.
     *
     * @private
     * @type {Promise<void> | null}
     */
    private _closed;
    /**
     * Returns the wallet account. RGB wallets have a single account (index 0).
     *
     * @param {number} [index] - The index of the account to get (must be 0).
     * @returns {Promise<WalletAccountRgb>} The account.
     * @throws {ValueError} If the index is not 0.
     * @throws {DisposalError} If the wallet manager has been disposed.
     */
    getAccount(index?: number): Promise<WalletAccountRgb>;
    /**
     * Opens the account and its rgb-lib wallet, or returns the open one. If the wallet does not open, the account is
     * disposed.
     *
     * @private
     * @returns {Promise<WalletAccountRgb>} The account.
     */
    private _openAccount;
    /**
     * Returns the wallet account at a specific derivation path.
     *
     * @param {string} path - The derivation path.
     * @returns {Promise<never>}
     * @throws {UnsupportedOperationError} Always — RGB wallets use fixed BIP-86 derivation paths.
     */
    getAccountByPath(path: string): Promise<never>;
    /**
     * Restores the wallet's state from an encrypted backup into the data directory, then returns the wallet account.
     * Call it before `getAccount()`. The data directory must not hold the wallet yet: rgb-lib refuses to restore over it
     * (`WalletDirAlreadyExists`). To restore where a manager has the wallet open, see `dispose()`. A `getAccount()` made
     * while it runs waits for it and returns the restored account, or fails with its error.
     *
     * @param {RgbRestoreOptions} options - The restore's options.
     * @returns {Promise<WalletAccountRgb>} The account.
     * @throws {ValueError} If the backup file's path or the password is missing.
     * @throws {AssertionError} If the account is already open.
     * @throws {DisposalError} If the wallet manager has been disposed.
     */
    restoreAccountFromBackup(options?: RgbRestoreOptions): Promise<WalletAccountRgb>;
    /**
     * Runs a restore as the account's opening: until it ends, `getAccount()` waits for it and returns its account (or
     * its error), and another restore is refused, so nothing opens the wallet while it is being restored.
     *
     * @private
     * @param {() => Promise<WalletAccountRgb>} restore - The restore.
     * @returns {Promise<WalletAccountRgb>} The account.
     */
    private _openingWith;
    /**
     * Restores the wallet's state from its VSS backup (see `WalletAccountRgb#vssBackup`) into the data directory, then
     * returns the wallet account. Call it before `getAccount()`. A `getAccount()` made while it runs waits for it and
     * returns the restored account, or fails with its error.
     *
     * If the data directory already holds the wallet, the restore is refused unless `overwrite` is true; then the
     * wallet is replaced, and put back if the backup does not open. The replaced wallet is kept, as
     * `<dataDir>/<masterFingerprint>.vss-replaced-<time>`: delete it once the restored wallet is checked. If the process
     * stops during the replacement, the next `getAccount()` or restore puts the wallet back.
     *
     * @param {RgbVssRestoreOptions} [options] - The restore's options.
     * @returns {Promise<WalletAccountRgb>} The account.
     * @throws {VssError} `VSS_DISABLED` if VSS is off (`vss: null`, or regtest and signet_custom without `vss.url`); `VSS_BACKUP_NOT_FOUND` if the server
     *   has no backup of this wallet; `INVALID_BACKUP` if it does not open with this seed; `VSS_AUTH`,
     *   `VSS_NETWORK` or `VSS_ERROR` if the download fails.
     * @throws {AssertionError} If the account is already open, or the data directory holds the wallet and `overwrite`
     *   is not true.
     * @throws {DisposalError} If the wallet manager has been disposed.
     */
    restoreAccountFromVss(options?: RgbVssRestoreOptions): Promise<WalletAccountRgb>;
    /**
     * The body of `restoreAccountFromVss`, run as the account's opening.
     *
     * @private
     * @param {RgbVssRestoreOptions} options - The restore's options.
     * @returns {Promise<WalletAccountRgb>} The account.
     */
    private _restoreFromVss;
    /**
     * Disposes the wallet manager and its account, erasing the seed and the private keys from the memory. The manager
     * cannot be used afterwards.
     *
     * Wait for the account's running operations (sends, transfers, a `*Begin` and its `*End`, `refresh`, `sync`) to
     * finish before disposing: `dispose()` waits only for the rgb-lib calls already made, not for the steps an
     * operation has still to make (signing, the end). An operation cut off this way fails and may leave its inputs
     * reserved: after opening the wallet again, check `listPendingVanillaTxs()` and release a PSBT that was never signed
     * with `abortPendingVanillaTx(txid)`, by the rule documented there.
     *
     * To restore a backup file into a data directory where this manager has the wallet open, await `dispose()` first,
     * so rgb-lib closes the wallet's database and releases the directory (before that, opening it gives
     * `WalletAlreadyOpen`). Then move the wallet's folder (`<dataDir>/<masterFingerprint>`) aside, or use another data
     * directory, and restore it with a new `WalletManagerRgb`: rgb-lib refuses to restore over a wallet
     * (`WalletDirAlreadyExists`).
     *
     * @returns {Promise<void>} Resolves once the account's rgb-lib wallet is closed and its data directory released; it
     *   never rejects. The seed and the keys are erased before it returns.
     */
    dispose(): Promise<void>;
    /**
     * The master key fingerprint of the seed (hex): the name of the rgb-lib wallet's directory.
     *
     * @private
     */
    private _masterFingerprint;
    /**
     * Moves a wallet directory away, after checking that no other wallet manager has it open: rgb-lib keeps the
     * directory locked while a wallet is open, and moving it would leave that manager writing into the moved copy.
     *
     * @private
     * @param {string} walletDir - The wallet directory.
     * @param {string} destination - Where to move it.
     * @throws {Error} rgb-lib's `WalletAlreadyOpen` if another wallet manager has the wallet open.
     */
    private _moveClosedWallet;
    /**
     * Opens the wallet in the data directory with an account of its own, to hold rgb-lib's lock on it.
     *
     * @private
     * @returns {Promise<WalletAccountRgb>} The account; close it with `closeAccount`.
     */
    private _probe;
    /**
     * Finishes a VSS restore that a stopped process left halfway: the replaced wallet is put back if the restore did
     * not complete, and kept aside as `.vss-replaced-<time>` if it did.
     *
     * @private
     */
    private _recoverVssRestore;
    /** @private */
    private _assertNoAccount;
    /** @private */
    private _guardDisposed;
}
export type FeeRates = import("@tetherto/wdk-wallet").FeeRates;
export type RgbWalletConfig = import("./wallet-account-read-only-rgb.js").RgbWalletConfig;
export type RgbRestoreOptions = {
    /**
     * - The path of the encrypted backup file.
     */
    backupFilePath: string;
    /**
     * - The backup's password.
     */
    password: string;
};
export type RgbVssRestoreOptions = {
    /**
     * - If true, replaces a wallet the data directory already holds (default: false).
     */
    overwrite?: boolean;
};
import WalletManager from '@tetherto/wdk-wallet';
import WalletAccountRgb from './wallet-account-rgb.js';
