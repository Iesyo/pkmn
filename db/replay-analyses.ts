import { getDatabase } from "./raw";
import { DomainError } from "./queries";

type Side = "p1" | "p2";
type Config = { replayUrl: string; side: Side | "both"; ownSide: Side | null; mode: "search"; matrix: true; paste_p1: string; paste_p2: string };
type Job = { id: string; phase: "queued" | "running" | "completed" | "error" | "cancelled"; message?: string; result?: Record<string, unknown>; [key: string]: unknown };
type Row = { id: string; status: string; config_json: string; state_json: string | null; created_at: string; completed_at: string | null };
const BASE = "http://127.0.0.1:8765/openvgc-replay";
const active = (job: Job) => job.phase === "queued" || job.phase === "running";

async function runtime(path: string, init?: RequestInit) {
  try {
    return await fetch(BASE + path, { ...init, cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(30_000) });
  } catch {
    throw new DomainError("Battle Lab local no responde. El análisis guardado no se ha eliminado.", 503);
  }
}
async function matchReplay(db: D1Database, matchId: string) {
  const match = await db.prepare("SELECT replay_url FROM matches WHERE id = ?").bind(matchId).first<{ replay_url: string }>();
  if (!match) throw new DomainError("No encontramos esa partida.", 404);
  return match.replay_url;
}
async function latest(db: D1Database, matchId: string, status?: string) {
  return db.prepare("SELECT id,status,config_json,state_json,created_at,completed_at FROM replay_analyses WHERE match_id = ?" +
    (status ? " AND status = ?" : "") + " ORDER BY created_at DESC, rowid DESC LIMIT 1")
    .bind(...(status ? [matchId, status] : [matchId])).first<Row>();
}
function validateConfig(input: unknown, replayUrl: string): Config {
  const v = input as Partial<Config> | null;
  if (!v || !["p1","p2","both"].includes(v.side ?? "") ||
      (v.ownSide !== null && v.ownSide !== "p1" && v.ownSide !== "p2") ||
      typeof v.paste_p1 !== "string" || typeof v.paste_p2 !== "string" ||
      v.paste_p1.length > 16000 || v.paste_p2.length > 16000 || !replayUrl)
    throw new DomainError("Configuración del análisis no válida.");
  return { replayUrl, side: v.side!, ownSide: v.ownSide, mode: "search", matrix: true, paste_p1: v.paste_p1, paste_p2: v.paste_p2 };
}
async function readRuntime(response: Response, id: string): Promise<Job> {
  const body = await response.json() as Job & { detail?: string };
  if (!response.ok) throw new DomainError(typeof body.detail === "string" ? body.detail : "Error del motor.", response.status);
  if (body.id !== id || !["queued","running","completed","error","cancelled"].includes(body.phase))
    throw new DomainError("Respuesta del motor no válida.", 502);
  return body;
}
async function record(db: D1Database, row: Row, job: Job) {
  if (active(job)) return;
  if (job.phase === "completed") {
    if (!job.result || typeof job.result !== "object" || !job.result.report)
      throw new DomainError("El motor no devolvió un informe completo.", 502);
    const payload = JSON.stringify(job);
    const parts: string[] = [];
    let offset = 0;
    while (offset < payload.length) {
      let end = Math.min(offset + 150_000, payload.length);
      if (end < payload.length && /[\uD800-\uDBFF]/.test(payload[end-1])) end--;
      parts.push(payload.slice(offset, end));
      offset = end;
    }
    // All parts and status are committed atomically. Concurrent polls are idempotent.
    await db.batch([
      ...parts.map((part, index) => db.prepare("INSERT INTO replay_analysis_chunks (analysis_id,part,payload) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM replay_analyses WHERE id=? AND status='pending') ON CONFLICT(analysis_id,part) DO UPDATE SET payload=excluded.payload").bind(row.id,index,part,row.id)),
      db.prepare("UPDATE replay_analyses SET status='completed',completed_at=?,state_json=NULL WHERE id=? AND status='pending'").bind(new Date().toISOString(),row.id),
    ]);
    const committed = await db.prepare("SELECT status FROM replay_analyses WHERE id=?").bind(row.id).first<{status:string}>();
    if (committed?.status === "completed") {
      try { await runtime("/" + row.id + "/ack", { method: "POST", signal: AbortSignal.timeout(2000) }); } catch { /* durable D1 commit already succeeded */ }
    }
  } else {
    await db.prepare("UPDATE replay_analyses SET status=?,state_json=? WHERE id=? AND status='pending'").bind(job.phase,JSON.stringify(job),row.id).run();
  }
}
async function savedEnvelope(db: D1Database, row: Row, warning?: string) {
  const parts = await db.prepare("SELECT payload FROM replay_analysis_chunks WHERE analysis_id=? ORDER BY part").bind(row.id).all<{ payload: string }>();
  if (!parts.results.length) throw new DomainError("El análisis guardado está incompleto.", 500);
  const job = JSON.parse(parts.results.map(p => p.payload).join("")) as Job;
  if (job.id !== row.id || job.phase !== "completed" || !job.result)
    throw new DomainError("El análisis guardado está dañado.", 500);
  return { job, config: JSON.parse(row.config_json) as Config, savedAt: row.completed_at, warning };
}
function envelope(row: Row, job: Job) {
  return { job, config: JSON.parse(row.config_json) as Config, savedAt: null };
}
async function resolved(db: D1Database, matchId: string) {
  const row = await latest(db, matchId);
  if (!row) return { job: null, config: null, savedAt: null };
  if (row.status === "completed") return savedEnvelope(db, row);
  const job = row.state_json ? JSON.parse(row.state_json) as Job : { id: row.id, phase: "queued" as const, message: "Iniciando análisis" };
  const saved = await latest(db, matchId, "completed");
  return saved ? savedEnvelope(db, saved, job.message) : envelope(row, job);
}
export async function getReplayAnalysis(matchId: string) {
  const db = await getDatabase();
  await matchReplay(db, matchId);
  const pending = await latest(db, matchId, "pending");
  if (!pending) return resolved(db, matchId);
  let response: Response;
  try { response = await runtime("/" + pending.id); }
  catch (error) {
    const saved = await latest(db,matchId,"completed");
    if (saved) return {...await savedEnvelope(db,saved,"El motor no responde; se muestra el último análisis guardado."),recovering:true};
    throw error;
  }
  let job: Job;
  if (response.status === 404) {
    if (Date.now() - Date.parse(pending.created_at) < 60_000)
      return envelope(pending, { id: pending.id, phase: "queued", message: "Iniciando análisis" });
    job = { id: pending.id, phase: "error", message: "El análisis se interrumpió antes de terminar. Puedes reanalizar." };
  } else job = await readRuntime(response,pending.id);
  if (active(job)) return envelope(pending,job);
  await record(db,pending,job);
  return resolved(db,matchId);
}
export async function startReplayAnalysis(matchId: string, input: unknown) {
  const db = await getDatabase();
  const replayUrl = await matchReplay(db,matchId);
  const config = validateConfig(input,replayUrl);
  if (await latest(db,matchId,"pending")) throw new DomainError("Ya hay un análisis en curso para esta partida.",409);
  const id = crypto.randomUUID().replace(/-/g,"").slice(0,16);
  const row: Row = { id, status:"pending", config_json:JSON.stringify(config), state_json:null, created_at:new Date().toISOString(), completed_at:null };
  try {
    await db.prepare("INSERT INTO replay_analyses (id,match_id,status,config_json,created_at) VALUES (?,?,'pending',?,?)").bind(id,matchId,row.config_json,row.created_at).run();
  } catch (error) {
    if (await latest(db,matchId,"pending")) throw new DomainError("Ya hay un análisis en curso para esta partida.",409);
    throw error;
  }
  const response = await runtime("",{ method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...config,jobId:id}) });
  if (!response.ok) {
    let message = "No se pudo iniciar el análisis.";
    try { const data = await response.json() as {detail?:unknown}; if(typeof data.detail==="string")message=data.detail; } catch {}
    await record(db,row,{id,phase:"error",message});
    throw new DomainError(message,response.status);
  }
  const job = await readRuntime(response,id);
  if (!active(job)) { await record(db,row,job); return resolved(db,matchId); }
  return envelope(row,job);
}
export async function cancelReplayAnalysis(matchId: string) {
  const db = await getDatabase();
  await matchReplay(db,matchId);
  const pending = await latest(db,matchId,"pending");
  if (!pending) return resolved(db,matchId);
  const response = await runtime("/" + pending.id + "/cancel",{method:"POST"});
  if (response.status===404) {
    await record(db,pending,{id:pending.id,phase:"cancelled",message:"Análisis cancelado."});
    return resolved(db,matchId);
  }
  const job = await readRuntime(response,pending.id);
  if (active(job)) return envelope(pending,job);
  await record(db,pending,job);
  return resolved(db,matchId);
}
