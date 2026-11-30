#!/usr/bin/env python3
"""Reconstruct the reviewed npm archive from admitted GitHub native artifacts.

Never builds, publishes, selects a replacement producer or changes admission.
All inputs come from committed qualification, not workflow dispatch parameters.
"""

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile

sys.dont_write_bytecode = True
SPEC = importlib.util.spec_from_file_location("prepare_release", Path(__file__).with_name("prepare-release.py"))
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)
ROOT = release.ROOT
REPO = "UTEXO-Protocol/wdk-wallet-rgb"
PLATFORMS = "qualification/rc4/platforms.json"
PACK = "qualification/rc4/first-release/final/complete-pack.json"
require = release.require


def inputs(version):
    require(not release.git("status", "--porcelain", "--untracked-files=normal").strip(),
            "Release source must be committed and clean")
    head = release.git("rev-parse", "HEAD").decode().strip()
    package = release.committed_json(head, "package.json")
    require(package["name"] == "@utexo/wdk-wallet-rgb" and package["version"] == version,
            "Requested version differs from the checked-out package")
    require(package.get("private") is False and package.get("publishConfig") == {"access": "public", "tag": "next"},
            "Expected a public release under the next distribution tag")
    native = release.committed_json(head, "src/onchain-bare-native.json")
    node = release.committed_json(head, "src/onchain-node-native.json")
    for manifest in (native, node):
        release.verify_native_admission(manifest)
    require(all(node[key] == native[key] for key in ("source", "overlayTree", "integrationTree", "protocol")),
            "Node and Bare RGB identities differ")
    require(native["overlayTree"] == native["integrationTree"], "Source overlays are not admitted")
    require(node.get("nodeApiVersion") == 8 and node.get("runtime") == "node-in-process", "Unexpected Node ABI")
    evidence = release.committed_json(head, PLATFORMS)
    expected = {"bare-" + name for name in release.BARE_TARGETS} | {"node-" + name for name in release.NODE_TARGETS}
    require(set(evidence["platforms"]) == expected and evidence["count"] == 16, "Incomplete target matrix")
    producers = evidence.get("producers", {"bare": evidence.get("producerCommit"), "node": evidence.get("producerCommit")})
    require(set(producers) == {"bare", "node"}, "Missing native producer")
    for runtime, producer in producers.items():
        release.verify_source(producer, head, runtime)
    approved = release.committed_json(head, PACK)
    release.git("merge-base", "--is-ancestor", approved["source"], head)
    require(approved["archive"]["version"] == version and evidence["packageVersion"] == version,
            "Version lacks matching pack and platform qualification")
    descriptor = release.distribution_descriptor(head)
    require(set(native["targets"]) == set(release.BARE_TARGETS) and
            set(node["targets"]) == set(release.NODE_TARGETS), "Native admission omits payload targets")
    for name, reviewed in evidence["platforms"].items():
        runtime, target = name.split("-", 1)
        manifest = node if runtime == "node" else native
        pin = manifest["targets"][target]
        require(reviewed["sourceCommit"] == producers[runtime] and reviewed["receiptMatchedBinary"] is True,
                "Payload lacks reviewed producer admission")
        require(reviewed["bytes"] == pin["byteLength"] and reviewed["sha256"] == pin["sha256"],
                "Payload pin differs from platform evidence")
        packed = evidence["packedNodeTargets" if runtime == "node" else "packedBareTargets"][target]
        require(packed["pin"] == pin and packed["producerCommit"] == producers[runtime],
                "Payload pin differs from reviewed package admission")
    return head, package, native, node, evidence, approved, descriptor


def api(path):
    return json.loads(subprocess.check_output(["gh", "api", f"repos/{REPO}/{path}"], cwd=ROOT))


def check_run(run, producer, run_id):
    require(run["id"] == run_id and run["head_sha"] == producer,
            "Native run differs from the admitted producer")
    require(run["repository"]["full_name"] == REPO and run["head_repository"]["full_name"] == REPO,
            "Native run belongs to a different repository")
    require(run["path"] == ".github/workflows/build.yml" and
            run["status"] == "completed" and run["conclusion"] == "success",
            "Native build workflow did not complete successfully")


def check_artifact(metadata, reviewed, name, run_id):
    require(metadata["id"] == reviewed["artifactId"] and
            metadata["name"] == f"native-{name}-{reviewed['sourceCommit']}", "Artifact identity changed")
    require(metadata["expired"] is False, "Admitted artifact expired; restore the reviewed release inputs before publishing")
    require(metadata["digest"] == reviewed["zipDigest"] and
            re.fullmatch(r"sha256:[0-9a-f]{64}", metadata["digest"]), "Artifact ZIP digest changed")
    require(metadata["workflow_run"]["id"] == run_id and
            metadata["workflow_run"]["head_sha"] == reviewed["sourceCommit"], "Artifact producer changed")
    require(0 < metadata["size_in_bytes"] <= release.MAX_ARCHIVE, "Artifact ZIP is oversized")


