"""Persistent, content-addressed opening simulation cells. No replay identities or actual picks stored."""
import hashlib
import json
import sqlite3
from contextlib import closing
from pathlib import Path

CACHE_PATH = Path(__file__).resolve().parents[1] / "data" / "openvgc-preview-cells.db"
CACHE_REVISION = 1


def stable(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def canonical_teams(teams):
    ordered = [sorted(team, key=stable) for team in teams]
    swapped = stable(ordered[0]) > stable(ordered[1])
    return (ordered[::-1] if swapped else ordered), swapped


def file_digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def fingerprint(teams, fmt, checkpoint, games, seed, runtime):
    return hashlib.sha256(stable({
        "revision": CACHE_REVISION, "teams": teams, "format": fmt,
        "checkpoint": checkpoint, "games": games, "seed": seed,
        "runtime": runtime, "method": "fast_self_play_balanced_seats",
    }).encode("utf-8")).hexdigest()


def simulate_cached(path, key, cells, games, simulate, progress):
    """Reuse only complete cells; run the existing batch simulator for misses."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    keys = [stable([list(a), list(b)]) for a, b in cells]
    total = len(cells) * games
    points, counts = [0.] * len(cells), [0] * len(cells)
    missing = []
    with closing(sqlite3.connect(path, timeout=30)) as db:
        db.execute("CREATE TABLE IF NOT EXISTS cells (fingerprint TEXT NOT NULL, cell TEXT NOT NULL, points REAL NOT NULL, games INTEGER NOT NULL, PRIMARY KEY(fingerprint,cell))")
        for i, k in enumerate(keys):
            row = db.execute("SELECT points,games FROM cells WHERE fingerprint=? AND cell=?", (key,k)).fetchone()
            if row and row[1] == games and 0 <= row[0] <= games:
                points[i], counts[i] = row
            else:
                missing.append(i)
        reused = len(cells) - len(missing)
        progress(reused * games, total)
        if missing:
            wins, played = simulate([cells[i] for i in missing], lambda done, n: progress(reused * games + done, total))
            if len(wins) != len(missing) or len(played) != len(missing):
                raise ValueError("El motor devolvió un número de cruces inesperado.")
            for i, w, n in zip(missing, wins, played):
                points[i], counts[i] = float(w), int(n)
                if counts[i] == games and 0 <= points[i] <= games:
                    db.execute("INSERT OR IGNORE INTO cells VALUES(?,?,?,?)",(key,keys[i],points[i],counts[i]))
            db.commit()
        progress(reused * games + sum(counts[i] for i in missing), total)
    return points, counts, reused
