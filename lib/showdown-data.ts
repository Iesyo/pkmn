import { Pokemon } from "@smogon/calc";

import {
  CHAMPIONS_MEGA_ABILITIES,
  CHAMPIONS_REGULATION_CACHE_ID,
  SHOWDOWN_SNAPSHOT_SCHEMA,
  assertChampionsRegulationSnapshot,
} from "./champions-regulation.mjs";
import type { MoveSet, PokemonSet, PokemonType } from "./types";
import { toId } from "./pokemon-data";

export type StatId = "hp" | "atk" | "def" | "spa" | "spd" | "spe";
export type BaseStats = Record<StatId, number>;

export interface ShowdownSpecies {
  name: string;
  types: PokemonType[];
  baseStats: BaseStats;
  abilities: string[];
  baseSpecies?: string;
  learnset: Record<string, string>;
  championsMoves: string[];
  championsOverride?: Record<string, unknown>;
}

export interface ShowdownMove {
  name: string;
  type: PokemonType;
  category: "Physical" | "Special" | "Status";
  basePower?: number;
  accuracy?: number | true | null;
  pp?: number;
  priority?: number;
  target?: string;
  flags?: string[];
  desc?: string;
  shortDesc?: string;
  effects?: Record<string, unknown>;
  details?: Record<string, unknown>;
  championsOverride?: Record<string, unknown>;
}

export interface ShowdownAbility {
  name: string;
  desc?: string;
  shortDesc?: string;
  rating?: number | null;
  num?: number | null;
  details?: Record<string, unknown>;
  championsOverride?: Record<string, unknown>;
}

export interface ShowdownItem {
  name: string;
  desc?: string;
  shortDesc?: string;
  details?: Record<string, unknown>;
  championsOverride?: Record<string, unknown>;
}

export interface ShowdownSnapshot {
  metadata: {
    source: string;
    captured: string;
    format: string;
    schema?: number;
    regulation?: string;
    regulationStartedAt?: string;
    sourceRevision?: string;
    urls: Record<string, string>;
  };
  formats: Record<string, string[]>;
  itemFormats: Record<string, string[]>;
  species: Record<string, ShowdownSpecies>;
  moves: Record<string, ShowdownMove>;
  abilities: Record<string, ShowdownAbility>;
  items: Record<string, ShowdownItem>;
}

const MOVE_EFFECT_KEYS = [
  "boosts", "secondary", "secondaries", "self", "condition", "zMove", "maxMove", "status", "volatileStatus",
  "drain", "recoil", "multihit", "critRatio", "willCrit", "breaksProtect", "hasCrashDamage", "mindBlownRecoil",
  "struggleRecoil", "basePowerCallback", "damageCallback", "damage", "callsMove", "forceSwitch", "selfSwitch",
  "stealsBoosts", "thawsTarget",
] as const;

export function validateSnapshot(value: unknown): ShowdownSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("La Pokédex de Pokémon Showdown tiene un formato inválido.");
  }
  const snapshot = value as Partial<ShowdownSnapshot>;
  if (
    !snapshot.metadata?.captured ||
    !snapshot.species ||
    !snapshot.moves ||
    !snapshot.items ||
    !snapshot.formats ||
    !snapshot.itemFormats
  ) {
    throw new Error("La Pokédex de Pokémon Showdown está incompleta.");
  }
  const normalized = {
    ...snapshot,
    metadata: {
      ...snapshot.metadata,
      schema: snapshot.metadata.schema ?? 2,
    },
    abilities: snapshot.abilities ?? {},
  } as ShowdownSnapshot;
  assertChampionsRegulationSnapshot(normalized);
  return normalized;
}

async function decodeSnapshotResponse(response: Response) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error("La Pokédex de Pokémon Showdown llegó vacía.");
  const text = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : new TextDecoder().decode(bytes);
  return validateSnapshot(JSON.parse(text));
}

async function readRefreshError(response: Response) {
  try {
    const payload = (await response.json()) as { error?: string; message?: string };
    return payload.message || payload.error || "No pudimos actualizar las bases desde Pokémon Showdown.";
  } catch {
    return "No pudimos actualizar las bases desde Pokémon Showdown.";
  }
}

export class ShowdownRefreshUnchangedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShowdownRefreshUnchangedError";
  }
}

export async function loadShowdownSnapshot({ fresh = false }: { fresh?: boolean } = {}) {
  if (fresh) {
    let response: Response;
    try {
      response = await fetch("/api/showdown-data", {
        method: "POST",
        cache: "no-store",
      });
    } catch {
      throw new Error("No pudimos contactar el actualizador de Pokémon Showdown en el servidor.");
    }
    if (response.status === 409) {
      throw new ShowdownRefreshUnchangedError(await readRefreshError(response));
    }
    if (!response.ok) throw new Error(await readRefreshError(response));
    return decodeSnapshotResponse(response);
  }

  try {
    const persisted = await fetch("/api/showdown-data", { cache: "no-store" });
    if (persisted.ok && persisted.status !== 204) return await decodeSnapshotResponse(persisted);
  } catch {
    // The bundled snapshot remains the safe fallback if D1 is unavailable.
  }

  const response = await fetch(
    `/data/showdown-dex.json.gz?schema=${SHOWDOWN_SNAPSHOT_SCHEMA}&regulation=${CHAMPIONS_REGULATION_CACHE_ID}`,
    { cache: "force-cache" },
  );
  if (!response.ok) throw new Error("No pudimos cargar la Pokédex de Pokémon Showdown.");
  return decodeSnapshotResponse(response);
}

