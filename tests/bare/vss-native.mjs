// VSS backup and restore on Bare with the native rgb-lib bindings (@rgb-tools/rgb-lib-bare), against a VSS server in memory. Not run by Jest (it needs
// the native addon): `npm run test:bare`, with Bare 1.37 or later on the PATH.
import 'bare-wdk-runtime/global'
import fs from 'bare-fs'
import path from 'bare-path'
import os from 'bare-os'

const { default: WalletManagerRgb } = await import('../../index.js', { with: { imports: 'bare-wdk-runtime/imports' } })

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const ENDPOINTS = { indexerUrl: 'tcp://127.0.0.1:50001', transportEndpoint: 'rpc://127.0.0.1:3000/json-rpc' }
const FP = '73c5da0a'
const enc = new TextEncoder()
const dec = new TextDecoder()

// A VSS server in memory: getObject, putObjects and listKeyVersions, with vss-server's versioning.
function readVarint (b, p) {
  let r = 0n
  let s = 0n
  for (;;) {
    const x = b[p++]
    r |= BigInt(x & 0x7f) << s
    if (!(x & 0x80)) return [r, p]
    s += 7n
  }
}
function decode (b) {
  const f = []
  let p = 0
  while (p < b.length) {
    let t
    ;[t, p] = readVarint(b, p)
    const n = Number(t >> 3n)
    if ((t & 7n) === 0n) {
      let v
      ;[v, p] = readVarint(b, p)
      f.push([n, v])
    } else {
      let l
      ;[l, p] = readVarint(b, p)
      f.push([n, b.subarray(p, p + Number(l))])
      p += Number(l)
    }
  }
  return f
}
function varint (v) {
  const o = []
  v = BigInt(v)
  while (v >= 0x80n) {
    o.push(Number(v & 0x7fn) | 0x80)
    v >>= 7n
  }
  o.push(Number(v))
  return o
}
const ld = (n, b) => [...varint((n << 3) | 2), ...varint(b.length), ...b]
const err = (c, m) => ({ status: 409, body: Uint8Array.from([...varint(8), ...varint(c), ...ld(2, enc.encode(m))]) })
const store = new Map()
async function transport ({ url, body }) {
  const f = decode(body)
  const text = (n) => dec.decode(f.find(([x]) => x === n)?.[1] ?? new Uint8Array())
  if (url.endsWith('/listKeyVersions')) {
    const listed = [...store.entries()].filter(([k]) => k.startsWith(`${text(1)}|${text(2)}`))
      .flatMap(([k, e]) => ld(1, [...ld(1, enc.encode(k.slice(text(1).length + 1))), ...varint(16), ...varint(e.version)]))
    return { status: 200, body: Uint8Array.from(listed) }
  }
  if (url.endsWith('/getObject')) {
    const e = store.get(`${text(1)}|${text(2)}`)
    if (!e) return err(4, 'no such key')
    return { status: 200, body: Uint8Array.from(ld(2, [...ld(1, enc.encode(text(2))), ...varint(16), ...varint(e.version), ...ld(3, e.value)])) }
  }
  const it = decode(f.find(([x]) => x === 3)[1])
  const key = dec.decode(it.find(([x]) => x === 1)[1])
  const version = Number(it.find(([x]) => x === 2)?.[1] ?? 0n)
  const value = Uint8Array.from(it.find(([x]) => x === 3)?.[1] ?? [])
  const k = `${text(1)}|${key}`
  if ((store.get(k)?.version ?? 0) !== version) return err(1, 'version mismatch')
  store.set(k, { version: version + 1, value })
  return { status: 200, body: new Uint8Array(0) }
}

