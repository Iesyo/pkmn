"""Build a separate pinned extension for live action-boundary playback.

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
from openvgc_audit import installation, RELEASE

CORE = """
// Optional interactive tracing. Disabled during normal engine simulations.
std::thread_local! {
    static SPARRING_TRACE: std::cell::RefCell<Option<Vec<(String, Battle, Vec<SparringDetail>)>>> =
        std::cell::RefCell::new(None);
    static SPARRING_ROOT: std::cell::Cell<usize> = std::cell::Cell::new(0);
    static SPARRING_DETAILS: std::cell::RefCell<Vec<SparringDetail>> = std::cell::RefCell::new(Vec::new());
}
pub type SparringDetail = (u8, u8, u16, &'static str, f64, i64, bool);

fn sparring_trace_is_root(battle: &Battle) -> bool {
    SPARRING_ROOT.with(|p| p.get() == battle as *const Battle as usize)
}

fn sparring_trace_detail(battle: &Battle, actor: Actor, target: Actor, move_id: u16,
                         kind: &'static str, damage: i64, crit: bool) {
    // Do not capture hypothetical copies evaluated by mechanics such as Focus Band.
    if !sparring_trace_is_root(battle) { return; }
    let percent = if kind == "hit" {
        100.0 * damage.max(0) as f64 / mon_at(battle, target).max_hp.max(1) as f64
    } else { 0.0 };
    // A delayed attack may resolve with a phantom (bench) caster in slot 2.
    // Do not expose its identity or associate it with a different active mon.
    let source = if actor.slot == 2 && is_future_hit(move_id) { u8::MAX } else { packed_seen(battle, actor) };
    SPARRING_DETAILS.with(|d| d.borrow_mut().push(
        (source, packed_seen(battle, target), move_id, kind, percent, damage, crit)));
}

pub fn sparring_trace_begin(battle: &Battle) {
    SPARRING_ROOT.with(|p| p.set(battle as *const Battle as usize));
    SPARRING_DETAILS.with(|d| d.borrow_mut().clear());
    SPARRING_TRACE.with(|t| *t.borrow_mut() = Some(Vec::new()));
}

pub fn sparring_trace_take(battle: &Battle) -> Vec<(String, Battle, Vec<SparringDetail>)> {
    if SPARRING_DETAILS.with(|d| !d.borrow().is_empty()) { sparring_trace_mark(battle, "end"); }
    SPARRING_ROOT.with(|p| p.set(0));
    SPARRING_DETAILS.with(|d| d.borrow_mut().clear());
    SPARRING_TRACE.with(|t| t.borrow_mut().take().unwrap_or_default())
}

fn sparring_trace_mark(battle: &Battle, phase: &str) {
    if !sparring_trace_is_root(battle) { return; }
    SPARRING_TRACE.with(|t| {
        if let Some(frames) = t.borrow_mut().as_mut() {
            let details = SPARRING_DETAILS.with(|d| std::mem::take(&mut *d.borrow_mut()));
            frames.push((phase.to_owned(), *battle, details));
        }
    });
}

"""
BINDING = """
    fn sparring_trace_version(&self) -> u8 { 9 }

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
        engine_core::turn::sparring_trace_begin(&next);
        let run = std::panic::catch_unwind(std::panic::AssertUnwindSafe(||
            engine_core::turn::step(&mut next, joint)));
        let frames = engine_core::turn::sparring_trace_take(&next);
        if run.is_err() { return Err(err("step_traced: engine panicked")); }
        let result = PyList::empty(py);
        for (phase, battle, details) in frames {
            let copy = Slot { battle, ..slot };
            let snapshot = Py::new(py, BattlePool {
                slots: vec![Some(copy)], teams: Vec::new(),
                errors: std::sync::Mutex::new(Vec::new()),
            })?;
            let events = PyList::empty(py);
            for (actor, target, move_id, kind, percent, damage, crit) in details {
                let name = if move_id == 0 || move_id as usize > engine_data::moves_table::MOVE_COUNT { "" } else { engine_data::moves_table::name(move_id) };
                events.append((actor, target, name, kind, percent, damage, crit))?;
            }
            result.append((phase, snapshot, events))?;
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
    # Trace the causal branch of actions prevented by native status/volatile
    # checks; do not expose the selected (unexecuted) move or private RNG.
    high_start = core.index("fn pre_move_check_high(")
    high_end = core.index("fn pre_move_check(", high_start)
    high = core[high_start:high_end]
    high = once(high, "rng: &mut Rng) -> bool {", "rng: &mut Rng, reason: &mut &'static str) -> bool {")
    high_branches = (
        ('        mon.volatiles.conds.remove(crate::mon::condition_ids::TRUANT);\n        return false;', 'cant:Recharge'),
        ('                } else {\n                    return false;', 'cant:Freeze'),
        ('            } else if !move_data.sleep_usable {\n                return false;', 'cant:Sleep'),
        ('        if mon.volatiles.conds.remove(crate::mon::condition_ids::TRUANT) {\n            return false;', 'cant:Truant'),
    )
    for anchor, cause in high_branches:
        high = once(high, anchor, anchor.replace("return false;", f'*reason = "{cause}"; return false;'))
    high = once(high, "    if mon.volatiles.has(volatile_flags::FLINCH) {",
                '    if mon.volatiles.has(volatile_flags::FLINCH) {\n        *reason = "flinch";')
    core = core[:high_start] + high + core[high_end:]
    core = once(core, "    if !pre_move_check_high(battle.rules(), mon_at_mut(battle, actor), &move_data, rng) {",
                '    let mut unable_reason = "";\n    if !pre_move_check_high(battle.rules(), mon_at_mut(battle, actor), &move_data, rng, &mut unable_reason) {\n        if !unable_reason.is_empty() { sparring_trace_detail(battle, actor, actor, 0, unable_reason, 0, false); }')
    # Keep upstream Rust tests compiling with the diagnostic output parameter.
    old_test = "pre_move_check_high(&crate::rules::Rules::CHAMPIONS_MC, &mut mon, &move_data, &mut rng)"
    if core.count(old_test) != 2:
        raise RuntimeError("Upstream high pre-move test anchor mismatch")
    core = core.replace(old_test, "pre_move_check_high(&crate::rules::Rules::CHAMPIONS_MC, &mut mon, &move_data, &mut rng, &mut \"\")")

    low_start = core.index("fn pre_move_check(")
    low_end = core.index("fn stage_adjusted_accuracy(", low_start)
    low = core[low_start:low_end]
    low = once(low, "rng: &mut Rng) -> bool {", "rng: &mut Rng, reason: &mut &'static str) -> bool {")
    low_branches = (
        ('    if mon.throat_chop_turns > 0 && move_data.sound {\n        return false;', 'cant:Throat Chop'),
        ('                apply_damage_gated(rules, mon, damage, unnerved);\n            }\n            return false;', 'cant:Confusion'),
        ('    if mon.volatiles.conds.has(crate::mon::condition_ids::ATTRACT) && rng.chance(1, 2) {\n        return false;', 'cant:Attract'),
        ('            if rng.chance_at(crate::rng::Site::FullParalysis, rules.full_paralysis.0 as u32, rules.full_paralysis.1 as u32) {\n                return false;', 'cant:Paralysis'),
    )
    for anchor, cause in low_branches:
        low = once(low, anchor, anchor.replace("return false;", f'*reason = "{cause}"; return false;'))
    core = core[:low_start] + low + core[low_end:]
    core = once(core, "    let can_move = pre_move_check(battle.rules(), mon_at_mut(battle, actor), &move_data, self_hit, unnerved, self_hit_unaware, rng);",
                '    let mut unable_reason = "";\n    let can_move = pre_move_check(battle.rules(), mon_at_mut(battle, actor), &move_data, self_hit, unnerved, self_hit_unaware, rng, &mut unable_reason);')
    core = once(core, "    feed_opportunist_drawn(battle, actor, ob, rng);\n    if !can_move {",
                '    feed_opportunist_drawn(battle, actor, ob, rng);\n    if !can_move {\n        if !unable_reason.is_empty() { sparring_trace_detail(battle, actor, actor, 0, unable_reason, 0, false); }')
    for call in (
        "pre_move_check(&crate::rules::Rules::CHAMPIONS_MC, &mut mon, moves_table::get(move_ids::TACKLE), DamageHandlers::NONE, false, false, &mut Rng::new(seed))",
        "pre_move_check(&crate::rules::Rules::CHAMPIONS_MC, &mut mon, &move_data, DamageHandlers::NONE, false, false, &mut rng)",
    ):
        core = once(core, call, call[:-1] + ', &mut "")')
    core = once(core, "        if mon.disable_turns > 0 && move_id == mon.disable_move && z_move.is_none() && max_move.is_none() && !spared {",
                '        if mon.disable_turns > 0 && move_id == mon.disable_move && z_move.is_none() && max_move.is_none() && !spared {\n            sparring_trace_detail(battle, actor, actor, 0, "cant:Disable", 0, false);')
    core = once(core, "        if (taunted || imprisoned || heal_blocked || grounded_out) && z_move.is_none() && max_move.is_none() {",
                '''        if (taunted || imprisoned || heal_blocked || grounded_out) && z_move.is_none() && max_move.is_none() {
            let reason = match (taunted, imprisoned, heal_blocked, grounded_out) {
                (true, false, false, false) => "cant:Taunt",
                (false, true, false, false) => "cant:Imprison",
                (false, false, true, false) => "cant:Heal Block",
                (false, false, false, true) => "cant:Gravity",
                _ => "cant:Move restricted",
            };
            sparring_trace_detail(battle, actor, actor, 0, reason, 0, false);''')
    # Trace confirmed outcomes, not inferred net HP or speculative mechanics.
    core = once(core, "    let hit = hit_check_accuracy_roll(battle, actor, target, move_id, move_data, rng);",
                "    let hit = hit_check_accuracy_roll(battle, actor, target, move_id, move_data, rng);\n    if !hit { sparring_trace_detail(battle, actor, target, move_id, \"miss\", 0, false); }")
    core = once(core, "        record = Some(HitRecord { attacker: actor, target, move_id, damage_dealt: realized_dealt, contact_punish_damage, inputs, fixed_damage, hp_before_hit, move_type, into_substitute: into_sub });",
                "        sparring_trace_detail(battle, actor, target, move_id, if into_sub { \"substitute\" } else { \"hit\" }, realized_dealt, inputs.is_crit && fixed_damage.is_none());\n        record = Some(HitRecord { attacker: actor, target, move_id, damage_dealt: realized_dealt, contact_punish_damage, inputs, fixed_damage, hp_before_hit, move_type, into_substitute: into_sub });")
    core = once(core, "    if move_data.blocked_by_protect && !bypasses_protect && !status_through_shield && mon_at(battle, target).volatiles.has(volatile_flags::PROTECTED) {\n        apply_shield_punish(battle, actor, target, move_data, rng);",
                "    if move_data.blocked_by_protect && !bypasses_protect && !status_through_shield && mon_at(battle, target).volatiles.has(volatile_flags::PROTECTED) {\n        sparring_trace_detail(battle, actor, target, move_id, \"blocked\", 0, false);\n        apply_shield_punish(battle, actor, target, move_data, rng);")
    # All these branches are real target-protection outcomes, not misses.
    # Keep their existing control flow and the public "blocked" event schema.
    protection_branches = (
        '            || crate::abilities::self_or_ally_unbroken(battle, target, engine_data::abilities_table::ability_ids::DAZZLING, breaks_molds_mon(mon_at(battle, actor))))\n    {',
        '        && (effects.wide_guard_blocks_status || move_data.category != Category::Status)\n    {',
        '    if guarded_priority && protectable && battle.sides[target.side as usize].side_conditions.quick_guard {',
        '    if move_priority > 0 && battle.field.terrain == crate::field::Terrain::Psychic && target.side != actor.side && is_grounded(mon_at(battle, target)) {',
        '    if target != actor && mon_at(battle, target).volatiles.conds.has(crate::mon::condition_ids::MAXGUARD) && !bypasses_max_guard(move_id) {',
        '            && move_data.blocked_by_protect\n            && !bypasses_protect)\n    {',
    )
    for branch in protection_branches:
        core = once(core, branch, branch + '\n        sparring_trace_detail(battle, actor, target, move_id, "blocked", 0, false);')
    # Ability immunity/redirection must name the actual confirmed recipient and cause.
    ability_branches = (
        ('        && target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::GOODASGOLD\n    {', '"immune:Good as Gold"'),
        ('        && battle.rules().prankster_dark_immunity\n        && mon_at(battle, target).types.contains(&Some(engine_data::type_chart::Type::Dark))\n    {', '"immune:Prankster (Dark)"'),
        ('        && !matches!(hit_effectiveness(battle, actor, target, move_id, effective_move_type(battle, actor, move_id, move_data)), Effectiveness::Normal(s) if s > 0)\n    {', '"immune:Wonder Guard"'),
        ('    if oblivious_try_hit && target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::OBLIVIOUS {', '"immune:Oblivious"'),
        ('        && target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::FLASHFIRE\n    {', '"immune:Flash Fire"'),
        ('        && target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::SOUNDPROOF\n    {', '"immune:Soundproof"'),
        ('        && target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::TELEPATHY\n    {', '"immune:Telepathy"'),
        ('        && target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::VOLTABSORB\n    {', '"immune:Volt Absorb"'),
        ('        if move_type == engine_data::type_chart::Type::Grass && ability == engine_data::abilities_table::ability_ids::SAPSIPPER {', '"immune:Sap Sipper"'),
        ('        if move_type == engine_data::type_chart::Type::Fire && ability == engine_data::abilities_table::ability_ids::WELLBAKEDBODY {', '"immune:Well-Baked Body"'),
        ('        if is_wind_move(move_id) && ability == engine_data::abilities_table::ability_ids::WINDRIDER {', '"immune:Wind Rider"'),
        ('        if move_type == engine_data::type_chart::Type::Electric && ability == engine_data::abilities_table::ability_ids::MOTORDRIVE {', '"immune:Motor Drive"'),
        ('        if move_type == engine_data::type_chart::Type::Ground && ability == engine_data::abilities_table::ability_ids::EARTHEATER {', '"immune:Earth Eater"'),
        ('    if move_data.bullet && target != actor && target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::BULLETPROOF {', '"immune:Bulletproof"'),
        ('        && matches!(target_ability(battle, actor, target), engine_data::abilities_table::ability_ids::WATERABSORB | engine_data::abilities_table::ability_ids::DRYSKIN)\n    {', 'if target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::WATERABSORB { "immune:Water Absorb" } else { "immune:Dry Skin" }'),
        ('                | (engine_data::type_chart::Type::Water, engine_data::abilities_table::ability_ids::STORMDRAIN)\n        )\n    {', 'if target_ability(battle, actor, target) == engine_data::abilities_table::ability_ids::LIGHTNINGROD { "immune:Lightning Rod" } else { "immune:Storm Drain" }'),
    )
    for branch, cause in ability_branches:
        core = once(core, branch, branch + "\n        sparring_trace_detail(battle, actor, target, move_id, " + cause + ", 0, false);")
    core = once(core, "    if battle.rules().type_immunity_before_try_hit && type_immune(battle, actor, target, move_id, move_data) {",
                "    if battle.rules().type_immunity_before_try_hit && type_immune(battle, actor, target, move_id, move_data) {\n        sparring_trace_detail(battle, actor, target, move_id, \"immune\", 0, false);")
    core = once(core, "    !(!battle.rules().type_immunity_before_try_hit && type_immune(battle, actor, target, move_id, move_data))",
                "    if !battle.rules().type_immunity_before_try_hit && type_immune(battle, actor, target, move_id, move_data) {\n        sparring_trace_detail(battle, actor, target, move_id, \"immune\", 0, false);\n        return false;\n    }\n    true")
    core = once(core, "pub fn step(battle: &mut Battle, actions: [JointAction; 2]) {", CORE + "pub fn step(battle: &mut Battle, actions: [JointAction; 2]) {")
    py = binding.read_text(encoding="utf-8")
    py = once(py, "    fn errors(&self) -> Vec<String> {", BINDING + "    fn errors(&self) -> Vec<String> {")
    # Native mechanics are untouched. Export only publicly visible field/side
    # conditions from the pinned inspect schema; never expose counters/HP of
    # hidden monsters or the identity of a Wish/Future Sight source.
    field_anchor = '        out.set_item("field", f)?;'
    fields = ("magic_room", "wonder_room", "fairy_lock", "mud_sport", "water_sport")
    py = once(py, field_anchor, "".join(
        f'        f.set_item("{name}", b.field.{name}_turns)?;\n' for name in fields) + field_anchor)
    # A forced replacement can pause an unfinished turn. Guards must remain
    # visible then, but stale native guard flags after a completed turn must not.
    pause_anchor = '        out.set_item("pending", pending)?;'
    py = once(py, pause_anchor, pause_anchor + '\n        out.set_item("turn_paused", b.resume.is_some())?;')
    side_anchor = '            sd.set_item("conds", c)?;'
    timers = ("mist", "lucky_chant", "sea_of_fire", "swamp", "rainbow")
    layers = ("spikes", "toxic_spikes")
    booleans = ("stealth_rock", "sticky_web", "steelsurge", "wide_guard", "quick_guard", "crafty_shield", "mat_block")
    py = once(py, side_anchor, "".join(
        [f'            c.set_item("{name}", sc.{name}_turns)?;\n' for name in timers] +
        [f'            c.set_item("{name}", sc.{name})?;\n' for name in layers] +
        [f'            c.set_item("{name}", sc.{name} as u8)?;\n' for name in booleans]) + side_anchor)
    # Delayed effects are position-scoped, even when the occupant changes.
    # Expose bounded public timers only: never wish_hp or future_source.
    delayed = """
            for (slot, suffix) in ["a", "b"].iter().enumerate() {
                c.set_item(format!("wish_{}", suffix), sc.wish_turns[slot])?;
                c.set_item(format!("healing_wish_{}", suffix), sc.healing_wish[slot] as u8)?;
                let turns = sc.future_turns[slot];
                let public_turns = if turns <= 3 { turns } else { 0 };
                for (name, id) in [
                    ("future_sight", engine_data::moves_table::move_ids::FUTURESIGHT),
                    ("doom_desire", engine_data::moves_table::move_ids::DOOMDESIRE),
                ] {
                    c.set_item(format!("{}_{}", name, suffix),
                        if sc.future_move[slot] == id { public_turns } else { 0 })?;
                }
            }
"""
    py = once(py, side_anchor, delayed + side_anchor)

    # Read public, visible volatile presence without modifying the policy's
    # OBS_VERSION or feature vector. Never export source identities or counters.
    mon_anchor = '                md.set_item("pp", m.pp.to_vec())?;'
    extra = """
                use engine_core::mon::{volatile_flags, condition_ids, mon_flags};
                let public_volatiles: Vec<&str> = [
                    (m.leech_seeder != 0, "Leech Seed"),
                    (m.volatiles.has(volatile_flags::FLASHFIRE), "Flash Fire"),
                    (m.volatiles.has(volatile_flags::GASTRO_ACID), "Gastro Acid"),
                    (m.flags.has(mon_flags::NGAS_LIVE), "Neutralizing Gas"),
                    (m.flags.has(mon_flags::NGAS_SUPPRESSED), "Ability suppressed"),
                    (m.volatiles.has(volatile_flags::CURSED), "Curse"),
                    (m.volatiles.has(volatile_flags::AQUA_RING), "Aqua Ring"),
                    (m.volatiles.has(volatile_flags::INGRAIN), "Ingrain"),
                    (m.volatiles.has(volatile_flags::TORMENT), "Torment"),
                    (m.magnet_rise_turns > 0, "Magnet Rise"),
                    (m.volatiles.conds.has(condition_ids::ATTRACT), "Attract"),
                ].iter().filter_map(|&(active, name)| active.then_some(name)).collect();
                md.set_item("public_volatiles", public_volatiles)?;
"""
    py = once(py, mon_anchor, mon_anchor + extra)

    turn.write_text(core, encoding="utf-8")
    binding.write_text(py, encoding="utf-8")


def main():
    root, python = installation()
    if not shutil.which("cargo") or not shutil.which("git"):
        raise SystemExit("Se requieren Git y Rust/cargo (MSVC en Windows). No se modificó la instalación oficial.")
    target = root / "sparring-trace"
    print("[1/4] Download pinned OpenVGC " + RELEASE["traceTag"] + " source", flush=True)
    with tempfile.TemporaryDirectory(prefix="openvgc-trace-build-") as temp:
        src = Path(temp) / "source"
        subprocess.run(["git", "clone", "--depth", "1", "--branch", RELEASE["traceTag"],
                        "https://github.com/HibikiDev/openVGCengine.git", str(src)], check=True)
        source_commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=src, text=True).strip()
        if source_commit != RELEASE["traceCommit"]:
            raise RuntimeError("OpenVGC source tag no longer matches the reviewed commit")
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
        subprocess.run([str(python), "-c", "import sys;sys.path.insert(0,sys.argv[1]);import vgc_engine as v;assert v.OBS_VERSION==int(sys.argv[2]) and hasattr(v.BattlePool,'step_traced') and v.BattlePool(1).sparring_trace_version()==9;print(v.__file__)", str(isolated), str(RELEASE["obsVersion"])], check=True)
        smoke = Path(__file__).resolve().parents[1] / "battle_lab/openvgc_sparring_session.py"
        subprocess.run([str(python), "-c", "import sys,runpy;sys.path[:0]=[sys.argv[1],sys.argv[2]];path=sys.argv[3];sys.argv=[path,\'--smoke\'];runpy.run_path(path,run_name=\'__main__\')", str(isolated), str(smoke.parent), str(smoke)], check=True)
        target.mkdir(exist_ok=True)
        shutil.copy2(isolated / name, target / name)
        print("PASS: isolated trace extension installed at", target, flush=True)


if __name__ == "__main__":
    main()
