"""Publication order and recovery are financial distribution invariants."""

import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import urllib.error
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "publish_distribution", Path(__file__).parents[1] / "publish-npm-distribution.py")
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.names = ["@utexo/wdk-wallet-rgb-node-linux-x64-gnu", "@utexo/wdk-wallet-rgb"]
        self.manifest = {"packages": [
            {"name": name, "version": "3.0.0-rc.4", "filename": f"{index}.tgz"}
            for index, name in enumerate(self.names)], "publishOrder": self.names}
        for entry in self.manifest["packages"]:
            archive = self.directory / entry["filename"]
            archive.write_bytes(entry["name"].encode())
            entry.update(release.verifier.archive_identity(archive))
        (self.directory / "distribution-manifest.json").write_text(json.dumps(self.manifest))
        self.admission = patch.object(release, "admit", return_value=self.manifest)
        self.admit = self.admission.start()
        self.addCleanup(self.admission.stop)

    def response(self, name, state="absent"):
        return {"packages": [{"name": name, "state": state}]}

    def test_dry_run_never_publishes(self):
        with patch.object(release, "registry", return_value={}), patch.object(
                release, "run", return_value=subprocess.CompletedProcess([], 0, "", "")) as run:
            result = release.publish(self.directory)
        self.assertFalse(result["published"])
        self.assertEqual(len(run.call_args_list), 2)
        self.assertTrue(all("--dry-run" in call.args[0] for call in run.call_args_list))

    def test_all_versions_are_preflighted_before_any_mutation(self):
        with patch.object(release, "registry", side_effect=ValueError("different bytes")), patch.object(
                release, "run") as run:
            with self.assertRaisesRegex(ValueError, "different bytes"):
                release.publish(self.directory, perform=True)
        run.assert_not_called()

    def test_payload_is_verified_before_sdk_publication(self):
        events = []

        def registry(directory, **kwargs):
            events.append(("read", {key: value for key, value in kwargs.items() if key != "manifest"}))
            return self.response(kwargs.get("package", "all"))

        def run(command):
            events.append(("upload", Path(command[2]).name))
            return subprocess.CompletedProcess(command, 0, "", "")

        with patch.object(release, "registry", side_effect=registry), patch.object(release, "run", side_effect=run):
            release.publish(self.directory, perform=True)
        self.assertEqual(events[0], ("read", {"allow_missing": True}))
        self.assertEqual([event for event in events if event[0] == "upload"],
                         [("upload", "0.tgz"), ("upload", "1.tgz")])
        self.assertLess(events.index(("read", {"package": self.names[0], "require_tag": True})),
                        events.index(("upload", "1.tgz")))

    def test_partial_release_skips_identical_existing_payload(self):
        def registry(directory, **kwargs):
            return self.response(kwargs.get("package", "all"),
                                 "verified" if kwargs.get("package") == self.names[0] else "absent")
        with patch.object(release, "registry", side_effect=registry), patch.object(
                release, "run", return_value=subprocess.CompletedProcess([], 0, "", "")) as run:
            result = release.publish(self.directory, perform=True)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(Path(run.call_args.args[0][2]).name, "1.tgz")
        self.assertEqual(result["packages"][0]["action"], "already-present")

    def test_failed_or_lost_upload_is_never_replayed(self):
        with patch.object(release, "registry", side_effect=[{}, self.response(self.names[0])]), patch.object(
                release, "run", side_effect=subprocess.CalledProcessError(1, ["npm", "publish"])) as run:
            with self.assertRaises(subprocess.CalledProcessError):
                release.publish(self.directory, perform=True)
        self.assertEqual(run.call_count, 1)

    def test_unverified_payload_blocks_sdk_and_retries_only_reads(self):
        def registry(directory, **kwargs):
            if kwargs.get("require_tag"):
                raise urllib.error.URLError("temporary registry outage")
            return self.response(kwargs.get("package", "all"))
        with patch.object(release, "registry", side_effect=registry) as reads, patch.object(
                release, "run", return_value=subprocess.CompletedProcess([], 0, "", "")) as run, patch.object(
                release.time, "sleep") as sleep:
            with self.assertRaises(urllib.error.URLError):
                release.publish(self.directory, perform=True)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(sleep.call_count, 5)
        self.assertEqual(sum(bool(call.kwargs.get("require_tag")) for call in reads.call_args_list), 6)

    def test_admission_runs_once_and_checks_expected_manifest(self):
        with patch.object(release, "registry", return_value={}), patch.object(
                release, "run", return_value=subprocess.CompletedProcess([], 0, "", "")):
            release.publish(self.directory, expected_manifest_sha256="a" * 64)
        self.admit.assert_called_once_with(self.directory.resolve(), "a" * 64)

    def test_archive_rechecked_after_registry_preflight_before_mutation(self):
        def registry(directory, **kwargs):
            if kwargs.get("package"):
                (self.directory / "0.tgz").write_bytes(b"changed after admission")
            return self.response(kwargs.get("package", "all"))
        with patch.object(release, "registry", side_effect=registry), patch.object(release, "run") as run:
            with self.assertRaisesRegex(ValueError, "changed before"):
                release.publish(self.directory, perform=True)
        run.assert_not_called()

    def test_immutable_registry_conflict_is_not_retried(self):
        with patch.object(release, "registry", side_effect=ValueError("Published integrity differs")) as registry, \
                patch.object(release.time, "sleep") as sleep:
            with self.assertRaisesRegex(ValueError, "Published integrity differs"):
                release.verified_after_upload(self.directory, self.manifest, self.names[0])
        self.assertEqual(registry.call_count, 1)
        sleep.assert_not_called()

    def test_dist_tag_propagation_retries_reads_only(self):
        with patch.object(release, "registry", side_effect=[
                ValueError("Registry next tag does not point to 3.0.0-rc.4"), {"state": "complete"}]) as registry, \
                patch.object(release.time, "sleep") as sleep, patch.object(release, "run") as run:
            self.assertEqual(release.verified_after_upload(self.directory, self.manifest, self.names[0]), {"state": "complete"})
        self.assertEqual(registry.call_count, 2)
        sleep.assert_called_once_with(5)
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
