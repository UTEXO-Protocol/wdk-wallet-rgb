import { afterEach, beforeEach, describe, expect, test } from '@jest/globals'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { p2wpkh } from '@scure/btc-signer'
import { HDKey } from '@scure/bip32'
import { join } from 'path'
import { AssertionError, DisposalError, MaximumFeeExceededError, NoSuchElementError, UnsupportedOperationError, ValueError } from '@tetherto/wdk-wallet'
import { fake } from './__mocks__/rgb-lib-bare.js'
import WalletManagerRgb, { WalletAccountReadOnlyRgb } from '../index.js'
import { buildPsbt, ENDPOINTS, isFinalized, MNEMONIC, RECIPIENT, RECIPIENT_SCRIPT, witnessRecipientId } from './helpers.js'

const COMMITMENT = Uint8Array.from([0x6a, 0x20, ...new Array(32).fill(9)])

describe('WalletAccountRgb', () => {
  let manager
  let account
  let wallet
  let seed

  beforeEach(async () => {
    fake.reset()
    const dataDir = mkdtempSync(join(tmpdir(), 'wdk-rgb-'))
    manager = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS, transferMaxFee: 5000, transactionMaxFee: 4000 })
    seed = manager.seed
    account = await manager.getAccount()
    wallet = fake.wallets[0]
    wallet.results.getAddress = 'bcrt1paddress'
    wallet.results.getFeeEstimation = 1.5
  })

  afterEach(() => manager.dispose())

  test('path and key pair are the BIP-86 message key', () => {
    expect(account.index).toBe(0)
    expect(account.path).toBe("m/86'/1'/0'/0/0")
    expect(account.keyPair.publicKey).toHaveLength(33)
    expect(account.keyPair.privateKey).toHaveLength(32)
  })

  test('getAddress returns what rgb-lib returns, on every call', async () => {
    let next = 0
    wallet.results.getAddress = () => `bcrt1paddress${next++}`
    expect(await account.getAddress()).toBe('bcrt1paddress0')
    expect(await account.getAddress()).toBe('bcrt1paddress1')
    expect(wallet.calls.filter(c => c[0] === 'getAddress')).toHaveLength(2)
  })

  test('the wallet reuses its vanilla address by default', () => {
    expect(wallet.walletData.addressReuseVanilla).toBe(true)
  })

  test('sign and verify with BIP-322', async () => {
    const signature = await account.sign('hello')
    expect(signature).toMatch(/^smp/)
    expect(await account.verify('hello', signature)).toBe(true)
    expect(await account.verify('hello!', signature)).toBe(false)
    const readOnly = await account.toReadOnlyAccount()
    expect(await readOnly.verify('hello', signature)).toBe(true)
  })

  test('signTransaction is not offered', async () => {
    await expect(account.signTransaction({})).rejects.toThrow(UnsupportedOperationError)
  })

  test('balances are bigints', async () => {
    wallet.results.getBtcBalance = { vanilla: { settled: 1500n, future: 0n, spendable: 1500n }, colored: { settled: 0n } }
    wallet.results.getAssetBalance = { settled: 42n, future: 42n, spendable: 42n }
    expect(await account.getBalance()).toBe(1500n)
    expect(await account.getTokenBalance('rgb:asset')).toBe(42n)
  })

  test('getTransaction normalizes the receipt', async () => {
    wallet.results.listTransactions = [
      { txid: 'a', fee: 200n, confirmationTime: { height: 120n, timestamp: 1n } },
      { txid: 'b', fee: 300n, confirmationTime: null }
    ]
    expect(await account.getTransaction('a')).toEqual({ hash: 'a', finality: 'confirmed', success: true, block: 120, fee: 200n })
    expect(await account.getTransaction('b')).toEqual({ hash: 'b', finality: 'pending', fee: 300n })
    await expect(account.getTransaction('c')).rejects.toThrow(NoSuchElementError)
  })

  describe('sendTransaction', () => {
    const psbtFor = amount => buildPsbt(seed, {
      inputs: [{ coin: 1, index: 3, amount: 100_000n }],
      outputs: [{ script: RECIPIENT_SCRIPT, amount }, { coin: 1, index: 4, amount: 99_000n - amount }]
    })

    test('signs the reviewed payment and broadcasts it', async () => {
      wallet.results.sendBtcBegin = psbtFor(30_000n)
      wallet.results.sendBtcEnd = (online, signed) => {
        expect(isFinalized(signed)).toBe(true)
        return 'txid1'
      }
      expect(await account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })).toEqual({ hash: 'txid1', fee: 1000n })
      const begin = wallet.calls.find(c => c[0] === 'sendBtcBegin')
      expect(begin.slice(2)).toEqual([RECIPIENT, 30_000n, 2n, false, true])
    })

    test('refuses a PSBT that pays a different amount', async () => {
      wallet.results.sendBtcBegin = psbtFor(31_000n)
      await expect(account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })).rejects.toThrow(/differs|missing/)
      expect(wallet.calls.some(c => c[0] === 'sendBtcEnd')).toBe(false)
    })

    test('refuses before signing when the fee reaches transactionMaxFee', async () => {
      wallet.results.sendBtcBegin = buildPsbt(seed, {
        inputs: [{ coin: 1, index: 3, amount: 100_000n }],
        outputs: [{ script: RECIPIENT_SCRIPT, amount: 30_000n }, { coin: 1, index: 4, amount: 65_000n }]
      })
      await expect(account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })).rejects.toThrow(MaximumFeeExceededError)
      expect(wallet.calls.some(c => c[0] === 'sendBtcEnd')).toBe(false)
    })

    test('rejects an address of another network', async () => {
      await expect(account.sendTransaction({ to: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', value: 1000 })).rejects.toThrow(ValueError)
    })
  })

  describe('transfer', () => {
    const invoice = 'rgb:invoice'
    const rgbPsbt = fee => buildPsbt(seed, {
      inputs: [{ coin: 827167, index: 0, amount: 1000n }, { coin: 1, index: 3, amount: 10_000n }],
      outputs: [{ script: COMMITMENT, amount: 0n }, { coin: 827167, index: 1, amount: 1000n }, { coin: 1, index: 4, amount: 10_000n - fee }]
    })

    beforeEach(() => {
      fake.invoices[invoice] = {
        recipientId: 'bcrt:utxob:abc',
        assetId: 'rgb:asset',
        network: 'Regtest',
        transportEndpoints: ['rpc://127.0.0.1:3000/json-rpc'],
        publicKey: 'ab'.repeat(32),
        encryption: 'Optional',
        expirationTimestamp: 2_000_000_000n
      }
    })

    test('builds the recipient from the invoice, signs and ends', async () => {
      wallet.results.sendBegin = { psbt: rgbPsbt(800n), batchTransferIdx: 7n, details: {} }
      wallet.results.sendEnd = (online, signed) => {
        expect(isFinalized(signed)).toBe(true)
        return { txid: 'txid2', batchTransferIdx: 7n }
      }
      const result = await account.transfer({ token: 'rgb:asset', recipient: invoice, amount: 10, feeRate: 3 })
      expect(result).toEqual({ hash: 'txid2', fee: 800n, batchTransferIdx: 7 })
      const [, , recipientMap, donation, feeRate, minConf] = wallet.calls.find(c => c[0] === 'sendBegin')
      expect(recipientMap['rgb:asset'][0]).toMatchObject({
        recipientId: 'bcrt:utxob:abc',
        witnessData: null,
        assignment: { Fungible: 10n },
        publicKey: 'ab'.repeat(32),
        encryption: 'Optional'
      })
      expect([donation, feeRate, minConf]).toEqual([false, 3n, 1n])
    })

    test('fails the transfer when the fee reaches transferMaxFee', async () => {
      wallet.results.sendBegin = { psbt: rgbPsbt(6000n), batchTransferIdx: 8n, details: {} }
      await expect(account.transfer({ token: 'rgb:asset', recipient: invoice, amount: 10, feeRate: 3 }))
        .rejects.toThrow(MaximumFeeExceededError)
      expect(wallet.calls.find(c => c[0] === 'failTransfers').slice(2)).toEqual([8n, false, false])
      expect(wallet.calls.some(c => c[0] === 'sendEnd')).toBe(false)
    })

    test('attaches a failed cleanup to the original error', async () => {
      wallet.results.sendBegin = { psbt: rgbPsbt(6000n), batchTransferIdx: 8n, details: {} }
      wallet.results.failTransfers = new Error('RgbLib(Proxy)')
      const error = await account.transfer({ token: 'rgb:asset', recipient: invoice, amount: 10, feeRate: 3 }).catch(e => e)
      expect(error).toBeInstanceOf(MaximumFeeExceededError)
      expect(error.cleanupError.message).toBe('RgbLib(Proxy)')
    })

    describe('witness invoice', () => {
      const witnessInvoice = 'rgb:witness'
      const OTHER_SCRIPT = p2wpkh(HDKey.fromMasterSeed(new Uint8Array(32).fill(8)).derive("m/84'/1'/0'/0/0").publicKey).script
      const witnessPsbt = script => buildPsbt(seed, {
        inputs: [{ coin: 827167, index: 0, amount: 1000n }, { coin: 1, index: 3, amount: 10_000n }],
        outputs: [
          { script: COMMITMENT, amount: 0n },
          { script, amount: 1000n },
          { coin: 827167, index: 1, amount: 1000n },
          { coin: 1, index: 4, amount: 7_500n }
        ]
      })

      beforeEach(() => {
        fake.invoices[witnessInvoice] = { ...fake.invoices[invoice], recipientId: witnessRecipientId(RECIPIENT_SCRIPT) }
      })

      test('approves the output paying the script decoded from the invoice', async () => {
        wallet.results.sendBegin = { psbt: witnessPsbt(RECIPIENT_SCRIPT), batchTransferIdx: 9n, details: {} }
        wallet.results.sendEnd = (online, signed) => {
          expect(isFinalized(signed)).toBe(true)
          return { txid: 'txid3', batchTransferIdx: 9n }
        }
        const result = await account.transfer({ token: 'rgb:asset', recipient: witnessInvoice, amount: 10, feeRate: 3 })
        expect(result).toEqual({ hash: 'txid3', fee: 1500n, batchTransferIdx: 9 })
        const [, , recipientMap] = wallet.calls.find(c => c[0] === 'sendBegin')
        expect(recipientMap['rgb:asset'][0].witnessData).toEqual({ amountSat: 1000n, blinding: null })
      })

      test('refuses a PSBT that pays the witness amount to another script', async () => {
        wallet.results.sendBegin = { psbt: witnessPsbt(OTHER_SCRIPT), batchTransferIdx: 10n, details: {} }
        await expect(account.transfer({ token: 'rgb:asset', recipient: witnessInvoice, amount: 10, feeRate: 3 }))
          .rejects.toThrow(AssertionError)
        expect(wallet.calls.find(c => c[0] === 'failTransfers').slice(2)).toEqual([10n, false, false])
        expect(wallet.calls.some(c => c[0] === 'sendEnd')).toBe(false)
      })

      test('refuses an invoice whose witness recipient ID is corrupt', async () => {
        fake.invoices[witnessInvoice].recipientId = fake.invoices[witnessInvoice].recipientId.slice(0, -1) + 'A'
        await expect(account.transfer({ token: 'rgb:asset', recipient: witnessInvoice, amount: 10 }))
          .rejects.toThrow(/invalid witness recipient id/)
        expect(wallet.calls.some(c => c[0] === 'sendBegin')).toBe(false)
      })
    })

    test('checks network and asset of the invoice', async () => {
      await expect(account.transfer({ token: 'rgb:other', recipient: invoice, amount: 1 })).rejects.toThrow(ValueError)
      fake.invoices[invoice].network = 'Mainnet'
      await expect(account.transfer({ token: 'rgb:asset', recipient: invoice, amount: 1 })).rejects.toThrow(/Mainnet/)
    })
  })

  test('createUtxos signs only colorable outputs of the requested size', async () => {
    wallet.results.createUtxosBegin = buildPsbt(seed, {
      inputs: [{ coin: 1, index: 3, amount: 50_000n }],
      outputs: [
        { coin: 827167, index: 0, amount: 1000n },
        { coin: 827167, index: 1, amount: 1000n },
        { coin: 1, index: 5, amount: 47_500n }
      ]
    })
    wallet.results.createUtxosEnd = 2n
    expect(await account.createUtxos({ num: 5, size: 1000, feeRate: 1 })).toMatchObject({ count: 2, fee: 500n })
    const begin = wallet.calls.find(c => c[0] === 'createUtxosBegin')
    expect(begin.slice(2)).toEqual([false, 5n, 1000n, 1n, false, true])
  })

  test('receiveAsset passes integers as BigInt and every optional argument as null', async () => {
    wallet.results.blindReceive = { invoice: 'rgb:blind' }
    wallet.results.witnessReceive = { invoice: 'rgb:witness' }
    await account.receiveAsset({ assetId: 'rgb:asset', amount: 25, minConfirmations: 2 })
    const blind = wallet.calls.find(c => c[0] === 'blindReceive')
    expect(blind[2]).toBe('rgb:asset')
    expect(blind.slice(3, 5)).toEqual([{ Fungible: 25n }, 'Exact'])
    expect(typeof blind[5]).toBe('bigint')
    expect(blind[6]).toHaveLength(1)
    expect(blind.slice(7)).toEqual([2n, null, null])
    await account.receiveAsset({ witness: true, transportEndpoints: [] })
    const witness = wallet.calls.find(c => c[0] === 'witnessReceive')
    expect(witness[1]).toBe(null)
    expect(witness.slice(2, 5)).toEqual([null, 'Any', 'Whatever'])
    expect(witness.slice(6)).toEqual([[], 1n, null, null, null])
  })

  test('integer options must be integers', async () => {
    await expect(account.receiveAsset({ amount: 1.5 })).rejects.toThrow(ValueError)
    await expect(account.createUtxos({ size: 999.5, feeRate: 1 })).rejects.toThrow(ValueError)
    await expect(account.burn({ assetId: 'rgb:asset', amount: '1e3', feeRate: 1 })).rejects.toThrow(ValueError)
    expect(() => account.issueAssetNia({ ticker: 'T', name: 'T', precision: 0, amounts: [0.5] })).toThrow(ValueError)
  })

  test('issuance and burn pass BigInt to rgb-lib', async () => {
    wallet.results.issueAssetNIA = { assetId: 'rgb:new' }
    account.issueAssetNia({ ticker: 'T', name: 'Token', precision: 2, amounts: [100, 2n ** 64n - 1n] })
    expect(wallet.calls.find(c => c[0] === 'issueAssetNIA').slice(1)).toEqual(['T', 'Token', 2n, [100n, 2n ** 64n - 1n]])
    wallet.results.issueAssetIFA = { assetId: 'rgb:ifa' }
    account.issueAssetIfa({ ticker: 'I', name: 'Ifa', precision: 0, amounts: [10], inflationAmounts: [5] })
    expect(wallet.calls.find(c => c[0] === 'issueAssetIFA').slice(1))
      .toEqual(['I', 'Ifa', 0n, [10n], [5n], null, false, null, false])
    wallet.results.burnBegin = new Error('RgbLib(UnsupportedBurn)')
    await expect(account.burn({ assetId: 'rgb:asset', amount: 7, reason: 'ab'.repeat(32), feeRate: 2 })).rejects.toThrow(/UnsupportedBurn/)
    expect(wallet.calls.find(c => c[0] === 'burnBegin').slice(2)).toEqual(['rgb:asset', 7n, 'ab'.repeat(32), 2n, 1n, false])
  })

  test('sync passes a vanilla lookback as BigInt and leaves the caller\'s options as they are', async () => {
    for (const lookback of [20, 20n, '20']) {
      const options = { keychain: { Vanilla: { lookback } }, strategy: 'FullSync' }
      account.sync(options)
      expect(wallet.calls.at(-1)[2]).toEqual({ keychain: { Vanilla: { lookback: 20n } }, strategy: 'FullSync' })
      expect(options.keychain.Vanilla.lookback).toBe(lookback)
    }
    account.sync({ keychain: 'Colored', strategy: 'FastSync' })
    expect(wallet.calls.at(-1)[2]).toEqual({ keychain: 'Colored', strategy: 'FastSync' })
    expect(() => account.sync({ keychain: { Vanilla: { lookback: 1.5 } }, strategy: 'FullSync' })).toThrow(ValueError)
  })

  test('createUtxos takes the number of utxos as number, bigint or string, between 1 and 255', async () => {
    wallet.results.createUtxosBegin = new Error('RgbLib(InsufficientBitcoins)')
    for (const num of [5, 5n, '5']) {
      await expect(account.createUtxos({ num, size: 1000n, feeRate: 1 })).rejects.toThrow(/InsufficientBitcoins/)
      expect(wallet.calls.at(-1).slice(2, 4)).toEqual([false, 5n])
    }
    for (const num of [0, 256n, 1.5, 'five']) {
      await expect(account.createUtxos({ num, feeRate: 1 })).rejects.toThrow(ValueError)
    }
  })

  test('burn refuses a reason that is not 32 bytes in hex', async () => {
    await expect(account.burn({ assetId: 'rgb:asset', amount: 1, reason: 'not hex' })).rejects.toThrow(ValueError)
    await expect(account.burn({ assetId: 'rgb:asset', amount: 1, reason: 'ab'.repeat(31) })).rejects.toThrow(ValueError)
    expect(wallet.calls.some(c => c[0] === 'burnBegin')).toBe(false)
  })

  test('a disposed account refuses to work', async () => {
    account.dispose()
    await expect(account.sign('hello')).rejects.toThrow(DisposalError)
    await expect(account.getBalance()).rejects.toThrow(DisposalError)
  })

  test('toReadOnlyAccount shares the wallet', async () => {
    const readOnly = await account.toReadOnlyAccount()
    expect(readOnly).toBeInstanceOf(WalletAccountReadOnlyRgb)
    expect(fake.wallets).toHaveLength(1)
    expect(wallet.calls.some(c => c[0] === 'getAddress')).toBe(false)
    expect(await readOnly.getAddress()).toBe('bcrt1paddress')
    readOnly.dispose()
    expect(wallet.dropped).toBe(false)
  })
})
