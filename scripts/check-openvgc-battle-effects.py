"""Real M-D mechanical/visibility smoke using the installed OpenVGC Python.

Run with its active runtime, not the frontend or mocked battle state. This
checks a small deterministic set of effects, not exhaustive engine coverage.
No training, model weights, database, network, or simulated UI.
Synthetic sets isolate mechanics; this is not a format-legality audit.
"""
from copy import deepcopy
from pathlib import Path
import runpy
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
from openvgc_sparring_view import observe_view, observed_roster
from openvgc_sparring_log import side_timers, resolution_log

def choose(pool, side, slot, move, target=None):
    # Native move/target action encoding (0..15); mask is authoritative.
    state = pool.inspect(0)
    mon = state["sides"][side]["mons"][state["sides"][side]["active"][slot]]
    allowed = masks(pool)[0][side][slot]
    if move == "switch":
        party = state["sides"][side]["mons"]
        candidates = [16+i for i, m in enumerate(party)
                      if m["species"] == target and allowed & (1 << (16+i))]
        assert len(candidates) == 1, f"ambiguous or illegal switch {target} in {side}/{slot}"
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


def main():
    import vgc_engine as engine
    assert engine.OBS_VERSION == 6, "Unsupported observation version"
    print("Engine:", engine.__file__, flush=True)
    assert getattr(engine.BattlePool(1), "sparring_trace_version", lambda: 0)() >= 5, "Rebuild the isolated trace v5 first"
    base = runpy.run_path(str(Path(__file__).with_name("openvgc-rewind-smoke.py")))["TEAM"]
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
