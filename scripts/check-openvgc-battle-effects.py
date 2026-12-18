"""Real M-D mechanical/visibility smoke using the installed OpenVGC Python.

Run with its active runtime, not the frontend or mocked battle state. This
checks a small deterministic set of effects, not exhaustive engine coverage.
No training, model weights, database, network, or simulated UI.
Synthetic sets isolate mechanics; this is not a format-legality audit.
"""
from copy import deepcopy
from pathlib import Path
import json
import sys
import subprocess
import traceback

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "battle_lab"))
# Launch the exact configured active Python when called from the repository.
if __name__ == "__main__" and "--native" not in sys.argv:
    from openvgc_audit import installation
    root, python = installation()
    command = [str(python), str(Path(__file__).resolve()), "--native", str(root)]
    raise SystemExit(subprocess.call(command, cwd=root))
if __name__ == "__main__" and len(sys.argv)>2:
    trace = Path(sys.argv[2]) / "sparring-trace"
    if trace.is_dir():
        sys.path.insert(0, str(trace))

from openvgc_sparring_session import masks, step, FORMAT, public_position, public_timeline
from openvgc_sparring_view import observe_view as _observe_view, observed_roster
from openvgc_sparring_log import side_timers, resolution_log

def observe_view(*args, **kwargs):
    # The native test pools always use explicit open team sheets.
    return _observe_view(*args, **kwargs, open_sheets=True)


def choose(pool, side, slot, move, target=None):
    # Native move/target action encoding (0..15); mask is authoritative.
    state = pool.inspect(0)
    mon = state["sides"][side]["mons"][state["sides"][side]["active"][slot]]
    allowed = masks(pool)[0][side][slot]
    if move == "switch":
        party = state["sides"][side]["mons"]
        legal_switches = [(16+i, m["species"]) for i, m in enumerate(party)
                          if allowed & (1 << (16+i))]
        candidates = [action for action, species in legal_switches if species == target]
        active_species = [party[i]["species"] for i in state["sides"][side]["active"] if 0 <= i < len(party)]
        assert len(candidates) == 1, (
            f"ambiguous or illegal switch {target} in {side}/{slot}; "
            f"active={active_species}, legal replacements={[species for _, species in legal_switches]}"
        )
        return (candidates[0], 0)
    index = list(mon["moves"]).index(move)
    candidates = [4*index+t for t in range(4) if (target is None or t==target) and allowed & (1<<(4*index+t))]
    if not candidates:
        raise AssertionError(f"{move}: no legal action in slot {side}/{slot}")
    return (candidates[0],0)

def joint_actions(pool, moves):
    return [[choose(pool, side, slot, *entry) for slot, entry in enumerate(row)]
            for side, row in enumerate(moves)]


def play(pool, moves):
    return step(pool, joint_actions(pool, moves))[0]


def traced(pool, teams, bring, moves, perspective=0):
    initial = pool.inspect(0)
    actor_map = {}
    observed = observe_view(pool, perspective, teams, initial, bring=bring, actor_map=actor_map)
    before = public_position(initial, perspective, observed)
    seen = observed_roster({}, observed, observed, ())
    raw = pool.step_traced(0, [[list(a) for a in pair] for pair in joint_actions(pool, moves)])
    result = pool.inspect(0)
    frames = public_timeline(raw, pool, initial, perspective, teams, bring, observed, actor_map, seen)
    after = public_position(result, perspective, observe_view(pool, perspective, teams, result))
    return result, frames, resolution_log(before, frames, after, ())

def make_pool(base, edits, bring, *, seed=4242, replacements=()):
    from vgc_engine import BattlePool
    teams = [deepcopy(base), deepcopy(base)]
    for side, index, mon in replacements:
        teams[side][index] = deepcopy(mon)
    for side, index, moves, item in edits:
        teams[side][index]["moves"] = moves
        if item is not None:
            teams[side][index]["item"] = item
    pool = BattlePool(1)
    pair = tuple(pool.register_team(team, FORMAT) for team in teams)
    pool.reset([0], [pair], [bring], [seed])
    pool.set_open_sheets([0], True)
    return pool, teams

def active_mon(state, side, slot):
    s=state["sides"][side]
    return s["mons"][s["active"][slot]]

def own_mon(state, slot):
    return active_mon(state, 0, slot)

def ids(effects):
    return {v["id"] for v in effects}

def tailwind_substitute(base):
    # 1. A real Substitute must take HP and appear in the observation. Tailwind
    # must change native side state (not an icon inferred from selected action).
    bring = [[0,1,2,3],[0,1,2,3]]
    pool,teams = make_pool(base, [(0,0,["Tailwind","Heat Wave","Air Slash","Protect"],None),
                                 (0,1,["Substitute","Fake Out","Parting Shot","Protect"],None)], bring)
    before = own_mon(pool.inspect(0),1)
    result = play(pool, [[("Tailwind",),("Substitute",)],[("Protect",),("Protect",)]])
    after = own_mon(result,1)
    assert before["hp"]-after["hp"]==before["max_hp"]//4, "Substitute HP cost"
    assert side_timers(result,0)["tailwind"]>0, "Tailwind did not affect native state"
    own = observe_view(pool,0,teams,result)["own_effects"]
    rival = observe_view(pool,1,teams,result)["active"]
    assert "substitute" in ids(own[1]) and "substitute" in ids(rival[1]["effects"])


def taunt(base):
    # 2. Taunt must prevent the foe's selected Trick Room, not merely show a tag.
    pool,teams = make_pool(base, [(0,1,["Taunt","Fake Out","Parting Shot","Protect"],None),
                                 (1,3,["Twin Beam","Hyper Voice","Trick Room","Protect"],"Leftovers")],
                           [[0,1,2,3],[3,0,1,2]])
    result = play(pool, [[("Protect",),("Taunt",0)],[("Trick Room",),("Protect",)]])
    assert result["field"]["trick_room"]==0, "Taunted Trick Room was applied"
    view = observe_view(pool,0,teams,result)
    assert "taunt" in ids(view["active"][0]["effects"]), "Taunt not in public observation"


def trick_room(base):
    # 3. Positive control: same Trick Room without Taunt must really activate.
    pool,teams = make_pool(base, [(1,3,["Twin Beam","Hyper Voice","Trick Room","Protect"],"Leftovers")],
                           [[0,1,2,3],[3,0,1,2]])
    result = play(pool, [[("Protect",),("Protect",)],[("Trick Room",),("Protect",)]])
    assert result["field"]["trick_room"]>0, "Trick Room control failed"

PROTECT = ("Protect",)
PASSIVE = [PROTECT, PROTECT]


def view(pool, teams, state, side):
    return public_position(state, side, observe_view(pool, side, teams, state))


def hazards(base):
    bring = [[5, 0, 1, 2], [0, 1, 2, 3]]
    pool, teams = make_pool(base, [(0, 5, ["Stealth Rock", "Spikes", "Dragon Claw", "Protect"], None)], bring)
    for attack, rocks, layers in [("Stealth Rock", 1, 0), ("Spikes", 1, 1), ("Spikes", 1, 2)]:
        result = play(pool, [[(attack,), PROTECT], PASSIVE])
        for side in (0, 1):
            public = view(pool, teams, result, side)
            affected = public["opponent_conds"] if side == 0 else public["own"]["conds"]
            unaffected = public["own"]["conds"] if side == 0 else public["opponent_conds"]
            assert (affected["stealth_rock"], affected["spikes"]) == (rocks, layers), f"{attack}: wrong layers"
            assert not unaffected["stealth_rock"] and not unaffected["spikes"], "hazards on wrong side"
    before = next(m for m in result["sides"][1]["mons"] if m["species"] == "Venusaur")
    result, frames, log = traced(pool, teams, bring, [PASSIVE, [("switch", "Venusaur"), PROTECT]])
    after = active_mon(result, 1, 0)
    assert after["species"] == "Venusaur", "switch not executed"
    # Venusaur is grounded, neutral to Rock, no Boots or passive recovery.
    damage = before["max_hp"] // 8 + before["max_hp"] // 6
    assert before["hp"] - after["hp"] == damage, f"hazard damage expected {damage}, got {before['hp']-after['hp']}"
    enemy = view(pool, teams, result, 0)["opponent"]["active"][0]
    assert enemy["species"] == "Venusaur" and 0 < enemy["hp_fraction"] < 1
    assert "hp" not in enemy and "max_hp" not in enemy
    assert frames and any("Venusaur" in entry["text"] for entry in log)


def screen(base, *, physical):
    bring = [[3, 1, 0, 2], [5, 0, 1, 2]]
    screen_move = "Reflect" if physical else "Light Screen"
    other_screen = "Light Screen" if physical else "Reflect"
    screen_key = "reflect" if physical else "light_screen"
    edits = [(0, 3, ["Reflect", "Light Screen", "Trick Room", "Protect"], "Light Clay"),
             (1, 0, ["Dragon Pulse", "Heat Wave", "Air Slash", "Protect"], None)]
    compared = 0
    # Crits legitimately bypass screens; inspect the real hit, never force or
    # assume a roll. Require two comparable non-critical pairs at fixed seeds.
    for seed in (4242, 4243, 4244, 4245):
        damages = []
        for active in (False, True):
            pool, teams = make_pool(base, edits, bring, seed=seed)
            state = play(pool, [[(screen_move if active else other_screen,), PROTECT], PASSIVE])
            for side in (0, 1):
                public = view(pool, teams, state, side)
                conditions = public["own"]["conds"] if side == 0 else public["opponent_conds"]
                assert conditions[screen_key] == (7 if active else 0), f"{screen_move}: incorrect Light Clay timer"
            attack = [("Dragon Claw", 0), PROTECT] if physical else [PROTECT, ("Dragon Pulse", 0)]
            before = active_mon(state, 0, 0)["hp"]
            result, frames, _ = traced(pool, teams, bring, [[("Trick Room",), PROTECT], attack])
            hit = [d for f in frames for d in f["details"] if d["target"] == "p1a"
                   and d["move"] == attack[0 if physical else 1][0] and d["kind"] == "hit"]
            assert len(hit) == 1, f"{screen_move}: expected one confirmed hit"
            damage = before - active_mon(result, 0, 0)["hp"]
            assert 0 < damage == hit[0]["amount"], f"{screen_move}: actual HP mismatch"
            damages.append((damage, hit[0]["critical"]))
        if any(crit for _, crit in damages):
            continue
        plain, guarded = (hp for hp, _ in damages)
        assert .50 <= guarded/plain <= .85, f"{screen_move}: control {plain}, screened {guarded}"
        compared += 1
    assert compared >= 2, f"{screen_move}: insufficient noncritical comparisons"


