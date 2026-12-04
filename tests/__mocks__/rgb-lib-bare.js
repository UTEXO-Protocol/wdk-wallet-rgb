// In-memory stand-in for @utexo/rgb-lib-bare (the native addon only loads in Bare).
// Tests set the results of the wallet methods through `fake`.

export const fake = {
  wallets: [],
  invoices: {},
  restored: [],
  reset () {
    this.wallets = []
    this.invoices = {}
    this.restored = []
  }
}

class FakeWallet {
  constructor (walletData, keys) {
    this.walletData = walletData
    this.keys = keys
    this.dropped = false
    this.calls = []
    this.results = {}
    this.online = null
    fake.wallets.push(this)
  }

  _call (name, args) {
    if (this.dropped) throw new Error('Wallet has been dropped')
    this.calls.push([name, ...args])
    const result = this.results[name]
    if (result instanceof Error) throw result
    return typeof result === 'function' ? result(...args) : result
  }

  drop () { this.dropped = true }
  goOnline (options) { this.online = { options }; return this.online }
}

for (const name of [
  'getAddress', 'getBtcBalance', 'getAssetBalance', 'getAssetMetadata', 'getFeeEstimation', 'listAssets',
  'listTransfers', 'listTransactions', 'listUnspents', 'sendBtcBegin', 'sendBtcEnd', 'sendBegin', 'sendEnd',
  'createUtxosBegin', 'createUtxosEnd', 'drainToBegin', 'drainToEnd', 'blindReceive', 'witnessReceive',
  'issueAssetNia', 'issueAssetCfa', 'issueAssetUda', 'issueAssetIfa', 'inflateBegin', 'inflateEnd',
  'burnBegin', 'burnEnd', 'refresh', 'sync', 'failTransfers', 'deleteTransfers', 'backup', 'backupInfo'
]) {
  FakeWallet.prototype[name] = function (...args) { return this._call(name, args) }
}

const rgblib = {
  Wallet: FakeWallet,
  DatabaseType: { Sqlite: 'Sqlite' },
  invoiceData (invoice) {
    const data = fake.invoices[invoice]
    if (!data) throw new Error('RgbLib(InvalidInvoice { details: "invalid invoice." })')
    return data
  },
  restoreBackup (backupPath, password, targetDir) {
    fake.restored.push({ backupPath, password, targetDir })
  }
}

export default rgblib
