"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { PreviewMatrixPanel, type PreviewJob } from "@/components/vgc/replay-analyzer-dialog";

const API = "/api/battle-lab/openvgc-matchup";
type Scope = { teamPaste: string; rivalPaste: string; format: string };
type Run = { scope: Scope; job: PreviewJob; baseline?: PreviewJob };
const same = (a: Scope, b: Scope) => a.teamPaste === b.teamPaste && a.rivalPaste === b.rivalPaste && a.format === b.format;
const active = (j: PreviewJob | undefined) => j?.phase === "queued" || j?.phase === "running";
class MatchupHttpError extends Error { constructor(message:string,public status:number){super(message);} }
async function request(path: string, body?: object) {
  const response = await fetch(API + path, { cache: "no-store", ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw new MatchupHttpError(typeof data.detail === "string" ? data.detail : "No se pudo consultar el matchup.",response.status);
  if (!data.id || !["queued", "running", "completed", "error", "cancelled"].includes(data.phase)) throw new Error("Respuesta de matchup inválida.");
  if (data.phase === "completed" && !data.result?.report?.preview_matrix?.matrix) return { ...data, phase: "error", message: "El motor no devolvió una matriz válida." } as PreviewJob;
  return data as PreviewJob;
}
function withBaseline(run: Run, next: PreviewJob): Run {
  if (run.baseline && (next.phase === "cancelled" || next.phase === "error")) {
    return { ...run, baseline: undefined, job: { ...run.baseline, refinementError: next.message || "Refinamiento interrumpido." } };
  }
  return { ...run, job: next, baseline: next.phase === "completed" ? undefined : run.baseline };
}
export function OpenVgcMatchup({teamPaste,rivalPaste,format,ready,onPractice,canPractice}:{teamPaste:string;rivalPaste:string;format:string;ready:boolean;onPractice:()=>void;canPractice:boolean}) {
  const scope = { teamPaste, rivalPaste, format };
  const [run,setRun] = useState<Run|null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  const current = run && same(run.scope,scope) ? run : null;
  const running = active(run?.job);
  const jobId = run?.job.id;
  useEffect(() => {
    if (!running || !jobId || busy) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await request("/"+jobId);
        if (stopped) return;
        setRun(old => old?.job.id === jobId ? withBaseline(old,next) : old);
        setError("");
        if (active(next)) timer = setTimeout(poll,1500);
      } catch (e) {
        if (stopped) return;
        const message=e instanceof Error ? e.message : String(e);
        if(e instanceof MatchupHttpError && e.status===404){
          setRun(old=>old?.job.id===jobId?withBaseline(old,{id:jobId,phase:"error",message}):old);
          setError("");return;
        }
        setError(message);
        timer = setTimeout(poll,3000);
      }
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  },[jobId,running,busy]);
  async function start(refine=false) {
    if (!ready || running || lock.current) return;
    lock.current=true;setBusy(true);setError("");
    const baseline=refine&&current?.job.phase==="completed"?current.job:undefined;
    const jobId=Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>n.toString(16).padStart(2,"0")).join("");
    try {
      const next=await request("",{teamPaste,rivalPaste,previewRefine:refine,jobId});
      setRun(withBaseline({scope,job:next,baseline},next));
    } catch(e) {
      const message=e instanceof Error?e.message:String(e);
      if(e instanceof MatchupHttpError && e.status<500){setError(message);}
      else {
        // The launch may have reached Battle Lab before the connection failed.
        // Recover by the same job ID instead of starting a second simulation.
        setRun({scope,job:{id:jobId,phase:"queued",message:"Comprobando si se inició la simulación…"},baseline});
        setError(message);
      }
    }
    finally{lock.current=false;setBusy(false);}
  }
  async function cancel() {
    if (!run || !running || lock.current) return;
    lock.current=true;setBusy(true);
    try{const next=await request("/"+run.job.id+"/cancel",{});setRun(old=>old?.job.id===run.job.id?withBaseline(old,next):old);setError("");}
    catch(e){const message=e instanceof Error?e.message:String(e);if(e instanceof MatchupHttpError&&e.status===404){setRun(old=>old?.job.id===run.job.id?withBaseline(old,{id:run.job.id,phase:"error",message}):old);setError("");}else setError(message);}
    finally{lock.current=false;setBusy(false);}
  }
  const display = current?.baseline && !current.job.result ? {...current.job,result:current.baseline.result} : current?.job ?? null;
  return <section className="min-w-0 space-y-3 rounded-2xl border border-white/10 bg-slate-950/50 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-bold text-white">Preparación con OpenVGC</h2><p className="text-xs text-slate-400">16 partidas por cruce · refinamiento opcional hasta 64 · caché compartida</p></div>
      {canPractice&&<Button variant="outline" disabled={running||busy} onClick={onPractice}>Practicar contra este rival</Button>}</div>
    {running&&!current&&<div className="space-y-2 text-xs text-amber-300"><p>Hay una matriz en curso para otro enfrentamiento. Regresa a ese rival o cancela el trabajo antes de empezar otro.</p><Button size="sm" variant="outline" disabled={busy} onClick={()=>void cancel()}>Cancelar cálculo anterior</Button></div>}
    {!ready&&<p className="text-xs text-amber-300">La simulación requiere un paste rival de seis sets con movimientos y habilidades y un equipo propio con SP y naturaleza. El motor valida la legalidad y solo estima SP/naturalezas ausentes del rival.</p>}
    {!current&&ready&&<Button disabled={running||busy} onClick={()=>void start()}>{busy?"Iniciando…":"Calcular matriz"}</Button>}
    {error&&!current&&<p role="alert" className="text-xs text-rose-300">{error}</p>}
    {display&&<PreviewMatrixPanel state={display} error={error} side="p1" planning mutating={busy} onRetry={()=>void start()} onCancel={()=>void cancel()} onRefine={()=>void start(true)}/>}
    {display&&error&&running&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void cancel()}>Cancelar cálculo</Button>}
  </section>;
}
