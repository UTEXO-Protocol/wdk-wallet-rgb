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

// VSS SigsAuth token, as rgb-lib-wasm `build_auth_token` (which matches vss-client-ng `sigs_auth.rs`):
//
//   hex(compressed pubkey) ‖ hex(compact ECDSA signature) ‖ timestamp
//
// signed over SHA-256(SIGNING_CONSTANT ‖ pubkey ‖ decimal unix seconds). The nonce is RFC 6979 deterministic, as
// libsecp256k1, so the same key and time give the same token.

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'

import { toHex } from './crypto.js'

const SIGNING_CONSTANT = new TextEncoder().encode('VSS Signature Authorizer Signing Salt Constant..................')

export function vssPublicKey (signingKey) {
  return secp256k1.getPublicKey(signingKey, true)
}

export function buildAuthToken (signingKey, nowSeconds = Math.floor(Date.now() / 1000)) {
  const pubkey = vssPublicKey(signingKey)
  const timestamp = new TextEncoder().encode(String(nowSeconds))
  const message = new Uint8Array(SIGNING_CONSTANT.length + pubkey.length + timestamp.length)
  message.set(SIGNING_CONSTANT, 0)
  message.set(pubkey, SIGNING_CONSTANT.length)
  message.set(timestamp, SIGNING_CONSTANT.length + pubkey.length)
  const signature = secp256k1.sign(sha256(message), signingKey, {
    prehash: false,
    lowS: true,
    extraEntropy: false,
    format: 'compact'
  })
  return toHex(pubkey) + toHex(signature) + String(nowSeconds)
}
