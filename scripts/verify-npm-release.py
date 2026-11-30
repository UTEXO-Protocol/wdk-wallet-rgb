#!/usr/bin/env python3
"""Compare a qualified archive with the public npm registry without credentials.

A missing version is permitted only for a pre-publication check. Existing
versions must have identical integrity metadata and tarball bytes; this command
never publishes, changes distribution tags, or overwrites an npm version.
"""

import argparse
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import stat
import sys
import urllib.error
import urllib.parse
import urllib.request

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
PACKAGE = "@utexo/wdk-wallet-rgb"
REGISTRY = "https://registry.npmjs.org"
MAX_ARCHIVE = 2 * 1024 * 1024 * 1024
MAX_METADATA = 8 * 1024 * 1024
BLOCK = 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def registry_url(url):
    require(isinstance(url, str) and not any(ord(c) < 33 for c in url)
            and "\\" not in url, "Invalid registry URL")
    parsed = urllib.parse.urlsplit(url)
    require(parsed.scheme == "https" and parsed.hostname == "registry.npmjs.org"
            and parsed.port in (None, 443) and parsed.username is None
            and parsed.password is None and not parsed.fragment and not parsed.query,
            "Registry requests must use HTTPS registry.npmjs.org without credentials")
    return url


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        # Public npm metadata and tarballs are served directly. Never carry a
        # request to a host supplied by metadata or a redirect response.
        return None


def open_public(url):
    request = urllib.request.Request(registry_url(url), headers={
        "Accept": "application/json" if not url.endswith(".tgz") else "application/octet-stream",
        "User-Agent": "wdk-wallet-rgb-release-verifier",
    })
    # No npmrc, token environment variable, authentication handler or cookie jar.
    opener = urllib.request.build_opener(NoRedirect())
    try:
        return opener.open(request, timeout=30)
    except urllib.error.HTTPError as error:
        error.close()
        raise


def read_metadata(url):
    with open_public(url) as response:
        data = response.read(MAX_METADATA + 1)
    require(len(data) <= MAX_METADATA, "Registry metadata is oversized")
    result = json.loads(data)
    require(isinstance(result, dict), "Registry metadata is not an object")
    return result


def digest_stream(stream, limit):
    hashes = {algorithm: hashlib.new(algorithm) for algorithm in ("sha1", "sha256", "sha512")}
    size = 0
    while block := stream.read(min(BLOCK, limit - size + 1)):
        size += len(block)
        require(size <= limit, "Registry archive exceeds the qualified archive size")
        for digest in hashes.values():
            digest.update(block)
    return {
        "bytes": size,
        "sha256": hashes["sha256"].hexdigest(),
        "shasum": hashes["sha1"].hexdigest(),
        "integrity": "sha512-" + base64.b64encode(hashes["sha512"].digest()).decode("ascii"),
    }


def archive_identity(archive):
    require(not archive.is_symlink() and stat.S_ISREG(archive.stat().st_mode),
            "Archive must be a regular file")
    require(0 < archive.stat().st_size <= MAX_ARCHIVE, "Archive size is invalid")
    with archive.open("rb") as stream:
        return digest_stream(stream, MAX_ARCHIVE)


def verify(archive, package, *, allow_missing=False, require_tag=None, allowed_packages=None):
    package_name = package.get("name")
    require(package_name in (allowed_packages if allowed_packages is not None else {PACKAGE}), "Unexpected package name")
    version = package.get("version")
    require(isinstance(version, str) and re.fullmatch(
        r"[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?", version), "Unexpected package version")
    require(require_tag in (None, "next"), "This release supports only the next distribution tag")
    require(not (allow_missing and require_tag), "Tag verification cannot allow an absent version")
    local = archive_identity(archive)
    package_url = REGISTRY + "/" + urllib.parse.quote(package_name, safe="")
    version_url = package_url + "/" + urllib.parse.quote(version, safe="")
    try:
        metadata = read_metadata(version_url)
    except urllib.error.HTTPError as error:
        error.close()
        if error.code == 404 and allow_missing:
            return {"state": "absent", "name": package_name, "version": version, "archive": local}
        raise
    require(metadata.get("name") == package_name and metadata.get("version") == version,
            "Registry returned a different package or version")
    dist = metadata.get("dist")
    require(isinstance(dist, dict), "Missing registry distribution metadata")
    require(dist.get("integrity") == local["integrity"] and dist.get("shasum") == local["shasum"],
            "Published integrity differs from the qualified archive; the version cannot be overwritten")
    tarball_url = registry_url(dist.get("tarball"))
    with open_public(tarball_url) as response:
        remote = digest_stream(response, local["bytes"])
    require(remote == local, "Published tarball bytes differ from the qualified archive")
    result = {"state": "verified", "name": package_name, "version": version,
              "archive": local, "tarball": tarball_url}
    if require_tag:
        packument = read_metadata(package_url)
        require(packument.get("name") == package_name, "Registry tag document has a different package name")
        tags = packument.get("dist-tags")
        require(isinstance(tags, dict) and tags.get(require_tag) == version,
                f"Registry {require_tag} tag does not point to {version}")
        result["tag"] = require_tag
    return result


def verify_distribution(directory, manifest, *, allow_missing=False, require_tag=None, package_name=None):
    """The caller first admits this manifest against the committed descriptor."""
    allowed = {entry["name"] for entry in manifest["packages"]}
    require(package_name is None or package_name in allowed, "Package is not in the reviewed distribution")
    results = []
    for entry in manifest["packages"]:
        if package_name is not None and entry["name"] != package_name:
            continue
        archive = directory / entry["filename"]
        require(archive_identity(archive) == {key: entry[key] for key in ("bytes", "sha256", "shasum", "integrity")},
                "Local distribution archive changed before registry verification")
        results.append(verify(archive, entry, allow_missing=allow_missing, require_tag=require_tag,
                              allowed_packages=allowed))
    states = {entry["state"] for entry in results}
    return {"state": "complete" if states == {"verified"} else "absent" if states == {"absent"} else "partial",
            "packages": results}


def admitted_distribution(directory, expected_manifest_sha256=None):
    spec = importlib.util.spec_from_file_location("assemble_npm_release", ROOT / "scripts/assemble-npm-release.py")
    assemble = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(assemble)
    package = json.loads((ROOT / "package.json").read_text())
    admitted = assemble.inputs(package["version"])
    return assemble.verify_directory(directory, admitted, expected_manifest_sha256)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--archive", type=Path, help="Single SDK archive (historical compatibility)")
    source.add_argument("--directory", type=Path, help="Verified split distribution directory")
    parser.add_argument("--package", help="Check one exact package from the committed distribution")
    parser.add_argument("--expected-manifest-sha256", help="Prepared distribution manifest identity")
    parser.add_argument("--allow-missing", action="store_true",
                        help="Preflight only: report absent when this exact version returns HTTP 404")
    parser.add_argument("--require-tag", choices=("next",),
                        help="Also require the public distribution tag to point to this version")
    args = parser.parse_args()
    if args.directory:
        manifest = admitted_distribution(args.directory, args.expected_manifest_sha256)
        result = verify_distribution(args.directory, manifest, allow_missing=args.allow_missing,
                                     require_tag=args.require_tag, package_name=args.package)
    else:
        require(args.package is None and args.expected_manifest_sha256 is None,
                "Package selection and manifest identity require a split distribution")
        package = json.loads((ROOT / "package.json").read_text())
        result = verify(args.archive, package, allow_missing=args.allow_missing, require_tag=args.require_tag)
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, urllib.error.URLError) as error:
        raise SystemExit(f"Registry verification failed: {error}") from error