def guard(base, *, quick):
    # Dedicated mechanical fixture. No move-selection inference: the
    # native trace must contain the guard and blocked hit(s).
    gallade = dict(species="Gallade", ability="Sharpness", item="Covert Cloak",
                   moves=["Wide Guard", "Quick Guard", "Swords Dance", "Protect"],
                   nature="Jolly", evs={"hp":2, "atk":32, "spe":32})
    bring = [[4, 1, 0, 2], [1, 4, 0, 2]]
    guard_move = "Quick Guard" if quick else "Wide Guard"
    key = "quick_guard" if quick else "wide_guard"
    attack = [PROTECT, ("Quick Attack", 0)] if quick else [PROTECT, ("Hyper Voice",)]
    for enabled in (False, True):
        pool, teams = make_pool(base, [], bring, replacements=[(0, 4, gallade)])
        initial = pool.inspect(0)
        actions = [[(guard_move if enabled else "Swords Dance",), PROTECT if quick else ("Fake Out", 0)], attack]
        result, frames, log = traced(pool, teams, bring, actions)
        protected_slots = (0,) if quick else (0, 1)
        for slot in protected_slots:
            hp = active_mon(initial, 0, slot)["hp"] - active_mon(result, 0, slot)["hp"]
            assert (hp == 0 if enabled else hp > 0), f"{guard_move}: slot {slot}, HP loss {hp} (enabled={enabled})"
        assert any(f["own"]["conds"].get(key) for f in frames) == enabled, f"{guard_move} public activation"
        if enabled:
            for slot in protected_slots:
                target = "p1" + "ab"[slot]
                assert any(d["kind"] == "blocked" and d["target"] == target and d["move"] == attack[1][0]
                           for f in frames for d in f["details"]), f"missing confirmed block for {target}"
            assert any(guard_move in e["text"] for e in log), "guard missing in log"
            # The native flag can remain set until next turn begins. The public
            # next-decision snapshot must already exclude it on both sides.
            assert not view(pool, teams, result, 0)["own"]["conds"][key]
            assert not view(pool, teams, result, 1)["opponent_conds"][key]
            assert not frames[-1]["own"]["conds"][key]
            result = play(pool, [PASSIVE, PASSIVE])
            assert not result["sides"][0]["conds"][key], "guard persisted into next turn"


def yawn(base):
    bring = [[4, 1, 0, 2], [0, 1, 2, 3]]
    pool, teams = make_pool(base, [(0, 4, ["Hyper Voice", "Yawn", "Quick Attack", "Protect"], None),
                                 (1, 0, ["Tailwind", "Heat Wave", "Air Slash", "Protect"], None)], bring)
    state = play(pool, [[("Yawn", 0), PROTECT], [("Tailwind",), PROTECT]])
    assert active_mon(state, 1, 0)["status"] == 0, "Yawn slept too early"
    assert "yawn" in ids(observe_view(pool, 0, teams, state)["active"][0]["effects"])
    state = play(pool, [PASSIVE, PASSIVE])
    assert active_mon(state, 1, 0)["status"] == 6, "Yawn failed to inflict sleep"
    for side in (0, 1):
        ob = observe_view(pool, side, teams, state)
        active = ob["active"][0] if side == 0 else {"effects": ob["own_effects"][0]}
        assert "yawn" not in ids(active["effects"]), "Yawn marker did not clear"
    assert observe_view(pool, 0, teams, state)["active"][0]["status"] == "sleep"


def perish_song(base):
    gengar = dict(species="Gengar", ability="Cursed Body", item="Black Sludge",
                  moves=["Perish Song", "Shadow Ball", "Sludge Bomb", "Protect"],
                  nature="Timid", evs={"hp":2, "spa":32, "spe":32})
    bring = [[0, 1, 2, 3], [0, 1, 2, 3]]
    pool, teams = make_pool(base, [], bring, replacements=[(0, 0, gengar)])
    state = play(pool, [[("Perish Song",), PROTECT], PASSIVE])

    def count(state, side, slot):
        ob = observe_view(pool, side, teams, state)
        effects = ob["active"][slot]["effects"]
        return next((e["count"] for e in effects if e["id"] == "perishsong"), None)

    assert count(state, 0, 0) == count(state, 1, 0) == 3, "initial public Perish count"
    state = play(pool, [PASSIVE, [PROTECT, ("switch", "Venusaur")]])
    assert count(state, 0, 0) == count(state, 1, 0) == 2
    assert count(state, 0, 1) is None, "Perish count transferred to new occupant"
    assert active_mon(state, 1, 1)["species"] == "Venusaur"
    state = play(pool, [PASSIVE, PASSIVE])
    assert count(state, 0, 0) == 1
    state = play(pool, [PASSIVE, PASSIVE])
    assert active_mon(state, 1, 0)["hp"] == 0, "Perish Song did not cause KO"
    assert active_mon(state, 1, 1)["hp"] > 0, "unaffected replacement fainted"


def weather_terrain(base):
    bring = [[0, 2, 1, 3], [0, 1, 2, 3]]
    edits = [(0, 0, ["Rain Dance", "Sunny Day", "Air Slash", "Protect"], None),
             (0, 2, ["Grassy Terrain", "Giga Drain", "Sludge Bomb", "Protect"], None)]
    pool, teams = make_pool(base, edits, bring)
    state = play(pool, [[("Rain Dance",), ("Grassy Terrain",)], PASSIVE])
    assert state["field"]["weather"] == "Rain" and state["field"]["terrain"] == "Grassy"
    assert state["field"]["weather_turns"] == state["field"]["terrain_turns"] == 4
    state = play(pool, [[("Sunny Day",), PROTECT], PASSIVE])
    assert state["field"]["weather"] == "Sun" and state["field"]["weather_turns"] == 4
    assert state["field"]["terrain"] == "Grassy" and state["field"]["terrain_turns"] == 3
    for side in (0, 1):
        assert view(pool, teams, state, side)["field"] == state["field"]


def public_status(pool, teams, state, side, slot, expected):
    assert observe_view(pool, 1-side, teams, state)["active"][slot]["status"] == expected
    assert "hp" not in observe_view(pool, 1-side, teams, state)["active"][slot]


def residual_orb(base, *, toxic):
    bring = [[3, 1, 0, 2], [0, 1, 2, 3]]
    item = "Toxic Orb" if toxic else "Flame Orb"
    code, status = (5, "toxic") if toxic else (1, "burn")
    pool, teams = make_pool(base, [(0, 3, base[3]["moves"], item)], bring)
    result = play(pool, [PASSIVE, PASSIVE])
    m = active_mon(result, 0, 0)
    assert m["status"] == code and m["hp"] == m["max_hp"], f"{item}: initial status/timing"
    public_status(pool, teams, result, 0, 0, status)
    hp = m["hp"]
    for stage in (1, 2):
        result = play(pool, [PASSIVE, PASSIVE])
        m = active_mon(result, 0, 0)
        expected = max(1, m["max_hp"]//16) * (stage if toxic else 1)
        assert hp-m["hp"] == expected, f"{item}: expected {expected}, actual {hp-m['hp']}"
        hp = m["hp"]
        public_status(pool, teams, result, 0, 0, status)


def poison_spikes(base):
    glimmora = dict(species="Glimmora", ability="Toxic Debris", item="Focus Sash",
                    moves=["Toxic Spikes", "Power Gem", "Sludge Bomb", "Protect"],
                    nature="Timid", evs={"hp":2,"spa":32,"spe":32})
    bring = [[2,1,0,3],[0,1,3,2]]
    pool, teams = make_pool(base, [], bring, replacements=[(0,2,glimmora)])
    state = play(pool, [[("Toxic Spikes",),PROTECT], PASSIVE])
    assert side_timers(state,1)["toxic_spikes"] == 1
    state = play(pool, [PASSIVE,[("switch","Farigiraf"),PROTECT]])
    mon = active_mon(state,1,0)
    assert mon["species"] == "Farigiraf" and mon["status"] == 4
    assert mon["max_hp"]-mon["hp"] == mon["max_hp"]//8, "regular poison residual"
    public_status(pool,teams,state,1,0,"poison")


def paralysis(base):
    raichu = dict(species="Raichu", ability="Lightning Rod", item="Covert Cloak",
                  moves=["Nuzzle","Thunderbolt","Fake Out","Protect"],
                  nature="Timid", evs={"hp":2,"spa":32,"spe":32})
    bring = [[0,1,2,3],[0,1,2,3]]
    edits=[(1,0,["Tailwind","Heat Wave","Air Slash","Protect"],None)]
    pool, teams = make_pool(base, edits, bring, replacements=[(0,0,raichu)])
    state = play(pool, [[("Nuzzle",0),PROTECT],[("Tailwind",),PROTECT]])
    assert active_mon(state,1,0)["status"] == 3
    public_status(pool,teams,state,1,0,"paralysis")


def leech_seed(base):
    bring = [[2,1,0,3],[1,0,2,3]]
    edits = [(0,2,["Leech Seed","Giga Drain","Sludge Bomb","Protect"],None),
             (1,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],"Clear Amulet")]
    # Accuracy is not forced; use fixed seeds and require a real successful application.
    for seed in (4242,4243,4244,4245):
        pool, teams = make_pool(base,edits,bring,seed=seed)
        initial=pool.inspect(0)
        state=play(pool,[[("Leech Seed",0),PROTECT],[("Bulk Up",),PROTECT]])
        target=active_mon(state,1,0)
        old=active_mon(initial,1,0)
        if old["hp"]==target["hp"]:
            continue
        assert old["hp"]-target["hp"]==old["max_hp"]//8
        assert "leechseed" in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])
        assert "leechseed" in ids(observe_view(pool,1,teams,state)["own_effects"][0])
        seeded_hp = target["hp"]
        # Charizard occupies the partner slot; Farigiraf is a legal non-Grass
        # reserve. A real switch must clear the marker and residual damage.
        state=play(pool,[PASSIVE,[("switch","Farigiraf"),PROTECT]])
        incoming=active_mon(state,1,0)
        assert incoming["species"]=="Farigiraf" and incoming["hp"]==incoming["max_hp"]
        assert "leechseed" not in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])
        assert "leechseed" not in ids(observe_view(pool,1,teams,state)["own_effects"][0])
        # Verify that the original seeded occupant also loses the effect, not
        # just that the replacement is clean. It must not take another tick.
        state=play(pool,[PASSIVE,[("switch","Incineroar"),PROTECT]])
        returned=active_mon(state,1,0)
        assert returned["species"]=="Incineroar" and returned["hp"]==seeded_hp
        assert "leechseed" not in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])
        assert "leechseed" not in ids(observe_view(pool,1,teams,state)["own_effects"][0])
        return
    raise AssertionError("no successful Leech Seed in fixed seed set")


def move_restriction(base, *, encore):
    bring=[[0,1,2,3],[3,0,1,2]]
    move="Encore" if encore else "Disable"
    pool,teams=make_pool(base,[(0,0,[move,"Heat Wave","Air Slash","Protect"],None),
                                 (1,3,base[3]["moves"],"Leftovers")],bring)
    play(pool,[PASSIVE,[("Hyper Voice",),PROTECT]])
    state=play(pool,[[(move,0),PROTECT],[("Trick Room",) if encore else ("Hyper Voice",),PROTECT]])
    assert move.lower() in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])
    allowed=masks(pool)[0][1][0]
    moves=list(active_mon(state,1,0)["moves"])
    def legal(m):
        return bool(allowed & (15 << (4*moves.index(m))))
    assert legal("Hyper Voice")==encore
    if encore:
        assert not legal("Protect") and state["field"]["trick_room"]==0
    else:
        assert legal("Protect")


