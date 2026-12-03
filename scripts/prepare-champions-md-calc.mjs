/** Build a Champions M-D damage-calc data overlay from the pinned Showdown Dex.
 * Writes ONLY to a clean, separate damage-calc checkout. No active app files.
 */
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { auditChampionsMdCatalog } from "./audit-champions-md.mjs";

const SHOWDOWN_REV = "239efba02ba1247817ea972a52ba2d47d1e318b2";
const CALC_REV = "eb9c8c198f731a7ba12f1a2d0453d23e03b0869f";
const [showdownArg, calcArg, snapshotArg = ".cache/showdown-dex-m-d.json.gz"] = process.argv.slice(2);
if (!showdownArg || !calcArg) throw new Error("Usage: node scripts/prepare-champions-md-calc.mjs <showdown checkout> <damage-calc checkout> [candidate snapshot]");
const showdown = resolve(showdownArg);
const calc = resolve(calcArg);
function verify(path, rev) {
  const actual = execFileSync("git", ["-C", path, "rev-parse", "HEAD"], {encoding:"utf8"}).trim();
  if (actual !== rev) throw new Error("Expected " + rev + ", got " + actual + " in " + path);
}
verify(showdown, SHOWDOWN_REV);
verify(calc, CALC_REV);
if (execFileSync("git", ["-C", calc, "status", "--porcelain", "--untracked-files=no"], {encoding:"utf8"}).trim()) throw new Error("Use a clean damage-calc checkout.");
const snapshot = JSON.parse(gunzipSync(await readFile(resolve(snapshotArg))).toString("utf8"));
if (!auditChampionsMdCatalog(snapshot).catalogReady || snapshot.metadata.sourceRevision !== SHOWDOWN_REV) throw new Error("Invalid M-D candidate.");
const require = createRequire(import.meta.url);
const dex = require(resolve(showdown, "dist/sim/dex.js")).Dex.mod("champions");
const idOf = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const uniq = (a) => [...new Set(a)].sort();

