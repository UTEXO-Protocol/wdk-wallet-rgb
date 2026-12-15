/**
 * One POST with a binary body.
 *
 * @typedef {(request: { url: string, body: Uint8Array, headers: Record<string, string>, timeoutMs: number,
 *   maxResponseBytes: number }) => Promise<{ status: number, body: Uint8Array }>} VssTransport
 */
/**
 * `fetch`: global in Node.js, and in Bare through bare-wdk-runtime.
 *
 * @type {VssTransport}
 */
export const fetchTransport: VssTransport;
/**
 * @typedef {Object} VssClientConfig
 * @property {string} serverUrl - The VSS server's url.
 * @property {string} storeId - The store id.
 * @property {Uint8Array} signingKey - The 32-byte signing key.
 * @property {string} fingerprint - The wallet's master fingerprint (hex).
 * @property {string} network - The wallet's network.
 */
/**
 * @typedef {Object} StoredBackup
 * @property {number} version - The server version.
 * @property {string | undefined} id - The blob's id (see blob.js); undefined for a value in another format.
 * @property {Uint8Array} blob - The stored value.
 */
export class VssBackupClient {
    /**
     * @param {VssClientConfig} config - The configuration.
     * @param {{ transport?: VssTransport, now?: () => number, random?: (length: number) => Uint8Array }} [options] -
     *   The transport, the clock (unix seconds) and the source of random bytes.
     */
    constructor(config: VssClientConfig, options?: {
        transport?: VssTransport;
        now?: () => number;
        random?: (length: number) => Uint8Array;
    });
    fingerprint: string;
    signingKey: Uint8Array<ArrayBuffer>;
    random: typeof randomBytes;
    _storeId: string;
    _key: string;
    /**
     * Names what a known version belongs to. A hash: the state it is kept in is part of local backups, and the
     * server url may hold credentials.
     *
     * @type {string}
     */
    target: string;
    _http: VssHttpClient;
    /**
     * The stored backup, not decrypted, or undefined when there is none.
     *
     * @returns {Promise<StoredBackup | undefined>}
     */
    read(): Promise<StoredBackup | undefined>;
    /**
     * The server version of the backup, without downloading it; undefined when there is none.
     *
     * @returns {Promise<number | undefined>}
     */
    version(): Promise<number | undefined>;
    /**
     * Replaces version `expected` of the backup, or creates it when `expected` is undefined. Any other stored version
     * is a conflict. Returns the new version (the server adds one; its response does not carry it).
     *
     * @returns {Promise<number>}
     */
    write(blob: any, expected: any): Promise<number>;
    /** Erases the signing key. */
    dispose(): void;
    /**
     * Downloads, decrypts and checks this wallet's backup.
     *
     * @returns {Promise<{ archive: Uint8Array, version: number }>}
     */
    download(): Promise<{
        archive: Uint8Array;
        version: number;
    }>;
}
/**
 * One POST with a binary body.
 */
export type VssTransport = (request: {
    url: string;
    body: Uint8Array;
    headers: Record<string, string>;
    timeoutMs: number;
    maxResponseBytes: number;
}) => Promise<{
    status: number;
    body: Uint8Array;
}>;
export type VssClientConfig = {
    /**
     * - The VSS server's url.
     */
    serverUrl: string;
    /**
     * - The store id.
     */
    storeId: string;
    /**
     * - The 32-byte signing key.
     */
    signingKey: Uint8Array;
    /**
     * - The wallet's master fingerprint (hex).
     */
    fingerprint: string;
    /**
     * - The wallet's network.
     */
    network: string;
};
export type StoredBackup = {
    /**
     * - The server version.
     */
    version: number;
    /**
     * - The blob's id (see blob.js); undefined for a value in another format.
     */
    id: string | undefined;
    /**
     * - The stored value.
     */
    blob: Uint8Array;
};
import { randomBytes } from './crypto.js';
/** The low-level VSS calls: getObject, putObjects. */
declare class VssHttpClient {
    constructor(baseUrl: any, signingKey: any, transport: any, now: any);
    _baseUrl: any;
    _signingKey: any;
    _transport: any;
    _now: any;
    _post(endpoint: any, body: any, timeoutMs: any, maxValueBytes?: number): Promise<any>;
    getObject(storeId: any, key: any, maxValueBytes: any): Promise<import("./protobuf.js").KeyValue>;
    keyVersion(storeId: any, key: any): Promise<number>;
    putObject(storeId: any, item: any): Promise<void>;
}
export {};
