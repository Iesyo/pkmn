"""Replay Analyzer adapter for the pinned OpenVGC runtime.

Only official Showdown replay links; no local files, Ledger or arbitrary URLs.
"""
import re
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler


def replay_url(value):
    try:
        url = urlsplit(value.strip())
        if (url.scheme != "https" or url.netloc.lower() != "replay.pokemonshowdown.com"
                or url.query or url.fragment):
            raise ValueError()
        ident = url.path.strip("/")
        ident = re.sub(r"\.(json|log)$", "", ident, flags=re.I)
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9-]{1,199}", ident):
            raise ValueError()
        return "https://replay.pokemonshowdown.com/" + ident
    except (ValueError, AttributeError):
        raise ValueError("Se requiere un enlace HTTPS de replay.pokemonshowdown.com.") from None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_log(url):
    from urllib.error import HTTPError, URLError
    try:
        with build_opener(NoRedirect).open(Request(replay_url(url) + ".log",
                headers={"User-Agent":"LikeNoOneEverWas Replay Analyzer"}), timeout=20) as response:
            data = response.read(5_000_001)
    except (HTTPError, URLError) as exc:
        raise ValueError("No se pudo descargar el replay de Showdown. Comprueba que el enlace esté publicado y accesible.") from exc
    if len(data) > 5_000_000:
        raise ValueError("Replay demasiado grande.")
    return data.decode("utf-8-sig")


_NATURES = {n.lower(): n for n in (
    "Hardy", "Lonely", "Brave", "Adamant", "Naughty", "Bold", "Docile",
    "Relaxed", "Impish", "Lax", "Timid", "Hasty", "Serious", "Jolly",
    "Naive", "Modest", "Mild", "Quiet", "Bashful", "Rash", "Calm",
    "Gentle", "Sassy", "Careful", "Quirky",
)}


def _species_id(value):
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def _nature(value):
    return _NATURES.get(str(value or "").strip().lower())


def public_sheet_natures(raw):
    """Read the explicit nature field from public Showdown packed showteam records."""
    observations = {"p1": {}, "p2": {}}
    lines = iter(raw.splitlines())
    for line in lines:
        if line.startswith("|split|"):
            next(lines, None)
            line = next(lines, "")
        if not line.startswith("|showteam|"):
            continue
        parts = line.split("|", 3)
        if len(parts) != 4 or parts[2] not in observations:
            continue
        team = {}
        for packed in parts[3].split("]"):
            fields = packed.split("|")
            if len(fields) < 6:
                continue
            species = _species_id(fields[1] or fields[0])
            if species:
                team.setdefault(species, []).append(_nature(fields[5]))
        for species, values in team.items():
            observations[parts[2]].setdefault(species, set()).update(
                values if len(values) == 1 else [None]
            )
    return {side: {species: next(iter(values)) for species, values in team.items()
                   if len(values) == 1 and None not in values}
            for side, team in observations.items()}


def visible_team_sets(sets, source, declared_natures):
    """Export only supplied or published facts, not model-inferred nature defaults."""
    visible = []
    for st in sets:
        entry = {"species": st.get("species", ""), "ability": st.get("ability", ""),
                 "item": st.get("item", ""), "moves": list(st.get("moves") or []),
                 "source": source}
        nature = declared_natures.get(_species_id(entry["species"]))
        if nature:
            entry["nature"] = nature
        visible.append(entry)
    return visible


def public_playback_log(raw):
    # Only battle events from the already downloaded public replay; no chat or HTML.
    playback_commands = {"turn", "switch", "drag", "replace", "move", "-damage", "-heal", "-sethp", "faint",
                         "detailschange", "-formechange", "-status", "-curestatus", "swap", "-mega",
                         "-weather", "-fieldstart", "-fieldend", "-sidestart", "-sideend", "win", "tie",
                         "-boost", "-unboost", "-setboost", "-clearboost", "-clearnegativeboost", "-clearpositiveboost", "-clearallboost",
                         "-singleturn", "-activate", "-start", "-end", "-fail", "-miss", "-crit",
                         "-immune", "-supereffective", "-resisted", "cant"}
    public_lines = []
    source_lines = iter(raw.splitlines())
    for line in source_lines:
        if line.startswith("|split|"):
            next(source_lines, None)  # private representation
            line = next(source_lines, "")  # public representation
        if line.startswith("|") and line.split("|", 2)[1] in playback_commands:
            public_lines.append(line)
    return "\n".join(public_lines)


