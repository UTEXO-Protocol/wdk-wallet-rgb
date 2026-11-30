"""Publication order and recovery are financial distribution invariants."""

import importlib.util
import io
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


def http_error(url, code, reason):
    error = urllib.error.HTTPError(url, code, reason, {}, None)
    error.close()  # The real public registry reader closes failed responses too.
    return error


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.elapsed = 0
        def advance(seconds):
            self.elapsed += seconds
        clock = patch.object(release.time, "monotonic", side_effect=lambda: self.elapsed)
        sleeper = patch.object(release.time, "sleep", side_effect=advance)
        clock.start()
        self.sleep = sleeper.start()
        self.addCleanup(clock.stop)
        self.addCleanup(sleeper.stop)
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

    def add_second_payload(self):
        name = "@utexo/wdk-wallet-rgb-node-linux-arm64-gnu"
        entry = {"name": name, "version": "3.0.0-rc.4", "filename": "2.tgz"}
        archive = self.directory / entry["filename"]
        archive.write_bytes(name.encode())
        entry.update(release.verifier.archive_identity(archive))
        self.manifest["packages"].insert(1, entry)
        self.names.insert(1, name)

    def test_native_uploads_precede_waiting_but_all_checks_gate_sdk(self):
        self.add_second_payload()
        events = []
        def registry(directory, **kwargs):
            name = kwargs.get("package", "all")
            if kwargs.get("require_tag"):
                events.append(("verify", name))
            return self.response(name)
        def run(command):
            events.append(("upload", Path(command[2]).name))
            return subprocess.CompletedProcess(command, 0, "", "")
        with patch.object(release, "registry", side_effect=registry), patch.object(release, "run", side_effect=run):
            result = release.publish(self.directory, perform=True)
        self.assertEqual(events, [("upload", "0.tgz"), ("upload", "2.tgz"),
                                 ("verify", self.names[0]), ("verify", self.names[1]),
                                 ("upload", "1.tgz"), ("verify", self.names[2])])
        self.assertEqual([entry["name"] for entry in result["packages"]], self.names)

    def test_native_batch_shares_one_deadline_and_blocks_sdk(self):
        self.add_second_payload()
        def registry(directory, **kwargs):
            name = kwargs.get("package", "all")
            if kwargs.get("require_tag"):
                if name == self.names[0]:
                    self.elapsed = release.REGISTRY_WAIT_SECONDS - 1
                else:
                    raise http_error("https://registry.npmjs.org/payload", 404, "Not Found")
            return self.response(name)
        with patch.object(release, "registry", side_effect=registry), patch.object(
                release, "run", return_value=subprocess.CompletedProcess([], 0, "", "")) as run:
            with self.assertRaisesRegex(TimeoutError, self.names[1]):
                release.publish(self.directory, perform=True)
        self.assertEqual(self.elapsed, release.REGISTRY_WAIT_SECONDS)
        self.assertEqual([Path(call.args[0][2]).name for call in run.call_args_list], ["0.tgz", "2.tgz"])

    def test_second_native_conflict_blocks_sdk_without_retry(self):
        self.add_second_payload()
        def registry(directory, **kwargs):
            name = kwargs.get("package", "all")
            if kwargs.get("require_tag") and name == self.names[1]:
                raise ValueError("Published integrity differs")
            return self.response(name)
        with patch.object(release, "registry", side_effect=registry), patch.object(
                release, "run", return_value=subprocess.CompletedProcess([], 0, "", "")) as run:
            with self.assertRaisesRegex(ValueError, "Published integrity differs"):
                release.publish(self.directory, perform=True)
        self.assertEqual(run.call_count, 2)
        self.sleep.assert_not_called()

    def test_exhausted_batch_budget_does_not_read_or_upload(self):
        with patch.object(release, "registry") as reads, patch.object(release, "run") as run:
            with self.assertRaisesRegex(TimeoutError, "budget exhausted"):
                release.verified_after_upload(self.directory, self.manifest, self.names[0], deadline=0)
        reads.assert_not_called()
        run.assert_not_called()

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
                release, "run", return_value=subprocess.CompletedProcess([], 0, "", "")) as run:
            with self.assertRaisesRegex(TimeoutError, self.names[0]):
                release.publish(self.directory, perform=True)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(self.elapsed, release.REGISTRY_WAIT_SECONDS)
        self.assertEqual(sum(bool(call.kwargs.get("require_tag")) for call in reads.call_args_list),
                         self.sleep.call_count + 1)


    def test_slow_registry_metadata_and_tarball_propagation(self):
        name = self.names[0]
        for url in ("https://registry.npmjs.org/@utexo%2Fpayload/3.0.0-rc.4",
                    "https://registry.npmjs.org/@utexo/payload/-/payload-3.0.0-rc.4.tgz"):
            with self.subTest(url=url):
                started = self.elapsed
                def registry(directory, **kwargs):
                    if self.elapsed - started < 720:
                        raise http_error(url, 404, "Not Found")
                    return {"state": "complete"}
                with patch.object(release, "registry", side_effect=registry) as reads, \
                        patch.object(release, "run") as run, patch("sys.stdout", new_callable=io.StringIO) as output:
                    result = release.verified_after_upload(self.directory, self.manifest, name)
                self.assertEqual(result, {"state": "complete"})
                self.assertGreater(reads.call_count, 6)
                self.assertIn(url, output.getvalue())
                self.assertIn(name, output.getvalue())
                self.assertIn("attempt 7", output.getvalue())
                run.assert_not_called()

    def test_http_authorization_errors_are_not_retried(self):
        for code in (401, 403):
            with self.subTest(code=code):
                self.sleep.reset_mock()
                error = http_error("https://registry.npmjs.org/package", code, "Denied")
                with patch.object(release, "registry", side_effect=error) as reads:
                    with self.assertRaises(urllib.error.HTTPError):
                        release.verified_after_upload(self.directory, self.manifest, self.names[0])
                reads.assert_called_once()
                self.sleep.assert_not_called()

    def test_deadline_includes_time_spent_in_requests(self):
        url = "https://registry.npmjs.org/package"
        def registry(directory, **kwargs):
            self.elapsed += release.REGISTRY_WAIT_SECONDS // 3
            raise http_error(url, 503, "Unavailable")
        with patch.object(release, "registry", side_effect=registry) as reads:
            with self.assertRaisesRegex(TimeoutError, "3 attempts.*HTTP 503"):
                release.verified_after_upload(self.directory, self.manifest, self.names[0])
        self.assertEqual(reads.call_count, 3)
        self.assertEqual(self.sleep.call_count, 2)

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
