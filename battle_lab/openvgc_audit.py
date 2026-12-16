"""Isolated OpenVGC audit worker + loopback job API; no import of Torch in Nana."""
import json
import math
import os
import re
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid

FORMAT = "gen9championsvgc2026regmd"
if __package__:
    from .openvgc_release import selected, check_latest
else:
    from openvgc_release import selected, check_latest

VERSION, RELEASE, DEFAULT_WINDOWS_ROOT = selected()
CHECKPOINT = RELEASE["checkpoint"]
if __package__:
    from .openvgc_matchup_store import MatchupStore, scope_key
else:
    from openvgc_matchup_store import MatchupStore, scope_key


def matchup_scope(request):
    return scope_key(request, FORMAT, VERSION, CHECKPOINT)

ACTIVE = {"queued", "running"}
REPLAY_ARCHIVE = Path(__file__).resolve().parents[1] / "data" / "openvgc-replay-results"


def replay_archive_path(job_id):
    if not re.fullmatch(r"[a-f0-9]{16}", job_id):
        raise ValueError("Invalid replay job id")
    return REPLAY_ARCHIVE / (job_id + ".json")


def archive_replay(job_id, state, result):
    path = replay_archive_path(job_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_json(path, {"id": job_id, **state, "result": result})


def archived_replay(job_id):
    try:
        return read_json(replay_archive_path(job_id))
    except (ValueError, FileNotFoundError):
        return None


def json_safe(value):
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {str(k): json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(v) for v in value]
    if hasattr(value, "tolist"):
        return json_safe(value.tolist())
    return value


def write_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(json_safe(data), ensure_ascii=False, allow_nan=False), encoding="utf-8")
    for attempt in range(5):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == 4:
                raise
            time.sleep(0.05)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def installation():
    value = os.environ.get("OPENVGCENGINE_ROOT", "").strip()
    root = Path(value).expanduser().resolve() if value else DEFAULT_WINDOWS_ROOT.expanduser().resolve()
    if not root.is_dir():
        raise ValueError(f"No se encontró openVGCengine en {root}. Instala el motor en esa carpeta o configura OPENVGCENGINE_ROOT para otra ubicación.")
    override = os.environ.get("OPENVGCENGINE_PYTHON", "").strip()
    options = [Path(override)] if override else [
        root / ".venv/Scripts/python.exe", root / ".venv/bin/python",
        root / "venv/Scripts/python.exe", root / "venv/bin/python",
        root / "python/python.exe", root / "python/bin/python3",
    ]
    python = next((p.expanduser().absolute() for p in options if p.expanduser().is_file()), None)
    if python is None:
        raise ValueError(f"No encontramos Python de openVGCengine en {root}. Ejecuta setup.cmd o configura OPENVGCENGINE_PYTHON si utilizas otro entorno.")
    for name in ("suite/vgc_suite/core/validator.py", "trainer/vgc_trainer/formats.py",
                 "suite/pins.json", "models/" + CHECKPOINT):
        if not (root / name).is_file():
            raise ValueError("Instalación " + VERSION + " incompleta: falta " + name)
    return root, python


def six_blocks(paste):
    import re
    blocks = re.split(r"\n\s*\n", paste.replace("\r\n", "\n").strip())
    if len(blocks) != 6 or any("\n" not in block for block in blocks):
        raise ValueError("Se requieren seis sets en formato Showdown.")
    return blocks


