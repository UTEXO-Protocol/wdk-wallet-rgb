#!/usr/bin/env bash
set -euo pipefail

distribution=$(realpath "$1")
source_root=$(cd "$(dirname "$0")/.." && pwd)
if test -z "${WDK_TEST_REGISTRY_URL:-}"; then
  exec python3 -I -B "$source_root/scripts/with-local-npm-distribution.py" --directory "$distribution" \
    -- bash "$source_root/scripts/test-release-consumers.sh" "$distribution"
fi
cd "$source_root"
version=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).sdk.version' "$distribution/distribution-manifest.json")
runtime=${WDK_TEST_RUNTIME:-both}
case "$runtime" in both|node|bare) ;; *) exit 2 ;; esac
if test "$runtime" != node; then
  bare_cli=$(node -p 'require("bare-runtime")("bare")')
  chmod 0755 "$bare_cli"
  test "$("$bare_cli" --version)" = v1.37.1
  bare_target=$("$bare_cli" -e 'console.log(Bare.Addon.host)')
  bare_hash=$(node -p 'require("./src/onchain-bare-native.json").targets[process.argv[1]].sha256' "$bare_target")
fi
node_target=$(node --input-type=module -e '
  const { platform, arch } = process
  if (!["darwin", "linux"].includes(platform) || !["arm64", "x64"].includes(arch)) throw Error("Unsupported release test host")
  const libc = process.report.getReport().header.glibcVersionRuntime ? "gnu" : "musl"
  console.log(platform + "-" + arch + (platform === "linux" ? "-" + libc : ""))
')
node_hash=$(node -p 'require("./src/onchain-node-native.json").targets[process.argv[1]].sha256' "$node_target")
consumer=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/wdk-release-consumer.XXXXXXXX")
trap 'rm -rf "$consumer"' EXIT
chmod 0700 "$consumer"
cp scripts/packed-platform-smoke.mjs "$consumer/smoke.mjs"
cp scripts/verify-installed-distribution.mjs "$consumer/verify-install.mjs"
cd "$consumer"
printf '{"name":"wdk-release-consumer","private":true,"type":"module"}\n' > package.json
# Install only the SDK by its registry name. The fixture must supply every
# transitive payload from real tarballs, not workspaces or explicit file links.
npm install --ignore-scripts --omit=optional --no-audit --no-fund --save-exact "@utexo/wdk-wallet-rgb@$version"
node ./verify-install.mjs "$distribution/distribution-manifest.json"
if test "$runtime" != bare; then node ./smoke.mjs "$node_target" "$node_hash"; fi
if test "$runtime" != node; then
  "$bare_cli" ./smoke.mjs "$bare_target" "$bare_hash"
  # Also cover the newer Bare type dependency used by consuming applications.
  npm install --ignore-scripts --no-audit --no-fund --save-exact bare-type@1.6.0
  "$bare_cli" ./smoke.mjs "$bare_target" "$bare_hash"
fi
