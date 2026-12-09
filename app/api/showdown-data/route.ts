import {
  getStoredShowdownSnapshotBytes,
  saveStoredShowdownSnapshot,
} from "@/db/showdown-snapshot";
import {
  CHAMPIONS_REGULATION,
  isChampionsRegulationSnapshotError,
} from "@/lib/champions-regulation.mjs";
import { buildShowdownSnapshot } from "@/lib/showdown-snapshot-builder.mjs";

export const dynamic = "force-dynamic";

function snapshotResponse(bytes: Uint8Array) {
  const body = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(body).set(bytes);
  return new Response(body, {
    headers: {
      "cache-control": "no-store",
      "content-type": "application/gzip",
    },
  });
}

export async function GET() {
  try {
    const bytes = await getStoredShowdownSnapshotBytes();
    return bytes ? snapshotResponse(bytes) : new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Failed to read persisted Showdown snapshot", error);
    return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

export async function POST() {
  try {
    const snapshot = await buildShowdownSnapshot();
    const bytes = await saveStoredShowdownSnapshot(snapshot);
    return snapshotResponse(bytes);
  } catch (error) {
    if (isChampionsRegulationSnapshotError(error)) {
      console.info(`Keeping the installed ${CHAMPIONS_REGULATION} snapshot while the public Showdown catalog catches up.`);
      return Response.json({
        status: "unchanged",
        regulation: CHAMPIONS_REGULATION,
        message: `Las bases instaladas ya están en Regulación ${CHAMPIONS_REGULATION}. La fuente pública de Showdown aún va por detrás; conservamos el snapshot vigente sin reemplazarlo.`,
      }, {
        status: 409,
        headers: { "cache-control": "no-store" },
      });
    }
    console.error("Failed to refresh Showdown snapshot", error);
    const detail = error instanceof Error ? error.message : "Error inesperado";
    return Response.json(
      { error: `No pudimos actualizar las bases desde Pokémon Showdown. ${detail}` },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
