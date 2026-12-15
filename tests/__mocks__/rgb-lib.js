// Stand-in for rgb-lib's napi bindings (`@rgb-tools/rgb-lib-bare` on Bare, `rgb-lib` on Node.js) in the tests: the
// native addons don't load in Jest. It follows the bindings' contract:
//
// - every function and wallet method is async; wallets are created with `await Wallet.create(...)` and released with
//   `await wallet.close()`, after which calls reject with `WalletClosed`;
// - the calls on one wallet run one at a time, in the order they were made, and `close()` waits for them;
// - one open wallet per wallet directory (`<dataDir>/<masterFingerprint>`): another `create` rejects with
//   `WalletAlreadyOpen` until the first is closed;
// - arguments are checked before the Promise is made: a JS number (integers are BigInt) throws `BigintExpected` at once, as napi does;
// - errors carry rgb-lib's error name as `code`;
// - integers in results are BigInt (a number set as a result is converted), except `getFeeEstimation`'s f64.
//
// Tests set the results of the wallet's methods through `fake`, and read the calls the module made (`wallet.calls`:
// `[methodName, ...args]`). A result can be a value, a function of the method's arguments, or an Error to reject with.

export const fake = {
  wallets: [],
  invoices: {},
  restored: [],
  inspected: [],
  checkedIndexers: [],
  open: new Set(),
  onRestore: null,
  onOpen: null,
  reset () {
    this.onRestore = null
    this.onOpen = null
    this.wallets = []
    this.invoices = {}
    this.restored = []
    this.inspected = []
    this.checkedIndexers = []
    this.open = new Set()
  }
}

/** An rgb-lib error: its name is the `code`, its description the `message`. */
export function rgbLibError (code, message = code) {
  return Object.assign(new Error(message), { code })
}

function checkArguments (value, path = 'argument') {
  if (typeof value === 'number') {
    throw rgbLibError('BigintExpected', `${path}: expected a BigInt, got a number`)
  }
  if (value && typeof value === 'object' && !(value instanceof Uint8Array)) {
    for (const [key, item] of Object.entries(value)) checkArguments(item, `${path}.${key}`)
  }
}

function toNative (value) {
  if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value)
  if (Array.isArray(value)) return value.map(toNative)
  if (value && typeof value === 'object' && !(value instanceof Uint8Array) && !(value instanceof Error)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toNative(item)]))
  }
  return value
}

function walletDirOf (walletData, keys) {
  return `${walletData.dataDir}/${keys.masterFingerprint}`
}

class FakeWallet {
  constructor (walletData, keys) {
    this.walletData = walletData
    this.keys = keys
    this.closed = false
    this.calls = []
    this.results = {}
    this.online = null
    this._queue = Promise.resolve()
  }

  // runs a call after the ones made before it, as the bindings do
  _enqueue (work) {
    const run = this._queue.then(() => {
      if (this.closed) throw rgbLibError('WalletClosed', 'Wallet is closed')
      return work()
    })
    this._queue = run.catch(() => undefined)
    return run
  }

  _call (name, args) {
    for (const [i, arg] of args.entries()) checkArguments(arg, `${name} argument ${i}`)

    this.calls.push([name, ...args])

    return this._enqueue(() => {
      if (name === 'goOnline') {
        this.online = { id: 1n, options: args[0] }
        return { id: 1n }
      }
      const result = this.results[name]
      if (result instanceof Error) throw result
      const value = typeof result === 'function' ? result(...args) : result
      if (value instanceof Error) throw value
      if (name === 'getFeeEstimation') return value
      return toNative(value === undefined && name === 'sync' ? undefined : value ?? null)
    })
  }

  close () {
    const run = this._queue.then(() => {
      if (!this.closed) {
        this.closed = true
        fake.open.delete(walletDirOf(this.walletData, this.keys))
      }
    })
    this._queue = run
    return run
  }
}

function walletProxy (state) {
  return new Proxy(state, {
    get (target, name) {
      if (typeof name !== 'string') return undefined
      if (name === 'close') return () => target.close()
      if (name === 'then') return undefined
      return (...args) => target._call(name, args)
    }
  })
}

function asyncFunction (fn) {
  return (...args) => {
    for (const [i, arg] of args.entries()) checkArguments(arg, `argument ${i}`)
    return Promise.resolve().then(() => fn(...args))
  }
}

export const Wallet = {
  create (walletData, keys) {
    checkArguments(walletData, 'walletData')
    checkArguments(keys, 'keys')
    for (const field of ['dataDir', 'bitcoinNetwork', 'databaseType', 'maxAllocationsPerUtxo', 'supportedSchemas',
      'allowRecklessSchemas', 'addressReuseVanilla', 'addressReuseColoredAuto']) {
      if (walletData[field] === undefined) throw rgbLibError('InvalidArg', `walletData.${field} is missing`)
    }
    return Promise.resolve().then(() => {
      if (fake.onOpen) fake.onOpen(walletData)
      const dir = walletDirOf(walletData, keys)
      if (fake.open.has(dir)) throw rgbLibError('WalletAlreadyOpen', `Wallet in ${dir} is already open`)
      fake.open.add(dir)
      const state = new FakeWallet(walletData, keys)
      fake.wallets.push(state)
      return walletProxy(state)
    })
  }
}

export const invoiceData = asyncFunction((invoice) => {
  const data = fake.invoices[invoice]
  if (!data) throw rgbLibError('InvalidInvoice', 'Invalid invoice: invalid invoice.')
  return toNative(data)
})

export const checkIndexerUrl = asyncFunction((url, bitcoindAuth, network) => {
  fake.checkedIndexers.push({ url, bitcoindAuth, network })
  if (url.includes('wrong')) throw rgbLibError('InvalidIndexer', 'Invalid indexer: not a valid electrum nor esplora server')
  return 'Electrum'
})

export const inspectConsignment = asyncFunction((path, bundleFilter) => {
  fake.inspected.push({ path, bundleFilter })
  return { assetId: 'rgb:asset' }
})

export const restoreBackup = asyncFunction((backupPath, password, targetDir) => {
  fake.restored.push({ backupPath, password, targetDir })
  if (fake.onRestore) fake.onRestore(backupPath, password, targetDir)
})

export default { Wallet, invoiceData, checkIndexerUrl, inspectConsignment, restoreBackup }
