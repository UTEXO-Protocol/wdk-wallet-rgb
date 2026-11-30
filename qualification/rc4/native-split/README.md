# Split native distribution qualification

Candidate source: `5f19dad46f73909f541af4d12ad88e174b67866a`.
Native producer: `60f22b2a62665ee61c4d0898320e29999c9f6209`.
SDK and payload version: `3.0.0-rc.4`.

The release now contains the SDK and sixteen exact-version native payloads. All original binary bytes, hashes, upstream source identities and mobile library names are retained. The distribution manifest records every package, packed file, size and integrity value. None of these checks publishes a package or establishes npm ownership/OIDC permission.

## Distribution and desktop checks

The Linux pack uses Node 24.22.2 and npm 11.20.0, matching the Release workflow. The SDK archive is 283,621 bytes; the largest native archive is 23,590,641 bytes. Every archive satisfies the 64 MiB archive and 96 MiB estimated request policy. The macOS compressor produces different gzip bytes, but independent comparison proves all seventeen archives have identical file contents. See `distribution-manifest.json`, `compression-equivalence.json`, `native-preservation.json` and `desktop-and-distribution.json`.

Fresh SDK-only installs through the read-only loopback registry fetch all sixteen payloads transitively with `--ignore-scripts --omit=optional`. Every installed file is rehashed; no workspace links or alternate native paths substitute for packed dependencies. Actual packed execution passes on all nine desktop targets:

| Runtime | Targets |
| --- | --- |
| Node | macOS ARM64/x64, Linux GNU ARM64/x64, Linux musl x64 |
| Bare 1.37.1 | macOS ARM64/x64, Linux GNU ARM64/x64 |

Each covers native hash rejection, all five network profiles in offline mode, wallet identity across shutdown/reopen, public account keys, native offline issuance guards and contract import/export/reimport without allocations. Bare is also exercised with the application's newer `bare-type` leaf dependency. macOS x64 uses Rosetta. GNU ARM64 requires GLIBC 2.38: the unchanged binary correctly fails on Debian Bookworm's older libc and passes in the compatible Debian Trixie fixture. GNU x64 requires GLIBC 2.34; the musl target is tested in Alpine.

Source validation passes 193 JavaScript tests, 89 Python release-tool tests, public TypeScript checks, Actionlint, ShellCheck and a runtime npm audit with zero findings. Native source admission proves no rebuild is needed; the platform binaries retain their original producer qualification. The partial-target CI packaging helper was separately exercised with reused Darwin ARM64 Node/Bare fixtures; those runs do not claim a new native producer.

## Mobile checks

See `mobile/README.md` and its acceptance receipt for the exact installed Release applications, target/ABI checks and runtime scopes. These are standalone SDK consumers, not a new Iris build or physical-device acceptance. Iris source and its existing application artifacts were not changed.

Android 17 ARM64 on 16 KiB pages passes all five profiles offline. iOS 27 ARM64 Simulator passes Regtest acceptance. Both pass BIP-322 and full-process restart with unchanged identity and saved contract bytes; the restart path requires existing contract metadata and cannot repair missing state by importing it again. All four Android ABIs and three iOS slices pass bundle/link and binary identity checks. The mobile receipt distinguishes the original iOS initial fixture from the corrected restart fixture, which reopened the same wallet directories using identical SDK/native bytes.

The mobile reproduction sources are retained exactly as executed, including their recorded local tool paths, which must be adapted on another host. Example distribution/staging paths in the two input JSON files are normalized. `bare-kit.h` matches `holepunchto/bare-kit@42ddd7310f11061a735fdd74c88d896376be9efa`; its original license and notice are included alongside it. No wallet databases or signing keys are included.

The first split candidate exposed an iOS multi-host condition-order defect: Bare's serialized mapping selected device metadata on the ARM64 simulator. The final candidate groups by architecture first, then simulator/default, and twelve real bundler/resolver regressions cover linked/offloaded imports and requires across all eleven Bare targets and both iOS host orders. Actual iOS runtime acceptance uses the multi-host JavaScript bundle; a single-host bundle does not substitute for that regression.

## Retained funded-wallet recovery

`funded-copies/summary.json` and its reproducible runner cover four independent copies of the earlier local funded wallets, using the final split SDK's normal Node/Bare loaders. Eight transfers and ten V1 burn proofs recover under their original identities after process restarts. Metadata, balances, public keys and BIP-322 verification remain stable. Original wallets, chain tip and mempool remain unchanged; no financial mutation or signing approval is requested. The isolated Electrs service is returned to its original stopped state.

This is recovery of previously funded local state. It is not a new transfer/mint/burn qualification, hosted bridge settlement, EVM payout or mobile funding claim. The unchanged native graph retains its earlier funded acceptance.

## Reproduce

From the candidate's clean committed source:

```sh
npm ci --ignore-scripts
npm test
npm run check:types
python3 -I -B -m unittest discover -s scripts/tests -p 'test_*.py'
python3 -I -B scripts/assemble-npm-release.py --version 3.0.0-rc.4 assemble \
  --artifacts /absolute/path/to/admitted-native-artifacts \
  --destination /absolute/path/to/new-distribution
bash scripts/test-release-consumers.sh /absolute/path/to/new-distribution/assets
```

Use `scripts/assemble-npm-release.py ... download` to obtain the exact admitted artifact IDs while available. Do not replace expired artifacts with a newer producer silently. The mobile and funded-copy directories provide their additional reproduction commands. Never copy private wallet inputs into this repository.

The Release workflow performs source/binary/inventory/size admission, fresh packed consumers and a registry preflight. Publication remains an explicit separate input, protected by the `npm` environment. It verifies every payload publicly before exposing the SDK and resumes partial releases only when existing bytes match exactly. DevOps must establish npm rights/trusted publishing for all seventeen package names. A local dry run does not test actual upload acceptance or OIDC authorization.
