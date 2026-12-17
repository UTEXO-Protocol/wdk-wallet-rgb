// Stand-in for @utexo/rgb-lib-bare in the tests (bare project): the native addon only loads in Bare, so this runs the
// package's real JavaScript layer (its index.js, with every type, range and arity check) over the fake native side.

import { fake, loadCommonJs, nativeCall, recordCalls } from './fake-native.cjs'

export { fake }

const binding = new Proxy({}, { get: (target, fn) => (...args) => nativeCall(fn, args) })

const rgblib = loadCommonJs(new URL('../../node_modules/@utexo/rgb-lib-bare/index.js', import.meta.url), (id) => {
  if (id === './binding') return binding
  throw new Error(`Unexpected require of ${id}`)
})

recordCalls(rgblib.Wallet)

export default rgblib
