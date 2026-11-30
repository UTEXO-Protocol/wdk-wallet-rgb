"""The local install fixture serves admitted bytes without shared-cursor races."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from functools import partial
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

SPEC = importlib.util.spec_from_file_location(
    "local_npm_distribution", Path(__file__).parents[1] / "with-local-npm-distribution.py")
fixture = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fixture)


class LocalRegistryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.archive = self.root / "sdk.tgz"
        self.package = {"name": "@utexo/wdk-wallet-rgb", "version": "3.0.0-rc.4"}
        data = json.dumps(self.package).encode()
        with tarfile.open(self.archive, "w:gz") as packed:
            info = tarfile.TarInfo("package/package.json")
            info.size = len(data)
            packed.addfile(info, io.BytesIO(data))
        self.bytes = self.archive.read_bytes()
        self.entry = {**self.package, "filename": self.archive.name,
                      **fixture.verifier.archive_identity(self.archive),
                      "files": {"package.json": {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}}}
        self.manifest = {"packages": [self.entry]}

    @contextmanager
    def server(self):
        packages = fixture.load_packages(self.root, self.manifest)
        server = fixture.ThreadingHTTPServer(("127.0.0.1", 0), partial(fixture.Handler, packages=packages))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            server.server_close()
            thread.join()
            fixture.close_packages(packages)

    def get(self, url):
        with urllib.request.urlopen(url, timeout=5) as response:
            return response.read()

    def test_parallel_fetches_return_identical_complete_archives(self):
        with self.server() as origin, ThreadPoolExecutor(max_workers=8) as pool:
            bodies = list(pool.map(self.get, [origin + "/tarballs/sdk.tgz"] * 16))
        self.assertEqual(bodies, [self.bytes] * 16)

    def test_metadata_identity_integrity_and_origin_do_not_trust_host_header(self):
        with self.server() as origin:
            request = urllib.request.Request(origin + "/%40utexo%2Fwdk-wallet-rgb", headers={"Host": "outside.invalid"})
            with urllib.request.urlopen(request, timeout=5) as response:
                metadata = json.load(response)["versions"][self.package["version"]]
            self.assertEqual(metadata["name"], self.package["name"])
            self.assertEqual(metadata["dist"]["integrity"], self.entry["integrity"])
            self.assertEqual(metadata["dist"]["tarball"], origin + "/tarballs/sdk.tgz")

    def test_path_replacement_cannot_change_the_admitted_inode(self):
        with self.server() as origin:
            self.archive.rename(self.root / "retained.tgz")
            foreign = self.root / "private-file"
            foreign.write_bytes(b"must not be served")
            self.archive.symlink_to(foreign)
            self.assertEqual(self.get(origin + "/tarballs/sdk.tgz"), self.bytes)

    def test_in_place_archive_mutation_is_rejected(self):
        with self.server() as origin:
            self.archive.write_bytes(b"changed")
            with self.assertRaises(urllib.error.HTTPError) as error:
                self.get(origin + "/tarballs/sdk.tgz")
            self.assertEqual(error.exception.code, 409)
            error.exception.close()

    def test_unknown_traversal_and_write_requests_are_rejected(self):
        with self.server() as origin:
            for path in ("/%2e%2e/private-file", "/tarballs/%2e%2e/sdk.tgz", "/@utexo/unknown"):
                with self.assertRaises(urllib.error.HTTPError) as error:
                    self.get(origin + path)
                self.assertEqual(error.exception.code, 404)
                error.exception.close()
            request = urllib.request.Request(origin + "/@utexo/wdk-wallet-rgb", data=b"write", method="PUT")
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(request, timeout=5)
            self.assertEqual(error.exception.code, 501)
            error.exception.close()

    def test_loader_rejects_symlinks_duplicate_packages_and_metadata_mismatch(self):
        with self.assertRaisesRegex(ValueError, "duplicate"):
            fixture.load_packages(self.root, {"packages": [self.entry, self.entry]})
        self.entry["files"]["package.json"]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "metadata differs"):
            fixture.load_packages(self.root, self.manifest)
        self.archive.rename(self.root / "original.tgz")
        self.archive.symlink_to(self.root / "original.tgz")
        with self.assertRaises(OSError):
            fixture.load_packages(self.root, self.manifest)


if __name__ == "__main__":
    unittest.main()
