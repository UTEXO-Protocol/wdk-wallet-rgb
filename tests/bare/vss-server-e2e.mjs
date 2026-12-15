// VSS backup and restore end to end on Bare: the native rgb-lib bindings against a real vss-server (lightningdevkit, sigs
// auth). Not run by Jest: start a vss-server, then `npm run test:vss-server -- http://127.0.0.1:8282/vss`, with
// Bare 1.37 or later on the PATH. Every run uses fresh random mnemonics, so it can run against the same server again.
import 'bare-wdk-runtime/global'
import fs from 'bare-fs'
import path from 'bare-path'
import os from 'bare-os'
import { pbkdf2 } from '@noble/hashes/pbkdf2.js'
import { sha512 } from '@noble/hashes/sha2.js'

const { default: WalletManagerRgb } = await import('../../index.js', { with: { imports: 'bare-wdk-runtime/imports' } })
const { fetchTransport, VssBackupClient } = await import('../../src/vss/client.js', { with: { imports: 'bare-wdk-runtime/imports' } })
const { deriveVssSecrets, vssStoreId } = await import('../../src/vss/index.js', { with: { imports: 'bare-wdk-runtime/imports' } })

const URL = Bare.argv.find((a) => a.startsWith('http')) ?? 'http://127.0.0.1:8282/vss'
const ENDPOINTS = { indexerUrl: 'tcp://127.0.0.1:50001', transportEndpoint: 'rpc://127.0.0.1:3000/json-rpc' }
const seedOf = (phrase) => pbkdf2(sha512, phrase.normalize('NFKD'), 'mnemonic', { c: 2048, dkLen: 64 })

const root = path.join(os.tmpdir(), `wdk-rgb-vss-e2e-${Date.now()}`)
const dir = (n) => {
  const d = path.join(root, n)
  fs.mkdirSync(d, { recursive: true })
  return d
}
const managers = []
const manager = (seed, dataDir, { network = 'regtest', vss = {} } = {}) => {
  // one address per wallet, so the address tells whether a restore brought the same wallet back
  const m = new WalletManagerRgb(seed, { network, dataDir, ...ENDPOINTS, vss: { url: URL, ...vss }, reuseAddress: true })
  managers.push(m)
  return m
}
let failures = 0
const ok = (c, m, extra = '') => {
  console.log(`${c ? 'ok' : 'not ok'} - ${m}${extra ? ` (${extra})` : ''}`)
  if (!c) failures++
}
const code = async (p) => {
  try {
    await p
    return 'no error'
  } catch (e) {
    return e.code ?? e.message
  }
}
const replacedIn = (d) => fs.readdirSync(d).filter((n) => n.includes('.vss-replaced-'))

