// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { readPayloads, root, stagePayloadNotices } from './native-payloads.mjs'

const [destination, ...extra] = process.argv.slice(2)
assert.ok(destination && isAbsolute(destination) && !extra.length,
  'Usage: pack-native-payloads.mjs <absolute-existing-output-directory>')
const { distribution } = await readPayloads()
await stagePayloadNotices(distribution)
const packed = []
for (const payload of distribution.packages) {
  const [archive] = JSON.parse(execFileSync('npm', [
    'pack', './' + payload.directory, '--ignore-scripts', '--json', '--pack-destination', destination
  ], { cwd: root, encoding: 'utf8' }))
  assert.equal(archive.name, payload.name)
  assert.equal(archive.version, distribution.version)
  packed.push(archive)
}
console.log(JSON.stringify(packed, null, 2))
