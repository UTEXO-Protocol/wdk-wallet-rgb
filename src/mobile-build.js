// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, open, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import sdk from '../package.json' with { type: 'json' }
import manifest from './onchain-bare-native.json' with { type: 'json' }
import { nativePayloadName, verifyNativePayload } from './onchain-native-payload.js'

const require = createRequire(import.meta.url)
const mobileTargets = Object.freeze([
  'android-arm', 'android-arm64', 'android-ia32', 'android-x64',
  'ios-arm64', 'ios-arm64-simulator', 'ios-x64-simulator'
])
const filename = 'utexo__wdk-wallet-rgb.bare'

async function verifiedBinary (file, pin) {
  const stat = await lstat(file)
  if (!stat.isFile() || await realpath(file) !== file || stat.size !== pin.byteLength || (stat.mode & 0o022)) {
    throw new Error('Native payload file identity mismatch: ' + file)
  }
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const opened = await handle.stat()
    if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== stat.size) {
      throw new Error('Native payload changed while opening: ' + file)
    }
    const hash = createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk)
    if (hash.digest('hex') !== pin.sha256) throw new Error('Native payload hash mismatch: ' + file)
  } finally {
    await handle.close()
  }
}

/** Stage unchanged admitted mobile slices for build tools requiring one canonical addon directory. */
export async function stageMobilePayloads ({ outputDirectory, targets = mobileTargets } = {}) {
  if (typeof outputDirectory !== 'string' || !isAbsolute(outputDirectory) || resolve(outputDirectory) !== outputDirectory ||
      outputDirectory.split(sep).includes('node_modules')) {
    throw new TypeError('Use a canonical absolute output directory outside node_modules')
  }
  if (!Array.isArray(targets) || targets.length === 0 || targets.some(target => !mobileTargets.includes(target)) ||
      new Set(targets).size !== targets.length) throw new TypeError('Select distinct supported mobile targets')
  const selected = [...targets]
  if (await realpath(dirname(outputDirectory)) !== dirname(outputDirectory)) {
    throw new TypeError('The output parent must exist without symlinks')
  }
  try {
    await lstat(outputDirectory)
    throw new Error('The mobile staging output already exists')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const sources = []
  for (const target of selected) {
    const pin = manifest.targets[target]
    const stem = 'utexo__wdk-wallet-rgb.' + sdk.version
    const linkedName = target.startsWith('ios-') ? stem + '.framework/' + stem : 'lib' + stem + '.so'
    if (!pin || !/^[a-f0-9]{64}$/.test(pin.sha256) || !Number.isSafeInteger(pin.byteLength) || pin.byteLength <= 0 ||
        pin.linkedName !== linkedName) {
      throw new Error('No admitted mobile target: ' + target)
    }
    const metadataPath = require.resolve(nativePayloadName('bare', target) + '/package.json')
    if (await realpath(metadataPath) !== metadataPath) throw new Error('Native payload metadata cannot be a symlink')
    const base = dirname(metadataPath)
    const canonicalPath = join(base, 'native/package.json')
    if (await realpath(canonicalPath) !== canonicalPath) throw new Error('Canonical native metadata cannot be a symlink')
    const metadata = JSON.parse(await readFile(metadataPath, 'utf8'))
    const canonical = JSON.parse(await readFile(canonicalPath, 'utf8'))
    verifyNativePayload(metadata, 'bare', target, canonical)
    const source = join(base, 'native/prebuilds', target, filename)
    await verifiedBinary(source, pin)
    sources.push({ target, pin, source })
  }
  // mkdir is exclusive: a concurrent caller cannot overwrite or remove another build's output.
  await mkdir(outputDirectory, { mode: 0o755 })
  try {
    await writeFile(join(outputDirectory, 'package.json'), JSON.stringify({
      name: sdk.name, version: sdk.version, private: true
    }, null, 2) + '\n', { flag: 'wx', mode: 0o644 })
    const staged = {}
    for (const { target, pin, source } of sources) {
      const directory = join(outputDirectory, 'prebuilds', target)
      await mkdir(directory, { recursive: true, mode: 0o755 })
      const path = join(directory, filename)
      await copyFile(source, path, constants.COPYFILE_EXCL)
      await verifiedBinary(path, pin)
      staged[target] = Object.freeze({ path, sha256: pin.sha256, byteLength: pin.byteLength, linkedName: pin.linkedName })
    }
    return Object.freeze({ canonicalDirectory: outputDirectory, packageName: sdk.name, version: sdk.version, targets: Object.freeze(staged) })
  } catch (error) {
    await rm(outputDirectory, { recursive: true, force: true })
    throw error
  }
}
