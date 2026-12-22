import { afterEach, beforeEach, describe, expect, test } from '@jest/globals'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DisposalError, UnsupportedOperationError, ValueError } from '@tetherto/wdk-wallet'
import { fake, rgbLibError } from './__mocks__/rgb-lib.js'
import WalletManagerRgb, { checkIndexerUrl, DEFAULT_INDEXER_URLS, DEFAULT_TRANSPORT_ENDPOINTS, WalletAccountRgb } from '../index.js'
import { ENDPOINTS, MNEMONIC } from './helpers.js'

describe('WalletManagerRgb', () => {
  let dataDir
  let manager

  beforeEach(() => {
    fake.reset()
    dataDir = mkdtempSync(join(tmpdir(), 'wdk-rgb-'))
    manager = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS })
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

  test('checkIndexerUrl returns the protocol for a network, ValueError otherwise', async () => {
    expect(await checkIndexerUrl('tcp://127.0.0.1:50001', { network: 'utexo' })).toBe('Electrum')
    expect(fake.checkedIndexers.at(-1)).toEqual({ url: 'tcp://127.0.0.1:50001', bitcoindAuth: null, network: 'Signet' })
    await expect(checkIndexerUrl('tcp://wrong:1', { network: 'regtest' })).rejects.toThrow(/not usable for regtest: Invalid indexer/)
    await expect(checkIndexerUrl('ftp://x', { network: 'regtest' })).rejects.toThrow(ValueError)
    await expect(checkIndexerUrl('tcp://x:1', { network: 'nope' })).rejects.toThrow(ValueError)
    expect(fake.checkedIndexers).toHaveLength(2)
  })

  describe('networks', () => {
    const dir = () => mkdtempSync(join(tmpdir(), 'wdk-rgb-'))

    test('the default endpoints of each network', () => {
      expect(DEFAULT_INDEXER_URLS).toEqual({
        mainnet: 'ssl://electrum.iriswallet.com:50003',
        signet: 'https://sandbox.esplora-01.mint.utexo.com',
        utexo: 'https://dev.esplora-01.mint.utexo.com'
      })
      expect(DEFAULT_TRANSPORT_ENDPOINTS).toEqual({
        mainnet: 'rpcs://rgb-proxy.utexo.com/json-rpc',
        signet: 'rpcs://sandbox.rgb-proxy.utexo.com/json-rpc',
        utexo: 'rpcs://dev.rgb-proxy.utexo.com/json-rpc'
      })
    })

    test('uses the default endpoints of the network', async () => {
      const m = new WalletManagerRgb(MNEMONIC, { network: 'signet', dataDir: dir() })
      const account = await m.getAccount()
      expect(account._rgb).toMatchObject({
        indexerUrl: 'https://sandbox.esplora-01.mint.utexo.com',
        transportEndpoint: 'rpcs://sandbox.rgb-proxy.utexo.com/json-rpc'
      })
      expect(fake.wallets.at(-1).walletData.bitcoinNetwork).toBe('Signet')
      m.dispose()
    })

    test('runs utexo on rgb-lib signet with the UTEXO endpoints', async () => {
      const m = new WalletManagerRgb(MNEMONIC, { network: 'utexo', dataDir: dir() })
      const account = await m.getAccount()
      expect(account._rgb).toMatchObject({
        indexerUrl: 'https://dev.esplora-01.mint.utexo.com',
        transportEndpoint: 'rpcs://dev.rgb-proxy.utexo.com/json-rpc'
      })
      expect(fake.wallets.at(-1).walletData.bitcoinNetwork).toBe('Signet')
      m.dispose()
    })

    test('has default endpoints only on mainnet, signet and utexo', async () => {
      for (const network of ['mainnet', 'signet', 'utexo']) {
        const m = new WalletManagerRgb(MNEMONIC, { network, dataDir: dir() })
        await expect(m.getAccount()).resolves.toBeInstanceOf(WalletAccountRgb)
        m.dispose()
      }
      for (const network of ['testnet', 'testnet4', 'regtest', 'signet_custom']) {
        for (const endpoints of [{}, { indexerUrl: 'ssl://custom:50002' }, { transportEndpoint: 'rpcs://custom/json-rpc' }]) {
          const m = new WalletManagerRgb(MNEMONIC, { network, dataDir: dir(), ...endpoints })
          await expect(m.getAccount()).rejects.toThrow(/no default endpoints/)
        }
      }
    })

    test('opens signet_custom as rgb-lib SignetCustom with signet keys and addresses', async () => {
      const m = new WalletManagerRgb(MNEMONIC, {
        network: 'SIGNET_CUSTOM', dataDir: dir(), indexerUrl: 'ssl://custom:50002', transportEndpoint: 'rpcs://custom/json-rpc'
      })
      const account = await m.getAccount()
      const wallet = fake.wallets.at(-1)
      expect(wallet.walletData.bitcoinNetwork).toBe('SignetCustom')
      expect(wallet.keys.accountXpubVanilla).toMatch(/^tpub/)
      expect(account.messageAddress).toMatch(/^tb1p/)

      fake.invoices['rgb:regtest'] = { recipientId: 'x', assetId: 'rgb:other', network: 'Regtest', transportEndpoints: [] }
      fake.invoices['rgb:custom'] = { recipientId: 'x', assetId: 'rgb:other', network: 'SignetCustom', transportEndpoints: [] }
      await expect(account.transfer({ token: 'rgb:asset', recipient: 'rgb:regtest', amount: 1 }))
        .rejects.toThrow('The invoice is for Regtest, but the wallet is on SignetCustom.')
      await expect(account.transfer({ token: 'rgb:asset', recipient: 'rgb:custom', amount: 1 }))
        .rejects.toThrow('The invoice requests a different asset.')
      m.dispose()
    })
  })

  describe('reuseAddress', () => {
    const open = async (config, dataDir = mkdtempSync(join(tmpdir(), 'wdk-rgb-'))) => {
      const m = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS, ...config })
      await m.getAccount()
      m.dispose()
      return fake.wallets.at(-1).walletData.addressReuseVanilla
    }

    // a data directory holding a wallet rgb-lib created, as its manifest says
    const existing = async manifest => {
      const dataDir = mkdtempSync(join(tmpdir(), 'wdk-rgb-'))
      await open({}, dataDir)
      const walletDir = join(dataDir, fake.wallets.at(-1).keys.masterFingerprint)
      mkdirSync(walletDir, { recursive: true })
      writeFileSync(join(walletDir, 'wallet_manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest))
      return dataDir
    }

    test('a new wallet does not reuse its vanilla address, as in rgb-lib', async () => {
      expect(await open({})).toBe(false)
      expect(await open({ reuseAddress: true })).toBe(true)
      expect(await open({ reuseAddress: false })).toBe(false)
    })

    test('an existing wallet keeps the setting it was created with', async () => {
      expect(await open({}, await existing({ version: 1, address_reuse_vanilla: true }))).toBe(true)
      expect(await open({}, await existing({ version: 1, address_reuse_vanilla: false }))).toBe(false)
      // rgb-lib reads a manifest without the field as false
      expect(await open({}, await existing({ version: 1 }))).toBe(false)
      // an unreadable manifest is left to rgb-lib
      expect(await open({}, await existing('not json'))).toBe(false)
    })

    test('an explicit reuseAddress is passed as is, for rgb-lib to check against the wallet', async () => {
      const dataDir = await existing({ version: 1, address_reuse_vanilla: true })
      expect(await open({ reuseAddress: false }, dataDir)).toBe(false)
    })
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
      expect(await open({ network: 'regtest', ...ENDPOINTS })).toMatchObject({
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
    const m = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir: mkdtempSync(join(tmpdir(), 'wdk-rgb-')), evmChains, ...ENDPOINTS })
    const account = await m.getAccount()
    fake.wallets.at(-1).results.getBtcBalance = { vanilla: { settled: 0n } }
    await account.getBalance()
    // rgb-lib takes the lock bounds as BigInt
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
      const m = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir: dir(), evmChains, ...ENDPOINTS })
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

  test('getAccount during a file restore waits for it and returns the restored account', async () => {
    const restoredAtOpen = []
    fake.onOpen = () => restoredAtOpen.push(fake.restored.length)
    const restoring = manager.restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' })
    const opening = manager.getAccount()
    const [account, other] = await Promise.all([restoring, opening])
    expect(other).toBe(account)
    // the wallet is opened once, after the restore
    expect(restoredAtOpen).toEqual([1])
    await expect(manager.restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' })).rejects.toThrow(/already open/)
  })

  test('getAccount during a failed file restore gets its error, and opens the wallet afterwards', async () => {
    fake.onRestore = () => { throw rgbLibError('WrongPassword', 'The password is wrong') }
    const restoring = manager.restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' })
    const opening = manager.getAccount()
    await expect(restoring).rejects.toMatchObject({ code: 'WrongPassword' })
    await expect(opening).rejects.toMatchObject({ code: 'WrongPassword' })
    expect(fake.wallets).toHaveLength(0)
    expect(await manager.getAccount()).toBeDefined()
  })

  test('getAccount fails, and can be retried, while another wallet manager has the wallet open', async () => {
    const other = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS })
    const account = await other.getAccount()
    await expect(manager.getAccount()).rejects.toMatchObject({ code: 'WalletAlreadyOpen' })
    other.dispose()
    await account._closing
    expect(await manager.getAccount()).toBeDefined()
  })

  test('the package maps #rgb-lib to the napi bindings of each runtime', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(pkg.imports['#rgb-lib']).toEqual({ bare: 'rgb-lib-bare', default: 'rgb-lib' })
    for (const name of ['rgb-lib-bare', 'rgb-lib']) {
      expect(pkg.peerDependenciesMeta[name]).toEqual({ optional: true })
    }
  })

  test('dispose frees the wallet and erases the key and the seed', async () => {
    const account = await manager.getAccount()
    const seed = manager.seed
    const closed = manager.dispose()
    expect(account.keyPair.privateKey).toBeNull()
    expect(seed.every(byte => byte === 0)).toBe(true)
    expect(manager.seed).toBeUndefined()
    expect(fake.wallets[0].closed).toBe(false)
    await expect(closed).resolves.toBeUndefined()
    expect(fake.wallets[0].closed).toBe(true)
    await expect(manager.dispose()).resolves.toBeUndefined()
  })

  test('dispose leaves a seed buffer owned by the caller intact', async () => {
    const shared = Uint8Array.from(manager.seed)
    const copy = Uint8Array.from(shared)
    const first = new WalletManagerRgb(shared, { network: 'regtest', dataDir, ...ENDPOINTS })
    const second = new WalletManagerRgb(shared, { network: 'regtest', dataDir: mkdtempSync(join(tmpdir(), 'wdk-rgb-')), ...ENDPOINTS })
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
