// Copyright 2026 UTEXO
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
'use strict'
'use strict'

// The rgb-lib binding on Node.js: rgb-lib, the official Node.js bindings (https://github.com/RGB-Tools/rgb-lib-nodejs),
// which the package resolves '#rgb-lib' to on every runtime but Bare (see package.json "imports").
//
// Its API is the one @utexo/rgb-lib-bare follows (same functions and methods, arguments in the C FFI's order,
// integers as BigInt, JSON results parsed), so the wallet code calls both the same way. The few places they differ
// are aligned here on @utexo/rgb-lib-bare:
//   - Wallet#sync returns null (rgb-lib-nodejs drops the C FFI's result and returns undefined)
//   - Wallet#drop can be called again (rgb-lib-nodejs would free the wallet twice)
//   - a dropped wallet throws instead of handing a null wallet to rgb-lib

import { createRequire } from 'module'

const RGB_LIB = 'rgb-lib@0.3.0-beta.8'

/**
 * Loads rgb-lib, an optional peer dependency, explaining what to do when it is missing or its addon is not built.
 *
 * @param {(id: string) => any} require - The require to load it with.
 * @param {{ platform: string, arch: string, version: string }} [runtime] - The platform, arch and Node.js version.
 * @returns {any} rgb-lib's exports.
 */
export function loadRgbLib (require, runtime = process) {
  try {
    return require('rgb-lib')
  } catch (error) {
    const message = String(error?.message)
    const platformPackage = `@rgb-tools/rgb-lib-${runtime.platform}-${runtime.arch}`

    if (error?.code !== 'MODULE_NOT_FOUND') throw error

    if (message.includes("'rgb-lib'")) {
      throw new Error(`@utexo/wdk-wallet-rgb needs rgb-lib on Node.js, an optional peer dependency: npm install ${RGB_LIB}`,
        { cause: error })
    }
    if (message.includes(`'${platformPackage}'`)) {
      throw new Error(`rgb-lib has no build installed for ${runtime.platform}-${runtime.arch} (${platformPackage}). It ` +
        'supports linux and darwin (x64, arm64) and win32 (x64): reinstall it on one of them, with optional ' +
        'dependencies enabled.', { cause: error })
    }
    if (message.includes('build/Release/rgblib')) {
      throw new Error(`rgb-lib's native addon is not built (${platformPackage}). It builds with node-gyp when it is ` +
        `installed, on Node.js 22 or 23 (this is ${runtime.version}). If npm blocked the install script, approve it: ` +
        `npm install-scripts approve ${platformPackage} && npm rebuild ${platformPackage}`, { cause: error })
    }
    throw error
  }
}

const rgblib = loadRgbLib(createRequire(import.meta.url))

const DROPPED = 'The wallet has been dropped'

class Wallet extends rgblib.Wallet {
  sync (online, options) {
    super.sync(online, options)

    return null
  }

  drop () {
    if (this.wallet) super.drop()
  }
}

for (const name of Object.getOwnPropertyNames(rgblib.Wallet.prototype)) {
  if (name === 'constructor' || name === 'drop') continue

  const method = Object.getOwnPropertyDescriptor(Wallet.prototype, name)?.value ?? rgblib.Wallet.prototype[name]
  if (typeof method !== 'function') continue

  Object.defineProperty(Wallet.prototype, name, {
    configurable: true,
    writable: true,
    value: function (...args) {
      if (!this.wallet) throw new Error(DROPPED)

      return method.apply(this, args)
    }
  })
}

export default { ...rgblib, Wallet }
