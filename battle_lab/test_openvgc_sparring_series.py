import unittest
from battle_lab.openvgc_sparring_series import SparringSeries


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
