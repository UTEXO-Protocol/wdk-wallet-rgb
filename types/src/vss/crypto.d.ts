export function toHex(bytes: any): string;
export function fromHex(hex: any, length: any): Uint8Array<ArrayBuffer>;
/** Random bytes from libsodium. */
export function randomBytes(length: any): Uint8Array<any>;
/**
 * New metadata with a random salt and nonce, for one backup.
 *
 * @param {(length: number) => Uint8Array} [random] - The source of random bytes.
 * @returns {{ salt: string, nonce: string, version: number }} The hex salt and nonce, and the format version.
 */
export function newEncryptionMetadata(random?: (length: number) => Uint8Array): {
    salt: string;
    nonce: string;
    version: number;
};
export function encryptData(data: any, signingKey: any, metadata: any): Uint8Array<any>;
export function decryptData(encrypted: any, signingKey: any, metadata: any): Uint8Array<ArrayBuffer>;
export const VSS_BACKUP_VERSION: 1;
export const BACKUP_SALT_LENGTH: 32;
export const BACKUP_NONCE_LENGTH: 19;
export class VssDecryptionError extends Error {
    constructor(message: any);
}
