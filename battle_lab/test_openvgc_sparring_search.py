"""Public opening search regression, no native engine or model required."""
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from copy import deepcopy
from battle_lab.openvgc_sparring_search import opening_worlds, legal, summarize, action_key, reset_opening_world, bind_rival_opening


def fixture():
    species = ["Gardevoir", "Heatran", "Raichu", "Rillaboom", "Primarina", "Latias"]
    sheet = [{"species":s,"ability":"Other","nature":"Modest","item":"Other","moves":["A","B","C","D"]} for s in species]
    return {"node":0,"turn":0,"pending":"turn","human_to_move":True,
            "visible_sheets":{"p1":deepcopy(sheet),"p2":deepcopy(sheet)},
            "opponent":{"active":[{"species":"Heatran","fainted":False},{"species":"Latias","fainted":False}]},
            "own":{"active":[0,1],"mons":deepcopy(sheet[:4])},
            "actions":[(1<<0)|(1<<4)|(1<<16),(1<<0)|(1<<4)|(1<<16)],
            "gimmick":[1,1],"min_switches":0}


class OpeningReviewTest(unittest.TestCase):
    def test_native_reset_team_pair_contract(self):
        calls = []
        class StrictPool:
            def reset(self, indices, teams, bring, seeds):
                if not all(type(pair) is tuple and len(pair) == 2 for pair in teams):
                    raise TypeError("native team pair must be a tuple")
                calls.append((indices, teams, bring, seeds))
        for team_ids in ([7, 12], (7, 12)):
            env = SimpleNamespace(team_ids=team_ids, pool=StrictPool())
            reset_opening_world(env, [0, 2, 1, 3], [1, 5, 4, 0])
        self.assertEqual(calls, [([0], [(7, 12)], [[[0, 2, 1, 3], [1, 5, 4, 0]]], [48131])] * 2)
        with self.assertRaises(ValueError):
            reset_opening_world(SimpleNamespace(team_ids=[7], pool=StrictPool()), [0, 1, 2, 3], [0, 1, 2, 3])
        self.assertEqual(len(calls), 2)

    def test_all_six_worlds_from_visible_leads(self):
        req=fixture()
        worlds=opening_worlds(req)
        self.assertEqual(len(worlds),6)
        self.assertTrue(all(w[:2]==[1,5] and len(set(w))==4 for w in worlds))
        self.assertEqual(len(set(tuple(w) for w in worlds)),6)
        # Hidden fields are not consulted by the world builder.
        other=deepcopy(req)
        other["rival_bring"]=[1,5,0,2]
        other["seed"]=987
        other["visible_sheets"]["p2"][0]["evs"]={"hp":32}
        self.assertEqual(worlds,opening_worlds(other))

    def test_fail_closed_for_later_turns_and_illusion(self):
        req=fixture()
        req["node"]=1
        self.assertEqual(opening_worlds(req),[])
        req=fixture()
        req["visible_sheets"]["p2"][3]["ability"]="Illusion"
        self.assertEqual(opening_worlds(req),[])

    def test_joint_legality(self):
        req=fixture()
        self.assertTrue(legal(req,((0,1),(4,0))))
        self.assertFalse(legal(req,((0,1),(0,1))))
        self.assertFalse(legal(req,((16,0),(16,0))))
        self.assertFalse(legal(req,((5,0),(4,0))))

    def test_paired_alternatives_and_uncertainty(self):
        req=fixture()
        played=((0,0),(0,0))
        alt=((4,0),(4,0))
        review=summarize(req,[played,alt],[[0,.2]]*6,played,elapsed_ms=2)
        self.assertEqual(review["grade"],"Error")
        self.assertEqual(review["gap"],.1)
        self.assertEqual(review["best"][0]["move"],"B")
        self.assertEqual(review["worlds"],6)
        self.assertTrue(review["stable"])
        review=summarize(req,[played,alt],[[0,.5],[.3,0],[0,.5],[0,.5],[0,.5],[0,.5]],played,elapsed_ms=2)
        self.assertEqual(review["grade"],"Incierta")
        self.assertFalse(review["stable"])
        review=summarize(req,[played,alt],[[.4,.39]]*6,played,elapsed_ms=2)
        self.assertEqual(review["grade"],"Buena")
        self.assertEqual(review["gap"],0)

    def test_nonfinite_scores_rejected(self):
        with self.assertRaises(ValueError):
            summarize(fixture(),[((0,0),(0,0)),((4,0),(4,0))],[[0,float("nan")]],((0,0),(0,0)),elapsed_ms=0)


class RivalOpeningPolicyTest(unittest.TestCase):
    def run_policy(self, req, result):
        decisions, calls = [], []
        fast = [[0,0],[0,0]]
        sheet = fixture()["visible_sheets"]["p1"]
        def compare(request, own, bring, played, *, rival_choice):
            calls.append((request, own, bring, played, rival_choice))
            return result
        reviewer = SimpleNamespace(compare=compare)
        with patch.dict("sys.modules", {"openvgc_sparring_policy":SimpleNamespace(public_sheet=lambda t: [
                {k:v for k,v in m.items() if k != "evs"} for m in t])}):
            with patch("battle_lab.openvgc_sparring_search.rival_opening_request", return_value=req):
                policy = bind_rival_opening(reviewer, lambda pool, side:fast,
                    sheet, [0,1,2,3], sheet, decisions.append)
                choice = policy(object(), 1)
        return choice, decisions, calls

    def test_search_selection_and_metadata(self):
        choice, decisions, calls = self.run_policy(fixture(), {
            "actions":[[4,0],[4,0]], "worlds":6, "arm":"S256n", "elapsedMs":200})
        self.assertEqual(choice, [[4,0],[4,0]])
        self.assertEqual(decisions, [{"source":"Search", "worlds":6, "arm":"S256n", "elapsedMs":200}])
        self.assertTrue(calls[0][-1])
        self.assertEqual(calls[0][2], [0,1,2,3])

    def test_outside_opening_never_searches(self):
        choice, decisions, calls = self.run_policy(None, None)
        self.assertEqual(choice, [[0,0],[0,0]])
        self.assertEqual(decisions, [{"source":"Fast", "reason":"outside_opening"}])
        self.assertFalse(calls)

    def test_unsupported_or_illegal_search_falls_back(self):
        for result in (None, {"actions":[[16,0],[16,0]], "worlds":6,
                              "arm":"S256n", "elapsedMs":200}):
            choice, decisions, calls = self.run_policy(fixture(), result)
            self.assertEqual(choice, [[0,0],[0,0]])
            self.assertEqual(decisions, [{"source":"Fast", "reason":"opening_unavailable"}])
            self.assertEqual(len(calls), 1)


if __name__=="__main__":
    unittest.main()
