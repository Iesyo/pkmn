import assert from "node:assert/strict";
import test from "node:test";
import {
  auditChampionsMdCatalog,
  REQUIRED_M_D_ITEMS,
  REQUIRED_M_D_SPECIES,
} from "../scripts/audit-champions-md.mjs";

function completeSnapshot(regulation = "M-D") {
  return {
    metadata: { regulation },
    formats: { champions: [...REQUIRED_M_D_SPECIES] },
    itemFormats: { champions: [...REQUIRED_M_D_ITEMS] },
    species: Object.fromEntries(REQUIRED_M_D_SPECIES.map((id) => [id, { name: id }])),
    items: Object.fromEntries(REQUIRED_M_D_ITEMS.map((id) => [id, { name: id }])),
  };
}

test("catalog gate accepts a declared M-D snapshot with every required entry", () => {
  const result = auditChampionsMdCatalog(completeSnapshot());
  assert.equal(result.catalogReady, true);
  assert.deepEqual(result.missingSpecies, []);
  assert.deepEqual(result.missingItems, []);
});

test("catalog gate rejects old M-C snapshot even if all entries exist", () => {
  const result = auditChampionsMdCatalog(completeSnapshot("M-C"));
  assert.equal(result.catalogReady, false);
  assert.equal(result.declaredRegulation, "M-C");
});

test("catalog gate rejects missing legal forms and items", () => {
  const snapshot = completeSnapshot();
  snapshot.formats.champions = snapshot.formats.champions.filter((id) => id !== "tatsugiridroopymega");
  delete snapshot.species.heatranmega;
  snapshot.itemFormats.champions = snapshot.itemFormats.champions.filter((id) => id !== "assaultvest");
  delete snapshot.items.tatsugirinite;
  const result = auditChampionsMdCatalog(snapshot);
  assert.equal(result.catalogReady, false);
  assert.deepEqual(result.missingSpecies, ["heatranmega", "tatsugiridroopymega"]);
  assert.deepEqual(result.missingItems, ["assaultvest", "tatsugirinite"]);
});

test("catalog gate handles absent snapshot without throwing", () => {
  const result = auditChampionsMdCatalog(null);
  assert.equal(result.catalogReady, false);
  assert.equal(result.missingSpecies.length, REQUIRED_M_D_SPECIES.length);
  assert.equal(result.missingItems.length, REQUIRED_M_D_ITEMS.length);
});