function isMegaBattleForm(value: string) {
  return /-Mega(?:-|$)/i.test(value);
}

function championsEngineSpecies(speciesName: string): ShowdownSpecies | null {
  try {
    const pokemon = new Pokemon(0, speciesName);
    return {
      name: pokemon.name,
      types: [...pokemon.types] as PokemonType[],
      baseStats: {
        hp: pokemon.species.baseStats.hp,
        atk: pokemon.species.baseStats.atk,
        def: pokemon.species.baseStats.def,
        spa: pokemon.species.baseStats.spa,
        spd: pokemon.species.baseStats.spd,
        spe: pokemon.species.baseStats.spe,
      },
      abilities: pokemon.ability ? [pokemon.ability] : [],
      learnset: {},
      championsMoves: [],
    };
  } catch {
    return null;
  }
}

function applySpeciesFormat(species: ShowdownSpecies, format?: string): ShowdownSpecies {
  if (format !== "champions" || !species.championsOverride) return species;
  const override = species.championsOverride;
  const abilities = override.abilities && typeof override.abilities === "object" && !Array.isArray(override.abilities)
    ? [...new Set(Object.values(override.abilities).filter((ability): ability is string => typeof ability === "string"))]
    : species.abilities;
  return {
    ...species,
    types: Array.isArray(override.types) ? override.types as PokemonType[] : species.types,
    baseStats: override.baseStats && typeof override.baseStats === "object" && !Array.isArray(override.baseStats)
      ? override.baseStats as BaseStats
      : species.baseStats,
    abilities,
  };
}

export function getSpecies(snapshot: ShowdownSnapshot | null, value: string, format?: string) {
  const species = snapshot?.species[toId(value)] ?? null;
  if (species) return applySpeciesFormat(species, format);
  return isMegaBattleForm(value) ? championsEngineSpecies(value) : null;
}

export function getSpeciesOptions(snapshot: ShowdownSnapshot | null, format: string) {
  if (!snapshot) return [];
  return (snapshot.formats[format] ?? snapshot.formats.custom ?? [])
    .map((id) => snapshot.species[id]?.name)
    .filter((name): name is string => Boolean(name))
    .sort((left, right) => left.localeCompare(right));
}

function inheritedSpeciesData<T>(
  snapshot: ShowdownSnapshot,
  species: ShowdownSpecies,
  select: (entry: ShowdownSpecies) => T,
  hasData: (value: T) => boolean,
) {
  let current: ShowdownSpecies | undefined = species;
  const visited = new Set<string>();
  while (current) {
    const value = select(current);
    if (hasData(value)) return value;
    if (!current.baseSpecies || visited.has(current.baseSpecies)) break;
    visited.add(current.baseSpecies);
    current = snapshot.species[current.baseSpecies];
  }
  return select(species);
}

export function getLegalMoveIds(snapshot: ShowdownSnapshot | null, speciesName: string, format: string) {
  const species = getSpecies(snapshot, speciesName, format);
  if (!snapshot || !species) return [];
  if (format === "champions") {
    return inheritedSpeciesData(snapshot, species, (entry) => entry.championsMoves, (moves) => moves.length > 0);
  }
  const generation = format.match(/^gen([6-9])$/)?.[1] ?? "9";
  const learnset = inheritedSpeciesData(
    snapshot,
    species,
    (entry) => entry.learnset,
    (moves) => Object.keys(moves).length > 0,
  );
  return Object.entries(learnset)
    .filter(([, availability]) => availability.includes(generation))
    .map(([moveId]) => moveId);
}

export function getLegalMoves(snapshot: ShowdownSnapshot | null, speciesName: string, format: string) {
  if (!snapshot) return [];
  return getLegalMoveIds(snapshot, speciesName, format)
    .map((id) => snapshot.moves[id]?.name)
    .filter((name): name is string => Boolean(name))
    .sort((left, right) => left.localeCompare(right));
}

function championAbilityNames(species: ShowdownSpecies) {
  const abilities = species.championsOverride?.abilities;
  if (!abilities || typeof abilities !== "object" || Array.isArray(abilities)) return [];
  return [...new Set(Object.values(abilities).filter((ability): ability is string => typeof ability === "string"))];
}

function championsEngineAbility(speciesName: string) {
  try {
    return new Pokemon(0, speciesName).ability ?? "";
  } catch {
    return "";
  }
}

