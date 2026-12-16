import { CHAMPIONS_REGULATION as ACTIVE_REGULATION, CHAMPIONS_REGULATION_CACHE_ID } from "../lib/champions-regulation.mjs";
const ACTIVE_FORMAT_ID = "champions-" + CHAMPIONS_REGULATION_CACHE_ID;
const ACTIVE_LABEL = "Champions " + ACTIVE_REGULATION;
const MB_WEIGHT = ACTIVE_REGULATION === "M-D" ? 0.45 : 0.65;
const MA_WEIGHT = ACTIVE_REGULATION === "M-D" ? 0.30 : 0.45;
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});

after(async () => {
  await vite.close();
});

async function readSnapshot() {
  const compressed = await readFile(new URL("../public/data/showdown-dex.json.gz", import.meta.url));
  return JSON.parse(gunzipSync(compressed).toString("utf8"));
}

function set(species, moves, slot, overrides = {}) {
  return {
    id: `set-${slot}`,
    slot,
    nickname: species,
    species,
    item: "",
    ability: "",
    level: 50,
    teraType: null,
    mechanics: { megaEvolution: false },
    evs: "32 HP / 32 Spe / 2 Def",
    nature: "Jolly",
    moves: moves.map((name) => ({ name, type: null, damaging: true, usage: 0 })),
    types: [],
    performance: { games: 0, wins: 0, leadGames: 0, leadWins: 0, selectionRate: 0 },
    ...overrides,
  };
}

function ownTeam() {
  return [
    set("Charizard", ["Heat Wave", "Air Slash", "Protect", "Dragon Pulse"], 1),
    set("Rillaboom", ["Grassy Glide", "Wood Hammer", "Fake Out", "U-turn"], 2),
    set("Incineroar", ["Flare Blitz", "Knock Off", "Fake Out", "Parting Shot"], 3),
    set("Amoonguss", ["Spore", "Rage Powder", "Pollen Puff", "Protect"], 4),
    set("Garchomp", ["Earthquake", "Dragon Claw", "Rock Slide", "Protect"], 5),
    set("Gholdengo", ["Make It Rain", "Shadow Ball", "Thunderbolt", "Protect"], 6),
  ];
}

function corpusTeam(id, pokemon, overrides = {}) {
  return {
    id,
    source: "vgcpastes",
    savedPasteId: "",
    playerName: `Player ${id}`,
    tournament: "War Room Open",
    rank: "Top 8",
    dateShared: "13 Sep 2026",
    pokepasteUrl: "",
    pokemon,
    formatId: ACTIVE_FORMAT_ID,
    formatLabel: ACTIVE_LABEL,
    regulationWeight: 1,
    historical: false,
    setEvidenceEligible: true,
    ...overrides,
  };
}

function historicalCorpusTeam(id, pokemon, formatId = "champions-m-b", overrides = {}) {
  const formats = {
    "champions-m-b": { formatLabel: "Champions M-B", regulationWeight: MB_WEIGHT, setEvidenceEligible: true },
    "champions-m-a": { formatLabel: "Champions M-A", regulationWeight: MA_WEIGHT, setEvidenceEligible: true },
    "sv-regulation-i": { formatLabel: "SV Regulation I", regulationWeight: 0.2, setEvidenceEligible: false },
  };
  return corpusTeam(id, pokemon, {
    formatId,
    historical: true,
    ...formats[formatId],
    ...overrides,
  });
}

function corpus() {
  return [
    corpusTeam("A", ["Kyogre", "Tornadus", "Pelipper", "Flutter Mane", "Amoonguss", "Rillaboom"]),
    corpusTeam("B", ["Kyogre", "Tornadus", "Pelipper", "Incineroar", "Rillaboom", "Gholdengo"]),
    corpusTeam("C", ["Landorus-Therian", "Flutter Mane", "Pelipper", "Amoonguss", "Rillaboom", "Charizard"]),
    corpusTeam("D", ["Landorus-Therian", "Chien-Pao", "Pelipper", "Dragonite", "Rillaboom", "Charizard"]),
    corpusTeam("E", ["Kyogre", "Tornadus", "Pelipper", "Farigiraf", "Rillaboom", "Charizard"]),
    corpusTeam("F", ["Koraidon", "Flutter Mane", "Farigiraf", "Amoonguss", "Rillaboom", "Charizard"]),
  ];
}

function pasteEvidenceTeam(id, sets, overrides = {}) {
  return {
    id,
    source: "vgcpastes",
    savedPasteId: "",
    playerName: `Paste ${id}`,
    tournament: "Context Cup",
    rank: "Top 8",
    pokepasteUrl: `https://pokepast.es/${id.toLowerCase().replace(/[^a-z0-9]/g, "").padEnd(8, "0")}`,
    pokemon: sets.map((pokemon) => pokemon.species),
    formatId: ACTIVE_FORMAT_ID,
    formatLabel: ACTIVE_LABEL,
    regulationWeight: 1,
    historical: false,
    setEvidenceEligible: true,
    sourceTier: "curated",
    sourceLabel: "VGCPastes",
    sourceUrl: `https://pokepast.es/${id.toLowerCase().replace(/[^a-z0-9]/g, "").padEnd(8, "0")}`,
    quality: 82,
    sets,
    ...overrides,
  };
}

test("builds a bounded, validated M-C corpus contract", async () => {
  const { buildWarRoomCorpusResponse, isWarRoomCorpusResponse } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { VGCPASTES_FORMATS } = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const sourceTeam = {
    ...corpusTeam("MC001", ["Kyogre", "Tornadus", "Pelipper", "Flutter Mane", "Amoonguss", "Rillaboom"]),
    pokepasteUrl: "https://pokepast.es/0123456789abcdef",
    description: "Private detail not needed by War Room",
    featured: true,
    owner: "owner",
    hasEvs: true,
    replicaCode: "CODE",
    sourceUrl: "https://example.com/source",
  };
  const savedPaste = {
    id: "private-1",
    name: "Practice rival",
    creator: "Local player",
    format: ACTIVE_LABEL,
    sourceUrl: "",
    sourceLabel: "Manual",
    notes: "",
    createdAt: "2026-09-13T09:00:00.000Z",
    updatedAt: "2026-09-13T09:30:00.000Z",
    pokemon: ["Charizard", "Rillaboom", "Incineroar", "Amoonguss", "Garchomp", "Gholdengo"],
  };
  const duplicatedPublicPaste = {
    ...savedPaste,
    id: "private-duplicate",
    sourceUrl: "https://pokepast.es/0123456789abcdef/",
  };
  const response = buildWarRoomCorpusResponse(VGCPASTES_FORMATS[0], [sourceTeam], "2026-09-13T10:00:00.000Z", [savedPaste, duplicatedPublicPaste]);

  assert.equal(response.regulation, ACTIVE_REGULATION);
  assert.equal(response.totalTeams, 2);
  assert.equal(response.publicTeamCount, 1);
  assert.equal(response.vgcPastesTeamCount, 1);
  assert.equal(response.tournamentTeamCount, 0);
  assert.equal(response.savedTeamCount, 1);
  assert.equal(response.teams[0].description, undefined);
  assert.equal(response.teams[0].featured, true);
  assert.equal(response.teams[0].owner, undefined);
  assert.equal(response.teams[1].source, "scouting-library");
  assert.equal(response.teams[1].savedPasteId, "private-1");
  assert.equal(isWarRoomCorpusResponse(response), true);

  const malformed = structuredClone(response);
  malformed.teams[0].pokemon.pop();
  assert.equal(isWarRoomCorpusResponse(malformed), false);
});

