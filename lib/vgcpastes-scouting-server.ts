import {
  buildVgcPastesCsvUrl,
  VGCPASTES_FORMATS,
  getVgcPastesFormat,
  parseVgcPastesTeams,
  parseVgcPastesFeatured,
  mergeVgcPastesFeatured,
  VgcPastesHeaderError,
  type VgcPastesFormat,
  type VgcPastesTeam,
} from "@/lib/vgcpastes-scouting";

const SOURCE_TIMEOUT_MS = 12_000;
const MAX_CSV_BYTES = 4 * 1024 * 1024;
export const VGCPASTES_SOURCE_CACHE_TTL_MS = 12 * 60 * 60 * 1_000;

type FormatCacheEntry = {
  format: VgcPastesFormat;
  teams: VgcPastesTeam[];
  featuredAvailable: boolean;
  fetchedAt: string;
  expiresAt: number;
};

const cache = new Map<string, FormatCacheEntry>();
let discoveryCache: { formats: VgcPastesFormat[]; expiresAt: number } | null = null;
let discoveryInFlight: Promise<{ formats: VgcPastesFormat[]; probed: string[] }> | null = null;

async function readBoundedCsv(response: Response) {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_CSV_BYTES) {
    throw new Error("VGCPastes devolvió un archivo demasiado grande");
  }
  const csv = await response.text();
  if (new TextEncoder().encode(csv).byteLength > MAX_CSV_BYTES) {
    throw new Error("VGCPastes devolvió un archivo demasiado grande");
  }
  return csv;
}

export function clearVgcPastesScoutingCache() {
  cache.clear();
  discoveryCache = null;
  discoveryInFlight = null;
}

