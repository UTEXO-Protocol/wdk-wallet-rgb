/**
 * Parses a stored state. `null` is a wallet that never used VSS. A damaged state is read as one with no known version
 * and a backup due: an upload then only creates a backup, and conflicts with an existing one.
 *
 * @param {string | null} text - The stored state.
 * @returns {VssState} The state.
 */
export function parseVssState(text: string | null): VssState;
/** The state of a wallet just restored from `target` at `version`. */
export function restoredVssState(target: any, version: any): {
    pending: boolean;
    revision: number;
    lastError: any;
    targets: {
        [target]: {
            version: any;
            attempts: undefined[];
        };
    };
};
/**
 * Uploads `archive` over the version this wallet knows, never over one it only read from the server. `save` must
 * store the state durably: the upload is not sent unless it resolves. Returns the state to save afterwards; if that
 * save is lost, the next upload finds this one by its id.
 *
 * @param {import('./client.js').VssBackupClient} client - The client.
 * @param {Uint8Array} archive - rgb-lib's backup archive.
 * @param {VssState} state - The wallet's state.
 * @param {(state: VssState) => Promise<void>} save - Stores the state.
 * @returns {Promise<{ version: number, state: VssState }>} The new server version and the state to save.
 */
export function uploadBackup(client: import("./client.js").VssBackupClient, archive: Uint8Array, state: VssState, save: (state: VssState) => Promise<void>): Promise<{
    version: number;
    state: VssState;
}>;
export type VssTargetState = {
    /**
     * - The server version this wallet last uploaded or restored.
     */
    version?: number;
    /**
     * - The ids of uploads whose result is unknown, saved before each is sent. A stored
     * backup with one of them is our own, so a lost response does not turn into a conflict with ourselves.
     */
    attempts: string[];
};
export type VssState = {
    /**
     * - An upload was started and has not completed, or the wallet changed since its last one.
     */
    pending: boolean;
    /**
     * - Counts the marks of a due upload: an upload clears `pending` only if none came after
     * its archive was made.
     */
    revision: number;
    /**
     * - The error of the last failed upload; null after one that succeeded.
     */
    lastError: string | null;
    /**
     * - By `VssBackupClient.target`: server, store, key owner and key.
     */
    targets: Record<string, VssTargetState>;
};
