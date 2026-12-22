# Changelog

All notable changes to `@utexo/wdk-wallet-rgb` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.0.0-rc.7] — Unreleased

Moved to rgb-lib's napi bindings from RGB-Tools, built from one crate (`rgb-lib/bindings/napi`) for Bare and
Node.js, so the package runs on both. They replace `@utexo/rgb-lib-bare` (C FFI with JSON). Needs rgb-lib
0.3.0-beta.9: `rgb-lib-bare` or `rgb-lib` (rgb-lib-nodejs) 0.3.0-beta.9 exactly (peer dependencies pinned to that version).

### Added
- Node.js 20.3+ support through `rgb-lib` (rgb-lib-nodejs), next to Bare 1.37+ through `rgb-lib-bare`.
  The package picks them with its `#rgb-lib` import (`bare` condition, `default`). Both are optional peer
  dependencies: install the one of the runtime (and, in mobile apps, `@rgb-tools/rgb-lib-bare-android` / `-ios`).
- rgb-lib errors carry the rgb-lib error's name as `code` (e.g. `InsufficientBitcoins`, `WalletAlreadyOpen`,
  `SendCancelled`); the message is its description.
- `listPendingVanillaTxs()` and `abortPendingVanillaTx(txid)` on `WalletAccountRgb`, as in rgb-lib.
- `getPsbtTxid(psbt)`: the txid of a PSBT, for `abortPendingVanillaTx`.

### Changed
- **Breaking:** every method that reaches rgb-lib returns a `Promise`. Newly async: `listAssets`,
  `getAssetBalance`, `getAssetMetadata`, `listTransfers`, `listTransactions`, `listUnspents`, `decodeRgbInvoice`,
  `decodeRGBInvoice`, `getConsignmentPath`, `getConsignment`, `inspectConsignment` (also on
  `WalletAccountReadOnlyRgb`), and on `WalletAccountRgb` `issueAssetNia`/`Cfa`/`Uda`/`Ifa`, `refresh`, `sync`,
  `failTransfers`, `deleteTransfers`, `createBackup`, `backupInfo`, `importContract`, `exportContract`,
  `getReceivedMint`, `getTransfers`, `refreshWallet`, `syncWallet`, `restoreFromBackup`, `getRgbWallet`,
  `getRgbOnline`. rgb-lib runs off the event loop; the calls on one wallet run in order.
- **Breaking:** `getRgbWallet()` returns the napi wallet: async methods, `issueAssetNia` etc. (were
  `issueAssetNIA`), errors with `code`. Don't close it: `dispose()` does.
- **Breaking:** errors from rgb-lib no longer read `RgbLib(Variant ...)`: match `error.code` instead of the message.
- `getReceivedMint` returns an array (empty if none), `sync` resolves to nothing, as rgb-lib does.
- The rgb-lib wallet opens on first use; `getAccount()`, `WalletAccountRgb.at` and `fromBackup` open it before
  returning, so `WalletAlreadyOpen` still comes from them.
- `dispose()` closes the rgb-lib wallet once the calls already made on it are done. A wallet opened again in the
  same process waits for that close instead of failing with `WalletAlreadyOpen`. `dispose()` on the manager and the
  accounts returns a promise that resolves once the wallet is closed (it never rejects); await it before another
  process opens the same `dataDir`. The keys and the seed are still erased before it returns.
- `sendTransaction`, `transfer`, `createUtxos`, `drainTo`, `inflate` and `burn` run one after the other on an
  account, so their rgb-lib calls don't interleave.
