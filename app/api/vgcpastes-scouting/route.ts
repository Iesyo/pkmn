import {
  DEFAULT_VGCPASTES_FORMAT_ID,
  DEFAULT_VGCPASTES_PAGE_SIZE,
  getVgcPastesFormat,
  normalizeVgcPastesTextFilter,
} from "@/lib/vgcpastes-scouting";
import {
  buildVgcPastesScoutingSearchResponse,
  normalizeVgcPastesScoutingSpeciesFilters,
} from "@/lib/vgcpastes-scouting-search";
import { cachedVgcPastesFormats, discoverVgcPastesFormats, loadVgcPastesFormat } from "@/lib/vgcpastes-scouting-server";

import { metaCatalogFetchedAt, recordMetaCatalog } from "@/db/meta-corpus";

export const dynamic = "force-dynamic";

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

function positiveInteger(value: string | null, fallback: number, maximum: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= maximum ? parsed : fallback;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const requestedFormat = url.searchParams.get("format") || "";
  if (requestedFormat && requestedFormat !== "latest" && !getVgcPastesFormat(requestedFormat)) {
    return errorResponse("Ese formato no está disponible en VGCPastes.", 400);
  }

  const pokemon = normalizeVgcPastesScoutingSpeciesFilters(url.searchParams.getAll("pokemon"));
  const player = normalizeVgcPastesTextFilter(url.searchParams.get("player"));
  const event = normalizeVgcPastesTextFilter(url.searchParams.get("event"));
  const rank = normalizeVgcPastesTextFilter(url.searchParams.get("rank"));
  const date = normalizeVgcPastesTextFilter(url.searchParams.get("date"));
  const hasEvs = url.searchParams.get("hasEvs") === "1";
  const hasPaste = url.searchParams.get("hasPaste") === "1";
  const hasReplica = url.searchParams.get("hasReplica") === "1";
  const featuredOnly = url.searchParams.get("featuredOnly") === "1";
  const page = positiveInteger(url.searchParams.get("page"), 1, 10_000);
  const pageSize = positiveInteger(url.searchParams.get("pageSize"), DEFAULT_VGCPASTES_PAGE_SIZE, 48);
  const refresh = url.searchParams.get("refresh") === "1";

  try {
    const auto = !requestedFormat || requestedFormat === "latest";
    const discovery = auto || url.searchParams.get("discover") === "1"
      ? await discoverVgcPastesFormats({ force: refresh })
      : { formats: cachedVgcPastesFormats(), probed: [] };
    const formatId = auto ? discovery.formats[0]?.id ?? DEFAULT_VGCPASTES_FORMAT_ID : requestedFormat;
    const source = await loadVgcPastesFormat(formatId, { force: refresh && !discovery.probed.includes(formatId) });
    if (featuredOnly && source.teams.length && !source.featuredAvailable) {
      return errorResponse("No pudimos cargar la pestaña Featured. Pulsa Actualizar para reintentar.", 502);
    }
    return Response.json(buildVgcPastesScoutingSearchResponse(source.format, source.teams, {
      fetchedAt: source.fetchedAt,
      formats: [...new Map([...discovery.formats, source.format].map(format => [format.id, format])).values()],
      pokemon,
      player,
      event,
      rank,
      date,
      hasEvs,
      hasPaste,
      hasReplica,
      featuredOnly,
      page,
      pageSize,
    }), {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    console.error("Failed to load VGCPastes scouting source", { formatId: requestedFormat || "latest", error });
    return errorResponse("No pudimos cargar VGCPastes ahora. Inténtalo nuevamente.", 502);
  }
}

export async function POST() {
  try {
    const discovery = await discoverVgcPastesFormats({ force: true });
    const failed: string[] = [];
    const failureDetails:Record<string,string>={};
    let updated = 0;
    const formats:string[]=[];
    for (const format of discovery.formats) {
      try {
        const source = await loadVgcPastesFormat(format.id, { force: !discovery.probed.includes(format.id) });
        if (!source.teams.length) throw new Error("Formato vacío");
        if (await metaCatalogFetchedAt(format.id)!==source.fetchedAt) await recordMetaCatalog(source);
        formats.push(format.id);
        updated += 1;
      } catch(error) { failed.push(format.label); failureDetails[format.label]=String(error instanceof Error?error.message:error).slice(0,500); console.warn("VGCPastes refresh",format.id,error); }
    }
    return Response.json({ updated, failed, formats, failureDetails }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Global VGCPastes refresh", error);
    return errorResponse("No pudimos actualizar VGCPastes.", 502);
  }
}
