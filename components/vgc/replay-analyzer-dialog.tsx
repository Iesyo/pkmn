"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { Brain, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { getSpriteUrl } from "@/lib/pokemon-data";
import { serializeShowdownPaste } from "@/lib/team-builder";
import type { MatchRecord, TeamVersion } from "@/lib/types";

const API="/api/battle-lab/openvgc-replay";
type Side="p1"|"p2";
type Slot={mon:string;played?:string;played_p?:number;played_rank?:number;tier?:string;top:[string,number][];after?:{mon:string;act:string;own_pick:boolean}};
type Turn={turn:number;side:Side;win:number;slots:(Slot|null)[];field:{mine:(string|null)[];foe:(string|null)[]};search?:{skipped?:string;n?:number;costly?:number;median_gap?:number;best?:string;played?:string;best_win?:number;played_win?:number;assumed?:string[]};chance?:{skipped?:string;dice?:number;choices?:number;rolls?:{move:string;who:string;kind:string;came:string;chance:number;effect:number}[]};swing?:number|null};
type HpRow=[string,number];
type NarratedTurn={turn:number;ours?:HpRow[];theirs?:HpRow[]};
type Report={narration?:{me:Side;turns:NarratedTurn[]};replay:{players:Record<Side,string>;ots:boolean;format:string};model:{checkpoint:string;calibrated:boolean};format_name:string;species:Record<Side,string[]>;set_evidence:Record<Side,string>;guessed:boolean;bring?:Partial<Record<Side,{shown:number;assumed:string[]} | null>>;turns:Turn[];win_curve:Partial<Record<Side,[number,number][]>>;luck?:Partial<Record<Side,{net:number;turns:number}>>;fits?:Partial<Record<Side,{mon:string;spread:string;guess:string;changed:boolean}[]>>};
type Job={id:string;phase:"queued"|"running"|"completed"|"error"|"cancelled";stage?:string;message?:string;completed?:number;total?:number;elapsedSeconds?:number;result?:{mode:string;device:string;checkpoint:string;report:Report}};
const active=(j:Job|null)=>j?.phase==="queued"||j?.phase==="running";
const pct=(x:number|undefined|null)=>typeof x==="number"&&Number.isFinite(x)?(100*x).toFixed(1)+"%":"—";
const pp=(x:number|undefined|null)=>typeof x==="number"&&Number.isFinite(x)?(x>=0?"+":"")+(100*x).toFixed(1)+" pp":"—";
const box="rounded-2xl border border-white/10 bg-slate-950/60 p-4";
const evidence:Record<string,string>={paste:"Paste aportado; SP declarados",sheet_with_inferred_spreads:"Team sheet; SP inferidos",inferred:"Sets inferidos"};
function SpriteStrip({names}:{names:(string|null)[]}){return <div className="flex flex-wrap items-center gap-1">{names.filter((n):n is string=>!!n).map((n,i)=><Image key={n+i} src={getSpriteUrl(n)} alt={n} title={n} width={40} height={40} unoptimized className="size-10 rounded-lg border border-white/10 bg-slate-950 object-contain"/>)}</div>}
function Meter({title,value}:{title:string;value:number|undefined}){return <div><div className="flex justify-between gap-2 text-xs"><span>{title}</span><strong>{pct(value)}</strong></div>{value!=null&&<Progress value={Math.max(0,Math.min(100,value*100))} className="mt-1 h-1.5"/>}</div>}
function replayTurns(r:Report){
  return [...new Set([...r.turns.map(t=>t.turn),...(r.narration?.turns??[]).map(t=>t.turn)])].filter(t=>t>0).sort((a,b)=>a-b);
}
function TurnHp({r,turn}:{r:Report;turn:number}){
  const snapshot=r.narration?.turns.find(t=>t.turn===turn);
  const me=r.narration?.me;
  if(!snapshot||!me)return <section className={box}><h3 className="font-bold text-white">PS al finalizar el turno</h3><p className="mt-1 text-xs text-slate-400">No hay una lectura de PS para este turno.</p></section>;
  const sides:[Side,HpRow[]][]=[["p1",me==="p1"?snapshot.ours??[]:snapshot.theirs??[]],["p2",me==="p2"?snapshot.ours??[]:snapshot.theirs??[]]];
  return <section className={box+" space-y-3"}>
    <div><h3 className="font-bold text-white">PS al finalizar el turno {turn}</h3><p className="mt-1 text-xs text-slate-400">Últimos PS observados en el log de Showdown. Incluye Pokémon revelados, en reserva o debilitados; no asigna PS a los que aún no han aparecido.</p></div>
    <div className="grid gap-3 md:grid-cols-2">{sides.map(([side,rows])=><div key={side} className="space-y-1.5">
      <h4 className={"text-xs font-bold "+(side==="p1"?"text-emerald-300":"text-rose-300")}>{r.replay.players[side]??side}</h4>
      {rows.filter((row):row is HpRow=>Array.isArray(row)&&typeof row[0]==="string"&&typeof row[1]==="number"&&Number.isFinite(row[1])&&row[1]>=0&&row[1]<=100).map(([name,hp],i)=>{
        const bar=hp>50?"bg-emerald-400":hp>20?"bg-amber-400":"bg-rose-400";
        return <div key={name+":"+i} className={"flex min-h-10 items-center gap-2 rounded-lg border px-2 py-1 "+(side==="p1"?"border-emerald-300/10 bg-emerald-400/[0.06]":"border-rose-300/10 bg-rose-400/[0.06]")}>
          <Image src={getSpriteUrl(name)} alt="" width={30} height={30} unoptimized className={"size-8 shrink-0 object-contain "+(hp===0?"opacity-40 grayscale":"")}/>
          <span title={name} className={"min-w-0 flex-1 truncate text-xs font-semibold "+(hp===0?"text-slate-500":"text-slate-200")}>{name}</span>
          <div className="h-2 w-[28%] shrink-0 overflow-hidden rounded-full bg-white/10" role="meter" aria-label={name+" PS"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={hp}><div className={"h-full rounded-full "+bar} style={{width:hp+"%"}}/></div>
          <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-slate-200">{hp===0?"0% · KO":hp+"%"}</span>
        </div>;
      })}
      {!rows.length&&<p className="text-xs text-slate-500">Sin PS observados.</p>}
    </div>)}</div>
  </section>
}
function Curve({r,selected,onSelect}:{r:Report;selected:number;onSelect:(n:number)=>void}){
  const available=replayTurns(r), max=Math.max(1,...available), w=650,h=195;
  const x=(t:number)=>45+(t-1)/Math.max(1,max-1)*580, y=(p:number)=>155-p*130;
  return <div className={box}><h3 className="font-bold text-white">Evolución de la posición</h3><p className="text-xs text-slate-400">Estimación del modelo antes de cada turno; no es probabilidad observada.</p>
    <svg viewBox={"0 0 "+w+" "+h} className="mt-3 w-full" role="img" aria-label="Curva de estimación por turno">
      {[0,.25,.5,.75,1].map(p=><g key={p}><line x1={45} x2={625} y1={y(p)} y2={y(p)} stroke="#334155" strokeDasharray="4 4"/><text x={4} y={y(p)+4} fontSize="10" fill="#94a3b8">{p*100}%</text></g>)}
      <line x1={x(selected)} x2={x(selected)} y1={25} y2={155} stroke="#94a3b8" strokeDasharray="2 4"/>
      {(["p1","p2"] as Side[]).map(s=>{const values=r.win_curve[s]??[],color=s==="p1"?"#67e8f9":"#c4b5fd";return <g key={s}><polyline fill="none" stroke={color} strokeWidth="2.5" points={values.map(([t,p])=>x(t)+","+y(p)).join(" ")}/>{values.map(([t,p])=><circle key={t} cx={x(t)} cy={y(p)} r={t===selected?5:3} fill={color}/>)}</g>})}
      <text x={45} y={178} fontSize="11" fill="#94a3b8">Turno 1</text><text x={580} y={178} fontSize="11" fill="#94a3b8">Turno {max}</text>
    </svg><div className="flex flex-wrap gap-3 text-xs">{(["p1","p2"] as Side[]).filter(s=>r.win_curve[s]?.length).map(s=><span key={s} className={s==="p1"?"text-cyan-300":"text-violet-300"}>{r.replay.players[s]??s}</span>)}</div>
    <div className="mt-3 flex flex-wrap gap-1">{available.map(t=><Button key={t} size="sm" variant={selected===t?"default":"outline"} onClick={()=>onSelect(t)}>{t}</Button>)}</div>
  </div>
}
function ReplayReport({job}:{job:Job}){
  const result=job.result!,r=result.report;
  const [turn,setTurn]=useState(replayTurns(r)[0]??1);
  const costly=r.turns.filter(t=>t.search?.median_gap!=null&&(t.search.costly??0)>(t.search.n??0)/2).sort((a,b)=>(b.search?.median_gap??0)-(a.search?.median_gap??0));
  return <div className="space-y-4">
    <div className="grid gap-3 md:grid-cols-2">{(["p1","p2"] as Side[]).map(s=><div key={s} className={box}><h3 className="font-bold text-white">{r.replay.players[s]??s}</h3><SpriteStrip names={r.species[s]??[]}/><p className="mt-2 text-xs text-slate-400">{evidence[r.set_evidence[s]]??"Sin información de sets"}</p>{r.bring?.[s]?.assumed?.length?<p className="text-xs text-amber-300">Picks supuestos: {r.bring[s]?.assumed.join(", ")}</p>:null}</div>)}</div>
    <p className="text-xs text-slate-400">{r.format_name} · {result.checkpoint} · {result.device} · {result.mode} · {job.elapsedSeconds??"—"} s. {r.model.calibrated?"Calibración del checkpoint disponible; no garantiza precisión en M-D.":"Estimación sin calibración."} Las acciones no observadas pueden quedar sin evaluar.</p>
    <Curve r={r} selected={turn} onSelect={setTurn}/>
    {result.mode==="search"&&<section className={box}><h3 className="font-bold text-white">Decisiones que merecen revisión</h3><p className="text-xs text-slate-400">Diferencias simuladas por Search; no prueban un error humano.</p><div className="mt-2 flex flex-wrap gap-2">{costly.slice(0,6).map(t=><Button key={t.side+t.turn} variant="outline" onClick={()=>setTurn(t.turn)}>T{t.turn} · {r.replay.players[t.side]} · {pp(t.search?.median_gap)}</Button>)}</div>{costly.length===0&&<p className="mt-2 text-xs">No se identificaron diferencias mayoritarias en los turnos evaluados.</p>}{Object.entries(r.luck??{}).map(([s,l])=><p key={s} className="mt-2 text-xs text-amber-200">RNG estimado · {r.replay.players[s as Side]}: {pp(l.net)} en {l.turns} turnos evaluables (suma de efectos, no probabilidad final).</p>)}</section>}
    <h3 className="text-lg font-bold text-white">Turno {turn}</h3>
    <TurnHp r={r} turn={turn}/>
    {!r.turns.some(t=>t.turn===turn)&&<p className="text-xs text-slate-400">El log contiene este turno, pero la IA no obtuvo decisiones evaluables.</p>}
    <div className="grid gap-3 xl:grid-cols-2">{r.turns.filter(t=>t.turn===turn).map(t=><article key={t.side} className={box+" space-y-3"}><div className="flex justify-between items-start gap-2"><h4 className="font-bold text-white">{r.replay.players[t.side]}</h4><strong className="text-cyan-200">{pct(t.win)}</strong></div><div className="flex items-center justify-between gap-2"><SpriteStrip names={t.field.mine}/><span className="text-xs text-slate-500">vs</span><SpriteStrip names={t.field.foe}/></div>
      {t.slots.map((s,i)=>s&&<div key={i} className="rounded-xl border border-white/10 p-3 space-y-2"><strong className="text-sm text-white">{s.mon}</strong><p className="text-xs text-slate-300">Jugó: <b>{s.played??"No observado"}</b> · {pct(s.played_p)}{s.played_rank?" · opción #"+s.played_rank:""}</p>{s.after&&<p className="text-[10px] text-slate-500">Condicionado a {s.after.mon}: {s.after.act}{s.after.own_pick?" (supuesto IA)":""}</p>}<p className="text-xs font-bold text-cyan-200">Alternativas de la política</p>{s.top.map(([a,p])=><Meter key={a} title={a} value={p}/>)}</div>)}
      {t.search&&<div className="rounded-xl border border-violet-300/20 p-3 text-xs space-y-2"><strong className="text-violet-200">Search</strong>{t.search.skipped?<p>No evaluable: {t.search.skipped}</p>:<><p>Jugó: {t.search.played} · {pct(t.search.played_win)}</p><p>Alternativa: {t.search.best} · {pct(t.search.best_win)}</p><p>Diferencia mediana: {pp(t.search.median_gap)} · {t.search.costly}/{t.search.n} búsquedas por encima del umbral.</p>{!!t.search.assumed?.length&&<p className="text-amber-300">Acciones supuestas: {t.search.assumed.join(", ")}</p>}</>}</div>}
      {t.chance&&<div className="rounded-xl border border-amber-300/20 p-3 text-xs space-y-2"><strong className="text-amber-200">Suerte estimada</strong>{t.chance.skipped?<p>No evaluable: {t.chance.skipped}</p>:<><p>Decisiones: {pp(t.chance.choices)} · RNG: {pp(t.chance.dice)}</p>{t.chance.rolls?.map((x,i)=><p key={i}>{x.who} · {x.move} · {x.came} ({x.chance}%) · {pp(x.effect)}</p>)}</>}</div>}
    </article>)}</div>
  </div>
}
async function readJob(response:Response):Promise<Job>{const data=await response.json();if(!response.ok)throw new Error(typeof data.detail==="string"?data.detail:"Error HTTP "+response.status);return data as Job;}
export function ReplayAnalyzerDialog({match,version}:{match:MatchRecord;version:TeamVersion}){
  const [open,setOpen]=useState(false),[side,setSide]=useState<Side|"both">("both"),[mode,setMode]=useState<"fast"|"search">("fast");
  const [paste1,setPaste1]=useState(""),[paste2,setPaste2]=useState(""),[job,setJob]=useState<Job|null>(null),[id,setId]=useState(""),[starting,setStarting]=useState(false),[error,setError]=useState("");
  const key="openvgc-replay:"+match.id;
  useEffect(()=>{if(open){try{setId(sessionStorage.getItem(key)??"");}catch{}}},[open,key]);
  useEffect(()=>{if(!open||!id)return;let cancelled=false,timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{const response=await fetch(API+"/"+id,{cache:"no-store"});if(cancelled)return;if(response.status===404){try{sessionStorage.removeItem(key);}catch{}setId("");setJob(null);setError("El análisis anterior ya no está disponible en el runtime local.");return;}const j=await readJob(response);if(cancelled)return;setJob(j);setError("");if(active(j))timer=setTimeout(poll,1200);}catch(e){if(!cancelled){setError(e instanceof Error?e.message:String(e));timer=setTimeout(poll,3500);}}};void poll();return()=>{cancelled=true;clearTimeout(timer);};},[open,id,key]);
  const busy=starting||active(job);
  async function start(){if(busy)return;setStarting(true);setError("");try{const j=await readJob(await fetch(API,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({replayUrl:match.replayUrl,side,mode,paste_p1:paste1,paste_p2:paste2})}));try{sessionStorage.setItem(key,j.id);}catch{}setJob(j);setId(j.id);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setStarting(false);}}
  async function cancel(){try{setJob(await readJob(await fetch(API+"/"+id+"/cancel",{method:"POST"})));}catch(e){setError(e instanceof Error?e.message:String(e));}}
  const fill=(s:Side)=>{const paste=serializeShowdownPaste(version.pokemon,version.mechanics??["mega"]);if(s==="p1")setPaste1(paste);else setPaste2(paste);};
  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[10px] text-violet-300" title="Analizar replay con OpenVGC"><Brain className="size-3.5"/>Analizar</Button></DialogTrigger>
  <DialogContent className="max-h-[94vh] w-[96vw] max-w-[96vw] overflow-y-auto border-white/10 bg-[#070b14] text-slate-100 sm:max-w-[96vw]"><DialogHeader><DialogTitle>Analizar replay · {match.opponentName}</DialogTitle><DialogDescription className="text-slate-400">OpenVGCengine · Showdown · primera versión M-D. Esta ventana no modifica la partida ni el Team.</DialogDescription></DialogHeader>
  <section className={box+" space-y-3"}><a href={match.replayUrl} target="_blank" rel="noreferrer" className="break-all text-xs text-cyan-300">Ver replay original</a><div className="flex flex-wrap gap-2">{(["both","p1","p2"] as const).map(s=><Button key={s} disabled={busy} variant={side===s?"default":"outline"} onClick={()=>setSide(s)}>{s==="both"?"Ambos jugadores":s==="p1"?"Jugador 1":"Jugador 2"}</Button>)}{(["fast","search"] as const).map(m=><Button key={m} disabled={busy} variant={mode===m?"default":"outline"} onClick={()=>setMode(m)}>{m==="fast"?"Fast":"Search"}</Button>)}</div>
  <details><summary className="cursor-pointer text-sm text-slate-300">Pastes opcionales · confirma a qué jugador corresponde cada equipo</summary><div className="mt-3 grid gap-3 md:grid-cols-2">{(["p1","p2"] as Side[]).map(s=><div key={s}><div className="flex flex-wrap items-center justify-between gap-1"><span className="text-xs">Jugador {s==="p1"?1:2}</span><Button disabled={busy} size="sm" variant="outline" onClick={()=>fill(s)}>Usar versión guardada</Button></div><Textarea rows={5} disabled={busy} value={s==="p1"?paste1:paste2} onChange={e=>s==="p1"?setPaste1(e.target.value):setPaste2(e.target.value)} placeholder="Paste con SP y naturaleza, opcional" className="mt-2 font-mono text-xs"/></div>)}</div><p className="mt-2 text-xs text-slate-400">Si dejas el paste vacío se usarán los datos del replay y los sets/SP estimados por el motor.</p></details>
  <div className="flex gap-2"><Button disabled={busy} onClick={()=>void start()}>{starting&&<LoaderCircle className="size-4 animate-spin"/>}Analizar partida</Button>{active(job)&&<Button variant="outline" onClick={()=>void cancel()}>Cancelar</Button>}</div>
  {error&&<p className="text-xs text-rose-300">{error}</p>}{job&&<div className="space-y-2 text-xs text-slate-300"><p>{job.message} · {job.elapsedSeconds??0} s{job.total&&job.completed!=null?" · "+job.completed+"/"+job.total:""}</p>{job.total&&job.completed!=null?<Progress value={Math.min(100,100*job.completed/job.total)}/>:active(job)?<LoaderCircle className="size-4 animate-spin"/>:null}</div>}
  </section>{job?.result&&<ReplayReport key={job.id} job={job}/>}</DialogContent></Dialog>
}
