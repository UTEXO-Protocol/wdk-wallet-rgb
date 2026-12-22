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

import rgblib from '#rgb-lib'
// eslint-disable-next-line camelcase
import { sodium_memzero } from 'sodium-universal'

import WalletAccountRgb from './wallet-account-rgb.js'
import { bitcoinNetworkOf, hasRgbLibCode, normalizeNetwork } from './rgb-wallet.js'
import { deriveOnchainSigner } from './signer.js'
import {
  deriveVssSecrets,
  forgetVssState,
  RESTORING_SUFFIX,
  holdsWallet,
  isBackupRejection,
  removeStaleTemporaryFiles,
  restoredVssState,
  syncDirectory,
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

/**
 * Tells whether rgb-lib refused a wallet directory because another wallet manager owns it.
 *
 * @param {unknown} error - The error.
 * @returns {boolean} True for `WalletAlreadyOpen` and `WalletDirAlreadyExists`.
 */
/**
 * Disposes an account and waits until its rgb-lib wallet is closed, and its data directory released.
 *
 * @param {WalletAccountRgb | null | undefined} account - The account.
 * @returns {Promise<void>}
 */
async function closeAccount (account) {
  if (!account) return

  await account.dispose()
}

function isOpenElsewhere (error) {
  return hasRgbLibCode(error, 'WalletAlreadyOpen', 'WalletDirAlreadyExists')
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
    this._vssSecrets = vssSettings(config.vss, this._network) ? deriveVssSecrets(this.seed) : null

    /**
     * The account's opening, shared by concurrent `getAccount()` calls.
     *
     * @private
     * @type {Promise<WalletAccountRgb> | null}
     */
    this._accountOpening = null

    /**
     * The closing of the account's rgb-lib wallet, set by `dispose()`.
     *
     * @private
     * @type {Promise<void> | null}
     */
    this._closed = null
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

    if (!this._accountOpening) {
      // One opening at a time, so concurrent calls share one account and one rgb-lib wallet.
      const opening = (async () => {
        if (!this._accounts[0]) {
          await this._recoverVssRestore()
        }

        return this._openAccount()
      })()

      this._accountOpening = opening

      opening.catch(() => {
        if (this._accountOpening === opening) this._accountOpening = null
      })
    }

    return this._accountOpening
  }

  /**
   * Opens the account and its rgb-lib wallet, or returns the open one. If the wallet does not open, the account is
   * disposed.
   *
   * @private
   * @returns {Promise<WalletAccountRgb>} The account.
   */
  async _openAccount () {
    if (!this._accounts[0]) {
      this._accounts[0] = new WalletAccountRgb(this.seed, { ...this._config, network: this._network })
    }

    const account = this._accounts[0]

    try {
      await account._wallet()
    } catch (error) {
      if (this._accounts[0] === account) {
        delete this._accounts[0]
      }

      await closeAccount(account)

      throw error
    }

    return account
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
   * Call it before `getAccount()`. The data directory must not hold the wallet yet: rgb-lib refuses to restore over it
   * (`WalletDirAlreadyExists`). To restore where a manager has the wallet open, see `dispose()`. A `getAccount()` made
   * while it runs waits for it and returns the restored account, or fails with its error.
   *
   * @param {RgbRestoreOptions} options - The restore's options.
   * @returns {Promise<WalletAccountRgb>} The account.
   * @throws {ValueError} If the backup file's path or the password is missing.
   * @throws {AssertionError} If the account is already open.
   * @throws {DisposalError} If the wallet manager has been disposed.
   */
  async restoreAccountFromBackup (options = {}) {
    if (!options.backupFilePath || !options.password) {
      throw new ValueError('The backup file\'s path and the password are required.')
    }

    this._guardDisposed()

    this._assertNoAccount()

    return this._openingWith(async () => {
      await this._recoverVssRestore()

      await rgblib.restoreBackup(options.backupFilePath, options.password, this._config.dataDir)

      const account = await this._openAccount()

      // The archive's VSS state is that of the wallet it was made from: a file restore knows no server version.
      forgetVssState(account._walletDir)

      return account
    })
  }

  /**
   * Runs a restore as the account's opening: until it ends, `getAccount()` waits for it and returns its account (or
   * its error), and another restore is refused, so nothing opens the wallet while it is being restored.
   *
   * @private
   * @param {() => Promise<WalletAccountRgb>} restore - The restore.
   * @returns {Promise<WalletAccountRgb>} The account.
   */
  _openingWith (restore) {
    const opening = restore()

    this._accountOpening = opening

    opening.catch(() => {
      if (this._accountOpening === opening) this._accountOpening = null
    })

    return opening
  }

  /**
   * Restores the wallet's state from its VSS backup (see `WalletAccountRgb#vssBackup`) into the data directory, then
   * returns the wallet account. Call it before `getAccount()`. A `getAccount()` made while it runs waits for it and
   * returns the restored account, or fails with its error.
   *
   * If the data directory already holds the wallet, the restore is refused unless `overwrite` is true; then the
   * wallet is replaced, and put back if the backup does not open. The replaced wallet is kept, as
   * `<dataDir>/<masterFingerprint>.vss-replaced-<time>`: delete it once the restored wallet is checked. If the process
   * stops during the replacement, the next `getAccount()` or restore puts the wallet back.
   *
   * @param {RgbVssRestoreOptions} [options] - The restore's options.
   * @returns {Promise<WalletAccountRgb>} The account.
   * @throws {VssError} `VSS_DISABLED` if VSS is off (`vss: null`, or regtest and signet_custom without `vss.url`); `VSS_BACKUP_NOT_FOUND` if the server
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

    return this._openingWith(() => this._restoreFromVss(options))
  }

  /**
   * The body of `restoreAccountFromVss`, run as the account's opening.
   *
   * @private
   * @param {RgbVssRestoreOptions} options - The restore's options.
   * @returns {Promise<WalletAccountRgb>} The account.
   */
  async _restoreFromVss (options) {
    const { dataDir } = this._config
    const masterFingerprint = this._masterFingerprint()
    const walletDir = path.join(dataDir, masterFingerprint)
    const { client, password } = vssClientOf(vssSettings(this._config.vss, this._network), this._vssSecrets,
      { masterFingerprint, network: this._network })

    await this._recoverVssRestore()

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

    assertReplaceable()

    fs.mkdirSync(dataDir, { recursive: true })

    removeStaleTemporaryFiles(dataDir)

    const file = temporaryPath(dataDir, 'vss-restore')
    // The wallet being replaced, under a fixed name while the restore runs, so a later start finds it.
    const restoring = `${walletDir}${RESTORING_SUFFIX}`
    let replaced = null

    try {
      fs.writeFileSync(file, archive)

      // Without overwrite nothing is moved: rgb-lib itself refuses a directory that gained a wallet since the check.
      if (options.overwrite && holdsWallet(walletDir)) {
        replaced = restoring

        await this._moveClosedWallet(walletDir, replaced)

        syncDirectory(dataDir)
      }

      let account

      try {
        await rgblib.restoreBackup(file, password, dataDir)

        // Installed with the wallet: it is the server copy at `version`.
        writeVssState(walletDir, restoredVssState(client.target, version))

        account = await this._openAccount()
      } catch (error) {
        const opened = this._accounts[0]

        delete this._accounts[0]

        // Closed before its directory is removed: rgb-lib holds the directory until then.
        await closeAccount(opened)

        if (isOpenElsewhere(error)) {
          // Another manager opened a wallet here after the move: leave it, and keep the replaced wallet aside.
          if (replaced) fs.renameSync(replaced, `${walletDir}.vss-replaced-${Date.now()}`)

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
        // Kept, not deleted: the replaced wallet may hold state the backup does not (newer transfers).
        fs.renameSync(replaced, `${walletDir}.vss-replaced-${Date.now()}`)

        syncDirectory(dataDir)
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
   *
   * Wait for the account's running operations (sends, transfers, a `*Begin` and its `*End`, `refresh`, `sync`) to
   * finish before disposing: `dispose()` waits only for the rgb-lib calls already made, not for the steps an
   * operation has still to make (signing, the end). An operation cut off this way fails and may leave its inputs
   * reserved: after opening the wallet again, check `listPendingVanillaTxs()` and release a PSBT that was never signed
   * with `abortPendingVanillaTx(txid)`, by the rule documented there.
   *
   * To restore a backup file into a data directory where this manager has the wallet open, await `dispose()` first,
   * so rgb-lib closes the wallet's database and releases the directory (before that, opening it gives
   * `WalletAlreadyOpen`). Then move the wallet's folder (`<dataDir>/<masterFingerprint>`) aside, or use another data
   * directory, and restore it with a new `WalletManagerRgb`: rgb-lib refuses to restore over a wallet
   * (`WalletDirAlreadyExists`).
   *
   * @returns {Promise<void>} Resolves once the account's rgb-lib wallet is closed and its data directory released; it
   *   never rejects. The seed and the keys are erased before it returns.
   */
  dispose () {
    if (this.disposed) return this._closed ?? Promise.resolve()

    const closing = Object.values(this._accounts).map(account => account.dispose())

    this._accounts = Object.create(null)

    this._accountOpening = null

    super.dispose()

    if (this._seed) {
      this._seed.fill(0)

      this._seed = undefined
    }

    if (this._vssSecrets) {
      sodium_memzero(this._vssSecrets.signingKey)

      this._vssSecrets = null
    }

    this._closed = Promise.all(closing).then(() => undefined)

    return this._closed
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
  async _moveClosedWallet (walletDir, destination) {
    let probe = null

    try {
      probe = await this._probe()
    } catch (error) {
      // A wallet that does not open (damaged, or from another rgb-lib) is still replaced; an open one is not.
      if (isOpenElsewhere(error)) throw error
    }

    try {
      // Moved while the probe holds the lock, so no other manager can open it in between.
      fs.renameSync(walletDir, destination)
    } finally {
      await closeAccount(probe)
    }
  }

  /**
   * Opens the wallet in the data directory with an account of its own, to hold rgb-lib's lock on it.
   *
   * @private
   * @returns {Promise<WalletAccountRgb>} The account; close it with `closeAccount`.
   */
  async _probe () {
    return WalletAccountRgb._opened(new WalletAccountRgb(this.seed, { ...this._config, network: this._network }))
  }

  /**
   * Finishes a VSS restore that a stopped process left halfway: the replaced wallet is put back if the restore did
   * not complete, and kept aside as `.vss-replaced-<time>` if it did.
   *
   * @private
   */
  async _recoverVssRestore () {
    const walletDir = path.join(this._config.dataDir, this._masterFingerprint())
    const restoring = `${walletDir}${RESTORING_SUFFIX}`

    if (!fs.existsSync(restoring)) return

    if (holdsWallet(walletDir)) {
      fs.renameSync(restoring, `${walletDir}.vss-replaced-${Date.now()}`)
    } else {
      let probe = null

      try {
        probe = await this._probe()
      } catch (error) {
        // Another process holds the directory (a restore of its own, say): recover once it is done.
        if (isOpenElsewhere(error)) return
      }

      try {
        // Removed while the probe holds rgb-lib's lock, so no other process is restoring into it meanwhile.
        fs.rmSync(walletDir, { recursive: true, force: true })
        fs.renameSync(restoring, walletDir)
      } finally {
        await closeAccount(probe)
      }
    }

    syncDirectory(this._config.dataDir)
  }

  /** @private */
  _assertNoAccount () {
    if (this._accounts[0] || this._accountOpening) {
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