- **Breaking:** bitcoin sends, UTXO creation and drains (`sendTransaction`, `signTransaction`, `createUtxos`,
  `drainTo` and `sendBtcBegin`, `createUtxosBegin`, `drainToBegin`) are no longer begun as dry runs, as rgb-lib
  0.3.0-beta.9 ends only an operation it saved. Their begin reserves the inputs until the end. In the one-call methods
  (`sendTransaction`, `signTransaction`, `createUtxos`, `drainTo`), if the signer refuses the PSBT, the inputs are
  released. A PSBT of `signTransaction` or of a `*Begin` that is never sent keeps its inputs reserved, and so does a
  `*Begin` PSBT that `signPsbt` refuses: release them with `abortPendingVanillaTx`. If the end of a bitcoin send, a
  UTXO creation or a drain fails, the inputs stay reserved too, as in rgb-lib, and the error carries the transaction's
  id as `txid` and `endAttempted: true`. The transaction may be on the network: retry the end with the same signed
  PSBT or check the transaction's status, and abort only a PSBT never signed, or whose every signed copy is gone.
  Quotes are still dry runs.
- From rgb-lib 0.3.0-beta.9: an IFA or BFA asset's `ticker` may be `null`, and `issueAssetIfa` takes no ticker or a
  Unicode one (it no longer has to be upper-case ASCII); `sendEnd` ends a send only while it is initiated, so a send
  already ended, waiting for the counterparty or failed gives `CannotEndTransfer`.
- **Breaking:** rgb-lib 0.3.0-beta.9 changed the IFA and BFA schema ids and does not migrate them: IFA and BFA
  assets of a wallet used with beta.8 are not carried over, and their consignments are refused with
  `UnknownRgbSchema` by `inspectConsignment`. Before upgrading, end or fail their pending transfers.
- A drain also spends the inputs that pending bitcoin sends, UTXO creations and drains reserved, as in rgb-lib:
  check `listPendingVanillaTxs()` before `drainTo`/`drainToBegin` and abort the ones not needed.
- A `getAccount()` made while `restoreAccountFromBackup` or `restoreAccountFromVss` runs waits for the restore and
  returns its account (or fails with its error), instead of opening the wallet being restored.
- With VSS, `createBackup` always records a VSS upload as due before the file backup: another operation can change
  the wallet between rgb-lib's `backupInfo()` and `backup()`, and the file backup would clear the flag of that change.
- The default mainnet indexer is the Electrum server `ssl://electrum.iriswallet.com:50003` (was
  `ssl://electrs-01.utexo.com:50002`, which does not answer).
- The default signet indexer is the esplora server `https://sandbox.esplora-01.mint.utexo.com` (was
  `ssl://stage.electrs-signet.mint.utexo.com:60602`).
- `SendCancelled` from `sendEnd` (the docs said its inputs were free): the send stays initiated until
  `failTransfers(batchTransferIdx)` releases its allocations; then start a new send.

### Removed
- The `@utexo/rgb-lib-bare` dependency.
- `MIGRATION.md`, the guide from v1 to v2 (it did not cover v3).

## [3.0.0-rc.6] — 2026-12-17

