import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true, hmr: false },
});

after(async () => {
  await vite.close();
});

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvRow(values) {
  return values.map(csvEscape).join(",");
}

function featuredCsv(...ids) {
  return ["Team ID,Category", ...ids.map(id => `${id},In Person Event`)].join("\n");
}

function vgcpastesCsv(count = 30) {
  const intro = Array(45).fill("");
  const header = Array(45).fill("");
  header[0] = "Team ID";
  header[1] = "Team Description";
  header[3] = "Full Name";
  header[24] = "Pokepaste";
  header[25] = "EVs";
  header[28] = "Replica Code\n(Click text for image)";
  header[29] = "Date Shared";
  header[30] = "Tournament / Event";
  header[31] = "Rank";
  header[32] = "Link to Source";
  header[35] = "Owner";
  header[37] = "Pokemon Text for Copypasta";
  header[44] = "Team ID";

  const species = ["Sneasler", "Indeedee-F", "Rillaboom", "Gholdengo", "Incineroar", "Salamence-Mega"];
  const rows = Array.from({ length: count }, (_, index) => {
    const row = Array(45).fill("");
    const id = `MC${String(count - index).padStart(3, "0")}`;
    row[0] = id;
    row[1] = `Player ${index + 1}'s team`;
    row[3] = `Player ${index + 1}`;
    row[24] = index % 5 === 4 ? "" : `https://pokepast.es/${String(index + 1).padStart(16, "0")}`;
    row[25] = index % 2 === 0 ? "Yes" : "No";
    row[28] = index % 3 === 0 ? `CODE${index + 1}` : "None";
    row[29] = index < 10 ? "12 Sep 2026" : "10 Sep 2026";
    row[30] = index % 2 === 0 ? "Tera Square Offline Meetup #2" : "-";
    row[31] = index === 0 ? "Top 4" : index === 1 ? "Top 8" : "";
    row[32] = "https://x.com/example/status/2098723565273280848";
    row[35] = `owner${index + 1}`;
    species.forEach((name, pokemonIndex) => {
      row[37 + pokemonIndex] = index === count - 1 && pokemonIndex === 0 ? "Garchomp-Mega-Z" : name;
    });
    if (index % 2 === 1) row[38] = "Farigiraf";
    row[44] = id;
    return row;
  });
  return [intro, intro, header, ...rows].map(csvRow).join("\r\n");
}

test("parses the public VGCPastes Champions column layout", async () => {
  const { parseVgcPastesTeams } = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const teams = parseVgcPastesTeams(vgcpastesCsv(2));

  assert.equal(teams.length, 2);
  assert.equal(teams[0].id, "MC002");
  assert.equal(teams[0].playerName, "Player 1");
  assert.equal(teams[0].pokepasteUrl, "https://pokepast.es/0000000000000001");
  assert.equal(teams[0].hasEvs, true);
  assert.equal(teams[0].replicaCode, "CODE1");
  assert.equal(teams[0].tournament, "Tera Square Offline Meetup #2");
  assert.equal(teams[0].rank, "Top 4");
  assert.deepEqual(teams[0].pokemon, ["Sneasler", "Indeedee-F", "Rillaboom", "Gholdengo", "Incineroar", "Salamence-Mega"]);
});

