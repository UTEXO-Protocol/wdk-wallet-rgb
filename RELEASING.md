# Releasing the on-chain SDK

The prepared version is `3.0.0-rc.4`. Version 3 breaks from 2.x. This first publication is qualified with fresh wallets; older alpha/RC test databases are not a release dependency. The npm distribution tag is `next`, not `latest`. This procedure does not authorize publication, merging, tags or a GitHub Release; those require the release owner's instruction.

## What is being released

One npm archive contains the JavaScript/types, documentation/notices, five Node-API addons and eleven Bare addons. Node selects the exact addon for its host automatically. Installing the npm archive never downloads or builds native code.

All binaries must use the exact public RGB-Tools rgb-lib commit and registry protocol graph recorded in the native manifest and locks. The candidate pins `f4971e0165c2ed35ca74e65e3fd0071e4eed7f2d`, the merged upstream source including public contract API PR #124. It is not yet an upstream release. No downstream Cargo source overrides or source-file patches are applied. Keep the prepared source clean. The remaining Esplora TLS findings are recorded in [DEPENDENCY-POLICY.md](DEPENDENCY-POLICY.md); they are not fixed or hidden by this candidate.

## Build and qualification

1. Start with a clean, reviewed commit. Run `npm ci --ignore-scripts`, `npm test`, `npm run check:types`, the release-tool regression tests, the source-only package check, and the locked Rust release tests. Use Rust 1.94.0 and Bare 1.37.1 or newer as specified by the build.
2. Build every changed native target in `.github/workflows/build.yml`. The pinned public dependency requires no private source credential. Require successful qualification for all five Node addons and eleven Bare addons. An unchanged runtime may retain its earlier admitted artifacts only when the per-runtime source verifier proves identical native inputs and SDK version. A skipped job alone is not qualification.
3. Download each artifact from that exact producer commit. Verify GitHub's archive digest, the binary hash and the platform receipt. Record all identities in the committed platform receipt. Admit all five Node hashes in `src/onchain-node-native.json` and eleven Bare hashes in `src/onchain-bare-native.json`; do not rename an older mobile library to impersonate a new version.
4. Stage Node addons with `scripts/stage-node.mjs` and Bare addons with `scripts/stage-bare.mjs`, then run `node scripts/check-candidate-pack.mjs --require-all-targets`. A source-only archive is not the release package. Pack from committed source with `npm pack --ignore-scripts --pack-destination <directory>`.
5. Install that tarball into clean Node and Bare consumers. Execute the selected addon, verify hash rejection and its native handshake, and run the funded ordinary RGB, BTC, BFA mint/burn/proof recovery and distinct-proxy tests on isolated fixtures. Use fresh wallets, verify seed import separately from complete RGB state recovery, and check keys, balances, pending invoices, allocations, interrupted operations and proof bytes after repeated reopen. Install the consuming application's exact final build and test fresh creation/import and its own lifecycle. Future updates to a released application will require update acceptance against its actual distributed baseline; that is not a first-release gate. Retain evidence for the exact archive and binaries. A funded host pack may qualify the complete archive only when an independent comparison proves identical runtime files, dependency metadata, native manifest identity and host binary bytes; record permitted documentation/target additions and still run fresh consumers of the complete archive. Build/ABI checks on mobile do not substitute for installed-app acceptance.
6. While package qualification or publication approval is pending, verify the complete candidate without assembling release assets:

```sh
python3 scripts/prepare-release.py \
  --verify-qualification \
  --qualification qualification/rc4/platforms.json \
  --archive /absolute/path/utexo-wdk-wallet-rgb-3.0.0-rc.4.tgz \
  --artifacts /absolute/path/native-artifacts
```

This checks committed source, all sixteen binaries and every packed file. It reports `publicationAllowed: false` and rejects `--output`. It still rejects a native artifact admission hold. It cannot clear a hold or publish a package. A separate `npm publish /absolute/path/utexo-wdk-wallet-rgb-3.0.0-rc.4.tgz --dry-run --ignore-scripts --access public --tag next` checks npm's local publication plan without uploading; it does not establish registry ownership, authentication or server acceptance.

7. After qualification and review of hold removal, generate the complete local delivery set:

```sh
python3 scripts/prepare-release.py \
  --qualification qualification/rc4/platforms.json \
  --archive /absolute/path/utexo-wdk-wallet-rgb-3.0.0-rc.4.tgz \
  --artifacts /absolute/path/native-artifacts \
  --output /absolute/path/new-release-directory
```

Qualification-only candidates retain `publicationHold: true`; the release tool must reject them. Remove that hold in a reviewed commit only after the release owner accepts the documented dependency policy and every target and consumer check is complete. Do not temporarily remove it to run a qualification check.

The artifact root contains `node-<target>` and `bare-<target>` directories. The tool requires a clean checkout, committed source identities, exact package inventory, all sixteen targets and unchanged native inputs since the producer. It emits the complete npm archive, `SHA256SUMS` and a release manifest. Per-runtime producer commits are permitted only after the verifier proves unchanged inputs for every reused artifact. It rejects stale or missing binaries, unadmitted package files and unsafe archive entries. It does not publish anything.

## PR and application order

