// Copyright 2026 UTEXO. Licensed under the Apache License, Version 2.0.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const manifest = JSON.parse(await readFile(process.argv[2], 'utf8'))
for (const entry of manifest.packages) {
  const root = resolve('node_modules', entry.name)
  if (!(await lstat(root)).isDirectory() || await realpath(root) !== root) {
    throw new Error('A packed install must not use a workspace or symlink: ' + entry.name)
  }
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  if (pkg.name !== entry.name || pkg.version !== entry.version) throw new Error('Wrong installed identity')
  if (entry.kind === 'native' && (pkg.scripts || pkg.os || pkg.cpu || pkg.libc || pkg.dependencies || pkg.optionalDependencies)) {
    throw new Error('Native payload has hooks, host filters or dependencies')
  }
  for (const [path, pin] of Object.entries(entry.files)) {
    const file = join(root, path)
    const stat = await lstat(file)
    if (!stat.isFile() || stat.size !== pin.bytes || await realpath(file) !== file) {
      throw new Error('Installed file identity mismatch: ' + file)
    }
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    if (hash.digest('hex') !== pin.sha256) throw new Error('Installed file hash mismatch: ' + file)
  }
}
console.log(JSON.stringify({ packages: manifest.packages.length, exactPackedFiles: true, workspaceLinks: false }))
