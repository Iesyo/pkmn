import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { gzipSync, gunzipSync } from "node:zlib";

import {
  CHAMPIONS_REGULATION,
  CHAMPIONS_REGULATION_STARTED_AT,
  CHAMPIONS_REQUIRED_ITEM_IDS,
  CHAMPIONS_REQUIRED_SPECIES_IDS,
  CHAMPIONS_SHOWDOWN_COMMIT,
  assertChampionsRegulationSnapshot,
} from "../lib/champions-regulation.mjs";
import { buildShowdownSnapshot } from "../lib/showdown-snapshot-builder.mjs";
import { auditChampionsMdCatalog, REQUIRED_M_D_SPECIES, REQUIRED_M_D_ITEMS } from "./audit-champions-md.mjs";
import { writePokemonTypeIndex } from "./write-pokemon-type-index.mjs";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const candidateMd = args.includes("--md-candidate");
const checkout = resolve(args.find((arg) => !arg.startsWith("--")) ?? "../pokemon-showdown");
const pinnedRevision = candidateMd ? "239efba02ba1247817ea972a52ba2d47d1e318b2" : CHAMPIONS_SHOWDOWN_COMMIT;

async function git(...args) {
  return (await execFileAsync("git", ["-C", checkout, ...args], { encoding: "utf8" })).stdout.trim();
}

try {
  await execFileAsync("git", ["-C", checkout, "cat-file", "-e", `${pinnedRevision}^{commit}`]);
} catch {
  throw new Error(`El checkout de Showdown no conoce el commit requerido ${pinnedRevision}.`);
}

const revision = await git("rev-parse", "HEAD");
if (candidateMd && revision !== pinnedRevision) throw new Error(`Para M-D se requiere exactamente ${pinnedRevision}; HEAD=${revision}`);
const { Dex } = require(resolve(checkout, "dist/sim/dex.js"));
const championsDex = Dex.mod("champions");
// M-D uses the installed, validated snapshot as the historical baseline. The
// public teambuilder tables may lag the pinned server release.
const snapshot = candidateMd
  ? JSON.parse(gunzipSync(await readFile(new URL("../public/data/showdown-dex.json.gz", import.meta.url))).toString("utf8"))
  : await buildShowdownSnapshot();