1. Review and finalize [SDK #23](https://github.com/UTEXO-Protocol/wdk-wallet-rgb/pull/23). The pinned RGB source is already merged upstream; #138 is closed and is not a release dependency. Clear native artifact admission only after verifying the complete rebuilt matrix. Keep publication hold until the exact pack, funded fresh-wallet/restart/recovery and consumer checks pass and the release owner accepts the documented dependency policy. Commit and review publication-hold removal as part of finalization. Consuming applications require their own final-package acceptance before release. Merge with a normal merge commit: `verify_source()` requires the reviewed native producer to remain an ancestor of the release source. Squashing or rebasing this branch would require changing and requalifying that provenance procedure before its artifacts could be admitted.
2. Assemble the delivery set from the final committed release source with the holds cleared. Removing a hold changes a packed file, so the qualification archive's checksum cannot identify the release archive. Repack, verify all source and native identities, and repeat packed-consumer checks. The existing admitted binaries can be reused only while the SDK version and native build inputs remain unchanged. A version bump requires rebuilt versioned mobile libraries.
3. Publish the verified `3.0.0-rc.4` archive under `next` and attach the complete archive, `SHA256SUMS` and release manifest to the GitHub Release. The npm archive delivers all supported native targets.
4. Update [Iris #11](https://github.com/UTEXO-Protocol/utexo-mobile/pull/11) from its frozen local archive to the exact published version and integrity. Update the coupled package/source/profile pins, admit the registry package, then rebuild and test that final application integration before merging it into `dev`. Iris #10 is already contained in #11 and needs no separate merge.

The application qualification uses WebRGB and WalletConnect `0.1.7`; a newer wire protocol needs separate compatibility qualification. The required transport/bridge changes and RGB-Tools public contract API #124 are merged. The former Lightning dependency stack and superseded contract API #103 are not release dependencies.

## Publication, when authorized

The manual [Release workflow](.github/workflows/release.yml) publishes through npm trusted publishing (OIDC). It does not need an npm token or personal npm access for the person dispatching it. Merging code or pushing a tag does not publish anything. The workflow runs only from `main`, and its `publish` input defaults to `false`.

### One-time DevOps setup

After `release.yml` is on `main`, an npm package owner must confirm access to `@utexo/wdk-wallet-rgb` and configure its trusted publisher:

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
2. Inspect the successful run and its `npm-release-<run>-<attempt>` artifact. The workflow downloads the exact sixteen admitted artifact IDs, checks their successful producer runs, ZIP digests and addon hashes, then reconstructs the complete archive with the pinned Node/npm versions. It verifies every packed file against both the qualified source snapshot in `qualification/rc4/first-release/final/complete-pack.json` and the dispatch commit, then runs actual Node/Bare consumers. Node distributions use different gzip libraries, so archive compression may differ from the earlier macOS qualification tarball even when every file is identical. The release manifest records that equivalence; the preparation job's exact archive checksum is required again before publication. All outputs stay outside the source checkout. The workflow never selects a newer artifact or rebuilds silently if an admitted artifact expired; restore and review the release inputs first. The current producer artifacts have fourteen-day retention.
3. After approval to publish and DevOps setup, dispatch again from the reviewed `main` with the same version and **publish checked**. Preparation repeats. Only the separate job using environment `npm` receives OIDC permission; it reverifies every packed file before publishing the exact archive with public access and tag `next`. Lifecycle scripts remain disabled. No source-only checkout is published.
4. Require the final registry check to pass. It downloads the public archive and compares its size, SHA-256, SHA-1 and SHA-512 with the qualified archive, then verifies `next`. If a publish response is lost, rerun: an identical existing version is verified and publication is skipped. Different bytes under that version fail. The workflow never overwrites versions or moves a changed distribution tag on retry. If publication succeeded but the final check failed, inspect the public version before taking further action; do not bump a version or publish a second package automatically.
5. Separately, when authorized, create the matching Git tag and GitHub Release at the workflow's exact source SHA. Attach its verified archive, `SHA256SUMS`, `release-manifest.json` and registry verification receipt; use `RELEASE-NOTES.md`. This workflow does not create tags or GitHub Releases. Update Iris to the verified registry version as described above.

The workflow's consumer checks exercise fresh offline wallets, native hash rejection, contract import/export and reopen on the runner's Node/Bare hosts. They verify the already qualified archive, not new funded, mobile or hosted settlement scopes. A new version or packed-file change needs updated qualification and, when native inputs/version change, newly admitted binaries; changing workflow inputs cannot bypass those requirements.

Stable `3.0.0` is a separate release decision. Its versioned mobile libraries must be built and admitted for that version. Application/device acceptance and hosted settlement claims must have their own evidence before they are advertised.

## Scope and non-goals

The release candidate supports the APIs documented in `onchain.d.ts` and `webrgb-onchain.d.ts`, including standalone public contract registration/export. It does not promise every upstream RGB API or the old wrapper's aliases. Automatic VSS restore, a legacy 2.x wallet-data converter and Mainnet BFA are not advertised capabilities. Ordinary BTC/NIA/CFA wallet operation does not depend on those features. Cancellation exclusions and ambiguous signed-input reservations are financial protections, not temporary release switches.

The package contains no deployment-specific USDT export, seed, proxy credential or wallet data. Preserve the complete RGB wallet directory, including the operation/input journals, for recovery.
