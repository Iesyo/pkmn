import { parseShowdownPaste } from "@/lib/paste";
import { readSharedMetaPaste } from "@/db/meta-corpus";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 2_048;

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

function normalizePokepasteUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 180) return null;
  try {
    const url = new URL(value.trim());
    if (
      url.protocol !== "https:"
      || url.hostname !== "pokepast.es"
      || url.port
      || url.username
      || url.password
      || !/^\/[a-z0-9]+\/?$/i.test(url.pathname)
    ) return null;
    return `${url.origin}${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const requestLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(requestLength) && requestLength > MAX_REQUEST_BYTES) {
    return errorResponse("La solicitud es demasiado grande.", 413);
  }

  let pokepasteUrl: string | null = null;
  try {
    const payload = (await request.json()) as { url?: unknown };
    pokepasteUrl = normalizePokepasteUrl(payload.url);
  } catch {
    return errorResponse("La solicitud de importación no es válida.", 400);
  }

  if (!pokepasteUrl) {
    return errorResponse("Usa una URL válida de https://pokepast.es/…", 400);
  }

  try {
    const paste=(await readSharedMetaPaste(pokepasteUrl)).replace(/\r\n?/g,"\n").trim();
    parseShowdownPaste(paste);
    return Response.json({ paste }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Failed to import PokéPaste URL", { pokepasteUrl, error });
    return errorResponse("No pudimos descargar o leer ese PokéPaste.", 502);
  }
}
