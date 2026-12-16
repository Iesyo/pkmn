"""Local durable matchup reports and independent replay batches."""
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3

DB_PATH = Path(__file__).resolve().parents[1] / "data" / "openvgc-matchups.db"


def scope_key(request, format, version, checkpoint):
    # Keep set order: plan indices refer to the validated team order.
    def normalized(paste):
        return "\n".join(line.rstrip() for line in paste.replace("\r\n", "\n").strip().split("\n"))
    identity = [format, version, checkpoint, normalized(request["teamPaste"]), normalized(request["rivalPaste"])]
    return hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode("utf-8")).hexdigest()


class MatchupStore:
    def __init__(self, path=DB_PATH):
        self.path = Path(path)

    @contextmanager
    def connection(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=10)
        try:
            db.execute("""CREATE TABLE IF NOT EXISTS matchup
                         (scope TEXT PRIMARY KEY, analysis_id TEXT NOT NULL, analysis TEXT NOT NULL,
                          standard TEXT, manual TEXT)""")
            with db:
                yield db
        finally:
            db.close()

    def load(self, scope):
        with self.connection() as db:
            row = db.execute("SELECT analysis, standard, manual FROM matchup WHERE scope=?", (scope,)).fetchone()
        if not row:
            return {"analysis": None, "standard": None, "manual": None}
        return dict(zip(("analysis", "standard", "manual"), (json.loads(value) if value else None for value in row)))

    @staticmethod
    def stamped(job_id, result, state):
        return json.dumps({"id": job_id, **state, "result": result,
                           "savedAt": datetime.now(timezone.utc).isoformat()}, ensure_ascii=False, allow_nan=False)

    def save_analysis(self, scope, job_id, result, state):
        if not result.get("report", {}).get("matchup_detail", {}).get("plan_validation"):
            return False
        payload = self.stamped(job_id, result, state)
        with self.connection() as db:
            db.execute("""INSERT INTO matchup(scope, analysis_id, analysis) VALUES(?,?,?)
                          ON CONFLICT(scope) DO UPDATE SET analysis_id=excluded.analysis_id,
                          analysis=excluded.analysis, standard=NULL, manual=NULL
                          WHERE matchup.analysis_id != excluded.analysis_id""", (scope, job_id, payload))
        return True

    def save_replays(self, scope, source_id, mode, job_id, result, state):
        if mode not in ("standard", "manual"):
            raise ValueError("Modo de replay inválido.")
        payload = self.stamped(job_id, result, state)
        with self.connection() as db:
            # Never attach a batch to a superseded analysis. Preserve a complete
            # batch when a retry for the same mode fails to reach ten games.
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(f"SELECT {mode} FROM matchup WHERE scope=? AND analysis_id=?", (scope, source_id)).fetchone()
            if not row:
                return False
            previous = json.loads(row[0]) if row[0] else None
            if previous and previous["result"]["complete"] and not result["complete"]:
                return False
            db.execute(f"UPDATE matchup SET {mode}=? WHERE scope=? AND analysis_id=?", (payload, scope, source_id))
        return True