def analyze_replay(request, checkpoint, device, progress):
    from vgc_suite.core.replay import load_replay
    from vgc_suite.core.positions import walk
    from vgc_suite.core.analysis import analyze
    from vgc_suite.core.models import load_agent
    from vgc_suite.core.teams import validated_sets
    from vgc_suite.formats import FORMATS, IN_ANALYZER, CURRENT
    from vgc_trainer.formats import base_id
    from vgc_trainer.showdown.tracker import to_id

    source = replay_url(request["replayUrl"])
    progress("replay", "Descargando replay de Showdown")
    raw = fetch_log(source)
    log = load_replay(raw)
    log.source = source
    # Never use upstream's fallback to CURRENT for an unrecognized tier.
    fmt = base_id(log.fmt.partition("@@@")[0])
    if fmt != CURRENT or fmt not in IN_ANALYZER:
        raise ValueError("Primera versión: solo replays de la regulación M-D. Formato detectado: " + (log.fmt or "desconocido"))
    if "|gametype|doubles" not in log.lines or not all(len(log.species.get(s, [])) == 6 for s in ("p1", "p2")):
        raise ValueError("Se requiere un replay de dobles con Team Preview completo.")
    if not any(line.startswith(("|win|", "|tie|")) for line in log.lines):
        raise ValueError("El replay no contiene un resultado final.")
    sides = ["p1", "p2"] if request["side"] == "both" else [request["side"]]
    own = {}
    sheet_natures = public_sheet_natures(raw)
    paste_natures = {}
    for side in ("p1", "p2"):
        paste = request.get("paste_" + side, "").strip()
        if not paste:
            continue
        sets = validated_sets(paste, fmt, parse_only=True)
        if len(sets) != 6 or sorted(to_id(s["species"]) for s in sets) != sorted(to_id(s) for s in log.species[side]):
            raise ValueError("El paste de " + side + " no coincide con el roster del replay.")
        if any(len(s.get("moves", [])) != 4 or not s.get("ability") for s in sets):
            raise ValueError("El paste necesita seis sets completos.")
        blocks = re.split(r"\n\s*\n", paste.replace("\r\n", "\n"))
        if len(blocks) != 6 or not all(any(l.strip().startswith("EVs:") for l in b.splitlines()) and any(l.strip().endswith(" Nature") for l in b.splitlines()) for b in blocks):
            raise ValueError("El paste opcional debe incluir SP y naturalezas explícitos; déjalo vacío para inferirlos.")
        paste_natures[side] = {_species_id(st["species"]): _nature(st.get("nature")) for st in sets}
        import json
        own[side] = validated_sets(json.dumps(sets), fmt)
    progress("loading", "Cargando modelo de análisis")
    agent, ckpt = load_agent(checkpoint, device)
    if request.get("previewOnly"):
        from openvgc_preview_matrix import analyze_opening
        return {"format": fmt, "preview_matrix": analyze_opening(log, own, raw, fmt, agent, ckpt, progress, refine=request.get("previewRefine", False))}
    progress("positions", "Reconstruyendo posiciones y decisiones", 0, len(sides))
    decisions = {}
    for i, s in enumerate(sides):
        decisions[s] = walk(log, s, own.get(s))
        progress("positions", "Posiciones reconstruidas", i+1, len(sides))
    if not all(decisions.values()):
        raise ValueError("No se encontraron decisiones analizables para todos los lados elegidos.")
    progress("policy", "Evaluando decisiones con la política")
    result = analyze(log, decisions, agent, str(ckpt))
    result["format"] = fmt
    result["format_name"] = FORMATS[fmt].short
    result["species"] = log.species
    # Only actual provided or published sets, never the guessed sets used for inference.
    result["visible_sets"] = {
        s: visible_team_sets(own.get(s) or log.sheets.get(s) or [],
                             "paste" if s in own else "sheet",
                             paste_natures[s] if s in own else sheet_natures[s])
        for s in ("p1", "p2")
    }
    result["nature_evidence_version"] = 2
    result["set_evidence"] = {s: ("paste" if s in own else "sheet_with_inferred_spreads" if log.sheets.get(s) else "inferred") for s in ("p1","p2")}
    # Expose official turn narration and the searched review, not fabricated outcomes.
    from vgc_suite.game_views import view_from_lines
    view = view_from_lines(log.lines, sides[0], [])
    result["narration"] = {"me":sides[0], "result":view["result"], "turns":view["turns"]}
    result["playback_log"] = public_playback_log(raw)
    if request["mode"] == "search":
        from vgc_suite.core.bundle import path as pinned, live_search
        from vgc_suite.core.review import SEARCHES, review
        search = live_search(agent, 0)
        search.load_reply_policy(str(pinned("reply_policy")))
        search.load_foe_preview(str(pinned("preview_head")))
        done, total = [0], len(result["turns"])
        def step(message):
            done[0] += 1
            progress("review", message, min(done[0], total), total)
        progress("review", "Preparando búsqueda por turno", 0, total)
        rv = review(log, sides, agent, search, str(ckpt), n=SEARCHES, own=own, progress=step)
        by = {(t["turn"],t["side"]):t for t in rv["turns"]}
        for t in result["turns"]:
            x = by.get((t["turn"],t["side"]), {})
            for key in ("search","chance","swing"):
                if key in x:
                    t[key] = x[key]
        result["review"] = {"n":SEARCHES,"band":rv["band"]}
        result["luck"] = rv["luck"]
        result["fits"] = rv.get("fits", {})
        if request.get("matrix", True):
            from openvgc_replay_matrix import add_matrices
            try:
                add_matrices(log, sides, own, result, search, progress)
            except Exception as exc:
                import traceback
                traceback.print_exc()
                result["matrix_note"] = "No se pudo calcular la matriz: " + str(exc)[:250]
        else:
            result["matrix_note"] = "Matrices desactivadas en esta ejecución."
    return result
