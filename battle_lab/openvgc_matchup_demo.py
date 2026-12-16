"""Bounded, independent Fast self-play demonstrations; never part of matchup scores."""
from datetime import datetime, timezone
import secrets
import uuid

GAMES_PER_METHOD = 5
MAX_ATTEMPTS_PER_METHOD = 15
MAX_DECISIONS = 120
SCHEMA = "pkmn.openvgc.matchup-demo.v1"
RESULTS = {0: "win", 1: "loss", 2: "tie"}


def checked_plan(plan):
    if len(plan) != 4 or any(type(i) is not int or not 0 <= i < 6 for i in plan) or len(set(plan)) != 4:
        raise ValueError("Plan de demostración inválido.")
    return list(plan)


def play_demo(teams, bring, bot, method, seed, *, session_factory=None):
    """Both sides use the real Fast policy and the native public trace."""
    if session_factory is None:
        from openvgc_sparring_session import Session
        session_factory = Session
    policy = bot.bind(teams, bring)
    session = session_factory(teams, bring, seed, policy)
    position = session.player_request()
    if not position["trace_available"]:
        raise RuntimeError("Instala la traza nativa de Sparring para reproducir partidas.")
    for _ in range(MAX_DECISIONS):
        if position["status"] != -1:
            break
        position = session.advance_selfplay(policy, revision=position["revision"])
    if position["status"] not in RESULTS:
        return None
    replay = session.export_public_replay({})
    final = replay["positions"][-1]
    if final["status"] != position["status"] or replay["own_bring"] != bring[0] or not replay["trace_available"]:
        raise RuntimeError("La traza no coincide con la partida ejecutada.")
    return {
        **replay, "schema": SCHEMA, "source": "matchup_demo", "method": method,
        "id": uuid.uuid4().hex, "played_at": datetime.now(timezone.utc).isoformat(),
        "result": RESULTS[final["status"]], "checkpoint": bot.checkpoint,
        "turns": max((p["resolved_turn"] or 0 for p in replay["positions"]), default=0),
        "own_species": [m["species"] for m in teams[0]],
        "rival_species": [m["species"] for m in teams[1]],
        "rival_label": "Bot rival",
        "selection": {"own": [teams[0][i]["species"] for i in bring[0]],
                      "rival": [teams[1][i]["species"] for i in bring[1]]},
    }


def generate_demos(teams, plan, bot, progress, *, play=play_demo):
    """Retain the first five completed games per method, regardless of result.

    New seeds, bounded attempts, no outcome filtering or claim of reproducing
    a batch. Both preview picks are independent of opposing lead choice.
    """
    plan = checked_plan(plan)
    records, attempts, unfinished = [], {}, {}
    total = 2 * GAMES_PER_METHOD
    for method in ("free", "plan"):
        label = "Selección libre" if method == "free" else "Plan evaluado"
        attempts[method] = unfinished[method] = 0
        completed = 0
        for index in range(MAX_ATTEMPTS_PER_METHOD):
            progress(f"{label} · {completed}/{GAMES_PER_METHOD} partidas · intento {index+1}", len(records), total)
            own = bot.choose_bring(teams[0], teams[1])
            rival = bot.choose_bring(teams[1], teams[0])
            if method == "plan":
                own = list(plan)
                if index % 2:
                    own[0], own[1] = own[1], own[0]
            record = play(teams, [own, rival], bot, method, secrets.randbits(62))
            attempts[method] += 1
            if record is None:
                unfinished[method] += 1
            else:
                records.append(record)
                completed += 1
            progress(f"{label} · {completed}/{GAMES_PER_METHOD} partidas", len(records), total)
            if completed == GAMES_PER_METHOD:
                break
    return {"records": records, "attempts": attempts, "unfinished": unfinished,
            "target": total, "complete": len(records) == total, "independent": True}
