import assert from "node:assert/strict";
import test from "node:test";
import { currentWarRoomSeason, warRoomReadiness } from "../lib/war-room-current.mjs";

const at = value => currentWarRoomSeason(Date.parse(value));
test("official M-D window is start-inclusive and end-exclusive", () => {
  assert.equal(at("2026-12-02T01:59:59Z"), null);
  assert.equal(at("2026-12-02T02:00:00Z").regulation, "M-D");
  assert.equal(at("2027-03-03T01:59:59Z").formatId, "champions-m-d");
  assert.equal(at("2027-03-03T02:00:00Z"), null);
});
test("catalog and legacy model must both match the official season", () => {
  const season = at("2026-12-08T00:00:00Z");
  assert.deepEqual(warRoomReadiness(season, "M-C", "gen9championsvgc2026regmc"), { catalogReady: false, legacyReady: false });
  assert.deepEqual(warRoomReadiness(season, "M-D", "gen9championsvgc2026regmc"), { catalogReady: true, legacyReady: false });
  assert.deepEqual(warRoomReadiness(season, "M-D", season.battleFormat), { catalogReady: true, legacyReady: true });
  assert.deepEqual(warRoomReadiness(null, "M-D", season.battleFormat), { catalogReady: false, legacyReady: false });
});
