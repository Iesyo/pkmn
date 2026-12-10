"""Focused public-log regression independent of Rust installation."""
import unittest
from copy import deepcopy

from battle_lab.openvgc_sparring_log import effects, initial_log, resolution_log, shown_hp


def fixture():
    mon = {"species":"Gardevoir","hp":100,"max_hp":100,"status":0,"boosts":[0]*7}
    return {"own":{"mons":[mon],"active":[0],"conds":{"tailwind":3}},
            "opponent":{"active":[{"species":"Heatran","hp_fraction":1.0,"status":"none","boosts":[0]*7}],"preview":["Heatran","Secret"]},
            "field":{"weather":"Rain","weather_turns":4,"terrain":"Psychic","terrain_turns":3,"trick_room":2,"gravity":0},
            "opponent_conds":{"reflect":5}}


class PublicLogTest(unittest.TestCase):
    def test_timers(self):
        a=fixture()
        self.assertEqual(effects(a)["weather"],("Lluvia",4))
        self.assertEqual(effects(a)["terrain"],("Psychic Terrain",3))
        self.assertEqual(effects(a)["trick_room"],("Trick Room",2))
        self.assertEqual(effects(a)["rival:reflect"],("Reflect rival",5))
        self.assertNotIn("Secret",str(initial_log(a)))

    def test_attack_then_damage_and_ko_at_native_frame(self):
        a=fixture()
        b=deepcopy(a)
        b["opponent"]["active"][0]["hp_fraction"]=0
        b["events"]=[{"kind":"move","slot":"p1a","move":"Psychic","target":"p2a"},{"kind":"faint","slot":"p2a","move":"KO","target":None}]
        c=deepcopy(b)
        c["field"]["trick_room"]=0
        c["events"]=[]
        entries=resolution_log(a,[b,c],c,[])
        self.assertEqual([e["kind"] for e in entries],["move","damage","faint","effect"])
        self.assertEqual([e["frame"] for e in entries],[0,0,0,1])
        self.assertIn("Trick Room terminó",entries[-1]["text"])

    def test_no_log_for_ordinary_countdown(self):
        a=fixture()
        b=deepcopy(a)
        b["field"]["weather_turns"]=3
        b["opponent_conds"]["reflect"]=4
        self.assertEqual(resolution_log(a,[b],b,[]),())

    def test_mega_and_positive_hp(self):
        a=fixture()
        b=deepcopy(a)
        b["own"]["mons"][0]["species"]="Gardevoir-Mega"
        entries=resolution_log(a,[b],b,[])
        self.assertIn("megaevolucionó",entries[0]["text"])
        self.assertEqual(shown_hp(.001),1)
        self.assertEqual(shown_hp(0),0)

    def test_no_hidden_roster_or_unverified_cause(self):
        a=fixture()
        b=deepcopy(a)
        b["opponent"]["active"][0]["species"]="Visible newcomer"
        entries=resolution_log(a,[b],b,[])
        self.assertIn("Visible newcomer",str(entries))
        self.assertNotIn("Secret",str(entries))

if __name__=="__main__":
    unittest.main()
