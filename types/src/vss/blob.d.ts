/**
 * Encrypts a backup archive into a stored blob.
 *
 * @returns {{ id: string, bytes: Uint8Array }} The blob; `id` (its random salt) tells our own upload from any other.
 */
export function encodeBackupBlob(payload: any, fingerprint: any, signingKey: any, random?: typeof randomBytes): {
    id: string;
    bytes: Uint8Array;
};
/** The `id` of a stored blob; `undefined` when it is not in this format. */
export function backupBlobId(blob: any): string;
/** Decrypts a blob and checks that it belongs to the wallet `fingerprint`; returns the archive. */
export function decodeBackupBlob(blob: any, fingerprint: any, signingKey: any): Uint8Array<ArrayBuffer>;
/** The largest stored backup. It is held in memory, more than once. */
export const MAX_BACKUP_SIZE: number;
import { randomBytes } from './crypto.js';
