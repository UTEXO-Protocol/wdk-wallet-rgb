// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { BARE_TARGETS } from './bare-targets.mjs'
import { NODE_TARGETS } from './node-targets.mjs'

export const root = new URL('../', import.meta.url)
export const PAYLOAD_NOTICES = ['THIRD-PARTY-NOTICES.md', 'THIRD-PARTY-LICENSES.txt', 'third-party-dependencies.json']

export async function readPayloads () {
  const distribution = JSON.parse(await readFile(new URL('scripts/native-payloads.json', root), 'utf8'))
  const owner = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
  assert.equal(distribution.schemaVersion, 1)
  assert.equal(distribution.owner, owner.name)
  assert.equal(distribution.version, owner.version)
  assert.equal(distribution.packages.length, NODE_TARGETS.length + BARE_TARGETS.length)
  const expected = new Set([...NODE_TARGETS.map(target => 'node-' + target), ...BARE_TARGETS.map(target => 'bare-' + target)])
  for (const payload of distribution.packages) {
    const id = payload.runtime + '-' + payload.target
    assert.ok(expected.delete(id), 'Unexpected or duplicate native payload: ' + id)
    assert.deepEqual(payload, {
      name: owner.name + '-' + id,
      runtime: payload.runtime,
      target: payload.target,
      directory: 'packages/native/' + id,
      binary: payload.runtime === 'node' ? 'native/utexo-rgb-native.node' :
        'native/prebuilds/' + payload.target + '/utexo__wdk-wallet-rgb.bare'
    })
    assert.equal(owner.dependencies[payload.name], owner.version, 'Payload dependency must use an exact version')
    const metadata = JSON.parse(await readFile(new URL(payload.directory + '/package.json', root), 'utf8'))
    assert.equal(metadata.name, payload.name)
    assert.equal(metadata.version, owner.version)
    assert.equal(metadata.private, false)
    for (const notice of PAYLOAD_NOTICES) assert.ok(metadata.files.includes(notice), 'Payload must include ' + notice)
    assert.deepEqual(metadata.publishConfig, { access: 'public', tag: 'next' })
    assert.deepEqual(metadata.utexoNativePayload, {
      schemaVersion: 1, owner: owner.name, runtime: payload.runtime, target: payload.target
    })
    for (const field of ['scripts', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies',
      'bundledDependencies', 'bundleDependencies', 'workspaces', 'os', 'cpu', 'libc', 'bin', 'engines']) {
      assert.ok(!Object.hasOwn(metadata, field), 'Payload must not contain ' + field)
    }
    assert.ok(!Object.hasOwn(owner.optionalDependencies ?? {}, payload.name), 'Payloads must be mandatory')
    assert.ok(!Object.hasOwn(owner.peerDependencies ?? {}, payload.name), 'Payloads must not be peers')
    if (payload.runtime === 'bare') {
      const canonical = JSON.parse(await readFile(new URL(payload.directory + '/native/package.json', root), 'utf8'))
      assert.deepEqual(canonical, { name: owner.name, version: owner.version, private: true })
    }
  }
  return { distribution, owner }
}

export async function stagePayloadNotices (distribution) {
  for (const payload of distribution.packages) {
    for (const name of PAYLOAD_NOTICES) {
      await copyFile(new URL(name, root), new URL(payload.directory + '/' + name, root))
    }
  }
}

export async function stagePayloadBytes (runtime, target, bytes) {
  const { distribution } = await readPayloads()
  await stagePayloadNotices(distribution)
  const payload = distribution.packages.find(entry => entry.runtime === runtime && entry.target === target)
  assert.ok(payload, 'No native payload for ' + runtime + '-' + target)
  const destination = new URL(payload.directory + '/' + payload.binary, root)
  const directory = new URL('.', destination)
  await mkdir(directory, { recursive: true })
  const temporary = new URL('.stage-' + randomUUID(), directory)
  const file = await open(temporary, 'wx', 0o644)
  try {
    try {
      await file.writeFile(bytes)
      await file.chmod(0o644)
    } finally {
      await file.close()
    }
    await rename(temporary, destination)
  } catch (error) {
    await unlink(temporary)
    throw error
  }
}
