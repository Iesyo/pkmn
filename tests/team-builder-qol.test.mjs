import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const builderSourceUrl = new URL("../components/vgc/team-builder.tsx", import.meta.url);

test("renders six summary cards with per-slot removal", async () => {
  const source = await readFile(builderSourceUrl, "utf8");

  assert.match(source, /relative h-56 min-w-0 overflow-hidden rounded-2xl border/);
  assert.ok(source.includes('<HeldItemLabel item={pokemon.item} fallback="Sin objeto"'));
  assert.ok(source.includes('pokemon.nature || "Sin naturaleza"'));
  assert.ok(source.includes('pokemon.ability || "Sin habilidad"'));
  assert.ok(source.includes('pokemon.moves.map((move, moveIndex) =>'));
  assert.match(source, /text-amber-200\/90/);
  assert.match(source, /text-fuchsia-300\/85/);
  assert.match(source, /width=\{72\} height=\{72\}/);
  assert.match(source, /size-16 object-contain/);
  assert.ok(source.includes('aria-label={`Quitar ${pokemon.species} del Team`}'));
  assert.ok(source.includes('function clearSlot(index: number)'));
  assert.ok(source.includes('emptyPokemon(set.slot)'));
  assert.ok(source.includes('onClear={() => clearSlot(index)}'));

  const nameIndex = source.indexOf('{pokemon.species}</p>');
  const itemIndex = source.indexOf('<HeldItemLabel item={pokemon.item} fallback="Sin objeto"');
  const typesIndex = source.indexOf('pokemon.types.map((type) =>');
  const natureIndex = source.indexOf('{pokemon.nature || "Sin naturaleza"}</p>');
  assert.ok(nameIndex >= 0 && nameIndex < itemIndex && itemIndex < typesIndex && typesIndex < natureIndex);
});

test("resetting a slot also resets its calculator session", async () => {
  const source = await readFile(builderSourceUrl, "utf8");

  assert.ok(source.includes('const [slotRevisions, setSlotRevisions]'));
  assert.ok(source.includes('`${selected.id}:${format}:${slotRevisions[selectedSlot]}`'));
  assert.match(source, /!key\.startsWith\(`\$\{slotId\}:`\)/);
  assert.match(source, /currentIndex === index \? revision \+ 1 : revision/);
});

test("shares the configured rival across all six own Pokémon", async () => {
  const source = await readFile(builderSourceUrl, "utf8");

  assert.ok(source.includes("DamageCalculatorRivalSession"));
  assert.ok(source.includes("const [sharedRival, setSharedRival]"));
  assert.ok(source.includes("rivalSession={sharedRival}"));
  assert.ok(source.includes("setSharedRival({"));
  assert.ok(source.includes("right: nextSession.right"));
  assert.ok(source.includes("opponentSetSelectionId: nextSession.opponentSetSelectionId"));
});

