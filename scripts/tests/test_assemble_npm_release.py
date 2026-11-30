"""Admission failures at the boundary between GitHub artifacts and npm."""

import copy
import hashlib
import importlib.util
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
import warnings
import zipfile

SPEC = importlib.util.spec_from_file_location("assemble_release", Path(__file__).parents[1] / "assemble-npm-release.py")
assemble = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(assemble)


class ReleaseAcquisitionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.producer = "a" * 40
        self.reviewed = {"artifactId": 123, "sourceCommit": self.producer,
                         "zipDigest": "sha256:" + "b" * 64, "binaryFile": "utexo-rgb-native.node"}
        self.metadata = {"id": 123, "name": f"native-node-linux-x64-gnu-{self.producer}",
                         "expired": False, "digest": self.reviewed["zipDigest"], "size_in_bytes": 100,
                         "workflow_run": {"id": 456, "head_sha": self.producer}}
        self.run = {"id": 456, "head_sha": self.producer, "status": "completed", "conclusion": "success",
                    "path": ".github/workflows/build.yml", "repository": {"full_name": assemble.REPO},
                    "head_repository": {"full_name": assemble.REPO}}

    def tearDown(self):
        self.temp.cleanup()

    def artifact(self, metadata=None):
        assemble.check_artifact(metadata or self.metadata, self.reviewed, "node-linux-x64-gnu", 456)

    def test_exact_producer_run_and_artifact_are_admitted(self):
        assemble.check_run(self.run, self.producer, 456)
        self.artifact()

    def test_expired_wrong_digest_or_replacement_artifact_rejected(self):
        for key, value in [("expired", True), ("digest", "sha256:" + "c" * 64),
                           ("id", 124), ("name", "latest-linux-addon"), ("size_in_bytes", 0)]:
            with self.subTest(key=key):
                wrong = {**self.metadata, key: value}
                with self.assertRaises(ValueError):
                    self.artifact(wrong)

    def test_artifact_from_another_run_or_commit_rejected(self):
        for key, value in [("id", 457), ("head_sha", "d" * 40)]:
            wrong = copy.deepcopy(self.metadata)
            wrong["workflow_run"][key] = value
            with self.assertRaisesRegex(ValueError, "producer changed"):
                self.artifact(wrong)

    def test_failed_fork_or_wrong_workflow_run_rejected(self):
        for key, value in [("id", 457), ("conclusion", "failure"), ("status", "in_progress"),
                           ("path", ".github/workflows/other.yml"), ("head_sha", "d" * 40),
                           ("head_repository", {"full_name": "fork/wdk-wallet-rgb"})]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                assemble.check_run({**self.run, key: value}, self.producer, 456)

    def make_zip(self, *, data=b"addon", duplicate=False, symlink=False, missing=False):
        archive = self.root / "artifact.zip"
        self.reviewed.update(bytes=5, sha256=hashlib.sha256(b"addon").hexdigest())
        with zipfile.ZipFile(archive, "w") as zipped:
            # Unrelated ZIP paths are never extracted.
            zipped.writestr("../../untrusted", b"ignored")
            if not missing:
                member = zipfile.ZipInfo(self.reviewed["binaryFile"])
                member.create_system = 3
                member.external_attr = ((stat.S_IFLNK if symlink else stat.S_IFREG) | 0o644) << 16
                zipped.writestr(member, data)
                if duplicate:
                    with warnings.catch_warnings():
                        warnings.simplefilter("ignore", UserWarning)
                        zipped.writestr(member, data)
        self.reviewed["zipDigest"] = "sha256:" + assemble.release.file_identity(archive)["sha256"]
        return archive

    def test_extracts_only_exact_root_binary(self):
        archive = self.make_zip()
        output = self.root / "addon"
        assemble.extract_binary(archive, self.reviewed, output)
        self.assertEqual(output.read_bytes(), b"addon")
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["addon", "artifact.zip"])

    def test_zip_tampering_rejected_before_reading(self):
        archive = self.make_zip()
        with archive.open("ab") as output:
            output.write(b"changed")
        with self.assertRaisesRegex(ValueError, "ZIP digest mismatch"):
            assemble.extract_binary(archive, self.reviewed, self.root / "addon")

    def test_duplicate_missing_or_symlink_addon_rejected(self):
        for field in ("duplicate", "missing", "symlink"):
            with self.subTest(field=field):
                archive = self.make_zip(**{field: True})
                with self.assertRaises(ValueError):
                    assemble.extract_binary(archive, self.reviewed, self.root / "addon")
                self.assertFalse((self.root / "addon").exists())

    def test_binary_tampering_rejected_even_with_valid_zip_digest(self):
        archive = self.make_zip(data=b"other")
        with self.assertRaisesRegex(ValueError, "addon hash mismatch"):
            assemble.extract_binary(archive, self.reviewed, self.root / "addon")

    def test_output_cannot_overwrite_existing_files(self):
        archive = self.make_zip()
        output = self.root / "addon"
        output.write_bytes(b"retained")
        with self.assertRaises(FileExistsError):
            assemble.extract_binary(archive, self.reviewed, output)
        self.assertEqual(output.read_bytes(), b"retained")

    def test_changed_delivery_archive_rejected_before_package_verification(self):
        archive = self.root / "sdk.tgz"
        archive.write_bytes(b"repacked")
        approved = {"archive": {"filename": "sdk.tgz", "size": 8, "sha256": "0" * 64}}
        admitted = (self.producer, {}, {}, {}, {}, approved)
        with patch.object(assemble.release, "verify_pack") as verifier:
            with self.assertRaisesRegex(ValueError, "prepared delivery artifact"):
                assemble.verify_archive(archive, admitted, "0" * 64)
            verifier.assert_not_called()

    def test_repack_must_match_qualified_source_and_current_source(self):
        archive = self.root / "sdk.tgz"
        archive.write_bytes(b"repacked")
        qualified = "b" * 40
        approved = {"source": qualified, "archive": {"filename": "sdk.tgz", "sha256": "0" * 64}}
        admitted = (self.producer, {"version": "3.0.0-rc.4"}, {}, {}, {}, approved)
        with patch.object(assemble.release, "committed_json", return_value={}), \
                patch.object(assemble.release, "verify_pack", return_value={}) as verifier:
            result = assemble.verify_archive(archive, admitted)
            self.assertEqual([call.args[1] for call in verifier.call_args_list], [qualified, self.producer])
            self.assertTrue(result["qualifiedPackageContentsMatched"])
        with patch.object(assemble.release, "committed_json", return_value={}), \
                patch.object(assemble.release, "verify_pack", side_effect=ValueError("Package differs from committed source")):
            with self.assertRaisesRegex(ValueError, "Package differs"):
                assemble.verify_archive(archive, admitted)

    def test_release_output_must_be_new_and_outside_checkout(self):
        with self.assertRaisesRegex(ValueError, "already exists"):
            assemble.new_directory(self.root)
        with patch.object(assemble, "ROOT", self.root):
            with self.assertRaisesRegex(ValueError, "outside"):
                assemble.new_directory(self.root / "release")


if __name__ == "__main__":
    unittest.main()
