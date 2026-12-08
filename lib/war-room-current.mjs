// Official season windows are independent of the installed battle-engine release.
// Extend this calendar only from a confirmed official announcement, never from paste tabs.
import { CHAMPIONS_REGULATION } from "./champions-regulation.mjs";
import modelRelease from "../battle_lab/model_release.json" with { type: "json" };

export const WAR_ROOM_SEASONS = Object.freeze([
  Object.freeze({
    regulation: "M-D", formatId: "champions-m-d", battleFormat: "gen9championsvgc2026regmd",
    startsAt: "2026-12-02T02:00:00Z", endsAt: "2027-03-03T02:00:00Z",
    source: "https://champions-news.pokemon-home.com/en/page/878.html",
  }),
]);

export function currentWarRoomSeason(now = Date.now()) {
  return WAR_ROOM_SEASONS.find(season =>
    now >= Date.parse(season.startsAt) && now < Date.parse(season.endsAt)
  ) ?? null;
}

export function warRoomReadiness(season = currentWarRoomSeason(), installedRegulation = CHAMPIONS_REGULATION, legacyFormat = modelRelease.format) {
  const catalogReady = Boolean(season && season.regulation === installedRegulation);
  const legacyReady = Boolean(catalogReady && season && legacyFormat === season.battleFormat);
  return { catalogReady, legacyReady };
}

export function warRoomCatalogMessage(season = currentWarRoomSeason()) {
  return season
    ? "La regulación oficial es " + season.regulation + "; el catálogo de combate instalado es " + CHAMPIONS_REGULATION + ". Actualiza y valida el catálogo antes de usar este módulo."
    : "No hay una regulación oficial vigente confirmada en el calendario instalado. Actualiza el calendario de War Room.";
}
