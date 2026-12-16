import tempfile
import unittest
from pathlib import Path
from openvgc_matchup_store import MatchupStore, scope_key


class MatchupStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "matchups.db"
        self.store = MatchupStore(self.path)
        self.state = {"phase": "completed"}
        self.report = {"report": {"matchup_detail": {"plan_validation": {"picker": "head"}}}}

    def test_scope_is_ordered_and_engine_specific(self):
        req = {"teamPaste": "A\n\nB", "rivalPaste": "X\n\nY"}
        key = scope_key(req, "format", "version", "checkpoint")
        self.assertEqual(key, scope_key({**req, "teamPaste": "A\r\n\r\nB\r\n"}, "format", "version", "checkpoint"))
        self.assertNotEqual(key, scope_key({**req, "teamPaste": "B\n\nA"}, "format", "version", "checkpoint"))
        self.assertNotEqual(key, scope_key(req, "format", "other", "checkpoint"))
        self.assertNotEqual(key, scope_key({**req, "rivalPaste": "X\n\nZ"}, "format", "version", "checkpoint"))

    def test_restore_after_new_instance_and_separate_mode(self):
        self.assertTrue(self.store.save_analysis("a", "id", self.report, self.state))
        for mode in ("standard", "manual"):
            self.assertTrue(self.store.save_replays("a", "id", mode, mode, {"complete": True, "plan": [0,1,2,3]}, self.state))
        restored = MatchupStore(self.path).load("a")
        self.assertEqual(restored["analysis"]["result"],self.report)
        self.assertTrue(restored["analysis"]["savedAt"])
        self.assertEqual(restored["standard"]["id"],"standard")
        self.assertEqual(restored["manual"]["id"],"manual")
        self.assertIsNone(self.store.load("different")["analysis"])

    def test_failed_reanalysis_and_incomplete_regeneration_preserve_last_good(self):
        self.store.save_analysis("a", "id", self.report, self.state)
        self.store.save_replays("a", "id", "standard", "good", {"complete": True}, self.state)
        self.assertFalse(self.store.save_analysis("a", "failed", {"report": {}}, self.state))
        self.assertFalse(self.store.save_replays("a", "id", "standard", "incomplete", {"complete": False}, self.state))
        self.assertEqual(self.store.load("a")["standard"]["id"],"good")
        self.assertEqual(self.store.load("a")["analysis"]["id"],"id")
        self.store.save_analysis("a", "new", self.report, self.state)
        self.assertIsNone(self.store.load("a")["standard"])
        self.assertFalse(self.store.save_replays("a", "id", "manual", "stale", {"complete": True}, self.state))
        self.assertEqual(self.store.load("a")["analysis"]["id"],"new")


if __name__ == "__main__":
    unittest.main()
