// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { assertTargetPin, BARE_TARGETS } from './bare-targets.mjs'
import { assertTargetPin as assertNodePin, NODE_TARGETS } from './node-targets.mjs'
import { PAYLOAD_NOTICES, readPayloads, stagePayloadNotices } from './native-payloads.mjs'

const root = new URL('../', import.meta.url)
const readJson = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'))
const options = process.argv.slice(2)
const requireAll = options[0] === '--require-all-targets'
const requireNative = requireAll || options[0] === '--require-native'
assert.equal(options.length, requireNative ? 1 : 0, 'Usage: check-candidate-pack.mjs [--require-native|--require-all-targets]')
const manifest = readJson('package.json')
assert.equal(manifest.name, '@utexo/wdk-wallet-rgb')
assert.equal(manifest.private, false, 'The release candidate must be publishable after explicit release approval')
assert.match(manifest.version, /^3\.0\.0-rc\.[1-9]\d*$/, 'Use a breaking-version release candidate')
assert.deepEqual(manifest.publishConfig, { access: 'public', tag: 'next' }, 'A release candidate must not replace latest')
assert.equal(manifest.engines?.bare, '>=1.37.1', 'Declare the runtime required by the packed Bare dependency graph')
const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--ignore-scripts', '--json'], {
  cwd: root,
  encoding: 'utf8'
}))
assert.equal(pack.name, manifest.name)
assert.equal(pack.version, manifest.version)
const files = new Set(pack.files.map(file => file.path))
function checkTarget (target) {
  if (typeof target === 'string') {
    assert.ok(target.startsWith('./') && files.has(target.slice(2)), 'Missing packed export: ' + target)
    return
  }
  for (const value of Object.values(target)) checkTarget(value)
}
checkTarget(manifest.exports)
assert.ok(files.has('LICENSE'), 'Missing package license')
for (const notice of ['THIRD-PARTY-NOTICES.md', 'THIRD-PARTY-LICENSES.txt', 'third-party-dependencies.json', 'DEPENDENCY-POLICY.md']) {
  assert.ok(files.has(notice), 'Missing release notice: ' + notice)
}
assert.ok(files.has('src/onchain-dev-services.json'), 'Missing Dev Signet service policy')
assert.ok(!files.has('QUALIFICATION.md'), 'Keep deployment qualification evidence outside the package')