test("uses the verified sheet ids and a deterministic A:AS public CSV query", async () => {
  const { buildVgcPastesCsvUrl, buildVgcPastesSheetUrl, VGCPASTES_FORMATS } = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  assert.deepEqual(VGCPASTES_FORMATS.filter(f => f.id !== "champions-m-d").map(({ label, gid }) => [label, gid]), [
    ["Champions M-C", "2001945654"],
    ["Champions M-B", "1458357160"],
    ["Champions M-A", "791705272"],
    ["SV Regulation I", "972834435"],
  ]);

  const csvUrl = new URL(buildVgcPastesCsvUrl(VGCPASTES_FORMATS.find(f => f.id === "champions-m-c")));
  assert.equal(csvUrl.hostname, "docs.google.com");
  assert.equal(csvUrl.searchParams.get("gid"), "2001945654");
  assert.equal(csvUrl.searchParams.get("headers"), "3");
  assert.equal(csvUrl.searchParams.get("range"), "A:AS");
  assert.equal(csvUrl.searchParams.get("tqx"), "out:csv");
  assert.match(buildVgcPastesSheetUrl(VGCPASTES_FORMATS.find(f => f.id === "champions-m-c")), /gid=2001945654#gid=2001945654$/);
});

test("normalizes at most six unique Pokemon filters", async () => {
  const { MAX_VGCPASTES_POKEMON_FILTERS, normalizeVgcPastesPokemonFilters } = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  assert.equal(MAX_VGCPASTES_POKEMON_FILTERS, 6);
  assert.deepEqual(
    normalizeVgcPastesPokemonFilters([" Sneasler ", "sneasler", "Indeedee-F", "Rillaboom", "Gholdengo", "Incineroar", "Salamence-Mega", "Farigiraf"]),
    ["Sneasler", "Indeedee-F", "Rillaboom", "Gholdengo", "Incineroar", "Salamence-Mega"],
  );
});

test("filters by a Pokemon core with AND semantics and paginates before sending cards to the client", async () => {
  const { buildVgcPastesScoutingResponse, getVgcPastesFormat, isVgcPastesScoutingResponse, parseVgcPastesTeams } = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const teams = parseVgcPastesTeams(vgcpastesCsv(30));
  const format = getVgcPastesFormat("champions-m-c");
  assert.ok(format);

  const pageTwo = buildVgcPastesScoutingResponse(format, teams, { page: 2, pageSize: 12, fetchedAt: "2026-09-12T23:00:00.000Z" });
  assert.equal(pageTwo.pagination.totalAvailable, 30);
  assert.equal(pageTwo.pagination.totalItems, 30);
  assert.equal(pageTwo.pagination.totalPages, 3);
  assert.equal(pageTwo.teams.length, 12);
  assert.equal(pageTwo.teams[0].id, "MC018");
  assert.equal(pageTwo.source.url, "https://docs.google.com/spreadsheets/d/1axlwmzPA49rYkqXh7zHvAtSP-TKbM0ijGYBPRflLSWw/htmlview?gid=2001945654#gid=2001945654");
  assert.deepEqual(pageTwo.query.pokemon, []);
  assert.equal(pageTwo.query.hasEvs, false);
  assert.equal(pageTwo.query.hasPaste, false);
  assert.equal(pageTwo.query.hasReplica, false);
  assert.equal(isVgcPastesScoutingResponse(pageTwo), true);

  const filtered = buildVgcPastesScoutingResponse(format, teams, { pokemon: ["Sneasler", "Indeedee-F"], page: 1, pageSize: 12 });
  assert.deepEqual(filtered.query.pokemon, ["Sneasler", "Indeedee-F"]);
  assert.equal(filtered.pagination.totalItems, 15);
  assert.equal(filtered.pagination.totalPages, 2);
  assert.ok(filtered.teams.every((team) => team.pokemon.includes("Sneasler") && team.pokemon.includes("Indeedee-F")));

  const sixPokemonCore = ["Sneasler", "Indeedee-F", "Rillaboom", "Gholdengo", "Incineroar", "Salamence-Mega"];
  const fullCore = buildVgcPastesScoutingResponse(format, teams, { pokemon: sixPokemonCore, page: 1, pageSize: 24 });
  assert.equal(fullCore.pagination.totalItems, 15);
  assert.deepEqual(fullCore.query.pokemon, sixPokemonCore);
  assert.ok(fullCore.teams.every((team) => sixPokemonCore.every((species) => team.pokemon.includes(species))));

  const invalid = structuredClone(pageTwo);
  invalid.query.pokemon = ["Sneasler", "Indeedee-F", "Rillaboom", "Gholdengo", "Incineroar", "Salamence-Mega", "Farigiraf"];
  assert.equal(isVgcPastesScoutingResponse(invalid), false);
});

test("combines competitive filters with the Pokemon core before pagination", async () => {
  const { buildVgcPastesScoutingResponse, getVgcPastesFormat, parseVgcPastesTeams } = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const teams = parseVgcPastesTeams(vgcpastesCsv(30));
  const format = getVgcPastesFormat("champions-m-c");
  assert.ok(format);

  const filtered = buildVgcPastesScoutingResponse(format, teams, {
    pokemon: ["Sneasler", "Indeedee-F"],
    player: "owner1",
    event: "Tera Square",
    rank: "Top 4",
    date: "12 Sep",
    hasEvs: true,
    hasPaste: true,
    hasReplica: true,
    page: 1,
    pageSize: 24,
  });

  assert.equal(filtered.pagination.totalItems, 1);
  assert.equal(filtered.teams.length, 1);
  assert.equal(filtered.teams[0].playerName, "Player 1");
  assert.equal(filtered.query.player, "owner1");
  assert.equal(filtered.query.event, "Tera Square");
  assert.equal(filtered.query.rank, "Top 4");
  assert.equal(filtered.query.date, "12 Sep");
  assert.equal(filtered.query.hasEvs, true);
  assert.equal(filtered.query.hasPaste, true);
  assert.equal(filtered.query.hasReplica, true);
});

test("serves repeated Pokemon params and bounded competitive filters from one cached source", async () => {
  const serverModule = await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  serverModule.clearVgcPastesScoutingCache();
  const { GET } = await vite.ssrLoadModule("/app/api/vgcpastes-scouting/route.ts");
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (input) => {
    requested.push(String(input));
    return new Response(new URL(String(input)).searchParams.get("range") === "A3:B" ? featuredCsv("MC030", "MC029", "MC999") : vgcpastesCsv(30), { headers: { "content-type": "text/csv" } });
  };

  try {
    const response = await GET(new Request("http://localhost/api/vgcpastes-scouting?format=champions-m-c&pokemon=Sneasler&pokemon=Indeedee-F&player=owner1&event=Tera%20Square&rank=Top%204&date=12%20Sep&hasEvs=1&hasPaste=1&hasReplica=1&page=1&pageSize=12"));
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.format.label, "Champions M-C");
    assert.deepEqual(payload.query.pokemon, ["Sneasler", "Indeedee-F"]);
    assert.equal(payload.query.player, "owner1");
    assert.equal(payload.query.hasEvs, true);
    assert.equal(payload.query.hasPaste, true);
    assert.equal(payload.query.hasReplica, true);
    assert.equal(payload.pagination.totalItems, 1);
    assert.equal(payload.teams.length, 1);
    assert.equal(payload.teams[0].playerName, "Player 1");

    const upstream = new URL(requested[0]);
    assert.equal(upstream.hostname, "docs.google.com");
    assert.equal(upstream.searchParams.get("gid"), "2001945654");
    assert.equal(upstream.searchParams.get("headers"), "3");
    assert.equal(upstream.searchParams.get("range"), "A:AS");

    const boundedResponse = await GET(new Request("http://localhost/api/vgcpastes-scouting?format=champions-m-c&pageSize=999999"));
    const boundedPayload = await boundedResponse.json();
    assert.equal(boundedResponse.status, 200);
    assert.equal(boundedPayload.query.pageSize, 24);
    assert.equal(boundedPayload.teams.length, 24);
    assert.equal(requested.length, 2, "same-format filtering and pagination should reuse the in-process source cache");
  } finally {
    globalThis.fetch = originalFetch;
    serverModule.clearVgcPastesScoutingCache();
  }
});