def extract_binary(archive, reviewed, destination):
    require("sha256:" + release.file_identity(archive)["sha256"] == reviewed["zipDigest"],
            "Downloaded artifact ZIP digest mismatch")
    with zipfile.ZipFile(archive) as zipped:
        matches = [entry for entry in zipped.infolist() if entry.filename == reviewed["binaryFile"]]
        require(len(matches) == 1, "Artifact must contain exactly one root addon")
        entry = matches[0]
        mode = entry.external_attr >> 16
        require(not entry.is_dir() and stat.S_IFMT(mode) in (0, stat.S_IFREG), "Addon is not a regular file")
        require(0 < entry.file_size == reviewed["bytes"] <= release.MAX_FILE, "Unexpected addon size")
        # Read only this fixed root member, never extract paths supplied by a ZIP.
        data = zipped.read(entry)
        require(hashlib.sha256(data).hexdigest() == reviewed["sha256"], "Downloaded addon hash mismatch")
        with destination.open("xb") as output:
            output.write(data)


def new_directory(path):
    path = path.absolute()
    require(not path.exists() and not path.is_symlink(), "Output already exists")
    require(not path.resolve().is_relative_to(ROOT.resolve()), "Keep release output outside the checkout")
    path.mkdir(mode=0o700)
    return path


def download(evidence, destination):
    root = new_directory(destination)
    checked_runs = set()
    for name, reviewed in sorted(evidence["platforms"].items()):
        expected_binary = "utexo-rgb-native.node" if name.startswith("node-") else "utexo__wdk-wallet-rgb.bare"
        require(reviewed["binaryFile"] == expected_binary, "Unexpected addon filename")
        match = re.fullmatch(rf"https://github.com/{REPO}/actions/runs/([0-9]+)/artifacts/([0-9]+)", reviewed["artifactUrl"])
        require(match and int(match[2]) == reviewed["artifactId"], "Invalid admitted artifact URL")
        run_id = int(match[1])
        if (run_id, reviewed["sourceCommit"]) not in checked_runs:
            check_run(api(f"actions/runs/{run_id}"), reviewed["sourceCommit"], run_id)
            checked_runs.add((run_id, reviewed["sourceCommit"]))
        metadata = api(f"actions/artifacts/{reviewed['artifactId']}")
        check_artifact(metadata, reviewed, name, run_id)
        target = root / name
        target.mkdir(mode=0o700)
        print(f"Verifying {name}", file=sys.stderr)
        with tempfile.TemporaryDirectory(prefix=".download-", dir=root) as temp:
            archive = Path(temp) / "artifact.zip"
            with archive.open("xb") as output:
                subprocess.run(["gh", "api", f"repos/{REPO}/actions/artifacts/{reviewed['artifactId']}/zip"],
                               cwd=ROOT, stdout=output, check=True, timeout=300)
            require(archive.stat().st_size == metadata["size_in_bytes"], "Downloaded ZIP size mismatch")
            extract_binary(archive, reviewed, target / reviewed["binaryFile"])
    return {"artifacts": str(root), "count": len(evidence["platforms"])}


def verify_archive(archive, admitted, expected_sha256=None):
    head, package, native, node, _, approved = admitted[:6]
    expected = approved["archive"]
    require(archive.name == expected["filename"], "Unexpected package filename")
    require(archive.is_file() and not archive.is_symlink() and 0 < archive.stat().st_size <= release.MAX_ARCHIVE,
            "Archive is not a bounded regular file")
    if expected_sha256 is not None:
        require(re.fullmatch(r"[0-9a-f]{64}", expected_sha256) and
                release.file_identity(archive)["sha256"] == expected_sha256,
                "Archive differs from the prepared delivery artifact")
    # Node distributions use different zlib versions. The gzip bytes can differ
    # even when all npm members are identical. Anchor every member to BOTH the
    # qualified source snapshot and this dispatch, rather than accepting a new
    # wrapper solely because its native binaries still match.
    qualified_source = approved["source"]
    release.verify_pack(archive, qualified_source,
                        release.committed_json(qualified_source, "package.json"),
                        release.committed_json(qualified_source, "src/onchain-bare-native.json"),
                        release.committed_json(qualified_source, "src/onchain-node-native.json"))
    report = release.verify_pack(archive, head, package, native, node)
    return {"source": head, "version": package["version"], "archive": report,
            "qualifiedSource": qualified_source, "qualifiedArchiveSha256": expected["sha256"],
            "qualifiedPackageContentsMatched": True}


def distribution_checksums(directory, report):
    names = [entry["filename"] for entry in report["packages"]] + ["distribution-manifest.json"]
    return "".join(f"{release.file_identity(directory / name)['sha256']}  {name}\n" for name in sorted(names))


