import type { PokemonSet } from "./types";
import type { ShowdownSnapshot } from "./showdown-data";
export function validateCompetitiveTeam(pokemon: PokemonSet[], format: string, mechanics: string[], dex: ShowdownSnapshot | null): string[];
export function validateOwnedPasteSyntax(paste: string): string[];
