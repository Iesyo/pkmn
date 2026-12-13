"""Offline paired Fast benchmark of the two installed OpenVGC checkpoints.

Run only through openvgc_release benchmark, in the verified candidate runtime.
No network, no history writes, no hidden opponent information in policy input.
The default mirrored synthetic fixture is a smoke, not a strength certification.
"""
import argparse
from copy import copy, deepcopy
import json
from pathlib import Path
import runpy
from time import perf_counter

import numpy as np
from openvgc_audit import FORMAT, VERSION
from openvgc_release import atomic_json, digest
from openvgc_sparring_policy import FastPolicy
from openvgc_sparring_session import PASS, joint_choice, masks, warm_faint_counter


def old_policy(candidate, checkpoint):
    from vgc_trainer.model import load_policy, load_weights, obs_compatible
    from vgc_trainer.preview import PreviewNet
    old = copy(candidate)
    ck = old.torch.load(checkpoint, map_location=old.dev)
    if not obs_compatible(ck.get("meta", {}).get("obs_version"), old.ve.OBS_VERSION):
        raise ValueError("Checkpoint baseline incompatible")
    old.net = load_policy(ck, old.dev)
    old.needs_calc = bool(ck.get("meta", {}).get("calc"))
    if not ck.get("preview"):
        raise ValueError("Baseline sin head de preview")
    old.preview = PreviewNet().to(old.dev).eval()
    load_weights(old.preview, ck["preview"])
    old.value_bring = None
    old.checkpoint = checkpoint.name
    old.calls = 0
    return old


def reseed(bot, seed):
    bot.gen = bot.torch.Generator(device=bot.dev).manual_seed(seed)
    bot.series_rng = np.random.default_rng(seed)


def play(teams, bots, seed, max_steps):
    # Model seeds follow the model, not the side. Teams and sides are mirrored.
    bring = [bot.choose_bring(teams[i], teams[1-i]) for i, bot in enumerate(bots)]
    policies = [bot.bind(teams, bring) for bot in bots]
    pool = bots[0].ve.BattlePool(1)
    ids = tuple(pool.register_team(deepcopy(team), FORMAT) for team in teams)
    pool.reset([0], [ids], [bring], [seed])
    pool.set_open_sheets([0], True)
    status = np.zeros(1, np.int8)
    for step in range(max_steps + 1):
        pool.status(status)
        if pool.errors():
            raise RuntimeError(str(pool.errors()))
        value = int(status[0])
        if value in (0, 1, 2):
            return value, step
        if value != -1 or step == max_steps:
            raise RuntimeError("Partida no completada dentro del límite")
        active = masks(pool)[2]
        if not any(active):
            raise RuntimeError("Estado sin decisión legal")
        actions = [joint_choice(policies[i](pool, i)) if active[i] else (PASS, PASS)
                   for i in range(2)]
        pool.step(np.array(actions, dtype=np.int32).reshape(1, 2, 2, 2))
    raise AssertionError("unreachable")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--baseline", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--identity", required=True)
    p.add_argument("--games", type=int, default=32)
    p.add_argument("--teams", type=Path, help="JSON con pares de equipos nativos M-D completos")
    p.add_argument("--device", default="cpu")
    args = p.parse_args()
    if args.games < 4 or args.games % 4:
        p.error("--games debe ser múltiplo de 4 y al menos 4")
    if args.teams:
        pairs = json.loads(args.teams.read_text(encoding="utf-8"))
    else:
        fixture = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/openvgc-rewind-smoke.py"))["TEAM"]
        pairs = [[fixture, fixture]]
    if not pairs or any(len(pair) != 2 or any(len(team) != 6 for team in pair) for pair in pairs):
        raise ValueError("Se requieren pares de equipos de seis Pokémon")
    baseline_sha = digest(args.baseline)
    candidate = FastPolicy(device=args.device, bring_mode="head")
    baseline = old_policy(candidate, args.baseline)
    warm_faint_counter(candidate.ve.BattlePool)
    games = []
    start = perf_counter()
    for block in range(args.games // 4):
        a, b = pairs[block % len(pairs)]
        seed = 48131 + block
        for flip, new_side in ((False, 0), (False, 1), (True, 0), (True, 1)):
            teams = [b, a] if flip else [a, b]
            bots = [candidate, baseline] if new_side == 0 else [baseline, candidate]
            reseed(candidate, seed + 100000)
            reseed(baseline, seed + 200000)
            before = perf_counter()
            status, steps = play(teams, bots, seed, 512)
            result = "tie" if status == 2 else "win" if status == new_side else "loss"
            games.append({"pair": block % len(pairs), "seed": seed, "flipped": flip,
                          "newSide": new_side, "result": result, "steps": steps,
                          "seconds": round(perf_counter()-before, 3)})
            elapsed = perf_counter() - start
            eta = elapsed / len(games) * (args.games - len(games))
            print(f"{len(games)}/{args.games} {result} | ETA {eta:.0f}s", flush=True)
    counts = {k: sum(g["result"] == k for g in games) for k in ("win", "loss", "tie")}
    report = {"candidateVersion": VERSION, "candidateCheckpoint": candidate.checkpoint,
              "baselineCheckpoint": baseline.checkpoint, "baselineSha256": baseline_sha,
              "validatedIdentitySha256": args.identity, "format": FORMAT, "mode": "Fast/head",
              "device": str(candidate.dev), "fixtureOnly": args.teams is None,
              "pairCount": len(pairs), "games": len(games), "counts": counts,
              "score": (counts["win"] + .5*counts["tie"])/len(games),
              "elapsedSeconds": round(perf_counter()-start, 3), "results": games}
    atomic_json(args.out, report)
    print(json.dumps({k:v for k,v in report.items() if k != "results"}, indent=2), flush=True)


if __name__ == "__main__":
    main()