const speciesNames = [], speciesPatch = {}, abilities = [], moveNames = [], movePatch = {}, items = [];
for (const id of snapshot.formats.champions) {
  const s = dex.species.get(id);
  if (!s.exists || s.isNonstandard || s.tier === "Illegal") throw new Error("Illegal species " + id);
  speciesNames.push(s.name);
  abilities.push(...Object.values(s.abilities));
  const bs = s.baseStats;
  speciesPatch[s.name] = {
    types: s.types, bs: {hp:bs.hp, at:bs.atk, df:bs.def, sa:bs.spa, sd:bs.spd, sp:bs.spe},
    weightkg:s.weightkg, abilities:{0:s.abilities[0]},
    ...(idOf(s.baseSpecies) !== id && s.baseSpecies ? {baseSpecies:s.baseSpecies} : {}),
    ...(s.otherFormes?.length ? {otherFormes:s.otherFormes} : {}),
  };
}
for (const id of snapshot.itemFormats.champions) {
  const item = dex.items.get(id);
  if (!item.exists || item.isNonstandard) throw new Error("Illegal item " + id);
  items.push(item.name);
}
const flagMap = {contact:"makesContact",punch:"isPunch",bite:"isBite",bullet:"isBullet",sound:"isSound",pulse:"isPulse",slicing:"isSlicing",wind:"isWind"};
// All referenced moves are overlaid for balance changes, not just new species.
for (const id of uniq(snapshot.formats.champions.flatMap(id => snapshot.species[id].championsMoves ?? []))) {
  const m = dex.moves.get(id);
  if (!m.exists || m.isNonstandard) continue;
  moveNames.push(m.name);
  const data = {bp:m.basePower, type:m.type, category:m.category, priority:m.priority, target:m.target};
  for (const [flag,key] of Object.entries(flagMap)) data[key] = Boolean(m.flags?.[flag]);
  for (const key of ["recoil","drain","multihit","willCrit","breaksProtect","hasCrashDamage","mindBlownRecoil","struggleRecoil","overrideOffensiveStat","overrideDefensiveStat","overrideOffensivePokemon"]) if (m[key] !== undefined) data[key] = m[key];
  data.secondaries = Boolean(m.secondary || m.secondaries?.length);
  movePatch[m.name] = data;
}
function inject(source, anchor, addition) {
  if (source.split(anchor).length !== 2) throw new Error("Unexpected upstream layout: " + anchor);
  return source.replace(anchor, addition + "\n" + anchor);
}
function appendUnique(list, names) {
  return "for (const name of " + JSON.stringify(uniq(names)) + ") { if (!" + list + ".includes(name)) " + list + ".push(name); }";
}
const edits = [];
async function stage(file, transform) {
  const path = resolve(calc, "calc/src/data", file);
  const before = await readFile(path,"utf8");
  const after = transform(before);
  if (after === before) throw new Error("No change for " + file);
  edits.push([path,after]);
}
await stage("species.ts", s => inject(s, "const CHAMPIONS: {[name: string]: SpeciesData} = extend(", appendUnique("CHAMPIONS_LIST", speciesNames) + "\nfor (const [name, patch] of Object.entries(" + JSON.stringify(speciesPatch) + ")) { CHAMPIONS_PATCH[name] = Object.assign({}, CHAMPIONS_PATCH[name], patch) as DeepPartial<SpeciesData>; }").replace("CHAMPIONS_LIST.map(s => [s, SV[s]])","CHAMPIONS_LIST.map(s => [s, SV[s] ?? {}])"));
await stage("moves.ts", s => inject(s, "const CHAMPIONS: {[name: string]: MoveData} = extend(", appendUnique("CHAMPIONS_LIST", moveNames) + "\nfor (const [name, patch] of Object.entries(" + JSON.stringify(movePatch) + ")) { CHAMPIONS_PATCH[name] = Object.assign({}, CHAMPIONS_PATCH[name], patch) as DeepPartial<MoveData>; }").replace("CHAMPIONS_LIST.map(m => [m, SV[m]])","CHAMPIONS_LIST.map(m => [m, SV[m] ?? {}])"));
await stage("abilities.ts", s => inject(s, "export const ABILITIES = [CHAMPIONS,", appendUnique("CHAMPIONS", abilities)));
await stage("items.ts", s => inject(s, "export const ITEMS = [CHAMPIONS,", appendUnique("CHAMPIONS", items)));
// Champions 1.3 changes Toxic Boost (2x) and Gen 0 Transistor (1.3x).
const mechanicsPath = resolve(calc, "calc/src/mechanics/gen789.ts");
let mechanics = await readFile(mechanicsPath, "utf8");
const toxicBoostPattern = "bpMods.push(6144);\n    desc.attackerAbility = attacker.ability;";
const toxicBoostIndex = mechanics.indexOf("attacker.hasAbility('Toxic Boost')");
const toxicBoostModifierIndex = mechanics.indexOf(toxicBoostPattern, toxicBoostIndex);
if (toxicBoostIndex < 0 || toxicBoostModifierIndex < 0) throw new Error("Toxic Boost upstream layout changed");
mechanics = mechanics.slice(0, toxicBoostModifierIndex) + mechanics.slice(toxicBoostModifierIndex).replace(toxicBoostPattern, "bpMods.push(gen.num === 0 && attacker.hasAbility('Toxic Boost') ? 8192 : 6144);\n    desc.attackerAbility = attacker.ability;");
const transistor = "atMods.push(gen.num >= 9 ? 5325 : 6144);";
if (!mechanics.includes(transistor)) throw new Error("Transistor upstream layout changed");
mechanics = mechanics.replace(transistor, "atMods.push(gen.num === 0 || gen.num >= 9 ? 5325 : 6144);");
edits.push([mechanicsPath, mechanics]);
for (const [path, data] of edits) await writeFile(path, data);
console.log("Prepared calc M-D overlay: " + speciesNames.length + " species, " + items.length + " items, " + uniq(abilities).length + " abilities, " + Object.keys(movePatch).length + " move overrides. Compile and run damage gate before promotion.");
