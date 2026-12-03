import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { auditChampionsMdCatalog, REQUIRED_M_D_SPECIES } from "./audit-champions-md.mjs";
import { MD_SHOWDOWN_REVISION } from "../lib/champions-md-manifest.mjs";

const [snapshotPath, calcPath] = process.argv.slice(2);
if (!snapshotPath || !calcPath) throw new Error("Usage: node scripts/check-champions-md-engine.mjs <snapshot.gz> <compiled calc index.js>");
const snapshot = JSON.parse(gunzipSync(await readFile(resolve(snapshotPath))).toString("utf8"));
assert.ok(auditChampionsMdCatalog(snapshot).catalogReady, "incomplete M-D catalog");
assert.equal(snapshot.metadata.sourceRevision, MD_SHOWDOWN_REVISION);
const calc = createRequire(import.meta.url)(resolve(calcPath));
const { Generations, Pokemon, Move, Field, calculate, toID, MEGA_STONES } = calc;
const gen = Generations.get(0);
const problems = [];
const check = (condition, label) => { if (!condition) problems.push(label); };
for (const id of snapshot.formats.champions) {
  const entry = snapshot.species[id];
  const species = gen.species.get(toID(entry.name));
  check(species, "species: " + id);
  if (species) {
    const stats = entry.championsOverride?.baseStats ?? entry.baseStats;
    for (const stat of ["hp","atk","def","spa","spd","spe"]) check(species.baseStats[stat] === stats[stat], id + " base stat " + stat);
  }
  for (const ability of Object.values(entry.championsOverride?.abilities ?? entry.abilities)) check(gen.abilities.get(toID(ability)), id + " ability " + ability);
  for (const moveId of entry.championsMoves ?? []) check(snapshot.moves[moveId] && gen.moves.get(moveId), id + " move " + moveId);
}
for (const id of snapshot.itemFormats.champions) check(gen.items.get(id), "item: " + id);
assert.deepEqual(problems, [], "candidate snapshot and damage engine disagree");
const targets = ["Clefable", "Gengar", "Garchomp", "Incineroar"];
const field = new Field({gameType:"Doubles"});
for (const id of REQUIRED_M_D_SPECIES) {
  const entry = snapshot.species[id];
  const attacker = new Pokemon(0, entry.name, {level:50, nature:"Serious"});
  assert.ok(attacker.maxHP() > 0, id + " invalid HP");
  let positive = false;
  for (const moveId of entry.championsMoves ?? []) {
    const data = snapshot.moves[moveId];
    if (!data || (data.championsOverride?.category ?? data.category) === "Status") continue;
    for (const target of targets) {
      try {
        const result = calculate(0, attacker, new Pokemon(0,target,{level:50}), new Move(0,data.name), field);
        if (result.range()[1] > 0) { positive = true; break; }
      } catch { /* try another legal damaging move */ }
    }
    if (positive) break;
  }
  assert.ok(positive, id + " no positive damage with any legal attack");
}
for (const [stone, base, form] of [
  ["Latiasite","Latias","Latias-Mega"],
  ["Latiosite","Latios","Latios-Mega"],
  ["Heatranite","Heatran","Heatran-Mega"],
  ["Tatsugirinite","Tatsugiri","Tatsugiri-Curly-Mega"],
  ["Tatsugirinite","Tatsugiri-Droopy","Tatsugiri-Droopy-Mega"],
  ["Tatsugirinite","Tatsugiri-Stretchy","Tatsugiri-Stretchy-Mega"],
]) assert.equal(MEGA_STONES[stone]?.[base], form, "Mega mapping: " + base);

function maxDamage(attacker, defender, move, attackerOpts = {}, defenderOpts = {}) {
  return calculate(0, new Pokemon(0,attacker,{level:50,...attackerOpts}),new Pokemon(0,defender,{level:50,...defenderOpts}),new Move(0,move),new Field({gameType:"Doubles"})).range()[1];
}
assert.ok(maxDamage("Indeedee","Sneasler","Psychic") > 0, "M-C zero-damage regression");
assert.ok(maxDamage("Flygon","Clefable","Earthquake",{item:"Choice Band"}) > maxDamage("Flygon","Clefable","Earthquake"), "Choice Band");
assert.ok(maxDamage("Heatran","Clefable","Flash Cannon",{item:"Choice Specs"}) > maxDamage("Heatran","Clefable","Flash Cannon"), "Choice Specs");
assert.ok(maxDamage("Heatran","Clefable","Flash Cannon",{}, {item:"Assault Vest"}) < maxDamage("Heatran","Clefable","Flash Cannon"), "Assault Vest");
const normal = maxDamage("Zangoose","Clefable","Quick Attack",{ability:"Immunity",status:"psn"});
const toxic = maxDamage("Zangoose","Clefable","Quick Attack",{ability:"Toxic Boost",status:"psn"});
assert.ok(normal > 0 && toxic / normal > 1.8 && toxic / normal < 2.2, "Champions Toxic Boost");
const plain = maxDamage("Regieleki","Clefable","Thunderbolt",{ability:"Pressure"});
const transistor = maxDamage("Regieleki","Clefable","Thunderbolt",{ability:"Transistor"});
assert.ok(plain > 0 && transistor / plain > 1.2 && transistor / plain < 1.4, "Champions Transistor");
assert.equal(snapshot.moves.rockslide.championsOverride.accuracy,95,"Rock Slide balance");
console.log("M-D engine gate PASSED: " + snapshot.formats.champions.length + " species, " + snapshot.itemFormats.champions.length + " items; 32 new forms tested for positive damage; six Mega mappings and item/ability regressions.");
