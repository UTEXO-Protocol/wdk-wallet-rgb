// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import Bundle from 'bare-bundle'
import pack from 'bare-pack'
import resolve from 'bare-module-resolve'
import traverse from 'bare-module-traverse'
import pkg from '../package.json' with { type: 'json' }
import distribution from '../scripts/native-payloads.json' with { type: 'json' }

const payloads = distribution.packages.filter(entry => entry.runtime === 'bare')
const root = new URL('../', import.meta.url)
const base = new URL('file:///payload-bundle-fixture/')
const owner = new URL('node_modules/@utexo/wdk-wallet-rgb/', base)
const entry = new URL('src/entry.mjs', owner)
const thread = new URL('src/thread.cjs', owner)

async function buildBundle (hosts, linked) {
  const files = new Map()
  const put = (url, value) => files.set(url.href, Buffer.from(value))
  put(new URL('package.json', owner), JSON.stringify(pkg))
  put(entry, 'import { identity } from "#onchain-bare-binding"; import "./thread.cjs"; export { identity }')
  put(thread, 'module.exports = require("#onchain-bare-binding").identity')
  for (const payload of payloads) {
    const directory = new URL('node_modules/' + payload.name + '/', base)
    for (const file of ['package.json', 'binding.js', 'native/package.json']) {
      put(new URL(file, directory), await readFile(new URL(payload.directory + '/' + file, root)))
    }
    // No native code executes in this resolver test. The real binding module,
    // package identities and addon filenames are included in the bundle.
    put(new URL(payload.binary, directory), 'fixture native bytes')
  }
  const bundle = await pack(entry, {
    hosts, linked, offload: !linked, base, resolve: traverse.resolve.bare
  }, url => files.get(url.href) ?? null)
  // Exercise the on-disk bundle representation, not just the source imports.
  return Bundle.from(bundle.toBuffer()).mount(base)
}

function select (bundle, parent, specifier, host, condition) {
  // This is the resolver used by Bare's module loader, with its runtime host
  // conditions. A single-host bundle would erase the overlapping iOS cases.
  const resolutions = [...resolve(specifier, parent, {
    resolutions: bundle.resolutions,
    conditions: [condition, 'bare', 'node', ...host.split('-')]
  })]
  assert.equal(resolutions.length, 1, `${host}: ${specifier}`)
  return resolutions[0]
}

for (const [name, hosts] of [
  ['iOS device first', ['ios-arm64', 'ios-arm64-simulator', 'ios-x64-simulator']],
  ['iOS simulator first', ['ios-arm64-simulator', 'ios-x64-simulator', 'ios-arm64']],
  ['all mobile targets', payloads.filter(entry => /^(android|ios)-/.test(entry.target)).map(entry => entry.target)],
  ['all Bare targets', payloads.map(entry => entry.target)]
]) {
  test(`packed Bare bindings preserve target identity across ${name}`, async t => {
    for (const linked of [true, false]) {
      await t.test(linked ? 'linked' : 'offloaded', async () => {
        const bundle = await buildBundle(hosts, linked)
        for (const host of hosts) {
          const expected = new URL('node_modules/' + pkg.name + '-bare-' + host + '/binding.js', base)
          for (const [parent, condition] of [[entry, 'import'], [thread, 'require']]) {
            const selected = select(bundle, parent, '#onchain-bare-binding', host, condition)
            assert.equal(selected.href, expected.href, `${host} ${condition} selected the wrong payload`)
            const metadata = select(bundle, selected, './package.json', host, 'import')
            const identity = JSON.parse(bundle.read(metadata.href))
            assert.equal(identity.utexoNativePayload.target, host)
            assert.equal(identity.version, pkg.version)
          }
        }
      })
    }
  })
}
