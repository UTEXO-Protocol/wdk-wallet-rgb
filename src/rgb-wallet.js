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
import path from 'path'

/**
 * @typedef {'mainnet' | 'testnet' | 'testnet4' | 'signet' | 'regtest' | 'utexo' | 'signet_custom'} RgbNetwork
 */

// rgb-lib's network for each of ours: 'utexo' runs on signet with UTEXO endpoints, 'signet_custom' on a custom signet
// (signet keys and addresses, its own RGB chain).
const BITCOIN_NETWORKS = Object.freeze({
  mainnet: 'Mainnet',
  testnet: 'Testnet',
  testnet4: 'Testnet4',
  signet: 'Signet',
  utexo: 'Signet',
  regtest: 'Regtest',
  signet_custom: 'SignetCustom'
})

// Only mainnet, signet and utexo have default endpoints: on the other networks the wallet needs indexerUrl and
// transportEndpoint.

/** The default RGB proxy used to exchange consignments, per network. */
export const DEFAULT_TRANSPORT_ENDPOINTS = Object.freeze({
  mainnet: 'rpcs://rgb-proxy.utexo.com/json-rpc',
  signet: 'rpcs://sandbox.rgb-proxy.utexo.com/json-rpc',
  utexo: 'rpcs://dev.rgb-proxy.utexo.com/json-rpc'
})