def worker(root, folder):
    request = read_json(folder / "request.json")
    start = time.monotonic()

    partial_matrix = None
    def progress(stage, message, done=0, total=0, partial=None):
        nonlocal partial_matrix
        if partial is not None:
            partial_matrix = partial
        state={"phase": "running", "stage": stage,
               "message": str(message), "completed": float(done or 0), "total": float(total or 0),
               "elapsedSeconds": round(time.monotonic() - start, 1)}
        if partial_matrix is not None:
            state["result"]={"report":{"preview_matrix":partial_matrix}}
        write_json(folder / "state.json",state)

    try:
        progress("loading", "Cargando motor y modelo de M-D")
        os.chdir(root)
        sys.path[:0] = [str(root / "trainer"), str(root / "suite")]
        os.environ.pop("OPENVGC_STANDIN_REGULATION", None)
        if request.get("kind") == "matchup_replays":
            trace_dir = root / "sparring-trace"
            if not trace_dir.is_dir():
                raise ValueError("Instala la traza nativa de Sparring antes de generar replays.")
            sys.path.insert(0, str(trace_dir))
        from vgc_trainer.formats import CURRENT
        from vgc_trainer.amp import pick_device
        from vgc_suite import __version__
        from vgc_suite.core.models import newest_checkpoint
        from vgc_suite.core.teams import validated_sets
        from vgc_suite.core.validator import run_validation
        from vgc_trainer.search import guessed_spreads
        from vgc_trainer.showdown.live_search import spread_source
        import vgc_engine as ve
        if __version__ != VERSION:
            raise ValueError("Esta integración requiere openVGCengine " + VERSION + ".")
        if CURRENT != FORMAT:
            raise ValueError("El runtime no tiene M-D como regulación nativa.")
        checkpoint = newest_checkpoint()
        if checkpoint.name != CHECKPOINT or checkpoint.resolve() != (root / "models" / CHECKPOINT).resolve():
            raise ValueError("El checkpoint activo no corresponde a openVGCengine " + VERSION + ".")

        if request.get("kind") == "replay":
            from openvgc_replay import analyze_replay
            device = pick_device()
            report = analyze_replay(request, checkpoint, device, progress)
            result = {"engine": "openVGCengine", "version": VERSION,
                      "format": report["format"], "checkpoint": checkpoint.name, "device": str(device),
                      "mode": request["mode"], "report": report}
            preview = report.get("preview_matrix")
            finished = sum(sum(row) for row in preview.get("counts", [])) if preview else len(report.get("turns", []))
            expected = len(preview.get("rows", [])) * len(preview.get("columns", [])) * preview.get("games_per_cell", 0) if preview else finished
            if preview and preview.get("method") == "fast_self_play_adaptive":
                expected = finished
            state = {"phase": "completed", "stage": "done", "message": "Matriz terminada" if preview else "Análisis terminado",
                     "completed": finished, "total": expected,
                     "elapsedSeconds": round(time.monotonic() - start, 1)}
            # Durable staging before announcing completion, independent of browser polling.
            if request.get("archive_id"):
                archive_replay(request["archive_id"], state, result)
            write_json(folder / "result.json", result)
            write_json(folder / "state.json", state)
            return

        corpus = None
        stat_names = ("hp", "atk", "def", "spa", "spd", "spe")

        def validated(paste, exact=False):
            nonlocal corpus
            blocks = six_blocks(paste)
            has_spread = [any(line.strip().startswith("EVs:") for line in block.splitlines()) for block in blocks]
            has_nature = [any(line.strip().endswith(" Nature") for line in block.splitlines()) for block in blocks]
            if exact and (not all(has_spread) or not all(has_nature)):
                raise ValueError("El Team propio necesita Stat Points y naturalezas explícitos en los seis sets.")
            # Use Showdown's own parse and validation rather than playable_sheet:
            # the latter may silently remove unsupported moves or replace items/abilities.
            sets = validated_sets(paste, FORMAT, parse_only=True)
            if len(sets) != 6 or any(len(s.get("moves", [])) != 4 or not s.get("ability") for s in sets):
                raise ValueError("Se requieren seis Pokémon con cuatro movimientos y habilidad.")
            inferred = 0
            if not exact and (not all(has_spread) or not all(has_nature)):
                if corpus is None:
                    corpus = spread_source(None)
                for i, s in enumerate(sets):
                    if not has_nature[i]:
                        s["nature"] = ""
                guesses = guessed_spreads([sets], corpus)[0]
                for i, s in enumerate(sets):
                    nature, evs = guesses[i]
                    if not has_spread[i]:
                        s["evs"] = dict(zip(stat_names, evs))
                    if not has_nature[i]:
                        s["nature"] = nature
                    if not has_spread[i] or not has_nature[i]:
                        inferred += 1
            checked = validated_sets(json.dumps(sets), FORMAT)
            if len(checked) != 6 or any(len(s.get("moves", [])) != 4 for s in checked):
                raise ValueError("Showdown no devolvió seis sets completos.")
            # Do not repair unsupported battle mechanics: reject them explicitly.
            ve.BattlePool(1).register_team(checked)
            return checked, inferred

        team, _ = validated(request["teamPaste"], exact=True)
        if request.get("kind") == "matchup_replays":
            from openvgc_matchup_demo import generate_demos
            from openvgc_sparring_policy import FastPolicy
            rival, inferred = validated(request["rivalPaste"])
            if not hasattr(ve.BattlePool, "step_traced"):
                raise ValueError("La traza nativa instalada no es compatible.")
            bot = FastPolicy(seed=uuid.uuid4().int % (2**62),
                             bring_mode=request["picker"])
            actual_picker = "value" if bot.value_bring is not None else "head"
            if actual_picker != request["picker"]:
                raise ValueError("El selector Fast no coincide con el del matchup.")
            def demo_progress(label, done, total):
                progress("matchup_replays", "Generando replay · " + label, done, total)
            report = generate_demos([team, rival], request["plan"], bot, demo_progress, mode=request.get("mode", "standard"))
            report.update(checkpoint=checkpoint.name, picker=actual_picker,
                          format=FORMAT, version=VERSION, inferred_sets=inferred)
            write_json(folder / "result.json", report)
            count = len(report["records"])
            target = report["target"]
            state = {"phase": "completed", "stage": "done",
                     "message": "Replays de demostración terminados" if report["complete"] else
                                f"Se completaron {count}/{target} partidas dentro del límite de intentos.",
                     "completed": count, "total": target,
                     "elapsedSeconds": round(time.monotonic() - start, 1)}
            if request.get("sourceId"):
                try:
                    stored = MatchupStore().save_replays(matchup_scope(request), request["sourceId"],
                        request.get("mode", "standard"), request["jobId"], json_safe(report), state)
                    if not stored:
                        state["persistenceWarning"] = "Se conserva el lote anterior o el análisis ya no está vigente."
                except Exception as error:
                    state["persistenceWarning"] = f"No se pudieron guardar los replays: {error}"[:300]
            write_json(folder / "state.json", state)
            return
        if request.get("kind") == "matchup":
            from vgc_suite.core.models import load_agent
            from openvgc_preview_matrix import evaluate_preview_matrix
            progress("preflight", "Validando los sets rivales")
            rival, inferred = validated(request["rivalPaste"])
            device = pick_device()
            progress("loading", "Cargando modelo de selección")
            agent, ckpt = load_agent(checkpoint, device)
            matrix = evaluate_preview_matrix([team, rival],
                {"p1": "paste", "p2": "inferred_spreads" if inferred else "paste"},
                FORMAT, agent, ckpt, progress, refine=request["previewRefine"])
            finished = sum(sum(row) for row in matrix["counts"])
            result = {"engine": "openVGCengine", "version": VERSION,
                      "format": FORMAT, "checkpoint": checkpoint.name, "device": str(device),
                      "mode": "fast", "report": {"format": FORMAT, "preview_matrix": matrix}}
            # Checkpoint the completed matrix before the independent telemetry run.
            # The two samples have different selection distributions; never pool them.
            write_json(folder / "result.json", result)
            from openvgc_matchup_validation import validate_plan, matrix_sample_budget
            detail_started = time.monotonic()
            def detail_progress(msg, done, total):
                elapsed = time.monotonic() - detail_started
                eta = (" · ~%ds restantes" % max(0, elapsed * (total - done) / done)) if done > 0 else ""
                progress("matchup_detail", "Validación · " + msg + eta,
                         done, total, partial=matrix)
            try:
                detail_games = matrix_sample_budget(matrix)
                detail_progress(f"Preparando descubrimiento y confirmación de {detail_games} partidas por método", 0, 3*detail_games+5*min(detail_games,512))
                comparison = validate_plan(team, rival, matrix, checkpoint, device, FORMAT, detail_progress, games=detail_games)
                result["report"]["matchup_detail"] = {
                    "requested_games": comparison["requested_games"],
                    "own_species": [s["species"] for s in team],
                    "opponent": comparison["baseline"],
                    "method": "fast_free_selection",
                    "plan_validation": comparison,
                }
            except Exception as error:
                result["report"]["matchup_detail_error"] = str(error)[:500]
            write_json(folder / "result.json", result)
            state = {"phase": "completed", "stage": "done",
                     "message": "Análisis terminado", "completed": finished, "total": finished,
                     "elapsedSeconds": round(time.monotonic() - start, 1)}
            try:
                if MatchupStore().save_analysis(matchup_scope(request), request["jobId"], json_safe(result), state):
                    state["savedAt"] = MatchupStore().load(matchup_scope(request))["analysis"]["savedAt"]
            except Exception as error:
                state["persistenceWarning"] = f"No se pudo guardar el análisis: {error}"[:300]
            write_json(folder / "state.json", state)
            return
        field, rejected, accepted = [], [], []
        candidates = request["opponents"]
        seen = set()
        for index, row in enumerate(candidates):
            if len(field) >= request["opponentLimit"]:
                break
            progress("preflight", "Validando " + row["id"], index, len(candidates))
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            try:
                sets, inferred = validated(row["teamPaste"])
                field.append((row["id"], sets))
                accepted.append({"id": row["id"], "label": row["label"], "inferredSets": inferred,
                                 "archetypes": row.get("archetypes", [])})
            except Exception as error:
                rejected.append({"id": row["id"], "reason": str(error)[:300]})
        if len(field) < 6:
            raise ValueError("Menos de seis equipos M-D válidos. Revisa el corpus y los errores de legalidad.")
        device = pick_device()
        per = request["gamesPerOpponent"]
        total = len(field) * per
        searched = request["mode"] == "search"
        progress("games", "Simulando con " + str(device), 0, total)
        report = run_validation(
            team, field, checkpoint, games=total, seed=request["seed"],
            dev=device, weights=[1.0] * len(field), field_name="VGCPastes M-D", fmt=None,
            search_games=per if searched else 0,
            progress=lambda msg, done=None, total=None, phase=None:
                progress("games", msg, done, total),
        )
        if not report.get("games") or not report.get("opponents") or not math.isfinite(report["overall"]["score"]):
            raise ValueError("El motor no completó ninguna batalla.")
        result = {"engine": "openVGCengine", "version": VERSION, "format": FORMAT,
                  "checkpoint": checkpoint.name, "device": str(device), "mode": request["mode"],
                  "requestedGames": total, "requestedOpponents": request["opponentLimit"],
                  "accepted": accepted, "rejected": rejected, "report": report}
        write_json(folder / "result.json", result)
        write_json(folder / "state.json", {"phase": "completed", "stage": "done", "message": "Auditoría terminada",
                   "completed": report["games"], "total": total,
                   "elapsedSeconds": round(time.monotonic() - start, 1)})
    except Exception as error:
        write_json(folder / "state.json", {"phase": "error", "stage": "error",
                   "message": str(error)[:1500], "elapsedSeconds": round(time.monotonic() - start, 1)})
        raise


