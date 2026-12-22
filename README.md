# @utexo/wdk-wallet-rgb

[![npm version](https://img.shields.io/npm/v/%40utexo%2Fwdk-wallet-rgb?style=flat-square)](https://www.npmjs.com/package/@utexo/wdk-wallet-rgb)
[![npm downloads](https://img.shields.io/npm/dw/%40utexo%2Fwdk-wallet-rgb?style=flat-square)](https://www.npmjs.com/package/@utexo/wdk-wallet-rgb)
[![license](https://img.shields.io/npm/l/%40utexo%2Fwdk-wallet-rgb?style=flat-square)](https://github.com/UTEXO-Protocol/wdk-wallet-rgb/blob/main/LICENSE)

[![Built with WDK](./assets/built-with-wdk.png)](https://github.com/tetherto/wdk)

**Note**: This package is currently in beta. Please test thoroughly in development environments before using in production.

An RGB wallet module for WDK (Wallet Development Kit). It derives the RGB account (BIP-86 Taproot) of a BIP-39 seed and supports bitcoin and RGB asset balances, sending bitcoin, transferring, issuing, inflating and burning RGB assets, receive invoices, message signing, and encrypted backups (local files or a VSS server).

The module wraps rgb-lib's napi bindings from RGB-Tools: [`rgb-lib-bare`](https://github.com/RGB-Tools/rgb-lib-bare) on Bare and [`rgb-lib`](https://github.com/RGB-Tools/rgb-lib-nodejs) on Node.js, built from the same crate with the same API. The rgb-lib wallet is watch-only: it holds the account xpubs and builds the transactions, and the account signs them in JavaScript after checking each PSBT against what the operation should do.

## Installation

```bash
npm install @utexo/wdk-wallet-rgb
# and the rgb-lib bindings of the runtime (optional peer dependencies):
npm install rgb-lib-bare   # Bare
npm install rgb-lib        # Node.js
```

The package loads the bindings through its `#rgb-lib` import: `rgb-lib-bare` under Bare's `bare` condition, `rgb-lib` elsewhere. Mobile apps also install the device packages and link them with `bare-link`, as the [rgb-lib-bare README](https://github.com/RGB-Tools/rgb-lib-bare#mobile-apps) explains:

```bash
npm install @rgb-tools/rgb-lib-bare-android @rgb-tools/rgb-lib-bare-ios
```

Both are pinned to rgb-lib 0.3.0-beta.9 exactly, the version this release is built and tested on: `rgb-lib` 0.3.0-beta.8 and earlier are the SWIG package, which this version does not run on.

> **IFA and BFA assets from rgb-lib 0.3.0-beta.8:** rgb-lib 0.3.0-beta.9 changed the IFA and BFA schema ids and does not migrate them, so IFA and BFA assets of a wallet used with beta.8 are not carried over. Consignments of such assets are refused with `UnknownRgbSchema` (`inspectConsignment`). Before upgrading a wallet that holds them, end or fail their pending transfers.

## Quick Start

> **Security:** The seed phrase below is public test data. Never use it to hold funds. Generate and protect a unique BIP-39 seed phrase before using a wallet in production.

```javascript
import WalletManagerRgb from '@utexo/wdk-wallet-rgb'

const seedPhrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

const wallet = new WalletManagerRgb(seedPhrase, {
  network: 'regtest',
  dataDir: '/path/to/app/data/rgb',
  indexerUrl: 'tcp://localhost:50001',
  transportEndpoint: 'rpc://localhost:3000/json-rpc'
})

const account = await wallet.getAccount(0)

const address = await account.getAddress()
console.log('Address:', address)

const balance = await account.getBalance()
console.log('Balance:', balance)

wallet.dispose()
```

Call `dispose()` to erase the manager's seed copy and private keys and free the rgb-lib wallet. The caller's seed buffer is left intact. Never log or expose the seed phrase or `account.keyPair.privateKey`.

The wallet state (UTXO allocations, assets, transfers) lives in `dataDir`. Losing it loses every RGB balance, even though the bitcoin addresses still derive from the seed: use a persistent, app-private path and back it up with `createBackup`.

### Create UTXOs and Issue an Asset

```javascript
await account.createUtxos({ num: 5, size: 1000, feeRate: 2 })

const asset = account.issueAssetNia({ ticker: 'DEMO', name: 'Demo Asset', precision: 0, amounts: [1000] })
```

### Receive and Transfer

```javascript
// Receiver: omit assetId if the receiver does not know the asset yet
const { invoice } = await receiver.receiveAsset({ amount: 10 })

// Sender
const { fee } = await sender.quoteTransfer({ token: asset.assetId, recipient: invoice, amount: 10 })
const { hash } = await sender.transfer({ token: asset.assetId, recipient: invoice, amount: 10, feeRate: 2 })

// Both sides, until the transfer settles
await receiver.refresh()
await sender.refresh()
```

For a witness invoice (`receiveAsset({ witness: true })`), the sender also pays `witnessAmountSat` (default: 1000 sats) to the receiver's new output.

### Backup and Restore

```javascript
account.createBackup({ backupPath: '/path/to/backup.rgb', password })

const restoredWallet = new WalletManagerRgb(seedPhrase, {
  network: 'regtest',
  dataDir: '/path/to/restored',
  indexerUrl: 'tcp://localhost:50001',
  transportEndpoint: 'rpc://localhost:3000/json-rpc'
})
const restored = await restoredWallet.restoreAccountFromBackup({ backupFilePath: '/path/to/backup.rgb', password })
```

To restore a backup file into a `dataDir` where a wallet manager already has the wallet open, first `await manager.dispose()`: it resolves once rgb-lib has closed the wallet's database and released the directory (before that, opening it gives `WalletAlreadyOpen`). Then restore it with a new `WalletManagerRgb`. rgb-lib restores only into a directory that does not hold the wallet, so first move the wallet's folder, `<dataDir>/<masterFingerprint>` (`account.keyPair.masterFingerprint` in hex), aside, or restore into another `dataDir`; otherwise the restore fails with `WalletDirAlreadyExists`.

### VSS Backup

The account can keep its state on a [VSS](https://github.com/lightningdevkit/vss-server) (Versioned Storage Service) server, and a new install restores it with the seed (or its seed phrase) alone. rgb-lib has no VSS, so the client is part of this package: it uploads rgb-lib's encrypted backup archive, encrypted again with a key derived from the seed. Its keys come from the 64-byte seed, so a backup made with keys derived from the seed phrase does not open here.

```javascript
const wallet = new WalletManagerRgb(seedPhrase, {
  network: 'signet',
  dataDir: '/path/to/wallet'
  // VSS is on, with the default server; vss: { url } picks another, vss: null turns it off
})

// a new install: restore before opening the account
const account = await wallet.restoreAccountFromVss() // VssError VSS_BACKUP_NOT_FOUND if there is none

// after each change of the wallet's state (uploads only when asked)
await account.vssBackup() // { version }
await account.vssBackupInfo() // { backupExists, serverVersion, knownVersion, backupRequired, lastBackupError }
await account.vssBackupInfo({ offline: true }) // the local part only, without the server
```

- **A new device restores first.** Call `restoreAccountFromVss()` before `getAccount()`. A wallet opened first is a new, empty one: it does not know the RGB assets of the seed's UTXOs, and could spend them as plain bitcoin or use them as seals.
- **When to upload.** The seed recovers keys and bitcoin, not RGB state: blinding secrets of receive invoices, outgoing transitions (change), received and issued contracts live only in the wallet. Upload after each operation that changes them: `receiveAsset` (blind or witness receive), `issueAsset*`, `inflate`, `burn`, `transfer`/`sendEnd`, `refresh`/`refreshWallet` and `createUtxos`, and whenever `vssBackupInfo()` says `backupRequired`. An upload sends the whole archive, so batch operations where you can. rgb-lib also counts `getAddress()` as a change, even when it returns the same address, so `backupRequired` is often true after it.
- **One writer per backup.** An upload replaces only the server version this wallet last uploaded or restored; any other gets `VSS_VERSION_CONFLICT`, and the server copy stays. On a conflict, decide which state to keep:
  - another install holds newer state: restore it with `restoreAccountFromVss({ overwrite: true })`. The local wallet is not deleted: it is kept as `<dataDir>/<masterFingerprint>.vss-replaced-<time>`; remove it once the restored wallet is checked;
  - this wallet is the one to keep (its only install lost track of the server version, e.g. after a restore from a backup file or a lost `wdk-vss-state.json`): read `serverVersion` with `vssBackupInfo()` and call `vssBackup({ replaceVersion: serverVersion })`. It still conflicts if the server moved on meanwhile.

  This protects the backup; it does not make one wallet safe to use on two devices at once.
- **Restore** is allowed only before `getAccount()`; a `getAccount()` made while a restore runs waits for it and returns the restored account, or fails with its error. If `dataDir` already holds the wallet, it is refused unless `overwrite` is true (a directory left with only rgb-lib's lock, or by an interrupted restore, holds no wallet). Overwrite fails with `WalletAlreadyOpen` while another wallet manager or process has the wallet open: dispose it first. rgb-lib leaves a log of each restore, `restore_<time>`, in `dataDir`. A backup that does not open (`INVALID_BACKUP`) leaves the local wallet as it was. If the process stops while a wallet is being replaced, the next `getAccount()` or restore puts it back (or keeps it aside, if the restore had completed). A restore from a backup file (`restoreAccountFromBackup`, `fromBackup`, `restoreFromBackup`) forgets the server version.
- **`backupRequired`** is true when the server has no copy, holds one this wallet did not upload or restore, or the wallet changed since its last VSS upload. A file backup (`createBackup`) does not clear it, and with VSS sets it even if the wallet did not change: an operation running meanwhile could have changed it; a backup made directly on the rgb-lib wallet (`getRgbWallet()`) bypasses this tracking. The other way round, `vssBackup()` clears rgb-lib's own `backupInfo()` flag: that flag no longer says whether a file backup is due. `lastBackupError` is kept in the wallet directory, across restarts.
- **Secrets** come from the 64-byte BIP-39 seed, so a manager created from the seed phrase and one created from its seed share the backup: the server key is `HMAC-SHA256("utexo-vss-signing-key-v1", seed)`, the archive password the hex of `HMAC-SHA256("utexo-vss-backup-password-v1", seed)`. They cannot be set in the configuration: the seed alone must restore the backup.
- **Servers.** By default the wallet uses `DEFAULT_VSS_SERVER_URL`, UTEXO's development server, on every network but `regtest` and `signet_custom`: there VSS is off unless `vss.url` names a server. `vss: null` turns VSS off. VSS never uploads by itself, so the default only matters once the app calls `vssBackup()` or `restoreAccountFromVss()`.

  | Server | URL | Use |
  |--------|-----|-----|
  | UTEXO development (default) | `https://dev.vss-server.mint.utexo.com/vss` | The default on every network but regtest and signet_custom, until a production server exists. No guarantee that its data is kept. |
  | Local | `http://127.0.0.1:8282/vss` | A [vss-server](https://github.com/lightningdevkit/vss-server) you run, built with `--features sigs` (see Development). |

  A production server is not available yet.
- **Store:** `wallet_<masterFingerprint>_<network>_taproot_wdk` by default, key `backup/wallet/<masterFingerprint>/<network>`.
- **Errors** are `VssError` (a `WdkError`) with `code`: `VSS_DISABLED`, `VSS_BACKUP_NOT_FOUND`, `VSS_VERSION_CONFLICT`, `VSS_AUTH`, `VSS_NETWORK`, `VSS_ERROR`, `INVALID_BACKUP`.

### Syncing

As in rgb-lib, `getBalance()`, `getTransactionReceipt()`, `listTransactions()`, `listUnspents()` and `registerWallet()`
sync the wallet with the indexer before they read (a FastSync of the colored and the vanilla keychains). Each call
costs indexer round trips, so a screen that reads several of them pays several syncs.

Pass `{ skipSync: true }` to read the wallet's database as of the last sync instead. Such a read needs no connection
to the indexer, so it also works offline and before the first sync (then the database is empty). Let the first read
sync, then read the rest from the database:

```javascript
const balance = await account.getBalance() // syncs the colored and the vanilla keychains
const transactions = account.listTransactions({ skipSync: true })
const utxos = account.listUnspents(false, { skipSync: true })
```

`refresh()` is not such a sync: it only syncs the colored keychain, and only for incoming witness transfers.

`refresh()` and `failTransfers()` take `skipSync` too, but still need the indexer and the RGB proxy.
`sendTransaction`, `signTransaction`, `quoteSendTransaction`, `sendBtcBegin`, `createUtxos` and `createUtxosBegin` take
it as an option of the transaction: rgb-lib then picks the inputs from the database without syncing first.
Transfers, drains, inflations, burns and the `*End` methods always sync: rgb-lib offers no option there.

## Compatibility

- **Networks**: Bitcoin mainnet, testnet, testnet4, signet, regtest, UTEXO (signet with UTEXO endpoints), and a custom signet (`signet_custom`)
- **Address Types**: BIP-86 P2TR (Taproot)
- **Indexers**: Electrum (`tcp://`, `ssl://`) and Esplora (`http://`, `https://`)
- **Runtimes**: [Bare](https://github.com/holepunchto/bare) 1.37 or later (Linux x64/arm64, macOS, Windows x64, Android 10+ and iOS 15+, the hosts `rgb-lib-bare` ships for) and Node.js 20.3 or later (Linux, macOS and Windows x64, with `rgb-lib`).

> **Production endpoints:** The default indexers and RGB proxies are provided for convenience. Configure services you operate or trust for production.

> **IFA and BFA on mainnet:** rgb-lib refuses these schemas on mainnet unless the wallet sets `allowRecklessSchemas`. By default, a mainnet wallet supports NIA, CFA and UDA only; passing `supportedSchemas` with IFA or BFA on mainnet without `allowRecklessSchemas` throws rgb-lib's `CannotUseSchemaOnMainnet` error.

> **BFA:** A BFA asset is minted against a lock on an EVM bridge contract. Receiving one needs the bridge's chain in `evmChains`, and its RPC endpoint is trusted to report the locks faithfully: use an endpoint you control or trust.

## Configuration

| Option | Required | Type | Description |
| --- | --- | --- | --- |
| `network` | yes | `'mainnet' \| 'testnet' \| 'testnet4' \| 'signet' \| 'utexo' \| 'signet_custom' \| 'regtest'` | The network. `utexo` runs on signet with UTEXO endpoints. `signet_custom` is rgb-lib's `SignetCustom`: signet keys and addresses on a custom signet. |
| `dataDir` | yes | `string` | A persistent, app-private directory for the wallet state (iOS `Library/Application Support/`, Android `filesDir`). |
| `indexerUrl` | no | `string` | The Electrum or Esplora url. Defaults to the network's default (`DEFAULT_INDEXER_URLS`). Required on networks without one. |
| `transportEndpoint` | no | `string` | The RGB proxy (`rpc://` or `rpcs://`). Defaults to the network's default (`DEFAULT_TRANSPORT_ENDPOINTS`). Required on networks without one. |
| `reuseAddress` | no | `boolean` | If true, the account has one bitcoin address, its first one (`m/86'/coin'/0'/0/0`, also its message address), which receives the bitcoin change as well, like other WDK wallets. If false, `getAddress()` returns a new address on every call. rgb-lib's `addressReuseVanilla`; fixed when the wallet is created, opening it with another value fails. Default: the value an existing wallet in `dataDir` was created with, else `false`, as in rgb-lib. |
| `supportedSchemas` | no | `Array<'Nia' \| 'Cfa' \| 'Uda' \| 'Ifa' \| 'Bfa'>` | The asset schemas the wallet supports. Default: all of them, except IFA and BFA on mainnet. |
| `allowRecklessSchemas` | no | `boolean` | If true, allows IFA and BFA on mainnet, as rgb-lib's option of the same name does. Default: `false`. |
| `evmChains` | no | `Record<string, { rpcUrl, minMintLockBlocks, maxMintLockBlocks }>` | The EVM chains, by EIP-155 chain id, used to check BFA mints. Receiving a BFA asset needs the chain its bridge lives on. |
| `transactionMaxFee` | no | `number \| bigint` | The maximum fee of bitcoin sends and drains (`sendTransaction`, `signTransaction`, `drainTo`, and `signPsbt` of such a PSBT), in satoshis. A higher fee throws `MaximumFeeExceededError` before signing. |
| `transferMaxFee` | no | `number \| bigint` | The maximum fee of RGB operations (`transfer`, `burn`, `inflate`, and `signPsbt` of such a PSBT), in satoshis. A higher fee throws `MaximumFeeExceededError` before signing. |
| `maxFeeSats` | no | `number \| bigint` | The maximum fee of any transaction the account signs (in satoshis). Default: `1000000`. |
| `vss` | no | `{ url?, storeId?, transport? }` or `null` | The VSS server to back the wallet state up to (see VSS Backup). `url` is `http://` or `https://`; `storeId` overrides the default store; `transport` replaces `fetch`; `null` turns VSS off. Default: `DEFAULT_VSS_SERVER_URL`, except on regtest and signet_custom, where VSS is off unless `url` is given. |

| Network | Default indexer | Default RGB proxy |
| --- | --- | --- |
| `mainnet` | `ssl://electrs-01.utexo.com:50002` | `rpcs://rgb-proxy.utexo.com/json-rpc` |
| `utexo` | `https://dev.esplora-01.mint.utexo.com` | `rpcs://dev.rgb-proxy.utexo.com/json-rpc` |
| `signet` | `ssl://stage.electrs-signet.mint.utexo.com:60602` | `rpcs://sandbox.rgb-proxy.utexo.com/json-rpc` |

Only these networks have default endpoints. On `testnet`, `testnet4`, `regtest` and `signet_custom`, pass `indexerUrl` and `transportEndpoint`: without them `getAccount()` throws `ValueError`.

Without `reuseAddress`, an existing wallet opens with the setting it was created with (read from rgb-lib's `wallet_manifest.json`), so wallets created with either default keep opening. Passing a value other than the wallet's makes rgb-lib return `WalletSettingMismatch`.

## API Reference

### `WalletManagerRgb`

| Method | Description |
| --- | --- |
| `constructor(seed, config)` | Creates the manager from a BIP-39 seed phrase or a 64-byte seed. Throws `ValueError` if the network is not supported or `dataDir` is missing. |
| `getAccount(index?)` | Returns the account. RGB wallets have a single account: any index other than 0 throws `ValueError`. |
| `restoreAccountFromBackup({ backupFilePath, password })` | Restores a backup into `dataDir`, then returns the account. Before `getAccount()` only, and `dataDir` must not hold the wallet (see [Backup and Restore](#backup-and-restore)). |
| `restoreAccountFromVss({ overwrite? })` | Restores the VSS backup into `dataDir`, then returns the account. Before `getAccount()` only; replaces a local wallet only with `overwrite: true`, and keeps it as `<masterFingerprint>.vss-replaced-<time>`. |
| `getFeeRates()` | Returns `{ normal, fast }` (in sat/vB), estimated by the indexer for 6 and 1 blocks. |
| `dispose()` | Disposes the account and erases the manager's copy of the seed. A seed buffer passed by the caller is left intact. Returns a promise that resolves once the rgb-lib wallet is closed. |

### `WalletAccountRgb`

| Method | Description |
| --- | --- |
| `getAddress()` | Returns the bitcoin receive address, as rgb-lib does: always the account's first address with `reuseAddress`, a new address on every call without it (the default). |
| `sign(message)` / `verify(message, signature)` | Signs and verifies messages (BIP-322, simple) with the address at `m/86'/coin'/0'/0/0` (`messageAddress`). |
| `getBalance({ skipSync? })` / `getTokenBalance(assetId)` | Returns the settled bitcoin balance (in satoshis) and asset balance, as `bigint`. `getBalance` syncs with the indexer first unless `skipSync` (see [Syncing](#syncing)). |
| `quoteSendTransaction({ to, value, feeRate? } \| signedPsbt)` | Quotes the fee of a bitcoin send, or of a PSBT signed by `signTransaction`. No UTXO is reserved. |
| `sendTransaction({ to, value, feeRate? } \| signedPsbt)` | Sends bitcoin, or a PSBT signed by `signTransaction`. |
| `signTransaction({ to, value, feeRate? })` | Builds and signs a bitcoin send without sending it; returns the signed PSBT (base64). Its inputs stay reserved until it is sent or aborted with `abortPendingVanillaTx`. |
| `quoteTransfer(options)` | Quotes the fee of a transfer. No allocation is reserved. |
| `transfer({ token, recipient, amount, feeRate?, minConfirmations?, witnessAmountSat?, witnessData? })` | Transfers an RGB asset to an invoice and returns `{ hash, fee, batchTransferIdx }`. The transfer expires after 30 minutes, or 11 minutes before the invoice does if sooner. |
| `getTransaction(hash)` / `getTransactionReceipt(hash, { skipSync? })` | Returns the receipt / rgb-lib's record of a wallet transaction. |
| `toReadOnlyAccount()` | Returns a read-only account over the same wallet. |
| `dispose()` | Erases the private keys and closes the rgb-lib wallet, once the calls already made on it are done. Returns a promise that resolves once it is closed. |
| `createUtxos({ num?, size?, feeRate?, upTo?, skipSync? })` | Creates up to `num` (default: 5) UTXOs of `size` sats (default: 1000) that can hold RGB allocations; with `upTo`, only the missing ones. |
| `receiveAsset({ assetId?, amount?, witness?, durationSeconds?, expirationTimestamp?, minConfirmations?, transportEndpoints? })` | Creates a blind (default) or witness invoice. It expires after 24 hours unless `durationSeconds` or `expirationTimestamp` say otherwise; `minConfirmations` defaults to 1. |
| `issueAssetNia` / `issueAssetCfa` / `issueAssetUda` / `issueAssetIfa` | Issues an asset. No transaction is needed. |
| `inflate({ assetId, amounts, feeRate?, minConfirmations? })` | Inflates an IFA asset. |
| `burn({ assetId, amount, reason?, feeRate?, minConfirmations? })` | Burns an amount of an IFA or BFA asset. `reason` is 32 bytes, in hex. |
| `drainTo({ address, destroyAssets?, feeRate? })` | Sends all the bitcoin to an address. rgb-lib drains every UTXO: if it spends UTXOs that can hold RGB allocations, `destroyAssets: true` is required. The wallet is not usable afterwards. A drain also spends the inputs that pending bitcoin operations reserved: check `listPendingVanillaTxs()` first and release the ones you don't need with `abortPendingVanillaTx(txid)`, by its rule. |
| `refresh(assetId?, { skipSync? })` | Advances the pending transfers. Needs the indexer and the RGB proxy even with `skipSync`. |
| `sync(options)` | Syncs the wallet with the indexer (rgb-lib's sync options). |
| `failTransfers({ batchTransferIdx?, noAssetOnly?, skipSync? })` / `deleteTransfers(...)` | Fails or deletes pending transfers. |
| `listAssets()` / `getAssetBalance(assetId)` / `getAssetMetadata(assetId)` | Returns the assets, an asset's full balance, and its metadata. |
| `listTransfers(assetId?)` / `listTransactions({ skipSync? })` / `listUnspents(settledOnly?, { skipSync? })` | Returns the transfers, the bitcoin transactions, and the UTXOs. |
| `decodeRgbInvoice(invoice)` | Decodes an RGB invoice. |
| `getFeeRate(blocks?)` | Returns the indexer's fee rate estimate (in sat/vB). |
| `createBackup({ backupPath, password })` / `backupInfo()` | Writes an encrypted backup / returns whether a new backup is needed. |
| `vssBackup({ replaceVersion? })` / `vssBackupInfo({ offline? })` | Uploads the wallet state to the VSS server and returns `{ version }`; `replaceVersion` replaces that server version after a conflict / returns `{ backupExists, serverVersion, knownVersion, backupRequired, lastBackupError }`, asking the server for the version only, or nothing with `offline`. |
| `signPsbt(psbt, { approvedOutputs?, maxFee? })` | Signs a PSBT after checking it (see Security). A PSBT from one of the account's `*Begin` methods is checked against what that call requested; any other only against what its outputs say. `approvedOutputs: [{ address, amount }]` names the only output that may pay outside the wallet (at most one); `maxFee` lowers the fee limit. |
| `inspectPsbt(psbt, options?)` | Checks a PSBT as `signPsbt` does, without signing, and returns the signer's plan: `txid`, `feeSats`, `vsize`, and the inputs and outputs with their role (`approved` for the payment outside the wallet, `rgb-commitment`, `vanilla`, `colored`). Show it before signing. |
| `sendBegin(...)` / `sendEnd({ signedPsbt })` | See below. `sendEnd`, `burnEnd` and `inflateEnd` return `{ txid, batchTransferIdx, entropy }`. |
| `burnBegin({ assetId, amount, reason?, feeRate?, minConfirmations? })` / `burnEnd({ signedPsbt })` | Starts a burn (reserves its allocations, returns `{ psbt, batchTransferIdx }`) / broadcasts it. |
| `inflateBegin({ assetId, amounts, feeRate?, minConfirmations? })` / `inflateEnd({ signedPsbt })` | The same for an inflation. |
| `drainToBegin({ address, destroyAssets?, feeRate? })` / `drainToEnd({ signedPsbt })` | Builds a drain PSBT, reserving its inputs / broadcasts it. Only a PSBT from `drainToBegin` with `destroyAssets: true` may spend UTXOs that can hold RGB allocations. |
| `importContract({ contractPath, mediaFilePaths? })` / `exportContract({ assetId, destinationDir })` | Imports an asset's contract / exports it to a directory. |
| `getReceivedMint(recipientId)` | Returns the mints the transfer received for a recipient id pays (an empty array if none). |
| `getConsignmentPath(assetId, txid)` / `getConsignment(assetId, txid)` | The consignment rgb-lib saved for an operation of the wallet (e.g. the proof of a burn): its path, or its bytes in base64. Throws `NoSuchElementError` if there is no single one. |
| `inspectConsignment({ assetId, txid, bundleFilter? } \| { consignmentPath, bundleFilter? })` | rgb-lib's inspection of a consignment (the wallet's one for `assetId` and `txid`, or a file): the asset and the operations of the selected bundles (default: the bundle of `txid`, or `'Terminals'`). It does not validate the consignment. |
| `keyPair` / `path` / `coloredPath` | The key at `path` (`m/86'/coin'/0'/0/0`), with `accountXpubVanilla`, `accountXpubColored` (base58 bytes) and `masterFingerprint` (4 bytes): encoded back to strings, they are the `keys` of a `WalletAccountReadOnlyRgb`. |

#### Kept from 2.x

| Method | Description |
| --- | --- |
| `WalletAccountRgb.at(seed, config)` / `WalletAccountRgb.fromBackup(seed, { ...config, backupFilePath, password })` | Open the account (seed phrase or 64-byte seed), after restoring a backup into `dataDir` for `fromBackup`. |
| `sendBegin({ invoice, assetId?, amount, witnessData?, feeRate?, minConfirmations? })` / `sendEnd({ signedPsbt })` | Starts an RGB transfer (reserves its allocations, returns `{ psbt, batchTransferIdx }`) / finishes it. Release a transfer that is not finished with `failTransfers(batchTransferIdx)`. |
| `sendBtcBegin({ to \| address, value \| amount, feeRate? })` / `sendBtcEnd({ signedPsbt })` | Builds a bitcoin send PSBT, reserving its inputs / broadcasts it. |
| `createUtxosBegin({ upTo?, num?, size?, feeRate? })` / `createUtxosEnd({ signedPsbt })` | Builds a UTXO creation PSBT, reserving its inputs / broadcasts it and returns the number created. |
| `listPendingVanillaTxs()` / `abortPendingVanillaTx(txid)` | Lists the bitcoin sends, UTXO creations and drains begun and not ended / aborts one, releasing its inputs. Take `txid` from the PSBT with `getPsbtTxid(psbt)`, exported by the package. A signed copy of the PSBT can still be broadcast: abort only a PSBT never signed, or whose every signed copy is gone, and never after an end with an unclear result (an error with `endAttempted`); call the end again with the same signed PSBT, or check the transaction's status. Rejects with `CannotAbortPendingVanillaTx` if no such operation is pending. |
| `signPsbt(psbt)` | Kept, with options (see above). |
| `getTransfers({ assetId?, limit?, skip? })` / `getTransferReceipt(txid)` | A page of the transfers / the transfer of a transaction. |
| `registerWallet()` | Returns `{ address, btcBalance }`. |
| `estimateFeeRate(blocks?)` | Same as `getFeeRate`. |
| `refreshWallet()` / `syncWallet()` | Refreshes every pending transfer / syncs both keychains. |
| `decodeRGBInvoice({ invoice })` | Same as `decodeRgbInvoice(invoice)`. |
| `restoreFromBackup({ backupFilePath, password, dataDir })` | Restores a backup into a directory. |
| `getRgbWallet()` / `getRgbOnline()` | The rgb-lib wallet (napi bindings) and its online session, for the rgb-lib methods the account does not wrap. Their methods are async; don't close the wallet, `dispose()` does. |

`issueAssetIfa` also takes the 2.x `rejectListUrlOpt`, and `failTransfers` a batch transfer index alone.

Every method that reaches rgb-lib is async and returns a `Promise`, also the ones that only read (`listAssets`, `getAssetBalance`, `listTransfers`, `decodeRgbInvoice`, `getConsignment`, ...) and the issuances: rgb-lib runs on a thread of its own, without blocking the event loop. The calls on one wallet run one at a time, in the order they were made; an operation that builds, signs and broadcasts a PSBT (`sendTransaction`, `transfer`, `createUtxos`, `drainTo`, `inflate`, `burn`) runs after the ones started before it.

Integer options (amounts, precision, sizes, confirmations, durations) take a `number`, a `bigint` or a decimal string, and must be integers. Values returned as read from rgb-lib (balances, assets, transfers, UTXOs, transactions, invoices) carry their integers as `bigint`.

rgb-lib allows one open wallet per wallet directory. The account opens its wallet on first use (`getAccount()` and `WalletAccountRgb.at` open it before returning). `dispose()` closes it asynchronously and returns a promise that resolves once it is closed: a wallet opened again in the same process waits for the close; another process gets `WalletAlreadyOpen` until it is done, so await `dispose()` before handing the directory over. `toReadOnlyAccount()` shares the existing wallet. If opening reports `WalletRestoreIncomplete`, restore the backup again before reopening.

Wait for running operations (sends, transfers, a `*Begin` and its `*End`, `refresh`, `sync`) to finish before calling `dispose()`. It waits only for the rgb-lib calls already made, not for the steps an operation has still to make (signing, the end). An operation cut off this way fails and may leave its inputs reserved: after opening the wallet again, check `listPendingVanillaTxs()` and release a PSBT that was never signed with `abortPendingVanillaTx(txid)`, by its rule in the table above.

Receive invoices accept at most one transport endpoint (an empty list enables out-of-band delivery). Invalid endpoints are rejected by rgb-lib. Each WDK send uses one invoice, so it cannot mix proxy and out-of-band recipients.

For two-step sends, retain the signed PSBT for retryable `sendEnd` failures. `SendCancelled` means the consignment could not be posted and the signed transaction was revoked, so the send can no longer complete: release its allocations with `failTransfers(batchTransferIdx)`, then start a new send instead of retrying the old PSBT. `CannotEndTransfer` means the send was already ended or failed: check its status (`refresh`, `getTransfers`) instead of retrying it. Do not blindly cancel every failed `sendEnd`; a broadcast may already have succeeded.

### `WalletAccountReadOnlyRgb`

Offers the read methods of `WalletAccountRgb` (balances, quotes, transactions, assets, transfers, consignments, `verify`). It is built from the account xpubs and holds no private key.

### Functions

| Function | Description |
| --- | --- |
| `checkIndexerUrl(indexerUrl, { network })` | Checks that an indexer is an Electrum or Esplora server of the network with what rgb-lib needs, before configuring it. Returns `'Electrum'` or `'Esplora'`; throws `ValueError` otherwise. |

### Errors

rgb-lib's errors come through as they are, with the rgb-lib error's name as `code` (e.g. `error.code === 'InsufficientBitcoins'`, `'WalletAlreadyOpen'`, `'SendCancelled'`) and its description as `message`.

The module throws the WDK errors from `@tetherto/wdk-wallet`: `ValueError` for invalid options or invoices, `MaximumFeeExceededError` when a fee exceeds a configured limit, `AssertionError` when a transaction built by rgb-lib does not do what was requested, `DisposalError` after `dispose()`, `NoSuchElementError` and `UnsupportedOperationError`. When the signer refuses a PSBT it throws `OnchainSigningError`, an `AssertionError` with a `code`. If cleaning up a refused transfer fails as well, that error is attached to the thrown one as `cleanupError`.

## Security

- **Checked signing:** The account refuses to sign a PSBT whose inputs, outputs or fee differ from the operation it started. `signPsbt` checks a PSBT from the account's own `*Begin` methods against what that call requested; for any other PSBT it only knows what every wallet PSBT must satisfy, so pass `approvedOutputs`, or prefer the methods that build and send in one call. `inspectPsbt` shows what will be signed. What a `*Begin` call requested is only kept in memory: a PSBT read back from storage (e.g. after a restart) must be signed with `approvedOutputs`, or its one outside output may go anywhere. A witness invoice's output script is decoded from the invoice's recipient id (with its checksum), and the PSBT must pay exactly `witnessAmountSat` to it.
- **Reservations:** When the signer refuses the PSBT in `sendTransaction`, `signTransaction`, `createUtxos` or `drainTo`, the inputs that call reserved are released (`abortPendingVanillaTx`). A `*Begin` PSBT keeps its inputs reserved until its `*End`, including when `signPsbt` refuses it, and so does a PSBT of `signTransaction` until it is sent: release them with `abortPendingVanillaTx`. A failed end of a bitcoin send, a UTXO creation or a drain also keeps them reserved, as in rgb-lib; its error carries the transaction's id as `txid` and `endAttempted: true`. The transaction may be on the network: retry the end with the same signed PSBT or check its status instead of aborting it.
- **Local storage:** The wallet state is stored in `dataDir`. Ensure app-private file permissions and a backup strategy that covers this directory.
- **Backups:** Backup files are encrypted but still sensitive. Store them and their password securely.
- **VSS:** Anyone with the seed or its phrase can read and replace the VSS backup. The server sees the store id, key and size, not the content. The default server is UTEXO's development server, with no guarantee that its data is kept: for production, pass a server you operate or trust, or `vss: null`.
- **Invoices:** Invoices are single-use; pay each one exactly once.

## Development

```bash
npm install
npm run build:types
npm run lint
npm test
npm run test:bare
```

`npm test` runs Jest with a stand-in for rgb-lib's napi bindings (`tests/__mocks__/rgb-lib.js`, which follows their contract: async calls run in order per wallet, `close()`, one open wallet per directory, BigInt integers, error codes), without the native addon or network. `npm run test:bare` runs VSS backup and restore on Bare (1.37 or later, on the `PATH`) with the native addon, against a VSS server in memory. `npm run test:vss-server -- http://127.0.0.1:8282/vss` runs the same cases end to end against a running [vss-server](https://github.com/lightningdevkit/vss-server) built with `--features sigs`.

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details.
