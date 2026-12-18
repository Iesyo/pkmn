"""Real M-D mechanical/visibility smoke using the installed OpenVGC Python.

Run with its active runtime, not the frontend or mocked battle state. This
checks a small deterministic set of effects, not exhaustive engine coverage.
No training, model weights, database, network, or simulated UI.
"""
from copy import deepcopy
from pathlib import Path
import runpy
import sys
import subprocess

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

from openvgc_sparring_session import masks, step, FORMAT
from openvgc_sparring_view import observe_view
from openvgc_sparring_log import side_timers

def choose(pool, side, slot, move, target=None):
    # Native move/target action encoding (0..15); mask is authoritative.
    state = pool.inspect(0)
    mon = state["sides"][side]["mons"][state["sides"][side]["active"][slot]]
    index = list(mon["moves"]).index(move)
    allowed = masks(pool)[0][side][slot]
    candidates = [4*index+t for t in range(4) if (target is None or t==target) and allowed & (1<<(4*index+t))]
    if not candidates:
        raise AssertionError(f"{move}: no legal action in slot {side}/{slot}")
    return (candidates[0],0)

def play(pool, moves):
    joint = [[choose(pool, side, slot, *entry) for slot,entry in enumerate(row)] for side,row in enumerate(moves)]
    return step(pool, joint)[0]

def make_pool(base, edits, bring):
    from vgc_engine import BattlePool
    teams = [deepcopy(base), deepcopy(base)]
    for side, index, moves, item in edits:
        teams[side][index]["moves"] = moves
        if item is not None:
            teams[side][index]["item"] = item
    pool = BattlePool(1)
    pair = tuple(pool.register_team(team, FORMAT) for team in teams)
    pool.reset([0], [pair], [bring], [4242])
    pool.set_open_sheets([0], True)
    return pool, teams

def own_mon(state, slot):
    s=state["sides"][0]
    return s["mons"][s["active"][slot]]

def ids(effects):
    return {v["id"] for v in effects}

def main():
    import vgc_engine as engine
    assert engine.OBS_VERSION == 6, "Unsupported observation version"
    print("Engine:", engine.__file__, flush=True)
    base = runpy.run_path(str(Path(__file__).with_name("openvgc-rewind-smoke.py")))["TEAM"]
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
    print("PASS 1/3: native Tailwind + Substitute, HP cost, both public perspectives", flush=True)
    # 2. Taunt must prevent the foe's selected Trick Room, not merely show a tag.
    pool,teams = make_pool(base, [(0,1,["Taunt","Fake Out","Parting Shot","Protect"],None),
                                 (1,3,["Twin Beam","Hyper Voice","Trick Room","Protect"],"Leftovers")],
                           [[0,1,2,3],[3,0,1,2]])
    result = play(pool, [[("Protect",),("Taunt",0)],[("Trick Room",),("Protect",)]])
    assert result["field"]["trick_room"]==0, "Taunted Trick Room was applied"
    view = observe_view(pool,0,teams,result)
    assert "taunt" in ids(view["active"][0]["effects"]), "Taunt not in public observation"
    print("PASS 2/3: native Taunt prevents Trick Room", flush=True)
    # 3. Positive control: same Trick Room without Taunt must really activate.
    pool,teams = make_pool(base, [(1,3,["Twin Beam","Hyper Voice","Trick Room","Protect"],"Leftovers")],
                           [[0,1,2,3],[3,0,1,2]])
    result = play(pool, [[("Protect",),("Protect",)],[("Trick Room",),("Protect",)]])
    assert result["field"]["trick_room"]>0, "Trick Room control failed"
    print("PASS 3/3: native Trick Room positive control", flush=True)
    print("PASS: 3 targeted mechanical cases; no claim of exhaustive coverage", flush=True)

if __name__=="__main__":
    main()