test("keeps each VGCPastes format cached for twelve hours unless refresh is forced", async () => {
  const serverModule = await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  serverModule.clearVgcPastesScoutingCache();
  let requests = 0;
  const fetcher = async (input) => {
    requests += 1;
    return new Response(new URL(String(input)).searchParams.get("range") === "A3:B" ? featuredCsv("MC002") : vgcpastesCsv(2), { headers: { "content-type": "text/csv" } });
  };
  const startedAt = Date.parse("2026-09-13T01:00:00.000Z");

  try {
    assert.equal(serverModule.VGCPASTES_SOURCE_CACHE_TTL_MS, 12 * 60 * 60 * 1_000);
    const initial = await serverModule.loadVgcPastesFormat("champions-m-c", { fetcher, now: startedAt });
    const beforeExpiry = await serverModule.loadVgcPastesFormat("champions-m-c", { fetcher, now: startedAt + (12 * 60 - 1) * 60 * 1_000 });
    assert.equal(requests, 2);
    assert.equal(beforeExpiry.fetchedAt, initial.fetchedAt);

    const forced = await serverModule.loadVgcPastesFormat("champions-m-c", { fetcher, now: startedAt + 12 * 60 * 60 * 1_000, force: true });
    assert.equal(requests, 4);
    assert.notEqual(forced.fetchedAt, initial.fetchedAt);

    const afterForcedExpiry = await serverModule.loadVgcPastesFormat("champions-m-c", { fetcher, now: startedAt + 24 * 60 * 60 * 1_000 + 1 });
    assert.equal(requests, 6);
    assert.notEqual(afterForcedExpiry.fetchedAt, forced.fetchedAt);
  } finally {
    serverModule.clearVgcPastesScoutingCache();
  }
});

