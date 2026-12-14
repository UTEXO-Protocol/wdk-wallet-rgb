// Copyright 2024 RGB OS Ltd.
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

import fs from 'fs'
import path from 'path'

import WalletManager, { AssertionError, DisposalError, UnsupportedOperationError, ValueError } from '@tetherto/wdk-wallet'

import rgblib from '@utexo/rgb-lib-bare'
// eslint-disable-next-line camelcase
import { sodium_memzero } from 'sodium-universal'

import WalletAccountRgb from './wallet-account-rgb.js'
import { bitcoinNetworkOf, normalizeNetwork } from './rgb-wallet.js'
import { deriveOnchainSigner } from './signer.js'
import {
  deriveVssSecrets,
  forgetVssState,
  isBackupRejection,
  restoredVssState,
  temporaryPath,
  VssError,
  vssClientOf,
  vssSettings,
  writeVssState
} from './vss/index.js'

/** @typedef {import('@tetherto/wdk-wallet').FeeRates} FeeRates */

/** @typedef {import('./wallet-account-read-only-rgb.js').RgbWalletConfig} RgbWalletConfig */

/**
 * @typedef {Object} RgbRestoreOptions
 * @property {string} backupFilePath - The path of the encrypted backup file.
 * @property {string} password - The backup's password.
 */

// The files rgb-lib keeps in a wallet directory that holds no wallet: its lock, and the marker of an interrupted
// restore (rgb-lib cleans that restore up on the next one).
const WALLET_LOCK_FILE = 'wallet.lock'
const WALLET_RESTORE_MARKER = 'restore.in_progress'

/**
 * Tells whether a directory holds a wallet. rgb-lib restores into a missing or empty directory, one holding only its
 * lock, or one left by an interrupted restore.
 *
 * @param {string} walletDir - The wallet directory.
 * @returns {boolean} True if the directory holds a wallet.
 */
function holdsWallet (walletDir) {
  if (!fs.existsSync(walletDir)) return false

  const entries = fs.readdirSync(walletDir)

  if (entries.includes(WALLET_RESTORE_MARKER)) return false

  return entries.some((entry) => entry !== WALLET_LOCK_FILE)
}

/**
 * Tells whether rgb-lib refused a wallet directory because another wallet manager owns it.
 *
 * @param {unknown} error - The error.
 * @returns {boolean} True for `WalletAlreadyOpen` and `WalletDirAlreadyExists`.
 */
function isOpenElsewhere (error) {
  return /\b(WalletAlreadyOpen|WalletDirAlreadyExists)\b/.test(String(error?.message ?? error))
}

/**
 * @typedef {Object} RgbVssRestoreOptions
 * @property {boolean} [overwrite] - If true, replaces a wallet the data directory already holds (default: false).
 */

export default class WalletManagerRgb extends WalletManager {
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
  constructor (seed, config = {}) {
    super(seed instanceof Uint8Array ? Uint8Array.from(seed) : seed, config)

    if (!this.seed) {
      throw new ValueError('RGB wallets require a seed phrase or a seed: signer-only managers are not supported.')
    }

    if (!config.dataDir) {
      throw new ValueError('The data directory is required: pass a persistent, app-private path for the wallet state.')
    }

    /**
     * The wallet's network.
     *
     * @private
     * @type {import('./rgb-wallet.js').RgbNetwork}
     */
    this._network = normalizeNetwork(config.network)

    /**
     * The VSS secrets of the seed; null if VSS is off.
     *
     * @private
     * @type {import('./vss/index.js').VssSecrets | null}
     */
    this._vssSecrets = vssSettings(config.vss) ? deriveVssSecrets(this.seed) : null
  }

