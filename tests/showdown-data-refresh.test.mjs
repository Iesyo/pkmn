import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { gunzipSync } from "node:zlib";

import { Generations, toID } from "@smogon/calc";

import {
  CHAMPIONS_REGULATION,
  CHAMPIONS_REQUIRED_ITEM_IDS,
  CHAMPIONS_REQUIRED_SPECIES_IDS,
  SHOWDOWN_SNAPSHOT_SCHEMA,
  assertChampionsRegulationSnapshot,
} from "../lib/champions-regulation.mjs";
import {
  buildShowdownSnapshot,
  parseEs3Export,
  parseTeambuilderSource,
} from "../lib/showdown-snapshot-builder.mjs";

const clientUrl = new URL("../lib/showdown-data.ts", import.meta.url);
const storageUrl = new URL("../db/showdown-snapshot.ts", import.meta.url);
const routeUrl = new URL("../app/api/showdown-data/route.ts", import.meta.url);
const scriptUrl = new URL("../scripts/update-showdown-data.mjs", import.meta.url);
const checkoutScriptUrl = new URL("../scripts/update-showdown-data-from-checkout.mjs", import.meta.url);
const snapshotUrl = new URL("../public/data/showdown-dex.json.gz", import.meta.url);
const pokemonCardUrl = new URL("../components/vgc/pokemon-card.tsx", import.meta.url);
const techHintUrl = new URL("../components/vgc/showdown-tech-hint.tsx", import.meta.url);