test("rejects redirects from the fixed VGCPastes source instead of following them", async () => {
  const serverModule = await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  serverModule.clearVgcPastesScoutingCache();
  await assert.rejects(
    () => serverModule.loadVgcPastesFormat("champions-m-c", {
      fetcher: async () => new Response(null, { status: 302, headers: { location: "https://example.com/elsewhere" } }),
    }),
    /intentó redirigir/,
  );
});

test("connects Scouting v3 to competitive filters and an on-demand Pokepaste inspector", async () => {
  const browser = await readFile(new URL("../components/vgc/vgcpastes-scouting-browser.tsx", import.meta.url), "utf8");
  const scouting = await readFile(new URL("../components/vgc/scouting-view.tsx", import.meta.url), "utf8");

  assert.match(browser, /Buscar core · hasta/);
  assert.match(browser, /AND · deben aparecer todos/);
  assert.match(browser, /Filtros competitivos/);
  assert.match(browser, /Jugador \/ owner/);
  assert.match(browser, /Torneo \/ evento/);
  assert.match(browser, /Rank \/ placement/);
  assert.match(browser, /Con EVs/);
  assert.match(browser, /Con PokéPaste/);
  assert.match(browser, /Con Replica Code/);
  assert.match(browser, /params\.set\("hasEvs", "1"\)/);
  assert.match(browser, /Team Inspector/);
  assert.match(browser, /parseShowdownPaste\(paste\)/);
  assert.match(browser, /Copiar Paste/);
  assert.match(browser, /Importar al Builder/);
  assert.match(browser, /\/api\/pokepaste-import/);
  assert.match(browser, /pasteCache/);
  assert.match(browser, /Página \$\{data\.pagination\.page\} de/);
  assert.match(scouting, /VgcPastesScoutingBrowser/);
  assert.match(scouting, />Públicos/);
});


test("joins Featured by Team ID without inflating the corpus and filters before pagination", async () => {
  const m = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const general = m.parseVgcPastesTeams(vgcpastesCsv(30));
  const featured = m.parseVgcPastesFeatured(featuredCsv("MC030","MC029","MC999","MC030"));
  const merged = m.mergeVgcPastesFeatured(general,featured);
  assert.equal(merged.length,30);
  assert.equal(merged.filter(team=>team.featured).length,2);
  assert.equal(merged[0].featuredCategory,"In Person Event");
  const response=m.buildVgcPastesScoutingResponse(m.getVgcPastesFormat("champions-m-c"),merged,{featuredOnly:true});
  assert.equal(response.pagination.totalItems,2);
  assert.equal(response.pagination.totalAvailable,30);
  assert.ok(response.teams.every(t=>t.featured));
  assert.ok(m.isVgcPastesScoutingResponse(response));
  assert.throws(()=>m.parseVgcPastesFeatured(vgcpastesCsv(2)),/encabezado/);
});
test("future regulation uses the exact sheet title instead of requiring a GID", async () => {
  const m=await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const format={id:"champions-m-e",label:"Champions M-E",gid:""};
  const general=new URL(m.buildVgcPastesCsvUrl(format));
  const featured=new URL(m.buildVgcPastesCsvUrl(format,true));
  assert.equal(general.searchParams.get("sheet"),"Champions M-E");
  assert.equal(general.searchParams.get("gid"),null);
  assert.equal(general.searchParams.get("range"),"A3:AS");
  assert.equal(general.searchParams.get("headers"),"1");
  assert.equal(featured.searchParams.get("sheet"),"Champions M-E Featured Teams");
  assert.equal(featured.searchParams.get("range"),"A3:B");
  assert.equal(featured.searchParams.get("headers"),"1");
});


test("missing Featured sheet uses the same twelve-hour cache and permits manual refresh", async () => {
  const serverModule = await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  serverModule.clearVgcPastesScoutingCache();
  let requests = 0;
  let published = false;
  const now = Date.parse("2026-12-06T12:00:00Z");
  const fetcher = async (input) => {
    requests++;
    if (new URL(String(input)).searchParams.get("range") === "A3:B") {
      return published ? new Response(featuredCsv("MC002")) : new Response(null, {status:404});
    }
    return new Response(vgcpastesCsv(2));
  };
  try {
    const initial = await serverModule.loadVgcPastesFormat("champions-m-c", {fetcher,now});
    assert.equal(initial.expiresAt,now + 12 * 60 * 60 * 1000);
    assert.equal(initial.teams.some(t=>t.featured),false);
    published = true;
    await serverModule.loadVgcPastesFormat("champions-m-c", {fetcher,now:now+6*60*1000});
    assert.equal(requests,2);
    const refreshed = await serverModule.loadVgcPastesFormat("champions-m-c", {fetcher,now:now+7*60*1000,force:true});
    assert.equal(requests,4);
    assert.equal(refreshed.teams.filter(t=>t.featured).length,1);
  } finally {
    serverModule.clearVgcPastesScoutingCache();
  }
});