  /**
   * Returns the wallet account. RGB wallets have a single account (index 0).
   *
   * @param {number} [index] - The index of the account to get (must be 0).
   * @returns {Promise<WalletAccountRgb>} The account.
   * @throws {ValueError} If the index is not 0.
   * @throws {DisposalError} If the wallet manager has been disposed.
   */
  async getAccount (index = 0) {
    this._guardDisposed()

    if (index !== 0) {
      throw new ValueError('RGB wallets only support the account at index 0.')
    }

    // The account is created synchronously, so concurrent calls share one account and one rgb-lib wallet.
    if (!this._accounts[0]) {
      const account = new WalletAccountRgb(this.seed, { ...this._config, network: this._network })

      this._accounts[0] = account
    }

    return this._accounts[0]
  }

  /**
   * Returns the wallet account at a specific derivation path.
   *
   * @param {string} path - The derivation path.
   * @returns {Promise<never>}
   * @throws {UnsupportedOperationError} Always — RGB wallets use fixed BIP-86 derivation paths.
   */
  async getAccountByPath (path) {
    throw new UnsupportedOperationError('getAccountByPath(path)')
  }

  /**
   * Restores the wallet's state from an encrypted backup into the data directory, then returns the wallet account.
   * The data directory must not hold a wallet yet.
   *
   * @param {RgbRestoreOptions} options - The restore's options.
   * @returns {Promise<WalletAccountRgb>} The account.
   * @throws {ValueError} If the backup file's path or the password is missing.
   * @throws {DisposalError} If the wallet manager has been disposed.
   */
  async restoreAccountFromBackup (options = {}) {
    if (!options.backupFilePath || !options.password) {
      throw new ValueError('The backup file\'s path and the password are required.')
    }

    this._guardDisposed()

    if (this._accounts[0]) {
      throw new AssertionError('The account is already open: restore the backup before calling getAccount().')
    }

    rgblib.restoreBackup(options.backupFilePath, options.password, this._config.dataDir)

    const account = await this.getAccount(0)

    // The archive's VSS state is that of the wallet it was made from: a file restore knows no server version.
    forgetVssState(account._walletDir)

    return account
  }

  /**
   * Restores the wallet's state from its VSS backup (see `WalletAccountRgb#vssBackup`) into the data directory, then
   * returns the wallet account. Call it before `getAccount()`.
   *
   * If the data directory already holds the wallet, the restore is refused unless `overwrite` is true; then the
   * wallet is replaced, and put back if the backup does not open.
   *
   * @param {RgbVssRestoreOptions} [options] - The restore's options.
   * @returns {Promise<WalletAccountRgb>} The account.
   * @throws {VssError} `VSS_DISABLED` without the `vss` option; `VSS_BACKUP_NOT_FOUND` if the server
   *   has no backup of this wallet; `INVALID_BACKUP` if it does not open with this seed; `VSS_AUTH`,
   *   `VSS_NETWORK` or `VSS_ERROR` if the download fails.
   * @throws {AssertionError} If the account is already open, or the data directory holds the wallet and `overwrite`
   *   is not true.
   * @throws {DisposalError} If the wallet manager has been disposed.
   */
  async restoreAccountFromVss (options = {}) {
    if (options === null || typeof options !== 'object') {
      throw new ValueError('The options must be an object.')
    }

    if (options.overwrite !== undefined && typeof options.overwrite !== 'boolean') {
      throw new ValueError('overwrite must be a boolean.')
    }

    this._guardDisposed()

    this._assertNoAccount()

    const { dataDir } = this._config
    const masterFingerprint = this._masterFingerprint()
    const walletDir = path.join(dataDir, masterFingerprint)
    const { client, password } = vssClientOf(vssSettings(this._config.vss), this._vssSecrets,
      { masterFingerprint, network: this._network })

    const assertReplaceable = () => {
      if (holdsWallet(walletDir) && !options.overwrite) {
        throw new AssertionError('The data directory already holds this wallet: pass { overwrite: true } to replace ' +
          'it with the backup.')
      }
    }

    assertReplaceable()

    const { archive, version } = await client.download()

    // Checked again: the download took time, and another wallet manager may have created the wallet meanwhile.
    this._guardDisposed()

    this._assertNoAccount()

    assertReplaceable()

    fs.mkdirSync(dataDir, { recursive: true })

    const file = temporaryPath(dataDir, 'vss-restore')
    let replaced = null

    try {
      fs.writeFileSync(file, archive)

      // Without overwrite nothing is moved: rgb-lib itself refuses a directory that gained a wallet since the check.
      if (options.overwrite && holdsWallet(walletDir)) {
        replaced = `${walletDir}.vss-replaced-${Date.now()}`

        this._moveClosedWallet(walletDir, replaced)
      }

      let account

      try {
        rgblib.restoreBackup(file, password, dataDir)

        // Installed with the wallet: it is the server copy at `version`.
        writeVssState(walletDir, restoredVssState(client.target, version))

        account = await this.getAccount(0)
      } catch (error) {
        this._accounts[0]?.dispose()

        delete this._accounts[0]

        if (isOpenElsewhere(error)) {
          // Another manager opened a wallet here after the move: leave it, and the replaced wallet where it is.
          replaced = null

          throw error
        }

        fs.rmSync(walletDir, { recursive: true, force: true })

        if (replaced) {
          fs.renameSync(replaced, walletDir)

          replaced = null
        }

        throw isBackupRejection(error)
          ? new VssError('INVALID_BACKUP', 'The VSS backup does not open with this wallet.', error)
          : error
      }

      if (replaced) {
        fs.rmSync(replaced, { recursive: true, force: true })
      }

      return account
    } finally {
      fs.rmSync(file, { force: true })
    }
  }

