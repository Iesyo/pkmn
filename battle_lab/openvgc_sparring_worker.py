"""Private file transport for the OpenVGC Sparring worker.

Runs in the existing OpenVGC Python. Only an allowlisted player view is
published. Exact pastes and engine state stay in the local job directory.
"""
import argparse
import json
import secrets
import sys
import traceback
import time
import uuid
from pathlib import Path

from openvgc_audit import FORMAT, VERSION, six_blocks, read_json, write_json, installation, json_safe
from openvgc_sparring_transport import read_command, retry_locked


def exact_team(paste):
    from vgc_suite.core.teams import validated_sets
    import vgc_engine as ve
    blocks = six_blocks(paste)
    for block in blocks:
        lines = [line.strip() for line in block.splitlines()]
        if not any(line.startswith("EVs:") for line in lines) or not any(
                line.endswith(" Nature") for line in lines):
            raise ValueError("Los seis sets requieren Stat Points y naturaleza explícitos.")
    sets = validated_sets(paste, FORMAT, parse_only=True)
    if len(sets) != 6 or any(len(s.get("moves", [])) != 4 or not s.get("ability") for s in sets):
        raise ValueError("Se requieren seis sets completos.")
    checked = validated_sets(json.dumps(sets), FORMAT)
    if len(checked) != 6 or any(len(s.get("moves", [])) != 4 for s in checked):
        raise ValueError("Equipo M-D inválido.")
    ve.BattlePool(1).register_team(checked, FORMAT)
    return checked


def bring_four(value):
    if (not isinstance(value, list) or len(value) != 4 or
            any(type(i) is not int or not 0 <= i < 6 for i in value) or len(set(value)) != 4):
        raise ValueError("Selecciona cuatro Pokémon distintos: dos leads y dos reservas.")
    return value


