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
export function defaultSchemas(network: RgbNetwork, allowRecklessSchemas?: boolean): AssetSchema[];
/**
 * Normalizes a network's name.
 *
 * @param {string} network - The network's name (case-insensitive).
 * @returns {RgbNetwork} The network.
 * @throws {ValueError} If the network is not supported.
 */
export function normalizeNetwork(network: string): RgbNetwork;
/**
 * Returns the bitcoin network of a network's keys and addresses ('utexo' and 'signet_custom' run on signet).
 *
 * @param {RgbNetwork} network - The network.
 * @returns {'mainnet' | 'testnet' | 'testnet4' | 'signet' | 'regtest'} The bitcoin network.
 */
export function bitcoinNetworkOf(network: RgbNetwork): "mainnet" | "testnet" | "testnet4" | "signet" | "regtest";
/**
 * Returns rgb-lib's name of a network, as invoices carry it.
 *
 * @param {RgbNetwork} network - The network.
 * @returns {string} The rgb-lib network ('Mainnet', 'Signet', 'SignetCustom', ...).
 */
export function rgbLibNetworkOf(network: RgbNetwork): string;
/**
 * Converts an integer option to the BigInt rgb-lib takes.
 *
 * @param {number | bigint | string} value - The value.
 * @param {string} name - The option's name, for the error's message.
 * @returns {bigint} The value, as a BigInt.
 * @throws {ValueError} If the value is not an integer.
 */
export function toInteger(value: number | bigint | string, name: string): bigint;
/**
 * Returns the `skipSync` option of a call: false unless set, as in rgb-lib, where false syncs the wallet with the
 * indexer before the call.
 *
 * @param {{ skipSync?: boolean } | null | undefined} options - The call's options.
 * @returns {boolean} The option's value.
 * @throws {ValueError} If the option is set and not a boolean.
 */
export function skipSyncOf(options: {
    skipSync?: boolean;
} | null | undefined): boolean;
/**
 * Returns rgb-lib's EVM chains for the configured ones, with the lock bounds as BigInt.
 *
 * @param {Record<string, EvmChain>} [evmChains] - The EVM chains, by EIP-155 chain id.
 * @returns {Record<string, { rpcUrl: string, minMintLockBlocks: bigint, maxMintLockBlocks: bigint }>} The chains.
 * @throws {ValueError} If the chains are not an object, or a chain id, an RPC url or a lock bound is not valid.
 */
export function evmChainsConfig(evmChains?: Record<string, EvmChain>): Record<string, {
    rpcUrl: string;
    minMintLockBlocks: bigint;
    maxMintLockBlocks: bigint;
}>;
/**
 * Returns rgb-lib's indexer configuration for a url: electrum for tcp:// and ssl://, esplora for http:// and https://.
 *
 * @param {string} url - The indexer's url.
 * @returns {{ Electrum: { url: string } } | { Esplora: { url: string } }} The indexer configuration.
 * @throws {ValueError} If the url's scheme is not supported.
 */
export function indexerConfig(url: string): {
    Electrum: {
        url: string;
    };
} | {
    Esplora: {
        url: string;
    };
};
/**
 * Checks that an indexer answers for a network, before configuring it: it must be an Electrum or Esplora server of
 * that network with what rgb-lib needs.
 *
 * @param {string} indexerUrl - The indexer's url (`tcp://`, `ssl://`, `http://` or `https://`).
 * @param {{ network: RgbNetwork }} options - The network.
 * @returns {Promise<'Electrum' | 'Esplora'>} The indexer's protocol.
 * @throws {ValueError} If the url or the network is not valid, or the indexer is not usable for the network.
 */
export function checkIndexerUrl(indexerUrl: string, options?: {
    network: RgbNetwork;
}): Promise<"Electrum" | "Esplora">;
/**
 * Returns the address reuse an existing wallet was created with, from the manifest rgb-lib keeps in its directory
 * (`<dataDir>/<masterFingerprint>/wallet_manifest.json`).
 *
 * @param {string} dataDir - The data directory.
 * @param {string} masterFingerprint - The wallet's master key fingerprint (hex).
 * @returns {boolean | undefined} The wallet's `address_reuse_vanilla`, or undefined if there is no readable manifest.
 */
export function storedReuseAddress(dataDir: string, masterFingerprint: string): boolean | undefined;
/**
 * Returns true if an rgb-lib error has one of the given codes (the rgb-lib error variant name, e.g.
 * `'WalletAlreadyOpen'`).
 *
 * @param {unknown} error - The error.
 * @param {...string} codes - The codes.
 * @returns {boolean} True if the error has one of the codes.
 */
