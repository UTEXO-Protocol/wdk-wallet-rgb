// The fake native side of rgb-lib the tests run on: both bindings' real JavaScript layers (@utexo/rgb-lib-bare's
// index.js on the bare project, rgb-lib-nodejs' wrapper.js on the node project, see rgb-lib-bare.js and rgb-lib.js)
// are loaded over it, so every test exercises the checks of the layer the runtime would use.
//
// Tests set the results of the wallet's methods through `fake`, and read the calls the module made, as JavaScript
// values (`wallet.calls`: `[methodName, ...args]`). A result can be a value, a function of the method's arguments, or
// an Error to throw. Values go through JSON like the real binding's results, so their integers come back as BigInt.

'use strict'

const { readFileSync } = require('fs')

const fake = {
  wallets: [],
  invoices: {},
  restored: [],
  inspected: [],
  checkedIndexers: [],
  // hooks: run when a wallet is created (with its wallet data) and when a backup is restored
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

// the JavaScript method being run, so the fake native side knows which result to return
let current = null

// a call to the native side, by its name in camel case without the rgblib_ prefix (newWallet, goOnline, ...)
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
        throw new Error(`The fake native side has no stand-in for ${fn}`)
      }
      const result = state.results[current.name]
      if (result instanceof Error) throw result
      return toNativeResult(typeof result === 'function' ? result(...current.args) : result)
    }
  }
}

// runs a CommonJS module's source with the given require, returning its exports
function loadCommonJs (path, require) {
  const source = readFileSync(path, 'utf8')
  const module = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', source)(require, module, module.exports)
  return module.exports
}

// records every public wallet method call as JavaScript values, before the real checks run
function recordCalls (Wallet) {
  const proto = Wallet.prototype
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
}

module.exports = { fake, nativeCall, loadCommonJs, recordCalls }