def run(folder):
    root, _ = installation()
    trace_dir = root / "sparring-trace"
    if trace_dir.is_dir():
        sys.path.insert(0, str(trace_dir))
        import vgc_engine
        if not hasattr(vgc_engine.BattlePool, "step_traced"):
            raise RuntimeError("Sparring trace installation is incompatible")
        print("Sparring: native trace loaded from", vgc_engine.__file__, flush=True)
    from openvgc_sparring_policy import FastPolicy
    from openvgc_sparring_session import Session, StaleRevision
    from openvgc_sparring_history import HistoryStore, completed_record
    from openvgc_sparring_series import SparringSeries, rival_lead_history, native_chaos_lines

    state_file = folder / "state.json"
    request = retry_locked(lambda: read_json(folder / "request.json"))
    series = SparringSeries(request.get("matchFormat", "bo1"))
    rival_history = []  # Private to this worker/series, never published or archived.
    bring_mode = request.get("bringMode", "head")
    turn_mode = request.get("turnMode", "fast")
    if turn_mode not in ("fast", "search_opening"):
        raise ValueError("Invalid turn mode")
    capabilities = {"bringRequested": bring_mode, "bringPicker": None,
                    "turnPolicy": "Search apertura + Fast" if turn_mode == "search_opening" else "Fast", "chaos": "crit_miss_only",
                    "seriesLeadMemory": series.mode == "bo3"}
    next_command = 0
    session = None
    next_revision = 0
    restarted = False
    hint = None
    preview_hint = None
    evaluation = None
    evaluations = {}
    game_id = None
    archive_id = None
    archive_error = None
    saved_node = None
    history = HistoryStore()
    decision = None
    decisions = {}

    def record_decision(value):
        nonlocal decision
        decision = value

    def save_completed(revision):
        nonlocal archive_id, archive_error, saved_node
        if session is None or not request.get("teamVersionId"):
            raise ValueError("No hay una versión de equipo para guardar.")
        position = session.player_request()
        if revision != position["revision"]:
            raise StaleRevision("stale save request")
        if position["status"] not in (0,1,2):
            raise ValueError("Solo se guardan partidas terminadas.")
        if saved_node == position["node"]:
            return
        try:
            record = completed_record(session, request, game_id, bot.checkpoint, evaluations)
            record["bring_picker"] = capabilities["bringPicker"]
            record["turn_policy"] = turn_mode
            if turn_mode == "search_opening":
                record["turn_policy_decisions"] = [dict(decisions[p["node"]], node=p["node"])
                    for p in record["positions"] if p["node"] in decisions]
            if series.mode == "bo3":
                score = series.view(position["status"])
                record.update(series_id=series.id, game_number=series.game, match_format=series.mode,
                              series_score={"human": score["humanWins"], "rival": score["rivalWins"]})
            history.save(json_safe(record))
            saved_node = position["node"]
            archive_id, archive_error = game_id, None
        except Exception:
            traceback.print_exc(file=sys.stderr)
            sys.stderr.flush()
            archive_error = "No se pudo guardar la partida en el historial local."

    def publish(phase, **fields):
        position = fields.get("battle")
        if position is None and session is not None:
            position = session.player_request()
        score = series.view(position["status"] if position is not None else None)
        retry_locked(lambda: write_json(state_file, {"phase": phase, "engine": "openVGCengine",
                                "version": VERSION, "format": FORMAT, "series": score,
                                "capabilities": capabilities, **fields}))

    try:
        publish("running", stage="loading", message="Cargando modelo Fast")
        print("Sparring: loading Fast checkpoint", flush=True)
        bot = FastPolicy(seed=secrets.randbits(62), bring_mode=bring_mode)
        capabilities["bringPicker"] = "value" if bot.value_bring is not None else "head"
        reviewer = None
        if turn_mode == "search_opening":
            from openvgc_sparring_search import OpeningSearch, bind_rival_opening
            reviewer = OpeningSearch(bot)
        from vgc_trainer.showdown.chaos import net_bad_luck
        print("Sparring: bring picker", capabilities["bringPicker"], flush=True)
        print("Sparring: validating own team", flush=True)
        team = exact_team(request["teamPaste"])
        print("Sparring: validating rival team", flush=True)
        rival = exact_team(request["rivalPaste"])
        teams = [team, rival]
        print("Sparring: selecting rival bring-four", flush=True)
        rival_bring = bot.choose_bring(rival, team)
        preview = {"own": team, "opponent": [
            {k: m[k] for k in ("species", "item", "ability", "moves", "nature") if k in m}
            for m in rival
        ]}
        # No rival bring, private spreads, RNG seed or journal in output.
        publish("running", stage="preview", preview=preview)
        while True:
            command = read_command(folder, next_command, read_json)
            if command is None:
                time.sleep(.025)
                continue
            cid = command["id"]
            next_command += 1
            op = command["op"]
            error = None
            try:
                if op == "close":
                    publish("completed", commandId=cid, stage="closed", archiveId=archive_id)
                    return
                if session is None and op == "preview_hint":
                    if preview_hint is None:
                        try:
                            preview_hint = bot.preview_hint(team, rival)
                        except Exception:
                            # Optional coaching cannot prevent a normal battle.
                            traceback.print_exc(file=sys.stderr)
                            sys.stderr.flush()
                            error = "No se pudo calcular la pista de leads. Puedes seleccionar manualmente."
                elif session is None:
                    if op != "start":
                        raise ValueError("Selecciona primero tus cuatro Pokémon.")
                    human_bring = bring_four(command["bring"])
                    evaluations = {}
                    game_id = uuid.uuid4().hex
                    archive_id = archive_error = saved_node = None
                    bring = [human_bring, rival_bring]
                    hint = None
                    evaluation = None
                    decisions = {}
                    decision = None
                    policy = bot.bind(teams, bring)
                    if reviewer is not None:
                        policy = bind_rival_opening(reviewer, policy, rival, rival_bring, team, record_decision)
                    session = Session(teams, bring, secrets.randbits(62), policy,
                                      initial_revision=next_revision, assisted=restarted or preview_hint is not None)
                elif op == "next_game":
                    position = session.player_request()
                    if command.get("revision") != position["revision"]:
                        raise StaleRevision("stale next game request")
                    if not series.view(position["status"])["canContinue"]:
                        raise ValueError("La serie no admite otra partida.")
                    # Record only the rival's own lead and final result; no human picks/SP.
                    # Choose before committing history or score; on failure retain the game.
                    replay = session.export_public_replay({})
                    chaos = net_bad_luck(native_chaos_lines(replay), "p2")
                    candidate_history = rival_lead_history(rival_history, position["status"],
                                                           rival_bring, chaos=chaos)
                    new_bring = bot.choose_bring(rival, team, series_history=candidate_history)
                    series.advance(position["status"])
                    rival_history = candidate_history
                    rival_bring = new_bring
                    next_revision = position["revision"] + 1
                    session = None
                    restarted = False
                    hint = preview_hint = evaluation = None
                    evaluations = {}
                    archive_id = archive_error = saved_node = None
                    game_id = None
                elif op == "preview":
                    position = session.player_request()
                    revision = position["revision"]
                    if command.get("revision") != revision:
                        raise StaleRevision("stale preview request")
                    if series.mode == "bo3" and position["status"] in (0, 1, 2):
                        raise ValueError("Usa Siguiente partida para continuar la serie.")
                    archive_error = None
                    next_revision = revision + 1
                    restarted = True
                    session = None
                    hint = None
                    evaluation = None
                elif op == "save":
                    save_completed(command.get("revision"))
                elif op == "hint":
                    hint = session.coach(bot.coach, revision=command["revision"])
                elif op == "advance":
                    decision = None
                    resolved = session.advance(command.get("actions"), revision=command["revision"])
                    if decision is not None:
                        decisions[resolved["node"]] = decision
                    hint = None
                elif op == "undo":
                    session.undo_turn(revision=command["revision"])
                    hint = None
                elif op == "rewind":
                    session.rewind(command["node"], revision=command["revision"])
                    hint = None
                else:
                    raise ValueError("Operación no válida para esta etapa.")
            except StaleRevision:
                error = "La partida cambió; actualiza la posición."
            except (ValueError, KeyError):
                print(f"Sparring: rejected {op} revision={command.get('revision')}", file=sys.stderr, flush=True)
                traceback.print_exc(file=sys.stderr)
                sys.stderr.flush()
                # Do not expose native error text containing opponent internals.
                error = "Acción no válida para la posición actual."
            except RuntimeError:
                print(f"Sparring: failed {op} revision={command.get('revision')}", file=sys.stderr, flush=True)
                traceback.print_exc(file=sys.stderr)
                sys.stderr.flush()
                error = "El motor rechazó la operación; se conserva la posición anterior."
            if session is None:
                publish("running", stage="preview", preview=preview, previewHint=preview_hint,
                        commandId=cid, error=error)
            else:
                position = session.player_request()
                if evaluation is None or evaluation["revision"] != position["revision"]:
                    try:
                        evaluation = session.evaluate(bot.position_value, revision=position["revision"])
                    except Exception:
                        # A coach failure must never prevent combat from continuing.
                        traceback.print_exc(file=sys.stderr)
                        sys.stderr.flush()
                        evaluation = {"revision": position["revision"], "node": position["node"],
                                      "source": "unavailable", "score": None}
                position = session.player_request()
                evaluations[position["node"]] = evaluation
                if op in ("advance", "undo", "rewind") and not error:
                    archive_error = None
                publish("running", stage="battle", battle=position,
                        commandId=cid, error=error, checkpoint=bot.checkpoint, hint=hint,
                        evaluation=evaluation, lastTurnPolicy=decisions.get(position["node"]),
                        archiveId=archive_id if saved_node == position["node"] else None,
                        archiveError=archive_error)
    except Exception:
        # Flush the original error before the parent can observe phase=error
        # and terminate this process. Never include the traceback in HTTP.
        traceback.print_exc(file=sys.stderr)
        sys.stderr.flush()
        sys.stdout.flush()
        publish("error", message="No se pudo iniciar o mantener la sesión OpenVGC. Revisa los equipos completos y el log local.")
        raise


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    run(p.parse_args().folder.resolve())
