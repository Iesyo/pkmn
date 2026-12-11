import { toId } from "./pokemon-data";
import { getLegalAbilities, getLegalMoveIds, isItemLegal, isSpeciesAvailable, getItemData } from "./showdown-data";
import { BATTLE_FORMATS, EV_STATS, getStatRules, NATURES } from "./team-builder";

// The Showdown snapshot is the shared catalogue; format-level clauses are
// separate from per-set learnsets. Custom is deliberately not a VGC ruleset.
export function validateCompetitiveTeam(pokemon, format, mechanics, dex) {
  const errors = [];
  const config = BATTLE_FORMATS.find(entry => entry.id === format);
  if (!config) return ["Formato no reconocido."];
  if (!dex || !dex.formats[format] || !dex.itemFormats[format]) return ["No está disponible la Pokédex del formato. Actualiza las bases."];
  const competitive = format !== "custom";
  if (competitive && (mechanics.length !== config.mechanics.length || !config.mechanics.every(entry => mechanics.includes(entry)))) {
    errors.push("Las mecánicas no corresponden al formato seleccionado.");
  }
  if (pokemon.length !== 6) errors.push("El equipo debe contener exactamente seis Pokémon.");
  const speciesSeen = new Map(), itemsSeen = new Map();
  const rules = getStatRules(format);
  function baseIdentity(id) {
    const visited = new Set();
    let current = id;
    while (dex.species[current]?.baseSpecies && !visited.has(current)) {
      visited.add(current);
      current = toId(dex.species[current].baseSpecies);
    }
    return current;
  }
  for (const [index, set] of pokemon.entries()) {
    const label = `Slot ${index + 1}${set.species.trim() ? ": " + set.species : ""}`;
    const add = message => errors.push(`${label}: ${message}`);
    const speciesId = toId(set.species);
    if (!speciesId) { add("Selecciona un Pokémon."); continue; }
    const speciesAvailable = isSpeciesAvailable(dex, set.species, format) && Boolean(dex.species[speciesId]);
    if (!speciesAvailable) add("Especie no disponible en el formato.");
    if (competitive && speciesAvailable) {
      const key = baseIdentity(speciesId);
      if (speciesSeen.has(key)) add(`Species Clause: misma especie que ${speciesSeen.get(key)}.`);
      else speciesSeen.set(key, label);
    }
    const item = toId(set.item);
    if (!isItemLegal(dex, set.item.trim(), format) || (set.item.trim() && !item)) add(`Objeto no disponible: ${set.item}.`);
    if (competitive && item) {
      if (itemsSeen.has(item)) add(`Item Clause: ${set.item} ya está equipado en ${itemsSeen.get(item)}.`);
      else itemsSeen.set(item, label);
    }
    if (!set.ability.trim()) add("Selecciona una habilidad.");
    else if (speciesAvailable && !getLegalAbilities(dex, set.species, format).some(ability => toId(ability) === toId(set.ability))) add(`Habilidad no válida: ${set.ability}.`);
    if (!NATURES.some(nature => toId(nature) === toId(set.nature))) add("Selecciona una naturaleza válida.");
    if (!Number.isInteger(set.level) || set.level < 1 || set.level > 100 || (format === "champions" && set.level !== 50)) add(format === "champions" ? "Champions requiere nivel 50." : "Nivel inválido (1–100).");
    const moves = set.moves.map(move => move.name.trim()).filter(Boolean);
    if (moves.length !== 4) add("Completa exactamente cuatro movimientos.");
    const moveIds = moves.map(toId);
    if (new Set(moveIds).size !== moveIds.length) add("Movimientos repetidos.");
    if (speciesAvailable) {
      const legalMoves = new Set(getLegalMoveIds(dex, set.species, format));
      for (const move of moves) if (!legalMoves.has(toId(move))) add(`Movimiento no disponible: ${move}.`);
    }
    let total = 0;
    const seenStats = new Set();
    for (const allocation of set.evs.trim() ? set.evs.split("/") : []) {
      const match = allocation.trim().match(/^(\d+)\s+(HP|Atk|Def|SpA|SpD|Spe)$/i);
      if (!match) { add(`Repartición de ${rules.label} inválida: ${allocation.trim()}.`); continue; }
      const stat = EV_STATS.find(value => value.toLowerCase() === match[2].toLowerCase());
      if (seenStats.has(stat)) add(`${stat} aparece más de una vez en la repartición.`);
      seenStats.add(stat);
      const points = Number(match[1]);
      if (!Number.isSafeInteger(points) || points > rules.perStatMax) add(`${stat} supera el máximo de ${rules.perStatMax} ${rules.shortLabel}.`);
      total += points;
    }
    if (total > rules.totalMax) add(`${total}/${rules.totalMax} ${rules.shortLabel} asignados.`);
    // A declared battle-only Mega form needs a matching stone (or the
    // Rayquaza exception). Base forms may hold stones without evolving.
    if (competitive && /-Mega(?:-|$)/i.test(set.species) && speciesAvailable) {
      const data = getItemData(dex, set.item, format);
      const stone = data?.details?.megaStone;
      const matches = typeof stone === "string"
        ? toId(stone) === speciesId
        : stone && typeof stone === "object" && Object.values(stone).some(value => typeof value === "string" && toId(value) === speciesId);
      const rayquaza = speciesId === "rayquazamega" && moveIds.includes("dragonascent");
      if (!mechanics.includes("mega") || (!matches && !rayquaza)) add("La forma Mega requiere su objeto compatible (o Dragon Ascent en Rayquaza).");
    }
  }
  return errors;
}

// The historical paste parser intentionally accepts incomplete evidence.
// Only the owned-team write path rejects ambiguous fields before parsing.
export function validateOwnedPasteSyntax(paste) {
  const errors = [];
  for (const [index, block] of paste.replace(/\r\n?/g, "\n").trim().split(/\n\s*\n/).entries()) {
    const fields = new Set();
    for (const line of block.split("\n").slice(1).map(value => value.trim())) {
      const field = /^(Ability|Level|EVs|Tera Type|Dynamax Level):/i.exec(line)?.[1].toLowerCase()
        ?? (/ Nature$/i.test(line) ? "nature" : null);
      if (!field) continue;
      if (fields.has(field)) errors.push(`Slot ${index + 1}: campo ${field} repetido.`);
      fields.add(field);
      if (field === "level" && !/^Level:\s*(?:[1-9]\d?|100)$/.test(line)) errors.push(`Slot ${index + 1}: nivel inválido.`);
      if (field !== "nature" && !/^(Ability|Level|EVs|Tera Type|Dynamax Level):/.test(line)) errors.push(`Slot ${index + 1}: campo ${field} no reconocido por el formato de paste.`);
    }
  }
  return errors;
}
