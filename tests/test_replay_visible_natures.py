"""Regression tests for declared replay natures; no OpenVGC runtime required."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "battle_lab"))
from openvgc_replay import public_sheet_natures, visible_team_sets, public_playback_log


class PublicNaturesTest(unittest.TestCase):
    def test_champions_packed_sheet(self):
        raw = ("|showteam|p1|Gardevoir||Gardevoirite|Synchronize|HyperVoice|Modest||||||]"
               "Indeedee-F||RockyHelmet|PsychicSurge|FollowMe|Timid||||||\n"
               "|showteam|p2|Dragon|garchomp|lifeorb|roughskin|earthquake|Jolly||||||\n|turn|1")
        self.assertEqual(public_sheet_natures(raw), {
            "p1": {"gardevoir": "Modest", "indeedeef": "Timid"},
            "p2": {"garchomp": "Jolly"},
        })

    def test_missing_invalid_and_ambiguous(self):
        raw = ("|showteam|p1|Gardevoir||||||]\n"
               "|showteam|p1|Regieleki|||||Unknown||||||\n"
               "|showteam|p2|Garchomp|||||Jolly||||||]Garchomp|||||Adamant||||||\n"
               "|turn|1\n|showteam|p1|Regieleki|||||Modest||||||")
        self.assertEqual(public_sheet_natures(raw), {"p1": {}, "p2": {}})

    def test_sheet_published_after_first_turn(self):
        raw = ("|turn|1\n|move|p1a: Gardevoir|Protect\n|turn|2\n"
               "|showteam|p1|Gardevoir||Gardevoirite|Trace|Protect|Modest||||||\n"
               "|showteam|p2|Froslass||Froslassite|SnowCloak|Blizzard|Timid||||||\n"
               "|win|Example")
        self.assertEqual(public_sheet_natures(raw), {
            "p1": {"gardevoir": "Modest"}, "p2": {"froslass": "Timid"},
        })

    def test_public_split_only_and_conflict(self):
        raw = ("|split|p1\n|showteam|p1|Gardevoir|||||Modest||||||\n"
               "|showteam|p1|Gardevoir|||||Timid||||||\n"
               "|showteam|p2|Garchomp|||||Jolly||||||\n"
               "|showteam|p2|Garchomp|||||Adamant||||||")
        self.assertEqual(public_sheet_natures(raw), {"p1": {"gardevoir": "Timid"}, "p2": {}})

    def test_export_never_uses_inferred_nature(self):
        sets = [{"species": "Gardevoir", "nature": "Hardy", "moves": ["Hyper Voice"]},
                {"species": "Regieleki", "nature": "Timid", "moves": ["Protect"]}]
        for source in ("sheet", "paste"):
            actual = visible_team_sets(sets, source, {"gardevoir": "Modest"})
            self.assertEqual(actual[0]["nature"], "Modest")
            self.assertNotIn("nature", actual[1])
            self.assertEqual(actual[0]["source"], source)
            self.assertNotIn("evs", actual[0])


class PublicPlaybackTest(unittest.TestCase):
    def test_supported_outcomes_survive_public_projection(self):
        events = [
            "|move|p1a: A|Hypnosis|p2a: B|[miss]",
            "|-miss|p1a: A|p2a: B",
            "|-crit|p2a: B",
            "|-immune|p2b: C",
            "|-supereffective|p2a: B",
            "|-resisted|p1a: A",
            "|cant|p1a: A|par",
            "|-start|p2a: B|confusion",
            "|-end|p2a: B|confusion",
        ]
        raw = "\n".join(["|turn|1", *events, "|split|p2",
                         "|-damage|p2a: B|10/200", "|-damage|p2a: B|5/100",
                         "|c|user|chat", "|html|<b>private</b>"])
        self.assertEqual(public_playback_log(raw),
                         "\n".join(["|turn|1", *events, "|-damage|p2a: B|5/100"]))


if __name__ == "__main__":
    unittest.main()
