"""Build a separate v0.3.0 extension for live action-boundary playback.

Run with OpenVGC's private Python. Requires Git, Rust/cargo and on Windows
the MSVC C++ build tools. Does not overwrite the official wheel or models.
Only Sparring loads the resulting module.
"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "battle_lab"))
from openvgc_audit import installation

CORE = """
// Optional interactive tracing. Disabled during normal engine simulations.
std::thread_local! {
    static SPARRING_TRACE: std::cell::RefCell<Option<Vec<(String, Battle)>>> =
        std::cell::RefCell::new(None);
}

pub fn sparring_trace_begin() {
    SPARRING_TRACE.with(|t| *t.borrow_mut() = Some(Vec::new()));
}

pub fn sparring_trace_take() -> Vec<(String, Battle)> {
    SPARRING_TRACE.with(|t| t.borrow_mut().take().unwrap_or_default())
}

fn sparring_trace_mark(battle: &Battle, phase: &str) {
    SPARRING_TRACE.with(|t| {
        if let Some(frames) = t.borrow_mut().as_mut() {
            frames.push((phase.to_owned(), *battle));
        }
    });
}

"""
BINDING = """
    // A dedicated single-battle path uses the exact same engine step and
    // native joint validation as step(). Snapshot pools are private to Python.
    fn step_traced<'py>(&mut self, py: Python<'py>, index: usize,
                        actions: [[[i32; 2]; 2]; 2]) -> PyResult<Bound<'py, PyList>> {
        let slot = self.slots.get(index).and_then(|s| *s).ok_or_else(|| err("missing trace battle"))?;
        if slot.failed || matches!(slot.battle.pending, Pending::Over { .. }) {
            return Err(err("step_traced: battle over or failed"));
        }
        let mut joint: [JointAction; 2] = [[engine_core::action::Action::Pass; 2]; 2];
        for side in 0..2 {
            let mask = legal::side_mask(&slot.battle, side as u8);
            if !mask.to_move { continue; }
            let raw = actions[side];
            if raw.iter().any(|a| a[0] < 0 || a[0] >= SLOT_ACTIONS as i32) {
                return Err(err("step_traced: action out of range"));
            }
            let pick = [moot_z(&mask, 0, (raw[0][0] as usize, raw[0][1] != 0)),
                        moot_z(&mask, 1, (raw[1][0] as usize, raw[1][1] != 0))];
            if !legal::joint_is_legal(&mask, pick) {
                return Err(err("step_traced: illegal joint action"));
            }
            for k in 0..2 {
                joint[side][k] = legal::decode(&slot.battle, side as u8, k as u8, pick[k].0, pick[k].1);
            }
        }
        let mut next = slot.battle;
        engine_core::turn::sparring_trace_begin();
        let run = std::panic::catch_unwind(std::panic::AssertUnwindSafe(||
            engine_core::turn::step(&mut next, joint)));
        let frames = engine_core::turn::sparring_trace_take();
        if run.is_err() { return Err(err("step_traced: engine panicked")); }
        let result = PyList::empty(py);
        for (phase, battle) in frames {
            let copy = Slot { battle, ..slot };
            let snapshot = Py::new(py, BattlePool {
                slots: vec![Some(copy)], teams: Vec::new(),
                errors: std::sync::Mutex::new(Vec::new()),
            })?;
            result.append((phase, snapshot))?;
        }
        self.slots[index].as_mut().expect("checked slot").battle = next;
        Ok(result)
    }

"""


def once(source, old, new):
    if source.count(old) != 1:
        raise RuntimeError("Upstream source anchor mismatch: " + old[:120])
    return source.replace(old, new, 1)


def patch(root):
    turn = root / "crates/engine-core/src/turn.rs"
    binding = root / "crates/engine-py/src/lib.rs"
    core = turn.read_text(encoding="utf-8")
    start = core.index("fn run_entries(")
    stop = core.index("fn emergency_exit_after_run_switch(", start)
    section = core[start:stop]
    section = once(section, "        let quashed_before = all_actors()", '        sparring_trace_mark(battle, "before");\n        let quashed_before = all_actors()')
    section = once(section, "        if battle.sides.iter().any(|s| s.mons.iter().all(|m| m.is_fainted())) {\n            battle.rng = rng;\n            battle.turn += 1;\n            return hits;\n        }", '        sparring_trace_mark(battle, "after");\n        if battle.sides.iter().any(|s| s.mons.iter().all(|m| m.is_fainted())) {\n            battle.rng = rng;\n            battle.turn += 1;\n            return hits;\n        }')
    core = core[:start] + section + core[stop:]
    core = once(core, "pub fn step(battle: &mut Battle, actions: [JointAction; 2]) {", CORE + "pub fn step(battle: &mut Battle, actions: [JointAction; 2]) {")
    py = binding.read_text(encoding="utf-8")
    py = once(py, "    fn errors(&self) -> Vec<String> {", BINDING + "    fn errors(&self) -> Vec<String> {")
    turn.write_text(core, encoding="utf-8")
    binding.write_text(py, encoding="utf-8")


def main():
    root, python = installation()
    if not shutil.which("cargo") or not shutil.which("git"):
        raise SystemExit("Se requieren Git y Rust/cargo (MSVC en Windows). No se modificó la instalación oficial.")
    target = root / "sparring-trace"
    print("[1/4] Download pinned OpenVGC v0.3.0 source", flush=True)
    with tempfile.TemporaryDirectory(prefix="openvgc-trace-build-") as temp:
        src = Path(temp) / "source"
        subprocess.run(["git", "clone", "--depth", "1", "--branch", "v0.3.0",
                        "https://github.com/HibikiDev/openVGCengine.git", str(src)], check=True)
        print("[2/4] Apply isolated action-boundary trace", flush=True)
        patch(src)
        print("[3/4] Compile native Python extension (cargo reports progress)", flush=True)
        env = {**os.environ, "PYO3_PYTHON": str(python), "CARGO_TARGET_DIR": str(Path(temp) / "target")}
        subprocess.run(["cargo", "build", "--release", "-p", "engine-py", "--features", "extension-module"], cwd=src, env=env, check=True)
        release = Path(env["CARGO_TARGET_DIR"]) / "release"
        if os.name == "nt":
            lib, name = release / "vgc_engine.dll", "vgc_engine.pyd"
        elif sys.platform == "darwin":
            lib, name = release / "libvgc_engine.dylib", "vgc_engine.so"
        else:
            lib, name = release / "libvgc_engine.so", "vgc_engine.so"
        isolated = Path(temp) / "module"
        isolated.mkdir()
        shutil.copy2(lib, isolated / name)
        print("[4/4] Verify extension and install separately", flush=True)
        subprocess.run([str(python), "-c", "import sys;sys.path.insert(0,sys.argv[1]);import vgc_engine as v;assert v.OBS_VERSION==6 and hasattr(v.BattlePool,'step_traced');print(v.__file__)", str(isolated)], check=True)
        smoke = Path(__file__).resolve().parents[1] / "battle_lab/openvgc_sparring_session.py"
        subprocess.run([str(python), "-c", "import sys,runpy;sys.path[:0]=[sys.argv[1],sys.argv[2]];path=sys.argv[3];sys.argv=[path,\'--smoke\'];runpy.run_path(path,run_name=\'__main__\')", str(isolated), str(smoke.parent), str(smoke)], check=True)
        target.mkdir(exist_ok=True)
        shutil.copy2(isolated / name, target / name)
        print("PASS: isolated trace extension installed at", target, flush=True)


if __name__ == "__main__":
    main()
