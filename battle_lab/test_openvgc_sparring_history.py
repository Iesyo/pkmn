"""Regression for isolated, persistent native replay history (no engine needed)."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from battle_lab.openvgc_sparring_history import HistoryStore, SCHEMA, paste_key, completed_record


def record(id="a", version="v1", paste="Gardevoir"):
    return {"schema":SCHEMA,"source":"sparring","id":id,"team_version_id":version,
            "own_paste":paste,"played_at":"2026-12-10T00:00:00+00:00",
            "rival_label":"Rival","result":"win","turns":1,"assisted":False,
            "positions":[{"node":0,"status":-1},{"node":1,"status":0}]}


class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.path = Path(self.temp.name) / "sparring.db"
        self.db = HistoryStore(self.path)

    def tearDown(self):
        self.temp.cleanup()

    def test_persistence_and_version_isolation(self):
        self.db.save(record())
        self.db.save(record("b","v2"))
        self.db.save(record("c","v1","Edited"))
        reopened=HistoryStore(self.path)
        self.assertEqual([r["id"] for r in reopened.list("v1","Gardevoir")],["a"])
        self.assertIsNone(reopened.get("v2","Gardevoir","a"))
        self.assertIsNone(reopened.get("v1","Edited","a"))
        self.assertEqual(reopened.get("v1","Gardevoir","a"),record())

    def test_idempotency_and_revised_final_branch(self):
        item=record()
        self.db.save(item)
        self.db.save(item)
        updated=deepcopy(item)
        updated["positions"][-1]={"node":3,"status":1}
        updated["result"]="loss"
        updated["assisted"]=True
        self.db.save(updated)
        self.assertEqual(len(self.db.list("v1","Gardevoir")),1)
        self.assertEqual(self.db.get("v1","Gardevoir","a"),updated)

    def test_reject_incomplete_and_unrelated_records(self):
        item=record()
        item["positions"][-1]["status"]=-1
        with self.assertRaises(ValueError):
            self.db.save(item)
        item=record()
        item["source"]="competitive"
        with self.assertRaises(ValueError):
            self.db.save(item)
        self.assertEqual(self.db.list("v1","Gardevoir"),[])

    def test_exact_paste_order_and_line_endings(self):
        self.assertEqual(paste_key("A\r\nB"),paste_key("A\nB"))
        self.assertNotEqual(paste_key("A\nB"),paste_key("B\nA"))

    def test_team_history_groups_versions_drafts_and_legacy(self):
        own = [{"species":"Gardevoir"}]
        rival = [{"species":"Heatran"}]
        for item in (dict(record("a","v1"), team_id="group", is_draft=False),
                     dict(record("b","v2","Edited"), team_id="group", is_draft=True),
                     dict(record("c","v1","Draft")),
                     dict(record("d","v2","Saved")),
                     dict(record("e","v1"), team_id="other", is_draft=False),
                     record("f","unrelated")):
            self.db.save(dict(item, visible_sheets={"p1":own,"p2":rival}))
        scope = ["v1","v2"]
        saved = [{"id":"v1","paste":"Gardevoir"},{"id":"v2","paste":"Saved"}]
        rows = self.db.team_history("group",scope,saved)
        self.assertEqual({r["id"] for r in rows},{"a","b","c","d"})
        self.assertEqual({r["id"]:r["is_draft"] for r in rows},{"a":False,"b":True,"c":True,"d":False})
        self.assertTrue(all(r["own_species"]==["Gardevoir"] and r["rival_species"]==["Heatran"] for r in rows))
        self.assertEqual(self.db.team_history("group",scope,saved,game_id="c")["id"],"c")
        self.assertIsNone(self.db.team_history("group",scope,saved,game_id="e"))
        self.assertEqual(len(self.db.team_history("group",scope,saved,limit=1)),1)

    def test_delete_respects_team_scope_including_legacy(self):
        for item in (dict(record("a","v1"), team_id="group", is_draft=False),
                     dict(record("b","v2","Edited"), team_id="group", is_draft=True),
                     record("c","v1","Draft"),
                     dict(record("d","v1"), team_id="other"),
                     record("e","unrelated")):
            self.db.save(item)
        self.assertFalse(self.db.delete_team_game("group",["v1","v2"],"d"))
        self.assertFalse(self.db.delete_team_game("group",["v1","v2"],"e"))
        self.assertTrue(self.db.delete_team_game("group",["v1","v2"],"b"))
        self.assertTrue(self.db.delete_team_game("group",["v1","v2"],"c"))
        self.assertFalse(self.db.delete_team_game("group",["v1","v2"],"b"))
        reopened=HistoryStore(self.path)
        self.assertEqual([r["id"] for r in reopened.team_history("group",["v1","v2"],[])],["a"])
        self.assertIsNotNone(reopened.team_history("other",["v1"],[],game_id="d"))
        self.assertIsNotNone(reopened.get("unrelated","Gardevoir","e"))
        with self.assertRaises(ValueError):
            self.db.delete_team_game("",["v1"],"a")

    def test_delete_legacy_exact_paste_scope(self):
        self.db.save(record("a","v1","Gardevoir"))
        self.db.save(record("b","v1","Edited"))
        self.assertFalse(self.db.delete("v2","Gardevoir","a"))
        self.assertFalse(self.db.delete("v1","Edited","a"))
        self.assertTrue(self.db.delete("v1","Gardevoir","a"))
        self.assertIsNone(HistoryStore(self.path).get("v1","Gardevoir","a"))
        self.assertIsNotNone(self.db.get("v1","Edited","b"))
        self.assertFalse(self.db.delete("v1","Gardevoir","a"))
        with self.assertRaises(ValueError):
            self.db.delete("","Gardevoir","b")

    def test_completion_metadata_and_no_secret_seed(self):
        class Session:
            def export_public_replay(self, evaluations):
                return {"positions":[{"node":0,"status":-1,"resolved_turn":None},
                                     {"node":1,"status":2,"resolved_turn":4}],
                        "assisted":True}
        out=completed_record(Session(),{"teamVersionId":"v1","teamPaste":"A","rivalLabel":"R"},"a","model",{})
        self.assertEqual(out["result"],"tie")
        self.assertEqual(out["turns"],4)
        self.assertNotIn("seed",out)


if __name__ == "__main__":
    unittest.main()
