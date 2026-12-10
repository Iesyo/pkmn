import { getShowdownNames } from "@/db/queries";
import { apiError } from "@/lib/http";
import { fetchShowdownReplay, replayAnalyzerPreview, ReplayValidationError } from "@/lib/showdown-replay";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const payload = await request.json() as { replayUrl?: unknown; teamSpecies?: unknown };
    if (typeof payload.replayUrl !== "string" || !Array.isArray(payload.teamSpecies)
      || payload.teamSpecies.length > 6 || !payload.teamSpecies.every(s => typeof s === "string")) {
      throw new ReplayValidationError("Datos de previsualización no válidos.");
    }
    const [{ replay }, names] = await Promise.all([
      fetchShowdownReplay(payload.replayUrl),
      getShowdownNames(),
    ]);
    return Response.json(replayAnalyzerPreview(replay, names, payload.teamSpecies));
  } catch (error) {
    return apiError(error);
  }
}
