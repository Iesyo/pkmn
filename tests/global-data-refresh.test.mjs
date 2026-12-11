import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("one global refresh visits all sources, continues after partial failure and reuses the VGCPastes list", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
  const originalFetch = globalThis.fetch;
  const calls = [];
  const json = (data, status = 200) => Response.json(data, { status });
  try {
    const { refreshAllDataSources, getCachedMetaSpeedIndex } = await vite.ssrLoadModule("/lib/global-data-refresh.ts");
    const { CHAMPIONS_REGULATION } = await vite.ssrLoadModule("/lib/champions-regulation.mjs");
    const { META_SPEED_INDEX_VERSION } = await vite.ssrLoadModule("/lib/meta-speed-tiers.ts");
    const index = processed => ({ version: META_SPEED_INDEX_VERSION, regulation: CHAMPIONS_REGULATION, fetchedAt: "2026-12-10", expiresAt: Date.now()+3600000, eligible: 2, processed, failed: 0, usable: processed, distributions: [], warning: "" });
    globalThis.fetch = async (url, options) => {
      calls.push([String(url), options?.method ?? "GET"]);
      switch (String(url)) {
        case "/api/showdown-data": return json({ message: "Catálogo vigente" },409);
        case "/api/vgcpastes-scouting": return json({ updated: 4, failed: [], formats:["champions-m-d"] });
        case "/api/meta-corpus": assert.deepEqual(JSON.parse(options.body),{format:"champions-m-d"}); return json({regulations:[{id:"champions-m-d",urls:2,downloaded:2,pending:0,download_errors:0,parse_errors:0}],pausedUntil:null});
        case "/api/tournament-scouting": return json({ error: "Offline" },502);
        case "/api/opponent-meta/refresh": return json({ updated: 2, failed: 0 });
        case "/api/meta-speed-tiers?reuseSource=1": return json(index(1));
        case "/api/meta-speed-tiers": return json(index(2));
        default: throw new Error("Unexpected request " + url);
      }
    };
    await Promise.all([refreshAllDataSources(), refreshAllDataSources()]);
    assert.deepEqual(calls, [
      ["/api/showdown-data","POST"], ["/api/vgcpastes-scouting","POST"],
      ["/api/meta-corpus","POST"], ["/api/tournament-scouting","POST"], ["/api/opponent-meta/refresh","POST"],
      ["/api/meta-speed-tiers?reuseSource=1","POST"], ["/api/meta-speed-tiers","GET"],
    ]);
    assert.equal(getCachedMetaSpeedIndex().processed,2);
  } finally { globalThis.fetch = originalFetch; await vite.close(); }
});

test("refresh is a single global control and consumers update without page reload", async () => {
  const read = path => readFile(new URL("../"+path, import.meta.url),"utf8");
  const [dashboard,builder,speed,vgc,tournament,war,opponent,route] = await Promise.all([
    "app/vgc-dashboard.tsx","components/vgc/team-builder.tsx","components/vgc/meta-speed-tiers.tsx",
    "components/vgc/vgcpastes-scouting-browser.tsx","components/vgc/tournament-scouting-browser.tsx",
    "components/vgc/war-room.tsx","components/vgc/opponent-meta-set-select.tsx","app/api/meta-speed-tiers/route.ts"
  ].map(read));
  assert.match(dashboard, /void refreshAllDataSources\(\)/);
  assert.match(dashboard, /disabled=\{globalRefresh.busy\}/);
  assert.doesNotMatch(builder, /refreshDatabases/);
  assert.doesNotMatch(speed, /Actualizar índice VGCPastes/);
  assert.doesNotMatch(vgc, /refreshNextRequest/);
  assert.doesNotMatch(tournament, /refreshTournaments/);
  assert.doesNotMatch(war, /setResources\(null\)/);
  assert.match(opponent, /!refreshOnly &&/);
  assert.match(route, /force: force && !reuseSource/);
});


test("infrastructure indicators are global while local warnings remain", async () => {
  const read = path => readFile(new URL("../"+path, import.meta.url),"utf8");
  const [dashboard,team,builder,war,tournament,refresh] = await Promise.all([
    "app/vgc-dashboard.tsx","components/vgc/team-panel.tsx","components/vgc/team-builder.tsx",
    "components/vgc/war-room.tsx","components/vgc/tournament-scouting-browser.tsx","lib/global-data-refresh.ts"
  ].map(read));
  assert.match(dashboard, /aria-label=\{"Estado global de las bases: " \+ basesDetail\}/);
  assert.equal((dashboard.match(/aria-label=\{"Estado global de las bases: " \+ basesDetail\}/g) ?? []).length, 1);
  assert.ok(dashboard.indexOf('aria-label={"Estado global de las bases: " + basesDetail}') < dashboard.indexOf('title="Actualizar todas las bases"'));
  assert.match(dashboard, /const basesError = connection === "error" \|\| globalRefresh.catalog.phase === "error"/);
  assert.match(dashboard, /const basesDate = globalRefresh.catalog.phase === "ready" \? globalRefresh.catalog.detail : ""/);
  assert.match(dashboard, /globalRefresh.tournaments \|\| globalRefresh.busy \|\| globalRefresh.results.length \? <div/);
  assert.doesNotMatch(dashboard, /title=\{globalRefresh.catalog.detail \|\| "Cargando Pokédex"\}/);
  assert.match(dashboard, /SQLite listo/);
  assert.doesNotMatch(team, />SQLite<\//);
  assert.doesNotMatch(builder, /Showdown · \$\{dex.metadata.captured\}/);
  assert.doesNotMatch(war, /Showdown \{resources.snapshot.metadata.captured\}/);
  for (const source of [dashboard,builder,war]) assert.match(source, /loadGlobalShowdownSnapshot\(\)/);
  assert.match(refresh, /catalogRequest\?\.epoch === epoch/);
  assert.match(tournament, /reportTournamentStatus\(/);
  assert.match(tournament, /importError/);
  assert.match(builder, /validationErrors/);
  assert.match(war, /resourceError/);
});
