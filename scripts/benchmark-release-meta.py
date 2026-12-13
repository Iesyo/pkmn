"""Run the existing release benchmark on the installed native M-D ladder bucket.

No changes to the active version, native runtime or validation receipt.
Run from the repository root with ordinary Python; the team parser runs in
the candidate's own Python. Results and earlier benchmark reports stay local.
"""
import argparse
from collections import Counter
from itertools import combinations
import json
from pathlib import Path
import shutil
import subprocess
import sys
from time import perf_counter
import zipfile

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))
from battle_lab import openvgc_release as release

FORMAT = "gen9championsvgc2026regmd"
BUCKET = "data/format_buckets/" + FORMAT + ".json"


def prepare(version, directory):
    root = release.root_for(version)
    # Read the shipped snapshot, not the mutable user-edited bucket store.
    raw = (root / BUCKET).read_bytes()
    with zipfile.ZipFile(directory / "release.zip") as archive:
        if raw != archive.read("openVGCengine/" + BUCKET):
            raise ValueError("El bucket instalado no coincide con el ZIP verificado")
    bucket = json.loads(raw)
    if bucket["format"] != FORMAT:
        raise ValueError("El bucket no corresponde a M-D")
    rows = bucket["teams"]
    if len(rows) < 2 or len({r["key"] for r in rows}) != len(rows):
        raise ValueError("El bucket debe contener arquetipos distintos")
    if version == "0.3.2" and len(rows) != 20:
        raise ValueError("Se esperaban 20 equipos en la release 0.3.2")
    sys.path[:0] = [str(root / "trainer"), str(root / "suite")]
    from vgc_suite.core.teams import read_team
    teams = []
    start = perf_counter()
    for i, row in enumerate(rows, 1):
        sets = read_team(row["src"], FORMAT)
        if len(sets) != 6:
            raise ValueError("Equipo incompleto: " + row["label"])
        teams.append(sets)
        eta = (perf_counter()-start)/i*(len(rows)-i)
        print(f"Equipos {i}/{len(rows)}: {row['label']} | ETA {eta:.0f}s", flush=True)
    if len({json.dumps(t, sort_keys=True) for t in teams}) != len(teams):
        raise ValueError("Equipos duplicados tras la validación")
    pairs = list(combinations(range(len(teams)), 2))
    output = directory / "benchmark-meta-teams.json"
    release.atomic_json(output, [[teams[i], teams[j]] for i, j in pairs])
    release.atomic_json(directory / "benchmark-meta-input.json", {
        "format": FORMAT, "version": version, "bucketBuilt": bucket["built"],
        "bucketSha256": release.digest(root / BUCKET), "teamsSha256": release.digest(output),
        "teams": [{"label": r["label"], "title": r["title"], "key": r["key"], "weight": r["weight"]} for r in rows],
        "pairs": [list(p) for p in pairs],
        "spreadNote": "Upstream ladder archetypes with rule-based spreads; not an independent holdout.",
    })


def summarize(report, metadata):
    pairs = metadata["pairs"]
    teams = metadata["teams"]
    games = report["results"]
    expected = {(i, flip, side) for i in range(len(pairs)) for flip in (False, True) for side in (0, 1)}
    actual = {(g["pair"], g["flipped"], g["newSide"]) for g in games}
    if (len(games) != len(expected) or actual != expected or report["games"] != len(games)
            or report["pairCount"] != len(pairs) or report["fixtureOnly"]):
        raise ValueError("Benchmark incompleto o asignaciones duplicadas")
    per_pair = [Counter() for _ in pairs]
    per_team = [Counter() for _ in teams]
    total = Counter()
    for game in games:
        result = game["result"]
        if result not in ("win", "loss", "tie"):
            raise ValueError("Resultado no reconocido")
        i = game["pair"]
        pair = pairs[i]
        team = pair[game["newSide"] ^ int(game["flipped"])]
        per_pair[i][result] += 1
        per_team[team][result] += 1
        total[result] += 1
    if any(total[k] != report["counts"][k] for k in ("win", "loss", "tie")):
        raise ValueError("Recuento del informe inconsistente")

    def record(c):
        n = sum(c.values())
        return {"win": c["win"], "loss": c["loss"], "tie": c["tie"], "games": n,
                "score": (c["win"] + .5*c["tie"])/n}

    outcomes = Counter("win" if c["win"] > c["loss"] else "loss" if c["win"] < c["loss"] else "tie" for c in per_pair)
    return {"matchups": len(pairs), "games": len(games), "score": record(total)["score"],
            "matchupOutcomes": {k: outcomes[k] for k in ("win", "loss", "tie")},
            "byTeam": [{**team, **record(c)} for team, c in zip(teams, per_team)],
            "byPair": [{"pair": pair, **record(c)} for pair, c in zip(pairs, per_pair)]}


def run(version):
    release.require_stopped()
    release.require_validated(version)
    if release.selected()[0] == version:
        raise ValueError("La prueba requiere conservar otro modelo como baseline activo")
    directory = release.HOME / version
    subprocess.run([str(release.candidate_python(version)), str(Path(__file__).resolve()),
                    version, "--prepare-only"], cwd=release.root_for(version),
                   env=release.candidate_env(version), check=True)
    metadata = json.loads((directory / "benchmark-meta-input.json").read_text(encoding="utf-8"))
    pairs_file = directory / "benchmark-meta-teams.json"
    if release.digest(pairs_file) != metadata["teamsSha256"]:
        raise ValueError("El corpus cambió antes del benchmark")
    count = 4 * len(metadata["pairs"])
    print(f"Comparación: {len(metadata['teams'])} equipos, {len(metadata['pairs'])} matchups, {count} partidas.", flush=True)
    existing = directory / "benchmark.json"
    if existing.exists():
        backup = directory / ("benchmark-previous-" + release.digest(existing) + ".json")
        if not backup.exists():
            shutil.copy2(existing, backup)
        if release.digest(backup) != release.digest(existing):
            raise ValueError("No se pudo conservar el benchmark anterior")
        print("Resultado anterior conservado: " + backup.name, flush=True)
    release.benchmark(version, count, pairs_file)
    report = json.loads(existing.read_text(encoding="utf-8"))
    summary = summarize(report, metadata)
    release.atomic_json(directory / "benchmark-meta.json", {
        "input": metadata, "benchmark": report, "summary": summary,
        "scriptSha256": release.digest(Path(__file__)),
    })
    print(json.dumps({"games": summary["games"], "matchups": summary["matchups"],
                      "score": summary["score"], "matchupOutcomes": summary["matchupOutcomes"],
                      "byTeam": [{"label": t["label"], "title": t["title"], "score": t["score"],
                                  "win": t["win"], "loss": t["loss"], "tie": t["tie"]} for t in summary["byTeam"]]},
                     ensure_ascii=False, indent=2), flush=True)
    print("Informe completo: " + str(directory / "benchmark-meta.json"), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("--prepare-only", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.prepare_only:
        prepare(args.version, release.HOME / args.version)
    else:
        run(args.version)