const root = path.join(os.tmpdir(), `wdk-rgb-vss-native-${Date.now()}`)
const dir = (n) => {
  const d = path.join(root, n)
  fs.mkdirSync(d, { recursive: true })
  return d
}
const managers = []
const manager = (dataDir, vss = { url: 'https://vss.test/vss', transport }) => {
  // one address per wallet, so the address tells whether a restore brought the same wallet back
  const m = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir, ...ENDPOINTS, vss, reuseAddress: true })
  managers.push(m)
  return m
}
let failures = 0
const ok = (c, m) => {
  console.log(`${c ? 'ok' : 'not ok'} - ${m}`)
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
  // backup, conflicts, restore
  const A = dir('a')
  const ma = manager(A)
  const a = await ma.getAccount()
  const addr = await a.getAddress()
  ok((await a.vssBackup()).version === 1, 'first install backs up v1')
  const mb = manager(dir('b'))
  ok(await code((await mb.getAccount()).vssBackup()) === 'VSS_VERSION_CONFLICT', 'a second install gets a conflict')
  mb.dispose()

  const C = dir('c')
  const c = await manager(C).restoreAccountFromVss()
  ok(await c.getAddress() === addr, 'a restore on a clean directory gives the same address')
  ok((await c.vssBackup()).version === 2, 'the restored wallet backs up v2')
  ok(await code(a.vssBackup()) === 'VSS_VERSION_CONFLICT', 'the stale install now conflicts')
  ok((await a.vssBackupInfo()).serverVersion === 2, 'backup info reads the server version')

  // overwrite: refused while open elsewhere, then keeps the replaced wallet
  const ma2 = manager(A)
  ok(/WalletAlreadyOpen/.test(await code(ma2.restoreAccountFromVss({ overwrite: true }))), 'overwrite refuses a wallet open in another manager')
  ok(replacedIn(A).length === 0 && fs.existsSync(path.join(A, FP)), 'the open wallet stays in place')
  ma.dispose()
  const a2 = await ma2.restoreAccountFromVss({ overwrite: true })
  ok(await a2.getAddress() === addr, 'overwrite after dispose replaces the wallet')
  ok(replacedIn(A).length === 1, 'the replaced wallet is kept aside')
  ok((await a2.vssBackup()).version === 3, 'the overwritten wallet backs up v3')

  // restore into a directory holding only rgb-lib's lock
  const D = dir('d')
  fs.mkdirSync(path.join(D, FP))
  fs.writeFileSync(path.join(D, FP, 'wallet.lock'), '')
  ok(await (await manager(D).restoreAccountFromVss()).getAddress() === addr, 'a restore into a lock-only directory needs no overwrite')

  // a wallet created during the download is not replaced
  const E = dir('e')
  let created = false
  const racing = manager(E, {
    url: 'https://vss.test/vss',
    transport: async (request) => {
      if (!created) {
        created = true
        const other = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir: E, ...ENDPOINTS })
        await other.getAccount()
        other.dispose()
      }
      return transport(request)
    }
  })
  ok(/already holds this wallet/.test(await code(racing.restoreAccountFromVss())), 'a wallet created during the download is not replaced')
  ok(replacedIn(E).length === 0, 'nothing was moved')

  // a replacement stopped halfway is put back at the next start
  const F = dir('f')
  const mf = manager(F)
  await mf.getAccount()
  mf.dispose()
  fs.renameSync(path.join(F, FP), path.join(F, `${FP}.vss-restoring`))
  fs.mkdirSync(path.join(F, FP))
  fs.writeFileSync(path.join(F, FP, 'wallet.lock'), '')
  ok(await (await manager(F).getAccount()).getAddress() === addr, 'an interrupted replacement is put back')
  ok(!fs.existsSync(path.join(F, `${FP}.vss-restoring`)), 'nothing is left under the restoring name')

  // after a file restore: conflict, then replaceVersion
  const G = dir('g')
  const backupFile = path.join(root, 'file.rgb')
  await a2.createBackup({ backupPath: backupFile, password: 'pw' })
  const g = await manager(G).restoreAccountFromBackup({ backupFilePath: backupFile, password: 'pw' })
  ok(await code(g.vssBackup()) === 'VSS_VERSION_CONFLICT', 'after a file restore an upload conflicts')
  const { serverVersion } = await g.vssBackupInfo()
  ok((await g.vssBackup({ replaceVersion: serverVersion })).version === serverVersion + 1, 'replaceVersion uploads over the server version')

} finally {
  for (const m of managers) m.dispose()
  fs.rmSync(root, { recursive: true, force: true })
}

console.log(failures ? `FAILED: ${failures}` : 'ALL OK')
if (failures) Bare.exit(1)
