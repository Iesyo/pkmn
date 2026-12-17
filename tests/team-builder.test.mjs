import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});

async function readSnapshot() {
  const compressed = await readFile(new URL("../public/data/showdown-dex.json.gz", import.meta.url));
  return JSON.parse(gunzipSync(compressed).toString("utf8"));
}

after(async () => {
  await vite.close();
});

test("reproduces the Pokémon Champions Stat Points formula", async () => {
  const { calculateStat } = await vite.ssrLoadModule("/lib/team-builder.ts");
  const baseStats = { hp: 80, atk: 160, def: 80, spa: 130, spd: 80, spe: 100 };

  assert.equal(calculateStat(baseStats, "HP", 2, 50, "Adamant", "champions"), 157);
  assert.equal(calculateStat(baseStats, "Atk", 31, 50, "Adamant", "champions"), 232);
  assert.equal(calculateStat(baseStats, "Def", 1, 50, "Adamant", "champions"), 101);
  assert.equal(calculateStat(baseStats, "SpA", 0, 50, "Adamant", "champions"), 135);
  assert.equal(calculateStat(baseStats, "SpD", 0, 50, "Adamant", "champions"), 100);
  assert.equal(calculateStat(baseStats, "Spe", 32, 50, "Adamant", "champions"), 152);
});

test("uses the official Showdown Champions types, abilities and learnsets", async () => {
  const snapshot = await readSnapshot();
  const { getLegalAbilities, getLegalMoves, getSpecies } = await vite.ssrLoadModule("/lib/showdown-data.ts");

  const charizard = getSpecies(snapshot, "Charizard");
  assert.deepEqual(charizard.types, ["Fire", "Flying"]);
  assert.deepEqual(charizard.baseStats, { hp: 78, atk: 84, def: 78, spa: 109, spd: 85, spe: 100 });
  assert.deepEqual(getLegalAbilities(snapshot, "Charizard"), ["Blaze", "Solar Power"]);
  assert.ok(getLegalMoves(snapshot, "Charizard", "champions").includes("Dragon Claw"));
});

test("the Teams type index covers the bundled Champions roster", async () => {
  const snapshot = await readSnapshot();
  const { getSpeciesTypes } = await vite.ssrLoadModule("/lib/pokemon-data.ts");

  for (const id of snapshot.formats.champions) {
    const species = snapshot.species[id];
    assert.ok(species, `Falta la especie ${id} en la Pokédex`);
    assert.deepEqual(getSpeciesTypes(species.name), species.championsOverride?.types ?? species.types, species.name);
  }
});

