"""Audit the pinned M-D ladder sample against the configured isolated engine.

This counts identity resolution and links to directed cases; it does not
certify legality, names outside this sample, or every effect/interaction.
Run after check-openvgc-battle-effects.py. No network/model/training/DB.
"""
import ast
import hashlib
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "battle_lab"))
if __name__ == "__main__" and "--native" not in sys.argv:
    from openvgc_audit import installation
    root, python = installation()
    raise SystemExit(subprocess.call([str(python), str(Path(__file__).resolve()),
                                      "--native", str(root)], cwd=root))
if __name__ == "__main__" and len(sys.argv) > 2:
    trace = Path(sys.argv[2]) / "sparring-trace"
    if trace.is_dir():
        sys.path.insert(0, str(trace))

KINDS = {"moves":"move", "items":"item", "abilities":"ability", "species":"species"}


def directed_labels():
    tree = ast.parse((ROOT / "scripts/check-openvgc-battle-effects.py").read_text(encoding="utf-8"))
    main = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "main")
    cases = next(n.value for n in main.body if isinstance(n, ast.Assign)
                 and any(isinstance(x, ast.Name) and x.id == "cases" for x in n.targets))
    return [ast.literal_eval(case.elts[0]) for case in cases.elts]


def load_catalog():
    data = json.loads((ROOT / "docs/battle-effects-catalog-md.json").read_text(encoding="utf-8"))
    assert data["format"] == "gen9championsvgc2026regmd"
    assert set(data["categories"]) == set(KINDS)
    labels = directed_labels()
    for kind, entries in data["categories"].items():
        for name, entry in entries.items():
            assert name and entry["occurrences"] > 0
            refs = entry["direct_cases"]
            assert all(type(i) is int and 1 <= i <= len(labels) for i in refs)
            assert len(refs) == len(set(refs))
    assert len(labels) >= 82
    assert sum(e["occurrences"] for e in data["categories"]["moves"].values()) == 4 * data["sets"]
    for kind in ("species","items","abilities"):
        assert sum(e["occurrences"] for e in data["categories"][kind].values()) == data["sets"]
    return data, labels


def audit(engine, data):
    result = {}
    for category, entries in data["categories"].items():
        rows = []
        for name, entry in entries.items():
            row = dict(name=name, **entry)
            try:
                ident = int(engine.lookup(KINDS[category], name))
                row["recognized"] = ident > 0
                if category == "moves" and ident > 0:
                    row["max_pp"] = int(engine.max_pp(ident, data["format"]))
                    row["category"] = engine.move_category(ident)
                    row["recognized"] &= row["max_pp"] > 0
            except Exception as exc:
                row["recognized"] = False
                row["error"] = str(exc)
            rows.append(row)
        result[category] = rows
    return result


def main():
    import vgc_engine as engine
    assert engine.OBS_VERSION == 6
    assert engine.BattlePool(1).sparring_trace_version() >= 9
    data, labels = load_catalog()
    print("Engine:", engine.__file__, flush=True)
    print("Engine SHA256:", hashlib.sha256(Path(engine.__file__).read_bytes()).hexdigest())
    print("Scope:", data["scope"], "source:", data["source_blob"])
    print("Format:", data["format"], "teams:", data["teams"], "sets:", data["sets"])
    print("Directed cases registered:", len(labels), "(execution result is separate)")
    result = audit(engine, data)
    missing = []
    for category, rows in result.items():
        recognized = sum(r["recognized"] for r in rows)
        linked = sum(bool(r["direct_cases"]) for r in rows)
        missing.extend((category, r["name"], r.get("error","not recognized/zero PP"))
                       for r in rows if not r["recognized"])
        print(f"{category}: {recognized}/{len(rows)} recognized; {linked} linked to a directed case; "
              f"{len(rows)-linked} without an isolated linked assertion")
        pending = sorted((r for r in rows if not r["direct_cases"]), key=lambda r:(-r["occurrences"],r["name"]))
        if category != "species":
            print("  Most frequent without direct case:", ", ".join(f'{r["name"]} ({r["occurrences"]})' for r in pending[:8]))
    for category,name,error in missing:
        print(f"UNRESOLVED: {category}/{name}: {error}")
    if missing:
        print("RESULT: catalog gaps detected; inspect naming or native support, not inferred mechanics.")
        return 1
    print("RESULT: all sampled identifiers resolved; not an exhaustive legality or mechanical verification.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
