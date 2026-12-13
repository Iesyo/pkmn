"""Server-side best-of-three score; current result is provisional until next game."""
from uuid import uuid4
import math


def native_chaos_lines(replay):
    """Translate only confirmed native public crit/miss events to the upstream
    chaos.py protocol. Traverse committed ancestry, not abandoned branches.
    Unknown or ambiguous events are not invented. No private HP or picks.
    """
    lines = []
    valid = {"p1a", "p1b", "p2a", "p2b"}
    for position in replay.get("positions", []):
        for frame in position.get("timeline", []):
            for detail in frame.get("details", []):
                source, target = detail.get("slot"), detail.get("target")
                if source not in valid or target not in valid:
                    continue
                kind = detail.get("kind")
                if kind == "miss":
                    lines.append("|-miss|" + source + ": actor|" + target + ": target")
                elif kind in ("hit", "substitute") and detail.get("critical") is True:
                    lines.append("|-crit|" + target + ": target")
    return lines


def rival_lead_history(history, status, rival_bring, *, chaos=0.0):
    """Prospective history from the rival's own lead and completed result only.

    Chaos is the observable native crit/miss subtotal passed through
    upstream net_bad_luck; unsupported luck events are not estimated.
    Ties are neutral and do not count as losses.
    """
    if status not in (0, 1, 2):
        raise ValueError("Game is not completed")
    if len(rival_bring) != 4 or len(set(rival_bring)) != 4 or any(
            type(i) is not int or not 0 <= i < 6 for i in rival_bring):
        raise ValueError("Invalid rival bring")
    if not math.isfinite(chaos):
        raise ValueError("Invalid chaos score")
    previous = list(history)
    if status == 2:
        return previous
    return previous + [{"lead": list(rival_bring[:2]), "won": status == 1, "chaos": float(chaos)}]


class SparringSeries:
    def __init__(self, mode="bo1"):
        if mode not in ("bo1", "bo3"):
            raise ValueError("Invalid match format")
        self.mode = mode
        self.id = uuid4().hex
        self.results = []

    @property
    def game(self):
        return len(self.results) + 1

    def view(self, status=None):
        results = self.results + ([status] if status in (0, 1, 2) else [])
        human, rival = results.count(0), results.count(1)
        target = 2 if self.mode == "bo3" else 1
        finished = human >= target or rival >= target or (self.mode == "bo1" and bool(results))
        return {"id": self.id, "mode": self.mode, "game": self.game,
                "humanWins": human, "rivalWins": rival, "finished": finished,
                "results": ["win" if r == 0 else "loss" if r == 1 else "tie" for r in results],
                "canContinue": self.mode == "bo3" and status in (0, 1, 2) and not finished}

    def advance(self, status):
        if not self.view(status)["canContinue"]:
            raise ValueError("Cannot advance series")
        self.results.append(status)