test("keeps weighted historical regulations separate from the current M-C corpus", async () => {
  const { buildWarRoomCorpusResponse, isWarRoomCorpusResponse } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { VGCPASTES_FORMATS } = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const currentUrl = "https://pokepast.es/aaaaaaaaaaaaaaaa";
  const current = { ...corpusTeam("current", ["Charizard", "Rillaboom", "Incineroar", "Amoonguss", "Garchomp", "Gholdengo"]), pokepasteUrl: currentUrl };
  const duplicatedOld = { ...corpusTeam("duplicate-old", current.pokemon), pokepasteUrl: currentUrl };
  const mb = { ...corpusTeam("mb", ["Rillaboom", "Blastoise", "Pikachu", "Sylveon", "Torterra", "Annihilape"]), pokepasteUrl: "https://pokepast.es/bbbbbbbbbbbbbbbb" };
  const ma = { ...corpusTeam("ma", ["Rillaboom", "Pelipper", "Dragonite", "Indeedee-F", "Sneasler", "Farigiraf"]), pokepasteUrl: "https://pokepast.es/cccccccccccccccc" };
  const svi = { ...corpusTeam("svi", ["Rillaboom", "Urshifu-Rapid-Strike", "Flutter Mane", "Incineroar", "Amoonguss", "Ogerpon-Wellspring"]), pokepasteUrl: "https://pokepast.es/dddddddddddddddd" };
  const historicalSources = [
    { format: VGCPASTES_FORMATS.find(f => f.id === "champions-m-b"), teams: [duplicatedOld, mb], fetchedAt: "2026-09-13T09:00:00.000Z" },
    { format: VGCPASTES_FORMATS.find(f => f.id === "champions-m-a"), teams: [ma], fetchedAt: "2026-09-13T09:00:00.000Z" },
    { format: VGCPASTES_FORMATS.find(f => f.id.startsWith("sv-")), teams: [svi], fetchedAt: "2026-09-13T09:00:00.000Z" },
  ];
  const response = buildWarRoomCorpusResponse(VGCPASTES_FORMATS[0], [current], "2026-09-13T10:00:00.000Z", [], null, historicalSources);

  assert.equal(response.totalTeams, 1, "historical teams must not change current-meta counts");
  assert.equal(response.historicalTeamCount, 3);
  assert.deepEqual(response.historicalFormats.map((entry) => [entry.formatId, entry.regulationWeight]), [
    ["champions-m-b", MB_WEIGHT],
    ["champions-m-a", MA_WEIGHT],
    ["sv-regulation-i", 0.2],
  ]);
  assert.ok(response.teams.every((team) => !team.historical && team.regulationWeight === 1));
  assert.ok(response.historicalTeams.every((team) => team.historical));
  assert.equal(response.historicalTeams.find((team) => team.formatId === "sv-regulation-i")?.setEvidenceEligible, false);
  assert.equal(response.historicalTeams.some((team) => team.pokepasteUrl === currentUrl), false, "current duplicate must win");
  assert.equal(isWarRoomCorpusResponse(response), true);
  const tampered = structuredClone(response);
  tampered.historicalTeams[0].regulationWeight = 1;
  assert.equal(isWarRoomCorpusResponse(tampered), false, "the client must reject forged historical weights");
});

