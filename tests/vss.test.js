import { afterEach, beforeEach, describe, expect, test } from '@jest/globals'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { AssertionError, ValueError, WdkError } from '@tetherto/wdk-wallet'
import { fake, rgbLibError } from './__mocks__/rgb-lib.js'
import WalletManagerRgb, { VssError, WalletAccountRgb } from '../index.js'
import { buildAuthToken } from '../src/vss/auth.js'
import { fetchTransport, VssBackupClient } from '../src/vss/client.js'
import { decodeBackupBlob, encodeBackupBlob } from '../src/vss/blob.js'
import { encodePutObjectRequest } from '../src/vss/protobuf.js'
import { DEFAULT_VSS_SERVER_URL, deriveVssSecrets, VSS_STATE_FILE, vssSettings } from '../src/vss/index.js'
import { pbkdf2 } from '@noble/hashes/pbkdf2.js'
import { sha512 } from '@noble/hashes/sha2.js'
import { ENDPOINTS, MNEMONIC } from './helpers.js'

const mnemonicToSeedSync = (phrase) => pbkdf2(sha512, phrase.normalize('NFKD'), 'mnemonic', { c: 2048, dkLen: 64 })

const OTHER_MNEMONIC = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
const FINGERPRINT = '73c5da0a' // of MNEMONIC

// Fixed test vectors of the VSS format (blob, auth token, protobuf), made with the inputs of `vectorInputs`.
const VECTORS = {
  blob: '010b30557a9fc4e90e33587da2c7ec11365b80a5caef14395e83a8cdf2173c6186abd0f51a3f6489aed3f81d42678cb1d6fb2045f5fbf973d406d54c529f2bae0cacd914e28350e521700cc17c18f5389b59a9e11d602e065fba38c41a86f0300817eace487d5b4909e8c583b0af49a96157629ff3a16afd9b2d52f49cd83b704082e9108ab5f0a6cb78adf84ce80458f3ac892fc6ac6397a3c7827c6e7e87b5c4a6dee145f0a8cc1decbd4c78a74ef78537b98a2f8155b3b08675c5f7d0e1ccdc22258077ec0ec93a1bb7335ed724747bfb71542d019589a584e10a31baf776163f48ecfb16033a4d921dd160e719d7df5b14c5589be4ed449de25518b87a911c495d4610f8ee8cb569b2ad2ca11f05b6520b106803e5d536971dc40002fe8d9d2f49b4d33d7df815f725a77173a5494676e70353fafbeecc3dd98540f750c5a2bf001e23c28737c9dacdac5e3e88983a6fe1f310b4fe94968f2b557e57155841587aabf1faa3684b45df66f6bdca93aee6e3e2fa11d5c555e326b516bbfa733dd94e79a06b2c0a46',
  token: '0284bf7562262bbd6940085748f3be6afa52ae317155181ece31b66351ccffa4b08b2b511b1e3bbaa5002ebce9e8c4ad41ec03a69c0739938577105c883f2897d942803c36c06f808785ad273c1e5fa615f1fbf6142229a2b74f43a752b2f89dab1700000000',
  put: '0a01731a0c0a016b10031a0500070e151c'
}

// HMAC-SHA256 of the BIP-39 seed of MNEMONIC (computed apart, with Python's hashlib)
const SEED_SECRETS = {
  signingKey: 'be5145d6e89380b0dc21e9c95ed233bd3098705dea501cae4a81d61f4a8afcc9',
  password: 'dc42284884d87421356e82a486c4161b5360e6dbb62927ff40c2ca300403fae4'
}

function vectorInputs () {
  let n = 0
  return {
    random: (length) => Uint8Array.from({ length }, () => (n++ * 37 + 11) & 255),
    key: Uint8Array.from({ length: 32 }, (_, i) => i + 1),
    payload: Uint8Array.from({ length: 300 }, (_, i) => (i * 7) & 255)
  }
}

const hex = (bytes) => Buffer.from(bytes).toString('hex')

// ----------------------------------------------------------------------------
// A VSS server in memory: getObject / putObjects with vss-server's versioning
// ----------------------------------------------------------------------------

function readVarint (bytes, pos) {
  let result = 0n
  let shift = 0n
  for (;;) {
    const b = bytes[pos++]
    result |= BigInt(b & 0x7f) << shift
    if (!(b & 0x80)) return [result, pos]
    shift += 7n
  }
}

function decode (bytes) {
  const fields = []
  let pos = 0
  while (pos < bytes.length) {
    let tag
    ;[tag, pos] = readVarint(bytes, pos)
    const field = Number(tag >> 3n)
    if ((tag & 7n) === 0n) {
      let value
      ;[value, pos] = readVarint(bytes, pos)
      fields.push([field, value])
    } else {
      let length
      ;[length, pos] = readVarint(bytes, pos)
      fields.push([field, bytes.subarray(pos, pos + Number(length))])
      pos += Number(length)
    }
  }
  return fields
}