### Changed
- **`reuseAddress` defaults to `false`, as rgb-lib's `addressReuseVanilla` does**: a new wallet returns a new
  address on every `getAddress()` call and sends the change to new addresses. Pass `reuseAddress: true` for one
  address per account (the rc.5 default). Without `reuseAddress`, an existing wallet keeps the setting it was created
  with (read from rgb-lib's `wallet_manifest.json`), so wallets created by rc.5 still open.

### Added
- `skipSync`, as in rgb-lib, on the calls that sync the wallet with the indexer first. It defaults to `false`, so
  nothing changes unless it is set:
  - reads: `getBalance({ skipSync })`, `getTransactionReceipt(hash, { skipSync })`, `listTransactions({ skipSync })`,
    `listUnspents(settledOnly, { skipSync })`, `registerWallet({ skipSync })`. With `skipSync: true` they read the
    database as of the last sync and need no connection to the indexer.
  - `refresh(assetId, { skipSync })` and `failTransfers({ ..., skipSync })`.
  - bitcoin sends and utxo creation: `skipSync` in the options of `sendTransaction`, `signTransaction`,
    `quoteSendTransaction`, `sendBtcBegin`, `createUtxos` and `createUtxosBegin`, as 2.x passed it through.
  A non-boolean `skipSync` throws `ValueError`.

## [3.0.0-rc.5] — 2026-12-15

Rewritten on rgb-lib 0.3.0-beta.8 through `@utexo/rgb-lib-bare` 0.4. The 2.x API is kept
wherever rgb-lib still offers it; what changed or is gone is listed below.

### Changed
- Reject invalid `maxFeeSats` before opening a wallet; constructor failures release the native
  wallet and signer immediately. Temporary seeds derived from phrases are wiped.
- Document directory locking, interrupted restore recovery, the single transport endpoint limit
  and terminal `SendCancelled` errors for two-step sends.
- `@utexo/rgb-lib-bare` 0.4.0-beta.1 (rgb-lib release `0.3.0-beta.8`). From rgb-lib: a wallet
  directory can be open in one wallet manager at a time (`WalletAlreadyOpen` until the other
  is disposed), `receiveAsset` takes at most 1 transport endpoint, and `sendEnd` fails with
  `SendCancelled` when an earlier attempt could not post the consignment (start a new send).
- `@tetherto/wdk-wallet` 1.0.0-beta.28 and `bare-wdk-runtime` (was `bare-node-runtime`).
- The rgb-lib wallet is watch-only; PSBTs are signed in JavaScript from the seed after
  checking inputs, outputs and fee (signer from 3.0.0-rc).
- Keys derive from the seed directly (BIP-86); a 64-byte seed works as well as a phrase.
- `sign`/`verify` use BIP-322 (simple) with the address at `m/86'/coin'/0'/0/0`.
- `path` is `m/86'/coin'/0'/0/0` (was the account path `m/86'/coin'/0'`) and `keyPair.publicKey`/`privateKey`
  are the key there. `keyPair` still carries `accountXpubVanilla`, `accountXpubColored` (base58 bytes) and
  `masterFingerprint` (4 bytes), as in 2.x; encoded back to strings they are the `keys` of a
  `WalletAccountReadOnlyRgb`.
- `getAddress()` is async and returns what rgb-lib returns: by default the wallet reuses its
  first vanilla address (`reuseAddress` defaults to `true`, rgb-lib's `addressReuseVanilla`), so
  the account has one bitcoin address, also its message address, which receives the change too.
  With `reuseAddress: false` every call returns a new address (what `rotateVanillaAddress` did).
  The setting is fixed when the wallet is created.
- `getBalance`/`getTokenBalance` throw on errors instead of returning 0.
- `quoteSendTransaction`/`quoteTransfer` return the exact fee of a dry-run PSBT.
- `createUtxos({ num, size, feeRate, upTo })` returns `{ hash, count, fee }` (was the number created).
- `drainTo` requires `destroyAssets: true` whenever it spends UTXOs that can hold RGB assets.
- `transfer` sets the transfer expiration rgb-lib now requires (30 minutes, within the invoice).
- `getFeeRates()` uses the indexer instead of mempool.space.
- `restoreAccountFromBackup({ backupFilePath, password })` restores into `dataDir`.
- `receiveAsset` defaults: `minConfirmations` 1 (was 3) and an expiration 24 hours ahead (was none);
  `durationSeconds` or `expirationTimestamp` set another one.
- `*Begin` methods build dry-run psbts for bitcoin sends and utxo creation (no input is reserved);
  `sendBegin` still reserves the transfer's allocations until `sendEnd` or `failTransfers`.
- `sendBegin` returns `{ psbt, batchTransferIdx }` (was the psbt), so a transfer that is not finished can be
  released with `failTransfers(batchTransferIdx)`. `sendEnd` returns `{ txid, batchTransferIdx, entropy }` with
  `batchTransferIdx` a number.
- `signPsbt(psbt, { approvedOutputs, maxFee })` checks a psbt from the account's `*Begin` methods against what that
  call requested (a witness invoice's output, the recipient, the utxos created, a drain's `destroyAssets`), and
  applies `transactionMaxFee` to bitcoin sends and drains and `transferMaxFee` to RGB operations.
- `drainTo` checks `transactionMaxFee`; `burn` and `inflate` check `transferMaxFee`.
- `signPsbt` checks the psbt before signing: every input is the wallet's, the fee is within `maxFeeSats`,
  at most one output pays outside the wallet, colorable inputs are only spent with an RGB commitment.
  It signs in JavaScript from the seed (the rgb-lib wallet is watch-only).
- `refresh(assetId)` and `sync(options)` are the rgb-lib calls; `refreshWallet()` and `syncWallet()` (both
  keychains) are kept.
- `decodeRgbInvoice(invoice)` takes the invoice string; `decodeRGBInvoice({ invoice })` is kept.
- `issueAssetIfa` takes `rejectListUrl`; `rejectListUrlOpt` is kept.
- `transfer` takes `witnessAmountSat`; the 2.x `witnessData: { amountSat, blinding }` is kept.
- `getRgbWallet()` returns the `@utexo/rgb-lib-bare` wallet (was the 2.x binding wrapper); its methods
  take the online session from `getRgbOnline()`.
- When the signer refuses a psbt it throws `OnchainSigningError`, an `AssertionError` with a `code`.
- `getAccount(index)` throws `ValueError` for an index other than 0, and
  `DisposalError` after `dispose()`; `dispose()` zeroes the manager's own copy of the seed (a caller's buffer is left intact).
- Witness transfers check the output against the script decoded from the
  invoice's recipient ID.
- Only mainnet, signet and utexo have default endpoints: mainnet `ssl://electrs-01.utexo.com:50002` and
  `rpcs://rgb-proxy.utexo.com/json-rpc`, signet `ssl://stage.electrs-signet.mint.utexo.com:60602` and
  `rpcs://sandbox.rgb-proxy.utexo.com/json-rpc`, utexo `https://dev.esplora-01.mint.utexo.com` and
  `rpcs://dev.rgb-proxy.utexo.com/json-rpc`. testnet, testnet4 and regtest lost theirs: pass
  `indexerUrl` and `transportEndpoint`, or the account throws `ValueError`.
- `transfer` checks the invoice's network against rgb-lib's network of the wallet (`Signet`, `SignetCustom`, ...).
- BTC sends and UTXO creation build dry-run PSBTs, so a refused PSBT reserves nothing.
- A failed cleanup after a refused transfer is attached as `error.cleanupError`.
- `burn` checks that `reason` is 32 bytes in hex, as rgb-lib requires.
- Errors are WDK errors: `ValueError` for invalid options and invoices, `AssertionError` for
  transactions that don't match the request, `DisposalError` after `dispose()`.
- `transactionMaxFee` and `transferMaxFee` are checked before signing and allow a fee equal to
  the limit, as in the other WDK modules.
- Integer options (amounts, precision, sizes, numbers of utxos, confirmations, durations, a
  vanilla sync lookback, EVM lock bounds) take a `number`, a `bigint` or a decimal string and must
  be integers (`ValueError` otherwise); they reach rgb-lib as `BigInt`. `evmChains` must be an
  object with u64 chain ids and lock bounds.
- Values read from rgb-lib (`getAssetBalance`, `listAssets`, `listTransfers`, `listUnspents`,
  `listTransactions`, `receiveAsset`, `decodeRgbInvoice`, issuance results) carry their integers
  as `BigInt`, as `@utexo/rgb-lib-bare` 0.4 returns them. `batchTransferIdx` in operation results
  and `block` in `getTransaction` stay numbers.

### Added
- `inspectPsbt(psbt, options)`: the signer's plan of a psbt (txid, fee, vsize, inputs and outputs with their role),
  checked as `signPsbt` checks it, without signing.
- `burnBegin`/`burnEnd`, `inflateBegin`/`inflateEnd`, `drainToBegin`/`drainToEnd`.
- `importContract`, `exportContract`, `getReceivedMint`.
- `checkIndexerUrl(indexerUrl, { network })`: checks an indexer for a network before configuring it.
- `getConsignmentPath(assetId, txid)`, `getConsignment(assetId, txid)` (base64) and `inspectConsignment(options)`,
  also on `WalletAccountReadOnlyRgb`: the consignment of an operation of the wallet, e.g. the proof of a burn.
- `signTransaction({ to, value, feeRate })` returns a signed psbt without sending it; `sendTransaction`
  and `quoteSendTransaction` also take that signed psbt.
- `getRgbOnline()`.
- `burn`, `getTransaction`, `getAssetMetadata`, `getFeeRate`, `deleteTransfers`,
  `messageAddress`, `transactionMaxFee`, `reuseAddress` and `maxFeeSats` options.
- Esplora indexers (`http://`, `https://`) besides electrum.
- The `signet_custom` network (rgb-lib's `SignetCustom`: signet keys and addresses). It has no default
  endpoints.
- `supportedSchemas`, `allowRecklessSchemas` and `evmChains` options, passed to rgb-lib as is.
  BFA is supported. By default a mainnet wallet supports NIA, CFA and UDA only, as rgb-lib
  refuses IFA and BFA on mainnet unless `allowRecklessSchemas` is set.
- VSS backup again, without rgb-lib: the `vss: { url }` option, `vssBackup({ replaceVersion })`,
  `vssBackupInfo({ offline })` and `restoreAccountFromVss({ overwrite })`, and `VssError`. A JavaScript client
  uploads rgb-lib's backup archive, encrypted again, with secrets derived from the 64-byte seed (a seed phrase or the
  seed itself), so a backup made with secrets derived from the phrase does not open here. Uploads run
  only when asked, and replace only the server version the wallet knows (`VSS_VERSION_CONFLICT` otherwise, with
  `replaceVersion` as the way out for the wallet to keep). An overwriting restore keeps the replaced wallet aside.
  VSS is on by default with `DEFAULT_VSS_SERVER_URL` (UTEXO's development server), except on regtest and signet_custom; `vss: null` turns it off.
  The 2.x VSS API (`configureVssBackup`, automatic uploads) and its server data are not supported.

### Removed
- `@utexo/rgb-sdk`, `@utexo/rgb-sdk-core`, `bip39`, `@scure/bip32` 1.x dependencies.
- The 2.x VSS backup (rgb-lib's `VssBackupClient`, `configureVssBackup`, automatic uploads), gone from rgb-lib
  master; see Added for its replacement.
- `rotateVanillaAddress`/`rotateColoredAddress`, gone from rgb-lib: with `reuseAddress: false`,
  `getAddress()` returns a new address on every call.
- Node.js runtime: the module runs on Bare only (Android and iOS; macOS arm64 for development).

### Kept from 2.x
`at` and `fromBackup` (seed phrase or seed), `coloredPath`, `getRgbWallet`, `getTransfers`,
`getTransferReceipt`, `estimateFeeRate`, `registerWallet`, `refreshWallet`, `syncWallet`,
`restoreFromBackup`, `decodeRGBInvoice`, `sendBegin`/`sendEnd` (`sendBegin` now returns an object), `sendBtcBegin`/`sendBtcEnd`,
`createUtxosBegin`/`createUtxosEnd`, `signPsbt`, `failTransfers(batchTransferIdx)`, `receiveAsset`'s
`expirationTimestamp`, `createUtxos`'s `upTo`.

## [2.0.3] — 2026-01-28

### Changed
- README: doc-only refresh.

## [2.0.2] — 2026-01-26

### Fixed
- Release workflow: use the input version for the GitHub Release tag
  so the published tag matches the published npm version.

## [2.0.0] — 2026-01-26

### Removed

- `rgbNodeEndpoint` configuration parameter (no longer required)
- `rgbNodeEndpoint` requirement from `WalletManagerRgb` constructor

### Added

- `indexerUrl` configuration parameter (Electrs indexer URL)
- `transportEndpoint` configuration parameter (Transport endpoint)
- `dataDir` configuration parameter (RGB state data directory)
- `failTransfers(transferId)` method to `WalletAccountRgb` for failing transfers
- `restoreFromBackup()` static method support in `WalletAccountRgb.fromBackup()` for restoring wallets from encrypted backups

### Changed

- `getTransfers()`: Now returns `Array<RgbTransfer>` instead of `Promise<Array<RgbTransfer>>` (synchronous)
- `toReadOnlyAccount()`: Now returns `WalletAccountReadOnlyRgb` instead of `Promise<WalletAccountReadOnlyRgb>` (synchronous)
- `listAssets()`: Now returns `Array<ListAssets>` instead of `Promise<Array<ListAssets>>` (synchronous)
- `issueAssetNia()`: Now returns `IssueAssetNIA` instead of `Promise<IssueAssetNIA>` (synchronous)
- `receiveAsset()`: Now returns `InvoiceReceiveData` instead of `Promise<InvoiceReceiveData>` (synchronous)
- `sendBegin()`: Now returns `string` instead of `Promise<string>` (synchronous)
- `sendEnd()`: Now returns `SendResult` instead of `Promise<SendResult>` (synchronous)
- `createUtxosBegin()`: Now returns `string` instead of `Promise<string>` (synchronous)
- `createUtxosEnd()`: Now returns `number` instead of `Promise<number>` (synchronous)
- `listUnspents()`: Now returns `Array<Unspent>` instead of `Promise<Array<Unspent>>` (synchronous)
- `listTransactions()`: Now returns `Array<RgbTransactionReceipt>` instead of `Promise<Array<RgbTransactionReceipt>>` (synchronous)
- `listTransfers()`: Now returns `Array<RgbTransfer>` instead of `Promise<Array<RgbTransfer>>` (synchronous)
- `refreshWallet()`: Now returns `void` instead of `Promise<void>` (synchronous)
- `syncWallet()`: Now returns `void` instead of `Promise<void>` (synchronous)
- Parameter naming: `asset_id` → `assetId` in `receiveAsset()` and `sendBegin()` methods
- Parameter naming: `witness_data` → `witnessData` in `sendBegin()` method
- Parameter naming: `fee_rate` → `feeRate` in `sendBegin()`, `createUtxos()`, and `createUtxosBegin()` methods
- Parameter naming: `min_confirmations` → `minConfirmations` in `sendBegin()` method
- Parameter naming: `up_to` → `upTo` in `createUtxos()` and `createUtxosBegin()` methods
- Parameter naming: `signed_psbt` → `signedPsbt` in `sendEnd()` and `createUtxosEnd()` methods
- `RegisterWalletResult.btc_balance` → `RegisterWalletResult.btcBalance`
- `createBackup()` return type: `download_url` → `downloadUrl`
- `WalletManagerRgb.getAccount()`: Now passes `dataDir`, `indexerUrl`, and `transportEndpoint` to account creation
- Multiple methods from async to sync where underlying RGB SDK methods are synchronous
- Internal method implementations to align with RGB SDK API changes
- TypeScript definitions to reflect all API changes
- JSDoc comments to reflect new parameter names and return types

### Fixed

- `restoreFromBackup()` call in static `fromBackup()` method - now correctly calls the imported function instead of instance method
- `sendEnd()` method parameter mapping - now correctly uses `signedPsbt` instead of `signed_psbt`
- `quoteSendTransaction()` and `quoteTransfer()` methods to use camelCase parameter names

## [1.0.0] — 2026-01-23

### Added
- Initial release of the RGB wallet SDK wrapper.