/** The default bitcoin indexer (electrum or esplora), per network. */
export const DEFAULT_INDEXER_URLS = Object.freeze({
  mainnet: 'ssl://electrs-01.utexo.com:50002',
  signet: 'ssl://stage.electrs-signet.mint.utexo.com:60602',
  utexo: 'https://dev.esplora-01.mint.utexo.com'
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
 * @property {number | bigint | string} minMintLockBlocks - The minimum number of blocks, after the chain's latest block, the block a
 *   mint commits to has to be, when minting.
 * @property {number | bigint | string} maxMintLockBlocks - The maximum number of blocks, after the chain's latest block, the block a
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
 * Returns the bitcoin network of a network's keys and addresses ('utexo' and 'signet_custom' run on signet).
 *
 * @param {RgbNetwork} network - The network.
 * @returns {'mainnet' | 'testnet' | 'testnet4' | 'signet' | 'regtest'} The bitcoin network.
 */
export function bitcoinNetworkOf (network) {
  return network === 'utexo' || network === 'signet_custom' ? 'signet' : network
}

/**
 * Returns rgb-lib's name of a network, as invoices carry it.
 *
 * @param {RgbNetwork} network - The network.
 * @returns {string} The rgb-lib network ('Mainnet', 'Signet', 'SignetCustom', ...).
 */
export function rgbLibNetworkOf (network) {
  return BITCOIN_NETWORKS[network]
}

/**
 * Converts an integer option to the BigInt rgb-lib-bare takes.
 *
 * @param {number | bigint | string} value - The value.
 * @param {string} name - The option's name, for the error's message.
 * @returns {bigint} The value, as a BigInt.
 * @throws {ValueError} If the value is not an integer.
 */
export function toInteger (value, name) {
  if (typeof value === 'bigint') return value
  if ((typeof value === 'number' && Number.isSafeInteger(value)) || (typeof value === 'string' && /^-?\d+$/.test(value))) {
    return BigInt(value)
  }
  throw new ValueError(`The ${name} must be an integer.`)
}

/**
 * Returns the `skipSync` option of a call: false unless set, as in rgb-lib, where false syncs the wallet with the
 * indexer before the call.
 *
 * @param {{ skipSync?: boolean } | null | undefined} options - The call's options.
 * @returns {boolean} The option's value.
 * @throws {ValueError} If the option is set and not a boolean.
 */
export function skipSyncOf (options) {
  const skipSync = options?.skipSync
  if (skipSync === undefined) return false
  if (typeof skipSync !== 'boolean') {
    throw new ValueError('The skipSync option must be a boolean.')
  }
  return skipSync
}

const U64_MAX = 2n ** 64n - 1n

function lockBlocks (value, name) {
  const blocks = toInteger(value, name)
  if (blocks < 0n || blocks > U64_MAX) {
    throw new ValueError(`The ${name} must be an unsigned 64-bit integer.`)
  }
  return blocks
}

/**
 * Returns rgb-lib's EVM chains for the configured ones, with the lock bounds as BigInt.
 *
 * @param {Record<string, EvmChain>} [evmChains] - The EVM chains, by EIP-155 chain id.
 * @returns {Record<string, { rpcUrl: string, minMintLockBlocks: bigint, maxMintLockBlocks: bigint }>} The chains.
 * @throws {ValueError} If the chains are not an object, or a chain id, an RPC url or a lock bound is not valid.
 */
export function evmChainsConfig (evmChains) {
  if (evmChains === undefined || evmChains === null) return {}

  if (typeof evmChains !== 'object' || Array.isArray(evmChains)) {
    throw new ValueError('The EVM chains must be an object mapping chain ids to their configuration.')
  }

  const chains = {}
  for (const [chainId, chain] of Object.entries(evmChains)) {
    if (!/^\d+$/.test(chainId) || BigInt(chainId) > U64_MAX) {
      throw new ValueError(`The EVM chain id "${chainId}" must be an unsigned 64-bit integer.`)
    }
    if (!chain || typeof chain.rpcUrl !== 'string' || !chain.rpcUrl) {
      throw new ValueError(`The EVM chain ${chainId} needs an RPC url.`)
    }
    chains[chainId] = {
      rpcUrl: chain.rpcUrl,
      minMintLockBlocks: lockBlocks(chain.minMintLockBlocks, `minimum mint lock blocks of chain ${chainId}`),
      maxMintLockBlocks: lockBlocks(chain.maxMintLockBlocks, `maximum mint lock blocks of chain ${chainId}`)
    }
  }
  return chains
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
 * Checks that an indexer answers for a network, before configuring it: it must be an Electrum or Esplora server of
 * that network with what rgb-lib needs.
 *
 * @param {string} indexerUrl - The indexer's url (`tcp://`, `ssl://`, `http://` or `https://`).
 * @param {{ network: RgbNetwork }} options - The network.
 * @returns {Promise<'Electrum' | 'Esplora'>} The indexer's protocol.
 * @throws {ValueError} If the url or the network is not valid, or the indexer is not usable for the network.
 */
export async function checkIndexerUrl (indexerUrl, options = {}) {
  const network = normalizeNetwork(options.network)

  if (typeof indexerUrl !== 'string') {
    throw new ValueError('The indexer url is required.')
  }

  indexerConfig(indexerUrl)

  try {
    return rgblib.checkIndexerUrl(indexerUrl, null, BITCOIN_NETWORKS[network])
  } catch (error) {
    throw new ValueError(`The indexer is not usable for ${network}: ${error.message}`, { cause: error })
  }
}

/**
 * Returns the address reuse an existing wallet was created with, from the manifest rgb-lib keeps in its directory
 * (`<dataDir>/<masterFingerprint>/wallet_manifest.json`).
 *
 * @param {string} dataDir - The data directory.
 * @param {string} masterFingerprint - The wallet's master key fingerprint (hex).
 * @returns {boolean | undefined} The wallet's `address_reuse_vanilla`, or undefined if there is no readable manifest.
 */
export function storedReuseAddress (dataDir, masterFingerprint) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dataDir, masterFingerprint, 'wallet_manifest.json'), 'utf8'))
    // rgb-lib defaults the field to false in manifests written before it existed
    return manifest.address_reuse_vanilla === true
  } catch {
    return undefined
  }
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
   * @param {string} [options.indexerUrl] - The indexer's url (default: the network's default; required on networks
   *   other than mainnet, signet and utexo).
   * @param {string} [options.transportEndpoint] - The RGB proxy (default: the network's default; required on networks
   *   other than mainnet, signet and utexo).
   * @param {number | bigint | string} [options.maxAllocationsPerUtxo] - The maximum number of allocations per utxo (default: 1).
   * @param {AssetSchema[]} [options.supportedSchemas] - The asset schemas the wallet supports (default: all of them,
   *   except IFA and BFA on mainnet unless `allowRecklessSchemas` is true).
   * @param {boolean} [options.allowRecklessSchemas] - If true, allows supporting IFA and BFA on mainnet (default: false).
   * @param {Record<string, EvmChain>} [options.evmChains] - The EVM chains, by EIP-155 chain id, BFA mints are checked
   *   on (default: none).
   * @param {boolean} [options.reuseAddress] - If true, the wallet reuses its first vanilla address for every receive
   *   address and bitcoin change, as rgb-lib's `addressReuseVanilla` does; if false, every address is new. Fixed when
   *   the wallet is created: opening it with another value fails. Default: the value an existing wallet was created
   *   with, else false, as in rgb-lib.
   * @param {boolean} [options.skipConsistencyCheck] - If true, skips rgb-lib's consistency check when going online.
   * @throws {ValueError} If the network is not supported, the data directory or the keys are missing, or the network
   *   has no default endpoints and they are not given.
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

    /** @type {string} */
    this.indexerUrl = options.indexerUrl || DEFAULT_INDEXER_URLS[this.network]
    /** @type {string} */
    this.transportEndpoint = options.transportEndpoint || DEFAULT_TRANSPORT_ENDPOINTS[this.network]
    if (!this.indexerUrl || !this.transportEndpoint) {
      throw new ValueError(`The network "${this.network}" has no default endpoints: pass indexerUrl and transportEndpoint ` +
        '(only mainnet, signet and utexo have defaults).')
    }
    this._skipConsistencyCheck = !!options.skipConsistencyCheck
    this._evmChains = evmChainsConfig(options.evmChains)

    const allowRecklessSchemas = !!options.allowRecklessSchemas

    fs.mkdirSync(dataDir, { recursive: true })

    /**
     * The directory of the wallet state.
     *
     * @type {string}
     */
    this.dataDir = dataDir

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
        maxAllocationsPerUtxo: toInteger(options.maxAllocationsPerUtxo ?? 1, 'maximum allocations per utxo'),
        supportedSchemas: options.supportedSchemas ?? defaultSchemas(this.network, allowRecklessSchemas),
        allowRecklessSchemas,
        addressReuseVanilla: options.reuseAddress ?? storedReuseAddress(dataDir, keys.masterFingerprint) ?? false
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
        vanillaSyncLookback: 0n,
        failedWitnessReceiveGraceSecs: 0n,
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