test("gives a current-regulation tournament paste precedence over a duplicated VGCPastes row", async () => {
  const { buildWarRoomCorpusResponse } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { VGCPASTES_FORMATS } = await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const url = "https://pokepast.es/abcdef1234567890";
  const publicTeam = {
    ...corpusTeam("PUBLIC", ["Charizard", "Rillaboom", "Incineroar", "Amoonguss", "Garchomp", "Gholdengo"]),
    pokepasteUrl: url,
  };
  const tournamentSnapshot = {
    regulation: ACTIVE_REGULATION,
    generatedAt: "2026-09-13T10:00:00.000Z",
    tournaments: [{
      id: "event-1",
      name: "Finals",
      teams: [{
        id: "team-1",
        playerName: "Champion",
        placement: 1,
        record: "10-1",
        pokemon: [...publicTeam.pokemon],
        pokepasteUrl: url,
      }],
    }],
  };

  const result = buildWarRoomCorpusResponse(VGCPASTES_FORMATS[0], [publicTeam], "2026-09-13T10:00:00.000Z", [], tournamentSnapshot);
  assert.equal(result.totalTeams, 1);
  assert.equal(result.tournamentTeamCount, 1);
  assert.equal(result.vgcPastesTeamCount, 0);
  assert.equal(result.teams[0].source, "tournament");
  assert.match(result.teams[0].rank, /#1/);
});

test("selects a bounded diverse paste batch with exact-core and source priority", async () => {
  const { selectWarRoomPasteEvidenceCandidates } = await vite.ssrLoadModule("/lib/war-room-paste-evidence.ts");
  const candidates = [
    corpusTeam("generic", ["Charizard", "Kyogre", "Tornadus", "Amoonguss", "Incineroar", "Rillaboom"], { pokepasteUrl: "https://pokepast.es/1111111111111111" }),
    corpusTeam("tournament", ["Charizard", "Rillaboom", "Garchomp", "Amoonguss", "Incineroar", "Pelipper"], { source: "tournament", rank: "#1", pokepasteUrl: "https://pokepast.es/2222222222222222" }),
    corpusTeam("curated", ["Charizard", "Rillaboom", "Garchomp", "Amoonguss", "Incineroar", "Pelipper"], { pokepasteUrl: "https://pokepast.es/3333333333333333" }),
  ];
  const selected = selectWarRoomPasteEvidenceCandidates(
    ["Charizard", "Rillaboom", "Garchomp"],
    ["Charizard", "Rillaboom"],
    ["Pelipper"],
    candidates,
    2,
  );

  assert.equal(selected.length, 2);
  assert.equal(selected[0].id, "tournament");
  assert.ok(selected.every((team) => team.pokemon.includes("Pelipper")));
});

test("prefers current paste evidence and never fetches SV-I spreads", async () => {
  const { selectWarRoomPasteEvidenceCandidates } = await vite.ssrLoadModule("/lib/war-room-paste-evidence.ts");
  const roster = ["Charizard", "Rillaboom", "Pelipper", "Amoonguss", "Incineroar", "Garchomp"];
  const selected = selectWarRoomPasteEvidenceCandidates(
    ["Charizard", "Rillaboom"],
    ["Rillaboom"],
    ["Pelipper"],
    [
      historicalCorpusTeam("svi-evidence", roster, "sv-regulation-i", { pokepasteUrl: "https://pokepast.es/5555555555555555" }),
      historicalCorpusTeam("mb-evidence", roster, "champions-m-b", { pokepasteUrl: "https://pokepast.es/6666666666666666" }),
      corpusTeam("mc-evidence", roster, { pokepasteUrl: "https://pokepast.es/7777777777777777" }),
    ],
    3,
  );

  assert.equal(selected[0].id, "mc-evidence");
  assert.ok(selected.some((team) => team.id === "mb-evidence"));
  assert.equal(selected.some((team) => team.formatId === "sv-regulation-i"), false);
});

test("rejects a direct request to transfer SV-I set data", async () => {
  const { POST } = await vite.ssrLoadModule("/app/api/war-room/paste-evidence/route.ts");
  let fetched = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetched = true;
    return new Response("");
  };
  try {
    const candidate = historicalCorpusTeam("svi-direct", ["Rillaboom", "Pelipper", "Dragonite", "Indeedee-F", "Sneasler", "Farigiraf"], "sv-regulation-i", { pokepasteUrl: "https://pokepast.es/8888888888888888" });
    const response = await POST(new Request("http://localhost/api/war-room/paste-evidence", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ candidates: [candidate] }),
    }));
    assert.equal(response.status, 400);
    assert.equal(fetched, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("loads and validates only the requested full Pokepastes", async () => {
  const { POST } = await vite.ssrLoadModule("/app/api/war-room/paste-evidence/route.ts");
  const paste = ["Charizard", "Rillaboom", "Incineroar", "Amoonguss", "Garchomp", "Gholdengo"]
    .map((species) => `${species} @ Sitrus Berry\nAbility: Blaze\nEVs: 32 HP / 32 Atk / 2 Spe\nAdamant Nature\n- Protect`)
    .join("\n\n");
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return new Response(paste, { headers: { "content-type": "text/plain" } });
  };
  try {
    const candidate = corpusTeam("evidence-route", ["Charizard", "Rillaboom", "Incineroar", "Amoonguss", "Garchomp", "Gholdengo"], {
      source: "tournament",
      rank: "#1",
      pokepasteUrl: "https://pokepast.es/4444444444444444",
    });
    const response = await POST(new Request("http://localhost/api/war-room/paste-evidence", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ candidates: [candidate] }),
    }));
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(requestedUrl, "https://pokepast.es/4444444444444444/raw");
    assert.equal(payload.loaded, 1);
    assert.equal(payload.failed, 0);
    assert.equal(payload.teams[0].sets.length, 6);
    assert.equal(payload.teams[0].sourceTier, "tournament");
    assert.equal(payload.teams[0].quality, 100);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects non-current formats before contacting the War Room source", async () => {
  const { GET } = await vite.ssrLoadModule("/app/api/war-room/route.ts");
  const originalFetch = globalThis.fetch;
  let contacted = false;
  globalThis.fetch = async () => {
    contacted = true;
    throw new Error("should not fetch");
  };
  try {
    const response = await GET(new Request("http://localhost/api/war-room?format=champions-m-b"));
    assert.equal(response.status, 400);
    assert.equal(contacted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("audits legality, frequent threats, recurring cores and structural gaps without emitting a win probability", async () => {
  const snapshot = await readSnapshot();
  const { auditTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const team = ownTeam();
  team[0].item = "Leftovers";
  team[1].item = "Leftovers";
  team[0].evs = "40 Spe / 32 SpA";
  const savedReference = corpusTeam("saved-local", ["Kyogre", "Tornadus", "Pelipper", "Flutter Mane", "Amoonguss", "Rillaboom"], { source: "scouting-library", savedPasteId: "local" });
  const result = auditTeam(team, [...corpus(), savedReference], snapshot, { teamFormat: "champions" });

  assert.equal(result.regulation, ACTIVE_REGULATION);
  assert.ok(result.legality.issues.some((issue) => issue.id === "item-clause-leftovers"));
  assert.ok(result.legality.issues.some((issue) => issue.id === "stats-set-1"));
  assert.ok(result.threats.some((threat) => threat.species === "Kyogre"));
  assert.ok(result.cores.some((core) => core.appearances >= 3));
  assert.ok(result.gaps.length > 0);
  assert.equal(result.summary.corpusTeams, 6, "saved references must not inflate public usage frequencies");
  assert.equal("winProbability" in result, false);
  assert.match(result.notes.join(" "), /no es una probabilidad de victoria/i);
});

test("prepares four picks, a two-Pokemon lead, backline and distinct alternate leads deterministically", async () => {
  const snapshot = await readSnapshot();
  const { prepareMatchup } = await vite.ssrLoadModule("/lib/war-room.ts");
  const rival = corpus()[0];
  const first = prepareMatchup(ownTeam(), rival, snapshot);
  const second = prepareMatchup(ownTeam(), rival, snapshot);

  assert.deepEqual(first, second);
  assert.equal(first.evidenceScope, "team-preview");
  assert.ok(first.recommended);
  assert.equal(first.recommended.lead.length, 2);
  assert.equal(first.recommended.backline.length, 2);
  assert.equal(new Set([...first.recommended.lead, ...first.recommended.backline]).size, 4);
  assert.equal(first.picks.length, 6);
  assert.ok(first.alternatives.length >= 1);
  assert.notDeepEqual(
    [...first.alternatives[0].lead].sort(),
    [...first.recommended.lead].sort(),
  );
  assert.match(first.notes.join(" "), /no estima la probabilidad de ganar/i);

  const exactRival = [
    set("Kyogre", ["Origin Pulse", "Ice Beam", "Thunder", "Protect"], 1),
    set("Tornadus", ["Bleakwind Storm", "Air Slash", "Taunt", "Tailwind"], 2),
    set("Pelipper", ["Weather Ball", "Hurricane", "Wide Guard", "Protect"], 3),
    set("Flutter Mane", ["Moonblast", "Shadow Ball", "Dazzling Gleam", "Protect"], 4),
    set("Amoonguss", ["Spore", "Rage Powder", "Pollen Puff", "Protect"], 5),
    set("Rillaboom", ["Grassy Glide", "Wood Hammer", "Fake Out", "U-turn"], 6),
  ];
  const exact = prepareMatchup(ownTeam(), rival, snapshot, exactRival);
  assert.equal(exact.evidenceScope, "exact-set");
  assert.ok(exact.picks.some((pick) => pick.damage.length > 0));
  assert.ok(exact.picks.some((pick) => pick.incomingDamage.length > 0));
  assert.match(exact.notes.join(" "), /campo neutral de dobles/i);
});

test("keeps locked identities, searches real partners and labels Battle Data as fallback", async () => {
  const snapshot = await readSnapshot();
  const { optimizeTeam, warRoomMetaKey } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const charizardMoves = getLegalMoves(snapshot, "Charizard", "champions").slice(0, 4);
  const charizardAbility = getLegalAbilities(snapshot, "Charizard", "champions")[0];
  const meta = {
    pokemon: "Charizard",
    format: "Doubles",
    regulation: ACTIVE_REGULATION,
    season: "Current",
    retrievedAt: "2026-09-13T10:00:00.000Z",
    stale: false,
    methodology: "marginal-frequency-composite",
    source: { label: "Pokémon Champions Battle Data", url: "https://championsbattledata.com/" },
    presets: [{
      id: "charizard-meta-1",
      rank: 1,
      label: "Meta 1",
      item: "Sitrus Berry",
      ability: charizardAbility,
      nature: "Modest",
      evs: "2 HP / 32 SpA / 32 Spe",
      moves: charizardMoves,
      evidence: { item: 41, ability: 92, nature: 54, statPoints: 28, moves: [70, 62, 51, 49] },
    }],
  };
  const result = optimizeTeam(
    team,
    [team[0].id, team[1].id],
    corpus(),
    snapshot,
    { [warRoomMetaKey("Charizard")]: meta },
  );

  assert.deepEqual(result.lockedSpecies, ["Charizard", "Rillaboom"]);
  assert.equal(result.coreSample.mode, "exact");
  assert.ok(result.members.some((member) => member.species === "Pelipper"));
  assert.ok(result.members.every((member) => !result.lockedSpecies.includes(member.replaces)));
  assert.ok(result.sets.some((suggestion) => suggestion.species === "Charizard"));
  assert.ok(result.sets.every((suggestion) => suggestion.methodology === "battle-data-fallback"));
  assert.ok(result.sets.every((suggestion) => suggestion.proposal.moves.length === 4));
  assert.match(result.notes.join(" "), /fallback marginal/i);
});

test("prefers a complete observed paste set over a Battle Data composite", async () => {
  const snapshot = await readSnapshot();
  const { optimizeTeam, warRoomMetaKey } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const legalMoves = getLegalMoves(snapshot, "Charizard", "champions");
  const ability = getLegalAbilities(snapshot, "Charizard", "champions")[0];
  assert.ok(legalMoves.length >= 8);
  team[0] = set("Charizard", legalMoves.slice(0, 4), 1, {
    item: "Leftovers",
    ability,
    nature: "Jolly",
    evs: "2 HP / 32 SpA / 32 Spe",
  });
  const observed = set("Charizard", legalMoves.slice(4, 8), 1, {
    item: "Sitrus Berry",
    ability,
    nature: "Modest",
    evs: "32 HP / 32 SpA / 2 SpD",
  });
  const evidence = pasteEvidenceTeam("complete-observed", [observed, ...team.slice(1)]);
  const meta = {
    pokemon: "Charizard",
    format: "Doubles",
    regulation: ACTIVE_REGULATION,
    season: "Current",
    retrievedAt: "2026-09-13T10:00:00.000Z",
    stale: false,
    methodology: "marginal-frequency-composite",
    source: { label: "Pokémon Champions Battle Data", url: "https://championsbattledata.com/" },
    presets: [{
      id: "charizard-marginal",
      rank: 1,
      label: "Marginal",
      item: "Focus Sash",
      ability,
      nature: "Timid",
      evs: "2 HP / 32 SpA / 32 Spe",
      moves: legalMoves.slice(0, 4),
      evidence: { item: 70, ability: 80, nature: 60, statPoints: 50, moves: [80, 70, 60, 50] },
    }],
  };

  const result = optimizeTeam(team, [], corpus(), snapshot, { [warRoomMetaKey("Charizard")]: meta }, { pasteEvidence: [evidence] });
  const suggestion = result.sets.find((entry) => entry.setId === team[0].id);
  assert.ok(suggestion);
  assert.equal(suggestion.methodology, "observed-paste");
  assert.equal(suggestion.proposal.item, "Sitrus Berry");
  assert.deepEqual(suggestion.proposal.moves, legalMoves.slice(4, 8));
  assert.equal(suggestion.source.teamId, evidence.id);
  assert.ok(suggestion.changes.every((change) => change.source === "paste"));
});

test("uses a current M-C set before a higher-scored historical set", async () => {
  const snapshot = await readSnapshot();
  const { optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const legalMoves = getLegalMoves(snapshot, "Charizard", "champions");
  const ability = getLegalAbilities(snapshot, "Charizard", "champions")[0];
  assert.ok(legalMoves.length >= 12);
  team[0] = set("Charizard", legalMoves.slice(0, 4), 1, { item: "Leftovers", ability, nature: "Jolly", evs: "2 HP / 32 SpA / 32 Spe" });
  const currentObserved = set("Charizard", legalMoves.slice(4, 8), 1, { item: "Sitrus Berry", ability, nature: "Modest", evs: "32 HP / 32 SpA / 2 SpD" });
  const historicalObserved = set("Charizard", legalMoves.slice(8, 12), 1, { item: "Focus Sash", ability, nature: "Timid", evs: "2 HP / 32 SpA / 32 Spe" });
  const currentEvidence = pasteEvidenceTeam("mc-set", [currentObserved, ...team.slice(1)], { quality: 10 });
  const historicalEvidence = pasteEvidenceTeam("mb-set", [historicalObserved, ...team.slice(1)], {
    formatId: "champions-m-b",
    formatLabel: "Champions M-B",
    regulationWeight: MB_WEIGHT,
    historical: true,
    setEvidenceEligible: true,
    quality: 100,
  });

  const result = optimizeTeam(team, [], corpus(), snapshot, {}, { pasteEvidence: [historicalEvidence, currentEvidence] });
  const suggestion = result.sets.find((entry) => entry.setId === team[0].id);
  assert.ok(suggestion);
  assert.equal(suggestion.source.teamId, "mc-set");
  assert.equal(suggestion.source.historical, false);
  assert.equal(suggestion.source.formatLabel, ACTIVE_LABEL);
  assert.equal(suggestion.proposal.item, "Sitrus Berry");
});

test("uses Battle Data only to patch fields absent from an observed paste", async () => {
  const snapshot = await readSnapshot();
  const { optimizeTeam, warRoomMetaKey } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const moves = getLegalMoves(snapshot, "Charizard", "champions").slice(0, 4);
  const ability = getLegalAbilities(snapshot, "Charizard", "champions")[0];
  team[0] = set("Charizard", moves, 1, { item: "Leftovers", ability, nature: "Jolly", evs: "2 HP / 32 SpA / 32 Spe" });
  const observed = set("Charizard", [...moves].reverse(), 1, { item: "Sitrus Berry", ability, nature: "Modest", evs: "" });
  const evidence = pasteEvidenceTeam("missing-spread", [observed, ...team.slice(1)]);
  const meta = {
    pokemon: "Charizard",
    format: "Doubles",
    regulation: ACTIVE_REGULATION,
    season: "Current",
    retrievedAt: "2026-09-13T10:00:00.000Z",
    stale: false,
    methodology: "marginal-frequency-composite",
    source: { label: "Pokémon Champions Battle Data", url: "https://championsbattledata.com/" },
    presets: [{
      id: "spread-patch",
      rank: 1,
      label: "Spread patch",
      item: "Focus Sash",
      ability,
      nature: "Timid",
      evs: "32 HP / 32 SpA / 2 SpD",
      moves,
      evidence: { item: 70, ability: 80, nature: 60, statPoints: 44, moves: [80, 70, 60, 50] },
    }],
  };

  const result = optimizeTeam(team, [], corpus(), snapshot, { [warRoomMetaKey("Charizard")]: meta }, { pasteEvidence: [evidence] });
  const suggestion = result.sets.find((entry) => entry.setId === team[0].id);
  assert.ok(suggestion);
  assert.equal(suggestion.methodology, "observed-paste-patched");
  assert.equal(suggestion.proposal.item, "Sitrus Berry", "an observed field must not be replaced by the marginal item");
  assert.equal(suggestion.proposal.evs, "32 HP / 32 SpA / 2 SpD");
  assert.deepEqual(suggestion.patchedFields, ["statPoints"]);
  assert.equal(suggestion.changes.find((change) => change.key === "statPoints").source, "battle-data");
  assert.equal(suggestion.changes.find((change) => change.key === "item").source, "paste");
});

test("rejects a fast Trick Room setter even when its paste has higher source quality", async () => {
  const snapshot = await readSnapshot();
  const { optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const legalMoves = getLegalMoves(snapshot, "Gardevoir", "champions");
  const wanted = ["Dazzling Gleam", "Psychic", "Trick Room", "Protect"];
  assert.ok(wanted.every((move) => legalMoves.includes(move)));
  const ability = getLegalAbilities(snapshot, "Gardevoir", "champions")[0];
  team[0] = set("Gardevoir", wanted, 1, { item: "Leftovers", ability, nature: "Modest", evs: "32 HP / 32 SpA / 2 SpD" });
  const fast = set("Gardevoir", wanted, 1, { item: "Focus Sash", ability, nature: "Timid", evs: "2 HP / 32 SpA / 32 Spe" });
  const slow = set("Gardevoir", wanted, 1, { item: "Sitrus Berry", ability, nature: "Quiet", evs: "32 HP / 32 SpA / 2 SpD" });
  const fastEvidence = pasteEvidenceTeam("fast-tr", [fast, ...team.slice(1)], { source: "tournament", sourceTier: "tournament", sourceLabel: "Champion", quality: 100 });
  const slowEvidence = pasteEvidenceTeam("slow-tr", [slow, ...team.slice(1)], { sourceTier: "collection", sourceLabel: "Colección", quality: 65 });

  const result = optimizeTeam(team, [], corpus(), snapshot, {}, { pasteEvidence: [fastEvidence, slowEvidence] });
  const suggestion = result.sets.find((entry) => entry.setId === team[0].id);
  assert.ok(suggestion);
  assert.equal(suggestion.source.teamId, "slow-tr");
  assert.equal(suggestion.proposal.nature, "Quiet");
  assert.doesNotMatch(suggestion.proposal.evs, /Spe/);
});

test("rejects Grassy Seed without a terrain activator when applying a partner", async () => {
  const snapshot = await readSnapshot();
  const { buildWarRoomMemberReplacement } = await vite.ssrLoadModule("/lib/war-room.ts");
  const team = ownTeam();
  const sneaslerMoves = ["Close Combat", "Dire Claw", "Protect", "Fake Out"];
  const bad = set("Sneasler", sneaslerMoves, 1, { item: "Grassy Seed", ability: "Unburden", nature: "Jolly", evs: "2 HP / 32 Atk / 32 Spe" });
  const good = set("Sneasler", sneaslerMoves, 1, { item: "Focus Sash", ability: "Unburden", nature: "Jolly", evs: "2 HP / 32 Atk / 32 Spe" });
  const badEvidence = pasteEvidenceTeam("seed-no-terrain", [bad, ...team.slice(1)], { source: "tournament", sourceTier: "tournament", quality: 100 });
  const goodEvidence = pasteEvidenceTeam("sash-viable", [good, ...team.slice(1)], { sourceTier: "collection", quality: 65 });
  const suggestion = {
    species: "Sneasler",
    observedAs: "Sneasler",
    isMega: false,
    score: 80,
    appearancesWithCore: 2,
    sampleSize: 2,
    usageRate: 100,
    replaces: team[0].species,
    replacesSetId: team[0].id,
    patchedTypes: [],
    evidenceMode: "core",
    reasons: [],
  };

  const result = buildWarRoomMemberReplacement(team, suggestion, snapshot, [], [badEvidence, goodEvidence]);
  const replacement = result.pokemon.find((pokemon) => pokemon.id === suggestion.replacesSetId);
  assert.equal(result.setSource, "observed-paste");
  assert.equal(result.evidenceTeamId, "sash-viable");
  assert.equal(replacement.item, "Focus Sash");
  assert.notEqual(replacement.item, "Grassy Seed");
});

test("reserves legal Mega partner cards according to the Megas already configured on the team", async () => {
  const snapshot = await readSnapshot();
  const { groupWarRoomMemberSuggestions, optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const partnerCorpus = [
    corpusTeam("mega-a", ["Rillaboom", "Incineroar", "Salamence-Mega", "Golisopod-Mega", "Sneasler", "Pelipper"]),
    corpusTeam("mega-b", ["Rillaboom", "Incineroar", "Mawile-Mega", "Venusaur-Mega", "Basculegion", "Indeedee-F"]),
    corpusTeam("mega-c", ["Rillaboom", "Incineroar", "Metagross-Mega", "Blastoise-Mega", "Sneasler", "Basculegion"]),
    corpusTeam("mega-d", ["Rillaboom", "Incineroar", "Salamence-Mega", "Mawile-Mega", "Pelipper", "Basculegion"]),
  ];
  const locks = (team) => [team[1].id, team[2].id];

  const noMegas = ownTeam();
  const noMegaResult = optimizeTeam(noMegas, locks(noMegas), partnerCorpus, snapshot);
  assert.deepEqual(noMegaResult.megaPolicy, { configured: 0, maximum: 2, recommendationSlots: 2 });
  assert.equal(groupWarRoomMemberSuggestions(noMegaResult.members).filter((group) => group[0].isMega).length, 2);

  const oneMega = ownTeam();
  oneMega[0].item = "Charizardite X";
  const oneMegaResult = optimizeTeam(oneMega, locks(oneMega), partnerCorpus, snapshot);
  assert.deepEqual(oneMegaResult.megaPolicy, { configured: 1, maximum: 2, recommendationSlots: 1 });
  assert.equal(groupWarRoomMemberSuggestions(oneMegaResult.members).filter((group) => group[0].isMega).length, 1);

  const twoMegas = ownTeam();
  twoMegas[0].item = "Charizardite X";
  twoMegas[4].item = "Garchompite Z";
  const twoMegaResult = optimizeTeam(twoMegas, locks(twoMegas), partnerCorpus, snapshot);
  assert.deepEqual(twoMegaResult.megaPolicy, { configured: 2, maximum: 2, recommendationSlots: 0 });
  assert.ok(twoMegaResult.members.length > 0);
  assert.ok(twoMegaResult.members.every((member) => !member.isMega));
  assert.match(twoMegaResult.notes.join(" "), /limita las alternativas Mega a dos/i);
});

test("offers Mega-capable species even when the comparable roster lists only their base forms", async () => {
  const snapshot = await readSnapshot();
  const { applyWarRoomMemberSuggestion, groupWarRoomMemberSuggestions, optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const own = ownTeam();
  const current = new Set(own.map((pokemon) => pokemon.species));
  const megaBases = new Set(snapshot.formats.champions
    .map((id) => snapshot.species[id]?.name)
    .filter((name) => name?.includes("-Mega"))
    .map((name) => name.split("-Mega")[0]));
  const ordinary = [...new Set(snapshot.formats.champions
    .map((id) => snapshot.species[id]?.name)
    .filter((name) => name && !name.includes("-Mega") && !current.has(name) && !megaBases.has(name)))].slice(0, 18);
  assert.equal(ordinary.length, 18);
  const partnerCorpus = [
    ...Array.from({ length: 4 }, (_, index) => corpusTeam(`ordinary-${index}`, ["Rillaboom", ...ordinary.slice(index * 5, index * 5 + 5)])),
    corpusTeam("base-megas", ["Rillaboom", "Salamence", "Mawile", ...ordinary.slice(0, 3)]),
  ];
  const groups = groupWarRoomMemberSuggestions(optimizeTeam(own, [own[1].id], partnerCorpus, snapshot).members);
  assert.equal(groups.length, 12);
  assert.deepEqual(groups.filter((group) => group[0].isMega).map((group) => group[0].species).sort(), ["Mawile", "Salamence"]);
  assert.ok(groups.filter((group) => group[0].isMega).every((group) => group[0].observedAs.includes("-Mega")));
  assert.ok(groups.filter((group) => group[0].isMega).every((group) => group[0].reasons.join(" ").includes("no necesariamente a esta forma Mega")));
  const mega = groups.find((group) => group[0].isMega)[0];
  const replacement = applyWarRoomMemberSuggestion(own, mega, snapshot).find((pokemon) => pokemon.id === mega.replacesSetId);
  assert.equal(replacement?.species, mega.species);
  assert.equal(replacement?.mechanics.megaEvolution, true);
  assert.ok(replacement?.item);
});

test("a normal partner card cannot add a third Mega from an observed paste", async () => {
  const snapshot = await readSnapshot();
  const { buildWarRoomMemberReplacement, optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  team[0].item = "Charizardite X";
  team[4].item = "Garchompite Z";
  const suggestion = optimizeTeam(team, [team[1].id], [corpusTeam("mawile", ["Rillaboom", "Mawile", "Pelipper", "Whimsicott", "Sneasler", "Gholdengo"])], snapshot)
    .members.find((member) => member.species === "Mawile" && member.replacesSetId === team[5].id);
  assert.ok(suggestion);
  assert.equal(suggestion.isMega, false);
  const observed = set("Mawile", getLegalMoves(snapshot, "Mawile", "champions").slice(0, 4), 6, {
    item: "Mawilite",
    ability: getLegalAbilities(snapshot, "Mawile", "champions")[0],
    nature: "Adamant",
    evs: "32 HP / 32 Atk / 2 SpD",
  });
  const result = buildWarRoomMemberReplacement(team, suggestion, snapshot, [], [pasteEvidenceTeam("mega-paste", [observed, ...team.slice(0, 5)])]);
  const replacement = result.pokemon.find((pokemon) => pokemon.id === team[5].id);
  assert.equal(replacement?.species, "Mawile");
  assert.notEqual(replacement?.item, "Mawilite");
  assert.equal(optimizeTeam(result.pokemon, [team[1].id], [], snapshot).megaPolicy.configured, 2);
});

test("uses historical partner relationships only after the current-regulation legality gate", async () => {
  const snapshot = await readSnapshot();
  const { groupWarRoomMemberSuggestions, optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { isSpeciesAvailable } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const legalPartners = ["Blaziken", "Typhlosion-Hisui", "Sinistcha", "Whimsicott"];
  const illegalId = snapshot.formats.gen9.find((id) => !snapshot.formats.champions.includes(id) && snapshot.species[id]);
  const illegalSpecies = snapshot.species[illegalId]?.name;
  assert.equal(legalPartners.length, 4);
  assert.ok(illegalSpecies);
  const historical = historicalCorpusTeam("old-core", [team[1].species, illegalSpecies, ...legalPartners]);

  const result = optimizeTeam(team, [team[1].id], [], snapshot, {}, { historicalCorpus: [historical] });
  assert.equal(groupWarRoomMemberSuggestions(result.members).length, 4, "only legal species should occupy the visible cards");
  assert.equal(result.members.length, 20, "each of the four species can replace the five unlocked members");
  const perSlot = result.members.reduce((counts, member) => counts.set(member.replacesSetId, (counts.get(member.replacesSetId) ?? 0) + 1), new Map());
  assert.deepEqual([...perSlot.values()], [4, 4, 4, 4, 4]);
  assert.equal(result.members.some((member) => member.species === illegalSpecies), false);
  assert.ok(result.members.every((member) => member.evidenceMode === "historical"));
  assert.ok(result.members.every((member) => member.evidenceRegulations.includes("M-B")));
  assert.ok(result.members.every((member) => isSpeciesAvailable(snapshot, member.species, "champions")));
});

test("allows all six identities to be locked", async () => {
  const snapshot = await readSnapshot();
  const { createWarRoomPokemonLocks, MAX_WAR_ROOM_LOCKED_IDENTITIES, optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const team = ownTeam();
  const requestedLocks = Object.fromEntries(team.map((pokemon) => [pokemon.id, createWarRoomPokemonLocks(true)]));
  const result = optimizeTeam(team, requestedLocks, corpus(), snapshot);

  assert.equal(MAX_WAR_ROOM_LOCKED_IDENTITIES, 6);
  assert.deepEqual(result.lockedSpecies, team.map((pokemon) => pokemon.species));
  assert.ok(result.locks.every((summary) => summary.fields.some((field) => field.key === "identity")));
  assert.equal(result.members.length, 0);
});

test("offers twelve distinct partners with every eligible replacement target and consumes the previous batch", async () => {
  const snapshot = await readSnapshot();
  const {
    MAX_WAR_ROOM_MEMBER_SUGGESTIONS,
    applyWarRoomMemberSuggestion,
    groupWarRoomMemberSuggestions,
    optimizeTeam,
  } = await vite.ssrLoadModule("/lib/war-room.ts");
  const team = ownTeam();
  const current = new Set(team.map((pokemon) => pokemon.species.toLowerCase()));
  const candidates = [...new Set(snapshot.formats.champions
    .map((id) => snapshot.species[id]?.name)
    .filter((name) => name && !name.includes("-Mega") && !current.has(name.toLowerCase())))]
    .slice(0, 36);
  assert.equal(candidates.length, 36);
  const partnerCorpus = Array.from({ length: 8 }, (_, index) => corpusTeam(
    `large-${index}`,
    ["Rillaboom", ...candidates.slice(index * 5, index * 5 + 5)],
  ));
  const first = optimizeTeam(team, [team[1].id], partnerCorpus, snapshot);

  assert.equal(MAX_WAR_ROOM_MEMBER_SUGGESTIONS, 12);
  assert.equal(groupWarRoomMemberSuggestions(first.members).length, 12);
  assert.equal(first.members.length, 60);
  const firstPerSlot = first.members.reduce((counts, member) => counts.set(member.replacesSetId, (counts.get(member.replacesSetId) ?? 0) + 1), new Map());
  assert.deepEqual([...firstPerSlot.values()], [12, 12, 12, 12, 12]);
  assert.equal(firstPerSlot.has(team[1].id), false);

  const grouped = groupWarRoomMemberSuggestions(first.members);
  assert.equal(grouped.length, new Set(first.members.map((member) => member.species)).size);
  assert.equal(grouped.flat().length, first.members.length);
  const shared = grouped.find((options) => options.length > 1);
  assert.ok(shared);
  const selected = shared[1];
  const otherTarget = shared[0].replacesSetId;
  assert.notEqual(selected.replacesSetId, otherTarget);
  const replaced = applyWarRoomMemberSuggestion(team, selected, snapshot);
  assert.equal(replaced.find((pokemon) => pokemon.id === selected.replacesSetId)?.species, selected.species);
  assert.equal(replaced.find((pokemon) => pokemon.id === otherTarget)?.species, team.find((pokemon) => pokemon.id === otherTarget)?.species);

  const previousBatch = [...new Set(first.members.map((member) => member.species))];
  const next = optimizeTeam(team, [team[1].id], partnerCorpus, snapshot, {}, { excludedMemberSpecies: previousBatch });
  assert.equal(groupWarRoomMemberSuggestions(next.members).length, 12);
  assert.equal(next.members.length, 60);
  const nextPerSlot = next.members.reduce((counts, member) => counts.set(member.replacesSetId, (counts.get(member.replacesSetId) ?? 0) + 1), new Map());
  assert.deepEqual([...nextPerSlot.values()], [12, 12, 12, 12, 12]);
  assert.ok(next.members.every((member) => !previousBatch.includes(member.species)));
});

test("expands beyond an exhausted exact-core sample without repeating the twelve-card batch", async () => {
  const snapshot = await readSnapshot();
  const { groupWarRoomMemberSuggestions, optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const team = ownTeam();
  const current = new Set(team.map((pokemon) => pokemon.species.toLowerCase()));
  const candidates = [...new Set(snapshot.formats.champions
    .map((id) => snapshot.species[id]?.name)
    .filter((name) => name && !name.includes("-Mega") && !current.has(name.toLowerCase())))]
    .slice(0, 36);
  assert.equal(candidates.length, 36);
  const partnerCorpus = [
    corpusTeam("exact-small", ["Rillaboom", ...candidates.slice(0, 2)]),
    ...Array.from({ length: 5 }, (_, index) => corpusTeam(
      `expanded-${index}`,
      candidates.slice(2 + index * 6, 8 + index * 6),
    )),
  ];

  const first = optimizeTeam(team, [team[1].id], partnerCorpus, snapshot);
  assert.equal(groupWarRoomMemberSuggestions(first.members).length, 12);
  assert.ok(first.members.some((member) => member.evidenceMode === "core"));
  assert.ok(first.members.some((member) => member.evidenceMode === "expanded"));

  const previousBatch = [...new Set(first.members.map((member) => member.species))];
  const second = optimizeTeam(team, [team[1].id], partnerCorpus, snapshot, {}, { excludedMemberSpecies: previousBatch });
  assert.equal(groupWarRoomMemberSuggestions(second.members).length, 12);
  assert.ok(second.members.every((member) => member.evidenceMode === "expanded"));
  assert.ok(second.members.every((member) => !previousBatch.includes(member.species)));
});

test("applies a partner to its recommended slot while preserving slot identity and Mega intent", async () => {
  const snapshot = await readSnapshot();
  const { applyWarRoomMemberSuggestion, buildWarRoomMemberReplacement, optimizeTeam } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves, getMoveData, isItemLegal, isMoveLegal } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const partnerCorpus = [
    corpusTeam("partners-a", ["Rillaboom", "Sneasler", "Basculegion", "Pelipper", "Farigiraf", "Salamence-Mega"]),
    corpusTeam("partners-b", ["Rillaboom", "Sneasler", "Basculegion", "Dragonite", "Indeedee-F", "Salamence-Mega"]),
  ];
  const result = optimizeTeam(team, [team[1].id], partnerCorpus, snapshot);
  const suggestion = result.members.find((member) => !member.isMega);
  assert.ok(suggestion);
  const previous = team.find((pokemon) => pokemon.id === suggestion.replacesSetId);
  const changed = applyWarRoomMemberSuggestion(team, suggestion, snapshot);
  const replacement = changed.find((pokemon) => pokemon.id === suggestion.replacesSetId);

  assert.ok(previous);
  assert.ok(replacement);
  assert.equal(replacement.id, previous.id);
  assert.equal(replacement.slot, previous.slot);
  assert.equal(replacement.species, suggestion.species);
  assert.equal(replacement.moves.length, 4);
  assert.ok(replacement.item);
  assert.ok(replacement.ability);
  assert.ok(replacement.nature);
  assert.ok(replacement.evs);
  assert.ok(replacement.moves.every((move) => move.name));
  assert.equal(isItemLegal(snapshot, replacement.item, "champions"), true);
  assert.ok(replacement.moves.every((move) => isMoveLegal(snapshot, replacement.species, move.name, "champions")));
  assert.ok(replacement.moves.filter((move) => getMoveData(snapshot, move.name, "champions")?.category !== "Status").length >= 2);
  assert.notEqual(changed, team);
  assert.equal(team.find((pokemon) => pokemon.id === suggestion.replacesSetId)?.species, previous.species);

  const recalculated = optimizeTeam(changed, [team[1].id], partnerCorpus, snapshot);
  assert.equal(recalculated.members.some((member) => member.species === suggestion.species), false);

  const metaMoves = getLegalMoves(snapshot, suggestion.species, "champions").slice(0, 4);
  const metaAbility = getLegalAbilities(snapshot, suggestion.species, "champions")[0];
  const metaApplication = buildWarRoomMemberReplacement(team, suggestion, snapshot, [{
    id: "meta-1",
    rank: 1,
    label: "Meta popular",
    item: "Leftovers",
    ability: metaAbility,
    nature: "Jolly",
    evs: "2 HP / 32 Atk / 32 Spe",
    moves: metaMoves,
    evidence: { item: 50, ability: 50, nature: 50, statPoints: 50, moves: [50, 50, 50, 50] },
  }]);
  assert.equal(metaApplication.setSource, "battle-data-fallback");
  assert.equal(metaApplication.presetId, "meta-1");
  assert.deepEqual(metaApplication.pokemon.find((pokemon) => pokemon.id === suggestion.replacesSetId).moves.map((move) => move.name), metaMoves);

  const megaSuggestion = {
    species: "Salamence",
    observedAs: "Salamence-Mega",
    isMega: true,
    score: 80,
    appearancesWithCore: 2,
    sampleSize: 2,
    usageRate: 100,
    replaces: team[5].species,
    replacesSetId: team[5].id,
    patchedTypes: [],
    evidenceMode: "core",
    reasons: [],
  };
  const megaTeam = applyWarRoomMemberSuggestion(team, megaSuggestion, snapshot);
  assert.equal(megaTeam[5].species, "Salamence");
  assert.equal(megaTeam[5].item, "Salamencite");
  assert.equal(optimizeTeam(megaTeam, [team[1].id], partnerCorpus, snapshot).megaPolicy.configured, 1);
});

test("preserves individual fields and move slots while building a legal set proposal", async () => {
  const snapshot = await readSnapshot();
  const {
    applyWarRoomSetSuggestion,
    createWarRoomPokemonLocks,
    optimizeTeam,
    warRoomMetaKey,
  } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves, isMoveLegal } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const legalMoves = getLegalMoves(snapshot, "Charizard", "champions");
  const legalAbilities = getLegalAbilities(snapshot, "Charizard", "champions");
  assert.ok(legalMoves.length >= 7);
  assert.ok(legalAbilities.length >= 1);

  team[0] = set("Charizard", legalMoves.slice(0, 4), 1, {
    item: "Leftovers",
    ability: legalAbilities[0],
    nature: "Jolly",
    evs: "32 HP / 2 Def / 32 Spe",
  });
  const presetMoves = [legalMoves[0], ...legalMoves.slice(4, 7)];
  const meta = {
    pokemon: "Charizard",
    format: "Doubles",
    regulation: ACTIVE_REGULATION,
    season: "Current",
    retrievedAt: "2026-09-13T10:00:00.000Z",
    stale: false,
    methodology: "marginal-frequency-composite",
    source: { label: "Pokémon Champions Battle Data", url: "https://championsbattledata.com/" },
    presets: [{
      id: "charizard-field-locks",
      rank: 1,
      label: "Meta con restricciones",
      item: "Sitrus Berry",
      ability: legalAbilities.at(-1),
      nature: "Modest",
      evs: "2 HP / 32 SpA / 32 Spe",
      moves: presetMoves,
      evidence: { item: 41, ability: 92, nature: 54, statPoints: 28, moves: [70, 62, 51, 49] },
    }],
  };
  const locks = createWarRoomPokemonLocks(true);
  locks.item = true;
  locks.ability = true;
  locks.nature = true;
  locks.statPoints = true;
  locks.moves = [true, false, false, true];

  const result = optimizeTeam(
    team,
    { [team[0].id]: locks },
    corpus(),
    snapshot,
    { [warRoomMetaKey("Charizard")]: meta },
  );
  const suggestion = result.sets.find((entry) => entry.setId === team[0].id);
  assert.ok(suggestion);
  assert.equal(suggestion.proposal.item, team[0].item);
  assert.equal(suggestion.proposal.ability, team[0].ability);
  assert.equal(suggestion.proposal.nature, team[0].nature);
  assert.equal(suggestion.proposal.evs, team[0].evs);
  assert.equal(suggestion.proposal.moves[0], team[0].moves[0].name);
  assert.equal(suggestion.proposal.moves[3], team[0].moves[3].name);
  assert.equal(new Set(suggestion.proposal.moves.map((move) => move.toLowerCase())).size, 4);
  assert.ok(suggestion.proposal.moves.every((move) => isMoveLegal(snapshot, "Charizard", move, "champions")));
  assert.ok(suggestion.changes.some((change) => change.key === "move-1"));
  assert.ok(suggestion.changes.some((change) => change.key === "move-2"));
  assert.ok(suggestion.changes.every((change) => !["item", "ability", "nature", "statPoints", "move-0", "move-3"].includes(change.key)));
  assert.deepEqual(
    suggestion.preservedFields.map((field) => field.key),
    ["identity", "item", "ability", "nature", "statPoints", "move-0", "move-3"],
  );

  const applied = applyWarRoomSetSuggestion(team, suggestion, snapshot);
  assert.notEqual(applied, team);
  assert.equal(applied[0].item, team[0].item);
  assert.equal(applied[0].ability, team[0].ability);
  assert.equal(applied[0].nature, team[0].nature);
  assert.equal(applied[0].evs, team[0].evs);
  assert.equal(applied[0].moves[0].name, team[0].moves[0].name);
  assert.equal(applied[0].moves[1].name, suggestion.proposal.moves[1]);
  assert.equal(applied[0].moves[2].name, suggestion.proposal.moves[2]);
  assert.equal(applied[0].moves[3].name, team[0].moves[3].name);
  assert.deepEqual(team[0].moves.map((move) => move.name), legalMoves.slice(0, 4));
});

test("does not emit an empty proposal when every set field is locked", async () => {
  const snapshot = await readSnapshot();
  const {
    createWarRoomPokemonLocks,
    optimizeTeam,
    warRoomMetaKey,
  } = await vite.ssrLoadModule("/lib/war-room.ts");
  const { getLegalAbilities, getLegalMoves } = await vite.ssrLoadModule("/lib/showdown-data.ts");
  const team = ownTeam();
  const legalMoves = getLegalMoves(snapshot, "Charizard", "champions").slice(0, 4);
  const ability = getLegalAbilities(snapshot, "Charizard", "champions")[0];
  team[0] = set("Charizard", legalMoves, 1, { item: "Leftovers", ability });
  const meta = {
    pokemon: "Charizard",
    format: "Doubles",
    regulation: ACTIVE_REGULATION,
    season: "Current",
    retrievedAt: "2026-09-13T10:00:00.000Z",
    stale: false,
    methodology: "marginal-frequency-composite",
    source: { label: "Pokémon Champions Battle Data", url: "https://championsbattledata.com/" },
    presets: [{
      id: "charizard-fully-locked",
      rank: 1,
      label: "Meta 1",
      item: "Sitrus Berry",
      ability,
      nature: "Modest",
      evs: "2 HP / 32 SpA / 32 Spe",
      moves: [...legalMoves].reverse(),
      evidence: { item: 41, ability: 92, nature: 54, statPoints: 28, moves: [70, 62, 51, 49] },
    }],
  };
  const locks = createWarRoomPokemonLocks(true);
  locks.item = true;
  locks.ability = true;
  locks.nature = true;
  locks.statPoints = true;
  locks.moves = [true, true, true, true];

  const result = optimizeTeam(
    team,
    { [team[0].id]: locks },
    corpus(),
    snapshot,
    { [warRoomMetaKey("Charizard")]: meta },
  );

  assert.equal(result.sets.some((entry) => entry.setId === team[0].id), false);
  const summary = result.locks.find((entry) => entry.setId === team[0].id);
  assert.equal(summary?.fullyLocked, true);
  assert.equal(summary?.fields.length, 9);
});

test("exposes War Room as a top-level dashboard section, separate from Scouting", async () => {
  const [dashboard, warRoom, builder, optimizer] = await Promise.all([
    readFile(new URL("../app/vgc-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/vgc/war-room.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/vgc/team-builder.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/vgc/team-builder-optimizer.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(dashboard, /<TabsTrigger value="war-room"/);
  assert.match(dashboard, /<TabsContent value="war-room" forceMount/);
  assert.match(dashboard, /<WarRoom key=\{warRoomTeam/);
  assert.match(dashboard, /groups=\{storedGroups\} initialTeam=\{warRoomTeam\?\.team\}/);
  assert.doesNotMatch(dashboard, /<WarRoom[^>]+onBuildDraft=/);
  assert.match(dashboard, /function openInWarRoom\(team: TeamVersion\)/);
  assert.match(dashboard, /Enviar a War Room/);
  assert.match(dashboard, /onOpenWarRoom=\{openInWarRoom\}/);
  assert.match(builder, /function openWarRoom\(\)/);
  assert.match(builder, /onOpenWarRoom\(\{/);
  assert.match(builder, /Enviar a War Room/);
  assert.match(dashboard, /<ScoutingView /);
  assert.match(warRoom, /Auditar mi Team/);
  assert.match(warRoom, /Preparar un matchup/);
  assert.doesNotMatch(warRoom, /Optimizar o construir/);
  assert.match(builder, /<TeamBuilderOptimizer/);
  assert.match(builder, /onPokemonChange=\{applyOptimizedPokemon\}/);
  assert.match(warRoom, /Mis pastes/);
  assert.match(optimizer, /Bloqueos por Pokémon/);
  assert.match(optimizer, /Movimiento 4/);
  assert.match(optimizer, /Preservado por tus bloqueos/);
  assert.match(optimizer, /Aplicar cambios al borrador/);
  assert.match(optimizer, /dos Megas por Team/);
  assert.match(optimizer, /member\.isMega/);
  assert.match(optimizer, /MAX_WAR_ROOM_LOCKED_IDENTITIES/);
  assert.match(optimizer, /MAX_WAR_ROOM_MEMBER_SUGGESTIONS/);
  assert.match(optimizer, /permite proteger los seis miembros del Team/);
  assert.match(optimizer, /Elegir y recalcular/);
  assert.match(optimizer, /buildWarRoomMemberReplacement/);
  assert.match(optimizer, /api\/opponent-meta/);
  assert.match(optimizer, /api\/war-room\/paste-evidence/);
  assert.match(optimizer, /Busca primero sets completos en pastes comparables/);
  assert.match(optimizer, /Battle Data solo rellena campos ausentes/);
  assert.match(optimizer, /Paste observado/);
  assert.match(optimizer, /Armando set viable/);
  assert.match(optimizer, /Corpus ampliado/);
  assert.match(optimizer, /Encaje \{member\.score\}\/100/);
  assert.match(optimizer, /coaparición en .*relación histórica ponderada.*frecuencia general en/);
  assert.match(optimizer, /La legalidad de .* se valida antes de mostrar cada tarjeta/);
  assert.match(optimizer, /Histórico ·/);
  assert.match(optimizer, /historicalCorpus: resources\.corpus\.historicalTeams/);
  assert.match(optimizer, /applyWarRoomSetSuggestion/);
  assert.match(optimizer, /kind: "set"/);
  assert.match(optimizer, /function undoOptimizationChange\(setId: string\)/);
  assert.match(optimizer, /Deshacer cambio de/);
  assert.match(optimizer, /Deshacer ajustes de/);
  assert.match(optimizer, /excludedMemberSpecies: optimization\.members\.map/);
  assert.match(builder, /serializeShowdownPaste/);
});


test("Featured metadata prioritizes equally relevant paste evidence without duplicating teams", async () => {
  const { selectWarRoomPasteEvidenceCandidates } = await vite.ssrLoadModule("/lib/war-room-paste-evidence.ts");
  const roster = ["Charizard", "Rillaboom", "Pelipper", "Amoonguss", "Incineroar", "Garchomp"];
  const regular=corpusTeam("a-regular",roster,{pokepasteUrl:"https://pokepast.es/1111111111111111"});
  const featured=corpusTeam("z-featured",roster,{featured:true,pokepasteUrl:"https://pokepast.es/2222222222222222"});
  const selected=selectWarRoomPasteEvidenceCandidates(["Charizard"],["Charizard"],["Pelipper"],[regular,featured],2);
  assert.equal(selected.length,2);
  assert.equal(selected[0].id,"z-featured");
  assert.equal(selected[0].featured,true);
});

test("slot lock protects identity and every set field, with partial state and full release", async () => {
  const { createWarRoomPokemonLocks, pokemonLockState, togglePokemonFullLock } = await vite.ssrLoadModule("/lib/war-room.ts");
  const unlocked = createWarRoomPokemonLocks();
  const identityOnly = createWarRoomPokemonLocks(true);
  const setOnly = { ...togglePokemonFullLock(unlocked), identity: false };
  const full = togglePokemonFullLock(unlocked);
  assert.equal(pokemonLockState(undefined), "none");
  assert.equal(pokemonLockState(unlocked), "none");
  assert.equal(pokemonLockState(identityOnly), "partial");
  assert.equal(pokemonLockState(setOnly), "partial");
  assert.equal(pokemonLockState(full), "full");
  assert.deepEqual(full, { identity: true, item: true, ability: true, nature: true, statPoints: true, moves: [true, true, true, true] });
  assert.deepEqual(togglePokemonFullLock(identityOnly), full);
  assert.deepEqual(togglePokemonFullLock(setOnly), full);
  assert.deepEqual(togglePokemonFullLock(full), unlocked);
});


test("matchup rival picker shares Scouting core identity, AND filters and accessible results", async () => {
  const view = await readFile(new URL("../components/vgc/war-room.tsx", import.meta.url), "utf8");
  const picker = view.slice(view.indexOf("function RivalPicker("), view.indexOf("function PlanPokemon("));
  assert.ok(picker.includes("items={pokemonOptions} multiple value={core}"));
  assert.ok(picker.includes("normalizePokemonSearch(getVgcPastesScoutingSpeciesIdentity(name))"));
  assert.ok(picker.includes("normalizeVgcPastesScoutingSpeciesFilters(core).map(normalizePokemonSearch)"));
  assert.ok(picker.includes("coreKeys.every((key) => species.has(key))"));
  assert.ok(picker.includes("selectedValue.length >= MAX_VGCPASTES_POKEMON_FILTERS"));
  assert.ok(picker.includes("team.playerName") && picker.includes("team.tournament"));
  assert.ok(picker.includes("matching.slice(0, limit)") && picker.includes("setLimit((value) => value + 12)"));
  assert.ok(view.includes("core={rivalCore} onCoreChange={setRivalCore}"));
  const { getVgcPastesScoutingSpeciesIdentity, normalizeVgcPastesScoutingSpeciesFilters } =
    await vite.ssrLoadModule("/lib/vgcpastes-scouting-search.ts");
  const { normalizePokemonSearch, MAX_VGCPASTES_POKEMON_FILTERS } =
    await vite.ssrLoadModule("/lib/vgcpastes-scouting.ts");
  const teams = [["Charizard-Mega-Y", "Incineroar"], ["Charizard", "Garchomp"], ["Incineroar", "Garchomp"]];
  const keys = normalizeVgcPastesScoutingSpeciesFilters(["Charizard", "Incineroar"]).map(normalizePokemonSearch);
  const results = teams.filter((team) => {
    const species = new Set(team.map((name) => normalizePokemonSearch(getVgcPastesScoutingSpeciesIdentity(name))));
    return keys.every((key) => species.has(key));
  });
  assert.deepEqual(results, [teams[0]]);
  assert.deepEqual(normalizeVgcPastesScoutingSpeciesFilters(["Charizard-Mega-X", "Charizard-Mega-Y"]), ["Charizard"]);
  assert.equal(normalizeVgcPastesScoutingSpeciesFilters(["A", "B", "C", "D", "E", "F", "G"]).length, MAX_VGCPASTES_POKEMON_FILTERS);
});