export function hasRgbLibCode(error: unknown, ...codes: string[]): boolean;
/** The default RGB proxy used to exchange consignments, per network. */
export const DEFAULT_TRANSPORT_ENDPOINTS: Readonly<{
    mainnet: "rpcs://rgb-proxy.utexo.com/json-rpc";
    signet: "rpcs://sandbox.rgb-proxy.utexo.com/json-rpc";
    utexo: "rpcs://dev.rgb-proxy.utexo.com/json-rpc";
}>;
/** The default bitcoin indexer (electrum or esplora), per network. */
export const DEFAULT_INDEXER_URLS: Readonly<{
    mainnet: "ssl://electrs-01.utexo.com:50002";
    signet: "ssl://stage.electrs-signet.mint.utexo.com:60602";
    utexo: "https://dev.esplora-01.mint.utexo.com";
}>;
/** The asset schemas rgb-lib supports. */
export const ASSET_SCHEMAS: readonly string[];
/**
 * A watch-only rgb-lib wallet and its online session. The wallet never holds private keys: the psbts it builds are
 * signed by the account's signer.
 *
 * rgb-lib's wallet is opened on first use (`open()`), as its bindings open it asynchronously. Every rgb-lib call is
 * asynchronous; rgb-lib runs the calls on one wallet one at a time, in the order they were made.
 */
export default class RgbWallet {
    /**
     * Checks the options of an rgb-lib wallet. The wallet is opened in the data directory, and created there if needed,
     * on first use.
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
    constructor(options: {
        network: RgbNetwork;
        dataDir: string;
        keys: RgbIdentity;
        indexerUrl?: string;
        transportEndpoint?: string;
        maxAllocationsPerUtxo?: number | bigint | string;
        supportedSchemas?: AssetSchema[];
        allowRecklessSchemas?: boolean;
        evmChains?: Record<string, EvmChain>;
        reuseAddress?: boolean;
        skipConsistencyCheck?: boolean;
    });
    network: RgbNetwork;
    /** @type {string} */
    indexerUrl: string;
    /** @type {string} */
    transportEndpoint: string;
    _skipConsistencyCheck: boolean;
    _evmChains: Record<string, {
        rpcUrl: string;
        minMintLockBlocks: bigint;
        maxMintLockBlocks: bigint;
    }>;
    /**
     * The directory of the wallet state.
     *
     * @type {string}
     */
    dataDir: string;
    /** @private */
    private _walletData;
    /** @private */
    private _keys;
    /**
     * The opening of the rgb-lib wallet, once started.
     *
     * @private
     * @type {Promise<any> | null}
     */
    private _opening;
    /**
     * The online session, once requested.
     *
     * @private
     * @type {Promise<Object> | null}
     */
    private _online;
    /**
     * The tail of the queue of exclusive operations.
     *
     * @private
     * @type {Promise<unknown>}
     */
    private _queue;
    /**
     * Resolves once the rgb-lib wallet is closed, after `dispose()`; null until then.
     *
     * @type {Promise<void> | null}
     */
    closed: Promise<void> | null;
    /**
     * The directory rgb-lib keeps the wallet in.
     *
     * @private
     * @type {string}
     */
    private get _walletDir();
    /**
     * True once the wallet is disposed.
     *
     * @type {boolean}
     */
    get disposed(): boolean;
    /**
     * Returns the rgb-lib wallet, opening it (and creating it, if the data directory has none) on first use. If opening
     * fails, the next call tries again.
     *
     * @returns {Promise<any>} The rgb-lib wallet.
     * @throws {Error} rgb-lib's error if the wallet can't be opened (e.g. `WalletAlreadyOpen` if another wallet holds
     *   the data directory).
     */
    open(): Promise<any>;
    /**
     * Returns the online session, connecting to the indexer on first use. If connecting fails, the next call tries
     * again.
     *
     * @returns {Promise<Object>} The online session.
     */
    online(): Promise<any>;
    /**
     * Runs an operation made of several rgb-lib calls (e.g. a psbt built, signed, then broadcast) after the operations
     * run before it, so their calls don't interleave.
     *
     * @template T
     * @param {() => Promise<T>} operation - The operation.
     * @returns {Promise<T>} The operation's result.
     */
    exclusive<T>(operation: () => Promise<T>): Promise<T>;
    /**
     * Closes the rgb-lib wallet, once the calls already made on it are done, and releases its data directory. The
     * closing completes asynchronously: `closed` resolves once it is done.
     *
     * @returns {Promise<void>} The closing (`closed`).
     */
    dispose(): Promise<void>;
}
export type AssetSchema = "Nia" | "Cfa" | "Uda" | "Ifa" | "Bfa";
export type EvmChain = {
    /**
     * - The url of the EVM JSON-RPC endpoint connected to the chain. The wallet trusts it to
     * report mint locks and reject lists faithfully: use an endpoint you control or trust.
     */
    rpcUrl: string;
    /**
     * - The minimum number of blocks, after the chain's latest block, the block a
     * mint commits to has to be, when minting.
     */
    minMintLockBlocks: number | bigint | string;
    /**
     * - The maximum number of blocks, after the chain's latest block, the block a
     * mint commits to can be.
     */
    maxMintLockBlocks: number | bigint | string;
};
export type RgbNetwork = "mainnet" | "testnet" | "testnet4" | "signet" | "regtest" | "utexo" | "signet_custom";
export type RgbIdentity = {
    /**
     * - The BIP-86 account xpub of the vanilla (BTC) keychain.
     */
    accountXpubVanilla: string;
    /**
     * - The BIP-86 account xpub of the colored (RGB) keychain.
     */
    accountXpubColored: string;
    /**
     * - The master key fingerprint (hex).
     */
    masterFingerprint: string;
};