export async function loadVgcPastesFormat(
  formatId: string,
  options: {
    force?: boolean;
    now?: number;
    fetcher?: typeof fetch;
  } = {},
) {
  const format = getVgcPastesFormat(formatId);
  if (!format) throw new Error("Formato de VGCPastes no soportado");

  const now = options.now ?? Date.now();
  const cached = cache.get(format.id);
  if (!options.force && cached && cached.expiresAt > now) return cached;

  // Tests with an injected fetcher stay deterministic and do not use D1.
  const persistent = !options.fetcher && options.now === undefined;
  if (persistent && !options.force) {
    try {
      const {readMetaCatalog}=await import("@/db/meta-corpus");
      const stored=await readMetaCatalog(format.id);
      if (stored && Date.parse(stored.fetchedAt)+VGCPASTES_SOURCE_CACHE_TTL_MS>now) {
        const entry={...stored,expiresAt:Date.parse(stored.fetchedAt)+VGCPASTES_SOURCE_CACHE_TTL_MS};
        cache.set(format.id,entry);
        return entry;
      }
    } catch (error) { console.warn("Meta corpus catalogue read",error); }
  }
  const fetcher = options.fetcher ?? fetch;
  const fetchSheet = async (featured = false, byTitle = false) => {
    const response = await fetcher(buildVgcPastesCsvUrl(byTitle ? {...format,gid:""} : format, featured), {
      headers: { accept: "text/csv,text/plain;q=0.9,*/*;q=0.1" },
      redirect: "manual",
      signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new Error("VGCPastes intentó redirigir la fuente pública");
    }
    if ((featured || !format.gid || byTitle) && [400, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error(`VGCPastes respondió ${response.status}`);
    const csv = await readBoundedCsv(response);
    if ((featured || !format.gid || byTitle) && /(?:sheet (?:not found|does not exist)|no sheet with|unknown sheet|invalid sheet)/i.test(csv.slice(0, 2000))) return null;
    return csv;
  };
  const letter = /^champions-m-([a-z])$/.exec(format.id)?.[1]?.toUpperCase();
  // The first Champions regulation retained the historical PC Team IDs.
  // Verified in both General and Featured M-A (PC1 through PC1104).
  const prefix = format.id === "champions-m-a" ? "PC" : letter ? "M"+letter : null;
  const expectedId = prefix ? new RegExp("^"+prefix+"[0-9]+$","i") : null;
  async function readGeneral(byTitle=false) {
    const general=await fetchSheet(false,byTitle);
    const result=general===null ? [] : parseVgcPastesTeams(general,!format.gid && !byTitle);
    if(expectedId && result.some(team=>!expectedId.test(team.id))) {
      if(!format.gid && !byTitle) return [];
      throw new Error("VGCPastes "+format.label+": Team ID de otro formato o formato de ID no reconocido.");
    }
    return result;
  }
  let teams:VgcPastesTeam[];
  try {
    teams=await readGeneral();
    if(format.gid && !teams.length) throw new Error("Catálogo vacío");
  } catch(error) {
    if(!format.gid || !prefix) throw error;
    try {
      teams=await readGeneral(true);
      if(!teams.length) throw new Error("Pestaña por título vacía");
    } catch(fallbackError) {
      throw new Error(format.label+": GID: "+String(error instanceof Error?error.message:error)+"; título: "+String(fallbackError instanceof Error?fallbackError.message:fallbackError));
    }
  }
  let featuredAvailable = false;
  if (teams.length) {
    try {
      const featured = await fetchSheet(true);
      if (featured !== null) {
        const index = parseVgcPastesFeatured(featured);
        const merged = mergeVgcPastesFeatured(teams, index);
        if (index.size > 0 && !merged.some(team => team.featured)) {
          throw new Error("VGCPastes Featured no coincide con los Team ID del formato");
        }
        teams = merged;
        featuredAvailable = true;
      }
    } catch (error) {
      // General remains usable; an unavailable secondary sheet is unknown,
      // not evidence that every team is non-featured.
      const byTitle = new URL(buildVgcPastesCsvUrl(format, true)).searchParams.has("sheet");
      if (byTitle && error instanceof VgcPastesHeaderError) {
        // GViz may return a successful HTTP response without the requested tab's
        // header. An optional, unverified tab is not a general-corpus failure.
        console.info("VGCPastes: Featured no confirmado para " + format.label + "; se conserva el corpus general.");
      } else {
        console.warn("VGCPastes Featured unavailable", format.id, error instanceof Error ? error.message : String(error));
      }
    }
  }
  const entry: FormatCacheEntry = {
    format,
    teams,
    featuredAvailable,
    fetchedAt: new Date(now).toISOString(),
    expiresAt: now + VGCPASTES_SOURCE_CACHE_TTL_MS,
  };
  if (persistent && teams.length) {
    try { const {recordMetaCatalog}=await import("@/db/meta-corpus"); await recordMetaCatalog(entry); }
    catch(error) { console.warn("Meta corpus catalogue persistence",error); }
  }
  cache.set(format.id, entry);
  return entry;
}


// Scouting is a public archive, not the battle-engine legality registry.
// Probe successive regulation names; stop at the first unpublished or empty
// sheet. The same twelve-hour policy applies to discovery, including misses.
export function cachedVgcPastesFormats() {
  return discoveryCache?.formats ?? VGCPASTES_FORMATS;
}

export async function discoverVgcPastesFormats(options: { force?: boolean; now?: number; fetcher?: typeof fetch } = {}) {
  const now = options.now ?? Date.now();
  if (!options.force && discoveryCache && discoveryCache.expiresAt > now) {
    return { formats: discoveryCache.formats, probed: [] };
  }
  if (discoveryInFlight) return discoveryInFlight;
  const run = async () => {
    const formats = new Map([...VGCPASTES_FORMATS, ...(discoveryCache?.formats ?? [])].map(format => [format.id, format]));
    const probed: string[] = [];
    const letters = [...formats.keys()].map(id => /^champions-m-([a-z])$/.exec(id)?.[1] ?? "").filter(Boolean).sort();
    const start = letters.at(-1)?.charCodeAt(0) ?? 96;
    for (let code = start + 1; code <= 122; code++) {
      const id = "champions-m-" + String.fromCharCode(code);
      try {
        const source = await loadVgcPastesFormat(id, options);
        probed.push(id);
        if (!source.teams.length) break;
        formats.set(id, source.format);
      } catch (error) {
        if (!getVgcPastesFormat(id)?.gid && error instanceof VgcPastesHeaderError) {
          // An unverified future sheet is not a published regulation. Preserve
          // the latest valid format and retry on normal expiry or manual refresh.
          console.info("VGCPastes: publicación de " + id + " aún no confirmada.");
        } else {
          console.warn("VGCPastes discovery stopped at", id, error instanceof Error ? error.message : String(error));
        }
        break;
      }
    }
    const ordered = [...formats.values()].sort((a,b) => b.id.localeCompare(a.id, "en"));
    // Scarlet/Violet remains last regardless of alphabetical ordering.
    const result = [...ordered.filter(f => f.id.startsWith("champions-")), ...ordered.filter(f => !f.id.startsWith("champions-"))];
    discoveryCache = { formats: result, expiresAt: now + VGCPASTES_SOURCE_CACHE_TTL_MS };
    return { formats: result, probed };
  };
  discoveryInFlight = run();
  try { return await discoveryInFlight; }
  finally { discoveryInFlight = null; }
}