def confusion(base):
    bring=[[3,1,0,2],[0,1,2,3]]
    pool,teams=make_pool(base,[(0,3,["Confuse Ray","Hyper Voice","Trick Room","Protect"],None),
                                 (1,0,["Tailwind","Heat Wave","Air Slash","Protect"],None)],bring)
    state=play(pool,[[("Confuse Ray",0),PROTECT],[("Tailwind",),PROTECT]])
    assert "confusion" in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])
    state=play(pool,[PASSIVE,[("switch","Venusaur"),PROTECT]])
    assert "confusion" not in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])


def focus_sash(base):
    bring=[[0,1,2,3],[2,1,0,3]]
    edits=[(0,0,["Sunny Day","Fire Pledge","Air Slash","Protect"],None),
           (1,2,["Growth","Giga Drain","Sludge Bomb","Protect"],None)]
    for item in ("Clear Amulet","Focus Sash"):
        pool,teams=make_pool(base,edits+[(1,2,edits[1][2],item)],bring)
        play(pool,[[("Sunny Day",),PROTECT],PASSIVE])
        state,frames,log=traced(pool,teams,bring,[[("Fire Pledge",0),PROTECT],[("Growth",),PROTECT]])
        m=active_mon(state,1,0)
        if item=="Focus Sash":
            assert m["hp"]==1 and not m["item"]
            assert observe_view(pool,0,teams,state)["active"][0]["item"]==""
            assert any("Focus Sash retirado" in e["text"] for e in log)
        else:
            assert m["hp"]==0, "without Focus Sash the hit must KO"


def sitrus_berry(base):
    bring=[[0,1,2,3],[0,1,2,3]]
    mon=dict(species="Azumarill",ability="Huge Power",item="Sitrus Berry",
             moves=["Belly Drum","Aqua Jet","Play Rough","Protect"],nature="Adamant",
             evs={"hp":0,"atk":32,"def":2})
    # Sitrus triggers at <= half; explicitly choose an even native HP fixture.
    for points in range(4):
        mon["evs"]["hp"]=points
        pool,teams=make_pool(base,[],bring,replacements=[(0,0,mon)])
        hp=active_mon(pool.inspect(0),0,0)["max_hp"]
        if hp%2==0:
            break
    else:
        raise AssertionError("no even HP fixture for Sitrus")
    state,frames,log=traced(pool,teams,bring,[[("Belly Drum",),PROTECT],PASSIVE],perspective=1)
    m=active_mon(state,0,0)
    assert m["hp"]==hp//2+hp//4 and m["boosts"][0]==6 and m["item"]==""
    assert observe_view(pool,1,teams,state)["active"][0]["item"]==""
    assert any("Sitrus Berry retirado" in e["text"] for e in log)


