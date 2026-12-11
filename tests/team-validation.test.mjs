import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
after(() => vite.close());
const { validateCompetitiveTeam, validateOwnedPasteSyntax } = await vite.ssrLoadModule("/lib/team-validation.mjs");
const { getLegalAbilities, getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");
const snapshot = JSON.parse(gunzipSync(await readFile(new URL("../public/data/showdown-dex.json.gz", import.meta.url))).toString("utf8"));
const fixture = () => ["Charizard", "Incineroar", "Garchomp", "Farigiraf", "Indeedee-F", "Rillaboom"].map(species => ({
  species, item: "", ability: getLegalAbilities(snapshot, species, "champions")[0], level: 50, nature: "Adamant", evs: "32 HP / 32 Atk / 2 Def",
  moves: getLegalMoves(snapshot, species, "champions").slice(0,4).map(name => ({ name })),
}));
const validate = team => validateCompetitiveTeam(team, "champions", ["mega"], snapshot);
test("accepts a valid six-member team and multiple empty items", () => assert.deepEqual(validate(fixture()), []));
test("reports species and item clauses together and normalizes forms", () => {
  const team = fixture();
  team[0].item = team[1].item = "Sitrus Berry";
  team[5] = { ...team[4], species: "Indeedee" };
  const issues = validate(team).join("\n");
  assert.match(issues, /Item Clause/);
  assert.match(issues, /Species Clause/);
});
test("blocks malformed and overflowing points, missing fields and illegal moves", () => {
  const team = fixture();
  team[0].evs = "33 HP / 32 Atk / 3 Spe";
  team[1].evs = "10 HP / 10 HP / -5 Spe";
  team[2].ability = ""; team[2].nature = ""; team[2].level = 49;
  team[3].moves = Array(4).fill({ name: "Fake Move" });
  const issues = validate(team).join("\n");
  for (const pattern of [/33|máximo de 32/, /68\/66/, /más de una vez/, /inválida/, /habilidad/, /naturaleza/, /nivel 50/, /Movimientos repetidos/, /Movimiento no disponible/]) assert.match(issues, pattern);
});
test("does not let a malformed level default to 50 or repeated fields override", () => {
  assert.equal(validateOwnedPasteSyntax("Charizard\nLevel: 0\nLevel: 50\n- Protect").length, 2);
  assert.deepEqual(validateOwnedPasteSyntax("Charizard\nLevel: 50\n- Protect"), []);
});
test("both owned write paths gate before inserts and builder uses shared validator", async () => {
  const q = await readFile(new URL("../db/queries.ts", import.meta.url), "utf8");
  const b = await readFile(new URL("../components/vgc/team-builder.tsx", import.meta.url), "utf8");
  assert.match(q, /await assertOwnedTeamLegal\(pokemon, paste, format, mechanics\)/);
  assert.match(q, /await assertOwnedTeamLegal\(pokemon, paste, nextFormat, nextMechanics\)/);
  assert.match(b, /disabled=\{saving \|\| validationErrors.length > 0/);
  assert.match(b, /validateCompetitiveTeam\(pokemon, format, mechanics, dex\)/);
});
