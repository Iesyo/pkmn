"""Replay opening matrix, using pinned OpenVGC full-game batched self-play.

Only public open sheets or supplied complete pastes; no guessed selection is
marked as real. A single inferred spread world is explicitly identified.
"""
import math
import re
import time

LIMIT = 10
GAMES = 64
SEED = 48131


def species_key(name):
    return re.sub(r"[^a-z0-9]", "", re.sub(r"-mega(?:-[xyz])?$", "", str(name), flags=re.I).lower())


def actual_pick(public_log, side, sheet):
    # Fail closed on Illusion and ambiguous species/lead identities.
    keys = [species_key(s["species"]) for s in sheet]
    if len(keys) != 6 or len(set(keys)) != 6 or any(k.startswith(("zoroark", "zorua")) for k in keys):
        return None
    leads, seen, slots = [], [], set()
    before = True
    first = complete = False
    for line in public_log.splitlines():
        p = line.split("|")
        if len(p) < 3:
            continue
        cmd = p[1]
        if cmd == "turn":
            first = first or p[2] == "1"
            before = False
        if cmd in ("win", "tie"):
            complete = True
        if not re.match(r"^" + side + r"[ab]:", p[2]):
            continue
        if cmd == "replace":
            return None
        if cmd not in ("switch", "drag") or len(p) < 4:
            continue
        k = species_key(p[3].split(",")[0].strip())
        if k not in keys:
            return None
        index = keys.index(k)
        if before:
            slot = p[2][:3]
            if slot in slots or index in leads:
                return None
            slots.add(slot)
            leads.append(index)
        if index not in seen:
            seen.append(index)
    if not first or not complete or len(leads) != 2 or len(seen) != 4:
        return None
    return leads + [i for i in seen if i not in leads]


def pick_key(seq):
    return (frozenset(map(int, seq[:2])), frozenset(map(int, seq[2:])))


def candidate_options(sheet, sequences, probs, actual, limit=LIMIT):
    if len(sequences) != len(probs) or not len(probs) or any(not math.isfinite(float(p)) or p < 0 for p in probs):
        raise ValueError("Distribución de Team Preview inválida.")
    order = sorted(range(len(probs)), key=lambda i: (-float(probs[i]), i))
    selected = order[:limit]
    real = None
    if actual is not None:
        matches = [i for i in order if pick_key(sequences[i]) == pick_key(actual)]
        if len(matches) != 1:
            raise ValueError("Selección real no coincide con opciones del motor.")
        real = matches[0]
        if real not in selected:
            selected[-1] = real
    options = []
    for i in selected:
        seq = list(map(int, sequences[i]))
        if len(seq) != 4 or len(set(seq)) != 4 or any(j not in range(6) for j in seq):
            raise ValueError("Selección del motor inválida.")
        options.append({"lead": [sheet[j]["species"] for j in seq[:2]],
                        "back": [sheet[j]["species"] for j in seq[2:]],
                        "bring": seq, "probability": float(probs[i]), "actual": i == real})
    return options


def summarize_cells(points, played, rows, cols, games=GAMES):
    matrix, counts = [], []
    for i in range(len(rows)):
        values, ns = [], []
        for j in range(len(cols)):
            k = i * len(cols) + j
            n, won = int(played[k]), float(points[k])
            # Reject truncated batches; never substitute 0 for missing games.
            valid = n == games and math.isfinite(won) and 0 <= won <= n
            values.append(round(won / n, 4) if valid else None)
            ns.append(n)
        matrix.append(values)
        counts.append(ns)
    return matrix, counts


def analyze_opening(log, own, raw, fmt, agent, checkpoint, progress, refine=False):
    from vgc_suite.core.positions import with_spreads
    from vgc_suite.core.teams import validated_sets
    from vgc_trainer.search import guessed_spreads
    from vgc_trainer.showdown.live_search import spread_source
    from openvgc_replay import public_playback_log, public_sheet_natures
    import json

    if not log.ots and not all(s in own for s in ("p1", "p2")):
        return {"skipped": "Se necesitan hojas abiertas completas o ambos pastes completos."}
    teams, evidence = [], {}
    natures = public_sheet_natures(raw)
    for side in ("p1", "p2"):
        if side in own:
            team = own[side]
            evidence[side] = "paste"
        else:
            team = [dict(s) for s in log.sheets.get(side, [])]
            if len(team) != 6 or any(len(s.get("moves") or []) != 4 or not s.get("ability") for s in team):
                return {"skipped": "Hojas abiertas incompletas; no se inventarán movimientos ni habilidades."}
            for s in team:
                from openvgc_replay import _species_id
                s["nature"] = natures[side].get(_species_id(s["species"]), "")
                # Public sheets do not establish SP; use one explicit inferred world.
                s["evs"] = {}
            team = with_spreads(team, guessed_spreads([team], spread_source(fmt))[0])
            team = validated_sets(json.dumps(team), fmt)
            evidence[side] = "inferred_spreads"
        if len(team) != 6 or any(len(s.get("moves") or []) != 4 or not s.get("ability") for s in team):
            raise ValueError("El motor no devolvió seis sets completos.")
        teams.append(team)
    return evaluate_preview_matrix(teams, evidence, fmt, agent, checkpoint, progress,
                                   refine=refine, public_log=public_playback_log(raw))


