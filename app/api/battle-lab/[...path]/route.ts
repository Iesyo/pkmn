import { currentWarRoomSeason, warRoomReadiness } from "@/lib/war-room-current.mjs";

export const dynamic = "force-dynamic";

const BATTLE_LAB_LOOPBACK = "http://127.0.0.1:8765";
const ALLOWED_PATH = /^(?:health|model-info|openvgc-release\/check|sparring(?:\/[a-f0-9]{16}(?:\/(?:team-preview|choice))?)?|auto-lab(?:\/validate|\/[a-f0-9]{16})?|openvgc-audit(?:\/health|\/[a-f0-9]{16}(?:\/cancel)?)?|openvgc-sparring(?:\/health|\/history(?:\/[a-f0-9]{32}(?:\/delete)?)?|\/[a-f0-9]{32}(?:\/(?:command|cancel))?)?|openvgc-matchup\/saved|openvgc-matchup(?:-replays)?(?:\/[a-f0-9]{16}(?:\/cancel)?)?|openvgc-replay(?:\/[a-f0-9]{16}(?:\/cancel)?)?|nana\/advice(?:\/[a-f0-9]{16}\/revoke)?)$/;

async function forward(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const relativePath = path.join("/");
  if (!ALLOWED_PATH.test(relativePath)) {
    return Response.json({ detail: "Ruta de Battle Lab no permitida." }, { status: 404 });
  }

  const method = request.method.toUpperCase();
  if ((relativePath === "openvgc-release/check" && method !== "GET") || (relativePath === "openvgc-matchup/saved" && method !== "POST")) {
    return Response.json({ detail: "Método no permitido." }, { status: 405 });
  }
  const season = currentWarRoomSeason();
  if (method === "POST" && ["sparring", "auto-lab", "auto-lab/validate"].includes(relativePath)
      && !warRoomReadiness(season).legacyReady) {
    return Response.json({ detail: "El motor y modelo de Battle Lab todavía no están certificados para " + (season?.regulation ?? "la regulación vigente") + "." }, { status: 409 });
  }
  if (method === "POST" && ["openvgc-audit", "openvgc-sparring", "openvgc-matchup", "openvgc-matchup-replays"].includes(relativePath) && !season) {
    return Response.json({ detail: "No hay una regulación vigente confirmada." }, { status: 409 });
  }
  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  try {
    if (method === "POST" && ["openvgc-audit", "openvgc-sparring", "openvgc-matchup", "openvgc-matchup-replays"].includes(relativePath)) {
      const check = await fetch(BATTLE_LAB_LOOPBACK + "/openvgc-audit/health", { cache: "no-store", signal: AbortSignal.timeout(5000) });
      const status = check.ok ? await check.json() : null;
      if (!status?.ready || status.format !== season?.battleFormat) {
        return Response.json({ detail: "OpenVGC no está listo para la regulación oficial vigente: " + (season?.regulation ?? "desconocida") + "." }, { status: 409 });
      }
    }
    const upstream = await fetch(`${BATTLE_LAB_LOOPBACK}/${relativePath}`, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : await request.text(),
      cache: "no-store",
      signal: AbortSignal.timeout(relativePath === "model-info" ? 300_000 : 30_000),
    });
    const body = await upstream.text();
    if (upstream.status === 404 && (relativePath.startsWith("auto-lab") || relativePath === "openvgc-audit/health" || relativePath === "openvgc-audit" || (relativePath === "openvgc-matchup" || relativePath === "openvgc-matchup-replays" || relativePath === "openvgc-matchup/saved"))) {
      return Response.json(
        {
          detail: "Función no cargada en el runtime local. Reinicia Nana/Battle Lab desde la rama actual.",
        },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
    return new Response(body, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    console.error("Battle Lab loopback proxy failed", { relativePath, error });
    return Response.json(
      { detail: "Battle Lab local no responde en 127.0.0.1:8765." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  return forward(request, context);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  return forward(request, context);
}

