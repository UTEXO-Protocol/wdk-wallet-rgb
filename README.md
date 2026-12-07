# @utexo/wdk-wallet-rgb

[![npm version](https://img.shields.io/npm/v/%40utexo%2Fwdk-wallet-rgb?style=flat-square)](https://www.npmjs.com/package/@utexo/wdk-wallet-rgb)
[![npm downloads](https://img.shields.io/npm/dw/%40utexo%2Fwdk-wallet-rgb?style=flat-square)](https://www.npmjs.com/package/@utexo/wdk-wallet-rgb)
[![license](https://img.shields.io/npm/l/%40utexo%2Fwdk-wallet-rgb?style=flat-square)](https://github.com/UTEXO-Protocol/wdk-wallet-rgb/blob/main/LICENSE)

[![Built with WDK](./assets/built-with-wdk.png)](https://github.com/tetherto/wdk)

**Note**: This package is currently in beta. Please test thoroughly in development environments before using in production.

An RGB wallet module for WDK (Wallet Development Kit). It derives the RGB account (BIP-86 Taproot) of a BIP-39 seed and supports bitcoin and RGB asset balances, sending bitcoin, transferring, issuing, inflating and burning RGB assets, receive invoices, message signing, and encrypted backups.

The module wraps [`@utexo/rgb-lib-bare`](https://github.com/UTEXO-Protocol/rgb-lib-bare). The rgb-lib wallet is watch-only: it holds the account xpubs and builds the transactions, and the account signs them in JavaScript after checking each PSBT against what the operation should do.

## About WDK

This module is part of the [**WDK (Wallet Development Kit)**](https://docs.wdk.tether.io/) project, which empowers developers to build secure, non-custodial wallets with unified blockchain access, stateless architecture, and complete user control.

For detailed documentation about the complete WDK ecosystem, visit [docs.wdk.tether.io](https://docs.wdk.tether.io).

## Installation

```bash
npm install @utexo/wdk-wallet-rgb
```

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

Call `dispose()` when finished to erase the seed and the private keys and to free the rgb-lib wallet. Never log or expose the seed phrase or `account.keyPair.privateKey`.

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

const restoredWallet = new WalletManagerRgb(seedPhrase, { network: 'regtest', dataDir: '/path/to/restored' })
const restored = await restoredWallet.restoreAccountFromBackup({ backupFilePath: '/path/to/backup.rgb', password })
```

## Key Capabilities

- **BIP-39 Wallets**: Derive the RGB account (BIP-86 Taproot) from a seed phrase or a 64-byte seed
- **Bitcoin Transactions**: Quote and send bitcoin from the account's vanilla UTXOs
- **RGB Transfers**: Quote and send RGB assets to blind or witness invoices
- **Asset Management**: Issue NIA, CFA, UDA and IFA assets, inflate IFA assets, and burn IFA and BFA assets (BFA needs `evmChains`)
- **Receive Invoices**: Create blind or witness invoices for any asset or amount
- **Checked Signing**: Every PSBT is checked (inputs, outputs, fee) before it is signed; fee limits apply before signing
- **Message Signing**: Sign messages and verify signatures with BIP-322
- **Read-Only Accounts**: Read balances, assets and transfers, and verify signatures without a private key
- **Backups**: Create encrypted backups of the wallet state and restore them
- **Secure Memory Disposal**: Erase the seed and the private keys when done

## Compatibility

- **Networks**: Bitcoin mainnet, testnet, testnet4, signet, regtest, and UTEXO (signet with UTEXO endpoints)
- **Address Types**: BIP-86 P2TR (Taproot)
- **Indexers**: Electrum (`tcp://`, `ssl://`) and Esplora (`http://`, `https://`)
- **Runtimes**: Bare (Node.js support is planned)

> **Production endpoints:** The default indexers and RGB proxies are provided for convenience. Configure services you operate or trust for production.

> **IFA and BFA on mainnet:** rgb-lib refuses these schemas on mainnet unless the wallet sets `allowRecklessSchemas`. By default, a mainnet wallet supports NIA, CFA and UDA only; passing `supportedSchemas` with IFA or BFA on mainnet without `allowRecklessSchemas` throws rgb-lib's `CannotUseSchemaOnMainnet` error.

> **BFA:** A BFA asset is minted against a lock on an EVM bridge contract. Receiving one needs the bridge's chain in `evmChains`, and its RPC endpoint is trusted to report the locks faithfully: use an endpoint you control or trust.

## Configuration

| Option | Required | Type | Description |
| --- | --- | --- | --- |
| `network` | yes | `'mainnet' \| 'testnet' \| 'testnet4' \| 'signet' \| 'utexo' \| 'regtest'` | The network. `utexo` runs on signet with UTEXO endpoints. |
| `dataDir` | yes | `string` | A persistent, app-private directory for the wallet state (iOS `Library/Application Support/`, Android `filesDir`). |
| `indexerUrl` | no | `string` | The Electrum or Esplora url. Defaults to the network's default (`DEFAULT_INDEXER_URLS`). |
| `transportEndpoint` | no | `string` | The RGB proxy (`rpc://` or `rpcs://`). Defaults to the network's default (`DEFAULT_TRANSPORT_ENDPOINTS`). |
| `reuseAddress` | no | `boolean` | If true, always returns the same bitcoin receive address. Default: `false`. |
| `supportedSchemas` | no | `Array<'Nia' \| 'Cfa' \| 'Uda' \| 'Ifa' \| 'Bfa'>` | The asset schemas the wallet supports. Default: all of them, except IFA and BFA on mainnet. |
| `allowRecklessSchemas` | no | `boolean` | If true, allows IFA and BFA on mainnet, as rgb-lib's option of the same name does. Default: `false`. |
| `evmChains` | no | `Record<string, { rpcUrl, minMintLockBlocks, maxMintLockBlocks }>` | The EVM chains, by EIP-155 chain id, used to check BFA mints. Receiving a BFA asset needs the chain its bridge lives on. |
| `transactionMaxFee` | no | `number \| bigint` | The maximum fee of `sendTransaction` (in satoshis). A higher fee throws `MaximumFeeExceededError` before signing. |
| `transferMaxFee` | no | `number \| bigint` | The maximum fee of `transfer` (in satoshis). A higher fee throws `MaximumFeeExceededError` before signing. |
| `maxFeeSats` | no | `number \| bigint` | The maximum fee of any transaction the account signs (in satoshis). Default: `1000000`. |

| Network | Default indexer | Default RGB proxy |
| --- | --- | --- |
| `mainnet` | `https://esplora-mainnet.utexo.com` | `rpcs://rgb-proxy-mainnet.utexo.com/json-rpc` |
| `utexo` | `https://esplora-api.utexo.com` | `rpcs://rgb-proxy-utexo.utexo.com/json-rpc` |
| `signet` | `ssl://electrum.iriswallet.com:50033` | `rpcs://proxy.iriswallet.com/0.2/json-rpc` |
| `testnet` | `https://esplora-testnet3.utexo.com` | `rpcs://rgb-proxy-testnet3.utexo.com/json-rpc` |
| `testnet4` | `https://esplora-testnet4.utexo.com` | `rpcs://proxy.iriswallet.com/0.2/json-rpc` |
| `regtest` | `http://127.0.0.1:3002` | `rpcs://proxy.iriswallet.com/0.2/json-rpc` |

## API Reference

### `WalletManagerRgb`

| Method | Description |
| --- | --- |
| `constructor(seed, config)` | Creates the manager from a BIP-39 seed phrase or a 64-byte seed. Throws `ValueError` if the network is not supported or `dataDir` is missing. |
| `getAccount(index?)` | Returns the account. RGB wallets have a single account: any index other than 0 throws `ValueError`. |
| `restoreAccountFromBackup({ backupFilePath, password })` | Restores a backup into `dataDir`, then returns the account. |
| `getFeeRates()` | Returns `{ normal, fast }` (in sat/vB), estimated by the indexer for 6 and 1 blocks. |
| `dispose()` | Disposes the account and erases the manager's copy of the seed. A seed buffer passed by the caller is left intact. |

### `WalletAccountRgb`

| Method | Description |
| --- | --- |
| `getAddress()` | Returns the bitcoin receive address. It is revealed on the first call; later calls return the same address. |
| `sign(message)` / `verify(message, signature)` | Signs and verifies messages (BIP-322, simple) with the address at `m/86'/coin'/0'/0/0` (`messageAddress`). |
| `getBalance()` / `getTokenBalance(assetId)` | Returns the settled bitcoin balance (in satoshis) and asset balance, as `bigint`. |
| `quoteSendTransaction({ to, value, feeRate? })` | Quotes the fee of a bitcoin send. No UTXO is reserved. |
| `sendTransaction({ to, value, feeRate? })` | Sends bitcoin. |
| `quoteTransfer(options)` | Quotes the fee of a transfer. No allocation is reserved. |
| `transfer({ token, recipient, amount, feeRate?, minConfirmations?, witnessAmountSat? })` | Transfers an RGB asset to an invoice and returns `{ hash, fee, batchTransferIdx }`. The transfer expires after 30 minutes, or 11 minutes before the invoice does if sooner. |
| `getTransaction(hash)` / `getTransactionReceipt(hash)` | Returns the receipt / rgb-lib's record of a wallet transaction. |
| `toReadOnlyAccount()` | Returns a read-only account over the same wallet. |
| `signTransaction(tx)` | Not supported: the account only signs the transactions it builds. |
| `dispose()` | Erases the private keys and frees the rgb-lib wallet. |
| `createUtxos({ num?, size?, feeRate? })` | Creates up to `num` (default: 5) UTXOs of `size` sats (default: 1000) that can hold RGB allocations. |
| `receiveAsset({ assetId?, amount?, witness?, durationSeconds?, minConfirmations?, transportEndpoints? })` | Creates a blind (default) or witness invoice. |
| `issueAssetNia` / `issueAssetCfa` / `issueAssetUda` / `issueAssetIfa` | Issues an asset. No transaction is needed. |
| `inflate({ assetId, amounts, feeRate?, minConfirmations? })` | Inflates an IFA asset. |
| `burn({ assetId, amount, reason?, feeRate?, minConfirmations? })` | Burns an amount of an IFA or BFA asset. `reason` is 32 bytes, in hex. |
| `drainTo({ address, destroyAssets?, feeRate? })` | Sends all the bitcoin to an address. rgb-lib drains every UTXO: if it spends UTXOs that can hold RGB allocations, `destroyAssets: true` is required. The wallet is not usable afterwards. |
| `refresh(assetId?)` | Advances the pending transfers. |
| `sync(options)` | Syncs the wallet with the indexer (rgb-lib's sync options). |
| `failTransfers({ batchTransferIdx?, noAssetOnly? })` / `deleteTransfers(...)` | Fails or deletes pending transfers. |
| `listAssets()` / `getAssetBalance(assetId)` / `getAssetMetadata(assetId)` | Returns the assets, an asset's full balance, and its metadata. |
| `listTransfers(assetId?)` / `listTransactions()` / `listUnspents()` | Returns the transfers, the bitcoin transactions, and the UTXOs. |
| `decodeRgbInvoice(invoice)` | Decodes an RGB invoice. |
| `getFeeRate(blocks?)` | Returns the indexer's fee rate estimate (in sat/vB). |
| `createBackup({ backupPath, password })` / `backupInfo()` | Writes an encrypted backup / returns whether a new backup is needed. |

### `WalletAccountReadOnlyRgb`

Offers the read methods of `WalletAccountRgb` (balances, quotes, transactions, assets, transfers, `verify`). It is built from the account xpubs and holds no private key.

### Errors

The module throws the WDK errors from `@tetherto/wdk-wallet`: `ValueError` for invalid options or invoices, `MaximumFeeExceededError` when a fee exceeds a configured limit, `AssertionError` when a transaction built by rgb-lib does not do what was requested, `DisposalError` after `dispose()`, `NoSuchElementError` and `UnsupportedOperationError`. If cleaning up a refused transfer fails as well, that error is attached to the thrown one as `cleanupError`.

## Security

- **Checked signing:** The account refuses to sign a PSBT whose inputs, outputs or fee differ from the operation it started. A witness invoice's output script is decoded from the invoice's recipient id (with its checksum), and the PSBT must pay exactly `witnessAmountSat` to it.
- **No stale reservations:** Bitcoin sends, UTXO creation and drains are built as dry runs, so a refused PSBT leaves no reserved inputs.
- **Local storage:** The wallet state is stored in `dataDir`. Ensure app-private file permissions and a backup strategy that covers this directory.
- **Backups:** Backup files are encrypted but still sensitive. Store them and their password securely.
- **Invoices:** Invoices are single-use; pay each one exactly once.

## Development

```bash
npm install
npm run build:types
npm run lint
npm test
```

## Support

For support, please [open an issue](https://github.com/UTEXO-Protocol/wdk-wallet-rgb/issues) on GitHub.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details.
