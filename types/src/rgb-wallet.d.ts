/**
 * Normalizes a network's name.
 *
 * @param {string} network - The network's name (case-insensitive).
 * @returns {RgbNetwork} The network.
 * @throws {ValueError} If the network is not supported.
 */
export function normalizeNetwork(network: string): RgbNetwork;
/**
 * Returns the bitcoin network of a network's keys and addresses ('utexo' runs on signet).
 *
 * @param {RgbNetwork} network - The network.
 * @returns {'mainnet' | 'testnet' | 'testnet4' | 'signet' | 'regtest'} The bitcoin network.
 */
export function bitcoinNetworkOf(network: RgbNetwork): "mainnet" | "testnet" | "testnet4" | "signet" | "regtest";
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
/** The RGB proxy used to exchange consignments, per network. */
export const DEFAULT_TRANSPORT_ENDPOINTS: Readonly<{
    mainnet: "rpcs://rgb-proxy-mainnet.utexo.com/json-rpc";
    testnet: "rpcs://rgb-proxy-testnet3.utexo.com/json-rpc";
    testnet4: "rpcs://proxy.iriswallet.com/0.2/json-rpc";
    signet: "rpcs://proxy.iriswallet.com/0.2/json-rpc";
    utexo: "rpcs://rgb-proxy-utexo.utexo.com/json-rpc";
    regtest: "rpcs://proxy.iriswallet.com/0.2/json-rpc";
}>;
/** The bitcoin indexer (electrum or esplora), per network. */
export const DEFAULT_INDEXER_URLS: Readonly<{
    mainnet: "https://esplora-mainnet.utexo.com";
    testnet: "https://esplora-testnet3.utexo.com";
    testnet4: "https://esplora-testnet4.utexo.com";
    signet: "ssl://electrum.iriswallet.com:50033";
    utexo: "https://esplora-api.utexo.com";
    regtest: "http://127.0.0.1:3002";
}>;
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
     * @param {string[]} [options.supportedSchemas] - The asset schemas the wallet accepts (default: NIA, CFA, UDA, IFA).
     * @param {boolean} [options.reuseAddress] - If true, always returns the same vanilla receive address.
     * @param {boolean} [options.skipConsistencyCheck] - If true, skips rgb-lib's consistency check when going online.
     * @throws {ValueError} If the network is not supported, or the data directory or the keys are missing.
     */
    constructor(options: {
        network: RgbNetwork;
        dataDir: string;
        keys: RgbIdentity;
        indexerUrl?: string;
        transportEndpoint?: string;
        maxAllocationsPerUtxo?: number;
        supportedSchemas?: string[];
        reuseAddress?: boolean;
        skipConsistencyCheck?: boolean;
    });
    network: RgbNetwork;
    indexerUrl: string;
    transportEndpoint: string;
    _skipConsistencyCheck: boolean;
    /**
     * The rgb-lib-bare wallet, or null once disposed.
     *
     * @type {any}
     */
    wallet: any;
    /** @private */
    private _online;
    /**
     * Returns the online session, connecting to the indexer on first use.
     *
     * @returns {Object} The online session.
     */
    online(): any;
    /**
     * Frees the rgb-lib wallet.
     */
    dispose(): void;
}
export type RgbNetwork = "mainnet" | "testnet" | "testnet4" | "signet" | "regtest" | "utexo";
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