def passive_items(base, *, life_orb):
    bring=[[0,1,2,3],[1,0,2,3]]
    moves=["Dragon Pulse","Substitute","Air Slash","Protect"]
    edits=[(0,0,moves,None),(1,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],None)]
    for active in (False,True):
        item=("Life Orb" if life_orb else "Leftovers") if active else "Clear Amulet"
        # The default Garchomp may already hold Clear Amulet; it isn't brought.
        pool,teams=make_pool(base,edits+[(0,0,moves,item)],bring)
        hp=active_mon(pool.inspect(0),0,0)["max_hp"]
        state=play(pool,[[("Dragon Pulse",0) if life_orb else ("Substitute",),PROTECT],[("Bulk Up",),PROTECT]])
        expected=hp-(hp//10 if active else 0) if life_orb else hp-hp//4+(hp//16 if active else 0)
        assert active_mon(state,0,0)["hp"]==expected, f"{item}: expected HP {expected}"
        if life_orb:
            assert active_mon(state,1,0)["hp"]<active_mon(state,1,0)["max_hp"]


def fake_out_prevention(base, *, armor_tail):
    bring=[[1,0,2,3],[0,3,1,2]]
    for enabled in (False,True):
        farigiraf=deepcopy(base[3])
        farigiraf["ability"]="Armor Tail" if armor_tail and enabled else "Cud Chew"
        item="Covert Cloak" if not armor_tail and enabled else "Charizardite Y"
        pool,teams=make_pool(base,[(1,0,["Tailwind","Heat Wave","Air Slash","Protect"],item)],bring,
                             replacements=[(1,3,farigiraf)])
        state,frames,_=traced(pool,teams,bring,[[("Fake Out",0),PROTECT],[("Tailwind",),PROTECT]])
        assert bool(side_timers(state,1)["tailwind"])==enabled
        flinch=any(d["kind"]=="flinch" and d["target"]=="p2a" for f in frames for d in f["details"])
        assert flinch != enabled
        if armor_tail and enabled:
            assert active_mon(state,1,0)["hp"]==active_mon(state,1,0)["max_hp"]
            assert any(d["kind"]=="blocked" and d["target"]=="p2a" and d["move"]=="Fake Out"
                       for f in frames for d in f["details"]), "missing confirmed priority block"
        else:
            assert active_mon(state,1,0)["hp"]<active_mon(state,1,0)["max_hp"]


def intimidate(base):
    bring=[[5,0,1,2],[1,0,2,3]]
    for protected in (False,True):
        pool,teams=make_pool(base,[(0,5,base[5]["moves"],"Clear Amulet" if protected else "Life Orb")],bring)
        state=pool.inspect(0)
        expected=0 if protected else -1
        assert active_mon(state,0,0)["boosts"][0]==expected
        assert observe_view(pool,1,teams,state)["active"][0]["boosts"][0]==expected


def freeze(base):
    vaporeon=dict(species="Vaporeon",ability="Water Absorb",item="Covert Cloak",
                  moves=["Ice Beam","Surf","Protect","Helping Hand"],nature="Modest",
                  evs={"hp":32,"spa":32,"def":2})
    bring=[[0,1,2,3],[0,1,2,3]]
    # Freeze is a random secondary: bounded fixed seeds, never inject status.
    for seed in range(4242,4290):
        pool,teams=make_pool(base,[(1,0,["Tailwind","Heat Wave","Air Slash","Protect"],None)],
                             bring,seed=seed,replacements=[(0,0,vaporeon)])
        state=play(pool,[[("Ice Beam",0),PROTECT],[("Tailwind",),PROTECT]])
        if active_mon(state,1,0)["status"]==2:
            public_status(pool,teams,state,1,0,"freeze")
            return
    raise AssertionError("no native freeze in bounded seeds")


def choice_scarf(base):
    bring=[[0,1,2,3],[0,1,2,3]]
    moves=["Dragon Pulse","Heat Wave","Air Slash","Protect"]
    fast=deepcopy(base[0]);fast["nature"]="Timid";fast["moves"]=moves
    for scarf in (False,True):
        pool,teams=make_pool(base,[(0,0,moves,"Choice Scarf" if scarf else "Charizardite Y")],
                             bring,replacements=[(1,0,fast)])
        state,frames,_=traced(pool,teams,bring,[[("Dragon Pulse",0),PROTECT],[("Dragon Pulse",0),PROTECT]])
        order=[e["slot"] for f in frames for e in f["events"]
               if e["kind"]=="move" and e["move"]=="Dragon Pulse"]
        assert order==(["p1a","p2a"] if scarf else ["p2a","p1a"]), f"Choice Scarf: actual order {order}"
        legal=masks(pool)[0][0][0]
        assert bool(legal & (15<<12))!=scarf, "Choice Scarf lock mask"
        # Do not disclose private choice lock counters or future selected move.
        visible=observe_view(pool,1,teams,state)["active"][0]
        assert "choicelocked" not in ids(visible["effects"])


def lightning_rod(base):
    raichu=dict(species="Raichu",ability="Static",item="Covert Cloak",
                moves=["Thunderbolt","Fake Out","Nuzzle","Protect"],nature="Timid",
                evs={"hp":2,"spa":32,"spe":32})
    bring=[[0,1,2,3],[0,1,2,3]]
    for enabled in (False,True):
        redirect=deepcopy(raichu)
        redirect["ability"]="Lightning Rod" if enabled else "Static"
        redirect["moves"]=["Agility","Thunderbolt","Nuzzle","Protect"]
        pool,teams=make_pool(base,[(1,0,["Tailwind","Heat Wave","Air Slash","Protect"],None)],
                             bring,replacements=[(0,0,raichu),(1,1,redirect)])
        state,frames,_=traced(pool,teams,bring,[[("Thunderbolt",0),PROTECT],[("Tailwind",),("Agility",)]])
        d=details_for(frames,"Thunderbolt")
        assert len(d)==1 and d[0]["target"]==("p2b" if enabled else "p2a")
        if enabled: assert d[0]["kind"]=="immune" and d[0]["cause"]=="Lightning Rod"
        target=active_mon(state,1,0);redirector=active_mon(state,1,1)
        assert (target["hp"]==target["max_hp"])==enabled
        assert redirector["boosts"][2]==int(enabled)
        assert observe_view(pool,0,teams,state)["active"][1]["boosts"][2]==int(enabled)


def burn_damage(base):
    bring=[[5,0,1,2],[3,0,1,2]]
    compared=0
    for seed in (4242,4243,4244,4245):
        damages=[]
        for burned in (False,True):
            pool,teams=make_pool(base,[(0,5,base[5]["moves"],"Flame Orb" if burned else "Clear Amulet"),
                                         (1,3,base[3]["moves"],"Leftovers")],bring,seed=seed)
            state=play(pool,[PASSIVE,PASSIVE])
            assert active_mon(state,0,0)["status"]==int(burned)
            state,frames,_=traced(pool,teams,bring,[[("Dragon Claw",0),PROTECT],[("Trick Room",),PROTECT]])
            hit=[d for f in frames for d in f["details"]
                 if d["kind"]=="hit" and d["move"]=="Dragon Claw" and d["target"]=="p2a"]
            assert len(hit)==1
            damages.append((hit[0]["percent"],hit[0]["critical"]))
        if any(critical for _,critical in damages):
            continue
        plain,burned=(value for value,_ in damages)
        assert plain>0 and .38<=burned/plain<=.64, f"burned damage {burned}, control {plain}"
        compared+=1
    assert compared>=2,"insufficient noncritical burn comparisons"



def details_for(frames, move):
    return [d for f in frames for d in f["details"] if d["move"] == move]


def redirect(base, *, powder=False, bypass=False):
    # With no redirection, the selected target is hit. With redirection,
    # verify the actual recipient, not the selected action's target.
    bring=[[2,0,1,3],[0,1,2,3]] if bypass else [[0,2,1,3],[0,1,2,3]]
    redirector=dict(species="Amoonguss" if powder else "Clefairy",
                    ability="Regenerator" if powder else "Friend Guard",
                    item="Covert Cloak",nature="Bold",evs={"hp":32,"def":32,"spd":2},
                    moves=["Rage Powder" if powder else "Follow Me",
                           "Growth" if powder else "Calm Mind","Protect","Substitute"])
    # Clefairy is Fairy: Dragon Pulse redirected to it is immune, not a hit.
    # Follow Me's ordinary damage control must use a non-immune attack.
    # Retain Dragon Pulse as a second control: redirection before immunity.
    moves = ("Sludge Bomb",) if bypass else ("Dragon Pulse",) if powder else ("Fire Pledge","Dragon Pulse")
    for move in moves:
        for enabled in (False,True):
            pool,teams=make_pool(base,[(0,0,["Dragon Pulse","Heat Wave" if powder else "Fire Pledge","Air Slash","Protect"],None),
                                      (1,0,["Tailwind","Heat Wave","Air Slash","Protect"],None)],
                                 bring,replacements=[(1,1,redirector)])
            state,frames,_=traced(pool,teams,bring,[[(move,0),PROTECT],
                            [("Tailwind",),(redirector["moves"][0 if enabled else 1],)]])
            redirected=enabled and not bypass
            immune=redirected and not powder and move=="Dragon Pulse"
            target_slot=1 if redirected else 0
            expected=("p2b" if redirected else "p2a", "immune" if immune else "hit")
            outcomes=details_for(frames,move)
            actual=[(d["target"],d["kind"]) for d in outcomes]
            assert actual==[expected], f"{redirector['species']} {move} enabled={enabled}: expected {expected}, got {actual}"
            recipient=active_mon(state,1,target_slot)
            other=active_mon(state,1,1-target_slot)
            assert other["hp"]==other["max_hp"], "unselected recipient lost HP"
            assert (recipient["hp"]==recipient["max_hp"])==immune, (
                f"{move}: redirected HP change inconsistent with {expected[1]}")


def flash_fire(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    for enabled in (False,True):
        arcanine=dict(species="Arcanine",ability="Flash Fire" if enabled else "Intimidate",
                      item="Covert Cloak",nature="Careful",evs={"hp":32,"spd":32,"atk":2},
                      moves=["Howl","Flare Blitz","Extreme Speed","Protect"])
        pool,teams=make_pool(base,[(0,0,["Fire Pledge","Heat Wave","Air Slash","Protect"],None)],
                             bring,replacements=[(1,0,arcanine)])
        state,frames,log=traced(pool,teams,bring,[ [("Fire Pledge",0),PROTECT],[("Howl",),PROTECT] ])
        m=active_mon(state,1,0)
        assert (m["hp"]==m["max_hp"])==enabled
        d=details_for(frames,"Fire Pledge")
        assert len(d)==1 and d[0]["kind"]==("immune" if enabled else "hit")
        for side in (0,1):
            v=observe_view(pool,side,teams,state)
            effects=v["active"][0]["effects"] if side==0 else v["own_effects"][0]
            assert ("flashfire" in ids(effects))==enabled
        if enabled:
            assert d[0]["cause"]=="Flash Fire" and any("Flash Fire" in x["text"] for x in log)


def water_absorb(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    attacker=dict(species="Milotic",ability="Competitive",item="Covert Cloak",
                  nature="Modest",evs={"hp":32,"spa":32,"spd":2},
                  moves=["Dragon Pulse","Water Pulse","Recover","Protect"])
    for enabled in (False,True):
        target=dict(species="Vaporeon",ability="Water Absorb" if enabled else "Hydration",
                    item="Covert Cloak",nature="Calm",evs={"hp":32,"spd":32,"def":2},
                    moves=["Acid Armor","Water Pulse","Helping Hand","Protect"])
        pool,teams=make_pool(base,[],bring,replacements=[(0,0,attacker),(1,0,target)])
        state=play(pool,[[("Dragon Pulse",0),PROTECT],[("Acid Armor",),PROTECT]])
        hp=active_mon(state,1,0)["hp"]
        state,frames,_=traced(pool,teams,bring,[[("Water Pulse",0),PROTECT],[("Acid Armor",),PROTECT]])
        m=active_mon(state,1,0)
        d=details_for(frames,"Water Pulse")
        assert len(d)==1
        if enabled:
            assert m["hp"]==min(m["max_hp"],hp+m["max_hp"]//4)
            assert d[0]["kind"]=="immune" and d[0]["cause"]=="Water Absorb"
        else:
            assert m["hp"]<hp and d[0]["kind"]=="hit"


def sap_sipper(base):
    bring=[[2,0,1,3],[0,2,1,3]]
    for enabled in (False,True):
        target=dict(species="Azumarill",ability="Sap Sipper" if enabled else "Huge Power",
                    item="Covert Cloak",nature="Careful",evs={"hp":32,"spd":32,"def":2},
                    moves=["Defense Curl","Aqua Jet","Play Rough","Protect"])
        pool,teams=make_pool(base,[],bring,replacements=[(1,0,target)])
        state,frames,_=traced(pool,teams,bring,[[("Giga Drain",0),PROTECT],[("Defense Curl",),PROTECT]])
        m=active_mon(state,1,0)
        assert (m["hp"]==m["max_hp"])==enabled and m["boosts"][0]==int(enabled)
        d=details_for(frames,"Giga Drain")
        assert len(d)==1 and d[0]["kind"]==("immune" if enabled else "hit")
        if enabled: assert d[0]["cause"]=="Sap Sipper"


def levitate(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    rotom=dict(species="Rotom-Wash",ability="Levitate",item="Covert Cloak",
               nature="Bold",evs={"hp":32,"def":32,"spd":2},
               moves=["Nasty Plot","Hydro Pump","Thunderbolt","Protect"])
    for breaker in (False,True):
        excadrill=dict(species="Excadrill",ability="Mold Breaker" if breaker else "Sand Rush",
                       item="Covert Cloak",nature="Jolly",evs={"hp":2,"atk":32,"spe":32},
                       moves=["Earthquake","Iron Head","Swords Dance","Protect"])
        pool,teams=make_pool(base,[],bring,replacements=[(0,0,excadrill),(1,0,rotom)])
        state,frames,_=traced(pool,teams,bring,[[("Earthquake",),PROTECT],[("Nasty Plot",),PROTECT]])
        m=active_mon(state,1,0)
        assert (m["hp"]<m["max_hp"])==breaker
        d=[d for d in details_for(frames,"Earthquake") if d["target"]=="p2a"]
        assert len(d)==1 and d[0]["kind"]==("hit" if breaker else "immune")


def reset_boosts(base, *, haze):
    bring=[[0,2,1,3],[3,0,1,2]]
    resetter=dict(species="Milotic" if haze else "Amoonguss",
                  ability="Competitive" if haze else "Regenerator",item="Covert Cloak",
                  nature="Bold",evs={"hp":32,"def":32,"spd":2},
                  moves=["Haze" if haze else "Clear Smog","Substitute","Protect","Recover" if haze else "Spore"])
    pool,teams=make_pool(base,[(0,2,["Growth","Giga Drain","Sludge Bomb","Protect"],None),
                                (1,3,["Nasty Plot","Twin Beam","Trick Room","Protect"],None),
                                (1,0,["Swords Dance","Heat Wave","Air Slash","Protect"],None)],
                         bring,replacements=[(0,0,resetter)])
    state=play(pool,[[PROTECT,("Growth",)],[("Nasty Plot",),("Swords Dance",)]])
    assert active_mon(state,0,1)["boosts"][2]>0 and active_mon(state,1,0)["boosts"][2]>0
    state=play(pool,[[("Haze",) if haze else ("Clear Smog",0),PROTECT],
                     [PROTECT if haze else ("Trick Room",),PROTECT]])
    assert not any(active_mon(state,1,0)["boosts"])
    assert bool(any(active_mon(state,1,1)["boosts"]))!=haze
    assert bool(any(active_mon(state,0,1)["boosts"]))!=haze
    assert not any(observe_view(pool,0,teams,state)["active"][0]["boosts"])


def brick_break(base):
    bring=[[1,2,0,3],[3,4,0,2]]
    pool,teams=make_pool(base,[(0,1,["Brick Break","Flare Blitz","Fake Out","Protect"],None),
                                (1,3,["Reflect","Trick Room","Twin Beam","Protect"],"Light Clay"),
                                (1,4,["Light Screen","Hyper Voice","Moonblast","Protect"],None)],bring)
    state=play(pool,[PASSIVE,[("Reflect",),("Light Screen",)]])
    assert side_timers(state,1)["reflect"]>0 and side_timers(state,1)["light_screen"]>0
    state,frames,_=traced(pool,teams,bring,[[("Brick Break",0),PROTECT],[("Trick Room",),PROTECT]])
    assert side_timers(state,1)["reflect"]==side_timers(state,1)["light_screen"]==0
    assert any(d["kind"]=="hit" for d in details_for(frames,"Brick Break"))
    for side in (0,1):
        public=view(pool,teams,state,side)
        cond=public["opponent_conds"] if side==0 else public["own"]["conds"]
        assert cond["reflect"]==cond["light_screen"]==0


def item_exchange(base, *, move):
    bring=[[0,2,1,3],[3,0,1,2]]
    attacker=dict(species="Rotom-Wash" if move=="Trick" else "Whimsicott",
                  ability="Levitate" if move=="Trick" else "Infiltrator",
                  item="Choice Scarf",nature="Timid",evs={"hp":32,"spe":32,"spd":2},
                  moves=[move,"Protect","Substitute","Thunderbolt" if move=="Trick" else "Moonblast"])
    pool,teams=make_pool(base,[(1,3,base[3]["moves"],"Mental Herb")],bring,
                         replacements=[(0,0,attacker)])
    state,frames,log=traced(pool,teams,bring,[[(move,0),PROTECT],[("Trick Room",),PROTECT]])
    assert active_mon(state,0,0)["item"]=="Mental Herb"
    assert active_mon(state,1,0)["item"]=="Choice Scarf"
    assert observe_view(pool,0,teams,state)["active"][0]["item"]=="Choice Scarf"
    assert any("Choice Scarf" in e["text"] for e in log)


def knock_off(base):
    bring=[[1,2,0,3],[1,2,0,3]]
    pool,teams=make_pool(base,[(0,1,["Knock Off","Flare Blitz","Fake Out","Protect"],None),
                                (1,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],"Covert Cloak")],bring)
    state,frames,log=traced(pool,teams,bring,[[("Knock Off",0),PROTECT],[("Bulk Up",),PROTECT]])
    assert active_mon(state,1,0)["item"]==""
    assert observe_view(pool,0,teams,state)["active"][0]["item"]==""
    assert any("Covert Cloak retirado" in e["text"] for e in log)


def multi_hit(base, *, dice):
    bring=[[0,2,1,3],[1,2,0,3]]
    attacker=dict(species="Cloyster",ability="Shell Armor" if dice else "Skill Link",
                  item="Loaded Dice" if dice else "Clear Amulet",nature="Jolly",
                  evs={"hp":2,"atk":32,"spe":32},moves=["Icicle Spear","Shell Smash","Protect","Rock Blast"])
    pool,teams=make_pool(base,[(1,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],"Clear Amulet")],
                         bring,replacements=[(0,0,attacker)])
    before=active_mon(pool.inspect(0),1,0)["hp"]
    state,frames,_=traced(pool,teams,bring,[[("Icicle Spear",0),PROTECT],[("Bulk Up",),PROTECT]],perspective=1)
    hits=[d for d in details_for(frames,"Icicle Spear") if d["kind"]=="hit"]
    assert len(hits) in ((4,5) if dice else (5,))
    assert all(d["target"]=="p1a" and d["amount"]>0 for d in hits)
    assert sum(d["amount"] for d in hits)==before-active_mon(state,1,0)["hp"]


def weather_damage(base):
    bring=[[0,2,1,3],[1,2,0,3]]
    comparisons=0
    for seed in (4242,4243,4244,4245):
        damage=[]
        for weather in ("Rain Dance","Sunny Day"):
            pool,teams=make_pool(base,[(0,0,["Rain Dance","Sunny Day","Fire Pledge","Protect"],None),
                                         (1,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],"Clear Amulet")],
                                 bring,seed=seed)
            play(pool,[[(weather,),PROTECT],PASSIVE])
            state,frames,_=traced(pool,teams,bring,[[("Fire Pledge",0),PROTECT],[("Bulk Up",),PROTECT]])
            d=details_for(frames,"Fire Pledge")
            assert len(d)==1 and d[0]["kind"]=="hit"
            damage.append(d[0])
        if any(d["critical"] for d in damage): continue
        assert damage[1]["percent"]>damage[0]["percent"]*2
        comparisons+=1
    assert comparisons>=2



def storm_drain(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    attacker=dict(species="Milotic",ability="Competitive",item="Covert Cloak",
                  nature="Modest",evs={"hp":32,"spa":32,"spd":2},
                  moves=["Water Pulse","Dragon Pulse","Recover","Protect"])
    for enabled in (False,True):
        gastrodon=dict(species="Gastrodon",ability="Storm Drain" if enabled else "Sticky Hold",
                       item="Covert Cloak",nature="Calm",evs={"hp":32,"spd":32,"def":2},
                       moves=["Amnesia","Earth Power","Recover","Protect"])
        pool,teams=make_pool(base,[(1,0,["Tailwind","Heat Wave","Air Slash","Protect"],None)],
                             bring,replacements=[(0,0,attacker),(1,2,gastrodon)])
        state,frames,_=traced(pool,teams,bring,[[("Water Pulse",0),PROTECT],[("Tailwind",),("Amnesia",)]])
        target=active_mon(state,1,0);redirector=active_mon(state,1,1)
        assert (target["hp"]==target["max_hp"])==enabled
        assert redirector["boosts"][2]==int(enabled)
        d=details_for(frames,"Water Pulse")
        assert len(d)==1 and d[0]["target"]==("p2b" if enabled else "p2a")
        if enabled: assert d[0]["kind"]=="immune" and d[0]["cause"]=="Storm Drain"


def contact_punishment(base):
    bring=[[0,2,1,3],[5,2,0,1]]
    losses=[]
    for helmet in (False,True):
        pool,teams=make_pool(base,[(0,0,["Dragon Claw","Heat Wave","Air Slash","Protect"],"Clear Amulet"),
                                    (1,5,["Swords Dance","Rock Slide","Earthquake","Protect"],
                                     "Rocky Helmet" if helmet else "Clear Amulet")],bring)
        before=active_mon(pool.inspect(0),0,0)
        state,frames,_=traced(pool,teams,bring,[[("Dragon Claw",0),PROTECT],[("Swords Dance",),PROTECT]])
        loss=before["hp"]-active_mon(state,0,0)["hp"]
        losses.append(loss)
        assert any(d["kind"]=="hit" for d in details_for(frames,"Dragon Claw"))
        assert loss>=before["max_hp"]//8
    assert losses[1]>losses[0], "Rocky Helmet must add actual contact damage"


def unburden(base):
    bring=[[0,2,1,3],[5,0,1,2]]
    for enabled in (False,True):
        hawlucha=dict(species="Hawlucha",ability="Unburden" if enabled else "Limber",
                      item="White Herb",nature="Jolly",evs={"hp":2,"atk":32,"spe":32},
                      moves=["Close Combat","Aerial Ace","Swords Dance","Protect"])
        pool,teams=make_pool(base,[(1,5,base[5]["moves"],"Choice Scarf"),
                                    (1,0,["Swords Dance","Heat Wave","Air Slash","Protect"],None)],
                             bring,replacements=[(0,0,hawlucha)])
        state=play(pool,[[("Close Combat",1),PROTECT],[("Dragon Claw",1),("Swords Dance",)]])
        m=active_mon(state,0,0)
        assert not m["item"] and m["boosts"][1]==m["boosts"][3]==0
        state,frames,_=traced(pool,teams,bring,[[("Aerial Ace",1),PROTECT],[("Dragon Claw",1),("Swords Dance",)]])
        order=[e["slot"] for f in frames for e in f["events"] if e["kind"]=="move"
               and e["move"] in ("Dragon Claw","Aerial Ace")]
        assert order==(["p1a","p2a"] if enabled else ["p2a","p1a"]), f"Unburden speed order: {order}"



def rotom_fixture(item="Covert Cloak"):
    return dict(species="Rotom-Wash",ability="Levitate",item=item,nature="Bold",
                evs={"hp":32,"def":32,"spd":2},
                moves=["Nasty Plot","Hydro Pump","Thunderbolt","Protect"])


def confirmed_effect(pool, teams, state, side, slot, name):
    assert name in ids(observe_view(pool,side,teams,state)["own_effects"][slot])
    assert name in ids(observe_view(pool,1-side,teams,state)["active"][slot]["effects"])


def suppression(base, *, shield=False):
    bring=[[2,5,0,1],[0,2,1,3]]
    pool,teams=make_pool(base,[(0,2,["Gastro Acid","Giga Drain","Sludge Bomb","Protect"],None)],
                         bring,replacements=[(1,0,rotom_fixture("Ability Shield" if shield else "Covert Cloak"))])
    state=play(pool,[[("Gastro Acid",0),PROTECT],[("Nasty Plot",),PROTECT]])
    target=active_mon(state,1,0)
    assert target["ability"]==("Levitate" if shield else "")
    if not shield:
        confirmed_effect(pool,teams,state,1,0,"gastroacid")
    else:
        assert "gastroacid" not in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])
    hp=target["hp"]
    state,frames,_=traced(pool,teams,bring,[[PROTECT,("Earthquake",)],[("Nasty Plot",),PROTECT]])
    d=[d for d in details_for(frames,"Earthquake") if d["target"]=="p2a"]
    assert len(d)==1 and d[0]["kind"]==("immune" if shield else "hit")
    assert (active_mon(state,1,0)["hp"]==hp)==shield
    if not shield:
        state=play(pool,[PASSIVE,[("switch","Farigiraf"),PROTECT]])
        state=play(pool,[PASSIVE,[("switch","Rotom-Wash"),PROTECT]])
        assert active_mon(state,1,0)["ability"]=="Levitate"
        assert "gastroacid" not in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])


