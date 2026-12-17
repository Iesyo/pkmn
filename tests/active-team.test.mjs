import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  appType: "custom", configFile: false, root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});
after(async () => { await vite.close(); });
const { resolveActiveTeam, normalizeActiveTeamMode } = await vite.ssrLoadModule("/lib/active-team.ts");
const { parseComparisonSelection, resolveComparedVersions } = await vite.ssrLoadModule("/lib/comparison-selection.ts");
const replay = (savedAt, saveOrder, extra = {}) => ({ savedAt, saveOrder, replayUrl: "https://example.invalid/replay", hasReplayArtifact: false, ...extra });
const v = (id, teamId, createdAt, matches = [], extra = {}) => ({ id, teamId, createdAt, matches, ...extra });
const old = v("a1", "a", "2026-12-11 13:00:00", [replay("2026-12-17 12:00:00", 2, { playedAt: "2026-10-01" })]);
const newer = v("a2", "a", "2026-12-15 13:00:00");
const idea = v("b1", "b", "2026-12-16 13:00:00", [replay("2026-12-17 13:00:00", 3, { replayUrl: "" })]);
const groups = [{ id: "a", versions: [newer, old] }, { id: "b", versions: [idea] }];
test("newest version independent of group ordering; replay selects exact historical version", () => {
  assert.equal(resolveActiveTeam(groups, "latest-version").version.id, "b1");
  assert.equal(resolveActiveTeam(groups, "latest-replay").version.id, "a1");
});
test("import date wins over played date; same-second saves use insertion order", () => {
  const other = v("c1", "c", "2026-12-09", [replay("2026-12-17T12:00:00Z", 4, { hasReplayArtifact: true, replayUrl: "", playedAt: "2026-09-01" })]);
  assert.equal(resolveActiveTeam([...groups, {id:"c",versions:[other]}], "latest-replay").version.id, "c1");
});
test("fallback and exclusion of demo/non-replay/undated matches", () => {
  const demo = v("demo","d","2026-12-19",[replay("2026-12-20",5)],{demo:true});
  const noDate = v("x","x","2026-12-10",[replay(undefined,99)]);
  assert.deepEqual(resolveActiveTeam([{id:"b",versions:[idea]},{id:"d",versions:[demo]},{id:"x",versions:[noDate]}],"latest-replay"),{version:idea,source:"latest-version"});
  assert.equal(resolveActiveTeam([], "latest-replay").version, undefined);
  assert.equal(normalizeActiveTeamMode(null),"latest-version");
  assert.equal(normalizeActiveTeamMode("latest-replay"),"latest-replay");
});
test("comparison keeps explicit pair and follows active only when automatic", () => {
  assert.equal(resolveComparedVersions(groups,"a2","b1",old).left.id,"a2");
  assert.equal(resolveComparedVersions(groups,"","b1",old).left.id,"a1");
  assert.deepEqual(parseComparisonSelection('{"leftVersionId":"","rightVersionId":"b1"}'),{leftVersionId:"",rightVersionId:"b1"});
  assert.equal(parseComparisonSelection('{"leftVersionId":"a1"}'),null);
});