function varint (value) {
  const out = []
  let v = BigInt(value)
  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn) | 0x80)
    v >>= 7n
  }
  out.push(Number(v))
  return out
}

function lengthDelimited (field, bytes) {
  return [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes]
}

function errorResponse (code, message) {
  return { status: 409, body: Uint8Array.from([...varint(8), ...varint(code), ...lengthDelimited(2, Buffer.from(message))]) }
}

function vssServer () {
  const store = new Map()
  const server = {
    store,
    requests: [],
    // runs before a put is answered; may throw (lost response) after storing
    afterPut: null,
    async transport ({ url, body, headers }) {
      server.requests.push({ url, headers })
      const fields = decode(body)
      const text = (n) => Buffer.from(fields.find(([f]) => f === n)?.[1] ?? []).toString()
      if (url.endsWith('/listKeyVersions')) {
        server.lists = (server.lists ?? 0) + 1
        const storeId = text(1)
        const prefix = text(2)
        // the versions of the keys with the prefix, without their values
        const listed = [...store.entries()]
          .filter(([k]) => k.startsWith(`${storeId}|${prefix}`))
          .flatMap(([k, entry]) => lengthDelimited(1, [...lengthDelimited(1, Buffer.from(k.slice(storeId.length + 1))),
            ...varint(16), ...varint(entry.version)]))
        return { status: 200, body: Uint8Array.from(listed) }
      }
      if (url.endsWith('/getObject')) {
        const entry = store.get(`${text(1)}|${text(2)}`)
        if (!entry) return errorResponse(4, 'no such key')
        const kv = [...lengthDelimited(1, Buffer.from(text(2))), ...varint(16), ...varint(entry.version),
          ...lengthDelimited(3, entry.value)]
        return { status: 200, body: Uint8Array.from(lengthDelimited(2, kv)) }
      }
      const storeId = text(1)
      const item = decode(fields.find(([f]) => f === 3)[1])
      const key = Buffer.from(item.find(([f]) => f === 1)[1]).toString()
      const version = Number(item.find(([f]) => f === 2)?.[1] ?? 0n)
      const value = Uint8Array.from(item.find(([f]) => f === 3)?.[1] ?? [])
      const current = store.get(`${storeId}|${key}`)
      if ((current?.version ?? 0) !== version) return errorResponse(1, 'version mismatch')
      store.set(`${storeId}|${key}`, { version: version + 1, value })
      if (server.afterPut) {
        const hook = server.afterPut
        server.afterPut = null
        await hook()
      }
      return { status: 200, body: new Uint8Array(0) }
    }
  }
  return server
}

// ----------------------------------------------------------------------------

describe('VSS format', () => {
  test('blob, auth token and protobuf match the fixed vectors byte for byte', () => {
    const { random, key, payload } = vectorInputs()
    expect(hex(encodeBackupBlob(payload, 'abcd1234', key, random).bytes)).toBe(VECTORS.blob)
    expect(buildAuthToken(key, 1700000000)).toBe(VECTORS.token)
    expect(hex(encodePutObjectRequest({
      storeId: 's', transactionItems: [{ key: 'k', version: 3, value: payload.subarray(0, 5) }], deleteItems: []
    }))).toBe(VECTORS.put)
  })

  test('decrypts the vector blob, and only for its wallet and key', () => {
    const { key, payload } = vectorInputs()
    const blob = Buffer.from(VECTORS.blob, 'hex')
    expect(hex(decodeBackupBlob(blob, 'abcd1234', key))).toBe(hex(payload))
    expect(() => decodeBackupBlob(blob, 'ffffffff', key)).toThrow(/different wallet/)
    expect(() => decodeBackupBlob(blob, 'abcd1234', new Uint8Array(32).fill(9))).toThrow(VssError)
    expect(() => decodeBackupBlob(blob.subarray(0, 60), 'abcd1234', key)).toThrow(/truncated|Truncated/)
  })

  test('derives the secrets from the 64-byte seed', () => {
    const secrets = deriveVssSecrets(mnemonicToSeedSync(MNEMONIC))
    expect(hex(secrets.signingKey)).toBe(SEED_SECRETS.signingKey)
    expect(secrets.password).toBe(SEED_SECRETS.password)
    expect(() => deriveVssSecrets(MNEMONIC)).toThrow(/64-byte seed/)
    expect(() => deriveVssSecrets(new Uint8Array(32))).toThrow(/64-byte seed/)
  })

  test('checks the vss option', () => {
    expect(vssSettings(undefined, 'regtest')).toBeNull()
    expect(vssSettings(undefined, 'signet_custom')).toBeNull()
    expect(vssSettings(null, 'mainnet')).toBeNull()
    for (const network of ['mainnet', 'signet', 'utexo', 'testnet', 'testnet4']) {
      expect(vssSettings(undefined, network)).toEqual({ url: DEFAULT_VSS_SERVER_URL })
    }
    expect(vssSettings({ storeId: 's' }, 'signet')).toMatchObject({ url: DEFAULT_VSS_SERVER_URL, storeId: 's' })
    expect(() => vssSettings({ storeId: 's' }, 'regtest')).toThrow(/required on regtest/)
    expect(DEFAULT_VSS_SERVER_URL).toBe('https://dev.vss-server.mint.utexo.com/vss')
    expect(() => vssSettings({ url: 'ftp://x' })).toThrow(/vss.url/)
    expect(() => vssSettings({ url: 'https://x', storeId: '' })).toThrow(/storeId/)
    expect(() => vssSettings({ url: 'https://x', signingKey: 'zz' })).toThrow(/signingKey/)
    expect(vssSettings({ url: 'https://x/vss' }).url).toBe('https://x/vss')
  })
})