test("Featured uses the verified GID and only its two real columns", async () => {
  const m=await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const url=new URL(m.buildVgcPastesCsvUrl(m.getVgcPastesFormat("champions-m-c"),true));
  assert.equal(url.searchParams.get("gid"),"1195919278");
  assert.equal(url.searchParams.get("range"),"A3:B");
  assert.equal(url.searchParams.get("headers"),"1");
  const result=m.parseVgcPastesFeatured('"Team ID","Category"\r\n"MC1037","In Person Event"\r\n"MC1036","In Person Event"');
  assert.equal(result.size,2);
});
test("Featured API returns actual highlighted teams, not an empty list on import failure", async () => {
  const server=await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  const {GET}=await vite.ssrLoadModule("/app/api/vgcpastes-scouting/route.ts");
  const originalFetch=globalThis.fetch;
  let valid=false;
  server.clearVgcPastesScoutingCache();
  globalThis.fetch=async input => new Response(new URL(String(input)).searchParams.get("range")==="A3:B" ? (valid?featuredCsv("MC002"):"invalid headers") : vgcpastesCsv(2));
  try {
    const request=()=>new Request("http://localhost/api/vgcpastes-scouting?format=champions-m-c&featuredOnly=1&refresh=1");
    assert.equal((await GET(request())).status,502);
    valid=true;
    const response=await GET(request());
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.pagination.totalItems,1);
    assert.equal(data.pagination.totalAvailable,2);
    assert.equal(data.teams[0].id,"MC002");
    assert.equal(data.teams[0].featured,true);
  } finally {
    globalThis.fetch=originalFetch;
    server.clearVgcPastesScoutingCache();
  }
});


test("Scouting discovers a newer published regulation without activating it in the battle engine", async () => {
  const m=await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const server=await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  const {GET}=await vite.ssrLoadModule("/app/api/vgcpastes-scouting/route.ts");
  const originalFetch=globalThis.fetch;
  const base=m.VGCPASTES_FORMATS[0];
  const nextLetter=String.fromCharCode(base.id.at(-1).charCodeAt(0)+1);
  const nextId="champions-m-"+nextLetter;
  const next=m.getVgcPastesFormat(nextId);
  const nextPrefix="M"+nextLetter.toUpperCase();
  const basePrefix="M"+base.id.at(-1).toUpperCase();
  let published=false, requests=0;
  server.clearVgcPastesScoutingCache();
  globalThis.fetch=async input=>{
    requests++;
    const query=new URL(String(input)).searchParams;
    if(query.get("range")==="A3:B") return new Response(null,{status:404});
    if((next.gid && query.get("gid")===next.gid)||query.get("sheet")===next.label) {
      return published?new Response(vgcpastesCsv(2).replaceAll(/MC(?=\d)/g,nextPrefix)):new Response(null,{status:404});
    }
    if((base.gid&&query.get("gid")===base.gid)||query.get("sheet")===base.label) return new Response(vgcpastesCsv(2).replaceAll(/MC(?=\d)/g,basePrefix));
    return new Response(null,{status:404});
  };
  try {
    const endpoint="http://localhost/api/vgcpastes-scouting?format=latest";
    const first=await GET(new Request(endpoint));
    assert.equal(first.status,200);
    assert.equal((await first.json()).format.id,base.id);
    const before=requests;
    published=true;
    assert.equal((await (await GET(new Request(endpoint))).json()).format.id,base.id);
    assert.equal(requests,before,"discovery misses use twelve-hour cache");
    const response=await GET(new Request(endpoint+"&refresh=1"));
    assert.equal(response.status,200);
    const payload=await response.json();
    assert.equal(payload.format.id,nextId);
    assert.equal(payload.formats[0].id,nextId);
    assert.equal(payload.pagination.totalAvailable,2);
    assert.ok(m.isVgcPastesScoutingResponse(payload));
    assert.equal(m.VGCPASTES_FORMATS[0].id,base.id,"battle release registry unchanged");
    const historical=await GET(new Request("http://localhost/api/vgcpastes-scouting?format="+base.id+"&discover=1"));
    assert.equal((await historical.json()).format.id,base.id);
  } finally {
    globalThis.fetch=originalFetch;
    server.clearVgcPastesScoutingCache();
  }
});

