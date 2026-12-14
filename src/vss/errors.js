// Copyright 2026 UTEXO
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
'use strict'

import { WdkError } from '@tetherto/wdk-wallet'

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
  constructor (code, message, cause) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'VssError'
    /** @type {VssErrorCode} */
    this.code = code
  }
}
