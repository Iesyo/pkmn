import assert from "node:assert/strict";
import test, { after } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
after(async () => { await vite.close(); });
const { observedStatPoints, championsSpeed, observationsFromPaste, buildSpeedDistributions, compareSpeed, META_SPEED_TTL, META_SPEED_INDEX_VERSION, observedItemSpeed } = await vite.ssrLoadModule("/lib/meta-speed-tiers.ts");

test("only explicit legal Champions allocations contribute observed speed", () => {
  assert.equal(observedStatPoints("32 HP / 32 Atk / 2 Def"), 0);
  assert.equal(observedStatPoints("4 HP / 30 SpA / 32 Spe"), 32);
  for (const spread of ["", "252 Spe", "32 HP / 32 Spe / 4 Atk", "10 Spe / 20 Spe", "12 nonsense", "-1 Spe"]) assert.equal(observedStatPoints(spread), null);
  assert.equal(championsSpeed("Charizard", 0, "Serious"), 120);
  assert.equal(championsSpeed("Charizard", 32, "Timid"), 167);
  assert.equal(championsSpeed("Charizard", 32, ""), null);
});

test("missing nature/SP are not imputed and Mega is a separate sample", () => {
  const blocks = [
    "Charizard @ Charizardite Y\nAbility: Blaze\nEVs: 32 SpA / 32 Spe / 2 HP\nTimid Nature\n- Protect",
    "Garchomp\nEVs: 32 HP / 32 Atk / 2 Def\nAdamant Nature\n- Protect",
    "Incineroar\nAdamant Nature\n- Protect",
    "Rillaboom\nEVs: 32 Spe\n- Protect",
    "Farigiraf\nEVs: 252 Spe\nTimid Nature\n- Protect",
    "Pelipper\nSP: 32 HP / 32 Spe / 2 Def\nModest Nature\n- Protect",
  ];
  const observed = observationsFromPaste(blocks.join("\n\n"));
  assert.deepEqual(observed.map(s => s.species).sort(), ["Charizard", "Charizard-Mega-Y", "Garchomp", "Pelipper"].sort());
  assert.equal(observed.find(s => s.species === "Garchomp").speed, championsSpeed("Garchomp", 0, "Adamant"));
});

test("cumulative counts distinguish strict wins, ties and Trick Room", () => {
  const [d] = buildSpeedDistributions([135,135,135,145,154,154,169,169,169,169].map(speed => ({ species: "Garchomp", speed })));
  assert.deepEqual(compareSpeed(d,145), { wins:3,ties:1,losses:6 });
  assert.deepEqual(compareSpeed(d,146), { wins:4,ties:0,losses:6 });
  assert.deepEqual(compareSpeed(d,145,true), { wins:6,ties:1,losses:3 });
  assert.deepEqual(compareSpeed(d,1), { wins:0,ties:0,losses:10 });
  assert.deepEqual(compareSpeed(d,300), { wins:10,ties:0,losses:0 });
  assert.equal(META_SPEED_TTL, 12*60*60*1000);
});

test("builder edits do not trigger corpus requests and cache persists incremental batches", async () => {
  const [ui,route,builder] = await Promise.all([
    readFile(new URL("../components/vgc/meta-speed-tiers.tsx", import.meta.url),"utf8"),
    readFile(new URL("../app/api/meta-speed-tiers/route.ts", import.meta.url),"utf8"),
    readFile(new URL("../components/vgc/team-builder.tsx", import.meta.url),"utf8"),
  ]);
  assert.match(ui, /\}, \[enabled, format, globalBusy, dataEpoch\]\);/);
  assert.doesNotMatch(ui, /setTailwind|setTrickRoom|setBoost|setScarf|setMega|championsSpeed\(/);
  assert.match(ui, /\[index, speed, trickRoom\]/);
  assert.match(route, /t\.hasEvs && t\.pokepasteUrl/);
  assert.match(route, /pending\.slice\(0, BATCH\)/);
  assert.match(route, /if \(previous != null\) entries\[url\] = previous/);
  assert.match(route, /INSERT INTO app_settings/);
  assert.match(route, /state\.index\.expiresAt <= now/);
  assert.match(builder, /<MetaSpeedTiers speed=\{calculatorEffectiveStats.left\?\.spe \?\? null\} trickRoom=\{Boolean\(calculatorField.trickRoom\)\}/);
  assert.match(builder, /<BuilderCoverage pokemon=\{pokemon\}/);
});

