import { describe, expect, test } from '@jest/globals'
import { ValueError } from '@tetherto/wdk-wallet'
import { base64 } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { tmpdir } from 'os'
import WalletManagerRgb, { getPsbtTxid } from '../index.js'
import { buildPsbt, ENDPOINTS, MNEMONIC, RECIPIENT_SCRIPT } from './helpers.js'

// The global map of a psbt that rgb-lib built on regtest for a bitcoin send, and its txid (computed separately).
const PSBT = 'cHNidP8BAIkCAAAAAYIohX/32LENWP3OnIY+p1ATpqbt9xvk3HeE/+kNCxWmBgAAAAD9////AhAnAAAAAAAAIlEgrq5G7rDmZec8fIczcBeD0z/PYF2oVb/OBXQ7fRZhzZzslfUFAAAAACJRIGRAZc4LIRmYx7LWMtqLAdN/N+43kf5VH1tyWrttWsocBwEAAAA='
const TXID = '4c262e9e5852d9b4657416690d38e94aec7978fe4eae0554abbb64dbc0f3cbfd'

const bytes = () => Buffer.from(PSBT, 'base64')
const encode = b => b.toString('base64')

describe('getPsbtTxid', () => {
  test('returns the txid', () => {
    expect(getPsbtTxid(PSBT)).toBe(TXID)
  })

  test('ignores what follows the global map, so signatures do not change it', () => {
    for (const extra of [[0x00], [1, 2], [1, 2, 3]]) {
      expect(getPsbtTxid(encode(Buffer.concat([bytes(), Buffer.from(extra)])))).toBe(TXID)
    }
  })

  test('is the id of the transaction the psbt builds', async () => {
    const manager = new WalletManagerRgb(MNEMONIC, { network: 'regtest', dataDir: tmpdir(), ...ENDPOINTS })
    const psbt = buildPsbt(manager.seed, {
      inputs: [{ coin: 1, index: 3, amount: 100_000n }],
      outputs: [{ script: RECIPIENT_SCRIPT, amount: 30_000n }, { coin: 1, index: 4, amount: 69_000n }]
    })
    expect(getPsbtTxid(psbt)).toBe(Transaction.fromPSBT(base64.decode(psbt)).id)
    await manager.dispose()
  })

  test('reads a transaction longer than 252 bytes', () => {
    const tx = Buffer.concat([
      Buffer.from('02000000', 'hex'),
      Buffer.from([1]),
      Buffer.alloc(36, 7),
      Buffer.from('00fdffffff', 'hex'),
      Buffer.from([8]),
      ...Array.from({ length: 8 }, () => Buffer.concat([Buffer.alloc(8, 1), Buffer.from([34]), Buffer.alloc(34, 2)])),
      Buffer.alloc(4)
    ])
    const size = Buffer.from([0xfd, tx.length & 0xff, tx.length >> 8])
    const psbt = Buffer.concat([Buffer.from('70736274ff0100', 'hex'), size, tx, Buffer.from([0])])
    expect(getPsbtTxid(encode(psbt))).toMatch(/^[0-9a-f]{64}$/)
  })

  test('rejects anything else with a ValueError', () => {
    const signed = bytes()
    // The scriptSig length of the only input.
    signed[8 + 4 + 1 + 36] = 1
    const cases = [
      undefined,
      1,
      '',
      'not base64',
      `${PSBT}=`,
      'cHNi',
      encode(Buffer.from('70736274ff00', 'hex')),
      encode(Buffer.concat([Buffer.from([0]), bytes().subarray(1)])),
      encode(bytes().subarray(0, 60)),
      encode(signed),
      encode(Buffer.concat([bytes().subarray(0, -1), bytes().subarray(5, -1), Buffer.from([0])]))
    ]
    for (const value of cases) {
      expect(() => getPsbtTxid(value)).toThrow(ValueError)
    }
  })
})