def openvgc_is_running(service):
    job = getattr(service, "openvgc_active_job", None)
    return job is not None and job["process"].poll() is None


def install_routes(app, service):
    from fastapi import HTTPException
    from pydantic import BaseModel, Field
    from typing import Literal

    class Rival(BaseModel):
        id: str = Field(min_length=1, max_length=96)
        label: str = Field(min_length=1, max_length=160)
        teamPaste: str = Field(min_length=1, max_length=16000)

    class Request(BaseModel):
        teamPaste: str = Field(min_length=1, max_length=16000)
        opponents: list[Rival] = Field(min_length=6, max_length=200)
        opponentLimit: int = Field(ge=6, le=100)
        gamesPerOpponent: int = Field(ge=8, le=64)
        mode: Literal["fast", "search"] = "fast"
        seed: int = Field(default=42, ge=0, le=2147483647)
        teamKey: str = Field(default="", max_length=200)

    class ReplayRequest(BaseModel):
        replayUrl: str = Field(min_length=1, max_length=500)
        side: Literal["p1","p2","both"] = "both"
        mode: Literal["fast","search"] = "fast"
        paste_p1: str = Field(default="", max_length=16000)
        paste_p2: str = Field(default="", max_length=16000)
        matrix: bool = True
        previewOnly: bool = False
        previewRefine: bool = False
        jobId: str | None = Field(default=None, pattern=r"^[a-f0-9]{16}$")

    class MatchupRequest(BaseModel):
        teamPaste: str = Field(min_length=1, max_length=16000)
        rivalPaste: str = Field(min_length=1, max_length=16000)
        previewRefine: bool = False
        jobId: str = Field(pattern=r"^[a-f0-9]{16}$")

    class SavedMatchupRequest(BaseModel):
        teamPaste: str = Field(min_length=1, max_length=16000)
        rivalPaste: str = Field(min_length=1, max_length=16000)
        format: str

    class MatchupReplayRequest(BaseModel):
        teamPaste: str = Field(min_length=1, max_length=16000)
        rivalPaste: str = Field(min_length=1, max_length=16000)
        plan: list[int] = Field(min_length=4, max_length=4)
        picker: Literal["head", "value"]
        mode: Literal["standard", "manual"] = "standard"
        sourceId: str | None = Field(default=None, pattern=r"^[a-f0-9]{16}$")
        jobId: str = Field(pattern=r"^[a-f0-9]{16}$")

    jobs = {}
    service.openvgc_active_job = None

    def snapshot(job):
        folder = job["folder"]
        try:
            state = read_json(folder / "state.json")
            if job.get("kind") == "sparring":
                job["last_state"] = state
        except (OSError, ValueError):
            # During atomic replacement on Windows the reader can briefly lose
            # access. Preserve the last acknowledged Sparring revision instead
            # of regressing to queued and losing its battle projection.
            state = job.get("last_state") or {"phase": "queued", "message": "Iniciando motor"}
        code = job["process"].poll()
        if code is not None:
            if job.get("cancelled"):
                state = {"phase": "cancelled", "message": "Simulación cancelada."}
                if job.get("kind") == "matchup":
                    try:
                        saved = read_json(folder / "result.json")
                        if saved.get("report", {}).get("preview_matrix"):
                            if not saved["report"].get("matchup_detail"):
                                saved["report"].setdefault("matchup_detail_error", "Análisis detallado cancelado; se conserva la matriz.")
                            return {"id": job["id"], "phase": "completed", "message": "Matriz conservada", "result": saved}
                    except (OSError, ValueError):
                        pass
            elif state.get("phase") in ACTIVE or (code and state.get("phase") != "error"):
                state = {"phase": "error", "message": "El proceso terminó sin resultado (código %s)." % code}
        if state.get("phase") == "completed" and job.get("kind") != "sparring":
            try:
                state["result"] = read_json(folder / "result.json")
                # Do not launch the automatic replay job while the matchup worker
                # is still releasing its engine/model resources.
                if code is None and job.get("kind") in ("matchup", "matchup_replays"):
                    state["phase"] = "running"
                    state["stage"] = "finalizing"
            except (OSError, ValueError):
                state = {"phase": "error", "message": "Resultado del motor ilegible."}
        return {"id": job["id"], **state}

    @app.get("/openvgc-release/check")
    async def release_check():
        import asyncio
        try:
            return await asyncio.to_thread(check_latest, VERSION)
        except (OSError, ValueError, KeyError) as error:
            raise HTTPException(503, "No se pudo consultar OpenVGC: " + str(error)) from error

    @app.get("/openvgc-audit/health")
    async def health():
        try:
            installation()
        except ValueError as error:
            return {"ready": False, "message": str(error), "version": VERSION, "format": FORMAT}
        active = service.openvgc_active_job
        return {"ready": True, "version": VERSION, "checkpoint": CHECKPOINT, "format": FORMAT,
                "activeJobId": active["id"] if openvgc_is_running(service) and active.get("kind") == "audit" else None,
                "activeTeamKey": active["teamKey"] if openvgc_is_running(service) and active.get("kind") == "audit" else None}

    @app.post("/openvgc-audit")
    async def launch(request: Request):
        if openvgc_is_running(service) or service.active_session is not None or service.active_auto_lab is not None:
            raise HTTPException(409, "Termina la auditoría o Sparring activo antes de iniciar otra simulación.")
        if request.gamesPerOpponent % 2:
            raise HTTPException(422, "Usa un número par de batallas por rival.")
        try:
            root, python = installation()
            six_blocks(request.teamPaste)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        from battle_lab.auto_lab_audit import classify_archetypes
        data = request.model_dump()
        for row in data["opponents"]:
            row["archetypes"] = classify_archetypes(row["teamPaste"])
        return spawn(root, python, data, request.teamKey, "audit")

    @app.post("/openvgc-replay")
    async def launch_replay(request: ReplayRequest):
        if openvgc_is_running(service) or service.active_session is not None or service.active_auto_lab is not None:
            raise HTTPException(409, "Termina la simulación o análisis activo primero.")
        try:
            from battle_lab.openvgc_replay import replay_url
            root, python = installation()
            data = request.model_dump()
            data["replayUrl"] = replay_url(request.replayUrl)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        data["kind"] = "replay"
        job_id = data.pop("jobId", None) or uuid.uuid4().hex[:16]
        if job_id in jobs or archived_replay(job_id) is not None:
            raise HTTPException(409, "El identificador de análisis ya existe.")
        data["archive_id"] = job_id
        return spawn(root, python, data, "", "replay", job_id=job_id)

    @app.post("/openvgc-preview-matrix")
    async def launch_preview_matrix(request: ReplayRequest):
        # A distinct endpoint prevents older runtimes from silently treating a
        # preview request as a normal replay review (Pydantic ignores extras).
        return await launch_replay(request.model_copy(update={"previewOnly": True}))

    @app.post("/openvgc-matchup")
    async def launch_matchup(request: MatchupRequest):
        previous = jobs.get(request.jobId)
        if previous is not None:
            if previous.get("kind") != "matchup" or previous.get("request") != request.model_dump():
                raise HTTPException(409, "Identificador de matchup ya utilizado.")
            return snapshot(previous)
        if openvgc_is_running(service) or service.active_session is not None or service.active_auto_lab is not None:
            raise HTTPException(409, "Termina la simulación o Sparring activo primero.")
        try:
            root, python = installation()
            six_blocks(request.teamPaste)
            six_blocks(request.rivalPaste)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        data = {**request.model_dump(), "kind": "matchup"}
        result = spawn(root, python, data, "", "matchup", job_id=request.jobId)
        jobs[request.jobId]["request"] = request.model_dump()
        return result

    @app.post("/openvgc-matchup/saved")
    async def saved_matchup(request: SavedMatchupRequest):
        if request.format != FORMAT:
            raise HTTPException(409, "Regulación diferente a la del motor.")
        try:
            return MatchupStore().load(matchup_scope(request.model_dump()))
        except Exception as error:
            raise HTTPException(503, "No se pudo recuperar el análisis guardado.") from error

    @app.get("/openvgc-matchup/{job_id}")
    async def matchup_status(job_id: str):
        if job_id not in jobs or jobs[job_id].get("kind") != "matchup":
            raise HTTPException(404, "Matchup no encontrado. Calcula de nuevo para reutilizar la caché.")
        return snapshot(jobs[job_id])

    @app.post("/openvgc-matchup/{job_id}/cancel")
    async def matchup_cancel(job_id: str):
        if job_id not in jobs or jobs[job_id].get("kind") != "matchup":
            raise HTTPException(404, "Matchup no encontrado.")
        return cancel_job(job_id)

    @app.post("/openvgc-matchup-replays")
    async def launch_matchup_replays(request: MatchupReplayRequest):
        if __package__:
            from .openvgc_matchup_demo import checked_plan
        else:
            from openvgc_matchup_demo import checked_plan
        previous = jobs.get(request.jobId)
        if previous is not None:
            if previous.get("kind") != "matchup_replays" or previous.get("request") != request.model_dump():
                raise HTTPException(409, "Identificador de replay ya utilizado.")
            return snapshot(previous)
        if openvgc_is_running(service) or service.active_session is not None or service.active_auto_lab is not None:
            raise HTTPException(409, "Termina la simulación o Sparring activo primero.")
        try:
            root, python = installation()
            six_blocks(request.teamPaste)
            six_blocks(request.rivalPaste)
            checked_plan(request.plan)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        data = {**request.model_dump(), "kind": "matchup_replays"}
        result = spawn(root, python, data, "", "matchup_replays", job_id=request.jobId)
        jobs[request.jobId]["request"] = request.model_dump()
        return result

    @app.get("/openvgc-matchup-replays/{job_id}")
    async def matchup_replays_status(job_id: str):
        if job_id not in jobs or jobs[job_id].get("kind") != "matchup_replays":
            raise HTTPException(404, "Trabajo de replay no encontrado.")
        return snapshot(jobs[job_id])

    @app.post("/openvgc-matchup-replays/{job_id}/cancel")
    async def matchup_replays_cancel(job_id: str):
        if job_id not in jobs or jobs[job_id].get("kind") != "matchup_replays":
            raise HTTPException(404, "Trabajo de replay no encontrado.")
        return cancel_job(job_id)

    def spawn(root, python, data, team_key, kind, job_id=None):
        for old in list(jobs.values()):
            if old["process"].poll() is not None and len(jobs) >= 8:
                old["temp"].cleanup()
                jobs.pop(old["id"], None)
        temp = tempfile.TemporaryDirectory(prefix="pkmn-openvgc-")
        folder = Path(temp.name)
        write_json(folder / "request.json", data)
        try:
            with (folder / "worker.log").open("w", encoding="utf-8") as log:
                process = subprocess.Popen([str(python), str(Path(__file__).resolve()), "--worker",
                                            str(root), str(folder)], cwd=root,
                                           stdout=log, stderr=subprocess.STDOUT,
                                           env={**os.environ, "OPENVGCENGINE_VERSION": VERSION, "OPENVGCENGINE_ROOT": str(root)})
        except OSError as error:
            temp.cleanup()
            raise HTTPException(503, "No se pudo iniciar el Python de openVGCengine.") from error
        job = {"id": job_id or uuid.uuid4().hex[:16], "folder": folder, "temp": temp, "process": process,
               "teamKey": team_key, "kind": kind}
        jobs[job["id"]] = job
        service.openvgc_active_job = job
        return snapshot(job)

    @app.get("/openvgc-replay/{job_id}")
    async def replay_status(job_id: str):
        saved = archived_replay(job_id)
        if saved is not None:
            return saved
        if job_id not in jobs or jobs[job_id].get("kind") != "replay":
            raise HTTPException(404, "Análisis no encontrado.")
        return snapshot(jobs[job_id])

    @app.post("/openvgc-replay/{job_id}/ack")
    async def replay_ack(job_id: str):
        try:
            replay_archive_path(job_id).unlink(missing_ok=True)
        except ValueError:
            raise HTTPException(404, "Análisis no encontrado.") from None
        return {"ok": True}

    @app.post("/openvgc-replay/{job_id}/cancel")
    async def replay_cancel(job_id: str):
        saved = archived_replay(job_id)
        if saved is not None:
            return saved
        if job_id not in jobs or jobs[job_id].get("kind") != "replay":
            raise HTTPException(404, "Análisis no encontrado.")
        return cancel_job(job_id)

    @app.get("/openvgc-audit/{job_id}")
    async def status(job_id: str):
        if job_id not in jobs or jobs[job_id].get("kind") != "audit":
            raise HTTPException(404, "Auditoría no encontrada.")
        return snapshot(jobs[job_id])

    @app.post("/openvgc-audit/{job_id}/cancel")
    async def cancel(job_id: str):
        if job_id not in jobs or jobs[job_id].get("kind") != "audit":
            raise HTTPException(404, "Auditoría no encontrada.")
        return cancel_job(job_id)

    def cancel_job(job_id):
        job = jobs[job_id]
        if job["process"].poll() is None:
            job["cancelled"] = True
            job["process"].terminate()
        return snapshot(job)

    from battle_lab.openvgc_sparring_api import install_sparring_routes
    install_sparring_routes(app, service, snapshot, jobs)

    @app.on_event("shutdown")
    async def shutdown():
        for job in jobs.values():
            process = job["process"]
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)
            job["temp"].cleanup()


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] != "--worker":
        raise SystemExit("Usage: openvgc_audit.py --worker ROOT JOB_DIR")
    worker(Path(sys.argv[2]), Path(sys.argv[3]))

