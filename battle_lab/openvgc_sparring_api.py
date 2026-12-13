"""Sparring endpoints installed inside the existing loopback Battle Lab API.

Single active OpenVGC process uses the same exclusion slot as audit/replay.
Commands are serialized by the event loop; status polling acknowledges IDs.
"""
from pathlib import Path
import subprocess
import os
import sqlite3
import tempfile
import uuid

from battle_lab.openvgc_sparring_transport import publish_command
from battle_lab.openvgc_sparring_history import HistoryStore


def install_sparring_routes(app, service, snapshot, jobs):
    from fastapi import HTTPException
    from pydantic import BaseModel, Field, StrictInt
    from typing import Literal
    from battle_lab.openvgc_audit import installation, openvgc_is_running, six_blocks, write_json, VERSION

    class Start(BaseModel):
        teamPaste: str = Field(min_length=1, max_length=16000)
        rivalPaste: str = Field(min_length=1, max_length=16000)
        teamId: str = Field(default="", max_length=160)
        isDraft: bool | None = None
        teamVersionId: str = Field(default="", max_length=160)
        teamName: str = Field(default="", max_length=160)
        teamVersionLabel: str = Field(default="", max_length=80)
        rivalLabel: str = Field(default="", max_length=160)
        matchFormat: Literal["bo1", "bo3"] = "bo1"
        bringMode: Literal["head", "value"] = "head"
        turnMode: Literal["fast", "search_opening"] = "fast"

    class SavedVersion(BaseModel):
        id: str = Field(min_length=1, max_length=160)
        paste: str = Field(min_length=1, max_length=16000)

    class HistoryScope(BaseModel):
        teamId: str = Field(default="", max_length=160)
        versionIds: list[str] = Field(default_factory=list, max_length=500)
        savedVersions: list[SavedVersion] = Field(default_factory=list, max_length=500)
        teamVersionId: str = Field(default="", max_length=160)
        teamPaste: str = Field(default="", max_length=16000)
        offset: int = Field(default=0, ge=0, le=1000000)

    history = HistoryStore()

    @app.post("/openvgc-sparring/history")
    async def list_history(request: HistoryScope):
        try:
            rows = history.team_history(request.teamId, request.versionIds, [v.model_dump() for v in request.savedVersions], limit=51, offset=request.offset) if request.teamId else history.list(request.teamVersionId, request.teamPaste, limit=51, offset=request.offset)
            return {"games":rows[:50], "hasMore":len(rows)>50}
        except (OSError, sqlite3.Error) as e:
            raise HTTPException(503, "Historial local no disponible.") from e

    @app.post("/openvgc-sparring/history/{game_id}")
    async def read_history(game_id: str, request: HistoryScope):
        if len(game_id) != 32 or any(c not in "0123456789abcdef" for c in game_id):
            raise HTTPException(404, "Partida no encontrada.")
        try:
            record = history.team_history(request.teamId, request.versionIds, [], game_id=game_id) if request.teamId else history.get(request.teamVersionId, request.teamPaste, game_id)
        except (OSError, sqlite3.Error) as e:
            raise HTTPException(503, "Historial local no disponible.") from e
        if record is None:
            raise HTTPException(404, "Partida no encontrada en este equipo o versión.")
        return record

    @app.post("/openvgc-sparring/history/{game_id}/delete")
    async def delete_history(game_id: str, request: HistoryScope):
        if len(game_id) != 32 or any(c not in "0123456789abcdef" for c in game_id):
            raise HTTPException(404, "Partida no encontrada.")
        if not request.teamId and not (request.teamVersionId and request.teamPaste):
            raise HTTPException(422, "Falta el equipo o la versión de la partida.")
        try:
            removed = history.delete_team_game(request.teamId, request.versionIds, game_id) if request.teamId else history.delete(request.teamVersionId, request.teamPaste, game_id)
        except (OSError, sqlite3.Error) as e:
            raise HTTPException(503, "No se pudo borrar la partida del historial local.") from e
        if not removed:
            raise HTTPException(404, "Partida no encontrada en este equipo o versión.")
        return {"deleted": True, "id": game_id}

    class Command(BaseModel):
        op: Literal["start", "advance", "undo", "rewind", "preview", "preview_hint", "hint", "save", "next_game", "close"]
        revision: StrictInt | None = None
        node: StrictInt | None = None
        bring: list[StrictInt] | None = Field(default=None, max_length=4)
        actions: list[list[StrictInt]] | None = Field(default=None, max_length=2)

    def get_job(job_id):
        job = jobs.get(job_id)
        if job is None or job.get("kind") != "sparring":
            raise HTTPException(404, "Sesión OpenVGC no encontrada.")
        return job

    @app.get("/openvgc-sparring/health")
    async def health():
        try:
            installation()
        except ValueError as e:
            return {"ready": False, "message": str(e)}
        active = service.openvgc_active_job
        return {"ready": True,
                "activeSessionId": active["id"] if openvgc_is_running(service) and active.get("kind") == "sparring" else None,
                "busy": bool(openvgc_is_running(service) or service.active_session is not None or service.active_auto_lab is not None)}

    @app.post("/openvgc-sparring")
    async def launch(request: Start):
        if openvgc_is_running(service) or service.active_session is not None or service.active_auto_lab is not None:
            raise HTTPException(409, "Termina primero la simulación activa.")
        if request.turnMode == "search_opening" and VERSION != "0.3.2":
            raise HTTPException(422, "Search de apertura requiere OpenVGC 0.3.2 activo.")
        try:
            root, python = installation()
            six_blocks(request.teamPaste)
            six_blocks(request.rivalPaste)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e
        for old in list(jobs.values()):
            if old["process"].poll() is not None and len(jobs) >= 8:
                old["temp"].cleanup()
                jobs.pop(old["id"], None)
        temp = tempfile.TemporaryDirectory(prefix="pkmn-openvgc-sparring-")
        folder = Path(temp.name)
        try:
            write_json(folder / "request.json", request.model_dump())
            with (folder / "worker.log").open("w", encoding="utf-8") as log:
                process = subprocess.Popen([str(python), str(Path(__file__).with_name("openvgc_sparring_worker.py").resolve()), str(folder)],
                                           cwd=root, stdout=log, stderr=subprocess.STDOUT,
                                            env={**os.environ, "OPENVGCENGINE_VERSION": VERSION, "OPENVGCENGINE_ROOT": str(root)})
        except OSError as e:
            temp.cleanup()
            raise HTTPException(503, "No se pudo iniciar OpenVGC.") from e
        job = {"id": uuid.uuid4().hex, "folder": folder, "temp": temp, "process": process,
               "teamKey": "", "kind": "sparring", "pending": None, "next_command": 0}
        jobs[job["id"]] = job
        service.openvgc_active_job = job
        return snapshot(job)

    @app.get("/openvgc-sparring/{job_id}")
    async def status(job_id: str):
        job = get_job(job_id)
        state = snapshot(job)
        return {**state, "pendingCommandId": job["pending"] if job["pending"] != state.get("commandId") else None}

    @app.post("/openvgc-sparring/{job_id}/command")
    async def command(job_id: str, request: Command):
        job = get_job(job_id)
        state = snapshot(job)
        if job["process"].poll() is not None or state.get("phase") != "running":
            raise HTTPException(409, "Sesión no activa.")
        if job["pending"] is not None and job["pending"] != state.get("commandId"):
            raise HTTPException(409, "Hay una operación en curso.")
        stage = state.get("stage")
        if request.op != "close":
            if stage == "preview":
                if request.op == "preview_hint":
                    if request.bring is not None or request.revision is not None or request.node is not None or request.actions is not None:
                        raise HTTPException(422, "La pista no acepta selecciones ni posiciones.")
                elif request.op != "start" or request.bring is None or len(request.bring) != 4 or len(set(request.bring)) != 4 or any(not 0 <= i < 6 for i in request.bring):
                    raise HTTPException(422, "Selecciona cuatro Pokémon distintos.")
            elif stage == "battle":
                if request.op in ("start", "preview_hint") or request.revision != state.get("battle", {}).get("revision"):
                    raise HTTPException(409, "Actualiza la posición de combate.")
                if request.op == "next_game" and not state.get("series", {}).get("canContinue"):
                    raise HTTPException(409, "La serie no admite otra partida.")
                if request.op == "preview" and state.get("series", {}).get("mode") == "bo3" and state.get("battle", {}).get("status") in (0,1,2):
                    raise HTTPException(409, "Usa Siguiente partida para continuar la serie.")
                if request.op == "save" and state.get("battle", {}).get("status") not in (0,1,2):
                    raise HTTPException(409, "Solo puedes guardar una partida terminada.")
                if request.op == "hint" and not state.get("battle", {}).get("human_to_move"):
                    raise HTTPException(409, "No hay una decisión propia para analizar.")
                if request.op == "rewind" and request.node is None:
                    raise HTTPException(422, "Falta el turno de destino.")
                if request.op == "advance" and request.actions is not None:
                    if len(request.actions) != 2 or any(len(a) != 2 or not 0 <= a[0] <= 20 or a[1] not in (0, 1) for a in request.actions):
                        raise HTTPException(422, "Acciones inválidas.")
            else:
                raise HTTPException(409, "El modelo está cargando.")
        cid = uuid.uuid4().hex
        try:
            publish_command(job["folder"], job["next_command"], {"id": cid, **request.model_dump()}, write_json)
        except OSError as e:
            # No command acknowledged: the caller can retry the same position.
            raise HTTPException(503, "No se pudo entregar la operación al motor; reintenta.") from e
        job["next_command"] += 1
        job["pending"] = cid
        return {"id": job_id, "commandId": cid}

    @app.post("/openvgc-sparring/{job_id}/cancel")
    async def cancel(job_id: str):
        job = get_job(job_id)
        if job["process"].poll() is None:
            job["cancelled"] = True
            job["process"].terminate()
        return snapshot(job)
