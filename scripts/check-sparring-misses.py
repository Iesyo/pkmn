"""Real native MISS regression for the installed candidate; no model or user data.

Runs controlled first turns, inspecting the private trace only in-process and
reporting aggregate counts. Distinguishes missing native telemetry from loss
in the public timeline or battle log. No changes to release state or receipt.
"""
import argparse
from collections import Counter
from pathlib import Path
import json
import runpy
import subprocess
import sys

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))
from battle_lab import openvgc_release as release


def native(version):
    root = release.root_for(version)
    sys.path[:0] = [str(root / "sparring-trace"), str(REPO / "battle_lab"), str(root / "trainer")]
    import vgc_engine as ve
    from openvgc_sparring_session import masks, public_position, public_timeline, warm_faint_counter
    from openvgc_sparring_view import observe_view, observed_roster, public_actions
    from openvgc_sparring_log import resolution_log

    print("Trace:", ve.__file__, flush=True)
    if not hasattr(ve.BattlePool, "step_traced") or not hasattr(ve.BattlePool, "sparring_trace_version"):
        raise RuntimeError("No está cargada la extensión nativa de impactos")
    fixture = runpy.run_path(str(REPO / "scripts/openvgc-rewind-smoke.py"))
    teams = [fixture["TEAM"], fixture["TEAM"]]
    bring = fixture["BRING"]
    warm_faint_counter(ve.BattlePool)

    def choose(mask, move_slot, preferred=None):
        options = [i for i in range(move_slot*4, move_slot*4+4) if mask & (1 << i)]
        if not options:
            raise AssertionError("Movimiento de prueba no disponible")
        return [preferred if preferred in options else options[0], 0]

    totals = {}
    for move, move_slot in (("Air Slash", 2), ("Heat Wave", 0)):
        counts = Counter()
        for seed in range(48000, 48064):
            pool = fixture["fresh"](seed)
            before = pool.inspect(0)
            actor_map = {}
            public = observe_view(pool, 0, teams, before, bring=bring, actor_map=actor_map)
            view = public_position(before, 0, public)
            seen = observed_roster({}, public, public)
            legal = masks(pool)[0]
            joint = [[choose(legal[side][0], move_slot, move_slot*4),
                      choose(legal[side][1], 0, 1)] for side in (0, 1)]
            trace = pool.step_traced(0, joint)
            after = pool.inspect(0)
            final = public_position(after, 0, observe_view(pool, 0, teams, after))
            timeline = public_timeline(trace, pool, before, 0, teams, bring, public, actor_map, seen)
            entries = resolution_log(view, timeline, final, public_actions(before, after, actor_map, 0))
            raw = [d for frame in trace if len(frame) == 3 for d in frame[2] if d[2] == move and d[3] == "miss"]
            projected = [d for f in timeline for d in f.get("details", ()) if d["move"] == move and d["kind"] == "miss"]
            logged = [e for e in entries if e["kind"] == "miss" and (" · " + move + " → ") in e["text"]]
            counts.update(turns=1, native=len(raw), public=len(projected), log=len(logged))
            if len(raw) != len(projected) or len(projected) != len(logged):
                print(json.dumps({"move":move,"seed":seed,"native":len(raw),"public":len(projected),"log":len(logged)}), flush=True)
                raise AssertionError("MISS perdido entre traza nativa, proyección pública y log")
            if any(d["percent"] is not None or d["amount"] is not None or d["critical"] for d in projected):
                raise AssertionError("MISS contiene daño o crítico")
            for f in timeline:
                details = [d for d in f.get("details", ()) if d["move"] == move]
                for actor in ("p1a", "p2a"):
                    outcomes = {d["kind"] for d in details if d["slot"] == actor}
                    if {"hit", "miss"} <= outcomes:
                        counts["partialSpread"] += 1
        totals[move] = dict(counts)
        print(move + ": " + json.dumps(totals[move]), flush=True)
        if not counts["native"]:
            raise AssertionError("No se observó ningún MISS nativo en 64 semillas: " + move)
    print("PASS: MISS nativo, timeline y log coinciden (sin inventar daño).", flush=True)
    return totals


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("version", choices=list(release.catalog()["releases"]))
    p.add_argument("--native", action="store_true", help=argparse.SUPPRESS)
    a = p.parse_args()
    if a.native:
        native(a.version)
    else:
        subprocess.run([str(release.candidate_python(a.version)), str(Path(__file__).resolve()),
                        a.version, "--native"], cwd=release.root_for(a.version),
                       env=release.candidate_env(a.version), check=True)


if __name__ == "__main__":
    main()
