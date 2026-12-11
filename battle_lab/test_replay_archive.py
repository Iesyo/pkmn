import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from battle_lab import openvgc_audit as audit

class ReplayArchiveTests(unittest.TestCase):
    def test_roundtrip_and_ack_path(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(audit, "REPLAY_ARCHIVE", Path(directory)):
            job = "0123456789abcdef"
            report = {"report": {"turns": [{"matrix": [[0.5]], "text": "Pokémon"}]}}
            audit.archive_replay(job, {"phase": "completed"}, report)
            self.assertEqual(audit.archived_replay(job), {"id": job, "phase": "completed", "result": report})
            self.assertIsNone(audit.archived_replay("fedcba9876543210"))
            self.assertIsNone(audit.archived_replay("../escape"))
            audit.replay_archive_path(job).unlink()
            self.assertIsNone(audit.archived_replay(job))

if __name__ == "__main__":
    unittest.main()
