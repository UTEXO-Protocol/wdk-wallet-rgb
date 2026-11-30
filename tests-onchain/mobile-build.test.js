// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('..', import.meta.url))
const hosts = ['android-arm', 'android-arm64', 'android-ia32', 'android-x64', 'ios-arm64', 'ios-arm64-simulator', 'ios-x64-simulator']
const name = '@utexo/wdk-wallet-rgb'
const version = '3.0.0-rc.4'
async function fixture (t) {
  const directory = await mkdtemp(join(await (await import('node:fs/promises')).realpath(tmpdir()), 'wdk-mobile-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const sdk = join(directory, 'node_modules', name)
  await mkdir(join(sdk, 'src'), { recursive: true })
  for (const file of ['mobile-build.js', 'onchain-native-payload.js', 'onchain-runtime-error.js']) {
    await copyFile(join(root, 'src', file), join(sdk, 'src', file))
  }
  const dependencies = {}, targets = {}, payloads = {}, bytes = {}
  for (const host of hosts) {
    const payloadName = name + '-bare-' + host
    dependencies[payloadName] = version
    const base = payloads[host] = join(directory, 'node_modules', payloadName)
    bytes[host] = Buffer.from('native fixture ' + host)
    targets[host] = { sha256: createHash('sha256').update(bytes[host]).digest('hex'), byteLength: bytes[host].length, linkedName: host.startsWith('ios-') ? 'utexo__wdk-wallet-rgb.' + version + '.framework/utexo__wdk-wallet-rgb.' + version : 'libutexo__wdk-wallet-rgb.' + version + '.so' }
    const file = join(base, 'native/prebuilds', host, 'utexo__wdk-wallet-rgb.bare')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, bytes[host], { mode: 0o755 })
    await writeFile(join(base, 'native/package.json'), JSON.stringify({ name, version, private: true }))
    await writeFile(join(base, 'package.json'), JSON.stringify({
      name: payloadName, version, exports: { './package.json': './package.json' },
      utexoNativePayload: { schemaVersion: 1, owner: name, runtime: 'bare', target: host }
    }))
  }
  await writeFile(join(sdk, 'package.json'), JSON.stringify({ name, version, type: 'module', dependencies }))
  await writeFile(join(sdk, 'src/onchain-bare-native.json'), JSON.stringify({ targets }))
  const api = await import(pathToFileURL(join(sdk, 'src/mobile-build.js')).href + '?' + randomUUID())
  return { ...api, directory, sdk, payloads, bytes, out: join(directory, 'output') }
}

test('stages all seven installed mobile payloads without modifying or loading them', async t => {
  const f = await fixture(t)
  const result = await f.stageMobilePayloads({ outputDirectory: f.out })
  assert.equal(result.packageName, name)
  assert.equal(result.version, version)
  assert.equal(result.canonicalDirectory, f.out)
  assert(Object.isFrozen(result) && Object.isFrozen(result.targets))
  assert.deepEqual(Object.keys(result.targets), hosts)
  for (const host of hosts) {
    assert.deepEqual(await readFile(result.targets[host].path), f.bytes[host])
    assert.equal((await lstat(result.targets[host].path)).mode & 0o777, 0o755)
    assert.deepEqual(await readFile(join(f.payloads[host], 'native/prebuilds', host, 'utexo__wdk-wallet-rgb.bare')), f.bytes[host])
  }
  assert.deepEqual(JSON.parse(await readFile(join(f.out, 'package.json'))), { name, version, private: true })
})

test('selected slices stage independently and output is never overwritten', async t => {
  const f = await fixture(t)
  const result = await f.stageMobilePayloads({ outputDirectory: f.out, targets: ['ios-arm64'] })
  assert.deepEqual(Object.keys(result.targets), ['ios-arm64'])
  await assert.rejects(f.stageMobilePayloads({ outputDirectory: f.out }), /already exists/)
  await assert.rejects(f.stageMobilePayloads({ outputDirectory: join(f.sdk, 'staged') }), /outside node_modules/)
  await assert.rejects(f.stageMobilePayloads({ outputDirectory: 'relative' }), /absolute/)
  for (const targets of [[], ['linux-x64'], ['ios-arm64', 'ios-arm64']]) {
    await assert.rejects(f.stageMobilePayloads({ outputDirectory: join(f.directory, randomUUID()), targets }), /distinct supported/)
  }
})

test('wrong payload and canonical identities fail before creating an output', async t => {
  for (const canonical of [false, true]) {
    const f = await fixture(t)
    const path = join(f.payloads['ios-arm64'], canonical ? 'native/package.json' : 'package.json')
    const pkg = JSON.parse(await readFile(path)); pkg.version = '3.0.0-rc.3'
    await writeFile(path, JSON.stringify(pkg))
    await assert.rejects(f.stageMobilePayloads({ outputDirectory: f.out }), { code: 'NATIVE_IDENTITY_MISMATCH' })
    await assert.rejects(lstat(f.out), { code: 'ENOENT' })
  }
})

test('tampered, truncated and symlinked native files are rejected before staging', async t => {
  for (const mutation of ['tamper', 'truncate', 'symlink']) {
    const f = await fixture(t)
    const binary = join(f.payloads['ios-arm64'], 'native/prebuilds/ios-arm64/utexo__wdk-wallet-rgb.bare')
    if (mutation === 'symlink') {
      await rm(binary); await writeFile(join(f.directory, 'other'), f.bytes['ios-arm64']); await symlink(join(f.directory, 'other'), binary)
    } else await writeFile(binary, mutation === 'tamper' ? Buffer.alloc(f.bytes['ios-arm64'].length, 0) : Buffer.from('short'))
    await assert.rejects(f.stageMobilePayloads({ outputDirectory: f.out }), /Native payload (?:file identity|hash) mismatch/)
    await assert.rejects(lstat(f.out), { code: 'ENOENT' })
  }
})

test('two builders cannot overwrite each other', async t => {
  const f = await fixture(t)
  const attempts = await Promise.allSettled([1, 2].map(() => f.stageMobilePayloads({ outputDirectory: f.out })))
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1)
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(f.out, 'package.json')))).sort(), ['name', 'private', 'version'])
})
