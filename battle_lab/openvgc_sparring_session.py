"""Server-side OpenVGC Sparring session, independent of Showdown.

The pool, complete snapshots, joint actions and RNG seed are private runtime data.
Only player_request() is a player-facing projection; never expose the journal
or inspect() directly. This module does not register HTTP routes or write stats.
Run the real mechanical gate with:
    python battle_lab/openvgc_sparring_session.py --smoke
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from dataclasses import dataclass
import re
import runpy
from pathlib import Path
from threading import RLock
from time import perf_counter

import numpy as np

from openvgc_sparring_view import observe_view, check_projection, public_actions, check_public_actions, observed_roster, check_observed_roster, assert_public_active_contract
from openvgc_sparring_log import side_timers, initial_log, resolution_log, project_details

FORMAT = "gen9championsvgc2026regmd"
PASS = (20, 0)
MAX_NODES = 512
FAINT_SEQ = re.compile(r"(?m)^(\s*faint_seq: )(\d+)(,)$")


def canonical_dump(value):
    # Global counter in v0.3.0; preserve order, equality and special 0/1.
    ids = sorted({int(m[2]) for m in FAINT_SEQ.finditer(value) if int(m[2]) > 1})
    ranks = {v: i + 2 for i, v in enumerate(ids)}
    return FAINT_SEQ.sub(lambda m: m[1] + str(ranks.get(int(m[2]), int(m[2]))) + m[3], value)


def masks(pool):
    a = np.zeros((1, 2, 2), np.uint32)
    m = np.zeros_like(a, dtype=np.bool_)
    t = np.zeros((1, 2), np.bool_)
    s = np.zeros((1, 2), np.uint8)
    g = np.zeros_like(a)
    f = np.zeros_like(a)
    k = np.zeros_like(a, dtype=np.uint8)
    pool.masks(a, m, t, s, g, f, k)
    return tuple(x.tolist()[0] for x in (a, m, t, s, g, f, k))


def capture(pool):
    status = np.zeros(1, np.int8)
    pool.status(status)
    if int(status[0]) not in (-1, 0, 1, 2):
        raise RuntimeError("OpenVGC returned invalid battle status")
    return (deepcopy(pool.inspect(0)), canonical_dump(pool.dump(0)), masks(pool), int(status[0]))


def joint_choice(value):
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        raise ValueError("expected two slot actions")
    out = []
    for item in value:
        if not isinstance(item, (list, tuple)) or len(item) != 2:
            raise ValueError("expected [action, mega] per slot")
        a, mega = item
        if type(a) is not int or not 0 <= a <= 20 or type(mega) not in (bool, int) or mega not in (0, 1):
            raise ValueError("invalid action or mega flag")
        out.append((a, int(mega)))
    return tuple(out)


def step(pool, joint):
    pool.step(np.array(joint, dtype=np.int32).reshape(1, 2, 2, 2))
    errors = pool.errors()
    if errors:
        raise RuntimeError("OpenVGC step failed: " + str(errors))
    return capture(pool)


@dataclass(frozen=True)
class _Node:
    parent: int | None
    joint: tuple | None
    state: tuple
    public: dict
    actions_taken: tuple = ()
    timeline: tuple = ()
    log_entries: tuple = ()
    rival_seen: dict | None = None


class StaleRevision(ValueError):
    pass


_warmup_lock = RLock()
_warmed_factories = set()


def warm_faint_counter(factory):
    """Reserve native global faint IDs 0/1 outside live games.

    v0.3.0 uses a process-global AtomicU32 starting at zero. Its turn logic
    also uses literal zero and max(1), so the initial allocations cannot be
    normalized away safely. Use a disposable deterministic mechanical fixture
    before creating the first real session. No user teams or policy involved.
    """
    with _warmup_lock:
        if factory in _warmed_factories:
            return
        fixture = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/openvgc-rewind-smoke.py"))
        team = fixture["TEAM"]
        pool = factory(1)
        pair = tuple(pool.register_team(deepcopy(team), FORMAT) for _ in range(2))
        pool.reset([0], [pair], [[[0, 1, 2, 3], [0, 1, 2, 3]]], [4242])
        pool.set_open_sheets([0], True)
        for i in range(100):
            before = capture(pool)
            if sum(m["hp"] == 0 for side in before[0]["sides"] for m in side["mons"]) >= 2:
                _warmed_factories.add(factory)
                print("OpenVGC: private faint counter warmup complete", flush=True)
                return
            if before[3] != -1:
                break
            joint = tuple(joint_choice(_greedy(pool, side, 4342 + 2*i)) if before[2][2][side] else (PASS, PASS) for side in (0,1))
            step(pool, joint)
        raise RuntimeError("OpenVGC faint counter warmup did not reach two ordinary faints")


def require_same(actual, expected, context):
    labels = ("inspect", "dump", "masks", "status")
    differences = [name for name, a, b in zip(labels, actual, expected) if a != b]
    if differences:
        raise RuntimeError(context + ": " + ", ".join(differences))


def own_view(state, side, public=None, *, during_turn=False):
    own = state["sides"][side]
    return {"mons": [{k: list(m[k]) if k in ("boosts","moves","pp") else m[k]
                      for k in ("species","item","ability","hp","max_hp","status","boosts","moves","pp")}
                     for m in own["mons"]],
            "active": list(own["active"][:2]), "mega_used": own["mega_used"],
            "conds": side_timers(state, side, during_turn=during_turn), "active_effects": deepcopy((public or {}).get("own_effects", []))}


def public_position(state, side, opponent, *, during_turn=False):
    return {"own": own_view(state, side, opponent, during_turn=during_turn), "opponent": {k: v for k,v in opponent.items() if k != "own_effects"},
            "field": deepcopy(state["field"]), "opponent_conds": side_timers(state, 1-side, during_turn=during_turn)}


def public_timeline(trace, pool, current, side, teams, bring, initial_public, initial_map, initial_seen):
    """Convert private native action-boundary snapshots to public views.
    Never serialize a pool, raw opponent HP, private journal or RNG.
    """
    previous = current
    slots = initial_map
    previous_view = public_position(current, side, initial_public)
    seen = initial_seen
    frames = []
    for raw_frame in [*trace, ("end", pool)]:
        phase, snap = raw_frame[:2]
        raw_details = raw_frame[2] if len(raw_frame) == 3 else ()
        state = snap.inspect(0)
        next_map = {}
        public = observe_view(snap, side, teams, state, bring=bring, actor_map=next_map, open_sheets=True)
        # A native guard is active in action frames of the current turn only.
        # In a forced step after end-of-turn it is stale, even if inspect has it.
        during_turn = phase != "end" and (current["pending"] == "turn"
                        or current.get("turn_paused", current["pending"] == "forced"))
        view = public_position(state, side, public, during_turn=during_turn)
        events = public_actions(previous, state, slots, side)
        next_seen = observed_roster(seen, previous_view["opponent"], public, events)
        details = project_details(raw_details, slots, previous_view)
        if view != previous_view or events or details or next_seen != seen:
            frames.append({"phase":phase, **view, "events":events, "details":details, "rival_seen":next_seen})
        seen = next_seen
        previous, slots, previous_view = state, next_map, view
    return tuple(frames)


class Session:
    """One BO1 game; serialized mutations and immutable history tree.

    The trusted rival policy is called with a scratch engine pool and its side.
    It must use the observable state in production. Greedy is smoke-only.
    A failed policy, illegal joint or replay discrepancy cannot commit a node.
    """
    def __init__(self, teams, bring, seed, policy, *, human_side=0, pool_factory=None, initial_revision=0, assisted=False):
        if len(teams) != 2 or any(len(t) != 6 for t in teams):
            raise ValueError("two complete six-Pokemon teams required")
        if len(bring) != 2 or any(len(b) != 4 or len(set(b)) != 4 or
                                 any(type(i) is not int or not 0 <= i < 6 for i in b) for b in bring):
            raise ValueError("four distinct roster indices per side required")
        if type(seed) is not int or not 0 <= seed < 2**64 or human_side not in (0, 1):
            raise ValueError("invalid seed or side")
        if not callable(policy):
            raise ValueError("rival policy required")
        if pool_factory is None:
            from vgc_engine import BattlePool
            pool_factory = BattlePool
            warm_faint_counter(pool_factory)
        self._teams = deepcopy(teams)
        self._bring = deepcopy(bring)
        self._seed = seed
        self._side = human_side
        self._policy = policy
        self._factory = pool_factory
        self._lock = RLock()
        pool = self._fresh()
        initial = capture(pool)
        public = observe_view(pool, self._side, self._teams, initial[0], open_sheets=True)
        seen = observed_roster({}, public, public)
        self._nodes = [_Node(None, None, initial, public, log_entries=initial_log(public_position(initial[0], self._side, public)), rival_seen=seen)]
        self._head = 0
        self._revision = initial_revision
        self._assisted = bool(assisted)

    def _fresh(self):
        pool = self._factory(1)
        pair = tuple(pool.register_team(deepcopy(t), FORMAT) for t in self._teams)
        pool.reset([0], [pair], [deepcopy(self._bring)], [self._seed])
        pool.set_open_sheets([0], True)
        return pool

    def _path(self, node):
        path = []
        while node is not None:
            path.append(node)
            node = self._nodes[node].parent
        return path[::-1]

    def _restore(self, node):
        pool = self._fresh()
        path = self._path(node)
        require_same(capture(pool), self._nodes[0].state, "initial state differs during restore")
        for i in path[1:]:
            require_same(step(pool, self._nodes[i].joint), self._nodes[i].state, f"history divergence at decision {i}")
        if observe_view(pool, self._side, self._teams, self._nodes[node].state[0], open_sheets=True) != self._nodes[node].public:
            raise RuntimeError("public observation differs during restore")
        return pool

    def _check_revision(self, revision):
        if type(revision) is not int or revision != self._revision:
            raise StaleRevision("battle changed; refresh the current request")

    def player_request(self):
        """Deliberate allowlist; opponent active view from observe(), not inspect()."""
        with self._lock:
            state, _, ms, status = self._nodes[self._head].state
            side = self._side
            return {
                "revision": self._revision, "node": self._head,
                "turn": state["turn"], "pending": state["pending"],
                "winner": state["winner"], "status": status,
                "human_to_move": bool(ms[2][side]) and status == -1,
                "actions": deepcopy(ms[0][side]), "mega": deepcopy(ms[1][side]),
                "min_switches": ms[3][side], "gimmick": deepcopy(ms[4][side]),
                "forced_mask": deepcopy(ms[5][side]), "kind": deepcopy(ms[6][side]),
                **deepcopy(public_position(state, side, self._nodes[self._head].public)),
                "rival_seen": deepcopy(self._nodes[self._head].rival_seen),
                "visible_sheets": {"p1": [{k: deepcopy(m.get(k, "" if k != "moves" else [])) for k in ("species","item","ability","moves","nature")} for m in self._teams[side]],
                                   "p2": [{k: deepcopy(m.get(k, "" if k != "moves" else [])) for k in ("species","item","ability","moves","nature")} for m in self._teams[1-side]]},
                "last_actions": deepcopy(list(self._nodes[self._head].actions_taken)),
                "timeline": deepcopy(list(self._nodes[self._head].timeline)),
                "trace_available": hasattr(self._factory, "step_traced"),
                "battle_log": [{"node": i,
                                "turn": (self._nodes[self._nodes[i].parent].state[0]["turn"] + 1) if i and self._nodes[self._nodes[i].parent].state[0]["pending"] == "turn" else None,
                                "forced": bool(i and self._nodes[self._nodes[i].parent].state[0]["pending"] == "forced"),
                                "entries": deepcopy(list(self._nodes[i].log_entries))}
                               for i in self._path(self._head)],
                "parent_node": self._nodes[self._head].parent,
                "history": [{"node": i, "turn": self._nodes[i].state[0]["turn"],
                             "pending": self._nodes[i].state[0]["pending"]}
                            for i in self._path(self._head)],
                "assisted": self._assisted,
            }

    def export_public_replay(self, evaluations):
        """Native analysis artifact: active ancestry only, no hidden journal or seed."""
        with self._lock:
            side = self._side
            if side != 0:
                raise ValueError("Archive supports the human p1 session")
            positions = []
            path = self._path(self._head)
            for i in path:
                node = self._nodes[i]
                state, _, ms, status = node.state
                parent = self._nodes[node.parent] if node.parent is not None else None
                positions.append({
                    "node":i, "revision":i, "parent_node":node.parent,
                    "turn":state["turn"], "pending":state["pending"], "status":status,
                    "winner":state["winner"], "human_to_move":bool(ms[2][side]) and status == -1,
                    "actions":deepcopy(ms[0][side]), "gimmick":deepcopy(ms[4][side]),
                    "forced_mask":deepcopy(ms[5][side]), "min_switches":ms[3][side],
                    **public_position(state, side, node.public),
                    "rival_seen":deepcopy(node.rival_seen),
                    "timeline":deepcopy(list(node.timeline)),
                    "last_actions":deepcopy(list(node.actions_taken)),
                    "entries":deepcopy(list(node.log_entries)),
                    "resolved_turn":parent.state[0]["turn"]+1 if parent and parent.state[0]["pending"]=="turn" else None,
                    "forced":bool(parent and parent.state[0]["pending"]=="forced"),
                    "human_choice":[list(a) for a in node.joint[side]] if parent and parent.state[2][2][side] else None,
                    "evaluation":deepcopy(evaluations.get(i)),
                })
            return {"positions":positions, "assisted":self._assisted,
                    "trace_available":hasattr(self._factory, "step_traced"),
                    "own_bring":list(self._bring[side]),
                    "visible_sheets":self.player_request()["visible_sheets"]}

    def _check_coach_observation(self):
        # Keep the existing conservative restriction based on declared sheets.
        if any(str(m.get("ability", "")).lower() == "illusion"
               or str(m["species"]).lower().startswith(("zoroark", "zorua"))
               for team in self._teams for m in team):
            raise ValueError("Coach not validated for Illusion matchups")

    def evaluate(self, evaluator, *, revision):
        """Value only; never reveal a future decision or mutate the live pool."""
        with self._lock:
            self._check_revision(revision)
            node = self._nodes[self._head]
            status = node.state[3]
            if status != -1:
                score = 1.0 if status == self._side else 0.5 if status == 2 else 0.0
                return {"revision": revision, "node": self._head, "score": score,
                        "source": "result"}
            self._check_coach_observation()
            pool = self._restore(self._head)
            result = evaluator(pool, self._side, self._bring[self._side])
            require_same(capture(pool), node.state, "evaluation mutated the position")
            self._assisted = True
            return {"revision": revision, "node": self._head, **result}

    def coach(self, evaluator, *, revision):
        """Read-only analysis of the current human decision; assistance is sticky."""
        with self._lock:
            self._check_revision(revision)
            node = self._nodes[self._head]
            side = self._side
            if node.state[3] != -1 or not node.state[2][2][side]:
                raise ValueError("No human decision to analyze")
            self._check_coach_observation()
            pool = self._restore(self._head)
            result = evaluator(pool, side, self._bring[side])
            require_same(capture(pool), node.state, "coach mutated the position")
            actions = joint_choice(result["actions"])
            normal, gimmick = node.state[2][0][side], node.state[2][4][side]
            if any(not (gimmick[i] if mega else normal[i]) & (1 << a)
                   for i, (a, mega) in enumerate(actions)):
                raise RuntimeError("Illegal coach recommendation")
            if sum(mega for _, mega in actions) > 1:
                raise RuntimeError("Coach recommended two Mega evolutions")
            switches = [a for a, _ in actions if 16 <= a < 20]
            if len(switches) != len(set(switches)) or len(switches) < node.state[2][3][side]:
                raise RuntimeError("Invalid joint coach switch")
            self._assisted = True
            return {"revision": revision, "node": self._head,
                    "value": result["value"], "score": result["score"],
                    "actions": [list(a) for a in actions], "source": result["source"]}

    def advance_selfplay(self, policy, *, revision):
        """Drive p1 with the same policy; this does not alter human Sparring."""
        with self._lock:
            self._check_revision(revision)
            current = self._nodes[self._head].state
            if current[3] != -1:
                raise ValueError("battle is over")
            choice = None
            if current[2][2][self._side]:
                pool = self._restore(self._head)
                choice = joint_choice(policy(pool, self._side))
                require_same(capture(pool), current, "self-play policy mutated the battle")
            return self.advance(choice, revision=revision)

    def advance(self, human, *, revision):
        with self._lock:
            self._check_revision(revision)
            current = self._nodes[self._head].state
            if current[3] != -1:
                raise ValueError("battle is over")
            if len(self._nodes) >= MAX_NODES:
                raise ValueError("session history limit reached")
            side, other = self._side, 1 - self._side
            moving = current[2][2]
            if moving[side]:
                choice = joint_choice(human)
            else:
                if human is not None:
                    raise ValueError("waiting for rival forced switch")
                choice = (PASS, PASS)
            # Rebuild scratch state first, so even a panic/illegal choice is atomic.
            pool = self._restore(self._head)
            rival = joint_choice(self._policy(pool, other)) if moving[other] else (PASS, PASS)
            require_same(capture(pool), current, "rival policy mutated the battle")
            joint = [None, None]
            joint[side], joint[other] = choice, rival
            joint = tuple(joint)
            # The native engine checks joint legality, including double switches/mega.
            actor_map = {}
            observe_view(pool, self._side, self._teams, current[0], bring=self._bring, actor_map=actor_map, open_sheets=True)
            trace = ()
            if hasattr(pool, "step_traced"):
                trace = pool.step_traced(0, [[list(a) for a in pair] for pair in joint])
                after = capture(pool)
            else:
                after = step(pool, joint)
            public = observe_view(pool, self._side, self._teams, after[0], open_sheets=True)
            events = public_actions(current[0], after[0], actor_map, self._side)
            parent = self._nodes[self._head]
            timeline = public_timeline(trace, pool, current[0], self._side, self._teams, self._bring,
                                       parent.public, actor_map, parent.rival_seen) if trace else ()
            seen = timeline[-1]["rival_seen"] if timeline else observed_roster(parent.rival_seen, parent.public, public, events)
            before_view = public_position(current[0], side, self._nodes[self._head].public)
            final_view = public_position(after[0], side, public)
            log_entries = resolution_log(before_view, timeline, final_view, events)
            self._nodes.append(_Node(self._head, joint, after, public, tuple(events), timeline, log_entries, seen))
            self._head = len(self._nodes) - 1
            self._revision += 1
            return self.player_request()

    def rewind(self, node, *, revision):
        with self._lock:
            self._check_revision(revision)
            if type(node) is not int or node not in self._path(self._head):
                raise ValueError("rewind target must be an ancestor")
            if node == self._head:
                return self.player_request()
            self._restore(node)
            self._head = node
            self._revision += 1
            self._assisted = True  # sticky, never export rewound games as clean practice
            return self.player_request()

    def undo_turn(self, *, revision):
        with self._lock:
            self._check_revision(revision)
            for node in reversed(self._path(self._head)[:-1]):
                if self._nodes[node].state[0]["pending"] == "turn":
                    return self.rewind(node, revision=revision)
            raise ValueError("no previous turn")


def _greedy(pool, side, seed):
    # Real-engine smoke only; not Nana and not a player-facing hint.
    a = np.zeros((1, 2, 2), np.int32)
    pool.greedy_actions(side, seed + side, a)
    return a.tolist()[0]


def check_flinch(team):
    """Exercise a real blocked action and an Inner Focus control."""
    for inner_focus in (False, True):
        rival = deepcopy(team)
        if inner_focus:
            rival[0] = {"species":"Dragonite", "ability":"Inner Focus", "item":"Lum Berry",
                        "moves":["Dragon Claw","Extreme Speed","Earthquake","Protect"],
                        "nature":"Adamant","evs":{"hp":32,"atk":32,"spe":2}}
        # Fake Out targets the first opponent, whose selected move is a
        # regular-priority attack. Protect on the remaining slots isolates it.
        human = [[15, 0], [4, 0]]
        foe = [[1 if inner_focus else 9, 0], [15, 0]]
        session = Session([team, rival], [[0,1,2,3]] * 2, 4242,
                          lambda pool, side: foe)
        req = session.player_request()
        both = masks(session._restore(0))[0]
        assert all(both[side][slot] & (1 << a[0])
                   for side, joint in enumerate((human, foe)) for slot, a in enumerate(joint)), "flinch fixture has illegal action"
        result = session.advance(human, revision=req["revision"])
        details = [d for f in result["timeline"] for d in f.get("details", ())]
        flinches = [d for d in details if d["kind"] == "flinch"]
        assert any(d["move"] == "Fake Out" and d["kind"] == "hit" and d["target"] == "p2a" for d in details), "Fake Out did not connect"
        assert bool(flinches) != inner_focus, "flinch/Inner Focus regression"
        assert any(e["kind"] == "move" and e["slot"] == "p2a" for e in result["last_actions"]) == inner_focus
        entries = session.export_public_replay({})["positions"][-1]["entries"]
        archived = session.export_public_replay({})["positions"][-1]["timeline"]
        assert archived == result["timeline"]
        assert sum(e["kind"] == "flinch" for e in entries) == len(flinches)
        for d in flinches:
            assert d["slot"] == d["target"] == "p2a"
            assert not d["move"] and d["amount"] is None and d["percent"] is None and not d["critical"]
    print("PASS: Fake Out flinch, Inner Focus, public log and saved replay", flush=True)


def smoke():
    # Reuse the already validated real M-D mechanical fixture.
    fixture = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/openvgc-rewind-smoke.py"))
    team = fixture["TEAM"]
    start = perf_counter()
    policy_seed = [4342]
    session = Session([team, team], [[0, 1, 2, 3]] * 2, 4242,
                      lambda pool, side: _greedy(pool, side, policy_seed[0]))
    check_projection()
    check_public_actions()
    check_observed_roster()
    if hasattr(session._factory, "sparring_trace_version") and session._fresh().sparring_trace_version() >= 3:
        check_flinch(team)
    initial = session.player_request()
    assert len(initial["opponent"]["preview"]) == 6
    assert all(m is not None for m in initial["opponent"]["active"])
    assert_public_active_contract(initial["opponent"]["active"], open_sheets=True)
    # The fixture's initial leads have known, open-sheet items and abilities.
    # This is a positive check, not merely permission to omit the new fields.
    by_species = {m["species"]: m for m in team}
    for mon in initial["opponent"]["active"]:
        expected = by_species[mon["species"]]
        assert mon["item"] == expected["item"] and mon["ability"] == expected["ability"]
    print("PASS: open-sheet active contract (observed item/ability; no private fields)", flush=True)
    assert initial["node"] == 0 and not initial["assisted"]
    assert len(initial["rival_seen"]) == 2
    assert "sides" not in initial and "events" not in initial and "seed" not in initial
    assert initial["battle_log"][0]["node"] == 0 and len(initial["battle_log"][0]["entries"]) == 4
    # Drive one complete game using legal greedy choices for both sides.
    for _ in range(200):
        req = session.player_request()
        if req["status"] != -1:
            break
        policy_seed[0] = 4342 + 2 * (len(req["history"]) - 1)
        human = _greedy(session._restore(req["node"]), 0, policy_seed[0]) if req["human_to_move"] else None
        session.advance(human, revision=req["revision"])
    end = session.player_request()
    assert end["status"] != -1
    assert any(e["kind"] == "move" for n in session._nodes[1:] for e in n.actions_taken), "no executed public moves recovered"
    assert all(set(e) == {"kind", "slot", "move", "target"} for n in session._nodes for e in n.actions_taken)
    assert any(e["kind"] == "faint" for n in session._nodes[1:] for e in n.actions_taken), "no confirmed KO recovered"
    if end["trace_available"]:
        assert any(n.timeline for n in session._nodes), "trace did not produce public snapshots"
        for n in session._nodes:
            if n.timeline:
                for frame in n.timeline:
                    assert_public_active_contract(frame["opponent"]["active"], open_sheets=True)
                last = n.timeline[-1]
                assert last["own"] == own_view(n.state[0], 0, n.public)
                assert last["opponent"] == public_position(n.state[0], 0, n.public)["opponent"]
                assert last["field"] == n.state[0]["field"]
                assert last["rival_seen"] == n.rival_seen
        print("PASS: native action-boundary snapshots match final state", flush=True)
        if hasattr(session._factory, "sparring_trace_version"):
            details = [d for n in session._nodes for frame in n.timeline for d in frame.get("details", ())]
            assert any(d["kind"] == "hit" and d["percent"] > 0 for d in details), "native trace did not report hit damage"
            assert all(d["amount"] is None for d in details if d["target"].startswith("p2"))
            print("PASS: actual native hit details and no absolute rival HP", flush=True)
    assert any(e["kind"] == "move" for group in end["battle_log"] for e in group["entries"])
    assert [g["node"] for g in end["battle_log"]] == session._path(end["node"])
    assert all(0 <= e["frame"] < max(1, len(session._nodes[g["node"]].timeline)) for g in end["battle_log"] for e in g["entries"])
    archive = session.export_public_replay({})
    assert [p["node"] for p in archive["positions"]] == session._path(end["node"])
    assert archive["positions"][-1]["status"] == end["status"]
    assert "seed" not in archive and "rival_bring" not in archive
    assert all("sides" not in p and "joint" not in p for p in archive["positions"])
    for position in archive["positions"]:
        assert_public_active_contract(position["opponent"]["active"], open_sheets=True)
        for observed in position["rival_seen"].values():
            assert {"hp_fraction", "fainted"} <= set(observed) <= {"hp_fraction", "fainted", "item", "ability"}
    assert any(p["human_choice"] is not None for p in archive["positions"])
    from tempfile import TemporaryDirectory
    from openvgc_sparring_history import HistoryStore, completed_record
    from openvgc_audit import json_safe
    with TemporaryDirectory() as tmp:
        store = HistoryStore(Path(tmp) / "sparring.db")
        record = json_safe(completed_record(session, {"teamVersionId":"smoke","teamPaste":"fixture"}, "smoke", "fixture", {}))
        store.save(record)
        assert store.get("smoke","fixture","smoke") == record
        assert store.list("other","fixture") == []
    print("PASS: native archive JSON round trip and version isolation", flush=True)
    saved = session._nodes[end["node"]].state
    assert session._restore(end["node"]) is not None
    path = session._path(end["node"])
    assert any(session._nodes[i].state[0]["pending"] == "forced" for i in path)
    rewound = session.undo_turn(revision=end["revision"])
    assert rewound["assisted"] and rewound["node"] != end["node"]
    assert rewound["opponent"] == public_position(session._nodes[rewound["node"]].state[0], 0, session._nodes[rewound["node"]].public)["opponent"]
    assert rewound["rival_seen"] == session._nodes[rewound["node"]].rival_seen
    assert [g["node"] for g in rewound["battle_log"]] == session._path(rewound["node"])
    assert end["node"] not in [g["node"] for g in rewound["battle_log"]]
    assert end["node"] not in [p["node"] for p in session.export_public_replay({})["positions"]]
    try:
        session.advance(None, revision=end["revision"])
    except StaleRevision:
        pass
    else:
        raise AssertionError("stale revision accepted")
    before = session.player_request()
    try:
        session.advance([[99, 0], [20, 0]], revision=before["revision"])
    except ValueError:
        pass
    else:
        raise AssertionError("illegal action accepted")
    assert session.player_request() == before
    # Pick an alternative human joint, preserving the original rival choice.
    node = before["node"]
    original_child = path[path.index(node) + 1]
    policy_seed[0] = 4342 + 2 * path.index(node)
    original = session._nodes[original_child].joint[0]
    alternative = None
    for slot in (0, 1):
        for action in range(21):
            if not before["actions"][slot] & (1 << action):
                continue
            candidate = list(original)
            candidate[slot] = (action, 0)
            if tuple(candidate) == original:
                continue
            try:
                alternate = session.advance(candidate, revision=before["revision"])
            except ValueError:
                assert session.player_request() == before
                continue
            alternative = alternate
            break
        if alternative is not None:
            break
    assert alternative is not None and alternative["node"] != original_child
    assert session._nodes[end["node"]].state == saved
    assert session._nodes[alternative["node"]].parent == node
    session._restore(end["node"])
    session._restore(alternative["node"])
    print(f"PASS: interactive session, stale/illegal rejection, forced switches, rewind, isolated branches ({(perf_counter()-start)*1000:.1f} ms)", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--smoke", action="store_true")
    if not parser.parse_args().smoke:
        parser.error("use --smoke")
    smoke()
