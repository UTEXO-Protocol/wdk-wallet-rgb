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
     * The VSS secrets of the seed phrase; null if the manager was created with a seed or VSS is off.
     *
     * @private
     * @type {import('./vss/index.js').VssSecrets | null}
     */
    private _vssSecrets;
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
     * Returns the wallet account at a specific derivation path.
     *
     * @param {string} path - The derivation path.
     * @returns {Promise<never>}
     * @throws {UnsupportedOperationError} Always — RGB wallets use fixed BIP-86 derivation paths.
     */
    getAccountByPath(path: string): Promise<never>;
    /**
     * Restores the wallet's state from an encrypted backup into the data directory, then returns the wallet account.
     * The data directory must not hold a wallet yet.
     *
     * @param {RgbRestoreOptions} options - The restore's options.
     * @returns {Promise<WalletAccountRgb>} The account.
     * @throws {ValueError} If the backup file's path or the password is missing.
     * @throws {DisposalError} If the wallet manager has been disposed.
     */
    restoreAccountFromBackup(options?: RgbRestoreOptions): Promise<WalletAccountRgb>;
    /**
     * Restores the wallet's state from its VSS backup (see `WalletAccountRgb#vssBackup`) into the data directory, then
     * returns the wallet account. Call it before `getAccount()`.
     *
     * If the data directory already holds the wallet, the restore is refused unless `overwrite` is true; then the
     * wallet is replaced, and put back if the backup does not open.
     *
     * @param {RgbVssRestoreOptions} [options] - The restore's options.
     * @returns {Promise<WalletAccountRgb>} The account.
     * @throws {VssError} `VSS_DISABLED` without the `vss` option or a seed phrase; `VSS_BACKUP_NOT_FOUND` if the server
     *   has no backup of this wallet; `INVALID_BACKUP` if it does not open with this seed phrase; `VSS_AUTH`,
     *   `VSS_NETWORK` or `VSS_ERROR` if the download fails.
     * @throws {AssertionError} If the account is already open, or the data directory holds the wallet and `overwrite`
     *   is not true.
     * @throws {DisposalError} If the wallet manager has been disposed.
     */
    restoreAccountFromVss(options?: RgbVssRestoreOptions): Promise<WalletAccountRgb>;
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
