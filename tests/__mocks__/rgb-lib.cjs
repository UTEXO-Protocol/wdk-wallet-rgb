// Stand-in for rgb-lib (rgb-lib-nodejs) in the tests (node project), in CommonJS as the package is (the facade
// requires it): this runs the package's real JavaScript layer (the wrapper.js of its platform package, with every
// check it makes) over the fake native side, in place of the SWIG addon (rgblib_* functions) it is built for.

'use strict'

const { dirname } = require('path')
const { loadCommonJs, nativeCall, recordCalls } = require('./fake-native.cjs')

const platformPackage = `@rgb-tools/rgb-lib-${process.platform}-${process.arch}`

let wrapperPath
try {
  wrapperPath = require.resolve(`${platformPackage}/wrapper.js`, { paths: [dirname(require.resolve('rgb-lib'))] })
} catch (error) {
  throw new Error(`The node tests run rgb-lib's wrapper.js, from ${platformPackage}: install the dev dependencies ` +
    '(rgb-lib supports Node.js 22 and 23 on linux, darwin and win32).', { cause: error })
}

// rgblib_go_online -> goOnline, free_wallet -> freeWallet
const toCamel = (name) => name.replace(/^rgblib_/, '').replace(/_([a-z])/g, (_, c) => c.toUpperCase())

const lib = new Proxy({}, { get: (target, fn) => (...args) => nativeCall(toCamel(fn), args) })

const rgblib = loadCommonJs(wrapperPath, (id) => {
  if (id === './rgblib') return lib
  throw new Error(`Unexpected require of ${id}`)
})

recordCalls(rgblib.Wallet)

module.exports = rgblib
