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

import { ValueError } from '@tetherto/wdk-wallet'

import rgblib from '@utexo/rgb-lib-bare'
import fs from 'fs'

/**
 * @typedef {'mainnet' | 'testnet' | 'testnet4' | 'signet' | 'regtest' | 'utexo'} RgbNetwork
 */

const BITCOIN_NETWORKS = Object.freeze({
  mainnet: 'Mainnet',
  testnet: 'Testnet',
  testnet4: 'Testnet4',
  signet: 'Signet',
  utexo: 'Signet',
  regtest: 'Regtest'
})

/** The RGB proxy used to exchange consignments, per network. */
export const DEFAULT_TRANSPORT_ENDPOINTS = Object.freeze({
  mainnet: 'rpcs://rgb-proxy-mainnet.utexo.com/json-rpc',
  testnet: 'rpcs://rgb-proxy-testnet3.utexo.com/json-rpc',
  testnet4: 'rpcs://proxy.iriswallet.com/0.2/json-rpc',
  signet: 'rpcs://proxy.iriswallet.com/0.2/json-rpc',
  utexo: 'rpcs://rgb-proxy-utexo.utexo.com/json-rpc',
  regtest: 'rpcs://proxy.iriswallet.com/0.2/json-rpc'
})

/** The bitcoin indexer (electrum or esplora), per network. */
export const DEFAULT_INDEXER_URLS = Object.freeze({
  mainnet: 'https://esplora-mainnet.utexo.com',
  testnet: 'https://esplora-testnet3.utexo.com',
  testnet4: 'https://esplora-testnet4.utexo.com',
  signet: 'ssl://electrum.iriswallet.com:50033',
  utexo: 'https://esplora-api.utexo.com',
  regtest: 'http://127.0.0.1:3002'
})

/** The asset schemas rgb-lib supports. */
export const ASSET_SCHEMAS = Object.freeze(['Nia', 'Cfa', 'Uda', 'Ifa', 'Bfa'])

// rgb-lib refuses IFA and BFA on mainnet unless the wallet allows reckless schemas.
const MAINNET_SCHEMAS = Object.freeze(['Nia', 'Cfa', 'Uda'])

/**
 * @typedef {'Nia' | 'Cfa' | 'Uda' | 'Ifa' | 'Bfa'} AssetSchema
 */

/**
 * @typedef {Object} EvmChain
 * @property {string} rpcUrl - The url of the EVM JSON-RPC endpoint connected to the chain. The wallet trusts it to
 *   report mint locks and reject lists faithfully: use an endpoint you control or trust.
 * @property {number} minMintLockBlocks - The minimum number of blocks, after the chain's latest block, the block a
 *   mint commits to has to be, when minting.
 * @property {number} maxMintLockBlocks - The maximum number of blocks, after the chain's latest block, the block a
 *   mint commits to can be.
 */

/**
 * Returns the asset schemas a wallet supports by default: all of them, except IFA and BFA on mainnet, which rgb-lib
 * only allows there when the wallet allows reckless schemas.
 *
 * @param {RgbNetwork} network - The network.
 * @param {boolean} [allowRecklessSchemas] - If true, the wallet allows reckless schemas.
 * @returns {AssetSchema[]} The asset schemas.
 */
export function defaultSchemas (network, allowRecklessSchemas = false) {
  return network === 'mainnet' && !allowRecklessSchemas ? [...MAINNET_SCHEMAS] : [...ASSET_SCHEMAS]
}

/**
 * Normalizes a network's name.
 *
 * @param {string} network - The network's name (case-insensitive).
 * @returns {RgbNetwork} The network.
 * @throws {ValueError} If the network is not supported.
 */
export function normalizeNetwork (network) {
  const name = String(network ?? '').toLowerCase()
  if (!Object.hasOwn(BITCOIN_NETWORKS, name)) {
    throw new ValueError(`Unsupported network "${network}". Use one of: ${Object.keys(BITCOIN_NETWORKS).join(', ')}.`)
  }
  return name
}

/**
 * Returns the bitcoin network of a network's keys and addresses ('utexo' runs on signet).
 *
 * @param {RgbNetwork} network - The network.
 * @returns {'mainnet' | 'testnet' | 'testnet4' | 'signet' | 'regtest'} The bitcoin network.
 */
export function bitcoinNetworkOf (network) {
  return network === 'utexo' ? 'signet' : network
}

/**
 * Returns rgb-lib's indexer configuration for a url: electrum for tcp:// and ssl://, esplora for http:// and https://.
 *
 * @param {string} url - The indexer's url.
 * @returns {{ Electrum: { url: string } } | { Esplora: { url: string } }} The indexer configuration.
 * @throws {ValueError} If the url's scheme is not supported.
 */