test("unconfirmed named tabs do not emit exception stacks or corrupt the current corpus", async () => {
  const m = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const server = await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  server.clearVgcPastesScoutingCache();
  const md = m.getVgcPastesFormat("champions-m-d");
  const valid = vgcpastesCsv(2).replaceAll(/MC(?=\d)/g, "MD");
  const notices = [], warnings = [];
  const info = console.info, warn = console.warn;
  let featuredPublished = false, nextPublished = false;
  const fetcher = async input => {
    const q = new URL(String(input)).searchParams;
    if (q.get("sheet") === "Champions M-D Featured Teams") {
      return new Response(featuredPublished ? featuredCsv("MD002") : '"Welcome to VGCPastes"');
    }
    if (q.get("sheet") === "Champions M-E") return new Response(nextPublished ? valid.replaceAll(/MD(?=\d)/g,"ME") : '"Welcome to VGCPastes"');
    if (q.get("gid") === md.gid) return new Response(valid);
    return new Response(null,{status:404});
  };
  try {
    console.info = (...args) => notices.push(args);
    console.warn = (...args) => warnings.push(args);
    const initial = await server.loadVgcPastesFormat(md.id,{fetcher});
    assert.equal(initial.teams.length,2);
    assert.equal(initial.featuredAvailable,false);
    const discovered = await server.discoverVgcPastesFormats({fetcher,force:true});
    assert.equal(discovered.formats[0].id,md.id);
    assert.equal(warnings.length,0);
    assert.ok(notices.some(args=>String(args[0]).includes("Featured no confirmado")));
    assert.ok(notices.some(args=>String(args[0]).includes("champions-m-e")));
    featuredPublished = true;
    nextPublished = true;
    const later = await server.loadVgcPastesFormat(md.id,{fetcher,force:true});
    assert.equal(later.featuredAvailable,true);
    assert.equal(later.teams.filter(t=>t.featured).length,1);
    const next = await server.discoverVgcPastesFormats({fetcher,force:true});
    assert.equal(next.formats[0].id,"champions-m-e");
  } finally {
    console.info = info;
    console.warn = warn;
    server.clearVgcPastesScoutingCache();
  }
});


test("recovers a known Champions sheet through its title but rejects a wrong regulation",async()=>{
  const {loadVgcPastesFormat,clearVgcPastesScoutingCache}=await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  clearVgcPastesScoutingCache();
  const requests=[];
  const result=await loadVgcPastesFormat("champions-m-a",{force:true,now:Date.now(),fetcher:async input=>{
    const url=new URL(String(input));requests.push(url);
    if(url.searchParams.get("sheet")==="Champions M-A")return new Response(vgcpastesCsv(2).replaceAll("MC00","PC00"));
    return new Response("",{status:404});
  }});
  assert.equal(result.teams.length,2);
  assert.ok(result.teams.every(t=>t.id.startsWith("PC")));
  assert.ok(requests.some(url=>url.searchParams.get("sheet")==="Champions M-A"));
  clearVgcPastesScoutingCache();
  await assert.rejects(()=>loadVgcPastesFormat("champions-m-a",{force:true,now:Date.now(),fetcher:async()=>new Response(vgcpastesCsv(2))}),/Team ID/);
});


test("M-A accepts historical PC IDs and joins Featured on the same IDs",async()=>{
  const {loadVgcPastesFormat,clearVgcPastesScoutingCache}=await vite.ssrLoadModule("/lib/vgcpastes-scouting-server.ts");
  clearVgcPastesScoutingCache();
  const result=await loadVgcPastesFormat("champions-m-a",{force:true,now:Date.now(),fetcher:async input=>{
    const gid=new URL(String(input)).searchParams.get("gid");
    if(gid==="791705272")return new Response(vgcpastesCsv(2).replaceAll("MC002","PC1104").replaceAll("MC001","PC1103"));
    if(gid==="417374305")return new Response(featuredCsv("PC1104"));
    throw new Error("Unexpected tab");
  }});
  assert.deepEqual(result.teams.map(t=>[t.id,t.featured]),[["PC1104",true],["PC1103",false]]);
  assert.equal(result.featuredAvailable,true);
  clearVgcPastesScoutingCache();
  await assert.rejects(()=>loadVgcPastesFormat("champions-m-b",{force:true,now:Date.now(),fetcher:async()=>new Response(vgcpastesCsv(2).replaceAll("MC00","PC00"))}),/Team ID/);
});
