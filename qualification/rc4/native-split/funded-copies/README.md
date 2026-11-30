# Split native package recovery qualification

Recorded result: passed on macOS ARM64 with Node 26.11.1 and Bare 1.37.1, distribution source `5f19dad46f73909f541af4d12ad88e174b67866a`. The SDK archive SHA-256 is `02b2559083303c5cd0e07545b0c034cece4361058d7a36ce841bdd813cae89fa`. See `summary.json` for linked receipts and unchanged native identities. This qualifies desktop recovery of local funded test state, not new transfers or mobile/hosted settlement.

This test installs only `@utexo/wdk-wallet-rgb` from a verified loopback npm distribution. Its sixteen exact native payload dependencies are fetched through npm. Every admitted package file and lockfile integrity is checked before opening a wallet. Node and Bare use their normal package loaders; no native path or digest override is supplied.

The financial inputs are four **copies** of the completed November 28 local qualification wallets. The source wallets must be closed. The runner rejects symlinks, checks for open file handles, records every original file's hash and metadata, and verifies that all copied files have independent inodes. It rechecks the originals after the native run. Private seeds, wallet databases and detailed original filesystem inventories stay outside the source repository.

Two host processes per runtime exercise offline reads and online recovery after a complete process restart. They check the saved BFA contract metadata, NIA/CFA/BFA balances, identity and an existing BIP-322 signature, eight sends by original operation ID, and ten V1 burn proofs byte for byte. The latter cover all five originally qualified destination routes. Financial native calls and signing approvals are rejected by the test peer. Only opening, reading, connecting and copy-local journal reconciliation are allowed. This does not issue, mint, send, burn, create an invoice or cancel one.

The retained isolated regtest fixture must be healthy at Electrum port 48001, RGB proxy port 48090, Bitcoin RPC port 48443 and Anvil port 48545. Do not substitute a hosted endpoint, recreate the fixture, reset a chain or modify the original wallets. `audit-chain.py` separately verifies that the original eight sends and ten burns remain confirmed on that chain. All RPC methods used by that script are read-only.

Run once in a fresh private qualification directory containing the four runner files. Supply the completed prior qualification directory containing `private-state.json`, `result.json` and its `wallets` directory. The source commit must match the independently verified distribution:

```sh
export WDK_PREVIOUS_FUNDED_ROOT='/path/to/completed/private/funded-qualification'
export WDK_BARE_EXECUTABLE='/path/to/bare'
export WDK_EXPECTED_DISTRIBUTION_SOURCE='<verified exact source commit>'
python3 -I -B /path/to/sdk/scripts/with-local-npm-distribution.py \
  --directory /path/to/verified/distribution \
  -- python3 -I -B /path/to/private/qualification/run-qualification.py
```

Output creation is exclusive. A failed run must be inspected before continuing; do not overwrite a completed receipt or rerun financial setup. No upstream code or production test gate is relaxed by this harness.

For the independent chain audit, set `WDK_TEST_BITCOIN_AUTH` to the retained disposable fixture RPC credential and run `audit-chain.py <prior-funded-directory> <new-output-file>` immediately before and after the recovery run. Compare the resulting chain tip, mempool and eighteen transaction records. Do not commit that environment variable or private wallet inputs. The recorded audits are identical.

The only stopped dependency needed here was the existing isolated Electrs container. It was started for the test and returned to its original stopped state afterwards. No other container was restarted or stopped. Temporary consumer dependencies were deleted after acceptance; the admitted archives, package lock, four private wallet copies and original fixture remain intact.