function toId(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function sortedUnique(values) {
  return [...new Set(values)].sort();
}

function championsMoveIds(speciesId) {
  return sortedUnique(championsDex.species.getFullLearnset(speciesId)
    .flatMap(({ learnset }) => Object.keys(learnset ?? {}))
    .filter((id) => !candidateMd || (championsDex.moves.get(id).exists && !championsDex.moves.get(id).isNonstandard)));
}

const speciesIds = candidateMd ? sortedUnique([...snapshot.formats.champions, ...CHAMPIONS_REQUIRED_SPECIES_IDS, ...REQUIRED_M_D_SPECIES]) : CHAMPIONS_REQUIRED_SPECIES_IDS;
const itemIds = candidateMd ? sortedUnique([...snapshot.itemFormats.champions, ...CHAMPIONS_REQUIRED_ITEM_IDS, ...REQUIRED_M_D_ITEMS]) : CHAMPIONS_REQUIRED_ITEM_IDS;

for (const id of speciesIds) {
  const species = championsDex.species.get(id);
  if (!species.exists || species.isNonstandard || species.tier === "Illegal") {
    throw new Error(`${id} no es legal en el mod Champions del checkout indicado.`);
  }

  const previous = snapshot.species[id];
  const abilities = sortedUnique(Object.values(species.abilities ?? {}));
  const baseSpecies = toId(species.baseSpecies);
  snapshot.species[id] = {
    name: species.name,
    types: previous?.types ?? [...species.types],
    baseStats: previous?.baseStats ?? { ...species.baseStats },
    abilities: previous?.abilities ?? abilities,
    baseSpecies: previous?.baseSpecies ?? (baseSpecies && baseSpecies !== id ? baseSpecies : undefined),
    learnset: previous?.learnset ?? {},
    championsMoves: championsMoveIds(id),
    championsOverride: {
      ...(previous?.championsOverride ?? {}),
      types: [...species.types],
      baseStats: { ...species.baseStats },
      abilities: { ...species.abilities },
    },
  };

  for (const abilityName of abilities) {
    const abilityId = toId(abilityName);
    if (snapshot.abilities[abilityId]) continue;
    const ability = championsDex.abilities.get(abilityId);
    snapshot.abilities[abilityId] = {
      name: ability.name || abilityName,
      desc: "",
      shortDesc: "",
      rating: typeof ability.rating === "number" ? ability.rating : null,
      num: typeof ability.num === "number" ? ability.num : null,
      details: {},
    };
  }
}

for (const id of itemIds) {
  const item = championsDex.items.get(id);
  if (!item.exists || item.isNonstandard) {
    throw new Error(`${id} no es legal en el mod Champions del checkout indicado.`);
  }
  if (!snapshot.items[id]) {
    snapshot.items[id] = {
      name: item.name,
      desc: "",
      shortDesc: "",
      details: {
        num: item.num,
        gen: item.gen,
        megaStone: item.megaStone,
      },
    };
  }
}

snapshot.formats.champions = sortedUnique([
  ...snapshot.formats.champions,
  ...speciesIds,
]);
snapshot.formats.custom = sortedUnique([
  ...snapshot.formats.custom,
  ...speciesIds,
]);
snapshot.itemFormats.champions = sortedUnique([
  ...snapshot.itemFormats.champions,
  ...itemIds,
]);
snapshot.itemFormats.custom = sortedUnique([
  ...snapshot.itemFormats.custom,
  ...itemIds,
]);
if (candidateMd) {
  // Update every referenced legal move, including existing moves changed in 1.3.
  for (const id of sortedUnique(speciesIds.flatMap((id) => snapshot.species[id].championsMoves))) {
    const move = championsDex.moves.get(id);
    if (!move.exists || move.isNonstandard) continue;
    const previous = snapshot.moves[id];
    const override = Object.fromEntries(["type", "category", "basePower", "accuracy", "pp", "priority", "target", "flags", "secondary", "secondaries", "boosts", "self", "status", "volatileStatus", "drain", "recoil", "multihit", "critRatio"].filter((key) => move[key] !== undefined).map((key) => [key, move[key]]));
    snapshot.moves[id] = {
      name: move.name, type: move.type, category: move.category, basePower: move.basePower,
      accuracy: move.accuracy, pp: move.pp, priority: move.priority, target: move.target,
      flags: Object.keys(move.flags ?? {}).filter((key) => move.flags[key]).sort(),
      desc: move.desc ?? "", shortDesc: move.shortDesc ?? "", effects: {}, details: {},
      ...previous,
      championsOverride: { ...(previous?.championsOverride ?? {}), ...override },
    };
  }
  for (const id of Object.keys(snapshot.abilities)) {
    const ability = championsDex.abilities.get(id);
    if (!ability.exists || ability.isNonstandard) continue;
    const previous = snapshot.abilities[id];
    snapshot.abilities[id] = { ...previous, championsOverride: {
      ...(previous.championsOverride ?? {}), desc: ability.desc ?? previous.desc,
      shortDesc: ability.shortDesc ?? previous.shortDesc,
    }};
  }
  for (const id of itemIds) {
    const item = championsDex.items.get(id);
    const previous = snapshot.items[id];
    snapshot.items[id] = { ...previous, championsOverride: {
      ...(previous.championsOverride ?? {}), desc: item.desc ?? previous.desc,
      shortDesc: item.shortDesc ?? previous.shortDesc, megaStone: item.megaStone,
    }};
  }
}
snapshot.metadata.regulation = candidateMd ? "M-D" : CHAMPIONS_REGULATION;
snapshot.metadata.regulationStartedAt = candidateMd ? "2026-12-02T02:00:00.000Z" : CHAMPIONS_REGULATION_STARTED_AT;
snapshot.metadata.sourceRevision = revision;
if (candidateMd) snapshot.metadata.captured = new Date().toISOString().slice(0, 10);
snapshot.metadata.urls = {
  ...snapshot.metadata.urls,
  champions: `https://github.com/smogon/pokemon-showdown/tree/${revision}/data/mods/champions`,
};

if (candidateMd) {
  const audit = auditChampionsMdCatalog(snapshot);
  if (!audit.catalogReady) throw new Error(JSON.stringify(audit));
  await mkdir(new URL("../.cache/", import.meta.url), { recursive: true });
  await writeFile(new URL("../.cache/showdown-dex-m-d.json.gz", import.meta.url), gzipSync(`${JSON.stringify(snapshot)}\n`, { level: 9 }));
  console.log(`M-D candidate: ${speciesIds.length} species, ${itemIds.length} items, ${revision}. Active snapshot unchanged.`);
} else {
assertChampionsRegulationSnapshot(snapshot);

await mkdir(new URL("../public/data/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../public/data/showdown-dex.json.gz", import.meta.url),
  gzipSync(`${JSON.stringify(snapshot)}\n`, { level: 9 }),
);
await writePokemonTypeIndex(snapshot);

console.log(
  `Snapshot ${CHAMPIONS_REGULATION} creado desde Showdown ${revision.slice(0, 7)}: `
  + `${snapshot.formats.champions.length} entradas Champions y ${snapshot.itemFormats.champions.length} objetos.`,
);
}
