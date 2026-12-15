/**
 * @typedef {'VSS_DISABLED' | 'VSS_BACKUP_NOT_FOUND' | 'VSS_VERSION_CONFLICT' | 'VSS_AUTH' | 'VSS_NETWORK' |
 *   'VSS_ERROR' | 'INVALID_BACKUP'} VssErrorCode
 */
/** A failure of a VSS backup or restore. `code` says which. */
export class VssError extends WdkError {
    /**
     * @param {VssErrorCode} code - The error code.
     * @param {string} message - The message.
     * @param {unknown} [cause] - The underlying error.
     */
    constructor(code: VssErrorCode, message: string, cause?: unknown);
    /** @type {VssErrorCode} */
    code: VssErrorCode;
}
export type VssErrorCode = "VSS_DISABLED" | "VSS_BACKUP_NOT_FOUND" | "VSS_VERSION_CONFLICT" | "VSS_AUTH" | "VSS_NETWORK" | "VSS_ERROR" | "INVALID_BACKUP";
import { WdkError } from '@tetherto/wdk-wallet';