export function indexerConfig (url) {
  if (/^(tcp|ssl):\/\//i.test(url)) return { Electrum: { url } }
  if (/^https?:\/\//i.test(url)) return { Esplora: { url } }
  throw new ValueError(`Unsupported indexer URL "${url}": expected tcp://, ssl://, http:// or https://.`)
}

/**
 * @typedef {Object} RgbIdentity
 * @property {string} accountXpubVanilla - The BIP-86 account xpub of the vanilla (BTC) keychain.
 * @property {string} accountXpubColored - The BIP-86 account xpub of the colored (RGB) keychain.
 * @property {string} masterFingerprint - The master key fingerprint (hex).
 */

/**
 * A watch-only rgb-lib wallet and its online session. The wallet never holds private keys: the psbts it builds are
 * signed by the account's signer.
 */
export default class RgbWallet {
  /**
   * Opens the rgb-lib wallet in the data directory, creating it if needed.
   *
   * @param {Object} options - The options.
   * @param {RgbNetwork} options.network - The network.
   * @param {string} options.dataDir - A persistent, app-private directory for the wallet state.
   * @param {RgbIdentity} options.keys - The wallet's public keys.
   * @param {string} [options.indexerUrl] - The indexer's url (default: the network's default).
   * @param {string} [options.transportEndpoint] - The RGB proxy (default: the network's default).
   * @param {number} [options.maxAllocationsPerUtxo] - The maximum number of allocations per utxo (default: 1).
   * @param {AssetSchema[]} [options.supportedSchemas] - The asset schemas the wallet supports (default: all of them,
   *   except IFA and BFA on mainnet unless `allowRecklessSchemas` is true).
   * @param {boolean} [options.allowRecklessSchemas] - If true, allows supporting IFA and BFA on mainnet (default: false).
   * @param {Record<string, EvmChain>} [options.evmChains] - The EVM chains, by EIP-155 chain id, BFA mints are checked
   *   on (default: none).
   * @param {boolean} [options.reuseAddress] - If true, always returns the same vanilla receive address.
   * @param {boolean} [options.skipConsistencyCheck] - If true, skips rgb-lib's consistency check when going online.
   * @throws {ValueError} If the network is not supported, or the data directory or the keys are missing.
   */
  constructor (options) {
    const { keys, dataDir } = options
    this.network = normalizeNetwork(options.network)

    if (!dataDir || typeof dataDir !== 'string') {
      throw new ValueError('The data directory is required: pass a persistent, app-private path for the wallet state.')
    }
    if (!keys?.accountXpubVanilla || !keys?.accountXpubColored || !keys?.masterFingerprint) {
      throw new ValueError('The wallet keys (accountXpubVanilla, accountXpubColored, masterFingerprint) are required.')
    }

    this.indexerUrl = options.indexerUrl || DEFAULT_INDEXER_URLS[this.network]
    this.transportEndpoint = options.transportEndpoint || DEFAULT_TRANSPORT_ENDPOINTS[this.network]
    this._skipConsistencyCheck = !!options.skipConsistencyCheck
    this._evmChains = options.evmChains ?? {}

    const allowRecklessSchemas = !!options.allowRecklessSchemas

    fs.mkdirSync(dataDir, { recursive: true })

    /**
     * The rgb-lib-bare wallet, or null once disposed.
     *
     * @type {any}
     */
    this.wallet = new rgblib.Wallet(
      {
        dataDir,
        bitcoinNetwork: BITCOIN_NETWORKS[this.network],
        databaseType: rgblib.DatabaseType.Sqlite,
        maxAllocationsPerUtxo: options.maxAllocationsPerUtxo ?? 1,
        supportedSchemas: options.supportedSchemas ?? defaultSchemas(this.network, allowRecklessSchemas),
        allowRecklessSchemas,
        addressReuseVanilla: !!options.reuseAddress
      },
      {
        accountXpubVanilla: keys.accountXpubVanilla,
        accountXpubColored: keys.accountXpubColored,
        vanillaKeychain: null,
        masterFingerprint: keys.masterFingerprint,
        mnemonic: null,
        witnessVersion: 'Taproot'
      }
    )

    /** @private */
    this._online = null
  }

  /**
   * Returns the online session, connecting to the indexer on first use.
   *
   * @returns {Object} The online session.
   */
  online () {
    if (!this._online) {
      this._online = this.wallet.goOnline({
        indexerConfig: indexerConfig(this.indexerUrl),
        skipConsistencyCheck: this._skipConsistencyCheck,
        vanillaSyncLookback: 0,
        failedWitnessReceiveGraceSecs: 0,
        proxyAuthKeys: {},
        evmChains: this._evmChains
      })
    }
    return this._online
  }

  /**
   * Frees the rgb-lib wallet.
   */
  dispose () {
    this._online = null
    if (this.wallet) {
      this.wallet.drop()
      this.wallet = null
    }
  }
}
