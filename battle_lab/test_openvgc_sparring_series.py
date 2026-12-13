import unittest
from battle_lab.openvgc_sparring_series import SparringSeries, rival_lead_history, native_chaos_lines


class SeriesTest(unittest.TestCase):
    def test_two_zero(self):
        s = SparringSeries("bo3")
        self.assertEqual(s.view()["game"], 1)
        self.assertEqual(s.view(0)["humanWins"], 1)
        self.assertEqual(s.view(0)["humanWins"], 1)
        self.assertEqual(s.view()["humanWins"], 0)
        s.advance(0)
        self.assertEqual(s.view()["game"], 2)
        self.assertTrue(s.view(0)["finished"])
        self.assertFalse(s.view(0)["canContinue"])
        with self.assertRaises(ValueError):
            s.advance(0)

    def test_three_games_and_rewind(self):
        s = SparringSeries("bo3")
        s.advance(0)
        self.assertEqual(s.view(1)["rivalWins"], 1)
        self.assertEqual(s.view()["rivalWins"], 0)
        s.advance(1)
        self.assertEqual(s.view()["game"], 3)
        self.assertEqual(s.view(1)["rivalWins"], 2)
        self.assertTrue(s.view(1)["finished"])

    def test_tie_does_not_award_win(self):
        s = SparringSeries("bo3")
        s.advance(2)
        self.assertEqual(s.view()["results"], ["tie"])
        self.assertEqual(s.view()["humanWins"], 0)
        self.assertEqual(s.view()["rivalWins"], 0)
        s.advance(1)
        self.assertTrue(s.view(0)["canContinue"])
        s.advance(0)
        self.assertEqual(s.view()["game"], 4)
        self.assertTrue(s.view(0)["finished"])

    def test_rival_history_uses_own_lead_and_rival_perspective(self):
        previous = []
        picks = [2, 1, 4, 5]
        first = rival_lead_history(previous, 0, picks)
        self.assertEqual(previous, [])
        self.assertEqual(first, [{"lead": [2, 1], "won": False, "chaos": 0.0}])
        picks[0] = 0
        self.assertEqual(first[0]["lead"], [2, 1])
        second = rival_lead_history(first, 1, picks)
        self.assertEqual(len(first), 1)
        self.assertEqual(second[-1], {"lead": [0, 1], "won": True, "chaos": 0.0})
        self.assertEqual(rival_lead_history(second, 2, picks), second)
        self.assertNotIn("human_bring", second[-1])

    def test_rival_history_rejects_unfinished_or_invalid_picks(self):
        for status, picks in ((-1, [0, 1, 2, 3]), (0, [0, 0, 2, 3]),
                              (0, [0, 1, 2, 6]), (1, [0, 1, 2])):
            with self.assertRaises(ValueError):
                rival_lead_history([], status, picks)

    def test_chaos_protocol_from_committed_public_trace(self):
        replay = {"positions": [{"timeline": [{"details": [
            {"slot":"p2a","target":"p1a","kind":"miss","critical":False},
            {"slot":"p1a","target":"p2b","kind":"hit","critical":True},
            {"slot":"p2b","target":"p1b","kind":"substitute","critical":True},
            {"slot":"p1b","target":"p2a","kind":"blocked","critical":True},
            {"slot":"p3a","target":"p2a","kind":"miss"},
            {"slot":"p1a","target":"p2a","kind":"hit","critical":False},
        ]}]}]}
        self.assertEqual(native_chaos_lines(replay), [
            "|-miss|p2a: actor|p1a: target",
            "|-crit|p2b: target",
            "|-crit|p1b: target",
        ])
        self.assertEqual(native_chaos_lines({"positions":[{}]}), [])
        self.assertEqual(rival_lead_history([], 0, [0,1,2,3], chaos=2.0)[0]["chaos"], 2.0)
        with self.assertRaises(ValueError):
            rival_lead_history([], 0, [0,1,2,3], chaos=float("nan"))

    def test_bo1_and_unfinished(self):
        s = SparringSeries()
        self.assertTrue(s.view(2)["finished"])
        self.assertFalse(s.view(0)["canContinue"])
        with self.assertRaises(ValueError):
            s.advance(0)
        with self.assertRaises(ValueError):
            SparringSeries("bo3").advance(-1)
        with self.assertRaises(ValueError):
            SparringSeries("bo5")