export function getLegalAbilities(snapshot: ShowdownSnapshot | null, speciesName: string, format?: string) {
  const species = getSpecies(snapshot, speciesName, format);
  if (!species) return [];
  const champions = championAbilityNames(species);
  if (format === "champions") {
    const engineAbility = championsEngineAbility(species.name);
    const regulationAbilities = CHAMPIONS_MEGA_ABILITIES[species.name];
    if (isMegaBattleForm(species.name) && regulationAbilities?.length) return [...regulationAbilities];
    if (isMegaBattleForm(species.name) && engineAbility) return [engineAbility];
    if (champions.length) return champions;
    if (engineAbility && !species.abilities.includes(engineAbility)) return [engineAbility];
  }
  if (!format && champions.length) return [...new Set([...species.abilities, ...champions])];
  return species.abilities;
}

export function getLegalItems(snapshot: ShowdownSnapshot | null, format: string) {
  if (!snapshot) return [];
  const itemFormats = snapshot.itemFormats ?? {};
  const items = snapshot.items ?? {};
  return (itemFormats[format] ?? itemFormats.custom ?? [])
    .map((id) => items[id]?.name)
    .filter((name): name is string => Boolean(name))
    .sort((left, right) => left.localeCompare(right));
}

function normalizedFlags(value: unknown, fallback: string[] | undefined) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fallback;
  return Object.entries(value)
    .filter(([, enabled]) => Boolean(enabled))
    .map(([flag]) => flag)
    .sort();
}

function applyMoveFormat(move: ShowdownMove, format?: string): ShowdownMove {
  if (format !== "champions" || !move.championsOverride) return move;
  const override = move.championsOverride;
  const next: ShowdownMove = { ...move };
  if (typeof override.name === "string") next.name = override.name;
  if (typeof override.type === "string") next.type = override.type as PokemonType;
  if (override.category === "Physical" || override.category === "Special" || override.category === "Status") next.category = override.category;
  if (typeof override.basePower === "number") next.basePower = override.basePower;
  if (override.accuracy === true || typeof override.accuracy === "number") next.accuracy = override.accuracy;
  if (typeof override.pp === "number") next.pp = override.pp;
  if (typeof override.priority === "number") next.priority = override.priority;
  if (typeof override.target === "string") next.target = override.target;
  if (typeof override.desc === "string") next.desc = override.desc;
  if (typeof override.shortDesc === "string") next.shortDesc = override.shortDesc;
  if (override.flags !== undefined) next.flags = normalizedFlags(override.flags, next.flags);
  const effects = { ...(move.effects ?? {}) };
  for (const key of MOVE_EFFECT_KEYS) {
    if (override[key] !== undefined) effects[key] = override[key];
  }
  next.effects = effects;
  return next;
}

function applySimpleFormat<T extends { championsOverride?: Record<string, unknown> }>(entry: T, format?: string): T {
  if (format !== "champions" || !entry.championsOverride) return entry;
  return { ...entry, ...entry.championsOverride, championsOverride: entry.championsOverride } as T;
}

export function getMoveData(snapshot: ShowdownSnapshot | null, moveName: string, format?: string) {
  const move = snapshot?.moves[toId(moveName)] ?? null;
  return move ? applyMoveFormat(move, format) : null;
}

export function getAbilityData(snapshot: ShowdownSnapshot | null, abilityName: string, format?: string) {
  const ability = snapshot?.abilities?.[toId(abilityName)] ?? null;
  return ability ? applySimpleFormat(ability, format) : null;
}

export function getItemData(snapshot: ShowdownSnapshot | null, itemName: string, format?: string) {
  const item = snapshot?.items?.[toId(itemName)] ?? null;
  return item ? applySimpleFormat(item, format) : null;
}

export function formatMoveAccuracy(accuracy: ShowdownMove["accuracy"]) {
  if (accuracy === true) return "—";
  if (typeof accuracy === "number") return `${accuracy}%`;
  return "?";
}

export function moveFromSnapshot(snapshot: ShowdownSnapshot | null, name: string, format?: string): MoveSet {
  const move = getMoveData(snapshot, name, format);
  return {
    name: move?.name ?? name,
    type: move?.type ?? null,
    damaging: move ? move.category !== "Status" : false,
    usage: 0,
  };
}

export function hydrateSetFromSnapshot(snapshot: ShowdownSnapshot, set: PokemonSet, format?: string): PokemonSet {
  const species = getSpecies(snapshot, set.species, format);
  if (!species) return set;
  return {
    ...set,
    species: species.name,
    types: species.types,
    moves: set.moves.map((move) => moveFromSnapshot(snapshot, move.name, format)),
  };
}

export function isSpeciesAvailable(snapshot: ShowdownSnapshot, speciesName: string, format: string) {
  return (snapshot.formats[format] ?? snapshot.formats.custom ?? []).includes(toId(speciesName));
}

export function isMoveLegal(snapshot: ShowdownSnapshot, speciesName: string, moveName: string, format: string) {
  return getLegalMoveIds(snapshot, speciesName, format).includes(toId(moveName));
}

export function isItemLegal(snapshot: ShowdownSnapshot, itemName: string, format: string) {
  const itemFormats = snapshot.itemFormats ?? {};
  return !itemName || (itemFormats[format] ?? itemFormats.custom ?? []).includes(toId(itemName));
}
