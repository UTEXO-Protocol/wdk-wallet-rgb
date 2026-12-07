import { afterEach, beforeEach, describe, expect, test } from '@jest/globals'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DisposalError, UnsupportedOperationError, ValueError } from '@tetherto/wdk-wallet'
import { fake } from './__mocks__/rgb-lib-bare.js'
import WalletManagerRgb, { WalletAccountRgb } from '../index.js'
import { MNEMONIC } from './helpers.js'

describe('WalletManagerRgb', () => {
  let dataDir
  let manager

  beforeEach(() => {
    fake.reset()
    dataDir = mkdtempSync(join(tmpdir(), 'wdk-rgb-'))
    manager = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir })
  })

  afterEach(() => manager.dispose())

  test('requires dataDir and a supported network', () => {
    expect(() => new WalletManagerRgb(MNEMONIC, { network: 'regtest' })).toThrow(ValueError)
    expect(() => new WalletManagerRgb(MNEMONIC, { network: 'regtest' })).toThrow(/data directory/)
    expect(() => new WalletManagerRgb(MNEMONIC, { network: 'liquid', dataDir })).toThrow(ValueError)
  })

  test('getAccount returns the single account and caches it', async () => {
    const account = await manager.getAccount()
    expect(account).toBeInstanceOf(WalletAccountRgb)
    expect(await manager.getAccount(0)).toBe(account)
    await expect(manager.getAccount(1)).rejects.toThrow(ValueError)
    await expect(manager.getAccountByPath("m/86'/1'/0'")).rejects.toThrow(UnsupportedOperationError)
  })

  test('concurrent getAccount calls share one account and one native wallet', async () => {
    const [a, b] = await Promise.all([manager.getAccount(), manager.getAccount()])
    expect(a).toBe(b)
    expect(fake.wallets).toHaveLength(1)
  })

  test('opens a watch-only rgb-lib wallet with the derived identity', async () => {
    await manager.getAccount()
    const [wallet] = fake.wallets
    expect(wallet.walletData).toMatchObject({ dataDir, bitcoinNetwork: 'Regtest', databaseType: 'Sqlite' })
    expect(wallet.keys).toMatchObject({ mnemonic: null, masterFingerprint: '73c5da0a', witnessVersion: 'Taproot' })
    expect(wallet.keys.accountXpubVanilla).toMatch(/^tpub/)
    expect(wallet.keys.accountXpubColored).toMatch(/^tpub/)
    expect(wallet.keys.accountXpubColored).not.toBe(wallet.keys.accountXpubVanilla)
  })

  describe('asset schemas', () => {
    const open = async config => {
      const m = new WalletManagerRgb(MNEMONIC, { dataDir: mkdtempSync(join(tmpdir(), 'wdk-rgb-')), ...config })
      await m.getAccount()
      const wallet = fake.wallets.at(-1)
      m.dispose()
      return wallet.walletData
    }

    test('supports every schema by default outside mainnet', async () => {
      expect(await open({ network: 'regtest' })).toMatchObject({
        supportedSchemas: ['Nia', 'Cfa', 'Uda', 'Ifa', 'Bfa'],
        allowRecklessSchemas: false
      })
    })

    test('leaves IFA and BFA out on mainnet unless reckless schemas are allowed', async () => {
      expect(await open({ network: 'mainnet' })).toMatchObject({
        supportedSchemas: ['Nia', 'Cfa', 'Uda'],
        allowRecklessSchemas: false
      })
      expect(await open({ network: 'mainnet', allowRecklessSchemas: true })).toMatchObject({
        supportedSchemas: ['Nia', 'Cfa', 'Uda', 'Ifa', 'Bfa'],
        allowRecklessSchemas: true
      })
    })

    test('passes explicit schemas to rgb-lib as given', async () => {
      expect(await open({ network: 'mainnet', supportedSchemas: ['Nia', 'Ifa'] })).toMatchObject({
        supportedSchemas: ['Nia', 'Ifa'],
        allowRecklessSchemas: false
      })
    })
  })

  test('passes the EVM chains to the online session', async () => {
    const evmChains = { 421614: { rpcUrl: 'http://127.0.0.1:8545', minMintLockBlocks: 2, maxMintLockBlocks: 100 } }
    const m = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir: mkdtempSync(join(tmpdir(), 'wdk-rgb-')), evmChains })
    const account = await m.getAccount()
    fake.wallets.at(-1).results.getBtcBalance = { vanilla: { settled: 0n } }
    await account.getBalance()
    // rgb-lib-bare takes the lock bounds as BigInt
    expect(fake.wallets.at(-1).online.options.evmChains).toEqual({
      421614: { rpcUrl: 'http://127.0.0.1:8545', minMintLockBlocks: 2n, maxMintLockBlocks: 100n }
    })
    m.dispose()
  })

  test('refuses EVM chains that are not a map, or have an invalid chain id, RPC url or lock bound', async () => {
    const dir = () => mkdtempSync(join(tmpdir(), 'wdk-rgb-'))
    for (const evmChains of [
      false,
      42,
      [],
      'chains',
      { 18446744073709551616: { rpcUrl: 'http://x', minMintLockBlocks: 2, maxMintLockBlocks: 100 } },
      { 1: { rpcUrl: 'http://x', minMintLockBlocks: -1, maxMintLockBlocks: 100 } },
      { 1: { rpcUrl: 'http://x', minMintLockBlocks: 2, maxMintLockBlocks: 2n ** 64n } },
      { 1: { minMintLockBlocks: 2, maxMintLockBlocks: 100 } },
      { 1: { rpcUrl: 'http://x', minMintLockBlocks: 2.5, maxMintLockBlocks: 100 } },
      { mainnet: { rpcUrl: 'http://x', minMintLockBlocks: 2, maxMintLockBlocks: 100 } }
    ]) {
      const m = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir: dir(), evmChains })
      await expect(m.getAccount()).rejects.toThrow(ValueError)
      m.dispose()
    }
  })

  test('getFeeRates uses the indexer estimates', async () => {
    await manager.getAccount()
    fake.wallets[0].results.getFeeEstimation = (online, blocks) => (blocks === 1n ? 12.3 : 2.1)
    expect(await manager.getFeeRates()).toEqual({ normal: 3n, fast: 13n })
  })

  test('restoreAccountFromBackup restores into dataDir before opening', async () => {
    const account = await manager.restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' })
    expect(fake.restored).toEqual([{ backupPath: '/b.rgb', password: 'pw', targetDir: dataDir }])
    expect(account).toBe(await manager.getAccount())
    await expect(manager.restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' })).rejects.toThrow(/already open/)
  })

  test('dispose frees the wallet and erases the key and the seed', async () => {
    const account = await manager.getAccount()
    const seed = manager.seed
    manager.dispose()
    expect(fake.wallets[0].dropped).toBe(true)
    expect(account.keyPair.privateKey).toBeNull()
    expect(seed.every(byte => byte === 0)).toBe(true)
    expect(manager.seed).toBeUndefined()
  })

  test('dispose leaves a seed buffer owned by the caller intact', async () => {
    const shared = Uint8Array.from(manager.seed)
    const copy = Uint8Array.from(shared)
    const first = new WalletManagerRgb(shared, { network: 'regtest', dataDir })
    const second = new WalletManagerRgb(shared, { network: 'regtest', dataDir: mkdtempSync(join(tmpdir(), 'wdk-rgb-')) })
    await first.getAccount()
    first.dispose()
    expect(shared).toEqual(copy)
    expect(second.seed).toEqual(copy)
    second.dispose()
  })

  test('a disposed manager refuses to open accounts', async () => {
    manager.dispose()
    await expect(manager.getAccount()).rejects.toThrow(DisposalError)
    await expect(manager.restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' })).rejects.toThrow(DisposalError)
    expect(fake.wallets).toHaveLength(0)
    expect(fake.restored).toHaveLength(0)
  })
})
