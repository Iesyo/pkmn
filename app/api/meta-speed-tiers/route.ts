import { getDatabase } from "@/db/raw";
import { CHAMPIONS_REGULATION } from "@/lib/champions-regulation.mjs";
import { loadVgcPastesFormat } from "@/lib/vgcpastes-scouting-server";
import { currentWarRoomSeason, warRoomReadiness } from "@/lib/war-room-current.mjs";
import { buildSpeedDistributions, observationsFromPaste, META_SPEED_TTL, META_SPEED_INDEX_VERSION, type MetaSpeedIndex, type SpeedObservation } from "@/lib/meta-speed-tiers";

export const dynamic = "force-dynamic";
const BATCH = 12;
const MAX_BYTES = 64 * 1024;
const MAX_STATE_BYTES = 1_900_000;
type Cache = {
  index: MetaSpeedIndex;
  urls: string[];
  entries: Record<string, SpeedObservation[] | null>;
};
const KEY = `meta_speed_v${META_SPEED_INDEX_VERSION}_${CHAMPIONS_REGULATION}`;
let inFlight: Promise<MetaSpeedIndex> | null = null;
let memory: Cache | null = null;

async function readCache(): Promise<Cache | null> {
  if (memory) return memory;
  const db = await getDatabase();
  const row = await db.prepare("SELECT value FROM app_settings WHERE key = ?").bind(KEY).first<{ value: string }>();
  if (!row?.value) return null;
  const value = JSON.parse(row.value) as Cache;
  if (value.index?.version !== META_SPEED_INDEX_VERSION || value.index.regulation !== CHAMPIONS_REGULATION || !Array.isArray(value.urls) || !value.entries) return null;
  return memory = value;
}

async function saveCache(cache: Cache) {
  const encoded = JSON.stringify(cache);
  if (new TextEncoder().encode(encoded).byteLength > MAX_STATE_BYTES) throw new Error("El índice de velocidades supera el límite de almacenamiento.");
  const db = await getDatabase();
  await db.prepare(`INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`).bind(KEY, encoded).run();
  memory = cache;
}

async function readPaste(url: string): Promise<SpeedObservation[]> {
  // Only canonical URLs supplied by the existing VGCPastes parser.
  if (!/^https:\/\/pokepast\.es\/[a-z0-9]+$/i.test(url)) throw new Error("URL de paste no válida");
  const response = await fetch(url + "/raw", {
    headers: { accept: "text/plain" }, redirect: "manual", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Paste no disponible");
  const length = Number(response.headers.get("content-length"));
  if (length > MAX_BYTES) throw new Error("Paste demasiado grande");
  const raw = await response.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BYTES) throw new Error("Paste demasiado grande");
  return observationsFromPaste(raw);
}

async function advance(force: boolean, reuseSource = false): Promise<MetaSpeedIndex> {
  const season = currentWarRoomSeason();
  if (!season || !warRoomReadiness(season).catalogReady) throw new Error("No hay regulación Champions vigente validada.");
  const now = Date.now();
  let cached = await readCache();
  // Work on a new snapshot; never mutate the last successfully persisted index.
  let state = cached;
  if (!state || force || state.index.expiresAt <= now) {
    try {
      const source = await loadVgcPastesFormat(season.formatId, { force: force && !reuseSource });
      const urls = [...new Set(source.teams.filter(t => t.hasEvs && t.pokepasteUrl).map(t => t.pokepasteUrl))];
      const entries: Cache["entries"] = {};
      for (const url of urls) {
        const previous = state?.entries[url];
        // PokéPaste URLs are immutable; retry only failures, not successful pastes.
        if (previous != null) entries[url] = previous;
      }
      state = {
        urls, entries,
        index: { version: META_SPEED_INDEX_VERSION, regulation: season.regulation, fetchedAt: source.fetchedAt, expiresAt: now + META_SPEED_TTL,
          eligible: urls.length, processed: 0, failed: 0, usable: 0, distributions: [], warning: "" },
      };
    } catch (error) {
      if (!cached) throw error;
      const stale = { ...cached, index: { ...cached.index, expiresAt: now + META_SPEED_TTL, warning: "VGCPastes no disponible; se conserva el último índice." } };
      await saveCache(stale);
      return stale.index;
    }
  }
  const pending = state.urls.filter(url => !(url in state.entries));
  if (!pending.length && state === cached) return state.index;
  const entries = { ...state.entries };
  const batch = pending.slice(0, BATCH);
  // Small batches avoid request limits and persist progress between reloads.
  for (let i = 0; i < batch.length; i += 4) {
    await Promise.all(batch.slice(i, i + 4).map(async url => {
      try { entries[url] = await readPaste(url); }
      catch { entries[url] = null; }
    }));
  }
  const values = Object.values(entries);
  const index: MetaSpeedIndex = {
    ...state.index, processed: values.length, failed: values.filter(v => v === null).length,
    usable: values.filter(v => v && v.length).length,
    distributions: buildSpeedDistributions(values.flatMap(v => v ?? [])),
  };
  await saveCache({ ...state, entries, index });
  return index;
}

async function respond(force: boolean, reuseSource = false) {
  try {
    if (!inFlight) {
      inFlight = advance(force, reuseSource);
      void inFlight.then(() => { inFlight = null; }, () => { inFlight = null; });
    }
    return Response.json(await inFlight, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Meta speed index", error);
    return Response.json({ error: error instanceof Error ? error.message : "No se pudo cargar el índice." }, { status: 502 });
  }
}

export async function GET() { return respond(false); }
export async function POST(request: Request) {
  return respond(true, new URL(request.url).searchParams.get("reuseSource") === "1");
}
