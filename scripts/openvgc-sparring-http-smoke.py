"""Loopback integration smoke. Run after restarting the Battle Lab service.
Uses a regulation-legal adaptation of the mechanical fixture, not real user teams.
"""
import json
from pathlib import Path
import runpy
import time
import uuid
from urllib.request import Request, urlopen
from urllib.error import HTTPError

BASE = "http://127.0.0.1:8765"


def call(path, data=None, expected=200):
    request = Request(BASE + path, data=None if data is None else json.dumps(data).encode(),
                      headers={"Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=10) as response:
            if response.status != expected:
                raise AssertionError(response.status)
            return json.load(response)
    except HTTPError as e:
        if e.code != expected:
            raise RuntimeError(f"{path}: HTTP {e.code} {e.read().decode()}") from e
        return json.load(e)


def wait(path, condition, timeout=90):
    start = time.monotonic()
    while time.monotonic() - start < timeout:
        state = call(path)
        if state["phase"] == "error":
            raise RuntimeError(state.get("message", "Worker failed"))
        if condition(state):
            return state
        time.sleep(.1)
    raise TimeoutError("Timed out waiting for session worker")


def paste_fixture():
    team = runpy.run_path(str(Path(__file__).resolve().with_name("openvgc-rewind-smoke.py")))["TEAM"]
    labels = dict(hp="HP", atk="Atk", def_="Def", spa="SpA", spd="SpD", spe="Spe")
    labels["def"] = "Def"
    blocks = []
    for mon in team:
        evs = " / ".join(f"{n} {labels[k]}" for k, n in mon["evs"].items() if n)
        # Native registration accepts Clear Amulet in the mechanical fixture,
        # but the M-D Showdown validator correctly rejects it. HTTP tests must
        # use a legal paste; keep the previously verified mechanical fixture intact.
        item = "Dragon Fang" if mon["species"] == "Garchomp" else mon["item"]
        blocks.append("\n".join([f"{mon['species']} @ {item}", f"Ability: {mon['ability']}",
                                 "Level: 50", "EVs: " + evs, mon["nature"] + " Nature",
                                 *["- " + move for move in mon["moves"]]]))
    return "\n\n".join(blocks)


def main():
    health = call("/openvgc-sparring/health")
    assert health["ready"] and not health["busy"], health
    paste = paste_fixture()
    scope = {"teamVersionId":"smoke-"+uuid.uuid4().hex, "teamPaste":paste}
    state = call("/openvgc-sparring", {**scope, "rivalPaste": paste})
    path = "/openvgc-sparring/" + state["id"]
    try:
        preview = wait(path, lambda s: s.get("stage") == "preview")
        assert len(preview["preview"]["own"]) == 6
        assert len(preview["preview"]["opponent"]) == 6
        allowed = {"species", "item", "ability", "moves", "nature"}
        assert all(set(m) <= allowed and m.get("nature") and len(m["moves"]) == 4 for m in preview["preview"]["opponent"])
        assert "seed" not in preview and "bring" not in preview
        call("/openvgc-sparring", {"teamPaste": paste, "rivalPaste": paste}, expected=409)

        def command(data):
            ack = call(path + "/command", data)
            return wait(path, lambda s: s.get("commandId") == ack["commandId"])

        state = command({"op": "start", "bring": [0, 1, 2, 3]})
        assert not state.get("error"), state
        first = state["battle"]
        call(path + "/command", {"op":"save","revision":first["revision"]}, expected=409)
        assert call("/openvgc-sparring/history",scope)["games"] == []
        assert first["node"] == 0 and first["revision"] == 0
        evaluation = state["evaluation"]
        assert evaluation["source"] == "Fast" and evaluation["revision"] == 0 and evaluation["node"] == 0
        assert 0 <= evaluation["score"] <= 1 and first["assisted"] and not state.get("hint")
        hinted = command({"op": "hint", "revision": 0})
        assert not hinted.get("error"), hinted
        assert hinted["hint"]["revision"] == 0 and hinted["evaluation"] == evaluation
        assert hinted["battle"] == first
        assert len(first["visible_sheets"]["p2"]) == 6
        assert all(set(m) == allowed and m.get("nature") for m in first["visible_sheets"]["p2"])
        assert first["visible_sheets"]["p2"] == preview["preview"]["opponent"]
        assert all(m.get("nature") for m in first["visible_sheets"]["p1"])
        # Select legal normal move actions from the first-turn engine masks.
        actions = []
        for bits in first["actions"]:
            legal = [i for i in range(16) if bits & (1 << i)]
            assert legal
            actions.append([legal[0], 0])
        state = command({"op": "advance", "revision": 0, "actions": actions})
        assert not state.get("error"), state
        assert state["battle"]["revision"] == 1
        assert state["evaluation"]["revision"] == 1 and not state.get("hint")
        call(path + "/command", {"op": "undo", "revision": 0}, expected=409)
        state = command({"op": "undo", "revision": 1})
        assert not state.get("error"), state
        restored = state["battle"]
        assert restored["node"] == 0 and restored["revision"] == 2 and restored["assisted"]
        assert state["evaluation"]["revision"] == 2 and abs(state["evaluation"]["score"] - evaluation["score"]) < 1e-4
        for field in ("own", "opponent", "field", "actions"):
            assert first[field] == restored[field], field
        returned = command({"op": "preview", "revision": restored["revision"]})
        assert returned["stage"] == "preview" and not returned.get("error") and "battle" not in returned, returned
        assert returned["preview"] == preview["preview"]
        restarted = command({"op": "start", "bring": [2, 3, 0, 1]})
        assert not restarted.get("error"), restarted
        fresh = restarted["battle"]
        assert fresh["node"] == 0 and fresh["revision"] > restored["revision"] and fresh["assisted"]
        assert fresh["own"]["active"] != []
        assert all(m["hp"] == m["max_hp"] for m in fresh["own"]["mons"])
        call(path + "/command", {"op": "preview", "revision": restored["revision"]}, expected=409)
        closed = command({"op": "close"})
        assert closed["phase"] == "completed"
        assert call("/openvgc-sparring/history",scope)["games"] == []
        print("PASS: HTTP preview, runtime exclusion, legal action, stale rejection, undo, return to preview, restart, close", flush=True)
    finally:
        call(path + "/cancel", {})


if __name__ == "__main__":
    main()
