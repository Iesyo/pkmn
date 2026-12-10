"""OpenVGC v0.3.0 rewind smoke. Run using its installed Python.
Synthetic mirrored teams test mechanics only; no model or app DB required.
"""
import argparse
import difflib
import hashlib
import json
import re
import time

import numpy as np
from vgc_engine import BattlePool

FORMAT = "gen9championsvgc2026regmd"
BRING = [[0, 1, 2, 3], [0, 1, 2, 3]]

def mon(species, ability, item, moves, nature, points):
    return dict(species=species, ability=ability, item=item, moves=moves,
                nature=nature, evs=points)

TEAM = [
    mon("Charizard", "Blaze", "Charizardite Y", ["Heat Wave", "Solar Beam", "Air Slash", "Protect"], "Modest", {"hp": 2, "spa": 32, "spe": 32}),
    mon("Incineroar", "Intimidate", "Sitrus Berry", ["Flare Blitz", "Fake Out", "Parting Shot", "Protect"], "Adamant", {"hp": 32, "atk": 32, "spe": 2}),
    mon("Venusaur", "Chlorophyll", "Focus Sash", ["Giga Drain", "Sludge Bomb", "Sleep Powder", "Protect"], "Timid", {"hp": 2, "spa": 32, "spe": 32}),
    mon("Farigiraf", "Armor Tail", "Mental Herb", ["Twin Beam", "Hyper Voice", "Trick Room", "Protect"], "Quiet", {"hp": 32, "spa": 32, "def": 2}),
    mon("Sylveon", "Pixilate", "Fairy Feather", ["Hyper Voice", "Moonblast", "Quick Attack", "Protect"], "Modest", {"hp": 32, "spa": 32, "def": 2}),
    mon("Garchomp", "Rough Skin", "Clear Amulet", ["Earthquake", "Dragon Claw", "Rock Slide", "Protect"], "Jolly", {"hp": 2, "atk": 32, "spe": 32}),
]

def fresh(seed):
    p = BattlePool(1)
    pair = (p.register_team(TEAM, FORMAT), p.register_team(TEAM, FORMAT))
    p.reset([0], [pair], [BRING], [seed])
    p.set_open_sheets([0], True)
    return p

def masks(p):
    a = np.zeros((1, 2, 2), dtype=np.uint32)
    m = np.zeros_like(a, dtype=np.bool_)
    t = np.zeros((1, 2), dtype=np.bool_)
    s = np.zeros((1, 2), dtype=np.uint8)
    g = np.zeros_like(a)
    f = np.zeros_like(a)
    k = np.zeros_like(a, dtype=np.uint8)
    p.masks(a, m, t, s, g, f, k)
    return tuple(x.tolist() for x in (a, m, t, s, g, f, k))

# OpenVGC v0.3.0 mon.rs: next_faint_seq is a process-wide AtomicU32.
# turn.rs uses relative ordering/equality and max(1); keep 0 and 1 literal.
# Higher IDs are equivalent only under an order-preserving relabeling.
FAINT_SEQ = re.compile(r"(?m)^(\s*faint_seq: )(\d+)(,)$")

def canonical_dump(dump):
    values = sorted({int(m.group(2)) for m in FAINT_SEQ.finditer(dump)
                     if int(m.group(2)) > 1})
    ranks = {v: i+2 for i, v in enumerate(values)}
    return FAINT_SEQ.sub(
        lambda m: m.group(1) + str(ranks.get(int(m.group(2)), int(m.group(2)))) + m.group(3),
        dump)

def check_canonical_dump():
    def sample(*values):
        return "\n".join(f"  faint_seq: {v}," for v in values)
    cases = [
        (sample(0,19,20,19,1), sample(0,58,59,58,1), True),
        (sample(0,19,20), sample(0,58,93), True),
        (sample(0,19,20), sample(0,59,58), False),
        (sample(0,19,19), sample(0,58,59), False),
        (sample(0,1,19), sample(0,2,19), False),
        (sample(0,19,20)+"\n hp: 20,", sample(0,58,59)+"\n hp: 21,", False),
    ]
    for i, (a, b, equal) in enumerate(cases):
        if (canonical_dump(a) == canonical_dump(b)) != equal:
            raise AssertionError(f"canonical faint order regression {i+1}")
    print("PASS: faint_seq ordering/equality normalization (6/6)", flush=True)

def snapshot(p):
    status = np.zeros(1, dtype=np.int8)
    p.status(status)
    if status[0] < -1:
        raise RuntimeError(f"invalid engine status {status[0]}")
    return dict(inspect=p.inspect(0), dump=canonical_dump(p.dump(0)), masks=masks(p),
                status=int(status[0]))

def json_default(value):
    # PyO3 exposes some Rust byte arrays (e.g. PP/status data) as bytes.
    # Preserve binary values in reports; never stringify unknown types.
    if isinstance(value, bytes):
        return {"__bytes_hex__": value.hex()}
    raise TypeError(f"Object of type {type(value).__name__} is not JSON serializable")

def encode_json(value, **kwargs):
    return json.dumps(value, default=json_default, sort_keys=True, **kwargs)

