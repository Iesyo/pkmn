import { Pokemon } from "@smogon/calc";
import { getMegaForm } from "./damage-calculator";
import { parseShowdownPaste } from "./paste";
import { calculateStat, EV_STATS, NATURES, parseEvs } from "./team-builder";
import type { PokemonSet } from "./types";

export const META_SPEED_TTL = 12 * 60 * 60 * 1000;
export type SpeedObservation = { species: string; speed: number };
export type SpeedDistribution = { species: string; total: number; tiers: { speed: number; count: number; cumulative: number }[] };
export type MetaSpeedIndex = {
  regulation: string; fetchedAt: string; expiresAt: number;
  eligible: number; processed: number; failed: number; usable: number;
  distributions: SpeedDistribution[]; warning: string;
};

export function observedStatPoints(spread: string): number | null {
  if (!spread.trim()) return null;
  const seen = new Set<string>();
  let total = 0, speed = 0;
  for (const part of spread.split("/")) {
    const match = /^(\d+)\s+(HP|Atk|Def|SpA|SpD|Spe)$/i.exec(part.trim());
    if (!match) return null;
    const stat = EV_STATS.find(s => s.toLowerCase() === match[2].toLowerCase());
    const value = Number(match[1]);
    if (!stat || seen.has(stat) || value > 32) return null;
    seen.add(stat);
    total += value;
    if (stat === "Spe") speed = value;
  }
  return total <= 66 ? speed : null;
}

// Same level-50 Champions SP/nature calculation used by the Builder.
export function championsSpeed(species: string, points: number, nature: string): number | null {
  if (!species || !NATURES.includes(nature) || !Number.isInteger(points) || points < 0 || points > 32) return null;
  try {
    const pokemon = new Pokemon(0, species);
    return calculateStat(pokemon.species.baseStats, "Spe", points, 50, nature, "champions");
  } catch { return null; }
}

export function ownSpeed(set: PokemonSet, mega = false) {
  return championsSpeed(mega ? getMegaForm(set) ?? set.species : set.species, parseEvs(set.evs).Spe, set.nature);
}

// VGCPastes marks the team as having SP; additionally check each set's
// explicit allocation and nature. An omitted Spe inside a valid spread is 0.
export function observationsFromPaste(raw: string): SpeedObservation[] {
  const sets = parseShowdownPaste(raw.replace(/^(?:SP|Stat Points):/gim, "EVs:"));
  const observations: SpeedObservation[] = [];
  for (const set of sets) {
    const points = observedStatPoints(set.evs);
    if (points === null || set.level !== 50) continue;
    const speed = championsSpeed(set.species, points, set.nature);
    if (speed === null) continue;
    observations.push({ species: set.species, speed });
    const mega = getMegaForm(set);
    if (mega && mega !== set.species) {
      const transformed = championsSpeed(mega, points, set.nature);
      if (transformed !== null) observations.push({ species: mega, speed: transformed });
    }
  }
  return observations;
}

export function buildSpeedDistributions(samples: readonly SpeedObservation[]): SpeedDistribution[] {
  const groups = new Map<string, Map<number, number>>();
  for (const { species, speed } of samples) {
    const counts = groups.get(species) ?? new Map<number, number>();
    counts.set(speed, (counts.get(speed) ?? 0) + 1);
    groups.set(species, counts);
  }
  return [...groups].map(([species, counts]) => {
    let total = 0;
    const tiers = [...counts].sort(([a], [b]) => a - b).map(([speed, count]) => ({ speed, count, cumulative: total += count }));
    return { species, total, tiers };
  }).sort((a, b) => b.total - a.total || a.species.localeCompare(b.species));
}

export function compareSpeed(distribution: SpeedDistribution, speed: number, trickRoom = false) {
  const { tiers, total } = distribution;
  let low = 0, high = tiers.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (tiers[mid].speed < speed) low = mid + 1;
    else high = mid;
  }
  const slower = low ? tiers[low - 1].cumulative : 0;
  const equal = tiers[low]?.speed === speed ? tiers[low].count : 0;
  const faster = total - slower - equal;
  return { wins: trickRoom ? faster : slower, ties: equal, losses: trickRoom ? slower : faster };
}