test("parses Showdown generated JS without eval or vm", () => {
  const items = parseEs3Export(
    'exports.BattleItems = {choiceband:{name:"Choice Band",desc:"Boosts, foo: stays text"},"return":{name:"Return"},x:{flag:true}};',
    "BattleItems",
  );
  assert.equal(items.choiceband.name, "Choice Band");
  assert.equal(items.choiceband.desc, "Boosts, foo: stays text");
  assert.equal(items.return.name, "Return");
  assert.equal(items.x.flag, true);

  const abilities = parseEs3Export(
    'exports.BattleAbilities = {\n  static: {name:"Static", shortDesc:"May paralyze on contact."},\n  lightningrod: {name:"Lightning Rod", rating:3}\n};',
    "BattleAbilities",
  );
  assert.equal(abilities.static.name, "Static");
  assert.equal(abilities.static.shortDesc, "May paralyze on contact.");
  assert.equal(abilities.lightningrod.rating, 3);

  const table = {
    champions: { tiers: ["pikachu"], learnsets: { pikachu: { thunderbolt: "a" } }, items: ["lightball"] },
    gen9vgc: { tiers: ["pikachu"] },
    gen8vgc: { tiers: ["pikachu"] },
    gen7vgc: { tiers: ["pikachu"] },
    gen6vgc: { tiers: ["pikachu"] },
    items: ["lightball"],
    gen8: { items: ["lightball"] },
    gen7: { items: ["lightball"] },
    gen6: { items: ["lightball"] },
    learnsets: { pikachu: { thunderbolt: "a" } },
  };
  const encoded = JSON.stringify(table).replace(/['\\]/g, "\\$&");
  const source = `// DO NOT EDIT - automatically built with build-tools/build-indexes\nexports.BattleTeambuilderTable = JSON.parse('${encoded}');\n`;
  assert.deepEqual(parseTeambuilderSource(source).champions.tiers, ["pikachu"]);
});

test("builds a normalized rich snapshot from fetched Showdown sources", async () => {
  const table = {
    champions: {
      tiers: ["pikachu"],
      learnsets: { pikachu: { thunderbolt: "a" } },
      items: ["lightball"],
      overrideMoveData: { thunderbolt: { type: "Electric", basePower: 95 } },
      overrideAbilityData: { static: { rating: 4 } },
      overrideItemData: { lightball: { fling: { basePower: 30 } } },
      overrideSpeciesData: { pikachu: { types: ["Electric", "Fairy"] } },
    },
    gen9vgc: { tiers: ["pikachu"] },
    gen8vgc: { tiers: ["pikachu"] },
    gen7vgc: { tiers: ["pikachu"] },
    gen6vgc: { tiers: ["pikachu"] },
    items: ["lightball"],
    gen8: { items: ["lightball"] },
    gen7: { items: ["lightball"] },
    gen6: { items: ["lightball"] },
    learnsets: { pikachu: { thunderbolt: "6789" } },
  };
  const tableEncoded = JSON.stringify(table).replace(/['\\]/g, "\\$&");
  const responses = new Map([
    ["pokedex.json", JSON.stringify({ pikachu: { name: "Pikachu", types: ["Electric"], baseStats: { hp: 35, atk: 55, def: 40, spa: 50, spd: 50, spe: 90 }, abilities: { 0: "Static" } } })],
    ["moves.json", JSON.stringify({ thunderbolt: {
      num: 85,
      name: "Thunderbolt",
      type: "Electric",
      category: "Special",
      basePower: 90,
      accuracy: 100,
      pp: 15,
      priority: 0,
      target: "normal",
      flags: { protect: 1, mirror: 1 },
      secondary: { chance: 10, status: "par" },
      desc: "Has a 10% chance to paralyze the target.",
      shortDesc: "10% chance to paralyze the target.",
    } })],
    ["abilities.js", 'exports.BattleAbilities = {static:{name:"Static",desc:"Contact may paralyze the attacker.",shortDesc:"Contact may paralyze the attacker.",rating:2,num:9}};'],
    ["items.js", 'exports.BattleItems = {lightball:{name:"Light Ball",desc:"Doubles Pikachu attacking stats.",shortDesc:"Doubles Pikachu attacking stats.",num:236}};'],
    ["teambuilder-tables.js", `// DO NOT EDIT - automatically built with build-tools/build-indexes\nexports.BattleTeambuilderTable = JSON.parse('${tableEncoded}');\n`],
  ]);
  const fetcher = async (url) => {
    const key = [...responses.keys()].find((suffix) => url.endsWith(suffix));
    return key ? new Response(responses.get(key), { status: 200 }) : new Response("missing", { status: 404 });
  };

  const snapshot = await buildShowdownSnapshot(fetcher);
  assert.equal(snapshot.metadata.schema, SHOWDOWN_SNAPSHOT_SCHEMA);
  assert.equal(snapshot.metadata.regulation, "M-B");
  assert.equal(snapshot.species.pikachu.name, "Pikachu");
  assert.deepEqual(snapshot.species.pikachu.types, ["Electric"]);
  assert.deepEqual(snapshot.species.pikachu.championsOverride.types, ["Electric", "Fairy"]);
  assert.deepEqual(snapshot.species.pikachu.championsMoves, ["thunderbolt"]);
  assert.equal(snapshot.moves.thunderbolt.type, "Electric");
  assert.equal(snapshot.moves.thunderbolt.basePower, 90);
  assert.equal(snapshot.moves.thunderbolt.accuracy, 100);
  assert.equal(snapshot.moves.thunderbolt.pp, 15);
  assert.equal(snapshot.moves.thunderbolt.priority, 0);
  assert.deepEqual(snapshot.moves.thunderbolt.flags, ["mirror", "protect"]);
  assert.deepEqual(snapshot.moves.thunderbolt.effects.secondary, { chance: 10, status: "par" });
  assert.equal(snapshot.moves.thunderbolt.details.num, 85);
  assert.equal(snapshot.moves.thunderbolt.details.secondary, undefined);
  assert.equal(snapshot.moves.thunderbolt.shortDesc, "10% chance to paralyze the target.");
  assert.equal(snapshot.moves.thunderbolt.championsOverride.basePower, 95);
  assert.equal(snapshot.abilities.static.name, "Static");
  assert.equal(snapshot.abilities.static.shortDesc, "Contact may paralyze the attacker.");
  assert.equal(snapshot.abilities.static.rating, 2);
  assert.equal(snapshot.abilities.static.championsOverride.rating, 4);
  assert.equal(snapshot.items.lightball.name, "Light Ball");
  assert.equal(snapshot.items.lightball.shortDesc, "Doubles Pikachu attacking stats.");
  assert.equal(snapshot.items.lightball.details.num, 236);
  assert.deepEqual(snapshot.items.lightball.championsOverride.fling, { basePower: 30 });
  assert.deepEqual(snapshot.formats.champions, ["pikachu"]);
});

test("ships the complete M-C legality delta and rejects a regressive snapshot", async () => {
  const compressed = await readFile(snapshotUrl);
  const snapshot = JSON.parse(gunzipSync(compressed).toString("utf8"));

  assert.doesNotThrow(() => assertChampionsRegulationSnapshot(snapshot));
  assert.equal(snapshot.metadata.regulation, CHAMPIONS_REGULATION);
  assert.equal(snapshot.metadata.schema, SHOWDOWN_SNAPSHOT_SCHEMA);
  assert.match(snapshot.metadata.sourceRevision, /^[a-f0-9]{40}$/);
  assert.equal(snapshot.formats.champions.length, snapshot.metadata.regulation === "M-D" ? 383 : 351);
  assert.equal(snapshot.itemFormats.champions.length, snapshot.metadata.regulation === "M-D" ? 178 : 166);
  assert.ok(CHAMPIONS_REQUIRED_SPECIES_IDS.every((id) => snapshot.formats.champions.includes(id)));
  assert.ok(CHAMPIONS_REQUIRED_ITEM_IDS.every((id) => snapshot.itemFormats.champions.includes(id)));
  assert.deepEqual(snapshot.species.golisopodmega.championsOverride.abilities, { 0: "Tough Claws" });
  assert.deepEqual(snapshot.species.lucariomegaz.championsOverride.abilities, { 0: "Aura Guard" });

  const regressed = structuredClone(snapshot);
  regressed.formats.champions = regressed.formats.champions.filter((id) => id !== "pawmot");
  assert.throws(() => assertChampionsRegulationSnapshot(regressed), /pawmot/);
});

test("vendored damage engine covers the complete M-C catalog", async () => {
  const compressed = await readFile(snapshotUrl);
  const snapshot = JSON.parse(gunzipSync(compressed).toString("utf8"));
  const generation = Generations.get(0);

  for (const id of CHAMPIONS_REQUIRED_SPECIES_IDS) {
    const species = snapshot.species[id];
    assert.ok(species, `snapshot species: ${id}`);
    assert.ok(generation.species.get(toID(species.name)), `calc species: ${species.name}`);

    for (const moveId of species.championsMoves) {
      assert.ok(generation.moves.get(moveId), `calc move: ${snapshot.moves[moveId]?.name ?? moveId}`);
    }
    for (const ability of Object.values(species.championsOverride?.abilities ?? {})) {
      assert.ok(generation.abilities.get(toID(ability)), `calc ability: ${ability}`);
    }
  }

  for (const id of CHAMPIONS_REQUIRED_ITEM_IDS) {
    const item = snapshot.items[id];
    assert.ok(item, `snapshot item: ${id}`);
    assert.ok(generation.items.get(toID(item.name)), `calc item: ${item.name}`);
  }
});

test("wires regulation-scoped refresh through the server and D1", async () => {
  const [client, storage, route, script, checkoutScript, builder] = await Promise.all([
    readFile(clientUrl, "utf8"),
    readFile(storageUrl, "utf8"),
    readFile(routeUrl, "utf8"),
    readFile(scriptUrl, "utf8"),
    readFile(checkoutScriptUrl, "utf8"),
    readFile(new URL("../components/vgc/team-builder.tsx", import.meta.url), "utf8"),
  ]);

  assert.ok(client.includes('fetch("/api/showdown-data"'));
  assert.ok(client.includes('method: "POST"'));
  assert.ok(client.includes("regulation=${CHAMPIONS_REGULATION_CACHE_ID}"));
  assert.ok(client.includes("abilities: snapshot.abilities ?? {}"));
  assert.ok(client.includes("getMoveData"));
  assert.ok(client.includes("getAbilityData"));
  assert.ok(client.includes('format !== "champions"'));
  assert.ok(storage.includes("showdown_snapshot_gzip_base64_v2_"));
  assert.ok(storage.includes("assertChampionsRegulationSnapshot(snapshot)"));
  assert.ok(storage.includes('new CompressionStream("gzip")'));
  assert.ok(storage.includes("app_settings"));
  assert.ok(route.includes("buildShowdownSnapshot"));
  assert.ok(route.includes("saveStoredShowdownSnapshot"));
  assert.ok(route.includes("isChampionsRegulationSnapshotError"));
  assert.ok(route.includes('status: "unchanged"'));
  assert.ok(route.includes("status: 409"));
  assert.ok(client.includes("ShowdownRefreshUnchangedError"));
  const globalRefresh = await readFile(new URL("../lib/global-data-refresh.ts", import.meta.url), "utf8");
  assert.ok(globalRefresh.includes("error instanceof ShowdownRefreshUnchangedError"));
  assert.ok(builder.includes("[format, dataEpoch]"));
  assert.ok(script.includes('from "../lib/showdown-snapshot-builder.mjs"'));
  assert.ok(script.includes("assertChampionsRegulationSnapshot(snapshot)"));
  assert.ok(checkoutScript.includes("CHAMPIONS_SHOWDOWN_COMMIT"));
  assert.ok(checkoutScript.includes("assertChampionsRegulationSnapshot(snapshot)"));
  assert.ok(!script.includes('node:vm'));
});

test("surfaces move and ability technical details as hover hints on team cards", async () => {
  const [card, hint] = await Promise.all([
    readFile(pokemonCardUrl, "utf8"),
    readFile(techHintUrl, "utf8"),
  ]);

  assert.ok(card.includes('ShowdownTechHint kind="ability"'));
  assert.ok(card.includes('ShowdownTechHint kind="move"'));
  assert.ok(hint.includes("getMoveData"));
  assert.ok(hint.includes("getAbilityData"));
  assert.ok(hint.includes("formatMoveAccuracy"));
  assert.ok(hint.includes("BP"));
  assert.ok(hint.includes("Acc"));
  assert.ok(hint.includes("PP"));
  assert.ok(hint.includes("title={hint || undefined}"));
});
