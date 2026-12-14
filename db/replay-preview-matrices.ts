import {getDatabase} from "./raw";
import {DomainError} from "./queries";
const BASE="http://127.0.0.1:8765/openvgc-replay";
const LAUNCH="http://127.0.0.1:8765/openvgc-preview-matrix";
type State={id:string;phase:"queued"|"running"|"completed"|"error"|"cancelled";message?:string;result?:{report?:{preview_matrix?:{refinement_available?:boolean}}};completed?:number;total?:number;elapsedSeconds?:number;refinementError?:string};
type Row={job_id:string;status:string;payload:string|null;created_at:string};
async function config(db:D1Database,matchId:string,analysisId:string){
  const row=await db.prepare("SELECT config_json FROM replay_analyses WHERE id=? AND match_id=? AND status='completed'").bind(analysisId,matchId).first<{config_json:string}>();
  if(!row)throw new DomainError("No existe ese análisis guardado.",404);
  return JSON.parse(row.config_json);
}
async function rowFor(db:D1Database,analysisId:string){
  try{return await db.prepare("SELECT job_id,status,payload,created_at FROM replay_preview_matrices WHERE analysis_id=?").bind(analysisId).first<Row>();}
  catch(error){
    if(String(error).includes("no such table")&&String(error).includes("replay_preview_matrices"))
      throw new DomainError("Falta la migración 0017 en SQLite. Detén la web e inicia con npm run dev para aplicar las migraciones.",503);
    throw error;
  }
}
async function runtime(path:string,init?:RequestInit){
  try{return await fetch(path==="launch"?LAUNCH:BASE+path,{...init,cache:"no-store",signal:init?.signal??AbortSignal.timeout(30000)});}
  catch{throw new DomainError("Battle Lab local no responde.",503);}
}
async function finish(db:D1Database,analysisId:string,row:Row,state:State){
  const fallback=row.payload?JSON.parse(row.payload) as State:null;
  if(state.phase==="queued"||state.phase==="running")return fallback?.result&&!state.result?{...state,result:fallback.result}:state;
  const returnedWrongReport=state.phase==="completed"&&!state.result?.report?.preview_matrix;
  if(returnedWrongReport)state={id:row.job_id,phase:"error",message:"Battle Lab devolvió un análisis normal, no una matriz. Reinicia Battle Lab con la versión actualizada y pulsa Calcular matriz."};
  const runtimeCompleted=state.phase==="completed";
  if(!runtimeCompleted&&fallback?.phase==="completed"&&fallback.result?.report?.preview_matrix){
    state={...fallback,id:row.job_id,phase:"completed",refinementError:state.message??"Refinamiento interrumpido."};
  }
  await db.prepare("UPDATE replay_preview_matrices SET status=?,payload=? WHERE analysis_id=? AND job_id=? AND status='pending'").bind(state.phase,JSON.stringify(state),analysisId,row.job_id).run();
  const saved=await rowFor(db,analysisId);
  if(saved?.job_id===row.job_id&&(runtimeCompleted||returnedWrongReport)){
    try{await runtime("/"+row.job_id+"/ack",{method:"POST",signal:AbortSignal.timeout(2000)});}catch{/* persisted */}
  }
  return saved?.payload?JSON.parse(saved.payload) as State:state;
}
async function readState(response:Response,id:string){
  const data=await response.json() as State & {detail?:string};
  if(!response.ok)throw new DomainError(typeof data.detail==="string"?data.detail:"No se pudo iniciar la matriz.",response.status);
  if(data.id!==id||!["queued","running","completed","error","cancelled"].includes(data.phase))throw new DomainError("Respuesta de matriz inválida.",502);
  return data;
}
export async function getPreviewMatrix(matchId:string,analysisId:string){
  const db=await getDatabase();await config(db,matchId,analysisId);
  const row=await rowFor(db,analysisId);
  if(!row)return null;
  if(row.status!=="pending")return row.payload?JSON.parse(row.payload) as State:null;
  const response=await runtime("/"+row.job_id);
  if(response.status===404){
    if(Date.now()-Date.parse(row.created_at)<60000)return finish(db,analysisId,row,{id:row.job_id,phase:"queued",message:"Iniciando matriz"});
    return finish(db,analysisId,row,{id:row.job_id,phase:"error",message:"La matriz se interrumpió; puedes volver a calcularla."});
  }
  return finish(db,analysisId,row,await readState(response,row.job_id));
}
export async function startPreviewMatrix(matchId:string,analysisId:string,refine=false){
  const db=await getDatabase(),settings=await config(db,matchId,analysisId);
  const prior=await rowFor(db,analysisId);
  if(prior?.status==="pending")return getPreviewMatrix(matchId,analysisId);
  const previous=prior?.payload?JSON.parse(prior.payload) as State:null;
  const canRefine=refine&&prior?.status==="completed"&&previous?.result?.report?.preview_matrix?.refinement_available===true;
  if(prior?.status==="completed"&&!canRefine)return getPreviewMatrix(matchId,analysisId);
  if(refine&&!canRefine)return getPreviewMatrix(matchId,analysisId);
  const id=crypto.randomUUID().replace(/-/g,"").slice(0,16),created_at=new Date().toISOString();
  if(canRefine){
    await db.prepare("UPDATE replay_preview_matrices SET job_id=?,status='pending',created_at=? WHERE analysis_id=? AND job_id=? AND status='completed'").bind(id,created_at,analysisId,prior!.job_id).run();
  }else{
    await db.prepare("INSERT INTO replay_preview_matrices(analysis_id,job_id,status,created_at) VALUES (?,?,'pending',?) ON CONFLICT(analysis_id) DO UPDATE SET job_id=excluded.job_id,status='pending',payload=NULL,created_at=excluded.created_at WHERE replay_preview_matrices.status IN ('error','cancelled')").bind(analysisId,id,created_at).run();
  }
  const row=await rowFor(db,analysisId);
  if(!row||row.job_id!==id)return getPreviewMatrix(matchId,analysisId);
  const response=await runtime("launch",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...settings,previewOnly:true,previewRefine:canRefine,jobId:id})});
  if(!response.ok){
    if(response.status===404)return finish(db,analysisId,row,{id,phase:"error",message:"Battle Lab está ejecutando una versión anterior. Reinicia su proceso Python antes de calcular la matriz."});
    let message="No se pudo iniciar la matriz.";
    try{const body=await response.json() as {detail?:string};if(typeof body.detail==="string")message=body.detail;}catch{}
    return finish(db,analysisId,row,{id,phase:"error",message});
  }
  return finish(db,analysisId,row,await readState(response,id));
}
export async function cancelPreviewMatrix(matchId:string,analysisId:string){
  const db=await getDatabase();await config(db,matchId,analysisId);
  const row=await rowFor(db,analysisId);
  if(!row||row.status!=="pending")return getPreviewMatrix(matchId,analysisId);
  const response=await runtime("/"+row.job_id+"/cancel",{method:"POST"});
  if(response.status===404){
    if(Date.now()-Date.parse(row.created_at)<60000)return finish(db,analysisId,row,{id:row.job_id,phase:"queued",message:"Iniciando matriz; espera a que el motor confirme el trabajo para cancelarlo."});
    return finish(db,analysisId,row,{id:row.job_id,phase:"cancelled",message:"Matriz cancelada."});
  }
  return finish(db,analysisId,row,await readState(response,row.job_id));
}
