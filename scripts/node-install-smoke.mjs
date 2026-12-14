// Checks an install of the packed package on Node.js, as an app installs it (see the node-install CI job): run from
// a directory where `npm install <tarball> rgb-lib@0.3.0-beta.8` ran. It opens a regtest wallet on the real rgb-lib
// addon (offline), signs and verifies a message, and checks that the Bare binding was not installed.
import { existsSync, mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import WalletManagerRgb from '@utexo/wdk-wallet-rgb'

const assert = (ok, message) => { if (!ok) throw new Error(message) }

assert(!existsSync(join(process.cwd(), 'node_modules', '@utexo', 'rgb-lib-bare')),
  '@utexo/rgb-lib-bare was installed: it is an optional peer dependency, for Bare only')

const wallet = new WalletManagerRgb(WalletManagerRgb.getRandomSeedPhrase(), {
  network: 'regtest',
  dataDir: mkdtempSync(join(tmpdir(), 'wdk-wallet-rgb-')),
  indexerUrl: 'tcp://127.0.0.1:50001',
  transportEndpoint: 'rpc://127.0.0.1:3000/json-rpc'
})

try {
  const account = await wallet.getAccount(0)
  const address = await account.getAddress()
  assert(address.startsWith('bcrt1p'), `unexpected address ${address}`)

  const signature = await account.sign('node install smoke')
  assert(await account.verify('node install smoke', signature), 'the signature does not verify')

  console.log(`ok ${process.platform}-${process.arch} node ${process.version}: ${address}`)
} finally {
  wallet.dispose()
}
