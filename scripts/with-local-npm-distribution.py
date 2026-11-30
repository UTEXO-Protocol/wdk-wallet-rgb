#!/usr/bin/env python3
"""Run a packed consumer against a read-only, loopback-only npm fixture.

Only the verified SDK distribution is served locally. Other dependency scopes
continue to use npm. Installing just the SDK exercises its actual transitive
payload dependencies, without workspace links or lifecycle scripts.
"""

import argparse
from functools import partial
import hashlib
import importlib.util
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import threading
from urllib.parse import unquote, urlsplit

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("verify_npm_fixture", ROOT / "scripts/verify-npm-release.py")
verifier = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verifier)


def load_packages(directory, manifest):
    packages = {}
    try:
        for entry in manifest["packages"]:
            filename = entry["filename"]
            if Path(filename).name != filename or not filename.endswith(".tgz") or entry["name"] in packages:
                raise ValueError("Invalid or duplicate fixture package")
            archive = directory / filename
            stream = os.fdopen(os.open(archive, os.O_RDONLY | os.O_NOFOLLOW), "rb")
            try:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size != entry["bytes"]:
                    raise ValueError("Fixture archive must be a regular file of the admitted length")
                if verifier.digest_stream(stream, verifier.MAX_ARCHIVE) != {
                        key: entry[key] for key in ("bytes", "sha256", "shasum", "integrity")}:
                    raise ValueError("Fixture archive digest mismatch")
                stream.seek(0)
                with tarfile.open(fileobj=stream, mode="r:gz") as packed:
                    matches = [member for member in packed if member.name == "package/package.json"]
                    if len(matches) != 1 or not matches[0].isfile() or matches[0].size > 1024 * 1024:
                        raise ValueError("Invalid fixture package manifest")
                    data = packed.extractfile(matches[0]).read()
                if {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()} != entry["files"]["package.json"]:
                    raise ValueError("Fixture package metadata differs from admission")
                package = json.loads(data)
                if package["name"] != entry["name"] or package["version"] != entry["version"]:
                    raise ValueError("Fixture package identity mismatch")
                packages[entry["name"]] = {"entry": entry, "package": package, "stream": stream,
                                           "lock": threading.Lock(), "stat": (info.st_size, info.st_mtime_ns)}
            except BaseException:
                stream.close()
                raise
    except BaseException:
        close_packages(packages)
        raise
    return packages


def close_packages(packages):
    for item in packages.values():
        with item["lock"]:
            item["stream"].close()


class Handler(BaseHTTPRequestHandler):
    def __init__(self, *args, packages, **kwargs):
        self.packages = packages
        super().__init__(*args, **kwargs)

    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def do_GET(self):
        path = unquote(urlsplit(self.path).path).lstrip("/")
        origin = f"http://127.0.0.1:{self.server.server_port}"
        for name, item in self.packages.items():
            entry = item["entry"]
            version = entry["version"]
            if path == "tarballs/" + entry["filename"]:
                # A descriptor holds the verified inode even if its path is
                # replaced. Serialize reads because a file handle has a cursor.
                with item["lock"]:
                    stream = item["stream"]
                    info = os.fstat(stream.fileno())
                    if (info.st_size, info.st_mtime_ns) != item["stat"]:
                        self.send_error(409, "Fixture archive changed")
                        return
                    stream.seek(0)
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Length", str(entry["bytes"]))
                    self.end_headers()
                    shutil.copyfileobj(stream, self.wfile)
                return
            if path in (name, name + "/" + version):
                metadata = {**item["package"], "dist": {
                    "tarball": origin + "/tarballs/" + entry["filename"],
                    "integrity": entry["integrity"], "shasum": entry["shasum"],
                }}
                if path == name:
                    metadata = {"name": name, "dist-tags": {"next": version, "latest": version},
                                "versions": {version: metadata}}
                data = json.dumps(metadata).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
        self.send_error(404)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    directory = args.directory.resolve(strict=True)
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("A consumer command is required after --")
    manifest = verifier.admitted_distribution(directory)
    packages = load_packages(directory, manifest)
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, packages=packages))
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with tempfile.TemporaryDirectory(prefix="wdk-npm-registry-") as temp:
            config = Path(temp) / "npmrc"
            origin = f"http://127.0.0.1:{server.server_port}/"
            config.write_text(f"@utexo:registry={origin}\nignore-scripts=true\n")
            env = {**os.environ, "npm_config_userconfig": str(config),
                   "npm_config_cache": str(Path(temp) / "cache"),
                   "WDK_TEST_REGISTRY_URL": origin, "WDK_DISTRIBUTION_DIRECTORY": str(directory)}
            result = subprocess.run(command, env=env, check=False)
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
        close_packages(packages)
    raise SystemExit(result.returncode)


if __name__ == "__main__":
    main()
