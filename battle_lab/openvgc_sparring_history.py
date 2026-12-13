"""Separate local SQLite history for completed native OpenVGC Sparring games.

Never imports Teams, matches, competitive stats, or the Showdown replay store.
Only public snapshots, actual human decisions, observed opponent events, own
paste and recorded model scores are stored. No battle RNG or private rival stats.
"""
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import sqlite3

SCHEMA = "pkmn.openvgc.sparring.v1"
DB_PATH = Path(__file__).resolve().parents[1] / "data" / "openvgc-sparring.db"


def paste_key(paste):
    # Preserve set and move order: native legal action indices depend on them.
    return sha256(paste.replace("\r\n", "\n").replace("\r", "\n").strip().encode("utf-8")).hexdigest()


class HistoryStore:
    def __init__(self, path=DB_PATH):
        self.path = Path(path)

    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=5)
        try:
            db.execute("""CREATE TABLE IF NOT EXISTS sparring_games (
                id TEXT PRIMARY KEY, version_id TEXT NOT NULL, paste_key TEXT NOT NULL,
                played_at TEXT NOT NULL, rival_label TEXT NOT NULL, result TEXT NOT NULL,
                turns INTEGER NOT NULL, assisted INTEGER NOT NULL, payload TEXT NOT NULL
            )""")
            db.execute("CREATE INDEX IF NOT EXISTS sparring_version_history ON sparring_games(version_id, paste_key, played_at DESC)")
            db.commit()
            return db
        except Exception:
            db.close()
            raise

    def save(self, record):
        if record["schema"] != SCHEMA or record["source"] != "sparring":
            raise ValueError("Unsupported Sparring archive")
        if record["result"] not in ("win","loss","tie") or not record["positions"] or record["positions"][-1]["status"] not in (0,1,2):
            raise ValueError("Only completed battles may enter history")
        if not record["team_version_id"]:
            raise ValueError("Missing team version")
        payload = json.dumps(record, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        with closing(self.connect()) as db, db:
            db.execute("""INSERT INTO sparring_games
                (id,version_id,paste_key,played_at,rival_label,result,turns,assisted,payload)
                VALUES (?,?,?,?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET played_at=excluded.played_at,
                    result=excluded.result, turns=excluded.turns, assisted=excluded.assisted,
                    payload=excluded.payload
                WHERE sparring_games.version_id=excluded.version_id
                  AND sparring_games.paste_key=excluded.paste_key""",
                (record["id"], record["team_version_id"], paste_key(record["own_paste"]),
                 record["played_at"], record["rival_label"], record["result"],
                 record["turns"], int(record["assisted"]), payload))

    def list(self, version_id, paste, *, limit=50, offset=0):
        with closing(self.connect()) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("""SELECT id,played_at,rival_label,result,turns,assisted
                FROM sparring_games WHERE version_id=? AND paste_key=?
                ORDER BY played_at DESC,id DESC LIMIT ? OFFSET ?""",
                (version_id, paste_key(paste), limit, offset)).fetchall()
            return [dict(row, assisted=bool(row["assisted"])) for row in rows]

    @staticmethod
    def _team_scope(team_id, version_ids):
        ids = list(dict.fromkeys(version_ids))
        clauses = ["json_extract(payload, '$.team_id') = ?"]
        args = [team_id]
        if ids:
            clauses.append("(COALESCE(json_extract(payload, '$.team_id'), '') = '' AND version_id IN (" + ",".join("?" for _ in ids) + "))")
            args.extend(ids)
        return "(" + " OR ".join(clauses) + ")", args

    def team_history(self, team_id, version_ids, saved_versions, *, game_id=None, limit=50, offset=0):
        """Group by stable team ID; legacy archives may be linked by known version IDs only."""
        where, args = self._team_scope(team_id, version_ids)
        with closing(self.connect()) as db:
            if game_id is not None:
                row = db.execute("SELECT payload FROM sparring_games WHERE " + where + " AND id=?", (*args, game_id)).fetchone()
                return json.loads(row[0]) if row else None
            rows = db.execute("SELECT payload FROM sparring_games WHERE " + where + " ORDER BY played_at DESC,id DESC LIMIT ? OFFSET ?", (*args, limit, offset)).fetchall()
        result = []
        known = {v["id"]: paste_key(v["paste"]) for v in saved_versions}
        for (payload,) in rows:
            r = json.loads(payload)
            draft = r.get("is_draft")
            inferred = draft is None
            if inferred:
                draft = known.get(r["team_version_id"]) != paste_key(r["own_paste"])
            sheets = r.get("visible_sheets", {})
            result.append({**{k:r[k] for k in ("id","played_at","rival_label","result","turns","assisted")},
                           "team_version_label":r.get("team_version_label",""), "is_draft":draft, "draft_inferred":inferred,
                           "series_id":r.get("series_id"), "game_number":r.get("game_number"),
                           "match_format":r.get("match_format","bo1"), "series_score":r.get("series_score"),
                           "own_species":[m["species"] for m in sheets.get("p1", [])],
                           "rival_species":[m["species"] for m in sheets.get("p2", [])]})
        return result

    def delete_team_game(self, team_id, version_ids, game_id):
        """Delete only an archive belonging to this same history scope."""
        if not team_id:
            raise ValueError("Missing team ID")
        where, args = self._team_scope(team_id, version_ids)
        with closing(self.connect()) as db, db:
            return db.execute("DELETE FROM sparring_games WHERE " + where + " AND id=?",
                              (*args, game_id)).rowcount == 1

    def delete(self, version_id, paste, game_id):
        """Legacy exact-version scope; never delete by game ID alone."""
        if not version_id or not paste:
            raise ValueError("Missing version or paste")
        with closing(self.connect()) as db, db:
            return db.execute("DELETE FROM sparring_games WHERE id=? AND version_id=? AND paste_key=?",
                              (game_id, version_id, paste_key(paste))).rowcount == 1

    def get(self, version_id, paste, game_id):
        with closing(self.connect()) as db:
            row = db.execute("SELECT payload FROM sparring_games WHERE id=? AND version_id=? AND paste_key=?",
                             (game_id, version_id, paste_key(paste))).fetchone()
            return json.loads(row[0]) if row else None


def completed_record(session, metadata, game_id, checkpoint, evaluations):
    """Export only the committed ancestry and its associated model observations."""
    if __package__:
        from .openvgc_release import selected
    else:
        from openvgc_release import selected
    version = selected()[0]
    replay = session.export_public_replay(evaluations)
    final = replay["positions"][-1]
    if final["status"] not in (0,1,2):
        raise ValueError("Battle is not completed")
    return {
        "schema": SCHEMA, "source":"sparring", "id":game_id,
        "engine":"openVGCengine", "engine_version":version,
        "format":"gen9championsvgc2026regmd", "checkpoint":checkpoint,
        "team_id":metadata.get("teamId") or None, "is_draft":metadata.get("isDraft"),
        "team_version_id":metadata["teamVersionId"], "team_name":metadata.get("teamName",""),
        "team_version_label":metadata.get("teamVersionLabel",""),
        "own_paste":metadata["teamPaste"], "rival_label":metadata.get("rivalLabel") or "Rival",
        "played_at":datetime.now(timezone.utc).isoformat(),
        "result":{0:"win",1:"loss",2:"tie"}[final["status"]],
        "turns":max((p["resolved_turn"] or 0 for p in replay["positions"]), default=0),
        **replay,
    }
