// The tests run rgb-lib's (rgb-lib-nodejs) real JavaScript layer over a fake native side (see __mocks__), through the
// Node.js facade (src/rgb-lib/node.js). These cases pin what the facade aligns on @utexo/rgb-lib-bare.
import { beforeEach, describe, expect, test } from '@jest/globals'
import rgblib from '#rgb-lib'
import { loadRgbLib } from '../src/rgb-lib/node.js'
import { fake } from './__mocks__/fake-native.cjs'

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

describe('loading rgb-lib', () => {
  const RUNTIME = { platform: 'darwin', arch: 'arm64', version: 'v22.23.3' }

  const missing = (message) => () => {
    throw Object.assign(new Error(message), { code: 'MODULE_NOT_FOUND' })
  }

  test('returns rgb-lib when it loads', () => {
    expect(loadRgbLib(() => rgblib, RUNTIME)).toBe(rgblib)
  })

  test('rgb-lib not installed: tells how to install it', () => {
    expect(() => loadRgbLib(missing("Cannot find module 'rgb-lib'"), RUNTIME))
      .toThrow('@utexo/wdk-wallet-rgb needs rgb-lib on Node.js, an optional peer dependency: npm install rgb-lib@0.3.0-beta.8')
  })

  test('platform package missing on a supported platform: points at the failed build and the Node.js version', () => {
    const runtime = { ...RUNTIME, version: 'v26.11.1' }
    let error
    try {
      loadRgbLib(missing("Cannot find module '@rgb-tools/rgb-lib-darwin-arm64'"), runtime)
    } catch (e) { error = e }
    expect(error.message).toContain("rgb-lib's platform package @rgb-tools/rgb-lib-darwin-arm64 is not installed")
    expect(error.message).toContain('outside Node.js 22 and 23 (this is v26.11.1)')
    expect(error.message).toContain('Reinstall rgb-lib (npm install rgb-lib@0.3.0-beta.8) on Node.js 22 or 23')
    expect(error.message).not.toContain('no build for')
  })

  test('platform package missing on an unsupported platform: says rgb-lib has no build for it', () => {
    const runtime = { platform: 'freebsd', arch: 'x64', version: 'v22.23.3' }
    expect(() => loadRgbLib(missing("Cannot find module '@rgb-tools/rgb-lib-freebsd-x64'"), runtime))
      .toThrow('rgb-lib has no build for freebsd-x64: it supports linux and darwin (x64, arm64) and win32 (x64).')
  })

  test('addon not built: tells how to approve and rebuild it', () => {
    let error
    try {
      loadRgbLib(missing("Cannot find module './build/Release/rgblib'"), RUNTIME)
    } catch (e) { error = e }
    expect(error.message).toContain('on Node.js 22 or 23 (this is v22.23.3)')
    expect(error.message).toContain('npm install-scripts approve @rgb-tools/rgb-lib-darwin-arm64 && npm rebuild @rgb-tools/rgb-lib-darwin-arm64')
    expect(error.cause.message).toContain('build/Release/rgblib')
  })

  test('other errors are rethrown as they are', () => {
    const other = new Error('boom')
    expect(() => loadRgbLib(() => { throw other }, RUNTIME)).toThrow(other)
    expect(() => loadRgbLib(missing("Cannot find module 'bip39'"), RUNTIME)).toThrow("Cannot find module 'bip39'")
  })
})
