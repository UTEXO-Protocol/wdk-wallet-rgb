// The tests run rgb-lib's (rgb-lib-nodejs) real JavaScript layer over a fake native side (see __mocks__), through the
// Node.js facade (src/rgb-lib/node.js). These cases pin what the facade aligns on @utexo/rgb-lib-bare.
import { beforeEach, describe, expect, test } from '@jest/globals'
import rgblib from '#rgb-lib'
import { fake } from './__mocks__/fake-native.js'

const KEYS = {
  accountXpubVanilla: 'tpubVanilla',
  accountXpubColored: 'tpubColored',
  vanillaKeychain: null,
  masterFingerprint: '00000000',
  mnemonic: null,
  witnessVersion: 'Taproot'
}

const ONLINE_OPTIONS = {
  indexerConfig: { Electrum: { url: 'tcp://127.0.0.1:50001' } },
  skipConsistencyCheck: false,
  vanillaSyncLookback: 0n,
  failedWitnessReceiveGraceSecs: 0n,
  proxyAuthKeys: {},
  evmChains: {}
}

describe('rgb-lib (Node.js) facade', () => {
  let wallet
  let online

  beforeEach(() => {
    fake.reset()
    wallet = new rgblib.Wallet({
      dataDir: '/tmp/x',
      bitcoinNetwork: 'Regtest',
      databaseType: 'Sqlite',
      maxAllocationsPerUtxo: 1n,
      supportedSchemas: ['Nia'],
      allowRecklessSchemas: false
    }, KEYS)
    online = wallet.goOnline(ONLINE_OPTIONS)
  })

  test('exports the same functions and enums as @utexo/rgb-lib-bare', () => {
    for (const name of ['Wallet', 'WalletData', 'SinglesigKeys', 'AssetSchema', 'BitcoinNetwork', 'DatabaseType',
      'Encryption', 'ReceiveAmountPolicy', 'SyncKeychain', 'SyncStrategy', 'WitnessVersion', 'generateKeys',
      'restoreKeys', 'restoreBackup', 'invoiceData', 'checkIndexerUrl', 'inspectConsignment', 'inspectFascia',
      'validateConsignment']) {
      expect(rgblib[name]).toBeDefined()
    }
  })

  test('goOnline returns the online session with a BigInt id', () => {
    expect(online).toEqual({ id: 1n })
  })

  test('sync returns null, as on Bare', () => {
    fake.wallets[0].results.sync = null
    expect(wallet.sync(online, { keychain: 'Colored', strategy: 'FullSync' })).toBeNull()
    expect(fake.wallets[0].calls.at(-1)[0]).toBe('sync')
  })

  test('drop frees the wallet once and can be called again', () => {
    const state = fake.wallets[0]
    wallet.drop()
    expect(state.dropped).toBe(true)
    expect(wallet.wallet).toBeNull()
    expect(() => wallet.drop()).not.toThrow()
  })

  test('a dropped wallet throws instead of reaching the native side', () => {
    wallet.drop()
    expect(() => wallet.getAddress()).toThrow('The wallet has been dropped')
    expect(() => wallet.sync(online, { keychain: 'Colored', strategy: 'FullSync' })).toThrow('The wallet has been dropped')
  })

  test('Wallet.load returns a facade wallet', () => {
    const loaded = rgblib.Wallet.load('/tmp/x', '00000000', null)
    expect(loaded).toBeInstanceOf(rgblib.Wallet)
    loaded.drop()
    expect(() => loaded.drop()).not.toThrow()
  })

  test('integer arguments must be BigInt', () => {
    expect(() => wallet.getFeeEstimation(online, 1)).toThrow('blocks must be a BigInt in the u16 range')
  })
})
