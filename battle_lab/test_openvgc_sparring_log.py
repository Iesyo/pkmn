"""Focused public-log regression independent of Rust installation."""
import unittest
from copy import deepcopy

from battle_lab.openvgc_sparring_log import effects, initial_log, resolution_log, shown_hp, project_details, side_timers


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

    def test_guards_do_not_leak_to_next_decision(self):
        native = {"pending":"turn", "turn_paused":False, "sides":[{"conds":{
            "wide_guard":1, "quick_guard":1, "spikes":2, "reflect":4}}]}
        self.assertEqual(side_timers(native, 0), {"wide_guard":0,"quick_guard":0,"spikes":2,"reflect":4})
        self.assertEqual(side_timers(native, 0, during_turn=True)["wide_guard"], 1)
        native["pending"] = "forced"
        self.assertEqual(side_timers(native, 0)["quick_guard"], 0)
        native["turn_paused"] = True
        self.assertEqual(side_timers(native, 0)["quick_guard"], 1)
        native.pop("turn_paused")
        self.assertEqual(side_timers(native, 0)["quick_guard"], 1)  # v4 compatibility
        a = fixture()
        b = deepcopy(a)
        b["own"]["conds"]["wide_guard"] = 1
        b["details"] = project_details([(4,0,"Hyper Voice","blocked",0.,0,False)],
                                       {0:"p1a",4:"p2a"}, a)
        entries = resolution_log(a,[b,a],a,[])
        self.assertTrue(any("Bloqueado por protección" in e["text"] for e in entries))
        self.assertTrue(any("Wide Guard propio comenzó. (este turno)" in e["text"] for e in entries))
        self.assertTrue(any("Wide Guard propio terminó." in e["text"] for e in entries))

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

    def test_actual_damage_is_separate_from_net_hp_and_rival_hp_is_private(self):
        a=fixture()
        b=deepcopy(a)
        b["opponent"]["active"][0]["hp_fraction"]=.65
        b["own"]["mons"][0]["hp"]=85
        raw=[(0,4,"Psychic","hit",45.2,90,True),(4,0,"Heat Wave","hit",15.,15,False)]
        details=project_details(raw,{0:"p1a",4:"p2a"},a)
        self.assertEqual(details[0]["percent"],45.2)
        self.assertIsNone(details[0]["amount"])
        self.assertEqual(details[1]["amount"],15)
        b["details"]=details
        entries=resolution_log(a,[b],b,[])
        self.assertIn("Psychic → Heatran (rival): −45.2%",entries[0]["text"])
        self.assertIn("Golpe crítico",entries[0]["text"])
        self.assertIn("15 PS",entries[1]["text"])
        self.assertTrue(any("Saldo de PS -35%" in e["text"] for e in entries))
        self.assertEqual(entries[0]["kind"],"critical")

    def test_flinch_is_prevented_action_not_miss_or_damage(self):
        a=fixture()
        raw=[(4,4,"Secret selected move","flinch",0.,0,False),
             (0,4,"","flinch",0.,0,False),
             (6,6,"Hidden","flinch",0.,0,False),
             (0,4,"Psychic","miss",0.,0,False)]
        details=project_details(raw,{0:"p1a",4:"p2a"},a)
        self.assertEqual([d["kind"] for d in details],["flinch","miss"])
        self.assertEqual(details[0]["slot"],details[0]["target"])
        self.assertEqual(details[0]["move"],"")
        self.assertIsNone(details[0]["amount"])
        self.assertIsNone(details[0]["percent"])
        entries=resolution_log(a,[dict(a,details=details)],a,[])
        self.assertEqual([e["kind"] for e in entries],["flinch","miss"])
        self.assertIn("Heatran (rival) retrocedió (FLINCH) y no pudo actuar",entries[0]["text"])
        self.assertNotIn("Secret selected move",str(details))
        self.assertNotIn("Hidden",str(details))

    def test_miss_protect_immune_and_hidden_identity(self):
        a=fixture()
        raw=[(0,4,"Psychic","miss",0.,0,False),
             (0,4,"Psychic","blocked",0.,0,False),
             (0,4,"Psychic","immune",0.,0,False),
             (0,6,"Hidden","hit",50.,100,True)]
        details=project_details(raw,{0:"p1a",4:"p2a"},a)
        self.assertEqual(len(details),3)
        entries=resolution_log(a,[dict(a,details=details)],a,[])
        self.assertEqual([e["kind"] for e in entries],["miss","blocked","immune"])
        self.assertNotIn("Hidden",str(entries))
        self.assertNotIn("Golpe crítico",str(entries))

    def test_confirmed_immunity_cause_is_allowlisted_and_public(self):
        before = fixture()
        raw = [(0,4,"Heat Wave","immune:Flash Fire",0.,0,False),
               (0,4,"Heat Wave","immune:unknown private value",0.,0,False)]
        details = project_details(raw,{0:"p1a",4:"p2a"},before)
        self.assertEqual(len(details),1)
        self.assertEqual(details[0]["kind"],"immune")
        self.assertEqual(details[0]["cause"],"Flash Fire")
        self.assertIsNone(details[0]["amount"])
        entries = resolution_log(before,[dict(before,details=details)],before,[])
        self.assertTrue(any("Sin efecto · Flash Fire" in e["text"] for e in entries))

    def test_delayed_off_field_attack_is_target_only(self):
        a=fixture()
        b=deepcopy(a)
        b["opponent"]["active"][0]["hp_fraction"]=.65
        raw=[(255,4,"Future Sight","hit",35.,70,False),
             (255,4,"Unknown move","hit",40.,80,True),
             (7,4,"Future Sight","hit",40.,80,True)]
        d=project_details(raw,{0:"p1a",4:"p2a"},a)
        self.assertEqual(len(d),1)
        self.assertTrue(d[0]["delayed"])
        self.assertEqual((d[0]["slot"],d[0]["actor_species"]),("",""))
        self.assertEqual(d[0]["target"],"p2a")
        self.assertIsNone(d[0]["amount"])
        entries=resolution_log(a,[dict(b,details=d)],b,[])
        self.assertEqual(len(entries),1)
        self.assertIn("Future Sight (diferido) → Heatran (rival): −35%",entries[0]["text"])
        self.assertNotIn("Secret",str(d))

    def test_position_timers_and_private_sources(self):
        state={"pending":"turn","sides":[{"conds":{"wish_a":1,"future_sight_b":2,
                    "healing_wish_b":1,"wish_hp":[100,0],"future_source":[2,3]}}]}
        timers=side_timers(state,0)
        self.assertEqual(timers,{"wish_a":1,"future_sight_b":2,"healing_wish_b":1})
        a=fixture()
        b=deepcopy(a)
        b["own"]["conds"].update(timers)
        lines=resolution_log(a,[b],b,[])
        self.assertTrue(any("Wish · posición A propio comenzó" in e["text"] for e in lines))
        self.assertTrue(any("Future Sight · posición B propio comenzó" in e["text"] for e in lines))
        self.assertTrue(any("Healing Wish · posición B propio comenzó. (pendiente)" in e["text"] for e in lines))
        c=deepcopy(b)
        c["own"]["conds"]["wish_a"]=0
        self.assertTrue(any("Wish · posición A propio terminó" in e["text"] for e in resolution_log(b,[c],c,[])))

    def test_native_cannot_act_is_causal_and_never_reveals_selected_move(self):
        a=fixture()
        raw=[(4,4,"Secret move","cant:Paralysis",0.,0,False),
             (4,4,"Another hidden move","cant:Confusion",0.,0,False),
             (4,4,"Hidden","cant:invented",0.,0,False),
             (4,0,"Hidden","cant:Sleep",0.,0,False),
             (255,4,"Future Sight","cant:Sleep",0.,0,False)]
        details=project_details(raw,{0:"p1a",4:"p2a"},a)
        self.assertEqual([d["cause"] for d in details],["Paralysis","Confusion"])
        self.assertTrue(all(d["kind"]=="cant" and d["move"]=="" and d["amount"] is None for d in details))
        self.assertNotIn("Secret move",str(details))
        b=deepcopy(a)
        b["opponent"]["active"][0]["hp_fraction"]=.9
        entries=resolution_log(a,[dict(b,details=details)],b,[])
        self.assertTrue(any("no pudo actuar: parálisis" in e["text"] for e in entries))
        self.assertTrue(any("no pudo actuar: confusión" in e["text"] for e in entries))
        self.assertTrue(any("Cambio de PS" in e["text"] for e in entries))

    def test_open_item_changes_and_legacy_unknown(self):
        before = fixture()
        before["opponent"]["active"][0]["item"] = "Sitrus Berry"
        before["opponent"]["active"][0]["ability"] = "Flash Fire"
        after = deepcopy(before)
        after["opponent"]["active"][0]["item"] = ""
        after["opponent"]["active"][0]["ability"] = "Flame Body"
        lines = resolution_log(before, [after], after, [])
        self.assertTrue(any("Sitrus Berry retirado" in e["text"] for e in lines))
        self.assertTrue(any("habilidad Flame Body" in e["text"] for e in lines))
        unknown = fixture()
        self.assertEqual(resolution_log(unknown, [after], after, []), ())
        self.assertEqual(resolution_log(before, [unknown], unknown, []), ())

    def test_native_public_effects_and_hazard_layers(self):
        a=fixture()
        a["own"]["active_effects"]=[[]]
        a["opponent"]["active"][0]["effects"]=[]
        b=deepcopy(a)
        b["own"]["active_effects"][0]=[{"id":"substitute","name":"Substitute"}]
        b["opponent"]["active"][0]["effects"]=[{"id":"perishsong","name":"Perish Song","count":3}]
        b["opponent_conds"]["spikes"]=1
        b["field"]["magic_room"]=4
        entries=resolution_log(a,[b],b,[])
        self.assertTrue(any("Substitute comenzó" in e["text"] for e in entries))
        self.assertTrue(any("Perish Song comenzó. (3)" in e["text"] for e in entries))
        self.assertTrue(any("Spikes rival comenzó. (1 capa)" in e["text"] for e in entries))
        self.assertTrue(any("Magic Room comenzó" in e["text"] for e in entries))
        c=deepcopy(b)
        c["opponent_conds"]["spikes"]=2
        c["own"]["active_effects"][0]=[]
        c["opponent"]["active"][0]["effects"][0]["count"]=2
        c["field"]["magic_room"]=3
        entries=resolution_log(b,[c],c,[])
        self.assertTrue(any("Substitute terminó" in e["text"] for e in entries))
        self.assertTrue(any("Perish Song · 2" in e["text"] for e in entries))
        self.assertTrue(any("Spikes rival: 2 capas" in e["text"] for e in entries))
        self.assertFalse(any("Magic Room" in e["text"] for e in entries))
if __name__=="__main__":
    unittest.main()
