import io
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from battle_lab import openvgc_release as release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name) / "managed"
        self.legacy = Path(self.temp.name) / "legacy"
        self.legacy.mkdir()
        for name, value in {"HOME": self.home, "STATE": self.home / "active.json",
                            "LEGACY_ROOT": self.legacy}.items():
            p = patch.object(release, name, value)
            p.start()
            self.addCleanup(p.stop)
        env = patch.dict(os.environ, {"OPENVGCENGINE_VERSION": "", "OPENVGCENGINE_ROOT": "",
                                     "OPENVGCENGINE_PYTHON": ""})
        env.start()
        self.addCleanup(env.stop)

    def test_default_and_candidate_are_separate(self):
        self.assertEqual(release.selected()[0], "0.3.0")
        self.assertEqual(release.selected()[1]["checkpoint"], "ckpt_61000.pt")
        env = release.candidate_env("0.3.2")
        with patch.dict(os.environ, env, clear=True):
            self.assertEqual(release.selected()[0], "0.3.2")
            self.assertEqual(release.selected()[1]["checkpoint"], "ckpt_75000.pt")
        self.assertEqual(release.selected()[0], "0.3.0")
        self.assertFalse(release.STATE.exists())

    def test_detection_never_activates(self):
        for tag, available, supported in (("v0.3.2", True, True), ("v0.4.0", True, False),
                                          ("v0.3.0", False, True)):
            with patch.object(release.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps({"tag_name": tag}).encode())):
                data = release.check_latest()
            self.assertEqual((data["available"], data["supported"]), (available, supported))
            self.assertEqual(data["active"], "0.3.0")
        self.assertFalse(release.STATE.exists())

    def test_zip_safe_and_unsafe(self):
        archive = Path(self.temp.name) / "asset.zip"
        target = Path(self.temp.name) / "target"
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr("openVGCengine/setup.cmd", "ok")
        release.extract_safe(archive, target)
        self.assertEqual((target / "openVGCengine/setup.cmd").read_text(), "ok")
        for bad in ("../escaped", "C:/escaped", "folder/../escaped", "folder/file:stream", "folder/file."):
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr(bad, "bad")
            with self.assertRaises(ValueError):
                release.extract_safe(archive, target)
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr("Folder/X", "x")
            z.writestr("folder/x", "y")
        with self.assertRaises(ValueError):
            release.extract_safe(archive, target)
        with zipfile.ZipFile(archive, "w") as z:
            info = zipfile.ZipInfo("link")
            info.create_system = 3
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            z.writestr(info, "../../outside")
        with self.assertRaises(ValueError):
            release.extract_safe(archive, target)

    def test_validation_failure_revokes_old_receipt(self):
        receipt = self.home / "0.3.2" / "validated.json"
        release.atomic_json(receipt, {"stale": True})
        with patch.object(release, "verified_files", side_effect=ValueError("bad hash")):
            with self.assertRaises(ValueError):
                release.validate("0.3.2")
        self.assertFalse(receipt.exists())
        self.assertFalse(release.STATE.exists())

    def test_activation_gate_and_rollback(self):
        baseline = self.legacy / "models" / "ckpt_61000.pt"
        baseline.parent.mkdir()
        baseline.write_bytes(b"old weights")
        root = release.root_for("0.3.2")
        root.mkdir(parents=True)
        validated = self.home / "0.3.2" / "validated.json"
        release.atomic_json(validated, {"test": "candidate"})
        with patch.object(release, "require_stopped"), patch.object(release, "require_validated"):
            with self.assertRaises(FileNotFoundError):
                release.activate("0.3.2")
            self.assertEqual(release.selected()[0], "0.3.0")
            report = {"validatedIdentitySha256": release.digest(validated),
                      "baselineSha256": "wrong", "candidateVersion": "0.3.2",
                      "games": 4, "counts": {"win": 2, "loss": 2, "tie": 0}}
            release.atomic_json(validated.with_name("benchmark.json"), report)
            with self.assertRaises(ValueError):
                release.activate("0.3.2")
            report["baselineSha256"] = release.digest(baseline)
            release.atomic_json(validated.with_name("benchmark.json"), report)
            release.activate("0.3.2")
            self.assertEqual(release.selected()[0], "0.3.2")
            self.assertEqual(release.read_state()["previous"], "0.3.0")
            self.assertTrue(baseline.is_file())
            release.rollback()
            self.assertEqual(release.selected()[0], "0.3.0")
            self.assertTrue(root.is_dir())

    def test_receipt_rejects_changed_runtime(self):
        release.atomic_json(self.home / "0.3.2" / "validated.json", {"trace": "old"})
        with patch.object(release, "candidate_identity", return_value={"trace": "changed"}):
            with self.assertRaises(ValueError):
                release.require_validated("0.3.2")

    def test_candidate_launcher_does_not_promote(self):
        with patch.object(release, "require_stopped"), patch.object(release, "require_validated"), \
                patch.object(release.subprocess, "run") as launch:
            release.run_candidate("0.3.2", ["python", "launcher.py"])
            self.assertEqual(launch.call_args.kwargs["env"]["OPENVGCENGINE_VERSION"], "0.3.2")
        self.assertEqual(release.selected()[0], "0.3.0")
        self.assertFalse(release.STATE.exists())

    def test_running_service_blocks_promotion(self):
        with patch.object(release.socket, "socket") as sock:
            sock.return_value.__enter__.return_value.connect_ex.return_value = 0
            with self.assertRaises(ValueError):
                release.activate("0.3.2")
        self.assertFalse(release.STATE.exists())


if __name__ == "__main__":
    unittest.main()