  /**
   * Returns the current fee rates, as estimated by the wallet's indexer.
   *
   * @returns {Promise<FeeRates>} The fee rates (in sat/vB).
   * @throws {DisposalError} If the wallet manager has been disposed.
   */
  async getFeeRates () {
    const account = await this.getAccount(0)

    const [normal, fast] = await Promise.all([account.getFeeRate(6), account.getFeeRate(1)])

    return { normal: BigInt(normal), fast: BigInt(fast) }
  }

  /**
   * Disposes the wallet manager and its account, erasing the seed and the private keys from the memory. The manager
   * cannot be used afterwards.
   */
  dispose () {
    if (this.disposed) return

    for (const account of Object.values(this._accounts)) {
      account.dispose()
    }

    this._accounts = Object.create(null)

    super.dispose()

    if (this._seed) {
      this._seed.fill(0)

      this._seed = undefined
    }

    if (this._vssSecrets) {
      sodium_memzero(this._vssSecrets.signingKey)

      this._vssSecrets = null
    }
  }

  /**
   * The master key fingerprint of the seed (hex): the name of the rgb-lib wallet's directory.
   *
   * @private
   */
  _masterFingerprint () {
    const signer = deriveOnchainSigner(this.seed, { network: bitcoinNetworkOf(this._network) })

    try {
      return signer.identity.masterFingerprint
    } finally {
      signer.destroy()
    }
  }

  /**
   * Moves a wallet directory away, after checking that no other wallet manager has it open: rgb-lib keeps the
   * directory locked while a wallet is open, and moving it would leave that manager writing into the moved copy.
   *
   * @private
   * @param {string} walletDir - The wallet directory.
   * @param {string} destination - Where to move it.
   * @throws {Error} rgb-lib's `WalletAlreadyOpen` if another wallet manager has the wallet open.
   */
  _moveClosedWallet (walletDir, destination) {
    let probe = null

    try {
      probe = new WalletAccountRgb(this.seed, { ...this._config, network: this._network })
    } catch (error) {
      // A wallet that does not open (damaged, or from another rgb-lib) is still replaced; an open one is not.
      if (isOpenElsewhere(error)) throw error
    }

    try {
      // Moved while the probe holds the lock, so no other manager can open it in between.
      fs.renameSync(walletDir, destination)
    } finally {
      probe?.dispose()
    }
  }

  /** @private */
  _assertNoAccount () {
    if (this._accounts[0]) {
      throw new AssertionError('The account is already open: restore the backup before calling getAccount().')
    }
  }

  /** @private */
  _guardDisposed () {
    if (this.disposed) {
      throw new DisposalError('The wallet manager has been disposed.')
    }
  }
}
