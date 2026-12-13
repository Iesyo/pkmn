import { moveTeamToFolder } from "@/db/team-folders";
import { apiError } from "@/lib/http";
import { setTeamArchived } from "@/db/team-archive";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const payload = (await request.json()) as { folderId?: string | null; archived?: unknown };
    if (payload && "archived" in payload) {
      if (typeof payload.archived !== "boolean" || "folderId" in payload) {
        return Response.json({ error: "Indica una sola operación de papelera válida." }, { status: 400 });
      }
      await setTeamArchived(id, payload.archived);
      return Response.json({ archived: payload.archived });
    }
    if (!("folderId" in payload)) {
      return Response.json({ error: "Indica la carpeta destino." }, { status: 400 });
    }
    const folderId = typeof payload.folderId === "string" && payload.folderId.trim()
      ? payload.folderId.trim()
      : null;
    const organization = await moveTeamToFolder(id, folderId);
    return Response.json({ organization });
  } catch (error) {
    return apiError(error);
  }
}