// These release checks stay in the repository. The host supplies deployment
// asset metadata and contract bytes at runtime.
const devAssetMarkers = [
  'BUSDT',
  'Bridged USDT',
  'rgb:A6k89KtR-e3oXqRP-uH3jUrz-LU_sYL3-hMZ0k3O-6u8DXbE',
  '9307e39016e6373bd0ee1ea9fa5d6a4130120513d48da9268777893e150344e9',
  '60a1b4f0d79706a7a51c6388fa14b951e119bae1ceffd811f4ebc62249817c4c',
  '6372ee2f86c3a551290635736b25855124932eed'
]
function checkAssetMarkers (path, bytes) {
  assert.ok(devAssetMarkers.every(marker => !bytes.includes(marker)), 'Dev asset metadata in packed file: ' + path)
}
for (const path of files) {
  assert.ok(!/^(?:native|scripts|tests[^/]*|evidence|fixtures?)\//.test(path), 'Build-only file packed: ' + path)
  assert.ok(!/(?:^|\/)\.(?:env|git)(?:[./]|$)/.test(path), 'Private file packed: ' + path)
  if (!path.startsWith('prebuilds/')) checkAssetMarkers(path, readFileSync(new URL(path, root)))
}

const artifacts = [...files].filter(path => path.startsWith('prebuilds/'))
assert.deepEqual(artifacts, [], 'Native binaries belong only in payload packages')
const { distribution } = await readPayloads()
if (requireNative) await stagePayloadNotices(distribution)
const native = readJson('src/onchain-bare-native.json')
const nodeNative = readJson('src/onchain-node-native.json')
const nodeTargets = Object.keys(nodeNative.targets)
for (const key of ['source', 'overlayTree', 'integrationTree', 'protocol']) assert.equal(nodeNative[key], native[key], 'Runtime source identities differ')
assert.equal(nodeNative.nodeApiVersion, 8)
assert.equal(nodeNative.runtime, 'node-in-process')
if (nodeNative.releaseHold !== false) assert.deepEqual(nodeTargets, [], 'Node targets must be empty until admission')
for (const target of nodeTargets) assertNodePin(target, nodeNative.targets[target])
assert.match(native.source, /^[a-f0-9]{40}$/)
assert.match(native.overlayTree, /^[a-f0-9]{40}$/)
assert.match(native.integrationTree, /^[a-f0-9]{40}$/)
assert.equal(native.protocol, 2)
const targets = Object.keys(native.targets)
if (native.releaseHold !== false) {
  assert.deepEqual(targets, [], 'Native targets must be empty while the release is blocked')
  assert.ok(!requireAll, 'Bare pack has not passed artifact admission')
}
for (const target of targets) assertTargetPin(target, native.targets[target], manifest.version)
if (!requireNative) {
  console.log('SDK exports and source-only inventory passed. Native admission is a separate gate.')
} else {
  assert.ok(targets.length + nodeTargets.length, 'No reviewed native artifacts')
  if (requireAll) {
    assert.deepEqual(targets.sort(), [...BARE_TARGETS].sort(), 'Incomplete Bare target coverage')
    assert.deepEqual(nodeTargets.sort(), [...NODE_TARGETS].sort(), 'Incomplete Node target coverage')
    assert.equal(nodeNative.releaseHold, false, 'Node artifact admission remains on hold')
  }
}

const servicePolicy = readFileSync(new URL('src/onchain-dev-services.json', root))
for (const payload of distribution.packages) {
  const pin = (payload.runtime === 'node' ? nodeNative : native).targets[payload.target]
  const [pack] = JSON.parse(execFileSync('npm', [
    'pack', './' + payload.directory, '--dry-run', '--ignore-scripts', '--json'
  ], { cwd: root, encoding: 'utf8' }))
  const expected = ['LICENSE', 'package.json']
  const packedFiles = pack.files.map(file => file.path)
  for (const notice of PAYLOAD_NOTICES) {
    if (requireNative || packedFiles.includes(notice)) {
      expected.push(notice)
      assert.deepEqual(readFileSync(new URL(payload.directory + '/' + notice, root)), readFileSync(new URL(notice, root)),
        'Payload notice differs from its canonical source: ' + payload.name + '/' + notice)
    }
  }
  if (payload.runtime === 'bare') expected.push('binding.js', 'native/package.json')
  if (requireNative && pin) expected.push(payload.binary)
  assert.deepEqual(packedFiles.sort(), expected.sort(),
    'Unexpected native payload inventory: ' + payload.name)
  assert.equal(pack.name, payload.name)
  assert.equal(pack.version, manifest.version)
  if (requireNative && pin) {
    const bytes = readFileSync(new URL(payload.directory + '/' + payload.binary, root))
    checkAssetMarkers(payload.binary, bytes)
    assert.equal(bytes.length, pin.byteLength)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256)
    for (const identity of [native.source, native.overlayTree, native.integrationTree]) {
      assert.ok(bytes.includes(Buffer.from(identity)), 'Native addon does not contain the admitted source identity')
    }
    assert.ok(bytes.includes(Buffer.from('electrum-and-dev-esplora')), 'Native addon lacks the expected indexer capabilities')
    assert.ok(bytes.includes(Buffer.from('ssl://electrum.iriswallet.com:50003')), 'Native addon lacks mainnet indexer admission')
    assert.ok(bytes.includes(servicePolicy), 'Native addon and package disagree on the Dev Signet service policy')
  }
}
console.log(requireNative ? 'SDK and exact native payload inventory passed.' : 'Native payload source metadata passed.')
