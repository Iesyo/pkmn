import { getReplayAnalysis, startReplayAnalysis, cancelReplayAnalysis } from "@/db/replay-analyses";
import { apiError } from "@/lib/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const json = (value: unknown) => Response.json(value, {headers:{"cache-control":"no-store"}});
export async function GET(_request: Request, context: Context) {
  try { return json(await getReplayAnalysis((await context.params).id)); }
  catch (error) { return apiError(error); }
}
export async function POST(request: Request, context: Context) {
  try { return json(await startReplayAnalysis((await context.params).id, await request.json())); }
  catch (error) { return apiError(error); }
}
export async function DELETE(_request: Request, context: Context) {
  try { return json(await cancelReplayAnalysis((await context.params).id)); }
  catch (error) { return apiError(error); }
}
