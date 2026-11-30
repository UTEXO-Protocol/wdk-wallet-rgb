#!/usr/bin/env python3
"""Preflight or publish a verified distribution, native packages before the SDK.

Publication is explicit. A failed upload is never replayed here: rerun only after
checking registry state. Existing versions must have exactly the prepared bytes.
"""

import argparse
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import time
import urllib.error

# Verification requires a clean checkout, including when invoked without -B.
sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
VERIFY = ROOT / "scripts/verify-npm-release.py"
SPEC = importlib.util.spec_from_file_location("verify_npm_distribution", VERIFY)
verifier = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verifier)


def run(command):
    return subprocess.run(command, check=True, text=True, capture_output=True)


def admit(directory, expected_manifest_sha256=None):
    return verifier.admitted_distribution(directory, expected_manifest_sha256)


def registry(directory, *, manifest, package=None, allow_missing=False, require_tag=False):
    return verifier.verify_distribution(directory, manifest, package_name=package,
                                        allow_missing=allow_missing, require_tag="next" if require_tag else None)


def verify_local_archive(archive, entry):
    expected = {key: entry[key] for key in ("bytes", "sha256", "shasum", "integrity")}
    if verifier.archive_identity(archive) != expected:
        raise ValueError("Prepared archive changed before npm publication")


REGISTRY_WAIT_SECONDS = 30 * 60


def verified_after_upload(directory, manifest, name, *, deadline=None):
    # Bound propagation waiting with a monotonic clock. In-flight reads retain
    # the verifier's network timeout. Never retry npm publish or integrity errors.
    started = time.monotonic()
    deadline = started + REGISTRY_WAIT_SECONDS if deadline is None else deadline
    if started >= deadline:
        raise TimeoutError(f"Registry verification budget exhausted before checking {name}")
    attempt = 0
    while True:
        attempt += 1
        try:
            return registry(directory, manifest=manifest, package=name, require_tag=True)
        except urllib.error.HTTPError as error:
            if error.code not in (404, 408, 429) and not 500 <= error.code < 600:
                raise
            failure = error
            detail = f"HTTP {error.code} at {error.url}"
        except (urllib.error.URLError, TimeoutError) as error:
            failure = error
            detail = str(error)
        except ValueError as error:
            # Version and dist-tag metadata can propagate separately. Integrity
            # or archive mismatches are immutable conflicts, never retry them.
            if not str(error).startswith("Registry next tag does not point to "):
                raise
            failure = error
            detail = str(error)
        now = time.monotonic()
        remaining = deadline - now
        if remaining <= 0:
            raise TimeoutError(
                f"Registry verification timed out for {name} after {now - started:.0f}s "
                f"({attempt} attempts): {detail}"
            ) from failure
        delay = min(5 * attempt, 30, remaining)
        print(f"Waiting for registry: {name}, attempt {attempt}, elapsed {now - started:.0f}s: "
              f"{detail}; retrying read in {delay:g}s", flush=True)
        time.sleep(delay)


def publish(directory, *, perform=False, expected_manifest_sha256=None):
    directory = directory.resolve(strict=True)
    # The verifier admits names, filenames, source, inventory, hashes and size
    # limits before any npm command. Preflight every version before uploading one.
    manifest = admit(directory, expected_manifest_sha256)
    preflight = registry(directory, manifest=manifest, allow_missing=True)
    packages = {entry["name"]: entry for entry in manifest["packages"]}
    receipt = {"published": perform, "packages": []}
    order = manifest["publishOrder"]
    if not order or order[-1] != verifier.PACKAGE or verifier.PACKAGE in order[:-1]:
        raise ValueError("SDK must be last in the publication order")
    # Submit native uploads sequentially without waiting between them, so npm
    # can scan them concurrently. The SDK remains gated on ALL native checks.
    for batch in (order[:-1], order[-1:]):
        pending = []
        for name in batch:
            entry = packages[name]
            archive = directory / entry["filename"]
            command = ["npm", "publish", str(archive), "--ignore-scripts", "--access", "public",
                       "--tag", "next", "--registry=https://registry.npmjs.org"]
            if not perform:
                verify_local_archive(archive, entry)
                result = run(command + ["--dry-run"])
                print(result.stdout, end="", flush=True)
                receipt["packages"].append({"name": name, "action": "dry-run"})
                continue
            # Recheck immediately before each immutable upload; an earlier partial
            # run may already have published it. No version or tag is overwritten.
            current = registry(directory, manifest=manifest, package=name, allow_missing=True)
            entries = current["packages"]
            if len(entries) != 1 or entries[0]["name"] != name:
                raise ValueError("Registry preflight returned an unexpected package")
            if entries[0]["state"] == "absent":
                verify_local_archive(archive, entry)
                result = run(command)
                print(result.stdout, end="", flush=True)
                action = "published"
            elif entries[0]["state"] == "verified":
                action = "already-present"
            else:
                raise ValueError("Unexpected registry state")
            pending.append((name, action))
        deadline = time.monotonic() + REGISTRY_WAIT_SECONDS
        for name, action in pending:
            verified = verified_after_upload(directory, manifest, name, deadline=deadline)
            receipt["packages"].append({"name": name, "action": action, "verification": verified})
            print(f"Verified {name}@{packages[name]['version']}", flush=True)
    if not perform:
        receipt["preflight"] = preflight
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--receipt", type=Path, required=True)
    parser.add_argument("--expected-manifest-sha256", help="Exact distribution identity from preparation")
    args = parser.parse_args()
    receipt = publish(args.directory, perform=args.publish, expected_manifest_sha256=args.expected_manifest_sha256)
    args.receipt.write_text(json.dumps(receipt, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        if error.stderr:
            print(error.stderr, end="")
        raise SystemExit("Release stopped. Check registry state before rerunning; no upload was retried.") from error
    except (ValueError, OSError, KeyError, urllib.error.URLError) as error:
        raise SystemExit(f"Release stopped: {error}. Check registry state before rerunning; no upload was retried.") from error
