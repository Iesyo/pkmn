"""Server-side best-of-three score; current result is provisional until next game."""
from uuid import uuid4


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
