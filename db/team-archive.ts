import { DomainError } from "./queries";
import { getDatabase } from "./raw";

export async function listArchivedTeams() {
  const db = await getDatabase();
  const result = await db.prepare(
    "SELECT id, name, archived_at AS archivedAt FROM teams WHERE scope = 'owned' AND archived_at IS NOT NULL ORDER BY archived_at DESC, id"
  ).all<{ id: string; name: string; archivedAt: string }>();
  return result.results;
}

export async function setTeamArchived(id: string, archived: boolean) {
  if (typeof archived !== "boolean") throw new DomainError("Operación de papelera inválida.", 400);
  const db = await getDatabase();
  // Never DELETE: versions, matches, replays and folder assignment remain intact.
  const result = await db.prepare(
    "UPDATE teams SET archived_at = CASE WHEN ? = 1 THEN COALESCE(archived_at, CURRENT_TIMESTAMP) ELSE NULL END WHERE id = ? AND scope = 'owned'"
  ).bind(archived ? 1 : 0, id).run();
  if (!result.meta.changes) throw new DomainError("No encontramos ese equipo propio.", 404);
}