test("the calculator and meta sidebar share the same effective stats and slot context", async () => {
  const [builder, calculator, ui] = await Promise.all([
    readFile(new URL("../components/vgc/team-builder.tsx", import.meta.url),"utf8"),
    readFile(new URL("../components/vgc/damage-calculator.tsx", import.meta.url),"utf8"),
    readFile(new URL("../components/vgc/meta-speed-tiers.tsx", import.meta.url),"utf8"),
  ]);
  assert.match(builder, /calculatorSessions\[calculatorSessionKey\] \?\? defaultCalculatorSession/);
  assert.match(builder, /sharedRival \? \{ \.\.\.baseCalculatorSession, \.\.\.sharedRival \}/);
  assert.match(builder, /calculateEffectiveStats\(format, calculatorLeft, calculatorRight, calculatorField\)/);
  assert.match(builder, /effectiveStats=\{calculatorEffectiveStats\}/);
  assert.match(builder, /defaultSession=\{defaultCalculatorSession\}/);
  assert.match(calculator, /savedSession \?\? defaultSession \?\? localSession/);
  assert.match(calculator, /providedEffectiveStats \?\? calculateEffectiveStats/);
  assert.match(calculator, /const leftSpeed = effectiveStats.left\?\.spe \?\? null/);
  assert.match(ui, /compareSpeed\(d, speed, trickRoom\)/);
  assert.doesNotMatch(ui, /type="checkbox"|Nivel de velocidad/);
});

test("Choice Scarf is counted once per observed rival and rounds odd speeds down", () => {
  assert.equal(observedItemSpeed(131, "Choice Scarf"), 196);
  assert.equal(observedItemSpeed(130, "choice scarf"), 195);
  assert.equal(observedItemSpeed(131, "Focus Sash"), 131);
  assert.equal(observedItemSpeed(131, ""), 131);
  const blocks = [
    "Garchomp @ Choice Scarf\nEVs: 32 HP / 32 Atk / 2 Def\nAdamant Nature\n- Protect",
    "Garchomp @ Focus Sash\nEVs: 32 HP / 32 Atk / 2 Def\nAdamant Nature\n- Protect",
    ...Array.from({length:4}, () => "Incineroar\n- Protect"),
  ];
  const raw = championsSpeed("Garchomp", 0, "Adamant");
  const samples = observationsFromPaste(blocks.join("\n\n"));
  assert.equal(samples.length, 2);
  assert.equal(samples[0].speed, Math.floor(raw * 3 / 2));
  assert.equal(samples[1].speed, raw);
  const [d] = buildSpeedDistributions(samples);
  assert.equal(d.total, 2);
  assert.equal(d.scarfCount, 1);
  assert.deepEqual(compareSpeed(d, raw+1), { wins:1,ties:0,losses:1 });
  assert.deepEqual(compareSpeed(d, samples[0].speed), { wins:1,ties:1,losses:0 });
  assert.deepEqual(compareSpeed(d, raw+1, true), { wins:1,ties:0,losses:1 });
});

test("the item-aware index cannot reuse v1 item-blind observations", async () => {
  assert.equal(META_SPEED_INDEX_VERSION, 3);
  const [route,client] = await Promise.all([
    readFile(new URL("../app/api/meta-speed-tiers/route.ts", import.meta.url),"utf8"),
    readFile(new URL("../lib/global-data-refresh.ts", import.meta.url),"utf8"),
  ]);
  assert.ok(route.includes('meta_speed_v${META_SPEED_INDEX_VERSION}_${CHAMPIONS_REGULATION}'));
  assert.match(route, /value.index\?\.version !== META_SPEED_INDEX_VERSION/);
  assert.match(client, /data.version !== META_SPEED_INDEX_VERSION/);
  assert.match(client, /cachedSpeed\?\.version === META_SPEED_INDEX_VERSION/);
});

test("Speed Tiers removes the redundant selected Pokémon summary but retains the comparison row", async () => {
  const ui = await readFile(new URL("../components/vgc/meta-speed-tiers.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(ui, /Speed de la calculadora|Naturaleza sin declarar|resolveBattleSpeciesName|parseEvs/);
  assert.match(ui, /<span>Tu Pokémon<\/span><span>\{speed\}<\/span>/);
  assert.match(ui, /compareSpeed\(d, speed, trickRoom\)/);
  assert.match(ui, /Antes en TR/);
  assert.match(ui, /Choice Scarf incluido/);
  assert.match(ui, /speed === null/);
});


test("explicit Mega labels yield one base projection and one distinct Mega projection",()=>{
  const blocks=["Charizard-Mega-Y @ Charizardite Y\nEVs: 32 Spe\nTimid Nature\n- Protect",...Array.from({length:5},()=>"Incineroar\n- Protect")];
  const samples=observationsFromPaste(blocks.join("\n\n"));
  assert.deepEqual(samples.map(x=>x.species),["Charizard","Charizard-Mega-Y"]);
  assert.equal(samples[0].speed,championsSpeed("Charizard",32,"Timid"));
  assert.equal(samples[1].speed,championsSpeed("Charizard-Mega-Y",32,"Timid"));
});
