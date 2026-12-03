export const CHAMPIONS_REGULATION: "M-C" | "M-D";
export const CHAMPIONS_PREVIOUS_REGULATION: "M-B" | "M-C";
export const CHAMPIONS_REGULATION_CACHE_ID: "m-c" | "m-d";
export const CHAMPIONS_REGULATION_STARTED_AT: string;
export const CHAMPIONS_REGULATION_SOURCE: string;
export const CHAMPIONS_SHOWDOWN_COMMIT: string;
export const CHAMPIONS_CALC_COMMIT: string;
export const CHAMPIONS_MD_VGCPASTES_GID: string;
export const SHOWDOWN_SNAPSHOT_SCHEMA: 4;
export const CHAMPIONS_REGULATION_SNAPSHOT_ERROR_CODE: "CHAMPIONS_REGULATION_SNAPSHOT_INCOMPLETE";
export const CHAMPIONS_REQUIRED_SPECIES_IDS: readonly string[];
export const CHAMPIONS_REQUIRED_ITEM_IDS: readonly string[];
export const CHAMPIONS_M_C_MEGA_ABILITIES: Readonly<Record<string, readonly string[]>>;

export const CHAMPIONS_MEGA_ABILITIES: Readonly<Record<string, readonly string[]>>;

export function championsRegulationSnapshotIssues(snapshot: unknown): {
  missingSpecies: string[];
  missingItems: string[];
};

export function detectChampionsRegulation(snapshot: unknown): "M-D" | "M-C" | "M-B";
export class ChampionsRegulationSnapshotError extends Error {
  readonly code: typeof CHAMPIONS_REGULATION_SNAPSHOT_ERROR_CODE;
  readonly missingSpecies: string[];
  readonly missingItems: string[];
  constructor(missingSpecies: string[], missingItems: string[]);
}
export function isChampionsRegulationSnapshotError(error: unknown): error is ChampionsRegulationSnapshotError;
export function assertChampionsRegulationSnapshot(snapshot: unknown): void;
