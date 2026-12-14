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

import rgblib from 'rgb-lib'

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
