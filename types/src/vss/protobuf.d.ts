/** @param {{ storeId: string, key: string }} request */
export function encodeGetObjectRequest(request: {
    storeId: string;
    key: string;
}): Uint8Array<ArrayBuffer>;
/** @param {{ storeId: string, globalVersion?: number, transactionItems: KeyValue[], deleteItems: KeyValue[] }} request */
export function encodePutObjectRequest(request: {
    storeId: string;
    globalVersion?: number;
    transactionItems: KeyValue[];
    deleteItems: KeyValue[];
}): Uint8Array<ArrayBuffer>;
/** @param {{ storeId: string, keyPrefix: string, pageSize?: number, pageToken?: string }} request */
export function encodeListKeyVersionsRequest(request: {
    storeId: string;
    keyPrefix: string;
    pageSize?: number;
    pageToken?: string;
}): Uint8Array<ArrayBuffer>;
/** @returns {{ value?: KeyValue }} */
export function decodeGetObjectResponse(bytes: any): {
    value?: KeyValue;
};
/** @returns {{ keyVersions: KeyValue[], nextPageToken?: string }} */
export function decodeListKeyVersionsResponse(bytes: any): {
    keyVersions: KeyValue[];
    nextPageToken?: string;
};
/** `PutObjectResponse` is empty; this only checks that the body is valid. */
export function decodePutObjectResponse(bytes: any): void;
/** @returns {{ errorCode: number, message: string }} */
export function decodeErrorResponse(bytes: any): {
    errorCode: number;
    message: string;
};
/**
 * @typedef {Object} KeyValue
 * @property {string} key - The key.
 * @property {number} version - The expected current version on writes; the stored version on reads.
 * @property {Uint8Array} value - The value.
 */
/** vss-server `ErrorCode`. */
export const VssErrorCode: Readonly<{
    Unknown: 0;
    Conflict: 1;
    InvalidRequest: 2;
    InternalServer: 3;
    NoSuchKey: 4;
    Auth: 5;
}>;
export class ProtobufError extends Error {
    constructor(message: any);
}
export type KeyValue = {
    /**
     * - The key.
     */
    key: string;
    /**
     * - The expected current version on writes; the stored version on reads.
     */
    version: number;
    /**
     * - The value.
     */
    value: Uint8Array;
};
