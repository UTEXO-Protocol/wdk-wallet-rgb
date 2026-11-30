#!/usr/bin/env bash
set -euo pipefail

archive=$(realpath "$1")
source_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$source_root"
bare_cli=$(node -p 'require("bare-runtime")("bare")')
chmod 0755 "$bare_cli"
test "$("$bare_cli" --version)" = v1.37.1
bare_target=$("$bare_cli" -e 'console.log(Bare.Addon.host)')
node_target=$(node --input-type=module -e '
  const { platform, arch } = process
  if (!["darwin", "linux"].includes(platform) || !["arm64", "x64"].includes(arch)) throw Error("Unsupported release test host")
  console.log(platform + "-" + arch + (platform === "linux" ? "-gnu" : ""))
')
node_hash=$(node -p 'require("./src/onchain-node-native.json").targets[process.argv[1]].sha256' "$node_target")
bare_hash=$(node -p 'require("./src/onchain-bare-native.json").targets[process.argv[1]].sha256' "$bare_target")
consumer=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/wdk-release-consumer.XXXXXXXX")
trap 'rm -rf "$consumer"' EXIT
chmod 0700 "$consumer"
cp scripts/packed-platform-smoke.mjs "$consumer/smoke.mjs"
cd "$consumer"
printf '{"name":"wdk-release-consumer","private":true,"type":"module"}\n' > package.json
npm install --ignore-scripts --no-audit --no-fund "$archive"
node ./smoke.mjs "$node_target" "$node_hash"
"$bare_cli" ./smoke.mjs "$bare_target" "$bare_hash"
# Also cover the newer Bare type dependency used by consuming applications.
npm install --ignore-scripts --no-audit --no-fund --save-exact bare-type@1.6.0
"$bare_cli" ./smoke.mjs "$bare_target" "$bare_hash"
