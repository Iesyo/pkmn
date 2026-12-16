"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSparringAnalyzer, type MatchupDemoReplay } from "@/components/vgc/openvgc-sparring";
import Image from "next/image";
import { Check, Clipboard } from "lucide-react";
import { getSpriteUrl } from "@/lib/pokemon-data";
import { DeclaredRivalSetsGrid, PreviewMatrixPanel, type PreviewJob } from "@/components/vgc/replay-analyzer-dialog";
import type { VisibleSet } from "@/components/vgc/replay-turn-scene";
import { parseShowdownPaste } from "@/lib/paste";
import { OpenVgcMatchupSummary, OpenVgcObservedMatchupMatrix, OpenVgcSingleMatchupReport, type SingleMatchupDetail } from "@/components/vgc/openvgc-audit-report";
type MatchupJob=PreviewJob & {result?:{report?:{matchup_detail?:SingleMatchupDetail;matchup_detail_error?:string}}};

const API = "/api/battle-lab/openvgc-matchup";
type Scope = { teamPaste: string; rivalPaste: string; format: string };
type Run = { scope: Scope; job: MatchupJob; baseline?: MatchupJob };
const same = (a: Scope, b: Scope) => a.teamPaste === b.teamPaste && a.rivalPaste === b.rivalPaste && a.format === b.format;
const active = (j: PreviewJob | undefined) => j?.phase === "queued" || j?.phase === "running";
class MatchupHttpError extends Error { constructor(message:string,public status:number){super(message);} }
async function request(path: string, body?: object) {
  const response = await fetch(API + path, { cache: "no-store", ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw new MatchupHttpError(typeof data.detail === "string" ? data.detail : "No se pudo consultar el matchup.",response.status);
  if (!data.id || !["queued", "running", "completed", "error", "cancelled"].includes(data.phase)) throw new Error("Respuesta de matchup inválida.");
  if (data.phase === "completed" && !data.result?.report?.preview_matrix?.matrix) return { ...data, phase: "error", message: "El motor no devolvió una matriz válida." } as MatchupJob;
  return data as MatchupJob;
}
function withBaseline(run: Run, next: MatchupJob): Run {
  if (run.baseline && (next.phase === "cancelled" || next.phase === "error")) {
    return { ...run, baseline: undefined, job: { ...run.baseline, refinementError: next.message || "Refinamiento interrumpido." } };
  }
  return { ...run, job: next, baseline: next.phase === "completed" ? undefined : run.baseline };
}
type DemoJob = {id:string;phase:string;message?:string;completed?:number;total?:number;
  result?:{records:MatchupDemoReplay[];attempts:Record<string,number>;unfinished:Record<string,number>;independent:boolean;target?:number;complete?:boolean}};
type DemoRun={sourceId:string;job:DemoJob};
const demoActive=(job:DemoJob|undefined)=>job?.phase==="queued"||job?.phase==="running";
async function requestDemo(path:string,body?:object):Promise<DemoJob>{
  const response=await fetch(API+"-replays"+path,{cache:"no-store",...(body?{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await response.json();
  if(!response.ok)throw new MatchupHttpError(typeof data.detail==="string"?data.detail:"No se pudo generar el replay.",response.status);
  if(!data.id||!["queued","running","completed","error","cancelled"].includes(data.phase))throw Error("Respuesta de replay inválida.");
  if(data.phase==="completed"&&(!data.result?.independent||!Array.isArray(data.result.records)||data.result.records.some((r:MatchupDemoReplay)=>r.schema!=="pkmn.openvgc.matchup-demo.v1"||r.source!=="matchup_demo"||!r.positions?.length)))throw new MatchupHttpError("Resultado de replay inválido.",422);
  return data;
}
type MatchupRoster={name:string;species:string[];note?:string};
function RosterHeader({roster,rival=false}:{roster:MatchupRoster;rival?:boolean}){
  return <div className="min-w-0"><p className={"text-[10px] font-bold uppercase tracking-wide "+(rival?"text-violet-300":"text-cyan-300")}>{rival?"Rival":"Tu equipo"}</p><h3 className="mt-1 truncate text-sm font-bold text-white" title={roster.name}>{roster.name}</h3><div className="mt-2 flex flex-wrap gap-1">{roster.species.map((name,i)=><Image key={i} src={getSpriteUrl(name)} alt={name} title={name} width={34} height={34} unoptimized className="size-8 object-contain"/>)}</div>{roster.note&&<p className="mt-1 text-[10px] text-slate-400">{roster.note}</p>}</div>;
}
function RivalPastePanel({paste}:{paste:string}) {
  const [copyState,setCopyState]=useState<"idle"|"copied"|"error">("idle");
  const [rawOpen,setRawOpen]=useState(false);
  const field=useRef<HTMLTextAreaElement>(null);
  const sets=useMemo<VisibleSet[]>(()=>{
    if(!paste.trim())return [];
    try {
      return parseShowdownPaste(paste).map(set=>({
        species:set.species,item:set.item,ability:set.ability,nature:set.nature,
        moves:set.moves.map(move=>move.name),source:"paste" as const,
      }));
    } catch {return [];}
  },[paste]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(paste);
      setCopyState("copied");
    } catch {
      setRawOpen(true);
      setCopyState("error");
    }
  }
  useEffect(()=>{
    if(copyState==="error"&&rawOpen){field.current?.focus();field.current?.select();}
  },[copyState,rawOpen]);
  return <section aria-label="Paste del equipo rival" className="space-y-2 rounded-xl border border-white/8 bg-slate-950/40 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-xs font-semibold text-violet-200">Equipo rival · PokéPaste {sets.length>0&&<span className="font-normal text-slate-400">· {sets.length}/6</span>}</h3>
      {paste.trim()&&<Button type="button" size="sm" variant="outline" onClick={()=>void copy()} className="h-7 gap-1.5 text-[10px]">{copyState==="copied"?<Check className="size-3.5 text-emerald-300"/>:<Clipboard className="size-3.5"/>}{copyState==="copied"?"Copiado":"Copiar Paste"}</Button>}
    </div>
    {sets.length>0?<><DeclaredRivalSetsGrid sets={sets} threeColumns/><p className="text-[10px] text-slate-400">Solo datos declarados en el paste original; no se muestran naturalezas ni SP inferidos.</p></>:<p className="text-xs text-slate-400">{paste.trim()?"No se pudieron leer los sets originales. Puedes consultar el texto del paste.":"El paste no está disponible o todavía se está cargando."}</p>}
    {paste.trim()&&<details open={rawOpen} onToggle={event=>setRawOpen(event.currentTarget.open)} className="border-t border-white/8 pt-2">
      <summary className="cursor-pointer text-[10px] text-slate-400">Ver PokéPaste original</summary>
      <textarea ref={field} aria-label="PokéPaste original del rival" readOnly value={paste} rows={10} spellCheck={false} className="mt-2 w-full resize-y rounded-lg border border-white/10 bg-slate-950/70 p-3 font-mono text-xs leading-5 text-slate-200"/>
      {copyState==="error"&&<p role="status" className="text-xs text-amber-300">No se pudo copiar automáticamente. Selecciona el texto y cópialo manualmente.</p>}
    </details>}
  </section>;
}
export function OpenVgcMatchup({teamPaste,rivalPaste,format,ready,onPractice,canPractice,own,rival}:{teamPaste:string;rivalPaste:string;format:string;ready:boolean;onPractice:()=>void;canPractice:boolean;own:MatchupRoster;rival:MatchupRoster|null}) {
  const scope = { teamPaste, rivalPaste, format };
  const [run,setRun] = useState<Run|null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [matrixMode,setMatrixMode] = useState<"forced"|"free">("forced");
  const [demo,setDemo]=useState<DemoRun|null>(null);
  const [demoOpen,setDemoOpen]=useState(false);
  const [demoSelected,setDemoSelected]=useState<string|null>(null);
  const [demoError,setDemoError]=useState("");
  const [demoBusy,setDemoBusy]=useState(false);
  const demoRunning=demoActive(demo?.job);
  const demoId=demo?.job.id;
  const lock = useRef(false);
  const autoStarted=useRef(new Set<string>());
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
    if (!ready || running || demoRunning || lock.current) return;
    lock.current=true;setBusy(true);setError("");setMatrixMode("forced");
    const baseline=current?.job.phase==="completed"?current.job:undefined;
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
  const detail=display?.result?.report?.matchup_detail;
  const detailError=display?.result?.report?.matchup_detail_error;
  const canSwitchMatrix=display?.phase==="completed"&&!!detail?.plan_validation?.observed_matrix;
  const showObserved=canSwitchMatrix&&matrixMode==="free";
  const winner=detail?.plan_validation?.candidates?.[0];
  const picker=detail?.plan_validation?.picker;
  const canDemo=display?.phase==="completed"&&!!winner&&winner.bring?.length===4&&(picker==="head"||picker==="value");
  const sourceId=display?.id;
  const demoCurrent=demo?.sourceId===display?.id?demo:null;
  useEffect(()=>{setDemoOpen(false);setDemoSelected(null);setDemoError("");},[display?.id]);
  const selectedReplay=demoCurrent?.job.result?.records.find(r=>r.id===demoSelected);
  useEffect(()=>{
    if(!demoRunning||!demoId||demoBusy)return;
    let stopped=false;
    let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      try{
        const next=await requestDemo("/"+demoId);
        if(stopped)return;
        setDemo(old=>old?.job.id===demoId?{...old,job:next}:old);
        setDemoError("");
        if(demoActive(next))timer=setTimeout(poll,1000);
      }catch(e){
        if(stopped)return;
        const message=e instanceof Error?e.message:String(e);
        setDemoError(message);
        if(e instanceof MatchupHttpError&&(e.status===404||e.status===422)){
          setDemo(old=>old?.job.id===demoId?{...old,job:{id:demoId,phase:"error",message}}:old);
        }else timer=setTimeout(poll,2500);
      }
    };
    void poll();
    return()=>{stopped=true;clearTimeout(timer);};
  },[demoRunning,demoId,demoBusy]);
  const generateReplays=useCallback(async()=>{
    if(!canDemo||!sourceId||!winner||!picker||running||demoRunning||lock.current)return;
    autoStarted.current.add(sourceId);
    lock.current=true;setDemoBusy(true);setDemoSelected(null);setDemoError("");
    const id=Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>n.toString(16).padStart(2,"0")).join("");
    try{
      const job=await requestDemo("",{teamPaste,rivalPaste,plan:winner.bring,picker,jobId:id});
      setDemo({sourceId,job});
    }catch(e){
      const message=e instanceof Error?e.message:String(e);setDemoError(message);
      if(!(e instanceof MatchupHttpError)||e.status>=500){
        setDemo({sourceId,job:{id,phase:"queued",message:"Comprobando si se inició la generación…"}});
      }else{
        setDemo({sourceId,job:{id,phase:"error",message}});
      }
    }finally{lock.current=false;setDemoBusy(false);}
  },[canDemo,sourceId,winner,picker,running,demoRunning,teamPaste,rivalPaste]);
  // One automatic launch per completed analysis; cancellation and terminal errors
  // require an explicit retry. The separate native job cannot change the matrix.
  useEffect(()=>{
    if(!canDemo||!sourceId||running||busy||demoRunning||demoBusy||demoCurrent||lock.current||autoStarted.current.has(sourceId))return;
    void generateReplays();
  },[canDemo,sourceId,running,busy,demoRunning,demoBusy,demoCurrent,generateReplays]);
  async function cancelReplays(){
    if(!demoId||!demoRunning||lock.current)return;
    lock.current=true;setDemoBusy(true);
    try{
      const next=await requestDemo("/"+demoId+"/cancel",{});
      setDemo(old=>old?.job.id===demoId?{...old,job:next}:old);
      setDemoError("");
    }catch(e){
      const message=e instanceof Error?e.message:String(e);setDemoError(message);
      if(e instanceof MatchupHttpError&&e.status===404)setDemo(old=>old?.job.id===demoId?{...old,job:{id:demoId,phase:"error",message}}:old);
    }finally{lock.current=false;setDemoBusy(false);}
  }
  return <section className="min-w-0 space-y-4 rounded-[24px] border border-white/8 bg-slate-900/45 p-4 sm:p-5">
    <header className="space-y-4 border-b border-white/8 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-cyan-300">War Room · Matchup</p><h2 className="mt-1 text-xl font-black text-white">Plan de partida</h2></div><div className="flex flex-wrap gap-2">
        {!current&&ready&&<Button disabled={running||busy||demoRunning||demoBusy} onClick={()=>void start()}>{busy?"Iniciando…":"Analizar matchup"}</Button>}
        {canPractice&&<Button variant="outline" disabled={running||busy||demoRunning||demoBusy} onClick={onPractice}>Practicar</Button>}
      </div></div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 rounded-xl border border-white/8 bg-slate-950/40 p-3"><RosterHeader roster={own}/><span className="text-[10px] font-black text-slate-500">VS</span>{rival&&<RosterHeader roster={rival} rival/>}</div>
      {running&&detail&&<p className="text-xs text-amber-300">Resultado anterior mientras se actualiza el análisis.</p>}
      {detail?<OpenVgcMatchupSummary detail={detail}/>:<p className="text-[11px] text-slate-400">OpenVGC Fast · descubrimiento libre igualado a la matriz · evaluación de candidatos · confirmación independiente</p>}
    </header>
    {running&&!current&&<div className="space-y-2 text-xs text-amber-300"><p>Hay una matriz en curso para otro enfrentamiento. Regresa a ese rival o cancela el trabajo antes de empezar otro.</p><Button size="sm" variant="outline" disabled={busy} onClick={()=>void cancel()}>Cancelar cálculo anterior</Button></div>}
    {!ready&&<p className="text-xs text-amber-300">La simulación requiere un paste rival de seis sets con movimientos y habilidades y un equipo propio con SP y naturaleza. El motor valida la legalidad y solo estima SP/naturalezas ausentes del rival.</p>}
    {error&&!current&&<p role="alert" className="text-xs text-rose-300">{error}</p>}
    {demoRunning&&!demoCurrent&&<div className="flex items-center gap-2 text-xs text-amber-300">Generando replays de otro matchup.<Button size="sm" variant="outline" disabled={demoBusy} onClick={()=>void cancelReplays()}>Cancelar generación</Button></div>}
    {rival&&<RivalPastePanel key={rivalPaste} paste={rivalPaste}/>}
    {display&&<section aria-label="Matriz del matchup" className="min-w-0 space-y-2">
      {canSwitchMatrix&&<div className="flex flex-wrap items-center justify-end gap-1"><span className="mr-auto text-[10px] text-slate-400">Vista de la matriz</span><Button type="button" size="sm" variant={showObserved?"outline":"default"} onClick={()=>setMatrixMode("forced")}>Forzada</Button><Button type="button" size="sm" variant={showObserved?"default":"outline"} onClick={()=>setMatrixMode("free")}>Selección libre</Button></div>}
      {showObserved&&detail?<div className="rounded-2xl border border-white/10 bg-slate-950/40 p-4"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold text-white">Matriz de selección libre</h3>{display.result?.report?.preview_matrix?.refinement_available&&<Button type="button" size="sm" variant="outline" disabled={busy||demoRunning||demoBusy} onClick={()=>void start(true)}>Refinar matriz</Button>}</div><OpenVgcObservedMatchupMatrix detail={detail}/></div>:<PreviewMatrixPanel state={display} error={error} side="p1" planning showCandidates={!detail?.plan_validation?.candidates} mutating={busy||demoRunning||demoBusy} onRetry={()=>void start()} onCancel={()=>void cancel()} onRefine={()=>void start(true)}/>}
    </section>}
    {detail&&<details key={display?.id} className="rounded-xl border border-white/8 bg-slate-950/30 p-3"><summary className="cursor-pointer text-sm font-semibold text-slate-200">Rendimiento en combate · movimientos, objetivos y KOs</summary><OpenVgcSingleMatchupReport detail={detail}/></details>}
    {display?.phase==="completed"&&detail&&!detail.plan_validation?.candidates&&<Button size="sm" variant="outline" disabled={busy||!ready||demoRunning||demoBusy} onClick={()=>void start()}>Comparar candidatos de ambas matrices</Button>}
    {display?.phase==="completed"&&!detail&&<div className="space-y-2 rounded-lg border border-amber-300/20 p-3 text-xs text-amber-200"><p>{detailError||"Aún no hay telemetría detallada para esta matriz."}</p><Button size="sm" variant="outline" disabled={busy||!ready} onClick={()=>void start()}>Calcular rendimiento en combate</Button></div>}
    <Dialog open={demoOpen&&!!selectedReplay} onOpenChange={setDemoOpen}><DialogContent className="max-h-[94vh] w-[96vw] max-w-[96vw] overflow-y-auto border-white/10 bg-[#070b14] text-slate-100 sm:max-w-[96vw]">
      <DialogHeader><DialogTitle>Repetición del bot</DialogTitle><DialogDescription>Partida de demostración Fast independiente de la confirmación estadística.</DialogDescription></DialogHeader>
      {selectedReplay&&<NativeSparringAnalyzer key={selectedReplay.id} record={selectedReplay}/>}
    </DialogContent></Dialog>
    {display&&error&&running&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void cancel()}>Cancelar cálculo</Button>}
    {canDemo&&<section aria-label="Repeticiones del bot" className="space-y-3 rounded-xl border border-cyan-300/20 bg-slate-950/40 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-base font-bold text-white">Repeticiones del bot <span className="ml-1 text-xs font-normal text-slate-400">{demoCurrent?.job.result?.records.length??demoCurrent?.job.completed??0}/10</span></h3><p className="text-xs text-slate-400">Fast · 5 selección libre + 5 plan evaluado · demostraciones independientes</p></div>
        {demoCurrent&&demoActive(demoCurrent.job)?<Button variant="outline" size="sm" disabled={demoBusy} onClick={()=>void cancelReplays()}>Cancelar</Button>:demoCurrent&&(demoCurrent.job.phase==="error"||demoCurrent.job.phase==="cancelled"||demoCurrent.job.result?.records.length!==10)&&<Button variant="outline" size="sm" disabled={demoBusy||demoRunning||running} onClick={()=>void generateReplays()}>Reintentar</Button>}
      </div>
      {demoError&&<p role="alert" className="text-xs text-rose-300">{demoError}</p>}
      {demoCurrent&&demoActive(demoCurrent.job)?<div className="space-y-2"><p className="text-xs text-slate-300">{demoCurrent.job.message} · {demoCurrent.job.completed??0}/10 completas</p><progress className="h-2 w-full accent-cyan-400" max={10} value={demoCurrent.job.completed??0}/></div>:!demoCurrent?<p className="text-xs text-slate-400">{demoRunning?"Esperando la generación anterior…":"Preparando automáticamente las repeticiones…"}</p>:null}
      {demoCurrent?.job.phase==="error"&&!demoError&&<p className="text-xs text-rose-300">{demoCurrent.job.message}</p>}
      {demoCurrent?.job.phase==="cancelled"&&<p className="text-xs text-slate-400">Generación cancelada. El análisis se conserva.</p>}
      {demoCurrent?.job.result&&<>
        {demoCurrent.job.result.records.length!==10&&demoCurrent.job.phase==="completed"&&<p role="status" className="text-xs text-amber-300">{demoCurrent.job.message} Puedes reintentar sin recalcular la matriz.</p>}
        <div className="grid gap-3 lg:grid-cols-2">
          {(["free","plan"] as const).map(method=>{
            const records=demoCurrent.job.result?.records.filter(r=>r.method===method)??[];
            return <div key={method} className="min-w-0 space-y-1.5">
              <h4 className="flex items-center justify-between text-xs font-semibold text-slate-200">{method==="free"?"Selección libre":detail?.plan_validation?.accepted?"Plan confirmado":"Plan evaluado (no confirmado)"}<span className="text-slate-400">{records.length}/5</span></h4>
              {records.map((record,index)=><button key={record.id} type="button" onClick={()=>{setDemoSelected(record.id);setDemoOpen(true);}} className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-slate-900/80 px-2.5 py-2 text-left hover:border-cyan-400/50">
                <span className="w-4 shrink-0 text-center text-[10px] text-slate-500">{index+1}</span>
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><strong className={"text-xs "+(record.result==="win"?"text-emerald-300":record.result==="loss"?"text-rose-300":"text-slate-200")}>{record.result==="win"?"Victoria":record.result==="loss"?"Derrota":"Empate"}</strong><span className="text-[10px] text-slate-400">{record.turns} turnos</span></div><div className="mt-1 flex items-center gap-1">{record.selection.own.map((species,i)=><Image key={i} src={getSpriteUrl(species)} alt={species} title={species} width={24} height={24} unoptimized className={"size-6 object-contain"+(i===2?" ml-2":"")}/>)}</div></div><span className="shrink-0 text-xs font-semibold text-cyan-300">Ver replay</span>
              </button>)}
              {!records.length&&<p className="text-xs text-slate-400">No hay partidas completas de este método.</p>}
            </div>;
          })}
        </div>
      </>}
    </section>}
  </section>;
}
