"""Publication reruns must compare immutable package bytes, never overwrite them."""

import copy
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

SCRIPT = Path(__file__).parents[1] / "verify-npm-release.py"
SPEC = importlib.util.spec_from_file_location("verify_npm_release", SCRIPT)
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)


class RegistryVerificationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.archive = Path(self.temp.name) / "release.tgz"
        self.data = b"qualified archive fixture"
        self.archive.write_bytes(self.data)
        self.package = {"name": release.PACKAGE, "version": "3.0.0-rc.4"}
        self.identity = release.archive_identity(self.archive)
        self.tarball = "https://registry.npmjs.org/@utexo/wdk-wallet-rgb/-/wdk-wallet-rgb-3.0.0-rc.4.tgz"
        self.metadata = {**self.package, "dist": {
            "integrity": self.identity["integrity"], "shasum": self.identity["shasum"], "tarball": self.tarball,
        }}
        self.tags = {"name": release.PACKAGE, "dist-tags": {"next": "3.0.0-rc.4", "latest": "2.0.0"}}

    def verify(self, **kwargs):
        return release.verify(self.archive, self.package, **kwargs)

    def http_error(self, code):
        error = urllib.error.HTTPError("https://registry.npmjs.org", code, "Registry response", {}, None)
        self.addCleanup(error.close)
        return error

    def metadata_and_archive(self, metadata=None, data=None):
        responses = iter([json.dumps(metadata or self.metadata).encode(), self.data if data is None else data,
                          json.dumps(self.tags).encode()])
        return patch.object(release, "open_public", side_effect=lambda _: io.BytesIO(next(responses)))

    def test_existing_identical_version_is_safe_to_skip_and_tag_is_checked(self):
        with self.metadata_and_archive():
            result = self.verify(require_tag="next")
        self.assertEqual(result["state"], "verified")
        self.assertEqual(result["archive"], self.identity)
        self.assertEqual(result["tag"], "next")

    def test_preflight_reports_only_initial_metadata_404_as_absent(self):
        with patch.object(release, "open_public", side_effect=self.http_error(404)):
            self.assertEqual(self.verify(allow_missing=True)["state"], "absent")
            with self.assertRaises(urllib.error.HTTPError):
                self.verify()

    def test_auth_errors_and_registry_outages_are_not_absent(self):
        for code in (401, 403, 408, 429, 500, 503):
            with self.subTest(code=code), patch.object(release, "open_public", side_effect=self.http_error(code)):
                with self.assertRaises(urllib.error.HTTPError):
                    self.verify(allow_missing=True)
        with patch.object(release, "open_public", side_effect=urllib.error.URLError("unreachable")):
            with self.assertRaises(urllib.error.URLError):
                self.verify(allow_missing=True)

    def test_tarball_404_is_not_an_absent_version(self):
        with patch.object(release, "open_public", side_effect=[
            io.BytesIO(json.dumps(self.metadata).encode()),
            self.http_error(404),
        ]):
            with self.assertRaises(urllib.error.HTTPError):
                self.verify(allow_missing=True)

    def test_wrong_name_version_or_integrity_fails_before_downloading(self):
        for field, value in (("name", "@other/package"), ("version", "3.0.0"),
                             ("integrity", "sha512-wrong"), ("shasum", "0" * 40)):
            metadata = copy.deepcopy(self.metadata)
            (metadata["dist"] if field in ("integrity", "shasum") else metadata)[field] = value
            with self.subTest(field=field), self.metadata_and_archive(metadata) as opened:
                with self.assertRaises(ValueError):
                    self.verify()
                self.assertEqual(opened.call_count, 1)

    def test_downloaded_archive_must_match_bytes_not_just_metadata(self):
        for data in (b"X" * len(self.data), self.data[:-1], self.data + b"extra"):
            with self.subTest(data=data), self.metadata_and_archive(data=data):
                with self.assertRaises(ValueError):
                    self.verify()

    def test_tag_mismatch_does_not_mutate_a_tag(self):
        self.tags["dist-tags"]["next"] = "3.0.0-rc.3"
        with self.metadata_and_archive():
            with self.assertRaisesRegex(ValueError, "tag does not point"):
                self.verify(require_tag="next")

    def test_tag_verification_cannot_be_skipped_for_missing_version(self):
        with self.assertRaisesRegex(ValueError, "cannot allow an absent"):
            self.verify(allow_missing=True, require_tag="next")

    def test_foreign_origin_credentials_and_url_ambiguities_are_rejected(self):
        for url in (
            "http://registry.npmjs.org/package.tgz", "https://attacker.invalid/package.tgz",
            "https://registry.npmjs.org.attacker.invalid/package.tgz",
            "https://user:password@registry.npmjs.org/package.tgz",
            "https://registry.npmjs.org:444/package.tgz", "https://registry.npmjs.org/package.tgz#fragment",
            "https://registry.npmjs.org/package.tgz?token=secret", "https://registry.npmjs.org\\@attacker.invalid/a",
            "https://registry.npmjs.org/\npackage.tgz", None,
        ):
            metadata = copy.deepcopy(self.metadata)
            metadata["dist"]["tarball"] = url
            with self.subTest(url=url), self.metadata_and_archive(metadata) as opened:
                with self.assertRaises(ValueError):
                    self.verify()
                self.assertEqual(opened.call_count, 1)

    def test_redirects_are_never_followed(self):
        handler = release.NoRedirect()
        for url in (self.tarball, "https://attacker.invalid/archive.tgz"):
            self.assertIsNone(handler.redirect_request(
                urllib.request.Request(self.tarball), None, 302, "Found", {}, url))

    def test_no_registry_credentials_are_sent(self):
        with patch.object(release.urllib.request, "build_opener") as build:
            release.open_public(self.tarball)
        request = build.return_value.open.call_args.args[0]
        self.assertNotIn("Authorization", request.headers)
        self.assertNotIn("Cookie", request.headers)
        self.assertEqual(build.return_value.open.call_args.kwargs["timeout"], 30)

    def test_oversized_metadata_is_rejected(self):
        with patch.object(release, "MAX_METADATA", 8), patch.object(
                release, "open_public", return_value=io.BytesIO(b" " * 9)):
            with self.assertRaisesRegex(ValueError, "metadata is oversized"):
                self.verify()

    def test_symlink_archive_is_rejected(self):
        link = self.archive.with_name("linked.tgz")
        link.symlink_to(self.archive)
        with self.assertRaisesRegex(ValueError, "regular file"):
            release.verify(link, self.package)

    def test_invalid_package_or_tag_is_rejected_before_network(self):
        for package in ({"name": "other", "version": "3.0.0"},
                        {"name": release.PACKAGE, "version": "../latest"}):
            with self.subTest(package=package), self.assertRaises(ValueError):
                release.verify(self.archive, package)
        with self.assertRaisesRegex(ValueError, "only the next"):
            self.verify(require_tag="latest")

    def distribution(self):
        native = self.archive.with_name("native.tgz")
        native.write_bytes(b"native fixture")
        name = "@utexo/wdk-wallet-rgb-node-linux-x64-gnu"
        return {"packages": [
            {"name": name, "version": self.package["version"], "filename": native.name, **release.archive_identity(native)},
            {**self.package, "filename": self.archive.name, **self.identity},
        ]}

    def test_partial_publication_reports_immutable_existing_and_missing_packages(self):
        manifest = self.distribution()
        def check(archive, package, **kwargs):
            self.assertEqual(kwargs["allowed_packages"], {entry["name"] for entry in manifest["packages"]})
            return {"name": package["name"], "state": "verified" if archive.name == "native.tgz" else "absent"}
        with patch.object(release, "verify", side_effect=check):
            result = release.verify_distribution(self.archive.parent, manifest, allow_missing=True)
        self.assertEqual(result["state"], "partial")
        self.assertEqual([entry["state"] for entry in result["packages"]], ["verified", "absent"])

    def test_distribution_only_selects_a_reviewed_exact_package(self):
        manifest = self.distribution()
        with patch.object(release, "verify", return_value={"state": "verified"}) as verify:
            result = release.verify_distribution(self.archive.parent, manifest, package_name=release.PACKAGE)
            self.assertEqual(result["state"], "complete")
            self.assertEqual(verify.call_count, 1)
            self.assertEqual(verify.call_args.args[1]["name"], release.PACKAGE)
            with self.assertRaisesRegex(ValueError, "reviewed distribution"):
                release.verify_distribution(self.archive.parent, manifest, package_name="@utexo/another-package")

    def test_payloads_are_not_admitted_without_a_distribution(self):
        name = "@utexo/wdk-wallet-rgb-node-linux-x64-gnu"
        with self.assertRaisesRegex(ValueError, "Unexpected package name"):
            release.verify(self.archive, {"name": name, "version": self.package["version"]})

    def test_local_payload_changes_fail_before_registry_checks(self):
        manifest = self.distribution()
        (self.archive.parent / "native.tgz").write_bytes(b"tampered")
        with patch.object(release, "verify") as verify:
            with self.assertRaisesRegex(ValueError, "changed before"):
                release.verify_distribution(self.archive.parent, manifest, allow_missing=True)
            verify.assert_not_called()

    def test_native_package_metadata_matches_selected_payload_not_sdk(self):
        name = "@utexo/wdk-wallet-rgb-node-linux-x64-gnu"
        metadata = {**self.metadata, "name": name}
        with self.metadata_and_archive(metadata):
            result = release.verify(self.archive, {"name": name, "version": self.package["version"]}, allowed_packages={name})
        self.assertEqual(result["name"], name)
        with self.metadata_and_archive():
            with self.assertRaisesRegex(ValueError, "different package"):
                release.verify(self.archive, {"name": name, "version": self.package["version"]}, allowed_packages={name})


if __name__ == "__main__":
    unittest.main()
