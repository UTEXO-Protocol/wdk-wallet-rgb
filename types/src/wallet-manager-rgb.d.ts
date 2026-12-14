/** @typedef {import('@tetherto/wdk-wallet').FeeRates} FeeRates */
/** @typedef {import('./wallet-account-read-only-rgb.js').RgbWalletConfig} RgbWalletConfig */
/**
 * @typedef {Object} RgbRestoreOptions
 * @property {string} backupFilePath - The path of the encrypted backup file.
 * @property {string} password - The backup's password.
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
import WalletManager from '@tetherto/wdk-wallet';
import WalletAccountRgb from './wallet-account-rgb.js';
