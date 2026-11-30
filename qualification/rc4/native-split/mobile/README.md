# Split native package mobile acceptance

This disposable fixture consumes the packed `@utexo/wdk-wallet-rgb` and its mandatory native payload dependencies. It is separate from Iris and installs as `com.utexo.wdksplitqualification` on the owned Android and iOS qualification devices. It does not reset or open their Iris wallets.

The native host apps use the same admitted BareKit runtime as the previous qualification, through its public C API. They compile in Release mode, bundle their JavaScript, and require neither Metro nor an external JavaScript server.

## Build inputs and scope

- Install the SDK alone through the verified local npm distribution fixture with install scripts and optional dependencies omitted. Its 16 native packages must resolve transitively, without workspace links.
- `bundle-mobile.mjs` runs `bare-pack` for all four Android and all three iOS hosts. It calls the packed SDK's explicit `stageMobilePayloads` build API for the canonical multi-slice directory expected by `bare-link`.
- Android preserves every original addon byte; it does not apply the BareLink ELF rewrite. All four ABI variants are included in the universal APK.
- iOS builds ARM64 device and ARM64/x86-64 simulator applications. Link/sign changes are verified against original native sections and symbols.
- Actual runtime acceptance uses Android ARM64 (16 KiB pages) and the owned iOS ARM64 simulator. The installed iOS app uses normal ARM64-only framework embedding; the original universal frameworks and all three host branches in its JavaScript bundle are retained and verified separately. Device builds and other architectures are package/link qualification, not installed-device claims.

## Runtime checks

The app operates fully offline and authorizes no financial transaction. Android tests native hash rejection; create/read/dispose/reopen on Regtest, Mainnet, public Signet, Dev and Sandbox profiles; stable public account identity; BIP-322 signing and changed-message rejection; native offline issuance guards; public contract import/export/reopen/reimport without allocations; and a full process restart that reopens Regtest and requires the previously saved contract before export. iOS performs the same runtime boundaries on Regtest: six initial native openings, then two openings after a full process restart to check the existing account and persisted contract. Public-network mobile synchronization is not exercised.

Receipts contain public identity digests, source and binary hashes, and test results. Test seeds are synthetic fixtures. No funding, hosted bridge operation, physical-device acceptance, biometric flow, transaction settlement or proof-recovery claim is made by this mobile fixture; those financial SDK scopes are qualified separately.

## Reproduction

Use Node 22.23.3, npm 10.9.9, Android SDK/NDK paths and Xcode tools recorded in the scripts. Native BareKit inputs are the independently admitted archives from the earlier release qualification; hashes and original native payload identities are recorded in the receipt. Adjust only local tool and evidence-input paths when reproducing on another host.

Install `package.json` through SDK `scripts/with-local-npm-distribution.py` against the exact 17-archive distribution, with `npm install --ignore-scripts --omit=optional`. The lockfile records all exact JavaScript dependencies and package integrity; loopback registry addresses represent that immutable fixture, not public npm publication. Use the retained `worklet.mjs` directly or regenerate it with `prepare-worklet.py` from the same frozen SDK source, then run `test-harness-oracle.mjs`, `bundle-mobile.mjs`, `build-android.py`, `build-ios.py`, `build-ios.py --device` and `prepare-ios-runtime.py`. The public `stageMobilePayloads` API supplies the canonical external native directory, without mutating installed packages.

Install only on disposable devices under the separate qualification package ID. Start with empty qualification-app data, save the successful initial receipt, then terminate and reopen the app without clearing its data. Both native hosts read the prior PASS receipt and select the explicit restart path. The restart path requires existing imported-contract metadata; missing metadata causes a failure and is never repaired by reimport. It compares public identity fields independently of JSON order and evidence flags. `test-harness-oracle.mjs` proves these negative cases using mock state; installed application acceptance is recorded separately.

The initial iOS acceptance predates the harness restart-oracle correction. Its original successful receipt and synthetic wallet directories were retained. The final Release host reopened those exact directories with the stricter oracle; only the public baseline receipt was restored, without changing wallet state. No SDK/runtime/native binary changed between those runs. Android initial and restart acceptance both used the final corrected host.