def worry_seed(base):
    bring=[[2,5,0,1],[0,2,1,3]]
    pool,teams=make_pool(base,[(0,2,["Worry Seed","Giga Drain","Sludge Bomb","Protect"],None)],
                         bring,replacements=[(1,0,rotom_fixture())])
    state=play(pool,[[("Worry Seed",0),PROTECT],[("Nasty Plot",),PROTECT]])
    assert active_mon(state,1,0)["ability"]=="Insomnia"
    assert observe_view(pool,0,teams,state)["active"][0]["ability"]=="Insomnia"
    state,frames,_=traced(pool,teams,bring,[[PROTECT,("Earthquake",)],[("Nasty Plot",),PROTECT]])
    assert any(d["kind"]=="hit" and d["target"]=="p2a" for d in details_for(frames,"Earthquake"))
    state=play(pool,[PASSIVE,[("switch","Farigiraf"),PROTECT]])
    state=play(pool,[PASSIVE,[("switch","Rotom-Wash"),PROTECT]])
    assert active_mon(state,1,0)["ability"]=="Levitate"


def skill_swap(base):
    bring=[[3,2,1,0],[0,2,1,3]]
    pool,teams=make_pool(base,[(0,3,["Skill Swap","Trick Room","Twin Beam","Protect"],None)],bring,
                         replacements=[(1,0,rotom_fixture())])
    state,frames,log=traced(pool,teams,bring,[[("Skill Swap",0),PROTECT],[("Nasty Plot",),PROTECT]])
    assert active_mon(state,0,0)["ability"]=="Levitate"
    assert active_mon(state,1,0)["ability"]=="Armor Tail"
    assert observe_view(pool,0,teams,state)["active"][0]["ability"]=="Armor Tail"
    assert observe_view(pool,1,teams,state)["active"][0]["ability"]=="Levitate"
    assert any("habilidad Levitate" in e["text"] for e in log)
    assert any("habilidad Armor Tail" in e["text"] for e in log)


def neutralizing_gas(base):
    bring=[[5,0,1,2],[0,2,1,3]]
    weezing=dict(species="Weezing",ability="Neutralizing Gas",item="Covert Cloak",
                 nature="Bold",evs={"hp":32,"def":32,"spd":2},moves=["Sludge Bomb","Will-O-Wisp","Haze","Protect"])
    pool,teams=make_pool(base,[],bring,replacements=[(0,0,weezing),(1,0,rotom_fixture())])
    initial=pool.inspect(0)
    assert active_mon(initial,1,0)["ability"]==""
    confirmed_effect(pool,teams,initial,0,1,"neutralizinggas")
    confirmed_effect(pool,teams,initial,1,0,"abilitysuppressed")
    state,frames,_=traced(pool,teams,bring,[[("Earthquake",),PROTECT],[("Nasty Plot",),PROTECT]])
    assert any(d["kind"]=="hit" and d["target"]=="p2a" for d in details_for(frames,"Earthquake"))
    state,frames,_=traced(pool,teams,bring,[[("Earthquake",),("switch","Venusaur")],[("Nasty Plot",),PROTECT]])
    assert active_mon(state,1,0)["ability"]=="Levitate"
    assert "abilitysuppressed" not in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])
    assert any(d["kind"]=="immune" and d["target"]=="p2a" for d in details_for(frames,"Earthquake"))


def gravity(base):
    bring=[[5,3,0,2],[0,2,1,3]]
    pool,teams=make_pool(base,[(0,3,["Gravity","Trick Room","Twin Beam","Protect"],None)],bring,
                         replacements=[(1,0,rotom_fixture())])
    state,frames,_=traced(pool,teams,bring,[[("Earthquake",),PROTECT],[("Nasty Plot",),PROTECT]])
    assert any(d["kind"]=="immune" and d["target"]=="p2a" for d in details_for(frames,"Earthquake"))
    state=play(pool,[[PROTECT,("Gravity",)],PASSIVE])
    assert state["field"]["gravity"]>0
    assert view(pool,teams,state,1)["field"]["gravity"]>0
    state,frames,_=traced(pool,teams,bring,[[("Earthquake",),PROTECT],[("Nasty Plot",),PROTECT]])
    assert any(d["kind"]=="hit" and d["target"]=="p2a" for d in details_for(frames,"Earthquake"))


def magic_room(base):
    bring=[[0,3,1,2],[0,2,1,3]]
    for enabled in (False,True):
        pool,teams=make_pool(base,[(0,0,["Substitute","Heat Wave","Air Slash","Protect"],"Leftovers"),
                                    (0,3,["Magic Room","Reflect","Twin Beam","Protect"],None)],bring)
        state=play(pool,[[PROTECT,("Magic Room" if enabled else "Reflect",)],PASSIVE])
        assert bool(state["field"]["magic_room"])==enabled
        initial=active_mon(state,0,0)
        state=play(pool,[[("Substitute",),PROTECT],PASSIVE])
        m=active_mon(state,0,0)
        assert m["item"]=="Leftovers"
        assert m["hp"]==initial["max_hp"]-initial["max_hp"]//4+(0 if enabled else initial["max_hp"]//16)


