// Stand-in for @utexo/rgb-lib-bare in the tests: the native addon only loads in Bare, so this runs the package's real
// JavaScript layer (its index.js, with every type, range and arity check) over a fake native binding.
//
// Tests set the results of the wallet's methods through `fake`, and read the calls the module made, as JavaScript
// values (`wallet.calls`: `[methodName, ...args]`). A result can be a value, a function of the method's arguments, or
// an Error to throw. Values go through JSON like the real binding's results, so their integers come back as BigInt.

import { readFileSync } from 'fs'

export const fake = {
  wallets: [],
  invoices: {},
  restored: [],
  inspected: [],
  checkedIndexers: [],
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
  }
}

// parse JSON from the module, integers as BigInt, as the real native side reads them
function parseLossless (text) {
  return JSON.parse(text, (key, value, context) =>
    typeof value === 'number' && /^-?\d+$/.test(context.source) ? BigInt(context.source) : value)
}

function toNativeResult (value) {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') return value
  return JSON.stringify(value, (key, v) => typeof v === 'bigint' ? JSON.rawJSON(v.toString()) : v)
}

class FakeWalletState {
  constructor (walletData, keys) {
    this.walletData = walletData
    this.keys = keys
    this.dropped = false
    this.calls = []
    this.results = {}
    this.online = null
    fake.wallets.push(this)
  }
}

// the JavaScript method being run, so the fake binding knows which result to return
let current = null

function nativeCall (fn, args) {
  switch (fn) {
    case 'newWallet':
      if (fake.onOpen) fake.onOpen(parseLossless(args[0]))
      return new FakeWalletState(parseLossless(args[0]), parseLossless(args[1]))
    case 'loadWallet':
      return new FakeWalletState({ dataDir: args[0] }, { masterFingerprint: args[1], mnemonic: args[2] })
    case 'freeWallet':
      args[0].dropped = true
      return undefined
    case 'goOnline':
      args[0].online = { id: 1n, options: parseLossless(args[1]) }
      return '{"id":1}'
    case 'invoiceData': {
      const data = fake.invoices[args[0]]
      if (!data) throw new Error('RgbLib(InvalidInvoice { details: "invalid invoice." })')
      return toNativeResult(data)
    }
    case 'checkIndexerUrl':
      fake.checkedIndexers.push({ url: args[0], bitcoindAuth: args[1], network: args[2] })
      if (args[0].includes('wrong')) throw new Error('RgbLib(InvalidIndexer { details: "not a valid electrum nor esplora server" })')
      return '"Electrum"'
    case 'inspectConsignment':
      fake.inspected.push({ path: args[0], bundleFilter: JSON.parse(args[1]) })
      return '{"assetId":"rgb:asset"}'
    case 'restoreBackup':
      fake.restored.push({ backupPath: args[0], password: args[1], targetDir: args[2] })
      if (fake.onRestore) fake.onRestore(args[0], args[1], args[2])
      return undefined
    default: {
      const state = args[0]
      if (!(state instanceof FakeWalletState) || !current) {
        throw new Error(`The fake binding has no stand-in for ${fn}`)
      }
      const result = state.results[current.name]
      if (result instanceof Error) throw result
      return toNativeResult(typeof result === 'function' ? result(...current.args) : result)
    }
  }
}

const binding = new Proxy({}, { get: (target, fn) => (...args) => nativeCall(fn, args) })

// load the package's real index.js (CommonJS), handing it the fake binding
const source = readFileSync(new URL('../../node_modules/@utexo/rgb-lib-bare/index.js', import.meta.url), 'utf8')
const module = { exports: {} }
// eslint-disable-next-line no-new-func
new Function('require', 'module', 'exports', source)(
  (id) => {
    if (id === './binding') return binding
    throw new Error(`Unexpected require of ${id}`)
  },
  module,
  module.exports
)
const rgblib = module.exports

// record every public wallet method call as JavaScript values, before the real checks run
const proto = rgblib.Wallet.prototype
for (const name of Object.getOwnPropertyNames(proto)) {
  const descriptor = Object.getOwnPropertyDescriptor(proto, name)
  if (name === 'constructor' || name === 'drop' || name.startsWith('_') || typeof descriptor.value !== 'function') {
    continue
  }
  const method = descriptor.value
  proto[name] = function (...args) {
    if (this.wallet instanceof FakeWalletState) this.wallet.calls.push([name, ...args])
    const previous = current
    current = { name, args }
    try {
      return method.apply(this, args)
    } finally {
      current = previous
    }
  }
}

export default rgblib