describe('VSS transport', () => {
  test('stops reading a response without Content-Length once it passes the limit', async () => {
    const realFetch = globalThis.fetch
    let pulled = 0
    let signal
    globalThis.fetch = async (url, init) => {
      signal = init.signal
      // an endless chunked body
      return new Response(new ReadableStream({
        pull (controller) {
          pulled++
          controller.enqueue(new Uint8Array(1024))
        }
      }), { status: 200 })
    }
    try {
      const request = { url: 'https://vss.test/vss/getObject', body: new Uint8Array(0), headers: {}, timeoutMs: 5000 }
      await expect(fetchTransport({ ...request, maxResponseBytes: 10 * 1024 })).rejects.toThrow(/too large/i)
      expect(pulled).toBeLessThan(20)
      expect(signal.aborted).toBe(true)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  test('a timeout while the body is read cancels the body, then aborts', async () => {
    const realFetch = globalThis.fetch
    let cancelled = false
    let signal
    globalThis.fetch = async (url, init) => {
      signal = init.signal
      // a body that starts, then stalls
      let sent = false
      return new Response(new ReadableStream({
        pull (controller) {
          if (sent) return new Promise(() => {})
          sent = true
          controller.enqueue(new Uint8Array(8))
        },
        cancel () { cancelled = true }
      }), { status: 200 })
    }
    try {
      const request = { url: 'https://vss.test/vss/getObject', body: new Uint8Array(0), headers: {}, timeoutMs: 50 }
      await expect(fetchTransport({ ...request, maxResponseBytes: 1024 })).rejects.toThrow(/timed out/)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(cancelled).toBe(true)
      expect(signal.aborted).toBe(true)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  test('returns a body within the limit', async () => {
    const realFetch = globalThis.fetch
    globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]), { status: 409 })
    try {
      const request = { url: 'https://vss.test/vss/getObject', body: new Uint8Array(0), headers: {}, timeoutMs: 5000 }
      const response = await fetchTransport({ ...request, maxResponseBytes: 3 })
      expect(response).toEqual({ status: 409, body: new Uint8Array([1, 2, 3]) })
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe('VSS backup and restore', () => {
  let server
  const managers = []

  function walletOf (dataDir, { mnemonic = MNEMONIC, vss } = {}) {
    const manager = new WalletManagerRgb(mnemonic, {
      network: 'regtest',
      dataDir,
      ...ENDPOINTS,
      vss: vss === undefined ? { url: 'https://vss.test/vss', transport: server.transport } : vss
    })
    managers.push(manager)
    return manager
  }

  // the native wallet's backup(): writes `archive` as the backup file
  function backupWrites (account, archive) {
    fake.wallets.at(-1).results.backup = (path) => writeFileSync(path, archive)
    fake.wallets.at(-1).results.backupInfo = false
    return account
  }

  // the native restoreBackup(): creates the wallet directory and records the archive
  function restoreCreatesWallet (restored = []) {
    fake.onRestore = (file, password, targetDir) => {
      restored.push({ archive: readFileSync(file).toString(), password })
      mkdirSync(join(targetDir, FINGERPRINT), { recursive: true })
      writeFileSync(join(targetDir, FINGERPRINT, 'rgb_lib_db'), 'restored')
    }
    return restored
  }

  const fresh = () => mkdtempSync(join(tmpdir(), 'wdk-rgb-vss-'))

  beforeEach(() => {
    fake.reset()
    server = vssServer()
  })

  afterEach(() => {
    for (const manager of managers.splice(0)) manager.dispose()
  })

  test('is off with vss: null, and on regtest without a server', async () => {
    const off = await walletOf(fresh(), { vss: null }).getAccount()
    await expect(off.vssBackup()).rejects.toMatchObject({ code: 'VSS_DISABLED' })
    await expect(walletOf(fresh(), { vss: null }).restoreAccountFromVss()).rejects.toMatchObject({ code: 'VSS_DISABLED' })

    const regtest = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir: fresh(), ...ENDPOINTS })
    managers.push(regtest)
    await expect(regtest.restoreAccountFromVss()).rejects.toMatchObject({ code: 'VSS_DISABLED' })
  })

  test('uses the default server on the other networks', async () => {
    const requests = []
    const signet = new WalletManagerRgb(MNEMONIC, { network: 'signet', dataDir: fresh(), ...ENDPOINTS,
      vss: { transport: async (request) => { requests.push(request.url); return server.transport(request) } } })
    managers.push(signet)
    await expect(signet.restoreAccountFromVss()).rejects.toMatchObject({ code: 'VSS_BACKUP_NOT_FOUND' })
    expect(requests).toEqual([`${DEFAULT_VSS_SERVER_URL}/getObject`])

    // without the option at all, VSS is on: the local part answers without a server
    const mainnet = new WalletManagerRgb(MNEMONIC, { network: 'mainnet', dataDir: fresh(), ...ENDPOINTS })
    managers.push(mainnet)
    expect(await (await mainnet.getAccount()).vssBackupInfo({ offline: true })).toMatchObject({ knownVersion: null, backupRequired: true })
  })

  test('a wallet opened from the seed shares the backup of its seed phrase', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'from-phrase').vssBackup()

    const seed = new WalletManagerRgb(mnemonicToSeedSync(MNEMONIC), {
      network: 'regtest', dataDir: fresh(), ...ENDPOINTS, vss: { url: 'https://vss.test/vss', transport: server.transport }
    })
    managers.push(seed)
    restoreCreatesWallet()
    const account = await seed.restoreAccountFromVss()
    expect(fake.restored.at(-1).password).toBe(SEED_SECRETS.password)
    expect(await backupWrites(account, 'from-seed').vssBackup()).toEqual({ version: 2 })
  })

  test('uploads rgb-lib\'s archive, then each new backup over the version it knows', async () => {
    const dataDir = fresh()
    const account = backupWrites(await walletOf(dataDir).getAccount(), 'archive-1')

    expect(await account.vssBackupInfo()).toMatchObject({ backupExists: false, serverVersion: null, knownVersion: null })
    expect(await account.vssBackup()).toEqual({ version: 1 })

    const [[storeKey, entry]] = server.store
    expect(storeKey).toBe(`wallet_${FINGERPRINT}_regtest_taproot_wdk|backup/wallet/${FINGERPRINT}/regtest`)
    const secrets = deriveVssSecrets(mnemonicToSeedSync(MNEMONIC))
    expect(Buffer.from(decodeBackupBlob(entry.value, FINGERPRINT, secrets.signingKey)).toString()).toBe('archive-1')
    // the archive is made with the derived password, in a temporary file that is removed
    const backupCall = fake.wallets.at(-1).calls.find(([name]) => name === 'backup')
    expect(backupCall[2]).toBe(secrets.password)
    expect(existsSync(backupCall[1])).toBe(false)
    expect(server.requests[0].headers.authorization).toMatch(/^02|^03/)

    fake.wallets.at(-1).results.backup = (path) => writeFileSync(path, 'archive-2')
    expect(await account.vssBackup()).toEqual({ version: 2 })
    expect(await account.vssBackupInfo()).toEqual({
      backupExists: true, serverVersion: 2, knownVersion: 2, backupRequired: false, lastBackupError: null
    })
  })

  test('a file backup does not stand for a VSS upload', async () => {
    const account = backupWrites(await walletOf(fresh()).getAccount(), 'a')
    const wallet = fake.wallets.at(-1)

    // only a file backup: the server has nothing
    wallet.results.backupInfo = true
    await account.createBackup({ backupPath: join(fresh(), 'f.rgb'), password: 'pw' })
    wallet.results.backupInfo = false
    expect(await account.vssBackupInfo()).toMatchObject({ backupExists: false, knownVersion: null, backupRequired: true })

    await account.vssBackup()
    expect((await account.vssBackupInfo()).backupRequired).toBe(false)

    // the wallet changes, then a file backup clears rgb-lib's flag: the server copy is still behind
    wallet.results.backupInfo = true
    await account.createBackup({ backupPath: join(fresh(), 'f.rgb'), password: 'pw' })
    wallet.results.backupInfo = false
    expect(await account.vssBackupInfo()).toMatchObject({ serverVersion: 1, knownVersion: 1, backupRequired: true })

    await account.vssBackup()
    expect((await account.vssBackupInfo()).backupRequired).toBe(false)
  })

  test('a file backup marks a VSS upload due even if backupInfo() said nothing changed', async () => {
    const account = backupWrites(await walletOf(fresh()).getAccount(), 'a')
    await account.vssBackup()
    expect((await account.vssBackupInfo()).backupRequired).toBe(false)

    // backupInfo() answers false, and another operation changes the wallet before the file backup clears the flag
    fake.wallets.at(-1).results.backupInfo = false
    await account.createBackup({ backupPath: join(fresh(), 'f.rgb'), password: 'pw' })
    expect(await account.vssBackupInfo()).toMatchObject({ serverVersion: 1, knownVersion: 1, backupRequired: true })
  })

  test('a change marked while an upload runs keeps the backup due', async () => {
    const account = backupWrites(await walletOf(fresh()).getAccount(), 'a')
    const wallet = fake.wallets.at(-1)
    wallet.results.backupInfo = false

    // while the upload is on the wire, the wallet changes and a file backup is made
    server.afterPut = async () => {
      wallet.results.backupInfo = true
      await account.createBackup({ backupPath: join(fresh(), 'f.rgb'), password: 'pw' })
      wallet.results.backupInfo = false
    }
    expect(await account.vssBackup()).toEqual({ version: 1 })
    expect(await account.vssBackupInfo()).toMatchObject({ serverVersion: 1, knownVersion: 1, backupRequired: true })

    // the next upload carries the change
    expect(await account.vssBackup()).toEqual({ version: 2 })
    expect((await account.vssBackupInfo()).backupRequired).toBe(false)
  })

  test('another install of the same seed phrase cannot replace the backup', async () => {
    const first = backupWrites(await walletOf(fresh()).getAccount(), 'first')
    await first.vssBackup()

    const other = backupWrites(await walletOf(fresh()).getAccount(), 'second')
    const error = await other.vssBackup().catch((e) => e)
    expect(error).toBeInstanceOf(VssError)
    expect(error.code).toBe('VSS_VERSION_CONFLICT')
    expect((await other.vssBackupInfo()).lastBackupError).toMatch(/not restored/)
    const [[, entry]] = server.store
    expect(Buffer.from(decodeBackupBlob(entry.value, FINGERPRINT, deriveVssSecrets(mnemonicToSeedSync(MNEMONIC)).signingKey)).toString())
      .toBe('first')
  })

  test('a lost response does not turn into a conflict with ourselves', async () => {
    const account = backupWrites(await walletOf(fresh()).getAccount(), 'a')
    server.afterPut = async () => { throw new Error('connection reset') }
    await expect(account.vssBackup()).rejects.toMatchObject({ code: 'VSS_NETWORK' })
    expect((await account.vssBackupInfo()).backupRequired).toBe(true)
    expect(await account.vssBackup()).toEqual({ version: 2 })
  })

  test('restores into an empty data directory, and the restored wallet can upload again', async () => {
    const first = backupWrites(await walletOf(fresh()).getAccount(), 'wallet-state')
    await first.vssBackup()

    const dataDir = fresh()
    const restored = restoreCreatesWallet()
    const manager = walletOf(dataDir)
    const account = await manager.restoreAccountFromVss()

    expect(account).toBe(await manager.getAccount())
    expect(restored).toEqual([{ archive: 'wallet-state', password: deriveVssSecrets(mnemonicToSeedSync(MNEMONIC)).password }])
    // the temporary archive is gone; the state knows the restored version
    expect(fake.restored[0].targetDir).toBe(dataDir)
    expect(existsSync(fake.restored[0].backupPath)).toBe(false)
    const state = JSON.parse(readFileSync(join(dataDir, FINGERPRINT, VSS_STATE_FILE), 'utf8'))
    expect(Object.values(state.targets)).toEqual([{ version: 1, attempts: [] }])

    backupWrites(account, 'after-restore')
    expect(await account.vssBackup()).toEqual({ version: 2 })
  })

  test('refuses to replace a local wallet unless asked, and replaces it with overwrite', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'server-copy').vssBackup()

    const dataDir = fresh()
    mkdirSync(join(dataDir, FINGERPRINT))
    writeFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'local')
    restoreCreatesWallet()

    const manager = walletOf(dataDir)
    await expect(manager.restoreAccountFromVss()).rejects.toThrow(AssertionError)
    await expect(manager.restoreAccountFromVss({ overwrite: 'yes' })).rejects.toThrow(/overwrite/)

    await manager.restoreAccountFromVss({ overwrite: true })
    expect(readFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'utf8')).toBe('restored')
    expect(fake.restored).toHaveLength(1)
    await expect(manager.restoreAccountFromVss({ overwrite: true })).rejects.toThrow(/already open/)
  })

  test('restores into a directory left with only rgb-lib\'s lock, without overwrite', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'server-copy').vssBackup()

    const dataDir = fresh()
    mkdirSync(join(dataDir, FINGERPRINT))
    writeFileSync(join(dataDir, FINGERPRINT, 'wallet.lock'), '')
    restoreCreatesWallet()

    await walletOf(dataDir).restoreAccountFromVss()
    expect(readFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'utf8')).toBe('restored')
  })

  test('getAccount during a VSS restore waits for it and returns the restored account', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'server-copy').vssBackup()

    const restored = restoreCreatesWallet()
    const restoredAtOpen = []
    fake.onOpen = () => restoredAtOpen.push(restored.length)
    const manager = walletOf(fresh())
    const restoring = manager.restoreAccountFromVss()
    const opening = manager.getAccount()
    const [account, other] = await Promise.all([restoring, opening])
    expect(other).toBe(account)
    expect(restoredAtOpen).toEqual([1])
    await expect(manager.restoreAccountFromVss({ overwrite: true })).rejects.toThrow(/already open/)
  })

  test('does not replace a wallet created during the download, without overwrite', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'server-copy').vssBackup()

    const dataDir = fresh()
    restoreCreatesWallet()
    const transport = server.transport
    const delayed = walletOf(dataDir, {
      vss: {
        url: 'https://vss.test/vss',
        // another wallet manager creates the wallet while the backup downloads
        transport: async (request) => {
          mkdirSync(join(dataDir, FINGERPRINT), { recursive: true })
          writeFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'local')
          return transport(request)
        }
      }
    })

    await expect(delayed.restoreAccountFromVss()).rejects.toThrow(AssertionError)
    expect(readFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'utf8')).toBe('local')
    expect(fake.restored).toHaveLength(0)
  })

  test('does not replace a wallet that another wallet manager has open', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'server-copy').vssBackup()

    const dataDir = fresh()
    mkdirSync(join(dataDir, FINGERPRINT))
    writeFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'local')
    restoreCreatesWallet()
    fake.onOpen = () => { throw rgbLibError('WalletAlreadyOpen', `Wallet in ${dataDir} is already open`) }

    await expect(walletOf(dataDir).restoreAccountFromVss({ overwrite: true })).rejects.toMatchObject({ code: 'WalletAlreadyOpen' })
    expect(readFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'utf8')).toBe('local')
    expect(fake.restored).toHaveLength(0)
  })

  test('puts the local wallet back when the backup does not open', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'server-copy').vssBackup()

    const dataDir = fresh()
    mkdirSync(join(dataDir, FINGERPRINT))
    writeFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'local')
    fake.onRestore = (file, password, targetDir) => {
      mkdirSync(join(targetDir, FINGERPRINT))
      throw rgbLibError('WrongPassword')
    }

    const manager = walletOf(dataDir)
    const error = await manager.restoreAccountFromVss({ overwrite: true }).catch((e) => e)
    expect(error).toMatchObject({ code: 'INVALID_BACKUP' })
    expect(readFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'utf8')).toBe('local')
  })

  test('reports a missing backup, and a backup of another seed phrase as invalid', async () => {
    await expect(walletOf(fresh()).restoreAccountFromVss()).rejects.toMatchObject({ code: 'VSS_BACKUP_NOT_FOUND' })

    // same store and key, other secrets
    const vss = { url: 'https://vss.test/vss', transport: server.transport, storeId: 'shared' }
    await backupWrites(await walletOf(fresh(), { vss }).getAccount(), 'x').vssBackup()
    const [[, entry]] = server.store
    const other = walletOf(fresh(), { mnemonic: OTHER_MNEMONIC, vss })
    const otherFingerprint = (await other.getAccount()).keyPair.masterFingerprint
    other.dispose()
    server.store.set(`shared|backup/wallet/${hex(otherFingerprint)}/regtest`, entry)
    const again = walletOf(fresh(), { mnemonic: OTHER_MNEMONIC, vss })
    await expect(again.restoreAccountFromVss()).rejects.toMatchObject({ code: 'INVALID_BACKUP' })
  })

  test('after losing track of the server version, an upload replaces the version it is given', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'first').vssBackup()

    // a restore from a backup file: the wallet knows no server version
    const dataDir = fresh()
    fake.onRestore = (file, password, targetDir) => mkdirSync(join(targetDir, FINGERPRINT), { recursive: true })
    const account = backupWrites(await walletOf(dataDir).restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' }), 'local')
    await expect(account.vssBackup()).rejects.toMatchObject({ code: 'VSS_VERSION_CONFLICT' })

    const info = await account.vssBackupInfo()
    expect(info).toMatchObject({ serverVersion: 1, knownVersion: null, backupRequired: true })
    expect(info.lastBackupError).toMatch(/conflict|not restored/i)

    expect(() => account.vssBackup({ replaceVersion: 0 })).toThrow(ValueError)
    expect(() => account.vssBackup({ replaceVersion: '1' })).toThrow(ValueError)
    // a version the server does not hold still conflicts
    await expect(account.vssBackup({ replaceVersion: 7 })).rejects.toMatchObject({ code: 'VSS_VERSION_CONFLICT' })

    expect(await account.vssBackup({ replaceVersion: info.serverVersion })).toEqual({ version: 2 })
    expect(await account.vssBackupInfo()).toMatchObject({ knownVersion: 2, backupRequired: false, lastBackupError: null })
    const [[, entry]] = server.store
    expect(Buffer.from(decodeBackupBlob(entry.value, FINGERPRINT, deriveVssSecrets(mnemonicToSeedSync(MNEMONIC)).signingKey)).toString())
      .toBe('local')
  })

  test('overwrite keeps the replaced wallet aside', async () => {
    await backupWrites(await walletOf(fresh()).getAccount(), 'server-copy').vssBackup()

    const dataDir = fresh()
    mkdirSync(join(dataDir, FINGERPRINT))
    writeFileSync(join(dataDir, FINGERPRINT, 'rgb_lib_db'), 'local')
    restoreCreatesWallet()

    await walletOf(dataDir).restoreAccountFromVss({ overwrite: true })
    const kept = readdirSync(dataDir).filter((name) => name.startsWith(`${FINGERPRINT}.vss-replaced-`))
    expect(kept).toHaveLength(1)
    expect(readFileSync(join(dataDir, kept[0], 'rgb_lib_db'), 'utf8')).toBe('local')
    expect(existsSync(join(dataDir, `${FINGERPRINT}.vss-restoring`))).toBe(false)
  })

  test('a restore stopped halfway is put back, or finished, at the next start', async () => {
    // stopped before the backup was installed: the wallet goes back
    const stopped = fresh()
    mkdirSync(join(stopped, `${FINGERPRINT}.vss-restoring`))
    writeFileSync(join(stopped, `${FINGERPRINT}.vss-restoring`, 'rgb_lib_db'), 'local')
    mkdirSync(join(stopped, FINGERPRINT))
    writeFileSync(join(stopped, FINGERPRINT, 'wallet.lock'), '')
    await walletOf(stopped).getAccount()
    expect(readFileSync(join(stopped, FINGERPRINT, 'rgb_lib_db'), 'utf8')).toBe('local')
    expect(readdirSync(stopped)).toEqual([FINGERPRINT])

    // another process holds the directory: nothing is touched until it is done
    const busy = fresh()
    mkdirSync(join(busy, `${FINGERPRINT}.vss-restoring`))
    mkdirSync(join(busy, FINGERPRINT))
    writeFileSync(join(busy, FINGERPRINT, 'restore.in_progress'), '')
    fake.onOpen = () => { throw rgbLibError('WalletAlreadyOpen', `Wallet in ${busy} is already open`) }
    await expect(walletOf(busy).restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' })).rejects.toMatchObject({ code: 'WalletAlreadyOpen' })
    expect(readdirSync(join(busy, FINGERPRINT))).toEqual(['restore.in_progress'])
    expect(existsSync(join(busy, `${FINGERPRINT}.vss-restoring`))).toBe(true)
    fake.onOpen = null

    // stopped after it: the restored wallet stays, the replaced one is kept aside
    const done = fresh()
    mkdirSync(join(done, `${FINGERPRINT}.vss-restoring`))
    writeFileSync(join(done, `${FINGERPRINT}.vss-restoring`, 'rgb_lib_db'), 'local')
    mkdirSync(join(done, FINGERPRINT))
    writeFileSync(join(done, FINGERPRINT, 'rgb_lib_db'), 'restored')
    await walletOf(done).getAccount()
    expect(readFileSync(join(done, FINGERPRINT, 'rgb_lib_db'), 'utf8')).toBe('restored')
    expect(readdirSync(done).filter((name) => name.includes('.vss-replaced-'))).toHaveLength(1)
  })

  test('backup info asks the server for the version only, or nothing offline', async () => {
    const account = backupWrites(await walletOf(fresh()).getAccount(), 'a')
    await account.vssBackup()
    server.requests.length = 0

    expect(await account.vssBackupInfo()).toMatchObject({ backupExists: true, serverVersion: 1, backupRequired: false })
    expect(server.requests.map((r) => r.url.split('/').pop())).toEqual(['listKeyVersions'])

    server.requests.length = 0
    expect(await account.vssBackupInfo({ offline: true })).toEqual({
      backupExists: null, serverVersion: null, knownVersion: 1, backupRequired: false, lastBackupError: null
    })
    expect(server.requests).toHaveLength(0)
  })

  test('the version of a key is not that of a key it prefixes', async () => {
    const key = deriveVssSecrets(mnemonicToSeedSync(MNEMONIC)).signingKey
    const client = (network) => new VssBackupClient({ serverUrl: 'https://vss.test/vss', storeId: 's', signingKey: key, fingerprint: FINGERPRINT, network },
      { transport: server.transport })
    await client('testnet4').write(new Uint8Array([1]), undefined)
    expect(await client('testnet').version()).toBeUndefined()
    expect(await client('testnet4').version()).toBe(1)
  })

  test('an upload the account is disposed during does not save, and keeps its own key', async () => {
    const dataDir = fresh()
    const account = backupWrites(await walletOf(dataDir).getAccount(), 'a')
    server.afterPut = () => account.dispose()
    expect(await account.vssBackup()).toEqual({ version: 1 })
    // the version was not recorded: the state still reads as pending, and the next upload recognizes its own
    const state = JSON.parse(readFileSync(join(dataDir, FINGERPRINT, VSS_STATE_FILE), 'utf8'))
    expect(state.pending).toBe(true)
    // the request went out signed with the real key, not an erased one
    expect(server.requests.at(-1).headers.authorization.slice(0, 66)).not.toMatch(/^0+$/)
  })

  test('the last upload error outlives the account', async () => {
    const dataDir = fresh()
    const account = backupWrites(await walletOf(dataDir).getAccount(), 'a')
    server.afterPut = async () => { throw new Error('connection reset') }
    await expect(account.vssBackup()).rejects.toMatchObject({ code: 'VSS_NETWORK' })
    managers.splice(0).forEach((manager) => manager.dispose())

    const again = await walletOf(dataDir).getAccount()
    expect((await again.vssBackupInfo({ offline: true })).lastBackupError).toMatch(/connection reset/)
  })

  test('removes stale temporary files, and keeps recent ones', async () => {
    const dataDir = fresh()
    const account = backupWrites(await walletOf(dataDir).getAccount(), 'a')
    const old = join(dataDir, '.vss-backup-0011aabb.tmp')
    const recent = join(dataDir, '.vss-restore-ccdd.tmp')
    writeFileSync(old, 'x')
    writeFileSync(recent, 'x')
    const twoHoursAgo = (Date.now() - 2 * 3600_000) / 1000
    utimesSync(old, twoHoursAgo, twoHoursAgo)
    await account.vssBackup()
    expect(existsSync(old)).toBe(false)
    expect(existsSync(recent)).toBe(true)
  })

  test('refuses a signing key in the vss option, and its errors are WDK errors', () => {
    expect(() => vssSettings({ url: 'https://x', signingKey: 'a'.repeat(64) })).toThrow(/derived from the seed/)
    expect(new VssError('VSS_ERROR', 'x')).toBeInstanceOf(WdkError)
  })

  test('a file restore forgets the server version that came inside the archive', async () => {
    const dataDir = fresh()
    fake.onRestore = (file, password, targetDir) => {
      mkdirSync(join(targetDir, FINGERPRINT), { recursive: true })
      writeFileSync(join(targetDir, FINGERPRINT, VSS_STATE_FILE),
        JSON.stringify({ pending: false, targets: { ['a'.repeat(64)]: { version: 7, attempts: [] } } }))
    }
    await walletOf(dataDir).restoreAccountFromBackup({ backupFilePath: '/b.rgb', password: 'pw' })
    expect(existsSync(join(dataDir, FINGERPRINT, VSS_STATE_FILE))).toBe(false)

    const other = fresh()
    const account = await WalletAccountRgb.fromBackup(MNEMONIC, {
      network: 'regtest', dataDir: other, ...ENDPOINTS, backupFilePath: '/b.rgb', password: 'pw'
    })
    expect(existsSync(join(other, FINGERPRINT, VSS_STATE_FILE))).toBe(false)

    // restoreFromBackup into another directory
    const third = fresh()
    account.restoreFromBackup({ backupFilePath: '/b.rgb', password: 'pw', dataDir: third })
    expect(existsSync(join(third, FINGERPRINT, VSS_STATE_FILE))).toBe(false)
    account.dispose()
  })
})
