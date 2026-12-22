import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'
import { tmpdir } from 'os'
import { p2wpkh } from '@scure/btc-signer'
import { HDKey } from '@scure/bip32'
import { join } from 'path'
import { AssertionError, DisposalError, MaximumFeeExceededError, NoSuchElementError, ValueError } from '@tetherto/wdk-wallet'
import { base58, hex } from '@scure/base'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs'
import { fake, rgbLibError } from './__mocks__/rgb-lib.js'
import WalletManagerRgb, { getPsbtTxid, WalletAccountReadOnlyRgb, WalletAccountRgb } from '../index.js'
import { buildPsbt, ENDPOINTS, isFinalized, MNEMONIC, RECIPIENT, RECIPIENT_SCRIPT, witnessRecipientId } from './helpers.js'

const COMMITMENT = Uint8Array.from([0x6a, 0x20, ...new Array(32).fill(9)])

describe('WalletAccountRgb', () => {
  let manager
  let account
  let wallet
  let seed
  let dataDir

  beforeEach(async () => {
    fake.reset()
    dataDir = mkdtempSync(join(tmpdir(), 'wdk-rgb-'))
    manager = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS, transferMaxFee: 5000, transactionMaxFee: 4000 })
    seed = manager.seed
    account = await manager.getAccount()
    wallet = fake.wallets[0]
    wallet.results.getAddress = 'bcrt1paddress'
    wallet.results.getFeeEstimation = 1.5
  })

  afterEach(() => manager.dispose())

  test('invalid fee configuration is rejected before opening a native wallet', () => {
    const count = fake.wallets.length
    for (const maxFeeSats of [1.5, 'bad', -1]) {
      expect(() => new WalletAccountRgb(seed, { network: 'regtest', dataDir, ...ENDPOINTS, maxFeeSats }))
        .toThrow(ValueError)
    }
    expect(fake.wallets).toHaveLength(count)
  })

  test('constructor failure opens no native wallet and destroys the signer', () => {
    let failedAccount
    const originalDispose = WalletAccountRgb.prototype.dispose
    const dispose = jest.spyOn(WalletAccountRgb.prototype, 'dispose').mockImplementationOnce(function () {
      failedAccount = this
      return originalDispose.call(this)
    })
    const accountKey = jest.spyOn(WalletAccountRgb, '_accountKey').mockImplementationOnce(() => {
      throw new Error('key derivation failed')
    })
    const copy = Uint8Array.from(seed)
    try {
      const count = fake.wallets.length
      expect(() => new WalletAccountRgb(seed, { network: 'regtest', dataDir, ...ENDPOINTS }))
        .toThrow('key derivation failed')
      expect(fake.wallets).toHaveLength(count)
      expect(failedAccount._signer).toBe(null)
      expect(seed).toEqual(copy)
    } finally {
      accountKey.mockRestore()
      dispose.mockRestore()
    }
  })

  test('a seed derived from a phrase is wiped after construction, also on failure', () => {
    const original = WalletAccountRgb._accountKey
    for (const fail of [false, true]) {
      let derived
      const accountKey = jest.spyOn(WalletAccountRgb, '_accountKey').mockImplementationOnce((seed, coin) => {
        derived = seed
        if (fail) throw new Error('key derivation failed')
        return original(seed, coin)
      })
      try {
        const create = () => new WalletAccountRgb(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS })
        if (fail) expect(create).toThrow('key derivation failed')
        else create().dispose()
        expect(derived).toHaveLength(64)
        expect(derived.every(byte => byte === 0)).toBe(true)
      } finally {
        accountKey.mockRestore()
      }
    }
  })

  test('sendEnd propagates cancellation and retryable errors without automatically failing the batch', async () => {
    for (const code of ['SendCancelled', 'Proxy']) {
      const error = rgbLibError(code)
      wallet.results.sendEnd = error
      await expect(account.sendEnd({ signedPsbt: 'signed' })).rejects.toBe(error)
    }
    expect(wallet.calls.some(c => c[0] === 'failTransfers')).toBe(false)
  })

  test('path and key pair are the BIP-86 message key', () => {
    expect(account.index).toBe(0)
    expect(account.path).toBe("m/86'/1'/0'/0/0")
    expect(account.keyPair.publicKey).toHaveLength(33)
    expect(account.keyPair.privateKey).toHaveLength(32)
  })

  test('key pair carries the identity as bytes, as in 2.x', () => {
    const { accountXpubVanilla, accountXpubColored, masterFingerprint } = account.keyPair
    expect(accountXpubVanilla).toBeInstanceOf(Uint8Array)
    expect(masterFingerprint).toHaveLength(4)
    expect(fake.wallets[0].keys).toMatchObject({
      accountXpubVanilla: base58.encode(accountXpubVanilla),
      accountXpubColored: base58.encode(accountXpubColored),
      masterFingerprint: hex.encode(masterFingerprint)
    })
    expect(base58.encode(accountXpubVanilla)).toMatch(/^tpub/)
    expect(account.coloredPath).toBe("m/86'/827167'/0'")
  })

  test('getAddress returns what rgb-lib returns, on every call', async () => {
    let next = 0
    wallet.results.getAddress = () => `bcrt1paddress${next++}`
    expect(await account.getAddress()).toBe('bcrt1paddress0')
    expect(await account.getAddress()).toBe('bcrt1paddress1')
    expect(wallet.calls.filter(c => c[0] === 'getAddress')).toHaveLength(2)
  })

  test('the wallet does not reuse its vanilla address by default, as in rgb-lib', () => {
    expect(wallet.walletData.addressReuseVanilla).toBe(false)
  })

  test('sign and verify with BIP-322', async () => {
    const signature = await account.sign('hello')
    expect(signature).toMatch(/^smp/)
    expect(await account.verify('hello', signature)).toBe(true)
    expect(await account.verify('hello!', signature)).toBe(false)
    const readOnly = await account.toReadOnlyAccount()
    expect(await readOnly.verify('hello', signature)).toBe(true)
  })


  test('balances are bigints', async () => {
    wallet.results.getBtcBalance = { vanilla: { settled: 1500n, future: 0n, spendable: 1500n }, colored: { settled: 0n } }
    wallet.results.getAssetBalance = { settled: 42n, future: 42n, spendable: 42n }
    expect(await account.getBalance()).toBe(1500n)
    expect(await account.getTokenBalance('rgb:asset')).toBe(42n)
  })

  describe('skipSync', () => {
    const last = name => wallet.calls.filter(c => c[0] === name).at(-1)

    beforeEach(() => {
      wallet.results.getBtcBalance = { vanilla: { settled: 7n } }
      wallet.results.listTransactions = [{ txid: 'a' }]
      wallet.results.listUnspents = []
      wallet.results.refresh = {}
      wallet.results.failTransfers = false
    })

    test('reads sync with the indexer by default, as in rgb-lib', async () => {
      await account.getBalance()
      expect(last('getBtcBalance').slice(1)).toEqual([{ id: 1n }, false])
      await account.getTransactionReceipt('a')
      await account.listTransactions()
      expect(wallet.calls.filter(c => c[0] === 'listTransactions').map(c => c.slice(1)))
        .toEqual([[{ id: 1n }, false], [{ id: 1n }, false]])
      await account.listUnspents(true)
      expect(last('listUnspents').slice(1)).toEqual([{ id: 1n }, true, false])
      await account.registerWallet()
      expect(last('getBtcBalance').slice(1)).toEqual([{ id: 1n }, false])
      await account.refresh('rgb:asset')
      expect(last('refresh').slice(1)).toEqual([{ id: 1n }, 'rgb:asset', [], false])
      await account.failTransfers({ batchTransferIdx: 3 })
      expect(last('failTransfers').slice(1)).toEqual([{ id: 1n }, 3n, false, false])
    })

    test('reads with skipSync read the database without going online', async () => {
      expect(await account.getBalance({ skipSync: true })).toBe(7n)
      expect(last('getBtcBalance').slice(1)).toEqual([null, true])
      expect(await account.getTransactionReceipt('a', { skipSync: true })).toEqual({ txid: 'a' })
      expect(await account.listTransactions({ skipSync: true })).toEqual([{ txid: 'a' }])
      expect(last('listTransactions').slice(1)).toEqual([null, true])
      await account.listUnspents(false, { skipSync: true })
      expect(last('listUnspents').slice(1)).toEqual([null, false, true])
      expect((await account.registerWallet({ skipSync: true })).btcBalance).toEqual({ vanilla: { settled: 7n } })
      expect(last('getBtcBalance').slice(1)).toEqual([null, true])
      expect(wallet.calls.some(c => c[0] === 'goOnline')).toBe(false)
    })

    test('refresh and failTransfers pass skipSync, still online', async () => {
      await account.refresh(undefined, { skipSync: true })
      expect(last('refresh').slice(1)).toEqual([{ id: 1n }, null, [], true])
      await account.failTransfers({ batchTransferIdx: 3, skipSync: true })
      expect(last('failTransfers').slice(1)).toEqual([{ id: 1n }, 3n, false, true])
    })

    test('bitcoin sends and utxo creation pass skipSync to rgb-lib', async () => {
      wallet.results.sendBtcBegin = new Error('stop')
      wallet.results.createUtxosBegin = new Error('stop')
      // (skipSync, dryRun): only the quote is a dry run, as rgb-lib ends only an operation it saved
      await expect(account.quoteSendTransaction({ to: RECIPIENT, value: 1000, feeRate: 1, skipSync: true })).rejects.toThrow('stop')
      expect(last('sendBtcBegin').slice(5)).toEqual([true, true])
      await expect(account.sendTransaction({ to: RECIPIENT, value: 1000, feeRate: 1, skipSync: true })).rejects.toThrow('stop')
      expect(last('sendBtcBegin').slice(5)).toEqual([true, false])
      await expect(account.sendBtcBegin({ to: RECIPIENT, value: 1000, feeRate: 1, skipSync: true })).rejects.toThrow('stop')
      expect(last('sendBtcBegin').slice(5)).toEqual([true, false])
      await expect(account.createUtxos({ feeRate: 1, skipSync: true })).rejects.toThrow('stop')
      expect(last('createUtxosBegin').slice(6)).toEqual([true, false])
      await expect(account.createUtxosBegin({ feeRate: 1 })).rejects.toThrow('stop')
      expect(last('createUtxosBegin').slice(6)).toEqual([false, false])
    })

    test('a non-boolean skipSync is refused', async () => {
      await expect(account.getBalance({ skipSync: 'yes' })).rejects.toThrow(ValueError)
      await expect(account.listTransactions({ skipSync: 1 })).rejects.toThrow(ValueError)
      await expect(account.refresh(null, { skipSync: 'false' })).rejects.toThrow(ValueError)
      await expect(account.listUnspents(false, { skipSync: null })).rejects.toThrow(ValueError)
      await expect(account.failTransfers({ skipSync: 'true' })).rejects.toThrow(ValueError)
      await expect(account.sendBtcBegin({ to: RECIPIENT, value: 1000, feeRate: 1, skipSync: 1 })).rejects.toThrow(ValueError)
      await expect(account.createUtxos({ feeRate: 1, skipSync: 0 })).rejects.toThrow(ValueError)
      // refused before going online
      expect(wallet.calls.some(c => ['goOnline', 'getBtcBalance', 'listTransactions', 'listUnspents', 'refresh',
        'failTransfers', 'sendBtcBegin', 'createUtxosBegin'].includes(c[0]))).toBe(false)
    })

    test('the read-only account takes skipSync too', async () => {
      const readOnly = await account.toReadOnlyAccount()
      expect(await readOnly.getBalance({ skipSync: true })).toBe(7n)
      expect(last('getBtcBalance').slice(1)).toEqual([null, true])
    })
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
      expect(begin.slice(2)).toEqual([RECIPIENT, 30_000n, 2n, false, false])
    })

    test('refuses a PSBT that pays a different amount', async () => {
      wallet.results.sendBtcBegin = psbtFor(31_000n)
      await expect(account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })).rejects.toThrow(/differs|missing/)
      expect(wallet.calls.some(c => c[0] === 'sendBtcEnd')).toBe(false)
    })

    test('a refused PSBT releases the inputs its begin reserved', async () => {
      const psbt = psbtFor(31_000n)
      wallet.results.sendBtcBegin = psbt
      await expect(account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })).rejects.toThrow(/differs|missing/)
      expect(wallet.calls.filter(c => c[0] === 'abortPendingVanillaTx').map(c => c[1])).toEqual([getPsbtTxid(psbt)])

      wallet.results.abortPendingVanillaTx = rgbLibError('CannotAbortPendingVanillaTx')
      const error = await account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 }).catch(e => e)
      expect(error.message).toMatch(/differs|missing/)
      expect(error.cleanupError.code).toBe('CannotAbortPendingVanillaTx')
    })

    test('a refused end keeps the reservation and gives the txid', async () => {
      const psbt = psbtFor(30_000n)
      wallet.results.sendBtcBegin = psbt
      wallet.results.sendBtcEnd = rgbLibError('FailedBroadcast')
      const error = await account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 }).catch(e => e)
      expect(error.code).toBe('FailedBroadcast')
      expect(error.txid).toBe(getPsbtTxid(psbt))
      expect(error.endAttempted).toBe(true)
      expect(wallet.calls.some(c => c[0] === 'abortPendingVanillaTx')).toBe(false)
    })

    test('a dispose between begin and signing cleans up on the wallet the begin used', async () => {
      const psbt = psbtFor(30_000n)
      wallet.results.sendBtcBegin = () => {
        account.dispose()
        return psbt
      }
      await expect(account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })).rejects.toThrow()
      expect(wallet.calls.filter(c => c[0] === 'abortPendingVanillaTx').map(c => c[1])).toEqual([getPsbtTxid(psbt)])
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
      wallet.results.failTransfers = rgbLibError('Proxy', 'Proxy error')
      const error = await account.transfer({ token: 'rgb:asset', recipient: invoice, amount: 10, feeRate: 3 }).catch(e => e)
      expect(error).toBeInstanceOf(MaximumFeeExceededError)
      expect(error.cleanupError.code).toBe('Proxy')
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
    expect(begin.slice(2)).toEqual([false, 5n, 1000n, 1n, false, false])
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
    await expect(account.issueAssetNia({ ticker: 'T', name: 'T', precision: 0, amounts: [0.5] })).rejects.toThrow(ValueError)
  })

  test('issuance and burn pass BigInt to rgb-lib', async () => {
    wallet.results.issueAssetNia = { assetId: 'rgb:new' }
    expect(await account.issueAssetNia({ ticker: 'T', name: 'Token', precision: 2, amounts: [100, 2n ** 64n - 1n] }))
      .toEqual({ assetId: 'rgb:new' })
    expect(wallet.calls.find(c => c[0] === 'issueAssetNia').slice(1)).toEqual(['T', 'Token', 2n, [100n, 2n ** 64n - 1n]])
    wallet.results.issueAssetIfa = { assetId: 'rgb:ifa' }
    await account.issueAssetIfa({ ticker: 'I', name: 'Ifa', precision: 0, amounts: [10], inflationAmounts: [5] })
    expect(wallet.calls.find(c => c[0] === 'issueAssetIfa').slice(1))
      .toEqual(['I', 'Ifa', 0n, [10n], [5n], null, false, null, false])
    wallet.results.burnBegin = rgbLibError('UnsupportedBurn')
    await expect(account.burn({ assetId: 'rgb:asset', amount: 7, reason: 'ab'.repeat(32), feeRate: 2 })).rejects.toMatchObject({ code: 'UnsupportedBurn' })
    expect(wallet.calls.find(c => c[0] === 'burnBegin').slice(2)).toEqual(['rgb:asset', 7n, 'ab'.repeat(32), 2n, 1n, false])
  })

  test('sync passes a vanilla lookback as BigInt and leaves the caller\'s options as they are', async () => {
    for (const lookback of [20, 20n, '20']) {
      const options = { keychain: { Vanilla: { lookback } }, strategy: 'FullSync' }
      await account.sync(options)
      expect(wallet.calls.at(-1)[2]).toEqual({ keychain: { Vanilla: { lookback: 20n } }, strategy: 'FullSync' })
      expect(options.keychain.Vanilla.lookback).toBe(lookback)
    }
    await account.sync({ keychain: 'Colored', strategy: 'FastSync' })
    expect(wallet.calls.at(-1)[2]).toEqual({ keychain: 'Colored', strategy: 'FastSync' })
    await expect(account.sync({ keychain: { Vanilla: { lookback: 1.5 } }, strategy: 'FullSync' })).rejects.toThrow(ValueError)
  })

  test('createUtxos takes the number of utxos as number, bigint or string, between 1 and 255', async () => {
    wallet.results.createUtxosBegin = rgbLibError('InsufficientBitcoins')
    for (const num of [5, 5n, '5']) {
      await expect(account.createUtxos({ num, size: 1000n, feeRate: 1 })).rejects.toMatchObject({ code: 'InsufficientBitcoins' })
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

  test('the operations that build, sign and broadcast a psbt run one after the other', async () => {
    const psbt = buildPsbt(seed, {
      inputs: [{ coin: 1, index: 3, amount: 100_000n }],
      outputs: [{ script: RECIPIENT_SCRIPT, amount: 30_000n }, { coin: 1, index: 4, amount: 69_000n }]
    })
    wallet.results.sendBtcBegin = psbt
    let sent = 0
    wallet.results.sendBtcEnd = () => `txid${sent++}`
    const results = await Promise.all([
      account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 }),
      account.sendTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })
    ])
    expect(results.map(r => r.hash)).toEqual(['txid0', 'txid1'])
    expect(wallet.calls.map(c => c[0]).filter(name => name.startsWith('sendBtc')))
      .toEqual(['sendBtcBegin', 'sendBtcEnd', 'sendBtcBegin', 'sendBtcEnd'])
  })

  test('a wallet opened again right after dispose waits for rgb-lib to release it', async () => {
    account.dispose()
    const again = await WalletAccountRgb.at(seed, { network: 'regtest', dataDir, ...ENDPOINTS })
    expect(fake.wallets).toHaveLength(2)
    expect(fake.wallets[0].closed).toBe(true)
    await again.dispose()
  })

  test('dispose resolves once rgb-lib has closed the wallet, and a shared wallet stays open', async () => {
    const readOnly = await account.toReadOnlyAccount()
    await expect(readOnly.dispose()).resolves.toBeUndefined()
    expect(wallet.closed).toBe(false)
    const closed = account.dispose()
    expect(wallet.closed).toBe(false)
    await closed
    expect(wallet.closed).toBe(true)
    expect(account.dispose()).toBe(closed)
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
    expect(wallet.closed).toBe(false)
    expect(await account.getAddress()).toBe('bcrt1paddress')
  })

  describe('signTransaction and signPsbt', () => {
    const btcPsbt = (amount, fee = 1000n) => buildPsbt(seed, {
      inputs: [{ coin: 1, index: 3, amount: 100_000n }],
      outputs: [{ script: RECIPIENT_SCRIPT, amount }, { coin: 1, index: 4, amount: 100_000n - amount - fee }]
    })

    test('signTransaction signs without sending; sendTransaction and quoteSendTransaction take the result', async () => {
      wallet.results.sendBtcBegin = btcPsbt(30_000n)
      const signed = await account.signTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })
      expect(isFinalized(signed)).toBe(true)
      expect(wallet.calls.some(c => c[0] === 'sendBtcEnd')).toBe(false)
      expect(await account.quoteSendTransaction(signed)).toEqual({ fee: 1000n })
      wallet.results.sendBtcEnd = (online, psbt) => {
        expect(psbt).toBe(signed)
        return 'txid-signed'
      }
      expect(await account.sendTransaction(signed)).toEqual({ hash: 'txid-signed', fee: 1000n })
    })

    test('signTransaction checks transactionMaxFee', async () => {
      wallet.results.sendBtcBegin = btcPsbt(30_000n, 5000n)
      await expect(account.signTransaction({ to: RECIPIENT, value: 30_000, feeRate: 2 })).rejects.toThrow(MaximumFeeExceededError)
    })

    test('signPsbt signs the psbts the wallet builds', async () => {
      expect(isFinalized(await account.signPsbt(btcPsbt(30_000n)))).toBe(true)
      const utxos = buildPsbt(seed, {
        inputs: [{ coin: 1, index: 3, amount: 50_000n }],
        outputs: [{ coin: 827167, index: 0, amount: 1000n }, { coin: 827167, index: 1, amount: 1000n }, { coin: 1, index: 5, amount: 47_500n }]
      })
      expect(isFinalized(await account.signPsbt(utxos))).toBe(true)
      const rgb = buildPsbt(seed, {
        inputs: [{ coin: 827167, index: 0, amount: 1000n }, { coin: 1, index: 3, amount: 10_000n }],
        outputs: [{ script: COMMITMENT, amount: 0n }, { coin: 827167, index: 1, amount: 1000n }, { coin: 1, index: 4, amount: 9000n }]
      })
      expect(isFinalized(await account.signPsbt(rgb))).toBe(true)
    })

    test('signPsbt refuses what the wallet would not build', async () => {
      const twoPayments = buildPsbt(seed, {
        inputs: [{ coin: 1, index: 3, amount: 100_000n }],
        outputs: [{ script: RECIPIENT_SCRIPT, amount: 10_000n }, { script: RECIPIENT_SCRIPT, amount: 20_000n }]
      })
      await expect(account.signPsbt(twoPayments)).rejects.toThrow(ValueError)
      const spendsColored = buildPsbt(seed, {
        inputs: [{ coin: 827167, index: 0, amount: 50_000n }],
        outputs: [{ script: RECIPIENT_SCRIPT, amount: 49_000n }]
      })
      await expect(account.signPsbt(spendsColored)).rejects.toThrow(/colorable/)
      const overMaxFee = buildPsbt(seed, {
        inputs: [{ coin: 1, index: 3, amount: 3_000_000n }],
        outputs: [{ script: RECIPIENT_SCRIPT, amount: 1000n }]
      })
      await expect(account.signPsbt(overMaxFee)).rejects.toThrow(/fee/)
      await expect(account.signPsbt('not a psbt')).rejects.toThrow(ValueError)
    })
  })

  describe('psbts of the *Begin methods, inspectPsbt and signPsbt options', () => {
    const btcPsbt = (amount, fee = 1000n) => buildPsbt(seed, {
      inputs: [{ coin: 1, index: 3, amount: 100_000n }],
      outputs: [{ script: RECIPIENT_SCRIPT, amount }, { coin: 1, index: 4, amount: 100_000n - amount - fee }]
    })
    const burnPsbt = () => buildPsbt(seed, {
      inputs: [{ coin: 827167, index: 0, amount: 1000n }, { coin: 1, index: 3, amount: 10_000n }],
      outputs: [{ script: COMMITMENT, amount: 0n }, { coin: 827167, index: 1, amount: 1000n }, { coin: 1, index: 4, amount: 9000n }]
    })

    test('inspectPsbt returns the plan signPsbt signs', async () => {
      const psbt = btcPsbt(30_000n)
      const plan = await account.inspectPsbt(psbt)
      expect(plan).toMatchObject({ kind: 'btc-send', feeSats: '1000' })
      expect(plan.outputs.map(o => o.role)).toEqual(['approved', 'vanilla'])
      expect(plan.inputs).toHaveLength(1)
      expect(isFinalized(await account.signPsbt(psbt))).toBe(true)
    })

    test('a psbt from sendBtcBegin is checked against the requested payment', async () => {
      wallet.results.sendBtcBegin = btcPsbt(31_000n)
      const psbt = await account.sendBtcBegin({ address: RECIPIENT, amount: 30_000, feeRate: 1 })
      await expect(account.signPsbt(psbt)).rejects.toThrow(AssertionError)
    })

    test('approvedOutputs narrows the payment; the fee limits apply', async () => {
      const psbt = btcPsbt(30_000n)
      expect(isFinalized(await account.signPsbt(psbt, { approvedOutputs: [{ address: RECIPIENT, amount: 30_000 }] }))).toBe(true)
      await expect(account.signPsbt(psbt, { approvedOutputs: [{ address: RECIPIENT, amount: 29_000 }] })).rejects.toThrow(AssertionError)
      await expect(account.signPsbt(psbt, { approvedOutputs: [] })).rejects.toThrow(AssertionError)
      await expect(account.signPsbt(psbt, { approvedOutputs: [{ address: 'nope', amount: 1 }] })).rejects.toThrow(ValueError)
      await expect(account.signPsbt(psbt, { maxFee: 999 })).rejects.toThrow(MaximumFeeExceededError)
      await expect(account.signPsbt(btcPsbt(30_000n, 4001n))).rejects.toThrow(MaximumFeeExceededError)
      await expect(account.inspectPsbt(btcPsbt(30_000n, 4001n))).rejects.toThrow(MaximumFeeExceededError)
      await expect(account.signPsbt(burnPsbt(), { maxFee: 999 })).rejects.toThrow(MaximumFeeExceededError)
    })

    test('burnBegin, signPsbt, burnEnd', async () => {
      const psbt = burnPsbt()
      wallet.results.burnBegin = { psbt, batchTransferIdx: 4n }
      expect(await account.burnBegin({ assetId: 'rgb:asset', amount: 5, feeRate: 1 })).toEqual({ psbt, batchTransferIdx: 4 })
      expect((await account.inspectPsbt(psbt)).kind).toBe('rgb-burn')
      const signed = await account.signPsbt(psbt)
      wallet.results.burnEnd = { txid: 'txid-burn', batchTransferIdx: 4n, entropy: 1n }
      expect(await account.burnEnd({ signedPsbt: signed })).toEqual({ txid: 'txid-burn', batchTransferIdx: 4, entropy: 1n })
      expect(wallet.calls.find(c => c[0] === 'burnEnd')[2]).toBe(signed)
    })

    test('inflateBegin and inflateEnd', async () => {
      const psbt = burnPsbt()
      wallet.results.inflateBegin = { psbt, batchTransferIdx: 5n }
      expect(await account.inflateBegin({ assetId: 'rgb:ifa', amounts: [10], feeRate: 1 })).toEqual({ psbt, batchTransferIdx: 5 })
      expect(wallet.calls.find(c => c[0] === 'inflateBegin').slice(2)).toEqual(['rgb:ifa', [10n], 1n, 1n, false])
      wallet.results.inflateEnd = { txid: 'txid-inflate', batchTransferIdx: 5n, entropy: 2n }
      expect(await account.inflateEnd({ signedPsbt: await account.signPsbt(psbt) })).toMatchObject({ batchTransferIdx: 5 })
    })

    test('drainToBegin lets signPsbt spend colorable inputs only with destroyAssets', async () => {
      const drain = buildPsbt(seed, {
        inputs: [{ coin: 827167, index: 0, amount: 1000n }, { coin: 1, index: 3, amount: 10_000n }],
        outputs: [{ script: RECIPIENT_SCRIPT, amount: 10_000n }]
      })
      wallet.results.drainToBegin = drain
      await expect(account.drainToBegin({ address: RECIPIENT, feeRate: 1 })).rejects.toThrow(/destroyAssets/)
      expect(wallet.calls.filter(c => c[0] === 'abortPendingVanillaTx').map(c => c[1])).toEqual([getPsbtTxid(drain)])
      expect(wallet.calls.find(c => c[0] === 'drainToBegin').at(-1)).toBe(false)
      await expect(account.signPsbt(drain)).rejects.toThrow(/colorable/)
      expect(await account.drainToBegin({ address: RECIPIENT, destroyAssets: true, feeRate: 1 })).toBe(drain)
      const signed = await account.signPsbt(drain)
      expect(isFinalized(signed)).toBe(true)
      wallet.results.drainToEnd = 'txid-drain'
      expect(await account.drainToEnd({ signedPsbt: signed })).toBe('txid-drain')
    })

    test('listPendingVanillaTxs and abortPendingVanillaTx call rgb-lib', async () => {
      wallet.results.listPendingVanillaTxs = [{ txid: 'a', type: 'User' }]
      expect(await account.listPendingVanillaTxs()).toEqual([{ txid: 'a', type: 'User' }])
      expect(await account.abortPendingVanillaTx('a')).toBeUndefined()
      expect(wallet.calls.find(c => c[0] === 'abortPendingVanillaTx').slice(1)).toEqual(['a'])
    })

    test('importContract, exportContract and getReceivedMint call rgb-lib', async () => {
      await account.importContract({ contractPath: '/c.rgb' })
      expect(wallet.calls.at(-1)).toEqual(['importContract', '/c.rgb', []])
      wallet.results.exportContract = '/out/c.rgb'
      expect(await account.exportContract({ assetId: 'rgb:asset', destinationDir: '/out' })).toBe('/out/c.rgb')
      wallet.results.getReceivedMint = []
      expect(await account.getReceivedMint('utxob:abc')).toEqual([])
      expect(wallet.calls.at(-1)).toEqual(['getReceivedMint', 'utxob:abc'])
    })

    test('getConsignment reads the consignment of a transfer inside the data directory', async () => {
      const dir = join(dataDir, 'transfers', 'x')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, 'consignment_out')
      writeFileSync(file, Uint8Array.from([1, 2, 3]))
      wallet.results.listTransfers = [{ txid: 'aa', consignmentPath: file }, { txid: 'aa', consignmentPath: file }]
      expect(await account.getConsignmentPath('rgb:asset', 'aa')).toBe(realpathSync(file))
      expect(wallet.calls.at(-1).slice(1)).toEqual([{ Id: 'rgb:asset' }, { Txid: 'aa' }])
      expect(await account.getConsignment('rgb:asset', 'aa')).toBe('AQID')
      expect(await account.inspectConsignment({ assetId: 'rgb:asset', txid: 'aa' })).toEqual({ assetId: 'rgb:asset' })
      expect(fake.inspected.at(-1)).toEqual({ path: realpathSync(file), bundleFilter: { Witness: 'aa' } })
      await account.inspectConsignment({ consignmentPath: '/elsewhere.rgb' })
      expect(fake.inspected.at(-1)).toEqual({ path: '/elsewhere.rgb', bundleFilter: 'Terminals' })
      wallet.results.listTransfers = [{ txid: 'aa', consignmentPath: tmpdir() }]
      await expect(account.getConsignmentPath('rgb:asset', 'aa')).rejects.toThrow(ValueError)
      wallet.results.listTransfers = []
      await expect(account.getConsignment('rgb:asset', 'aa')).rejects.toThrow(NoSuchElementError)
    })
  })

  describe('2.x methods', () => {
    const invoice = 'rgb:invoice'

    beforeEach(() => {
      fake.invoices[invoice] = {
        recipientId: 'bcrt:utxob:abc',
        assetId: 'rgb:asset',
        network: 'Regtest',
        transportEndpoints: ['rpc://127.0.0.1:3000/json-rpc'],
        expirationTimestamp: 2_000_000_000n
      }
    })

    test('sendBegin builds the transfer psbt from the invoice; sendEnd finishes it', async () => {
      wallet.results.sendBegin = { psbt: 'psbt-begin', batchTransferIdx: 3n }
      expect(await account.sendBegin({ invoice, amount: 10, feeRate: 2, minConfirmations: 2 }))
        .toEqual({ psbt: 'psbt-begin', batchTransferIdx: 3 })
      const [, , recipientMap, donation, feeRate, minConf] = wallet.calls.find(c => c[0] === 'sendBegin')
      expect(recipientMap['rgb:asset'][0]).toMatchObject({ recipientId: 'bcrt:utxob:abc', assignment: { Fungible: 10n } })
      expect([donation, feeRate, minConf]).toEqual([false, 2n, 2n])
      wallet.results.sendEnd = { txid: 'txid-end', batchTransferIdx: 3n }
      expect(await account.sendEnd({ signedPsbt: 'signed' })).toEqual({ txid: 'txid-end', batchTransferIdx: 3 })
      expect(wallet.calls.find(c => c[0] === 'sendEnd')[2]).toBe('signed')
    })

    test('transfer takes the 2.x witnessData with a blinding', async () => {
      fake.invoices[invoice].recipientId = witnessRecipientId(RECIPIENT_SCRIPT)
      wallet.results.sendBegin = new Error('stop')
      await expect(account.transfer({ token: 'rgb:asset', recipient: invoice, amount: 1, feeRate: 1, witnessData: { amountSat: 1500, blinding: 77 } }))
        .rejects.toThrow('stop')
      const [, , recipientMap] = wallet.calls.find(c => c[0] === 'sendBegin')
      expect(recipientMap['rgb:asset'][0].witnessData).toEqual({ amountSat: 1500n, blinding: 77n })
    })

    test('sendBtcBegin, createUtxosBegin and their ends', async () => {
      wallet.results.sendBtcBegin = 'psbt-btc'
      expect(await account.sendBtcBegin({ address: RECIPIENT, amount: 5000, feeRate: 2 })).toBe('psbt-btc')
      expect(wallet.calls.find(c => c[0] === 'sendBtcBegin').slice(2)).toEqual([RECIPIENT, 5000n, 2n, false, false])
      wallet.results.sendBtcEnd = 'txid-btc'
      expect(await account.sendBtcEnd({ signedPsbt: 'signed' })).toBe('txid-btc')
      const utxos = buildPsbt(seed, {
        inputs: [{ coin: 1, index: 3, amount: 50_000n }],
        outputs: [{ coin: 827167, index: 0, amount: 2000n }, { coin: 1, index: 5, amount: 47_500n }]
      })
      wallet.results.createUtxosBegin = utxos
      expect(await account.createUtxosBegin({ upTo: true, num: 3, size: 2000, feeRate: 1 })).toBe(utxos)
      expect(wallet.calls.find(c => c[0] === 'createUtxosBegin').slice(2)).toEqual([true, 3n, 2000n, 1n, false, false])
      wallet.results.createUtxosEnd = 3n
      expect(await account.createUtxosEnd({ signedPsbt: 'signed' })).toBe(3)
    })

    test('reads: getTransfers pages, getTransferReceipt, decodeRGBInvoice, estimateFeeRate, registerWallet', async () => {
      wallet.results.listTransfers = [{ txid: 'a' }, { txid: 'b' }, { txid: 'c' }]
      expect(await account.getTransfers({ limit: 1, skip: 1 })).toEqual([{ txid: 'b' }])
      expect(await account.getTransferReceipt('c')).toEqual({ txid: 'c' })
      expect(await account.getTransferReceipt('z')).toBe(null)
      expect((await account.decodeRGBInvoice({ invoice })).recipientId).toBe('bcrt:utxob:abc')
      await expect(account.decodeRgbInvoice('rgb:nope')).rejects.toMatchObject({ code: 'InvalidInvoice' })
      expect(await account.estimateFeeRate(1)).toBe(2)
      wallet.results.getBtcBalance = { vanilla: { settled: 5n } }
      expect(await account.registerWallet()).toEqual({ address: 'bcrt1paddress', btcBalance: { vanilla: { settled: 5n } } })
      const rgbWallet = await account.getRgbWallet()
      expect(await rgbWallet.getAddress()).toBe('bcrt1paddress')
      expect((await account.getRgbOnline()).id).toBe(1n)
    })

    test('refreshWallet, syncWallet, failTransfers by index, receive expiration, IFA reject list, createUtxos upTo', async () => {
      await account.refreshWallet()
      expect(wallet.calls.at(-1)[0]).toBe('refresh')
      await account.syncWallet()
      expect(wallet.calls.slice(-2).map(c => c[2])).toEqual([
        { keychain: 'Colored', strategy: 'FullSync' },
        { keychain: { Vanilla: { lookback: 0n } }, strategy: 'FullSync' }
      ])
      await account.failTransfers('7')
      expect(wallet.calls.at(-1).slice(2)).toEqual([7n, false, false])
      wallet.results.blindReceive = { invoice: 'rgb:blind' }
      await account.receiveAsset({ expirationTimestamp: 1_900_000_000 })
      expect(wallet.calls.at(-1)[5]).toBe(1_900_000_000n)
      wallet.results.issueAssetIfa = { assetId: 'rgb:ifa' }
      await account.issueAssetIfa({ ticker: 'I', name: 'Ifa', precision: 0, amounts: [1], rejectListUrlOpt: 'https://rl' })
      expect(wallet.calls.at(-1)[6]).toBe('https://rl')
      wallet.results.createUtxosBegin = new Error('stop')
      await expect(account.createUtxos({ upTo: true, feeRate: 1 })).rejects.toThrow('stop')
      expect(wallet.calls.at(-1)[2]).toBe(true)
    })

    test('restoreFromBackup restores into a directory', async () => {
      await account.restoreFromBackup({ backupFilePath: '/b.rgb', password: 'pw', dataDir: '/restore' })
      expect(fake.restored).toEqual([{ backupPath: '/b.rgb', password: 'pw', targetDir: '/restore' }])
      await expect(account.restoreFromBackup({ backupFilePath: '/b.rgb' })).rejects.toThrow(ValueError)
    })
  })

  test('WalletAccountRgb.at and fromBackup take a seed phrase, as in 2.x', async () => {
    const { default: WalletAccountRgb } = await import('../src/wallet-account-rgb.js')
    const dataDir = mkdtempSync(join(tmpdir(), 'wdk-rgb-'))
    const other = await WalletAccountRgb.at(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS })
    expect(other.keyPair.publicKey).toEqual(account.keyPair.publicKey)
    other.dispose()
    const restored = await WalletAccountRgb.fromBackup(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS, backupFilePath: '/b.rgb', password: 'pw' })
    expect(fake.restored.at(-1)).toEqual({ backupPath: '/b.rgb', password: 'pw', targetDir: dataDir })
    restored.dispose()
    await expect(WalletAccountRgb.at('not a phrase', { network: 'regtest', dataDir, ...ENDPOINTS })).rejects.toThrow(ValueError)
  })
})
