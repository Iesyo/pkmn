"""Small counterfactual matrix using the pinned OpenVGC v0.3.0 engine.

Cells are one-turn model values, not full-game rollouts. Only complete observed
joint actions and open sheets are eligible. No modifications to upstream.
"""
import math
import random


def distinct_candidates(played, candidates, scores, limit=3):
    def key(line):
        return tuple((int(a), bool(m)) for a, m in line)
    first = key(played)
    out = [first]
    for line, score in sorted(zip(candidates, scores), key=lambda x: -float(x[1])):
        k = key(line)
        if not math.isfinite(float(score)) or k in out:
            continue
        out.append(k)
        if len(out) >= limit:
            break
    return out


def response_matrix(mine, foe, search, key, seeds=32):
    from vgc_suite.core.review import _played_joint, _line_label, _seed
    from vgc_suite.core.positions import tracked_request, closed_world
    from vgc_suite.core.bundle import live_arm
    import numpy as np

    if not mine.tracker or not foe.tracker or not mine.tracker.open_sheets or not foe.tracker.open_sheets:
        return {"skipped": "Se necesitan hojas abiertas y posiciones reconstruidas."}
    actual, _ = _played_joint(mine)
    theirs, _ = _played_joint(foe)
    if actual is None or theirs is None:
        return {"skipped": "No se conocen las dos decisiones conjuntas del turno."}
    if mine.shown < 4 or foe.shown < 4:
        return {"skipped": "No se conocen los cuatro Pokémon elegidos por ambos jugadores."}
    def reset():
        seed = _seed(key, "paired-matrix")
        search.rng = random.Random(seed)
        search.np_rng = np.random.default_rng(seed)

    def candidates(d, played):
        other = "p2" if d.side == "p1" else "p1"
        reset()
        search.choose(d.tracker, tracked_request(d, d.side), d.sheets[d.side], d.sheets[other],
                      d.bring, d.masks, d.ctx, None, None, reply_temp=1.0,
                      arm=live_arm("analyze"), score_also=played, **closed_world(d, other))
        return distinct_candidates(played, search.last["cands"], search.last["q"])

    rows = candidates(mine, actual)
    cols = candidates(foe, theirs)
    values = []
    errors = 0
    for row in rows:
        cells = []
        for col in cols:
            try:
                reset()
                value = search.turn_rolls(mine.tracker, tracked_request(mine, mine.side),
                     mine.sheets[mine.side], mine.sheets[foe.side], mine.bring, mine.masks,
                     list(row), list(col), seeds=seeds, foe_names=foe.names, foe_moves=foe.moves)["value"]
                value = float(value)
                cells.append(round((value + 1) / 2, 3) if math.isfinite(value) and -1 <= value <= 1 else None)
            except (ValueError, RuntimeError, IndexError, KeyError):
                cells.append(None)
            if cells[-1] is None:
                errors += 1
        values.append(cells)
    return {"rows": [_line_label(mine, a) for a in rows],
            "columns": [_line_label(foe, a) for a in cols],
            "values": values, "seeds": seeds, "unavailable": errors,
            "actual_row": 0, "actual_column": 0,
            "method": "one_turn_value", "paired_seeds": True}


def add_matrices(log, sides, own, result, search, progress):
    from vgc_suite.core.positions import walk
    # A matrix for every turn would multiply the cost of Search on the ROG.
    # Select two highest-gap eligible turns per side; never substitute estimates.
    if not log.ots:
        result["matrix_note"] = "Matriz disponible únicamente con hojas abiertas."
        return
    chosen = []
    for side in sides:
        rows = [t for t in result["turns"] if t["side"] == side
                and (t.get("search") or {}).get("median_gap") is not None]
        chosen.extend(sorted(rows, key=lambda t: (-t["search"]["median_gap"], t["turn"]))[:2])
    if not chosen:
        result["matrix_note"] = "No hubo turnos con Search evaluable."
        return
    decs = {s: {d.turn: d for d in walk(log, s, own.get(s), keep=True)} for s in ("p1", "p2")}
    for i, t in enumerate(chosen):
        side = t["side"]
        foe = "p2" if side == "p1" else "p1"
        progress("matrix", "Matriz de respuestas · turno " + str(t["turn"]) + " · " + side, i, len(chosen))
        d, f = decs[side].get(t["turn"]), decs[foe].get(t["turn"])
        if d is None or f is None:
            t["matrix"] = {"skipped": "No hay posición reconstruida de ambos jugadores."}
            continue
        try:
            t["matrix"] = response_matrix(d, f, search, log.source + "|" + side + "|" + str(t["turn"]))
        except (ValueError, RuntimeError, IndexError, KeyError) as exc:
            t["matrix"] = {"skipped": str(exc)[:250] or type(exc).__name__}
    progress("matrix", "Matrices terminadas", len(chosen), len(chosen))
    result["matrix_note"] = "Hasta dos turnos con mayor diferencia Search por jugador. Cada celda evalúa un turno y el valor de la posición posterior, no una batalla completa."