def psychic_terrain(base):
    indeedee=dict(species="Indeedee",ability="Psychic Surge",item="Covert Cloak",
                  nature="Calm",evs={"hp":32,"spd":32,"def":2},moves=["Psychic","Helping Hand","Calm Mind","Protect"])
    for grounded in (False,True):
        bring=[[1,0,2,3],[2,0,1,3]] if grounded else [[1,0,2,3],[0,2,1,3]]
        pool,teams=make_pool(base,[(1,0,["Tailwind","Heat Wave","Air Slash","Protect"],None),
                                  (1,2,["Growth","Giga Drain","Sludge Bomb","Protect"],None)],bring,
                             replacements=[(0,0,indeedee)])
        assert pool.inspect(0)["field"]["terrain"]=="Psychic"
        state,frames,_=traced(pool,teams,bring,[[("Fake Out",0),PROTECT],[("Growth" if grounded else "Tailwind",),PROTECT]])
        d=details_for(frames,"Fake Out")
        assert len(d)==1 and d[0]["kind"]==("blocked" if grounded else "hit")
        target=active_mon(state,1,0)
        assert (target["hp"]==target["max_hp"])==grounded


def terrain_status(base, *, misty):
    user=dict(species="Raichu" if misty else "Amoonguss",ability="Static" if misty else "Regenerator",
              item="Covert Cloak",nature="Jolly" if misty else "Bold",evs={"hp":32,"spe":32,"spd":2},
              moves=["Nuzzle" if misty else "Spore","Protect","Substitute","Thunderbolt" if misty else "Giga Drain"])
    for grounded in (False,True):
        bring=[[0,3,1,2],[3,2,0,1]] if grounded else [[0,3,1,2],[0,2,1,3]]
        terrain="Misty Terrain" if misty else "Electric Terrain"
        pool,teams=make_pool(base,[(0,3,[terrain,"Twin Beam","Trick Room","Protect"],None),
                                    (1,0,["Tailwind","Heat Wave","Air Slash","Protect"],None)],bring,
                             replacements=[(0,0,user)])
        state=play(pool,[[PROTECT,(terrain,)],PASSIVE])
        assert state["field"]["terrain"]==("Misty" if misty else "Electric")
        state=play(pool,[[("Nuzzle" if misty else "Spore",0),PROTECT],
                         [("Trick Room" if grounded else "Tailwind",),PROTECT]])
        assert active_mon(state,1,0)["status"]==(0 if grounded else 3 if misty else 6)
        if not grounded: public_status(pool,teams,state,1,0,"paralysis" if misty else "sleep")


def safeguard(base):
    raichu=dict(species="Raichu",ability="Static",item="Covert Cloak",nature="Timid",
                evs={"hp":2,"spa":32,"spe":32},moves=["Nuzzle","Thunderbolt","Protect","Fake Out"])
    bring=[[0,2,1,3],[3,2,0,1]]
    for enabled in (False,True):
        pool,teams=make_pool(base,[(1,3,["Safeguard","Reflect","Trick Room","Protect"],None)],bring,
                             replacements=[(0,0,raichu)])
        state=play(pool,[PASSIVE,[("Safeguard" if enabled else "Reflect",),PROTECT]])
        assert bool(side_timers(state,1)["safeguard"])==enabled
        state=play(pool,[[("Nuzzle",0),PROTECT],[("Trick Room",),PROTECT]])
        assert active_mon(state,1,0)["status"]==(0 if enabled else 3)


def sticky_web(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    galvantula=dict(species="Galvantula",ability="Compound Eyes",item="Covert Cloak",nature="Timid",
                    evs={"hp":2,"spa":32,"spe":32},moves=["Sticky Web","Thunderbolt","Bug Buzz","Protect"])
    pool,teams=make_pool(base,[],bring,replacements=[(0,0,galvantula)])
    state=play(pool,[[("Sticky Web",),PROTECT],PASSIVE])
    assert side_timers(state,1)["sticky_web"]==1
    assert view(pool,teams,state,0)["opponent_conds"]["sticky_web"]==1
    state=play(pool,[PASSIVE,[("switch","Farigiraf"),PROTECT]])
    assert active_mon(state,1,0)["boosts"][4]==-1
    state=play(pool,[PASSIVE,[("switch","Charizard"),PROTECT]])
    assert active_mon(state,1,0)["boosts"][4]==0


def rapid_spin(base):
    bring=[[5,2,1,0],[0,2,1,3]]
    spinner=dict(species="Excadrill",ability="Mold Breaker",item="Covert Cloak",nature="Jolly",
                 evs={"hp":32,"atk":2,"spe":32},moves=["Rapid Spin","Swords Dance","Earthquake","Protect"])
    pool,teams=make_pool(base,[(0,5,["Stealth Rock","Swords Dance","Dragon Claw","Protect"],None)],bring,
                         replacements=[(1,0,spinner)])
    state=play(pool,[[("Stealth Rock",),PROTECT],PASSIVE])
    assert side_timers(state,1)["stealth_rock"]
    state,frames,_=traced(pool,teams,bring,[[("Swords Dance",),PROTECT],[("Rapid Spin",0),PROTECT]])
    assert not side_timers(state,1)["stealth_rock"] and active_mon(state,1,0)["boosts"][4]==1
    assert any(d["kind"]=="hit" for d in details_for(frames,"Rapid Spin"))
    assert view(pool,teams,state,0)["opponent_conds"]["stealth_rock"]==0


def court_change(base):
    bring=[[5,2,0,1],[0,3,1,2]]
    cinderace=dict(species="Cinderace",ability="Blaze",item="Covert Cloak",nature="Jolly",
                   evs={"hp":32,"atk":2,"spe":32},moves=["Court Change","Pyro Ball","Swords Dance","Protect"])
    pool,teams=make_pool(base,[(0,5,["Stealth Rock","Swords Dance","Dragon Claw","Protect"],None),
                                (1,3,["Reflect","Trick Room","Twin Beam","Protect"],None)],bring,
                         replacements=[(1,0,cinderace)])
    state=play(pool,[[("Stealth Rock",),PROTECT],[PROTECT,("Reflect",)]])
    assert side_timers(state,1)["reflect"]>0 and side_timers(state,1)["stealth_rock"]==1
    state=play(pool,[PASSIVE,[("Court Change",),PROTECT]])
    assert side_timers(state,0)["reflect"]>0 and side_timers(state,0)["stealth_rock"]==1
    assert side_timers(state,1)["reflect"]==side_timers(state,1)["stealth_rock"]==0


def wish(base):
    bring=[[1,2,4,3],[0,2,1,3]]
    pool,teams=make_pool(base,[(0,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],"Covert Cloak"),
                                (0,4,["Wish","Moonblast","Hyper Voice","Protect"],"Covert Cloak"),
                                (1,0,["Dragon Pulse","Heat Wave","Air Slash","Protect"],None)],bring)
    state=play(pool,[[("Bulk Up",),PROTECT],[("Dragon Pulse",0),PROTECT]])
    injured=active_mon(state,0,0)
    assert 0<injured["hp"]<injured["max_hp"]
    state=play(pool,[[("switch","Sylveon"),PROTECT],PASSIVE])
    wish_hp=active_mon(state,0,0)["max_hp"]//2
    state,frames,log=traced(pool,teams,bring,[[("Wish",),PROTECT],PASSIVE])
    assert side_timers(state,0)["wish_a"]==1
    assert view(pool,teams,state,1)["opponent_conds"]["wish_a"]==1
    assert any("Wish" in e["text"] for e in log)
    state=play(pool,[[("switch","Incineroar"),PROTECT],PASSIVE])
    assert side_timers(state,0)["wish_a"]==0
    assert active_mon(state,0,0)["hp"]==min(injured["hp"]+wish_hp,injured["max_hp"])


def future_sight(base):
    bring=[[3,2,1,0],[0,2,3,1]]
    pool,teams=make_pool(base,[(0,3,["Future Sight","Twin Beam","Trick Room","Protect"],None)],bring)
    state,frames,_=traced(pool,teams,bring,[[("Future Sight",0),PROTECT],PASSIVE])
    assert side_timers(state,1)["future_sight_a"]==2
    assert not details_for(frames,"Future Sight")
    state=play(pool,[[("switch","Incineroar"),PROTECT],[("switch","Farigiraf"),PROTECT]])
    assert side_timers(state,1)["future_sight_a"]==1
    assert view(pool,teams,state,0)["opponent_conds"]["future_sight_a"]==1
    hp=active_mon(state,1,0)["hp"]
    state,frames,log=traced(pool,teams,bring,[PASSIVE,PASSIVE])
    assert side_timers(state,1)["future_sight_a"]==0
    assert active_mon(state,1,0)["hp"]<hp
    d=details_for(frames,"Future Sight")
    assert len(d)==1 and d[0]["kind"]=="hit" and d[0]["target"]=="p2a"
    assert d[0]["delayed"] and d[0]["slot"]==d[0]["actor_species"]=="" and d[0]["amount"] is None
    assert any("Future Sight (diferido)" in e["text"] for e in log)


