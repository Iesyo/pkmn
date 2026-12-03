/**
 * Read-only catalog gate for the Pokemon Champions M-D migration.
 *
 * This is intentionally independent of the active M-C runtime. A passing
 * result verifies only the snapshot catalog, NOT the vendored damage engine,
 * move/ability effects, Mega mapping, cache rollover or Battle Lab checkpoints.
 *
 * Sources: https://champions-news.pokemon-home.com/en/page/878.html
 * https://github.com/smogon/pokemon-showdown/tree/master/data/mods/champions
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

export const TARGET_REGULATION = "M-D";
export const PREVIOUS_REGULATION = "M-C";
export const REQUIRED_M_D_SPECIES = Object.freeze([
  "grumpig", "flygon", "zangoose", "seviper", "kecleon", "porygonz",
  "cryogonal", "grafaiai", "flamigo", "dondozo",
  "tatsugiri", "tatsugiridroopy", "tatsugiristretchy",
  "greninjabond",
  "heatran", "heatranmega", "latias", "latiasmega",
  "latios", "latiosmega", "regirock", "regice", "registeel",
  "regigigas", "regieleki", "regidrago",
  "cobalion", "terrakion", "virizion",
  "tatsugiricurlymega", "tatsugiridroopymega",
  "tatsugiristretchymega",
]);
export const REQUIRED_M_D_ITEMS = Object.freeze([
  "choiceband", "choicespecs", "assaultvest", "toxicorb",
  "flameorb", "weaknesspolicy", "mirrorherb", "adrenalineorb",
  "heatranite", "latiasite", "latiosite", "tatsugirinite",
]);

export function auditChampionsMdCatalog(snapshot) {
  const availableSpecies = new Set(snapshot?.formats?.champions ?? []);
  const availableItems = new Set(snapshot?.itemFormats?.champions ?? []);
  const missingSpecies = REQUIRED_M_D_SPECIES.filter(
    (id) => !availableSpecies.has(id) || !snapshot?.species?.[id],
  );
  const missingItems = REQUIRED_M_D_ITEMS.filter(
    (id) => !availableItems.has(id) || !snapshot?.items?.[id],
  );
  const declaredRegulation = snapshot?.metadata?.regulation ?? null;
  return {
    targetRegulation: TARGET_REGULATION,
    declaredRegulation,
    missingSpecies,
    missingItems,
    catalogReady: declaredRegulation === TARGET_REGULATION
      && missingSpecies.length === 0
      && missingItems.length === 0,
  };
}

const invokedAsScript = process.argv[1]
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedAsScript) {
  const snapshotPath = resolve(process.argv[2] ?? "public/data/showdown-dex.json.gz");
  try {
    const snapshot = JSON.parse(gunzipSync(readFileSync(snapshotPath)).toString("utf8"));
    const result = auditChampionsMdCatalog(snapshot);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.catalogReady) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`No se pudo auditar el snapshot: ${error.message}\n`);
    process.exitCode = 2;
  }
}
