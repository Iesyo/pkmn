"""Real OpenVGC gate for the public-only opening review.

Run with installed OpenVGC Python. Does not use HTTP or modify user teams.
"""
from copy import deepcopy
from pathlib import Path
import runpy
from time import perf_counter

from openvgc_sparring_policy import FastPolicy
from openvgc_sparring_session import Session, capture, require_same
from openvgc_sparring_search import OpeningSearch, legal


def main():
    team = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/openvgc-rewind-smoke.py"))["TEAM"]
    team[-1]["item"] = "Dragon Fang"
    own_bring = [0, 2, 1, 3]
    bot = FastPolicy()
    reviewer = OpeningSearch(bot)
    variants = [deepcopy(team), deepcopy(team)]
    # Same revealed leads and declarations; change hidden spread and reserves.
    variants[1][0]["evs"] = {"hp":32,"spa":32,"spe":2}
    sessions = []
    for rival, bring in zip(variants, ([0,2,1,3],[0,2,4,5])):
        teams = [team, rival]
        session = Session(teams, [own_bring, bring], 4242,
                          bot.bind(teams, [own_bring, bring]))
        sessions.append(session)
    first, second = [s.player_request() for s in sessions]
    assert first == second, "fixture should expose identical public positions"
    chosen = [[15,0],[15,0]]
    assert legal(first, chosen), "fixture Protect pair must be legal"
    state = bot.gen.get_state().clone()
    calls = bot.calls
    start = perf_counter()
    results = []
    for session, req in zip(sessions, (first, second)):
        result = reviewer.compare(req, team, own_bring, chosen)
        assert result is not None, "opening review unavailable: see upstream compatibility"
        assert result["worlds"] == 6 and result["candidates"] >= 2
        assert result["best_score"] >= result["played_score"]
        require_same(capture(session._restore(0)), session._nodes[0].state, "review changed live position")
        results.append({k:v for k,v in result.items() if k != "elapsed_ms"})
        print(f"PASS: opening search {result['worlds']} worlds, {result['candidates']} candidates, {result['elapsed_ms']} ms", flush=True)
    assert results[0] == results[1], "private spread/bring changed public analysis"
    assert bot.calls == calls and bot.torch.equal(state, bot.gen.get_state()), "review consumed rival RNG"
    print(f"PASS: public-only Search, same output across hidden variants; {(perf_counter()-start):.2f}s", flush=True)


if __name__ == "__main__":
    main()
