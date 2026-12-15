/**
 * Checks the `vss` option of the wallet configuration, and fills in the default server.
 *
 * @param {RgbVssConfig | null | undefined} vss - The option: null turns VSS off, undefined is the default server.
 * @param {string} network - The wallet's network.
 * @returns {Readonly<RgbVssConfig> | null} The configuration, or null when VSS is off.
 * @throws {ValueError} If the option is not valid.
 */
export function vssSettings(vss: RgbVssConfig | null | undefined, network: string): Readonly<RgbVssConfig> | null;
/**
 * Derives the VSS secrets of a seed.
 *
 * @param {Uint8Array} seed - The 64-byte BIP-39 seed.
 * @returns {VssSecrets} The secrets.
 */
export function deriveVssSecrets(seed: Uint8Array): VssSecrets;
/** The default store id of a wallet. The React Native SDK uses the same with `_rn`, the web SDK `wallet_<fp>`. */
export function vssStoreId(masterFingerprint: any, network: any): string;
/**
 * Returns the client of a wallet's backup, and the archive password.
 *
 * @param {Readonly<RgbVssConfig> | null} settings - The VSS configuration.
 * @param {VssSecrets | null} secrets - The secrets of the seed.
 * @param {{ masterFingerprint: string, network: string }} wallet - The wallet.
 * @returns {{ client: VssBackupClient, password: string }} The client and the password.
 * @throws {VssError} With code `VSS_DISABLED` if VSS is not configured.
 */
export function vssClientOf(settings: Readonly<RgbVssConfig> | null, secrets: VssSecrets | null, { masterFingerprint, network }: {
    masterFingerprint: string;
    network: string;
}): {
    client: VssBackupClient;
    password: string;
};
/** Reads the VSS state of a wallet directory. */
export function readVssState(walletDir: any): import("./state.js").VssState;
/** Writes the VSS state of a wallet directory, atomically. */
export function writeVssState(walletDir: any, state: any): void;
/** Syncs a directory's entries, where the platform allows it. */
export function syncDirectory(dir: any): void;
/** Removes the VSS state of a wallet directory: the wallet then knows no server version. */
export function forgetVssState(walletDir: any): void;
/** A path for a temporary file in a directory. */
export function temporaryPath(dir: any, name: any): string;
/**
 * Tells whether a directory holds a wallet. rgb-lib restores into a missing or empty directory, one holding only its
 * lock, or one left by an interrupted restore.
 *
 * @param {string} walletDir - The wallet directory.
 * @returns {boolean} True if the directory holds a wallet.
 */
export function holdsWallet(walletDir: string): boolean;
/**
 * Removes the temporary files a stopped process left in a directory: the archives of VSS backups and restores, and
 * unfinished writes of the VSS state. Recent ones are kept, as another wallet may be using them.
 *
 * @param {string} dir - The directory.
 */
export function removeStaleTemporaryFiles(dir: string): void;
/** True if an rgb-lib error says that a backup archive does not open (wrong password, damaged, other wallet). */
export function isBackupRejection(error: any): boolean;
export { VssError } from "./errors.js";
/** The file of the VSS state, in the wallet directory. */
export const VSS_STATE_FILE: "wdk-vss-state.json";
/**
 * The VSS backup configuration.
 *
 * @typedef {Object} RgbVssConfig
 * @property {string} [url] - The VSS server's url (`http://` or `https://`), e.g. `https://vss.example.com/vss`
 *   (default: `DEFAULT_VSS_SERVER_URL`; required on regtest and signet_custom).
 * @property {string} [storeId] - The store id (default: `wallet_<masterFingerprint>_<network>_taproot_wdk`).
 * @property {import('./client.js').VssTransport} [transport] - Sends the requests (default: `fetch`).
 */
/**
 * @typedef {Object} VssSecrets
 * @property {Uint8Array} signingKey - The 32-byte signing key.
 * @property {string} password - The password of rgb-lib's backup archive.
 */
/**
 * The default VSS server: UTEXO's development server, as in the RGB React Native and web SDKs, until a production
 * server exists. Used on every network but regtest and signet_custom, which have none.
 */
export const DEFAULT_VSS_SERVER_URL: "https://dev.vss-server.mint.utexo.com/vss";
/** The suffix of a wallet directory that a VSS restore is replacing. */
export const RESTORING_SUFFIX: ".vss-restoring";
/**
 * The VSS backup configuration.
 */
export type RgbVssConfig = {
    /**
     * - The VSS server's url (`http://` or `https://`), e.g. `https://vss.example.com/vss`
     * (default: `DEFAULT_VSS_SERVER_URL`; required on regtest and signet_custom).
     */
    url?: string;
    /**
     * - The store id (default: `wallet_<masterFingerprint>_<network>_taproot_wdk`).
     */
    storeId?: string;
    /**
     * - Sends the requests (default: `fetch`).
     */
    transport?: import("./client.js").VssTransport;
};
export type VssSecrets = {
    /**
     * - The 32-byte signing key.
     */
    signingKey: Uint8Array;
    /**
     * - The password of rgb-lib's backup archive.
     */
    password: string;
};
import { VssBackupClient } from './client.js';
export { restoredVssState, uploadBackup } from "./state.js";
