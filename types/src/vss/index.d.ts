/**
 * The VSS backup configuration.
 *
 * @typedef {Object} RgbVssConfig
 * @property {string} url - The VSS server's url (`http://` or `https://`), e.g. `https://vss.example.com/vss`.
 * @property {string} [storeId] - The store id (default: `wallet_<masterFingerprint>_<network>_taproot_wdk`).
 * @property {string} [signingKey] - The signing key, 64 hex characters (default: derived from the seed phrase).
 * @property {import('./client.js').VssTransport} [transport] - Sends the requests (default: `fetch`).
 */
/**
 * @typedef {Object} VssSecrets
 * @property {Uint8Array} signingKey - The 32-byte signing key.
 * @property {string} password - The password of rgb-lib's backup archive.
 */
/**
 * Checks the `vss` option of the wallet configuration.
 *
 * @param {RgbVssConfig | null | undefined} vss - The option.
 * @returns {Readonly<RgbVssConfig> | null} The configuration, or null when VSS is off.
 * @throws {ValueError} If the option is not valid.
 */
export function vssSettings(vss: RgbVssConfig | null | undefined): Readonly<RgbVssConfig> | null;
/**
 * Derives the VSS secrets of a seed phrase.
 *
 * @param {string} phrase - The BIP-39 seed phrase.
 * @returns {VssSecrets} The secrets.
 */
export function deriveVssSecrets(phrase: string): VssSecrets;
/** The default store id of a wallet. The React Native SDK uses the same with `_rn`, the web SDK `wallet_<fp>`. */
export function vssStoreId(masterFingerprint: any, network: any): string;
/**
 * Returns the client of a wallet's backup, and the archive password.
 *
 * @param {Readonly<RgbVssConfig> | null} settings - The VSS configuration.
 * @param {VssSecrets | null} secrets - The secrets of the seed phrase.
 * @param {{ masterFingerprint: string, network: string }} wallet - The wallet.
 * @returns {{ client: VssBackupClient, password: string }} The client and the password.
 * @throws {VssError} With code `VSS_DISABLED` if VSS is not configured or the wallet was opened without a seed phrase.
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
/** Removes the VSS state of a wallet directory: the wallet then knows no server version. */
export function forgetVssState(walletDir: any): void;
/** A path for a temporary file in a directory. */
export function temporaryPath(dir: any, name: any): string;
/** True if an rgb-lib error says that a backup archive does not open (wrong password, damaged, other wallet). */
export function isBackupRejection(error: any): boolean;
export { VssError } from "./errors.js";
/** The file of the VSS state, in the wallet directory. */
export const VSS_STATE_FILE: "wdk-vss-state.json";
/**
 * The VSS backup configuration.
 */
export type RgbVssConfig = {
    /**
     * - The VSS server's url (`http://` or `https://`), e.g. `https://vss.example.com/vss`.
     */
    url: string;
    /**
     * - The store id (default: `wallet_<masterFingerprint>_<network>_taproot_wdk`).
     */
    storeId?: string;
    /**
     * - The signing key, 64 hex characters (default: derived from the seed phrase).
     */
    signingKey?: string;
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
