import { getActiveTeamMode, getShowdownNames, saveActiveTeamMode, saveShowdownNames } from "@/db/queries";
import { apiError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [showdownNames, activeTeamMode] = await Promise.all([getShowdownNames(), getActiveTeamMode()]);
    return Response.json({ showdownNames, activeTeamMode });
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const payload = (await request.json()) as { activeTeamMode?: unknown };
    return Response.json({ activeTeamMode: await saveActiveTeamMode(payload.activeTeamMode) });
  } catch (error) {
    return apiError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const payload = (await request.json()) as { showdownNames?: string[] };
    const showdownNames = await saveShowdownNames(payload.showdownNames ?? []);
    return Response.json({ showdownNames });
  } catch (error) {
    return apiError(error);
  }
}