test("keeps import and export dialogs fixed while the paste scrolls internally", async () => {
  const source = await readFile(builderSourceUrl, "utf8");

  assert.match(source, /DialogContent className="grid h-\[88vh\] max-h-\[40rem\] grid-rows-\[auto_minmax\(0,1fr\)_auto\] overflow-hidden/);
  assert.match(source, /field-sizing-fixed h-full min-h-0 resize-none overflow-y-auto/);
  assert.match(source, /grid grid-cols-1 gap-2 border-t border-white\/8 pt-4/);
  assert.match(source, /mode === "export" \? "sm:grid-cols-3" : "sm:grid-cols-2"/);
  assert.match(source, /Descargar \.txt/);
  assert.ok(source.includes("<DialogClose asChild>"));
});

test("groups My Teams by team before choosing an exact version", async () => {
  const source = await readFile(builderSourceUrl, "utf8");
  const dialog = source.match(/function MyTeamsDialog[\s\S]*?export function TeamBuilder/)?.[0] ?? "";

  assert.match(dialog, /\{ groups, onLoad \}/);
  assert.match(dialog, />Equipo<\/Label>/);
  assert.match(dialog, />Versión<\/Label>/);
  assert.match(dialog, /function selectTeam\(nextTeamId: string\)/);
  assert.match(dialog, /setVersionId\(team\?\.versions\[0\]\?\.id \?\? ""\)/);
  assert.match(dialog, /onLoad\(selectedVersion\.id\)/);
  assert.match(dialog, /Cargar versión/);
  assert.match(source, /<MyTeamsDialog groups=\{groups\} onLoad=\{loadVersion\} \/>/);
  assert.doesNotMatch(source, /<MyTeamsDialog versions=\{storedVersions\}/);
});

test("loads a tournament import as a new unsaved Builder draft", async () => {
  const source = await readFile(builderSourceUrl, "utf8");

  assert.match(source, /initialImport\?: TournamentTeamBuilderImport/);
  assert.match(source, /cloneForBuilder\(parseShowdownPaste\(initialImport\.paste\)\)/);
  assert.match(source, /initialImport\?\.suggestedName/);
  assert.match(source, /const \[sourceTeamId, setSourceTeamId\] = useState\(initialImport \? ""/);
  assert.match(source, /initialImport \? DEFAULT_BATTLE_FORMAT/);
  assert.match(source, /initialImport \? \[\.\.\.DEFAULT_BATTLE_MECHANICS\]/);
  assert.match(source, /importado como borrador/);
});

test("places a compact icon-only mode switch in the existing header and uses a full-slot lock", async () => {
  const source = await readFile(builderSourceUrl, "utf8");
  assert.match(source, /<div className="ml-auto flex flex-wrap items-center gap-2"><div[^>]+aria-label="Modo de Team Builder"/);
  assert.match(source, /title="Editar" aria-label="Editar"/);
  assert.match(source, /title="Optimizar" aria-label="Optimizar"/);
  assert.match(source, /<Pencil className="size-3.5" \/>/);
  assert.match(source, /<Sparkles className="size-3.5" \/>/);
  assert.doesNotMatch(source, />Editar<\/Button>/);
  assert.doesNotMatch(source, />Optimizar<\/Button>/);
  assert.match(source, /lockState=\{pokemonLockState\(optimizationLocks\[set.id\]\)\}/);
  assert.match(source, /onToggleLock=\{\(\) => toggleFullLock\(set\)\}/);
  assert.match(source, /lockState === "partial" \? "mixed"/);
  assert.match(source, /togglePokemonFullLock\(current\[set.id\]\)/);
  assert.match(source, /delete remaining\[set.id\]/);
});

test("optimizer has no redundant draft validation or A/B comparison footer", async () => {
  const [builder, optimizer] = await Promise.all([
    readFile(builderSourceUrl, "utf8"),
    readFile(new URL("../components/vgc/team-builder-optimizer.tsx", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(optimizer, /Valida o continúa con el borrador|Comparar con original|Volver a editar/);
  assert.doesNotMatch(optimizer, /WarRoomAutoLab|optimizationComparison|onCompare|onOpenBuilder|cloneTeamVersion/);
  assert.doesNotMatch(builder, /<TeamBuilderOptimizer[^>]*onOpenBuilder/);
  assert.match(builder, /title="Editar" aria-label="Editar"/);
  assert.match(optimizer, /onUndoChange=\{undoOptimizationChange\}/);
  assert.match(optimizer, /onApplySet=\{applySetSuggestion\}/);
  assert.match(optimizer, /onApplyMember=\{\(member\) => void applyMember\(member\)\}/);
});

test("calculator edits resolve the canonical species ID before updating the team", async () => {
  const source = await readFile(builderSourceUrl, "utf8");
  const pokemonData = await readFile(new URL("../lib/pokemon-data.ts", import.meta.url), "utf8");
  assert.match(source, /import\s*\{[^}]*\btoId\b[^}]*\}\s*from\s*"@\/lib\/pokemon-data"/);
  assert.match(pokemonData, /export function toId\(/);
  assert.match(source, /if \(toId\(selected\.species\) !== toId\(next\.species\)\) resetOptimizer\(selected\.id\);\s*else setOptimizerEpoch\(current => current \+ 1\);/);
  assert.match(source, /setPokemon\(\(current\) => current\.map\(\(set, index\) => index === selectedSlot \? \{ \.\.\.nextSession\.left\.set, id: set\.id, slot: set\.slot \} : set\)\)/);
});
