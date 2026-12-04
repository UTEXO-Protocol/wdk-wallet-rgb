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

  test('getFeeRates uses the indexer estimates', async () => {
    await manager.getAccount()
    fake.wallets[0].results.getFeeEstimation = (online, blocks) => (blocks === 1 ? 12.3 : 2.1)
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
