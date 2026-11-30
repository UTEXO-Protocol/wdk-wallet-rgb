# Releasing the on-chain SDK

The prepared version is `3.0.0-rc.4`. Version 3 breaks from 2.x. This first publication is qualified with fresh wallets; older alpha/RC test databases are not a release dependency. The npm distribution tag is `next`, not `latest`. This procedure does not authorize publication, merging, tags or a GitHub Release; those require the release owner's instruction.

## What is being released

The distribution contains seventeen npm archives: the JavaScript/types SDK, five Node-API payloads and eleven Bare payloads. `scripts/native-payloads.json` lists every exact package name and target. Each payload contains one qualified binary; splitting does not alter its bytes or SHA-256. The SDK uses mandatory exact-version dependencies, without host filters, so desktop installs retain the Android/iOS cross-build inputs even with `--omit=optional`. Installation needs no lifecycle scripts or native compilation.

Each archive must be at most 64 MiB. Its base64-encoded attachment plus a 1 MiB allowance for metadata must fit within 96 MiB. These are conservative project limits, not a claim about npm's server limit. The old combined Linux archive was approximately 312 MB and was rejected during upload; `npm publish --dry-run` alone cannot test the server's upload limit. Both size checks run during assembly and again before publication.

All binaries must use the exact public RGB-Tools rgb-lib commit and registry protocol graph recorded in the native manifest and locks. The candidate pins `f4971e0165c2ed35ca74e65e3fd0071e4eed7f2d`, the merged upstream source including public contract API PR #124. It is not yet an upstream release. No downstream Cargo source overrides or source-file patches are applied. Keep the prepared source clean. The remaining Esplora TLS findings are recorded in [DEPENDENCY-POLICY.md](DEPENDENCY-POLICY.md); they are not fixed or hidden by this candidate.

## Build and qualification

1. Start with a clean, reviewed commit. Run `npm ci --ignore-scripts`, `npm test`, `npm run check:types`, the release-tool regression tests, the source-only package check, and the locked Rust release tests. Use Rust 1.94.0 and Bare 1.37.1 or newer as specified by the build.
2. Build every changed native target in `.github/workflows/build.yml`. The pinned public dependency requires no private source credential. Require successful qualification for all five Node addons and eleven Bare addons. An unchanged runtime may retain its earlier admitted artifacts only when the per-runtime source verifier proves identical native inputs and SDK version. A skipped job alone is not qualification.
3. Download each artifact from that exact producer commit. Verify GitHub's archive digest, the binary hash and the platform receipt. Record all identities in the committed platform receipt. Admit all five Node hashes in `src/onchain-node-native.json` and eleven Bare hashes in `src/onchain-bare-native.json`; do not rename an older mobile library to impersonate a new version.
4. Reconstruct the delivery set from a clean, committed checkout and the admitted artifacts:

```sh
python3 -I -B scripts/assemble-npm-release.py --version 3.0.0-rc.4 assemble \
  --artifacts /absolute/path/native-artifacts \
  --destination /absolute/path/new-release-directory
```

5. Verify the distribution, then run clean packed consumers. The consumer runner serves only these exact archives from a temporary read-only loopback registry, installs just the SDK, and verifies every transitive payload and installed file. It uses no workspace links or install scripts. Other dependency scopes still come from npm.

```sh
python3 -I -B scripts/assemble-npm-release.py --version 3.0.0-rc.4 verify \
  --directory /absolute/path/new-release-directory/assets
bash scripts/test-release-consumers.sh /absolute/path/new-release-directory/assets
```

6. Execute the selected addons, verify wrong/missing/corrupt payload rejection and native handshakes, and test wallet open, signing, shutdown and reopen. Native changes still require funded ordinary RGB, BTC, BFA mint/burn/proof recovery and distinct-proxy qualification. Packaging changes retain native qualification only when every binary hash and native input remains identical; they need new packed-consumer and mobile linking/runtime acceptance. Build/ABI checks alone do not substitute for installed-app acceptance. Preserve complete RGB directories and operation journals; seed import alone does not recover missing RGB state.

The artifact root contains `node-<target>` and `bare-<target>` directories. Assembly requires a clean checkout, committed source identities, exact package inventories, all sixteen targets and unchanged native inputs since the producer. It emits seventeen archives, `SHA256SUMS` and `distribution-manifest.json`, including their publish order and size policy. It rejects stale or missing binaries, mixed versions, altered source, unadmitted files and unsafe archive entries. Source workspaces contain templates; a source-only `npm pack` is not a complete release. Hold removal, tags and publication still require release-owner authorization.

## PR and application order