def eject_button(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    pool,teams=make_pool(base,[(0,0,["Dragon Pulse","Heat Wave","Air Slash","Protect"],None),
                                (1,0,["Tailwind","Heat Wave","Air Slash","Protect"],"Eject Button")],bring)
    state,frames,log=traced(pool,teams,bring,[[("Dragon Pulse",0),PROTECT],[("Tailwind",),PROTECT]])
    assert state["pending"]=="forced" and active_mon(state,1,0)["hp"]>0
    assert active_mon(state,1,0)["item"]==""
    assert any("Eject Button retirado" in e["text"] for e in log)
    legal=masks(pool)[0]
    assert any(legal[1][0] & (1<<i) for i in range(16,20))
    # The pending replacement uses the actual native mask, not an assumed index.
    pick=choose(pool,1,0,"switch","Farigiraf")
    def passive_slot(side,slot):
        allowed=legal[side][slot]
        candidates=[i for i in range(21) if allowed & (1<<i)]
        return (candidates[0],0) if candidates else (20,0)
    joint=[[passive_slot(side,slot) for slot in range(2)] for side in range(2)]
    joint[1][0]=pick
    result=step(pool,joint)[0]
    assert active_mon(result,1,0)["species"]=="Farigiraf"



def cannot_act(base, *, cause):
    # RNG is not forced: require a real prevented action in bounded fixed seeds,
    # and never infer the cause from the presence of a status.
    bring=[[0,2,1,3],[0,2,1,3]]
    setter=dict(species="Raichu",ability="Static",item="Covert Cloak",nature="Timid",
                evs={"hp":2,"spa":32,"spe":32},moves=["Nuzzle","Thunderbolt","Protect","Fake Out"])
    if cause=="Sleep":
        setter=dict(species="Amoonguss",ability="Regenerator",item="Covert Cloak",nature="Bold",
                    evs={"hp":32,"def":32,"spd":2},moves=["Spore","Giga Drain","Sludge Bomb","Protect"])
        move="Spore"
    elif cause=="Confusion":
        setter=dict(species="Gengar",ability="Cursed Body",item="Covert Cloak",nature="Timid",
                    evs={"hp":2,"spa":32,"spe":32},moves=["Confuse Ray","Shadow Ball","Sludge Bomb","Protect"])
        move="Confuse Ray"
    elif cause=="Freeze":
        setter=dict(species="Vaporeon",ability="Water Absorb",item="Covert Cloak",nature="Modest",
                    evs={"hp":32,"spa":32,"def":2},moves=["Ice Beam","Surf","Protect","Helping Hand"])
        move="Ice Beam"
    else: move="Nuzzle"
    # Nuzzle and Ice Beam inflict status as secondary effects. Covert Cloak
    # on the recipient prevents those effects, so keep the baseline item
    # (as in the already-proven status application cases) for these two.
    target_item = None if cause in ("Paralysis","Freeze") else "Covert Cloak"
    status_applied = 0
    for seed in range(4242,4338):
        pool,teams=make_pool(base,[(1,0,["Tailwind","Heat Wave","Air Slash","Protect"],target_item)],bring,
                             seed=seed,replacements=[(0,0,setter)])
        state=play(pool,[[(move,0),PROTECT],[("Tailwind",),PROTECT]])
        target=active_mon(state,1,0)
        if target["hp"]==0: continue
        if cause in ("Sleep","Paralysis","Freeze") and target["status"]!={"Sleep":6,"Paralysis":3,"Freeze":2}[cause]:continue
        if cause=="Confusion" and "confusion" not in ids(observe_view(pool,0,teams,state)["active"][0]["effects"]):continue
        status_applied += 1
        hp=target["hp"]
        state,frames,log=traced(pool,teams,bring,[PASSIVE,[("Air Slash",0),PROTECT]])
        blocked=[d for f in frames for d in f["details"] if d["kind"]=="cant" and d["target"]=="p2a"]
        executed=any(e["kind"]=="move" and e["slot"]=="p2a" and e["move"]=="Air Slash" for f in frames for e in f["events"])
        if not blocked:
            assert executed, f"{cause}: status applied but neither an executed move nor a cannot-act event was observed (seed {seed})"
            continue
        assert len(blocked)==1 and blocked[0]["cause"]==cause and blocked[0]["move"]=="", f"{cause}: unexpected cannot-act detail at seed {seed}: {blocked}"
        assert blocked[0]["amount"] is None and blocked[0]["percent"] is None
        assert not executed
        assert any(e["kind"]=="cant" for e in log)
        if cause=="Confusion": assert active_mon(state,1,0)["hp"]<hp
        return
    assert status_applied, f"{cause}: setup never applied the status in bounded seeds"
    raise AssertionError(f"{cause}: status applied in {status_applied} seeds, but no confirmed blocked action")


def recharge(base):
    bring=[[0,2,1,3],[3,2,0,1]]
    for seed in (4242,4243,4244,4245):
        pool,teams=make_pool(base,[(0,0,["Hyper Beam","Dragon Pulse","Air Slash","Protect"],None),
                                    (1,3,["Nasty Plot","Twin Beam","Trick Room","Protect"],"Covert Cloak")],bring,seed=seed)
        state,frames,_=traced(pool,teams,bring,[[("Hyper Beam",0),PROTECT],[("Nasty Plot",),PROTECT]])
        if active_mon(state,1,0)["hp"]>0 and any(d["kind"]=="hit" for d in details_for(frames,"Hyper Beam")):
            break
    else:
        raise AssertionError("no surviving target for native recharge check")
    assert "recharge" in ids(observe_view(pool,1,teams,state)["active"][0]["effects"])
    # Recharge may have a special native pass mask; select the mask's actual
    # legal action rather than guessing which move the engine requires.
    legal=masks(pool)[0]
    candidates=[i for i in range(21) if legal[0][0] & (1<<i)]
    assert candidates
    initial=pool.inspect(0);actor_map={}
    before=observe_view(pool,0,teams,initial,bring=bring,actor_map=actor_map)
    seen=observed_roster({},before,before,())
    joint=[[ (candidates[0],0),choose(pool,0,1,"Protect")],
           [choose(pool,1,0,"Nasty Plot"),choose(pool,1,1,"Protect")]]
    raw=pool.step_traced(0,[[list(a) for a in row] for row in joint])
    state=pool.inspect(0)
    frames=public_timeline(raw,pool,initial,0,teams,bring,before,actor_map,seen)
    d=[d for f in frames for d in f["details"] if d["kind"]=="cant" and d["slot"]=="p1a"]
    assert len(d)==1 and d[0]["cause"]=="Recharge" and d[0]["move"]==""
    assert "recharge" not in ids(observe_view(pool,1,teams,state)["active"][0]["effects"])


def good_as_gold(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    gholdengo=dict(species="Gholdengo",ability="Good as Gold",item="Covert Cloak",nature="Modest",
                   evs={"hp":32,"spa":32,"spd":2},moves=["Nasty Plot","Make It Rain","Shadow Ball","Protect"])
    for breaker in (False,True):
        haxorus=dict(species="Haxorus",ability="Mold Breaker" if breaker else "Rivalry",item="Covert Cloak",
                     nature="Jolly",evs={"hp":2,"atk":32,"spe":32},moves=["Taunt","Dragon Claw","Swords Dance","Protect"])
        pool,teams=make_pool(base,[],bring,replacements=[(0,0,haxorus),(1,0,gholdengo)])
        state,frames,_=traced(pool,teams,bring,[[("Taunt",0),PROTECT],[("Nasty Plot",),PROTECT]])
        assert (active_mon(state,1,0)["boosts"][2]==0)==breaker
        d=details_for(frames,"Taunt")
        if not breaker:
            assert len(d)==1 and d[0]["kind"]=="immune" and d[0]["cause"]=="Good as Gold"
        else:
            assert "taunt" in ids(observe_view(pool,0,teams,state)["active"][0]["effects"])
            assert any(d["kind"]=="cant" and d["cause"]=="Taunt" for f in frames for d in f["details"])


def prankster_dark(base):
    bring=[[0,2,1,3],[1,2,0,3]]
    for enabled in (False,True):
        whimsicott=dict(species="Whimsicott",ability="Prankster" if enabled else "Infiltrator",
                        item="Covert Cloak",nature="Timid",evs={"hp":32,"spe":32,"spa":2},
                        moves=["Taunt","Moonblast","Tailwind","Protect"])
        pool,teams=make_pool(base,[(1,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],"Covert Cloak")],bring,
                             replacements=[(0,0,whimsicott)])
        state,frames,_=traced(pool,teams,bring,[[("Taunt",0),PROTECT],[("Bulk Up",),PROTECT]])
        assert (active_mon(state,1,0)["boosts"][1]>0)==enabled
        d=details_for(frames,"Taunt")
        if enabled: assert len(d)==1 and d[0]["kind"]=="immune" and d[0]["cause"]=="Prankster (Dark)"


def grassy_glide(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    for enabled in (False,True):
        rillaboom=dict(species="Rillaboom",ability="Grassy Surge" if enabled else "Overgrow",
                       item="Covert Cloak",nature="Adamant",evs={"hp":32,"atk":32,"spd":2},
                       moves=["Grassy Glide","Wood Hammer","Fake Out","Protect"])
        pool,teams=make_pool(base,[(1,0,["Dragon Pulse","Heat Wave","Air Slash","Protect"],None)],bring,
                             replacements=[(0,0,rillaboom)])
        state,frames,_=traced(pool,teams,bring,[[("Grassy Glide",0),PROTECT],[("Dragon Pulse",1),PROTECT]])
        order=[e["slot"] for f in frames for e in f["events"] if e["kind"]=="move" and e["move"] in ("Grassy Glide","Dragon Pulse")]
        assert order==(["p1a","p2a"] if enabled else ["p2a","p1a"]), order
        assert any(d["kind"]=="hit" for d in details_for(frames,"Grassy Glide"))


def helping_hand(base):
    bring=[[0,3,1,2],[1,2,0,3]]
    compared=0
    for seed in (4242,4243,4244,4245):
        damages=[]
        for enabled in (False,True):
            pool,teams=make_pool(base,[(0,0,["Dragon Pulse","Heat Wave","Air Slash","Protect"],None),
                                        (0,3,["Helping Hand","Twin Beam","Trick Room","Protect"],None),
                                        (1,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],"Covert Cloak")],bring,seed=seed)
            state,frames,_=traced(pool,teams,bring,[[("Dragon Pulse",0),("Helping Hand",2) if enabled else PROTECT],[("Bulk Up",),PROTECT]])
            d=details_for(frames,"Dragon Pulse")
            assert len(d)==1 and d[0]["kind"]=="hit"
            damages.append(d[0])
        if any(d["critical"] for d in damages):continue
        assert 1.2<damages[1]["percent"]/damages[0]["percent"]<1.9
        compared+=1
    assert compared>=2


def aurora_veil(base):
    bring=[[0,3,1,2],[5,2,0,1]]
    ninetales=dict(species="Ninetales-Alola",ability="Snow Warning",item="Light Clay",nature="Timid",
                   evs={"hp":32,"spe":32,"spd":2},moves=["Aurora Veil","Freeze-Dry","Moonblast","Protect"])
    compared=0
    for seed in (4242,4243,4244,4245):
        damage=[]
        for enabled in (False,True):
            pool,teams=make_pool(base,[],bring,seed=seed,replacements=[(0,0,ninetales)])
            assert pool.inspect(0)["field"]["weather"]=="Snow"
            state=play(pool,[[("Aurora Veil",) if enabled else PROTECT,PROTECT],PASSIVE])
            assert (side_timers(state,0)["aurora_veil"]==7)==enabled
            assert view(pool,teams,state,1)["opponent_conds"]["aurora_veil"]==(7 if enabled else 0)
            state,frames,_=traced(pool,teams,bring,[[PROTECT,("Trick Room",)],[("Dragon Claw",1),PROTECT]])
            d=[d for d in details_for(frames,"Dragon Claw") if d["target"]=="p1b"]
            assert len(d)==1 and d[0]["kind"]=="hit"
            damage.append(d[0])
        if any(d["critical"] for d in damage):continue
        assert .45<damage[1]["percent"]/damage[0]["percent"]<.85
        compared+=1
    assert compared>=2


def assault_vest(base):
    bring=[[0,2,1,3],[1,2,0,3]]
    compared=0
    for seed in (4242,4243,4244,4245):
        damage=[]
        for enabled in (False,True):
            pool,teams=make_pool(base,[(0,0,["Dragon Pulse","Heat Wave","Air Slash","Protect"],None),
                                       (1,1,["Bulk Up","Flare Blitz","Fake Out","Protect"],"Assault Vest" if enabled else "Covert Cloak")],bring,seed=seed)
            legal=masks(pool)[0][1][0]
            assert bool(legal & 15)!=enabled and bool(legal & (15<<12))!=enabled
            state,frames,_=traced(pool,teams,bring,[[("Dragon Pulse",0),PROTECT],[("Flare Blitz",1),PROTECT]])
            d=[d for d in details_for(frames,"Dragon Pulse") if d["target"]=="p2a"]
            assert len(d)==1 and d[0]["kind"]=="hit"
            damage.append(d[0])
        if any(d["critical"] for d in damage):continue
        assert .45<damage[1]["percent"]/damage[0]["percent"]<.85
        compared+=1
    assert compared>=2


def drop_response(base, *, competitive):
    bring=[[1,2,0,3],[0,2,1,3]]
    mon=dict(species="Milotic" if competitive else "Kingambit",ability="Competitive" if competitive else "Defiant",
             item="Covert Cloak",nature="Careful",evs={"hp":32,"spd":32,"def":2},
             moves=["Protect","Recover","Water Pulse","Dragon Pulse"] if competitive else ["Protect","Swords Dance","Kowtow Cleave","Iron Head"])
    for enabled in (False,True):
        m=deepcopy(mon)
        if not enabled:m["ability"]="Marvel Scale" if competitive else "Supreme Overlord"
        pool,teams=make_pool(base,[],bring,replacements=[(1,0,m)])
        state=pool.inspect(0)
        stat=2 if competitive else 0
        boost=2*int(enabled)-(0 if competitive else 1)
        assert active_mon(state,1,0)["boosts"][stat]==boost
        assert observe_view(pool,0,teams,state)["active"][0]["boosts"][stat]==boost


def toxic_debris(base):
    bring=[[0,2,1,3],[0,2,1,3]]
    for enabled in (False,True):
        glimmora=dict(species="Glimmora",ability="Toxic Debris" if enabled else "Corrosion",
                      item="Covert Cloak",nature="Bold",evs={"hp":32,"def":32,"spd":2},
                      moves=["Rock Polish","Power Gem","Sludge Bomb","Protect"])
        pool,teams=make_pool(base,[(0,0,["Dragon Claw","Heat Wave","Air Slash","Protect"],None)],bring,
                             replacements=[(1,0,glimmora)])
        state,frames,_=traced(pool,teams,bring,[[("Dragon Claw",0),PROTECT],[("Rock Polish",),PROTECT]])
        assert side_timers(state,0)["toxic_spikes"]==int(enabled)
        assert view(pool,teams,state,1)["opponent_conds"]["toxic_spikes"]==int(enabled)


def pivot(base, *, status_move):
    bring=[[1,2,0,3],[3,2,0,1]]
    move="Parting Shot" if status_move else "U-turn"
    pool,teams=make_pool(base,[(0,1,[move,"Flare Blitz","Fake Out","Protect"],None)],bring)
    old=active_mon(pool.inspect(0),1,0)
    state,frames,_=traced(pool,teams,bring,[[(move,0),PROTECT],[("Trick Room",),PROTECT]])
    assert state["pending"]=="forced" and active_mon(state,0,0)["hp"]>0
    target=active_mon(state,1,0)
    if status_move:
        assert target["boosts"][0]==old["boosts"][0]-1 and target["boosts"][2]==old["boosts"][2]-1
    else:
        assert target["hp"]<old["hp"] and any(d["kind"]=="hit" for d in details_for(frames,move))
    legal=masks(pool)[0]
    joint=[[(next((i for i in range(21) if legal[side][slot] & (1<<i)),20),0) for slot in range(2)] for side in range(2)]
    joint[0][0]=choose(pool,0,0,"switch","Charizard")
    result=step(pool,joint)[0]
    assert active_mon(result,0,0)["species"]=="Charizard"


def main():
    import vgc_engine as engine
    assert engine.OBS_VERSION == 6, "Unsupported observation version"
    print("Engine:", engine.__file__, flush=True)
    assert getattr(engine.BattlePool(1), "sparring_trace_version", lambda: 0)() >= 9, "Rebuild the isolated trace v9 first"
    base = json.loads(Path(__file__).resolve().with_name("openvgc-smoke-team.json").read_text(encoding="utf-8"))
    cases = [
        ("native Tailwind + Substitute, HP cost, both public perspectives", tailwind_substitute),
        ("native Taunt prevents Trick Room", taunt),
        ("native Trick Room positive control", trick_room),
        ("Stealth Rock + two Spikes layers, actual switch damage and public sides", hazards),
        ("Reflect + Light Clay: physical damage control", lambda t: screen(t, physical=True)),
        ("Light Screen + Light Clay: special damage control", lambda t: screen(t, physical=False)),
        ("Wide Guard: confirmed spread block and expiry", lambda t: guard(t, quick=False)),
        ("Quick Guard: confirmed priority block and expiry", lambda t: guard(t, quick=True)),
        ("Yawn: delayed sleep and public volatile cleanup", yawn),
        ("Perish Song: native countdown, switch clears, KO", perish_song),
        ("weather replacement preserves independent terrain", weather_terrain),
        ("Flame Orb: burn and real repeated residual", lambda t:residual_orb(t,toxic=False)),
        ("Burn: reduced physical damage against matching control", burn_damage),
        ("Toxic Orb: escalating toxic residual", lambda t:residual_orb(t,toxic=True)),
        ("Toxic Spikes: regular poison on entry and residual", poison_spikes),
        ("Nuzzle: native paralysis and public status", paralysis),
        ("Ice Beam: bounded native freeze and public status", freeze),
        ("Leech Seed: real HP drain, public marker, switch clears", leech_seed),
        ("Encore: real move mask and Trick Room prevention", lambda t:move_restriction(t,encore=True)),
        ("Disable: real move mask", lambda t:move_restriction(t,encore=False)),
        ("Confusion: confirmed marker and switch cleanup", confusion),
        ("Focus Sash: lethal hit control, survival and item removal", focus_sash),
        ("Sitrus Berry: Belly Drum recovery and public removal", sitrus_berry),
        ("Life Orb: actual recoil only with item", lambda t:passive_items(t,life_orb=True)),
        ("Leftovers: actual recovery after Substitute", lambda t:passive_items(t,life_orb=False)),
        ("Choice Scarf: actual speed order and lock mask", choice_scarf),
        ("Covert Cloak: Fake Out damage but no flinch", lambda t:fake_out_prevention(t,armor_tail=False)),
        ("Armor Tail: priority immunity control", lambda t:fake_out_prevention(t,armor_tail=True)),
        ("Intimidate + Clear Amulet: actual boost control", intimidate),
        ("Lightning Rod: redirection and Special Attack boost", lightning_rod),
        ("Follow Me: actual redirected damage and Fairy immunity", lambda t:redirect(t)),
        ("Rage Powder: actual redirected hit", lambda t:redirect(t,powder=True)),
        ("Rage Powder: Grass attacker bypass", lambda t:redirect(t,powder=True,bypass=True)),
        ("Flash Fire: native immunity and activation marker", flash_fire),
        ("Water Absorb: actual healing and named immunity", water_absorb),
        ("Sap Sipper: actual immunity and Attack boost", sap_sipper),
        ("Levitate: Mold Breaker control and actual immunity", levitate),
        ("Haze: resets boosts on both sides", lambda t:reset_boosts(t,haze=True)),
        ("Clear Smog: resets only hit target boosts", lambda t:reset_boosts(t,haze=False)),
        ("Brick Break: clears both screens and damages", brick_break),
        ("Knock Off: item loss and log", knock_off),
        ("Trick: real item exchange", lambda t:item_exchange(t,move='Trick')),
        ("Switcheroo: real item exchange", lambda t:item_exchange(t,move='Switcheroo')),
        ("Skill Link: five confirmed damage events", lambda t:multi_hit(t,dice=False)),
        ("Loaded Dice: four or five confirmed damage events", lambda t:multi_hit(t,dice=True)),
        ("Sun vs Rain: actual Fire damage comparison", weather_damage),
        ("Storm Drain: actual redirection and named cause", storm_drain),
        ("Rough Skin + Rocky Helmet: real additional contact damage", contact_punishment),
        ("Unburden + White Herb: confirmed post-consumption speed order", unburden),
        ("Gastro Acid: suppress Levitate, actual hit, switch restores", suppression),
        ("Ability Shield: blocks Gastro Acid and preserves Levitate", lambda t:suppression(t,shield=True)),
        ("Worry Seed: actual Insomnia and switch restoration", worry_seed),
        ("Skill Swap: real ability exchange and both public sides", skill_swap),
        ("Neutralizing Gas: suppression, actual hit, exit restores immunity", neutralizing_gas),
        ("Gravity: confirmed grounded hit versus Levitate", gravity),
        ("Magic Room: actual suppression of Leftovers recovery", magic_room),
        ("Psychic Terrain: grounded priority block, airborne control", psychic_terrain),
        ("Misty Terrain: actual grounded status prevention", lambda t:terrain_status(t,misty=True)),
        ("Electric Terrain: actual grounded sleep prevention", lambda t:terrain_status(t,misty=False)),
        ("Safeguard: blocks actual paralysis", safeguard),
        ("Sticky Web: grounded switch speed drop, Flying control", sticky_web),
        ("Rapid Spin: removes hazards and raises Speed", rapid_spin),
        ("Court Change: actual side-condition transfer", court_change),
        ("Wish: public position countdown and switched recipient heals", wish),
        ("Future Sight: delayed actual hit after both occupants switch", future_sight),
        ("Eject Button: real non-KO forced replacement and removal", eject_button),
        ("Sleep: confirmed cannot-act event without unexecuted selected move", lambda t:cannot_act(t,cause='Sleep')),
        ("Paralysis: actual full paralysis and public cannot-act cause", lambda t:cannot_act(t,cause='Paralysis')),
        ("Confusion: actual self-damage and cannot-act cause", lambda t:cannot_act(t,cause='Confusion')),
        ("Freeze: actual prevented action and public cause", lambda t:cannot_act(t,cause='Freeze')),
        ("Recharge: actual mandatory lost action and public cause", recharge),
        ("Good as Gold: true immunity and Mold Breaker control", good_as_gold),
        ("Prankster: Dark immunity and ordinary Taunt control", prankster_dark),
        ("Grassy Glide: actual terrain-dependent priority", grassy_glide),
        ("Helping Hand: actual partner damage increase", helping_hand),
        ("Aurora Veil: snow activation, timer and actual damage reduction", aurora_veil),
        ("Assault Vest: real move mask and special damage reduction", assault_vest),
        ("Defiant: real Attack response to Intimidate", lambda t:drop_response(t,competitive=False)),
        ("Competitive: real Special Attack response to Intimidate", lambda t:drop_response(t,competitive=True)),
        ("Toxic Debris: real hazard generation and public side", toxic_debris),
        ("U-turn: real pivot damage and native replacement", lambda t:pivot(t,status_move=False)),
        ("Parting Shot: real stat drops and native replacement", lambda t:pivot(t,status_move=True)),
    ]
    failures = 0
    for i, (label, case) in enumerate(cases, 1):
        try:
            case(base)
        except Exception:
            failures += 1
            print(f"FAIL {i}/{len(cases)}: {label}", flush=True)
            traceback.print_exc()
        else:
            print(f"PASS {i}/{len(cases)}: {label}", flush=True)
    print(f"RESULT: {len(cases)-failures}/{len(cases)} targeted cases; no claim of exhaustive coverage", flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())