def evaluate_preview_matrix(teams, evidence, fmt, agent, checkpoint, progress,
                            *, refine=False, public_log=None):
    """Evaluate two validated teams, with optional replay evidence for observed picks.

    Callers without a replay must provide complete validated teams in p1/p2
    order and their set provenance. No selection is treated as observed.
    The simulation and cache identity are identical to the replay path.
    """
    if len(teams) != 2 or any(len(team) != 6 or any(
            len(s.get("moves") or []) != 4 or not s.get("ability") for s in team)
            for team in teams):
        raise ValueError("Se necesitan dos equipos de seis sets completos.")
    if set(evidence) != {"p1", "p2"}:
        raise ValueError("Falta la procedencia de los sets de ambos equipos.")
    from vgc_suite.core.preview_advisor import head_view, head_orders
    from vgc_suite.core.brings import play_cells
    from vgc_trainer.env import SHEETS_OPEN
    from openvgc_preview_cache import CACHE_PATH, canonical_teams, file_digest, fingerprint
    from openvgc_preview_adaptive import run_adaptive, BASE_GAMES
    from pathlib import Path
    import vgc_engine
    from vgc_suite import __version__
    teams, swapped = canonical_teams(teams)
    side_order = ("p2", "p1") if swapped else ("p1", "p2")
    root = Path(checkpoint).resolve().parent.parent
    progress("preview_matrix", "Verificando identidad de equipos y modelo")
    cache_key = fingerprint(teams, fmt, file_digest(checkpoint), GAMES, SEED, {
        "engine_version": __version__, "engine_binary": file_digest(vgc_engine.__file__),
        "pins": file_digest(root / "suite" / "pins.json"), "device": str(agent.dev),
    })
    progress("preview_matrix", "Priorizando selecciones de cuatro Pokémon", 0, 1)
    token = SHEETS_OPEN.set(True)
    try:
        picks = []
        for i, side in enumerate(side_order):
            mine, foe = teams[i], teams[1-i]
            probs = head_view(agent, mine, foe, fmt)
            seqs = head_orders(agent, mine, foe, fmt)
            observed = actual_pick(public_log, side, mine) if public_log is not None else None
            picks.append(candidate_options(mine, seqs, probs, observed))
        rows, cols = picks
        cells = [(r["bring"], c["bring"]) for r in rows for c in cols]
        def payload(points, played, stats, preliminary=False):
            values = [round(w/n,4) if n in (BASE_GAMES,GAMES) and math.isfinite(w) and 0<=w<=n else None
                      for w,n in zip(points,played)]
            matrix = [values[i*len(cols):(i+1)*len(cols)] for i in range(len(rows))]
            counts = [played[i*len(cols):(i+1)*len(cols)] for i in range(len(rows))]
            out_rows,out_cols=rows,cols
            if swapped:
                out_rows,out_cols=cols,rows
                matrix=[[None if v is None else round(1-v,4) for v in col] for col in zip(*matrix)]
                counts=[list(col) for col in zip(*counts)]
            return {"version":2,"method":"fast_self_play_adaptive","checkpoint":str(checkpoint.name),
                    "games_per_cell":GAMES,"min_games_per_cell":BASE_GAMES,"seed":SEED,
                    "rows":out_rows,"columns":out_cols,"matrix":matrix,"counts":counts,
                    "evidence":evidence,"cache_fingerprint":cache_key,"preliminary":preliminary,**stats,
                    "coverage":{"p1":sum(x["probability"] for x in out_rows),"p2":sum(x["probability"] for x in out_cols)}}
        last=[0.]
        def report(label,done,total,eta):
            now=time.monotonic()
            if now-last[0]<1 and done<total:
                return
            last[0]=now
            msg="%s · %s/%s partidas"%(label,done,total)
            if eta is not None:
                msg+=" · ~%ds restantes"%max(0,eta)
            progress("preview_matrix",msg,done,total)
        def publish(points,counts,n,cached,simulated):
            preliminary=payload(points,counts,{"cached_samples":cached,"simulated_samples":simulated,
                                              "refinement_cells":n},True)
            progress("preview_matrix","Evaluación inicial disponible · refinando %s cruces"%n,0,n*(GAMES-BASE_GAMES),
                     partial=preliminary)
        points,played,stats=run_adaptive(CACHE_PATH,cache_key,cells,rows,cols,SEED,
            lambda subset,n,seed,cb: play_cells(agent,teams[0],teams[1],subset,n,seed,fmt=fmt,tally=True,progress=cb),
            report,publish,refine=refine)
        result=payload(points,played,stats)
    finally:
        SHEETS_OPEN.reset(token)
    if not any(v is not None for row in result["matrix"] for v in row):
        raise ValueError("Ningún cruce completó sus simulaciones.")
    return result