def check_json_encoding():
    a = {"inspect": {"pp": bytes([0, 255, 128]), "events": [(1, bytes([2]))]}, "status": 0}
    b = {"status": 0, "inspect": {"events": [(1, bytes([2]))], "pp": bytes([0, 255, 128])}}
    checks = [
        encode_json(a) == encode_json(b),
        json.loads(encode_json(a))["inspect"]["pp"] == {"__bytes_hex__": "00ff80"},
        encode_json(bytes([0])) != encode_json(bytes([1])),
        encode_json(bytes([0])) != encode_json("00"),
        bool(encode_json(a, indent=2)),
    ]
    try:
        encode_json(object())
    except TypeError:
        checks.append(True)
    else:
        checks.append(False)
    if not all(checks):
        raise AssertionError("JSON encoding regression")
    print("PASS: binary-safe JSON encoding (6/6)", flush=True)

def check_equal(p, expected, label):
    actual = snapshot(p)
    if actual != expected:
        fields = [k for k in expected if expected[k] != actual[k]]
        print(f"FAIL: {label}: mismatched {fields}", flush=True)
        for field in fields:
            before, after = expected[field], actual[field]
            if field != "dump":
                before = encode_json(before, indent=2)
                after = encode_json(after, indent=2)
            diff = list(difflib.unified_diff(
                before.splitlines(), after.splitlines(),
                fromfile=f"original/{field}", tofile=f"restored/{field}",
                n=5, lineterm=""))
            for line in diff[:180]:
                print(line, flush=True)
            if len(diff) > 180:
                print(f"... {len(diff)-180} additional diff lines", flush=True)
        raise AssertionError(f"{label}: mismatched {fields}")

def step(p, actions):
    p.step(np.asarray(actions, dtype=np.int32).reshape(1, 2, 2, 2))
    errors = p.errors()
    if errors:
        raise RuntimeError(str(errors))
    return snapshot(p)

def greedy(p, seed):
    a = np.zeros((1, 2, 2, 2), dtype=np.int32)
    for side in (0, 1):
        out = np.zeros((1, 2, 2), dtype=np.int32)
        p.greedy_actions(side, seed + side, out)
        a[:, side] = out
    return a.tolist()

def restore(seed, log, states, index):
    if not 0 <= index <= len(log):
        raise ValueError("invalid history index")
    p = fresh(seed)
    check_equal(p, states[0], "initial")
    for i in range(index):
        step(p, log[i])
        check_equal(p, states[i+1],
                    f"seed={seed} replayed decision {i+1} actions={log[i]}")
    return p

def alternative(seed, log, states, index):
    old = np.asarray(log[index], dtype=np.int32)
    allowed = np.asarray(states[index]["masks"][0])[0, 0]
    for slot in (0, 1):
        for action in range(32):
            if not int(allowed[slot]) & (1 << action):
                continue
            candidate = old.copy()
            candidate[0, 0, slot] = [action, 0]
            if np.array_equal(candidate, old):
                continue
            branch = restore(seed, log, states, index)
            try:
                result = step(branch, candidate.tolist())
            except ValueError:
                continue
            if result != states[index+1]:
                return candidate.tolist(), result
    return None

def run(seed, max_steps):
    start = time.perf_counter()
    live = fresh(seed)
    log, states = [], [snapshot(live)]
    for i in range(max_steps):
        if states[-1]["status"] != -1:
            break
        actions = greedy(live, seed + 100 + 2*i)
        check_equal(live, states[-1], f"seed={seed} greedy mutated live state at decision {i+1}")
        states.append(step(live, actions))
        log.append(actions)
    if len(log) < 2 or states[-1]["status"] == -1:
        raise AssertionError("fixture did not complete a multi-decision battle")
    forced = [i for i, st in enumerate(states[:-1]) if st["inspect"]["pending"] == "forced"]
    if not forced:
        raise AssertionError("fixture did not exercise a forced switch")
    check_equal(restore(seed, log, states, len(log)), states[-1], "terminal")
    checkpoints = sorted({0, len(log)//2, len(log)-1, *forced})
    times = []
    for i in checkpoints:
        t = time.perf_counter()
        restored = restore(seed, log, states, i)
        times.append((time.perf_counter()-t)*1000)
        step(restored, log[i])
        check_equal(restored, states[i+1], f"next decision {i}")
    found = None
    for i in range(len(log)-1, -1, -1):
        if states[i]["inspect"]["pending"] == "turn":
            found = alternative(seed, log, states, i)
            if found:
                break
    if found is None:
        raise AssertionError("no legal divergent branch found")
    action, result = found
    branch = restore(seed, log, states, i)
    step(branch, action)
    check_equal(branch, result, "alternative repeated")
    check_equal(live, states[-1], "original unaffected")
    digest = hashlib.sha256(encode_json(states[-1]).encode()).hexdigest()
    print(json.dumps(dict(seed=seed, decisions=len(log), forced=len(forced),
                          checkpoints=len(checkpoints), branch_at=i, original=digest,
                          max_restore_ms=round(max(times), 3),
                          total_ms=round((time.perf_counter()-start)*1000, 3),
                          result="PASS"), sort_keys=True), flush=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seeds", type=int, default=3)
    parser.add_argument("--max-steps", type=int, default=200)
    args = parser.parse_args()
    if args.seeds < 1 or args.max_steps < 2:
        parser.error("positive seeds and max-steps >= 2 required")
    check_canonical_dump()
    check_json_encoding()
    for i in range(args.seeds):
        run(4242+i, args.max_steps)
    print("PASS: rewind, exact replay, forced switches and isolated branches", flush=True)

if __name__ == "__main__":
    main()
