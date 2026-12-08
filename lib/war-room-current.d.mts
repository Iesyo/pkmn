export interface WarRoomSeason {
  readonly regulation: string;
  readonly formatId: string;
  readonly battleFormat: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly source: string;
}
export const WAR_ROOM_SEASONS: readonly WarRoomSeason[];
export function currentWarRoomSeason(now?: number): WarRoomSeason | null;
export function warRoomReadiness(season?: WarRoomSeason | null, installedRegulation?: string, legacyFormat?: string): { catalogReady: boolean; legacyReady: boolean };
export function warRoomCatalogMessage(season?: WarRoomSeason | null): string;