1. SDK #23 and the original workflow #24 are merged. Review and merge the payload-split change before dispatching this release. The pinned RGB source is already merged upstream; #138 is closed and is not a release dependency. Preserve native producer ancestry and review the exact distribution/consumer evidence. Consuming applications require their own final-package acceptance before release.
2. Assemble the delivery set from the final committed release source with the holds cleared. Removing a hold changes a packed file, so the qualification archive's checksum cannot identify the release archive. Repack, verify all source and native identities, and repeat packed-consumer checks. The existing admitted binaries can be reused only while the SDK version and native build inputs remain unchanged. A version bump requires rebuilt versioned mobile libraries.
3. Publish and verify all sixteen native packages first, then publish the SDK under `next`. Attach all seventeen archives, `SHA256SUMS` and the distribution manifest to the GitHub Release. Never expose the SDK before its exact dependencies are available.
4. Update [Iris #11](https://github.com/UTEXO-Protocol/utexo-mobile/pull/11) from its frozen local archive to the exact published version and integrity. Update the coupled package/source/profile pins, admit the registry package, then rebuild and test that final application integration before merging it into `dev`. Iris #10 is already contained in #11 and needs no separate merge.

The application qualification uses WebRGB and WalletConnect `0.1.7`; a newer wire protocol needs separate compatibility qualification. The required transport/bridge changes and RGB-Tools public contract API #124 are merged. The former Lightning dependency stack and superseded contract API #103 are not release dependencies.

## Publication, when authorized

The manual [Release workflow](.github/workflows/release.yml) publishes through npm trusted publishing (OIDC). It does not need an npm token or personal npm access for the person dispatching it. Merging code or pushing a tag does not publish anything. The workflow runs only from `main`, and its `publish` input defaults to `false`.

### One-time DevOps setup

An npm package owner must confirm access and configure trusted publishing for **all seventeen package names**, including the new payloads listed in `scripts/native-payloads.json`. Trust on the SDK does not grant publication rights to its dependencies. Use the same settings for every package:

| Setting | Value |
| --- | --- |
| Provider | GitHub Actions |
| Organization | `UTEXO-Protocol` |
| Repository | `wdk-wallet-rgb` |
| Workflow filename | `release.yml` |
| Environment | `npm` |
| Allowed action | Direct `npm publish` |

Use the GitHub `npm` environment with the team's approval and branch protection policy. If approval is required, ensure an eligible reviewer can approve the release. Do not add `NPM_TOKEN` or reuse a source-read token. Stage-only permission is insufficient: this workflow intentionally uses direct publishing, without a second npm stage approval. See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).

If npm does not yet recognize the package, the npm owner must resolve first-publication setup before this workflow can authenticate. An anonymous registry 404 does not establish package ownership or permission. Configure a new trust relationship close to release: npm currently expires an unused new configuration after two days. The dry run cannot validate OIDC authorization because it never requests publication.

### Run the release

1. Merge the reviewed release source while preserving native producer ancestry. In Actions → Release → Run workflow, select `main`, enter `3.0.0-rc.4`, and leave **publish unchecked**.
2. Inspect the successful run and its `npm-release-<run>-<attempt>` artifact. The workflow downloads the exact sixteen admitted artifact IDs, checks successful producer runs, ZIP digests and binary hashes, and reconstructs seventeen archives with pinned Node/npm. It verifies committed sources, payload inventories and upload-size limits, then exercises actual Node/Bare consumers. The manifest pins every produced archive; its checksum is passed between jobs and checked again before publication. Different compressors can produce different gzip bytes; all publication retries must use the exact prepared bytes. Artifact expiry fails closed instead of selecting a newer build silently.
3. After approval and DevOps setup, dispatch from reviewed `main` with **publish checked**. Only the separate `npm` environment job receives OIDC permission. It preflights all versions before uploading, then submits each missing native payload once without waiting between uploads. After all native submissions, it verifies every payload’s public bytes and `next` tag. Only after all native checks pass does it submit and verify the SDK. Lifecycle scripts remain disabled.
4. Require all registry checks to pass. Each compares public size, SHA-256, SHA-1 and SHA-512 with its prepared archive and verifies `next`. Interrupted/partial releases are resumable: identical existing versions are skipped, different bytes or a different tag stop the release. Only registry reads retry automatically, with a shared 30-minute availability budget for all native checks after submission, and a separate 30-minute budget for the SDK (plus any in-flight network request). npm scans packages before they become installable; [availability can take 15 minutes or longer](https://github.blog/changelog/2026-07-28-npm-publish-time-malware-scanning-and-dual-use-metadata/). A timeout does not prove an upload failed or that npm rejected it. If a submitted version remains unavailable, inspect npm notifications/settings or contact npm support before retrying publication. Retry logs identify the package, failing HTTP URL, attempt and elapsed time. Integrity conflicts and authorization errors stop immediately. A failed upload is never replayed in the same run. Inspect registry state before rerunning; do not change a version or dist-tag automatically.
5. Separately, when authorized, create the matching tag and GitHub Release at the exact source SHA. Attach all seventeen archives, `SHA256SUMS`, `distribution-manifest.json` and the registry receipt; use `RELEASE-NOTES.md`. This workflow creates no tags or GitHub Releases. Update Iris to the registry distribution and qualify it separately.

The workflow's consumer checks exercise fresh offline wallets, native hash rejection, contract import/export and reopen on the runner's Node/Bare hosts. They verify the already qualified archive, not new funded, mobile or hosted settlement scopes. A new version or packed-file change needs updated qualification and, when native inputs/version change, newly admitted binaries; changing workflow inputs cannot bypass those requirements.

Stable `3.0.0` is a separate release decision. Its versioned mobile libraries must be built and admitted for that version. Application/device acceptance and hosted settlement claims must have their own evidence before they are advertised.

## Scope and non-goals

The release candidate supports the APIs documented in `onchain.d.ts` and `webrgb-onchain.d.ts`, including standalone public contract registration/export. It does not promise every upstream RGB API or the old wrapper's aliases. Automatic VSS restore, a legacy 2.x wallet-data converter and Mainnet BFA are not advertised capabilities. Ordinary BTC/NIA/CFA wallet operation does not depend on those features. Cancellation exclusions and ambiguous signed-input reservations are financial protections, not temporary release switches.

The package contains no deployment-specific USDT export, seed, proxy credential or wallet data. Preserve the complete RGB wallet directory, including the operation/input journals, for recovery.
