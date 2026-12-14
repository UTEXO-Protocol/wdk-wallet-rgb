// The tests run @utexo/rgb-lib-bare's real JavaScript layer over a fake native binding (see __mocks__). These cases
// pin the checks the module relies on: they must fail before any native call, with a TypeError.
import { beforeEach, describe, expect, test } from '@jest/globals'
import rgblib from '@utexo/rgb-lib-bare'
import { fake } from './__mocks__/rgb-lib-bare.js'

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

describe('rgb-lib-bare JavaScript layer', () => {
  let wallet
  let online

  beforeEach(() => {
    fake.reset()
    wallet = new rgblib.Wallet({
      dataDir: '/tmp/x',
      bitcoinNetwork: 'Regtest',
      databaseType: 'Sqlite',
      maxAllocationsPerUtxo: 1n,
      supportedSchemas: ['Nia']
    }, KEYS)
    online = wallet.goOnline(ONLINE_OPTIONS)
  })

  test('integers must be BigInt in the range of their Rust type', () => {
    expect(() => wallet.createUtxos(online, false, 5, 1000n, 1n, false)).toThrow(TypeError)
    expect(() => wallet.createUtxos(online, false, 256n, 1000n, 1n, false)).toThrow(/u8 range/)
    expect(() => wallet.getFeeEstimation(online, 65536n)).toThrow(/u16 range/)
    expect(() => wallet.deleteTransfers(2n ** 31n, false)).toThrow(/i32 range/)
  })

  test('every argument must be given', () => {
    expect(() => wallet.listTransfers('AnyOrNone')).toThrow(/scope must be defined/)
    expect(() => wallet.createUtxos(online, false, 5n, 1000n, 1n)).toThrow(/skipSync must be defined/)
  })

  test('listTransfers checks the value of the scope', () => {
    expect(() => wallet.listTransfers('AnyOrNone', { Txid: 123 })).toThrow(TypeError)
    expect(() => wallet.listTransfers('AnyOrNone', { BatchTransfer: undefined })).toThrow(TypeError)
    expect(() => wallet.listTransfers('AnyOrNone', { BatchTransfer: 1 })).toThrow(TypeError)
    expect(() => wallet.listTransfers('AnyOrNone', 'Some')).toThrow(TypeError)
    expect(() => wallet.listTransfers(42, null)).toThrow(TypeError)
    fake.wallets[0].results.listTransfers = []
    expect(wallet.listTransfers('AnyOrNone', { BatchTransfer: 1n })).toEqual([])
    expect(wallet.listTransfers({ Id: 'rgb:a' }, { Txid: 'ab' })).toEqual([])
    expect(wallet.listTransfers('None', 'All')).toEqual([])
  })

  test('sync requires the keychain and the strategy', () => {
    expect(() => wallet.sync(online, {})).toThrow(TypeError)
    expect(() => wallet.sync(online, { strategy: 'FullSync' })).toThrow(/keychain must be defined/)
    expect(() => wallet.sync(online, { keychain: 'Colored' })).toThrow(/strategy must be defined/)
    expect(() => wallet.sync(online, { keychain: 'Other', strategy: 'FullSync' })).toThrow(/keychain is invalid/)
    expect(() => wallet.sync(online, { keychain: { Vanilla: { lookback: 5 } }, strategy: 'FullSync' })).toThrow(/u32 range/)
    expect(wallet.sync(online, { keychain: { Vanilla: { lookback: 5n } }, strategy: 'FullSync' })).toBe(null)
  })

  test('goOnline checks the EVM chains', () => {
    const chain = { rpcUrl: 'http://127.0.0.1:8545', minMintLockBlocks: 2n, maxMintLockBlocks: 100n }
    expect(() => wallet.goOnline({ ...ONLINE_OPTIONS, evmChains: { '18446744073709551616': chain } })).toThrow(/u64 range/)
    expect(() => wallet.goOnline({ ...ONLINE_OPTIONS, evmChains: { abc: chain } })).toThrow(TypeError)
    expect(() => wallet.goOnline({ ...ONLINE_OPTIONS, evmChains: { 1: { ...chain, minMintLockBlocks: 2 } } })).toThrow(TypeError)
    expect(() => wallet.goOnline({ ...ONLINE_OPTIONS, evmChains: undefined })).toThrow(/evmChains must be defined/)
    expect(wallet.goOnline({ ...ONLINE_OPTIONS, evmChains: { '18446744073709551615': chain } })).toEqual({ id: 1n })
  })

  test('results carry their integers as BigInt, beyond 2^53 too', () => {
    fake.wallets[0].results.getAssetBalance = '{"settled":18446744073709551615,"future":0,"spendable":1}'
    expect(wallet.getAssetBalance('rgb:a')).toEqual({ settled: 2n ** 64n - 1n, future: 0n, spendable: 1n })
  })
})
