// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { Worker } from 'node:worker_threads'
import pkg from '../package.json' with { type: 'json' }
import native from '../src/onchain-node-native.json' with { type: 'json' }
import { nativePayloadName, verifyNativePayload } from '../src/onchain-native-payload.js'
import { buildFixtureAddon, importWorkerFixture } from './fixtures/node-addon-fixture.js'

async function fixture (t) {
  const addon = await buildFixtureAddon(t, `module.exports = line => {
    const request = JSON.parse(line)
    return JSON.stringify({ id: request.id, result: request.method === 'version'
      ? { runtime: 'node-in-process', indexer: 'electrum-and-dev-esplora', integrationTree: '${native.integrationTree}' }
      : { ok: true } })
  }`)
  const worker = await importWorkerFixture(t, { addon })
  const name = nativePayloadName('node', worker.target)
  const directory = join(worker.directory, 'node_modules', name)
  await mkdir(join(directory, 'native'), { recursive: true })
  const path = join(directory, 'native/utexo-rgb-native.node')
  await copyFile(addon.path, path)
  const loaded = join(worker.directory, 'native-loaded')
  await writeFile(path + '.fixture.cjs',
    `require('node:fs').writeFileSync(${JSON.stringify(loaded)}, 'loaded');\n` + await readFile(addon.path + '.fixture.cjs', 'utf8'))
  const metadata = {
    name, version: pkg.version,
    exports: { './package.json': './package.json', './binding.node': './native/utexo-rgb-native.node' },
    utexoNativePayload: { schemaVersion: 1, owner: pkg.name, runtime: 'node', target: worker.target }
  }
  const packageFile = join(directory, 'package.json')
  await writeFile(packageFile, JSON.stringify(metadata))
  return { ...worker, path, loaded, packageFile, metadata, addon }
}

test('default Node resolution loads its exact payload and preserves requests and awaited teardown', async t => {
  const f = await fixture(t)
  const worker = await f.OnchainWorker.start(undefined, f.addon.sha256)
  try {
    assert.equal(await readFile(f.loaded, 'utf8'), 'loaded')
    assert.deepEqual(await worker.request('fixture'), { ok: true })
  } finally {
    await worker.close()
  }
  const reopened = await f.OnchainWorker.start(undefined, f.addon.sha256)
  await reopened.close()
})

test('missing native payload fails without falling back to a different installation', async t => {
  const addon = await buildFixtureAddon(t, 'module.exports = () => { throw Error("Must not load") }')
  const f = await importWorkerFixture(t, { addon })
  await assert.rejects(f.OnchainWorker.start(undefined, addon.sha256), { code: 'NATIVE_PAYLOAD_MISSING' })
})

test('wrong payload name, version and target are rejected before the native module is loaded', async t => {
  for (const mutation of ['name', 'version', 'target', 'runtime', 'owner']) {
    await t.test(mutation, async t => {
      const f = await fixture(t)
      if (mutation === 'name') f.metadata.name = '@utexo/unrelated-payload'
      else if (mutation === 'version') f.metadata.version = '3.0.0-rc.3'
      else f.metadata.utexoNativePayload[mutation] = 'unexpected'
      await writeFile(f.packageFile, JSON.stringify(f.metadata))
      await assert.rejects(f.OnchainWorker.start(undefined, f.addon.sha256), { code: 'NATIVE_IDENTITY_MISMATCH' })
      await assert.rejects(stat(f.loaded), { code: 'ENOENT' })
    })
  }
})

test('payload binary corruption is rejected before native loading', async t => {
  const f = await fixture(t)
  const bytes = await readFile(f.path)
  bytes[0] ^= 1
  await writeFile(f.path, bytes)
  await assert.rejects(f.OnchainWorker.start(undefined, f.addon.sha256), { code: 'NATIVE_IDENTITY_MISMATCH' })
  await assert.rejects(stat(f.loaded), { code: 'ENOENT' })
})

test('loading isolate independently rejects a mismatched payload version', async t => {
  const f = await fixture(t)
  const worker = new Worker(new URL('../src/onchain-node-thread.cjs', import.meta.url), {
    workerData: {
      addon: f.path, pin: { byteLength: f.addon.byteLength, sha256: f.addon.sha256 },
      payload: { packageFile: f.packageFile, name: f.metadata.name, version: '3.0.0-rc.3',
        owner: pkg.name, runtime: 'node', target: f.target }
    }
  })
  t.after(() => worker.terminate())
  const error = await new Promise(resolve => worker.once('error', resolve))
  assert.match(error.message, /Native payload identity changed/)
  await assert.rejects(stat(f.loaded), { code: 'ENOENT' })
})

test('Bare payload identity must preserve its canonical owner and mobile version', () => {
  const target = 'ios-arm64'
  const metadata = { name: nativePayloadName('bare', target), version: pkg.version,
    utexoNativePayload: { schemaVersion: 1, owner: pkg.name, runtime: 'bare', target } }
  const canonical = { name: pkg.name, version: pkg.version }
  assert.equal(verifyNativePayload(metadata, 'bare', target, canonical).version, pkg.version)
  for (const wrong of [{ name: '@utexo/other', version: pkg.version }, { name: pkg.name, version: '3.0.0-rc.3' }]) {
    assert.throws(() => verifyNativePayload(metadata, 'bare', target, wrong), { code: 'NATIVE_IDENTITY_MISMATCH' })
  }
})