test("inherits a Champions learnset for Mega formes", async () => {
  const snapshot = await readSnapshot();
  const { getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");

  assert.ok(getLegalMoves(snapshot, "Charizard-Mega-X", "champions").includes("Dragon Claw"));
});

test("uses Showdown's complete static sprite catalog for modern species and forms", async () => {
  const { getSpriteUrl } = await vite.ssrLoadModule("/lib/pokemon-data.ts");

  assert.equal(
    getSpriteUrl("Miraidon"),
    "https://play.pokemonshowdown.com/sprites/gen5/miraidon.png",
  );
  assert.equal(
    getSpriteUrl("Ogerpon-Wellspring"),
    "https://play.pokemonshowdown.com/sprites/gen5/ogerpon-wellspring.png",
  );
  assert.equal(
    getSpriteUrl("Flutter Mane"),
    "https://play.pokemonshowdown.com/sprites/gen5/fluttermane.png",
  );
  assert.equal(
    getSpriteUrl("Chi-Yu"),
    "https://play.pokemonshowdown.com/sprites/gen5/chiyu.png",
  );
});

test("filters held items by the selected Showdown format", async () => {
  const snapshot = await readSnapshot();
  const { getLegalItems, isItemLegal } = await vite.ssrLoadModule("/lib/showdown-data.ts");

  assert.ok(getLegalItems(snapshot, "champions").includes("Charizardite X"));
  assert.equal(isItemLegal(snapshot, "Charizardite X", "champions"), true);
  assert.equal(isItemLegal(snapshot, "Firium Z", "gen7"), true);
  assert.equal(isItemLegal(snapshot, "Firium Z", "gen9"), false);
  assert.equal(isItemLegal(snapshot, "Booster Energy", "gen9"), true);
  assert.equal(isItemLegal(snapshot, "Booster Energy", "champions"), false);
  assert.equal(isItemLegal(snapshot, "", "champions"), true);
});

test("starts a wide calculator-only Team Builder in Champions with current summary cards", async () => {
  const { DEFAULT_BATTLE_FORMAT, DEFAULT_BATTLE_MECHANICS } = await vite.ssrLoadModule("/lib/team-builder.ts");
  const [dashboardSource, builderSource] = await Promise.all([
    readFile(new URL("../app/vgc-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/vgc/team-builder.tsx", import.meta.url), "utf8"),
  ]);
  const slotCard = builderSource.match(/function SlotCard[\s\S]*?function PasteDialog/)?.[0] ?? "";

  assert.equal(DEFAULT_BATTLE_FORMAT, "champions");
  assert.deepEqual(DEFAULT_BATTLE_MECHANICS, ["mega"]);
  assert.match(dashboardSource, /const \[builderVersionId, setBuilderVersionId\] = useState\(""\)/);
  assert.match(dashboardSource, /initialVersion=\{builderDraft\?\.version \?\? versions\.find\(\(version\) => version\.id === builderVersionId\)\}/);
  assert.doesNotMatch(dashboardSource, /initialVersion=.*\?\? left/);
  assert.match(dashboardSource, /w-full max-w-none/);
  assert.match(builderSource, /xl:grid-cols-\[270px_minmax\(0,1fr\)\]/);
  assert.match(builderSource, /data-team-calculator/);

  assert.match(slotCard, /relative h-56 min-w-0 overflow-hidden rounded-2xl border/);
  assert.doesNotMatch(slotCard, /group min-h-40/);
  assert.match(slotCard, /w-full min-w-0 truncate text-xs font-black text-white/);
  assert.match(slotCard, /flex h-16 shrink-0 items-center justify-center/);
  assert.match(slotCard, /size-16 object-contain/);
  assert.match(slotCard, /text-\[7px\].*>\{type\}<\/TypeBadge>/);
  assert.match(slotCard, /text-\[9px\].*<HeldItemLabel item=\{pokemon\.item\} fallback="Sin objeto"/);
  assert.match(slotCard, /text-\[9px\].*\{pokemon\.nature \|\| "Sin naturaleza"\}/);
  assert.match(slotCard, /text-\[9px\].*\{pokemon\.ability \|\| "Sin habilidad"\}/);
  assert.match(slotCard, /pokemon\.moves\.map\(\(move, moveIndex\) =>/);
  assert.match(slotCard, /mt-1\.5 space-y-0\.5 pb-2/);
});

test("Champions SP markers include only the favored nature and relevant HP benchmarks", async () => {
  const { getStatPointMarkers } = await vite.ssrLoadModule("/lib/team-builder.ts");
  const stats = { hp: 60, atk: 100, def: 80, spa: 130, spd: 80, spe: 100 };
  const marks = (item = "", ability = "", fire = false, substitute = false, nature = "Modest", format = "champions") =>
    getStatPointMarkers(stats, 50, nature, format, item, ability, fire, substitute);
  const points = (result, stat) => (result[stat] ?? []).map(m => m.value);
  assert.deepEqual(Object.keys(marks()), ["SpA"]);
  assert.deepEqual(points(marks(), "SpA"), [10,20,30]);
  assert.deepEqual(points(marks("Life Orb"), "HP"), [4,14,24]);
  assert.deepEqual(points(marks("Leftovers"), "HP"), [9,25]);
  assert.deepEqual(points(marks("Sitrus Berry"), "HP"), [1,5,9,13,17,21,25,29]);
  assert.deepEqual(points(marks("Flame Orb"), "HP"), [8,24]);
  assert.deepEqual(points(marks("Flame Orb", "Heatproof"), "HP"), [24]);
  assert.deepEqual(points(marks("Flame Orb", "Water Veil"), "HP"), []);
  assert.deepEqual(points(marks("Flame Orb", "", true), "HP"), []);
  assert.deepEqual(points(marks("Life Orb", "Magic Guard"), "HP"), []);
  assert.deepEqual(points(marks("Focus Sash"), "HP"), []);
  assert.deepEqual(marks("Focus Sash", "", false, false, "Serious"), {});
  assert.deepEqual(marks("Life Orb", "", false, false, "Modest", "gen9"), {});
  const combined = marks("Life Orb", "", false, true);
  assert.equal(combined.HP.find(m => m.value === 4).reasons.length, 2);
  assert.ok(combined.HP.every(m => m.statValue === 135+m.value));
  assert.ok(!points(marks("", "", false, true), "HP").includes(1));
  assert.ok(points(marks("", "", false, true), "HP").includes(0));
});

test("stat point markers do not change slider allocation and use active Mega stats and ability", async () => {
  const [editor,slider,calc] = await Promise.all([
    readFile(new URL("../components/vgc/pokemon-stat-editor.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/ui/slider.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/vgc/damage-calculator.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(editor, /markers=\{sliderMarkers\[stat\]\}/);
  assert.match(editor, /\[hp, atk, def, spa, spd, spe, pokemon.level, pokemon.nature, format, pokemon.item, battleAbility, fireType, hasSubstitute\]/);
  assert.match(editor, /onValueChange=\{\(next\) => setAllocation\(stat, next\[0\] \?\? 0\)\}/);
  assert.match(slider, /data-slot="slider-marker"/);
  assert.match(calc, /baseStats=\{battleSpecies\?\.baseStats \?\? null\}/);
  assert.match(calc, /battleAbility=\{displayedAbility\}/);
});