def verify_directory(directory, admitted, expected_manifest_sha256=None):
    head, _, native, node, evidence, _, descriptor = admitted
    manifest_path = release.regular_file(directory, "distribution-manifest.json")
    require(manifest_path.stat().st_size <= 8 * 1024 * 1024, "Distribution manifest is oversized")
    if expected_manifest_sha256 is not None:
        require(re.fullmatch(r"[0-9a-f]{64}", expected_manifest_sha256) and
                release.file_identity(manifest_path)["sha256"] == expected_manifest_sha256,
                "Distribution manifest differs from preparation")
    manifest = json.loads(manifest_path.read_text())
    entries = release.distribution_packages(head, descriptor)
    require({path.name for path in directory.glob("*.tgz")} == {entry["filename"] for entry in entries},
            "Distribution has missing or unreviewed package archives")
    packages = [release.verify_distribution_archive(release.regular_file(directory, entry["filename"]),
                                                     head, entry, native, node) for entry in entries]
    expected = release.distribution_report(head, descriptor, packages, native, evidence)
    require(manifest == expected, "Distribution manifest differs from verified source and package bytes")
    sums = release.regular_file(directory, "SHA256SUMS")
    require(sums.read_text() == distribution_checksums(directory, expected), "Distribution checksums differ")
    return expected


def assemble(artifacts, destination, admitted):
    head, package, native, node, evidence, _, descriptor = admitted
    release.verify_platforms(evidence, artifacts, package["version"], native, node)
    root = new_directory(destination)
    assets = root / "assets"
    assets.mkdir(mode=0o700)
    entries = release.distribution_packages(head, descriptor)
    for entry in entries:
        if entry["kind"] == "native":
            name = entry["runtime"] + "-" + entry["target"]
            reviewed = evidence["platforms"][name]
            source = release.regular_file(artifacts, name + "/" + reviewed["binaryFile"])
            release.regular_file(ROOT, entry["directory"] + "/package.json")
            binary = ROOT / entry["directory"] / entry["binary"]
            current = ROOT / entry["directory"]
            for part in Path(entry["binary"]).parts[:-1]:
                current = current / part
                require(not current.is_symlink(), "Payload directory cannot be a symlink")
                current.mkdir(exist_ok=True)
            require(not binary.is_symlink(), "Payload binary cannot be a symlink")
            fd, temporary = tempfile.mkstemp(prefix=".stage-", dir=binary.parent)
            os.close(fd)
            try:
                shutil.copyfile(source, temporary)
                Path(temporary).chmod(0o644)
                os.replace(temporary, binary)
            finally:
                Path(temporary).unlink(missing_ok=True)
            for notice in release.PAYLOAD_NOTICE_FILES:
                destination = ROOT / entry["directory"] / notice
                require(not destination.is_symlink(), "Payload notice cannot be a symlink")
                fd, temporary = tempfile.mkstemp(prefix=".notice-", dir=destination.parent)
                try:
                    with os.fdopen(fd, "wb") as output:
                        output.write(release.blob(head, notice))
                    Path(temporary).chmod(0o644)
                    os.replace(temporary, destination)
                finally:
                    Path(temporary).unlink(missing_ok=True)
    require(not release.git("status", "--porcelain", "--untracked-files=normal").strip(),
            "Staged payload binaries must not change committed source")
    packages = []
    for entry in entries:
        subprocess.run(["npm", "pack", "--ignore-scripts", "--json", "--pack-destination", str(assets),
                        "./" + entry["directory"] if entry["directory"] else "."],
                       cwd=ROOT, stdout=subprocess.DEVNULL, check=True)
        packages.append(release.verify_distribution_archive(assets / entry["filename"], head, entry, native, node))
    report = release.distribution_report(head, descriptor, packages, native, evidence)
    (assets / "distribution-manifest.json").write_bytes(release.json_bytes(report))
    (assets / "SHA256SUMS").write_text(distribution_checksums(assets, report))
    verify_directory(assets, admitted)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    sub = parser.add_subparsers(dest="command", required=True)
    get = sub.add_parser("download")
    get.add_argument("--destination", type=Path, required=True)
    pack = sub.add_parser("assemble")
    pack.add_argument("--artifacts", type=Path, required=True)
    pack.add_argument("--destination", type=Path, required=True)
    verify = sub.add_parser("verify")
    source = verify.add_mutually_exclusive_group(required=True)
    source.add_argument("--archive", type=Path, help="Historical single-package verifier")
    source.add_argument("--directory", type=Path, help="Complete split distribution")
    verify.add_argument("--expected-sha256", help="Exact archive identity emitted by the preparation job")
    verify.add_argument("--expected-manifest-sha256", help="Exact distribution manifest emitted by preparation")
    args = parser.parse_args()
    admitted = inputs(args.version)
    if args.command == "download":
        result = download(admitted[4], args.destination)
    elif args.command == "assemble":
        result = assemble(args.artifacts.resolve(), args.destination, admitted)
    elif args.directory:
        result = verify_directory(args.directory, admitted, args.expected_manifest_sha256)
    else:
        result = verify_archive(args.archive, admitted, args.expected_sha256)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError, subprocess.TimeoutExpired, zipfile.BadZipFile) as error:
        raise SystemExit(f"Release assembly failed: {error}") from error
