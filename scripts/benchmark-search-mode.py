"""Offline paired Search-vs-Fast pilot benchmark for OpenVGC 0.3.2.

Run from repo root: py -3.11 scripts/benchmark-search-mode.py
Requires stopped Battle Lab and existing validated candidate + meta corpus.
Uses upstream sampled-hidden Search, NOT an implementation of live Sparring.
No change to active version, benchmark.json, history or user teams.
"""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess
import sys
from time import perf_counter

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))
from battle_lab import openvgc_release as release

VERSION = "0.3.2"
FORMAT = "gen9championsvgc2026regmd"


def worker(blocks, output):
    import numpy as np
    import torch
    from vgc_suite.core.bring import pilot_agent
    from vgc_suite.core.h2h import make_searcher
    from vgc_suite.core.bundle import live_arm
    from vgc_trainer.pilot import play

    directory = release.HOME / VERSION
    root = release.root_for(VERSION)
    meta = json.loads((directory / "benchmark-meta-input.json").read_text(encoding="utf-8"))
    teams_file = directory / "benchmark-meta-teams.json"
    if release.digest(teams_file) != meta["teamsSha256"] or meta["format"] != FORMAT:
        raise ValueError("Corpus incompatible o alterado")
    pairs = json.loads(teams_file.read_text(encoding="utf-8"))
    lookup = dict(zip(map(tuple, meta["pairs"]), pairs))
    if len(meta["teams"]) != 20 or len(lookup) != 190:
        raise ValueError("Se requieren los 20 arquetipos M-D y sus 190 pares")
    # Ring with offset 7 covers all 20 teams twice, without duplicate pairs.
    # First 10 disjoint edges (the +7 cycle has even length).
    cycle = [(7*i) % 20 for i in range(20)]
    order = [tuple(sorted((cycle[i], cycle[(i+1)%20]))) for i in list(range(0,20,2))+list(range(1,20,2))]
    checkpoint = root / "models" / release.release(VERSION)["checkpoint"]
    device = torch.device("cpu")
    pilot = pilot_agent(checkpoint, device)
    arm = live_arm("validate")
    games = []
    started = perf_counter()
    report = {"version": VERSION, "checkpoint": checkpoint.name,
              "checkpointSha256": release.digest(checkpoint), "format": FORMAT,
              "corpusSha256": meta["teamsSha256"], "device": str(device),
              "arm": arm["name"], "plannedGames": blocks*4,
              "scope": "upstream BO1 single-slot Search vs policy; not live Sparring or BO3",
              "complete": False, "results": games}

    def save():
        counts = Counter(g["result"] for g in games)
        n = len(games)
        def stats(key):
            v = [x for g in games for x in g[key]]
            return {"n": len(v), "p50Ms": float(np.percentile(v, 50)),
                    "p95Ms": float(np.percentile(v, 95)), "maxMs": max(v)} if v else {"n": 0}
        report.update(games=n, counts={k: counts[k] for k in ("win","loss","tie")},
                      score=(counts["win"]+.5*counts["tie"])/n if n else None,
                      fastTwoSideForward=stats("fastMs"), searchExtra=stats("searchMs"),
                      changedActions=sum(g["changed"] for g in games),
                      elapsedSeconds=round(perf_counter()-started, 3))
        release.atomic_json(output, report)

    for block, pair in enumerate(order[:blocks]):
        a, b = lookup[pair]
        seed = 48131 + block
        for flip, search_side in ((False,0),(False,1),(True,0),(True,1)):
            teams = [b,a] if flip else [a,b]
            fast_ms, search_ms = [], []
            changed = [0]
            inside = [False]
            original = pilot.policy.act

            def timed_act(*args, **kwargs):
                t = perf_counter()
                out = original(*args, **kwargs)
                if not inside[0]:
                    fast_ms.append((perf_counter()-t)*1000)
                return out

            class SearchSide:
                def __init__(self, env, rng_seed):
                    self.env = env
                    self.impl = make_searcher(pilot, env, device, rng_seed, tool="validate")

                def choose(self, side, actions, battles):
                    if side != search_side:
                        return
                    eligible = battles & self.env.masks.to_move[:,side] & (self.env.status == -1)
                    if not eligible.any():
                        return
                    before = actions[eligible,side].copy()
                    t = perf_counter()
                    inside[0] = True
                    try:
                        self.impl.choose(side, actions, eligible)
                    finally:
                        inside[0] = False
                    search_ms.append((perf_counter()-t)*1000)
                    changed[0] += int(np.any(before != actions[eligible,side]))
                    print(f"  juego {len(games)+1}/{blocks*4} | decisión Search {len(search_ms)} | {search_ms[-1]:.0f} ms", flush=True)

            pilot.policy.act = timed_act
            try:
                log = play([pilot], teams, 1, n=1, seed=seed, dev=device,
                           focus=[0], pairs=np.array([[0,1]]), search=SearchSide,
                           fmt=FORMAT, max_steps=512)
            finally:
                pilot.policy.act = original
            if len(log["result"]) != 1 or len(log["dropped"]) or not search_ms:
                raise RuntimeError("Partida incompleta o Search no ejecutado; parcial conservado")
            if log["pairs"][0].tolist() != [0,1]:
                raise RuntimeError("Asignación inesperada")
            raw = float(log["result"][0])
            if raw not in (0.,.5,1.):
                raise RuntimeError("Resultado inválido")
            score = raw if search_side == 0 else 1-raw
            games.append({"pair": list(pair), "seed": seed, "flipped": flip,
                          "searchSide": search_side, "result": "win" if score == 1 else "loss" if score == 0 else "tie",
                          "turns": int(log["turns"][0]), "fastMs": fast_ms,
                          "searchMs": search_ms, "changed": changed[0]})
            save()
            eta = (perf_counter()-started)/len(games)*(blocks*4-len(games))
            print(f"{len(games)}/{blocks*4} | {games[-1]['result']} | ETA {eta:.0f}s", flush=True)
    report["complete"] = True
    save()
    print(json.dumps({k:v for k,v in report.items() if k != "results"}, indent=2), flush=True)
    print("Informe:", output, flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--blocks", type=int, default=2, choices=range(1,21),
                   help="4 partidas por bloque; 2=smoke, 10=20 arquetipos, 20=80 partidas")
    p.add_argument("--worker", type=Path, help=argparse.SUPPRESS)
    a = p.parse_args()
    if a.worker:
        root = release.root_for(VERSION)
        sys.path[:0] = [str(root/"trainer"),str(root/"suite")]
        worker(a.blocks, a.worker)
        return
    release.require_stopped()
    release.require_validated(VERSION)
    directory = release.HOME / VERSION
    if not (directory / "benchmark-meta-input.json").is_file():
        raise ValueError("Falta benchmark-meta-input.json del benchmark M-D anterior")
    from datetime import datetime, timezone
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    output = directory / f"benchmark-search-mode-{stamp}.json"
    subprocess.run([str(release.candidate_python(VERSION)), str(Path(__file__).resolve()),
                    "--blocks", str(a.blocks), "--worker", str(output)],
                   cwd=release.root_for(VERSION), env=release.candidate_env(VERSION), check=True)


if __name__ == "__main__":
    main()