try {
  const PHRASE = WalletManagerRgb.getRandomSeedPhrase()
  const OTHER = WalletManagerRgb.getRandomSeedPhrase()

  console.log(`# vss-server: ${URL}`)

  // --- 1. backup and versions ---
  const A = dir('a')
  const ma = manager(PHRASE, A)
  const a = await ma.getAccount()
  const fp = fs.readdirSync(A).find((n) => /^[0-9a-f]{8}$/.test(n))
  const addr = await a.getAddress()
  ok((await a.vssBackupInfo()).backupExists === false, 'no backup on the server at first')
  ok(await code(manager(PHRASE, dir('none')).restoreAccountFromVss()) === 'VSS_BACKUP_NOT_FOUND', 'restore of a missing backup')
  ok((await a.vssBackup()).version === 1, 'first upload is version 1')
  const info1 = await a.vssBackupInfo()
  ok(info1.backupExists && info1.serverVersion === 1 && info1.knownVersion === 1 && !info1.backupRequired, 'backup info after the upload',
    JSON.stringify(info1))
  ok((await a.vssBackup()).version === 2, 'second upload is version 2')

  // --- 2. a second install of the seed ---
  const mb = manager(PHRASE, dir('b'))
  const b = await mb.getAccount()
  ok(await code(b.vssBackup()) === 'VSS_VERSION_CONFLICT', 'a second install cannot replace the backup')
  ok((await b.vssBackupInfo()).lastBackupError !== null, 'its error is recorded')
  mb.dispose()

  // --- 3. restore on a new device ---
  const C = dir('c')
  const c = await manager(PHRASE, C).restoreAccountFromVss()
  const restored = await c.vssBackupInfo()
  ok(restored.knownVersion === 2 && !restored.backupRequired, 'right after restore no upload is due', JSON.stringify(restored))
  ok(await c.getAddress() === addr, 'restore on a new device gives the same wallet')
  // rgb-lib marks the wallet as changed on every getAddress(), even when it returns the same address
  ok((await c.vssBackupInfo()).backupRequired, 'getAddress() marks an upload due')
  ok((await c.vssBackup()).version === 3, 'the restored wallet uploads version 3')
  ok(await code(a.vssBackup()) === 'VSS_VERSION_CONFLICT', 'the first device is now behind and conflicts')

  // --- 4. the seed instead of the phrase ---
  const s = await manager(seedOf(PHRASE), dir('seed')).restoreAccountFromVss()
  ok(await s.getAddress() === addr, 'a manager from the 64-byte seed restores the same backup')

  // --- 5. overwrite ---
  const ma2 = manager(PHRASE, A)
  ok(/WalletAlreadyOpen/.test(await code(ma2.restoreAccountFromVss({ overwrite: true }))), 'overwrite refuses a wallet open in another manager')
  ok(await code(ma2.restoreAccountFromVss()) !== 'no error', 'without overwrite the local wallet is refused')
  ma.dispose()
  const a2 = await ma2.restoreAccountFromVss({ overwrite: true })
  ok(await a2.getAddress() === addr && replacedIn(A).length === 1, 'overwrite replaces the wallet and keeps the old one aside')
  ok((await a2.vssBackup()).version === 4, 'the overwritten wallet uploads version 4')

  // --- 6. file restore, then the way out of the conflict ---
  const backupFile = path.join(root, 'file.rgb')
  await a2.createBackup({ backupPath: backupFile, password: 'pw' })
  const g = await manager(PHRASE, dir('g')).restoreAccountFromBackup({ backupFilePath: backupFile, password: 'pw' })
  ok(await code(g.vssBackup()) === 'VSS_VERSION_CONFLICT', 'after a file restore an upload conflicts')
  ok(await code(g.vssBackup({ replaceVersion: 1 })) === 'VSS_VERSION_CONFLICT', 'replaceVersion with a stale version still conflicts')
  const { serverVersion } = await g.vssBackupInfo()
  ok((await g.vssBackup({ replaceVersion: serverVersion })).version === serverVersion + 1, `replaceVersion ${serverVersion} uploads over it`)
  ok(await code(a2.vssBackup()) === 'VSS_VERSION_CONFLICT', 'and the device it replaced now conflicts')

  // --- 7. lost response ---
  const lossy = manager(PHRASE, dir('h'))
  const h = await lossy.restoreAccountFromVss()
  let drop = true
  const lossyClient = manager(PHRASE, path.join(root, 'h'), {
    vss: {
      transport: async (request) => {
        const response = await fetchTransport(request)
        if (drop && request.url.endsWith('/putObjects')) {
          drop = false
          throw new Error('connection reset after the server stored it')
        }
        return response
      }
    }
  })
  lossy.dispose()
  const h2 = await lossyClient.getAccount()
  ok(await code(h2.vssBackup()) === 'VSS_NETWORK', 'a lost response reads as a network error')
  const afterLoss = await h2.vssBackup()
  ok(afterLoss.version === serverVersion + 3, 'the retry recognizes its own upload: no conflict', `version ${afterLoss.version}`)
  void h

  // --- 8. isolation: other seeds and networks ---
  ok(await code(manager(OTHER, dir('o')).restoreAccountFromVss()) === 'VSS_BACKUP_NOT_FOUND', 'another seed finds no backup')
  const shared = vssStoreId(fp, 'regtest')
  ok(await code(manager(OTHER, dir('o2'), { vss: { storeId: shared } }).restoreAccountFromVss()) === 'VSS_BACKUP_NOT_FOUND',
    'another seed in the same store id sees nothing (the server keys stores by the signing key)')
  ok(await code(manager(PHRASE, dir('signet'), { network: 'signet' }).restoreAccountFromVss()) === 'VSS_BACKUP_NOT_FOUND',
    'the same seed on another network finds no backup')

  // --- 9. a damaged backup on the server ---
  const key = deriveVssSecrets(seedOf(PHRASE)).signingKey
  const raw = new VssBackupClient({ serverUrl: URL, storeId: shared, signingKey: key, fingerprint: fp, network: 'regtest' })
  const current = await raw.version()
  await raw.write(new Uint8Array(512).fill(7), current)
  const I = dir('i')
  const mi = manager(PHRASE, I)
  await mi.getAccount()
  mi.dispose()
  ok(await code(manager(PHRASE, I).restoreAccountFromVss({ overwrite: true })) === 'INVALID_BACKUP', 'a damaged backup is rejected')
  ok(fs.existsSync(path.join(I, fp)) && replacedIn(I).length === 0, 'and the local wallet stays')
  raw.dispose()

  // --- 10. offline info ---
  const offline = await g.vssBackupInfo({ offline: true })
  ok(offline.serverVersion === null && offline.knownVersion !== null, 'offline info answers without the server', JSON.stringify(offline))
} finally {
  for (const m of managers) {
    try {
      m.dispose()
    } catch {}
  }
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(failures ? `FAILED: ${failures}` : 'ALL OK')
if (failures) Bare.exit(1)
