"use client";

import { useEffect, useState } from "react";
import { PositionEvaluationBar, ReplayTurnScene, ReplaySprite, buildReplayTurnControls, type VisibleSet } from "@/components/vgc/replay-turn-scene";
import { Brain, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { projectReplayPreview } from "@/lib/replay-playback.mjs";
import { Textarea } from "@/components/ui/textarea";
import { serializeShowdownPaste } from "@/lib/team-builder";
import itemIconIndex from "@/lib/pokemon-item-icon-index.json";
import type { MatchRecord, TeamVersion } from "@/lib/types";


type Side="p1"|"p2";
type Slot={mon:string;played?:string;played_p?:number;played_rank?:number;tier?:string;top:[string,number][];after?:{mon:string;act:string;own_pick:boolean}};
type Matrix={skipped?:string;rows?:string[];columns?:string[];values?:(number|null)[][];seeds?:number;unavailable?:number;actual_row?:number;actual_column?:number};
type Turn={matrix?:Matrix;turn:number;side:Side;win:number;slots:(Slot|null)[];field:{mine:(string|null)[];foe:(string|null)[]};search?:{skipped?:string;n?:number;costly?:number;median_gap?:number;hinges?:{label:string;gap:number;costly:number;n:number}[];best?:string;played?:string;best_win?:number;played_win?:number;assumed?:string[]};chance?:{skipped?:string;dice?:number;choices?:number;rolls?:{move:string;who:string;kind:string;came:string;chance:number;effect:number}[]};swing?:number|null};
type HpRow=[string,number];
type NarratedTurn={turn:number;ours?:HpRow[];theirs?:HpRow[];hp?:Record<string,number>;names?:Record<string,string>;events?:{text?:string;kind?:string}[]};
type Report={nature_evidence_version?:number;visible_sets?:Partial<Record<Side,VisibleSet[]>>;playback_log?:string;matrix_note?:string;review?:{band:number;n:number};narration?:{me:Side;result?:string;turns:NarratedTurn[]};replay:{players:Record<Side,string>;ots:boolean;format:string};model:{checkpoint:string;calibrated:boolean};format_name:string;species:Record<Side,string[]>;set_evidence:Record<Side,string>;guessed:boolean;bring?:Partial<Record<Side,{shown:number;assumed:string[]} | null>>;turns:Turn[];win_curve:Partial<Record<Side,[number,number][]>>;luck?:Partial<Record<Side,{net:number;turns:number}>>;fits?:Partial<Record<Side,{mon:string;spread:string;guess:string;changed:boolean}[]>>};
type Job={id:string;phase:"queued"|"running"|"completed"|"error"|"cancelled";stage?:string;message?:string;completed?:number;total?:number;elapsedSeconds?:number;result?:{mode:string;device:string;checkpoint:string;report:Report}};
const active=(j:Job|null)=>j?.phase==="queued"||j?.phase==="running";
const pct=(x:number|undefined|null)=>typeof x==="number"&&Number.isFinite(x)?(100*x).toFixed(1)+"%":"—";
const pp=(x:number|undefined|null)=>typeof x==="number"&&Number.isFinite(x)?(x>=0?"+":"")+(100*x).toFixed(1)+" pp":"—";
const box="rounded-2xl border border-white/10 bg-slate-950/60 p-4";
const evidence:Record<string,string>={paste:"Paste aportado; SP declarados",sheet_with_inferred_spreads:"Team sheet; SP inferidos",inferred:"Sets inferidos"};
function HeldItemIcon({item}:{item:string}){
  const id=(item??"").toLowerCase().replace(/[^a-z0-9]/g,"");
  const num=(itemIconIndex.items as Record<string,number>)[id];
  if(!Number.isInteger(num)||num<=0)return null;
  return <span role="img" aria-label={item} title={item} className="inline-block size-6 shrink-0 [image-rendering:pixelated]" style={{backgroundImage:"url(https://play.pokemonshowdown.com/sprites/itemicons-sheet.png?v1)",backgroundRepeat:"no-repeat",backgroundPosition:(-(num%16)*24)+"px "+(-Math.floor(num/16)*24)+"px"}}/>;
}
export function formatVisibleTeamPaste(sets:VisibleSet[]){
  return sets.filter(set=>(set.source==="sheet"||set.source==="paste")&&set.species?.trim()).map(set=>[
    set.species.trim()+(set.item?.trim()?" @ "+set.item.trim():""),
    ...(set.ability?.trim()?["Ability: "+set.ability.trim()]:[]),
    ...(set.nature?.trim()?[set.nature.trim()+" Nature"]:[]),
    ...(set.moves??[]).filter(move=>move?.trim()).map(move=>"- "+move.trim()),
  ].join("\n")).join("\n\n");
}
export function DeclaredRivalSetsGrid({sets,threeColumns=false}:{sets:VisibleSet[];threeColumns?:boolean}){
  return <div className={threeColumns?"grid grid-cols-2 gap-1.5 sm:grid-cols-3":"grid grid-cols-[repeat(auto-fit,minmax(min(100%,100px),1fr))] gap-1.5"} aria-label="Sets declarados del rival">
        {sets.map((set,i)=>{
          return <article key={set.species+":"+i} className="min-w-0 overflow-hidden rounded border border-slate-600/45 bg-[#19272f] p-1.5 text-[10px] leading-[1.35]">
            <div className="flex flex-col items-center gap-0.5 pb-1 text-center">
              <div className="relative flex h-10 w-full items-center justify-center"><ReplaySprite key={set.species} species={set.species} width={40} height={40} className="size-10 object-contain"/><span className="absolute bottom-0 right-0"><HeldItemIcon item={set.item}/></span></div>
              <strong className="w-full break-words text-[11px] text-slate-100">{set.species}</strong>
            </div>
            <div className="space-y-0.5 border-t border-white/10 py-1">
              <p className="break-words text-amber-200" title="Objeto">{set.item||"—"}</p>
              <p className="break-words text-cyan-200" title="Habilidad">{set.ability||"—"}</p>
              <p className="break-words text-slate-300" title="Naturaleza">{set.nature||"Naturaleza —"}</p>
            </div>
            <div className="space-y-0.5 border-t border-white/10 pt-1 text-slate-100">
              {(set.moves??[]).filter(move=>move?.trim()).map((move,j)=><p key={j} className="break-words">{move}</p>)}
              {!set.moves?.some(move=>move?.trim())&&<p className="text-slate-400">—</p>}
            </div>
          </article>;
        })}
      </div>;
}
function RivalPaste({r,side}:{r:Report;side:Side}){
  const [copyState,setCopyState]=useState<"idle"|"copied"|"manual">("idle");
  const sets=(r.visible_sets?.[side]??[]).filter(set=>(set.source==="sheet"||set.source==="paste")&&set.species?.trim());
  const paste=formatVisibleTeamPaste(sets);
  const source=sets.some(set=>set.source==="paste")?"Paste aportado · datos visibles":"Hoja abierta de Showdown";
  const missingNature=sets.some(set=>!set.nature);
  return <section className="border-t border-white/10 py-2 text-xs" aria-label="Paste del equipo rival">
    <h3 className="font-medium text-slate-200">Paste del equipo rival {paste&&<span className="ml-1 font-normal text-slate-400">· {sets.length}/6</span>}</h3>
    <div className="mt-2 space-y-2">
      {paste?<><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-slate-400">{source} · {r.replay.players[side]}</span><Button type="button" size="sm" variant="outline" className="h-7" onClick={async()=>{try{await navigator.clipboard.writeText(paste);setCopyState("copied");}catch{setCopyState("manual");}}}>{copyState==="copied"?"Copiado":"Copiar paste"}</Button></div>
      <DeclaredRivalSetsGrid sets={sets}/>
      {missingNature&&<p className="text-[10px] text-amber-200/90">{r.nature_evidence_version!==2?"Reporte anterior: abre Configuración del análisis y pulsa Analizar partida para recuperar las naturalezas.":"Naturaleza —: no consta una naturaleza explícita y no ambigua en los datos disponibles."}</p>}
      <p className="text-[10px] text-slate-400">Solo datos declarados; el paste no incluye SP ni valores no conservados.</p>
      {copyState==="manual"&&<><p role="status" className="text-slate-400">Selecciona el texto y cópialo manualmente.</p><Textarea readOnly value={paste} aria-label="Paste visible del rival" spellCheck={false} onFocus={e=>e.currentTarget.select()} className="h-32 resize-y border-white/10 bg-slate-950 font-mono text-[11px] leading-relaxed"/></>}</>:<p className="text-slate-400">No hay hoja abierta ni paste aportado para este equipo en el análisis. No se muestran sets inferidos.</p>}
    </div>
  </section>;
}
function SpriteStrip({names}:{names:(string|null)[]}){return <div className="flex flex-wrap items-center gap-1">{names.filter((n):n is string=>!!n).map((n,i)=><ReplaySprite key={n+i} species={n} width={40} height={40} className="size-10 rounded-lg border border-white/10 bg-slate-950 object-contain"/>)}</div>}
function Meter({title,value}:{title:string;value:number|undefined}){return <div><div className="flex justify-between gap-2 text-xs"><span>{title}</span><strong>{pct(value)}</strong></div>{value!=null&&<Progress value={Math.max(0,Math.min(100,value*100))} className="mt-1 h-1.5"/>}</div>}
function replayTurns(r:Report){
  return [...new Set([...r.turns.map(t=>t.turn),...(r.narration?.turns??[]).map(t=>t.turn)])].filter(t=>t>0).sort((a,b)=>a-b);
}
type Grade={label:string;cls:string;short:string};
function grade(t:Turn|undefined,band=.05):Grade{
  const neutral={label:"Sin evaluación Search",cls:"border-slate-500/30 bg-slate-500/10 text-slate-300",short:"—"};
  const s=t?.search;
  if(!s||s.skipped||s.median_gap==null||!s.n)return neutral;
  if(s.assumed?.length||s.hinges?.length)return {label:"Depende de supuestos",cls:"border-violet-300/30 bg-violet-400/10 text-violet-200",short:"?"};
  const gap=s.median_gap;
  if(gap<=.01)return {label:"Óptima entre las evaluadas",cls:"border-emerald-300/30 bg-emerald-400/15 text-emerald-200",short:"✓"};
  if(gap<=band)return {label:"Alternativa cercana",cls:"border-cyan-300/30 bg-cyan-400/10 text-cyan-200",short:"≈"};
  if((s.costly??0)<=s.n/2)return {label:"Diferencia incierta",cls:"border-violet-300/30 bg-violet-400/10 text-violet-200",short:"?"};
  if(gap<=.15)return {label:"Decisión mejorable",cls:"border-amber-300/30 bg-amber-400/15 text-amber-200",short:"!"};
  if(gap<=.25)return {label:"Diferencia importante",cls:"border-orange-300/30 bg-orange-400/15 text-orange-200",short:"!!"};
  return {label:"Diferencia crítica",cls:"border-rose-300/30 bg-rose-400/15 text-rose-200",short:"!!!"};
}
const cleanName=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,"");
function observedHp(r:Report,turn:number,side:Side,name:string){
  const snap=r.narration?.turns.find(t=>t.turn===turn-1);
  if(!snap)return {species:name,hp:undefined as number|undefined};
  const matches=Object.entries(snap.hp??{}).filter(([key])=>key.startsWith(side+":")&&[key.slice(3),snap.names?.[key]??""].some(n=>cleanName(n)===cleanName(name)));
  if(matches.length===1){const [key,hp]=matches[0];return {species:snap.names?.[key]??name,hp:Number.isFinite(hp)&&hp>=0&&hp<=100?hp:undefined};}
  const rows=(r.narration?.me===side?snap.ours:snap.theirs)??[];
  const found=rows.filter(([n])=>cleanName(n)===cleanName(name));
  return {species:name,hp:found.length===1&&Number.isFinite(found[0][1])&&found[0][1]>=0&&found[0][1]<=100?found[0][1]:undefined};
}
function Battlefield({r,t,side}:{r:Report;t:Turn|undefined;side:Side}){
  const other:Side=side==="p1"?"p2":"p1";
  if(!t)return <div className={box}><h3 className="font-bold">Campo al inicio del turno</h3><p className="mt-2 text-xs text-slate-400">No hay una posición evaluable para esta perspectiva.</p></div>;
  const line=(s:Side,names:(string|null)[]) => <div className="space-y-2">
    <p className={"text-xs font-bold "+(s===side?"text-emerald-200":"text-rose-200")}>{r.replay.players[s]??s}</p>
    <div className="grid grid-cols-2 gap-2">{[0,1].map(i=>{const name=names[i];if(!name)return <div key={i} className="flex min-h-28 items-center justify-center rounded-xl border border-dashed border-white/10 text-xs text-slate-500">Sin activo</div>;const {species,hp}=observedHp(r,t.turn,s,name);return <div key={i} className="rounded-xl border border-white/10 bg-black/20 p-2 text-center">
      <ReplaySprite key={species} species={species} width={84} height={84} className="mx-auto size-20 object-contain"/><p className="truncate text-xs font-bold" title={name}>{species}</p>
      <div className="mt-2 flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-black/40">{hp!=null&&<div className={"h-full "+(hp>50?"bg-emerald-400":hp>20?"bg-amber-400":"bg-rose-400")} style={{width:hp+"%"}}/>}</div><span className="text-[11px] font-mono">{hp==null?"—":hp+"%"}</span></div></div>})}</div>
    </div>;
  return <section className={box+" space-y-3"}><div><h3 className="font-bold text-white">Campo al inicio del turno {t.turn}</h3><p className="text-xs text-slate-400">Activos reconstruidos y últimos PS observados antes de decidir.</p></div><div className="space-y-3 rounded-2xl border border-emerald-300/15 bg-gradient-to-b from-slate-900 to-emerald-950/35 p-3">{line(other,t.field.foe)}<div className="border-t border-dashed border-emerald-300/25"/>{line(side,t.field.mine)}</div><Meter title={"Valor de la posición · "+(r.replay.players[side]??side)} value={t.win}/></section>
}
function JointReview({t,band}:{t:Turn;band:number}){
  const s=t.search,g=grade(t,band);
  if(!s||s.skipped)return <div className={box}><p className="text-sm font-bold">Comparación de decisiones conjuntas</p><p className="mt-1 text-xs text-slate-400">{s?.skipped??"Disponible con Search. Fast muestra preferencias de la política, no pérdidas de valor."}</p></div>;
  return <section className={box+" space-y-3"}><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-white">Evaluación de la decisión</h3><span className={"rounded-full border px-2 py-1 text-xs font-bold "+g.cls}>{g.label}</span></div><div className="grid gap-2 sm:grid-cols-2">{[{name:"Jugada registrada",action:s.played,value:s.played_win},{name:"Alternativa de Search",action:s.best,value:s.best_win}].map((x,i)=><div key={x.name} className={"rounded-xl border p-3 "+(i?"border-emerald-300/20 bg-emerald-400/5":"border-white/10 bg-white/5")}><p className="text-[11px] text-slate-400">{x.name}</p><p className="mt-2 min-h-10 text-sm font-semibold text-white">{x.action??"No observado"}</p><strong className="mt-2 block text-2xl font-black">{pct(x.value)}</strong><p className="text-[10px] text-slate-400">Valor estimado por Search</p></div>)}</div><p className="text-sm font-semibold">Diferencia mediana: {pp(s.median_gap)} · {s.costly}/{s.n} búsquedas por encima de {Math.round(band*100)} pp</p>{!!s.assumed?.length&&<p className="text-xs text-amber-300">Acciones no observadas: {s.assumed.join(", ")}</p>}{s.hinges?.map((h,i)=><p key={i} className="text-xs text-violet-200">Sensibilidad a {h.label} · {pp(h.gap)}</p>)}<p className="text-[10px] text-slate-400">Las medianas de las dos jugadas y la mediana de sus diferencias pueden no coincidir exactamente. No implica un error humano demostrado.</p></section>
}
function MatrixView({t,note}:{t:Turn;note?:string}){
  const [selection,setSelection]=useState<[number,number]>([0,0]);
  const m=t.matrix;
  if(!m?.values||!m.rows||!m.columns)return <section className={box}><h3 className="font-bold text-white">Matriz de respuestas</h3><p className="mt-1 text-xs text-slate-400">{m?.skipped??note??"Disponible en turnos seleccionados del modo Search."}</p></section>;
  return <section className={box+" space-y-3"}><h3 className="font-bold text-white">Matriz de respuestas del rival</h3><p className="text-xs text-slate-400">Valor posterior a un turno, condicionado a ambas acciones. {m.seeds} muestras por celda con semillas comunes. Los SP y reservas rivales pueden ser inferidos. No es una simulación hasta el final. Selecciona una celda para estudiar ese escenario.</p><div className="overflow-x-auto"><table className="w-full min-w-[480px] border-separate border-spacing-1 text-left text-[11px]"><thead><tr><th className="p-2 text-slate-400">Tu acción / Rival</th>{m.columns.map((a,i)=><th key={i} className="min-w-28 rounded-lg bg-slate-800/70 p-2 align-top font-medium">{i===m.actual_column&&<span className="mb-1 block text-cyan-300">Real</span>}{a}</th>)}</tr></thead><tbody>{m.rows.map((a,i)=><tr key={i}><th className="min-w-28 rounded-lg bg-slate-800/70 p-2 font-medium">{i===m.actual_row&&<span className="mb-1 block text-cyan-300">Real</span>}{a}</th>{m.values![i].map((v,j)=><td key={j} className={"rounded-lg p-3 text-center font-mono text-sm font-bold "+(v==null?"bg-slate-800 text-slate-400":v>=.60?"bg-emerald-500/20 text-emerald-200":v>=.45?"bg-amber-500/15 text-amber-200":"bg-rose-500/20 text-rose-200")+(selection[0]===i&&selection[1]===j?" ring-2 ring-white":i===m.actual_row&&j===m.actual_column?" ring-1 ring-cyan-300":"")}><button type="button" className="w-full rounded focus-visible:outline focus-visible:outline-cyan-300" aria-pressed={selection[0]===i&&selection[1]===j} onClick={()=>setSelection([i,j])}>{pct(v)}</button></td>)}</tr>)}</tbody></table></div><div className="rounded-xl border border-white/10 bg-slate-900/60 p-3 text-xs space-y-2"><p className="font-bold text-cyan-200">Escenario seleccionado</p><p>{m.rows[selection[0]]}</p><p className="text-slate-400">Contra: {m.columns[selection[1]]}</p><strong className="block text-lg text-white">{pct(m.values[selection[0]]?.[selection[1]])}</strong><p>Comparación con la combinación real: {m.values[selection[0]]?.[selection[1]]!=null&&m.values[0]?.[0]!=null?pp(m.values[selection[0]][selection[1]]!-m.values[0][0]!):"No evaluable"}</p></div>{!!m.unavailable&&<p className="text-xs text-amber-300">{m.unavailable} combinaciones no evaluables; no se rellenaron con supuestos.</p>}</section>
}
function Curve({r,selected,onSelect,side,practice}:{r:Report;selected:number;onSelect:(n:number)=>void;side:Side;practice:boolean}){
  const available=replayTurns(r), max=Math.max(1,...available);
  const x=(t:number)=>12+(t-1)/Math.max(1,max-1)*296, y=(p:number)=>98-p*88;
  const points=(r.win_curve[side]??[]).filter(([t,p])=>(!practice||t<=selected)&&Number.isFinite(p));
  const line=points.map(([t,p])=>x(t)+","+y(p)).join(" ");
  const fill=points.length?x(points[0][0])+",98 "+line+" "+x(points[points.length-1][0])+",98":"";
  return <div className="space-y-1">
    <div className="flex justify-between gap-1 text-xs"><strong>Victoria estimada</strong><span className="text-slate-400">{r.replay.players[side]}</span></div>
    <svg viewBox="0 0 320 108" className="w-full rounded-sm bg-[#33442f]" role="img" aria-label="Valor estimado por turno">
      <polygon points={fill} fill="#a9bb97"/>
      <polyline points={line} fill="none" stroke="#e2e9da" strokeWidth="1.5"/>
      <line x1={x(selected)} x2={x(selected)} y1={0} y2={108} stroke="#f1f5e9" strokeWidth="1"/>
      {points.map(([t,p])=><circle key={t} cx={x(t)} cy={y(p)} r={t===selected?4:2} fill="#34452f" stroke="#f1f5e9"/>)}
    </svg>
    <div className="flex flex-wrap justify-between gap-0.5">{available.map(t=>{const g=grade(practice?undefined:r.turns.find(v=>v.turn===t&&v.side===side),r.review?.band);return <button type="button" key={t} title={g.label} aria-pressed={selected===t} onClick={()=>onSelect(t)} className={"min-w-6 rounded px-1 py-1 text-[10px] "+g.cls+(selected===t?" ring-1 ring-cyan-300 font-bold":"")}>{t}</button>})}</div>
  </div>;
}

function ActionLine({action,compact=false}:{action?:string;compact?:boolean}){
  if(!action)return <span>—</span>;
  return <span className={"inline-flex flex-wrap items-center "+(compact?"gap-x-1.5 gap-y-0":"gap-1.5")}>{action.split(" · ").map((part,i)=>{const colon=part.indexOf(": "),mon=colon>=0?part.slice(0,colon):"",move=colon>=0?part.slice(colon+2):part;return <span key={i} className={"inline-flex min-w-0 flex-wrap items-baseline "+(compact?"gap-x-1 gap-y-0":"gap-1")}>{mon&&<span className={compact?"font-semibold text-slate-700":"font-medium text-slate-300"}>{mon}</span>}<span className={compact?"rounded bg-slate-700/[0.07] px-1 text-[11px] leading-[14px] font-medium":"rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 text-[11px]"}>{move}</span></span>})}</span>;
}
function LookAhead({t,note}:{t:Turn;note?:string}){
  const m=t.matrix;
  const [selected,setSelected]=useState(0);
  if(!m?.rows||!m.columns||!m.values)return <p className="py-2 text-xs text-slate-400">{m?.skipped??note??"Sin respuestas calculadas para este turno."}</p>;
  const real=m.actual_row??0, actual=m.actual_column??0;
  const alternatives=m.rows.map((_,i)=>i).filter(i=>i!==real);
  const best=alternatives.includes(selected)?selected:alternatives[0];
  return <div className="space-y-2 text-xs">
    {best!=null&&<label className="block text-slate-400">Comparar alternativa
      <select className="mt-1 w-full rounded border border-white/10 bg-slate-900 p-1.5 text-slate-100" value={best} onChange={e=>setSelected(Number(e.target.value))}>
        {alternatives.map(i=><option key={i} value={i}>{m.rows![i]}</option>)}
      </select>
    </label>}
    <table className="w-full table-fixed text-left text-[11px]"><thead className="text-slate-400"><tr><th className="w-[64%] py-1 font-medium">Si el rival juega</th><th className="text-right font-medium">Real</th><th className="text-right font-medium">Alt.</th></tr></thead>
      <tbody>{m.columns.map((action,j)=>{const played=m.values?.[real]?.[j],alt=best==null?undefined:m.values?.[best]?.[j];return <tr key={j} className={"border-t border-white/10 "+(j===actual?"bg-white/[0.06]":"")}><td className="break-words py-2 pr-1"><ActionLine action={action}/>{j===actual&&<span className="block text-[10px] text-slate-400">Lo que hizo</span>}</td><td className="text-right font-mono">{pct(played)}</td><td className={"text-right font-mono "+(played!=null&&alt!=null&&alt>played?"font-bold text-emerald-200":"")}>{pct(alt)}</td></tr>})}</tbody>
    </table>
    <p className="text-[10px] text-slate-400">Valor tras un turno · {m.seeds??"—"} muestras. Alternativas evaluadas, no todas las posibles.</p>
  </div>;
}

function ReplayOpeningPreview({r,side,practice,onStart,canStart}:{r:Report;side:Side;practice:boolean;onStart:()=>void;canStart:boolean}){
  const other:Side=side==="p1"?"p2":"p1";
  const team=(s:Side)=>{
    const data=projectReplayPreview(r.playback_log,r.species[s]??[],s);
    const first=r.turns.find(t=>t.turn===1&&t.side===s);
    const reported=first?.field.mine??r.turns.find(t=>t.turn===1&&t.side!==s)?.field.foe??[];
    const reportedLeads=!data.hasEvidence?reported.filter((n):n is string=>!!n):[];
    const leads=data.leads.length?data.leads:reportedLeads;
    const groups=practice?[{label:"Leads",names:leads,dim:false},{label:"Team Preview",names:(r.species[s]??[]).filter(n=>!leads.includes(n)),dim:false}]:[
      {label:reportedLeads.length?"Leads reportados":"Leads",names:leads,dim:false},
      {label:data.unassigned.length?"Observados (rol incierto)":"Back observado",names:data.unassigned.length?data.unassigned:data.back,dim:false},
      {label:data.leftOut?"No traídos":"No vistos",names:data.hasEvidence?data.unseen:(r.species[s]??[]).filter(n=>!leads.includes(n)),dim:true},
    ];
    return <section className="min-w-0" aria-label={r.replay.players[s]+" · selección inicial"}>
      <p className="mb-3 text-center text-xs font-semibold text-[#52684c]">{r.replay.players[s]}</p>
      <div className={"grid gap-2 "+(practice?"grid-cols-2":"grid-cols-3")}>{groups.map(group=><div key={group.label} className="min-w-0 text-center">
        <p className={"mb-2 text-xs font-semibold "+(group.dim?"text-slate-500":"text-[#52684c]")}>{group.label}</p>
        <div className="flex flex-wrap items-center justify-center gap-1">{group.names.length?group.names.map((name,i)=><div key={name+":"+i} title={name} className={group.dim?"opacity-40":""}><ReplaySprite species={name} width={112} height={112} className="h-[clamp(44px,10vh,110px)] w-auto max-w-full object-contain [image-rendering:pixelated]"/><p className="max-w-28 break-words text-[10px] font-medium">{name}</p></div>):<span className="text-xs text-slate-500">—</span>}</div>
      </div>)}</div>
    </section>;
  };
  const own=projectReplayPreview(r.playback_log,r.species[side]??[],side);
  return <div className="relative flex min-h-[clamp(460px,60vh,650px)] flex-col justify-between gap-5 rounded-sm border border-[#c8d2c2] bg-[#e2e8e4] px-3 py-4 text-slate-800" aria-label="Vista previa del análisis">
    {team(other)}{team(side)}
    {!practice&&<div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[#34452f]"><strong>Tu selección</strong><span>Lead: {own.leads.join(" + ")||"No confirmado"}</span><span>Back: {own.back.join(" + ")||"No observado"}</span></div>}
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[10px] text-slate-600">{practice?"Las reservas observadas se ocultan durante la práctica.":"Selección reconstruida del replay; no visto no significa necesariamente no traído."}</p><Button type="button" size="sm" disabled={!canStart} className="border border-[#889b7e] bg-[#a9bb97] text-[#34452f] hover:bg-[#b9c9aa]" onClick={onStart}>Comenzar análisis</Button></div>
  </div>;
}

type PreviewPick={lead:string[];back:string[];probability:number;actual:boolean};
type PreviewMatrix={cache_fingerprint?:string;skipped?:string;rows?:PreviewPick[];columns?:PreviewPick[];matrix?:(number|null)[][];counts?:number[][];games_per_cell?:number;min_games_per_cell?:number;preliminary?:boolean;cached_samples?:number;simulated_samples?:number;refinement_cells?:number;refinement_available?:boolean;reused_cells?:number;simulated_cells?:number;coverage?:Record<Side,number>;evidence?:Record<Side,string>};
export type PreviewJob={id:string;stage?:string;phase:"queued"|"running"|"completed"|"error"|"cancelled";message?:string;completed?:number;total?:number;elapsedSeconds?:number;refinementError?:string;result?:{report?:{preview_matrix?:PreviewMatrix}}};
function PreviewPickIcons({pick}:{pick:PreviewPick}){
  return <span className="inline-flex shrink-0 items-center gap-0.5" title={"Lead: "+pick.lead.join(" + ")+" · Back: "+pick.back.join(" + ")}>
    {[pick.lead,pick.back].map((group,i)=><span key={i} className={"inline-flex "+(i?"border-l border-slate-400/40 pl-0.5":"")}>{group.map((n,j)=><ReplaySprite key={j} species={n} width={28} height={28} className="size-7 object-contain"/>)}</span>)}
  </span>;
}
export function PreviewMatrixPanel({state,error,side,onRetry,onCancel,onRefine,mutating,planning=false,showCandidates=true}:{state:PreviewJob|null;error:string;side:Side;onRetry:()=>void;onCancel:()=>void;onRefine:()=>void;mutating:boolean;planning?:boolean;showCandidates?:boolean}){
  const data=state?.result?.report?.preview_matrix;
  const surface=planning?"rounded-2xl border border-white/10 bg-slate-950/40 text-slate-100":"rounded-sm border border-[#c8d2c2] bg-[#e2e8e4] text-slate-800 xl:h-full";
  const muted=planning?"text-slate-400":"text-slate-600";
  const tableHead=planning?"bg-slate-900":"bg-[#e2e8e4]";
  if(data?.skipped)return <section className={surface+" p-3 text-xs"}><strong>Matriz de selección</strong><p className="mt-2">{data.skipped}</p></section>;
  if(!data?.rows||!data.columns||!data.matrix){
    const running=state?.phase==="queued"||state?.phase==="running";
    return <section className={surface+" space-y-2 p-3 text-xs"}><strong>Matriz de selección</strong><p className={muted}>{error||state?.message||"Preparando matriz..."}</p>
      {running&&state&&<><Progress value={state.total?Math.min(100,100*(state.completed??0)/state.total):undefined}/><p>{state.total?Math.floor(100*(state.completed??0)/state.total)+"% · "+(state.completed??0)+"/"+state.total:"Preparando motor…"} · {Math.round(state.elapsedSeconds??0)} s transcurridos</p><Button size="sm" variant="outline" disabled={mutating} onClick={onCancel}>Cancelar</Button></>}
      {!running&&(error||state?.phase==="error"||state?.phase==="cancelled")&&<Button size="sm" variant="outline" disabled={mutating} onClick={onRetry}>Calcular matriz</Button>}
    </section>;
  }
  const running=state?.phase==="queued"||state?.phase==="running";
  const rows=side==="p1"?data.rows:data.columns,cols=side==="p1"?data.columns:data.rows;
  const matrix=data.matrix,cell=(i:number,j:number)=>{const v=side==="p1"?matrix[i]?.[j]:matrix[j]?.[i];return v==null?null:side==="p1"?v:1-v;};
  const samples=(i:number,j:number)=>side==="p1"?data.counts?.[i]?.[j]:data.counts?.[j]?.[i];
  const weight=cols.reduce((n,c)=>n+c.probability,0);
  const scores=rows.map((_,i)=>cols.every((_,j)=>cell(i,j)!=null)&&weight>0?cols.reduce((n,c,j)=>n+c.probability*cell(i,j)!,0)/weight:null);
  const sorted=rows.map((_,i)=>i).sort((a,b)=>(scores[b]??-1)-(scores[a]??-1));
  const color=(v:number|null)=>planning?(v==null?"transparent":v>=.5?"rgba(16,185,129,"+(0.09+(v-.5)*.85)+")":"rgba(244,63,94,"+(0.09+(.5-v)*.85)+")"):v==null?"#e2e8e4":v>=.5?"rgba(110,151,91,"+(0.12+(v-.5)*1.25)+")":"rgba(194,113,94,"+(0.12+(.5-v)*1.25)+")";
  return <section aria-label="Matriz de selección" className={surface+" flex min-h-0 min-w-0 flex-col "+(planning?"p-4":"p-2")}>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-1"><h3 className="text-sm font-bold">Matriz de selección</h3>{!running&&data.refinement_available&&<Button size="sm" variant="outline" disabled={mutating} onClick={onRefine}>Refinar matriz</Button>}</div><p className={"text-[10px] "+muted}>Victoria estimada por self-play Fast · {data.min_games_per_cell?data.min_games_per_cell+"–":""}{data.games_per_cell} partidas/cruce · cobertura rival {pct(data.coverage?.[side==="p1"?"p2":"p1"])}{data.reused_cells!=null&&<> · {data.reused_cells} cruces reutilizados / {data.simulated_cells} nuevos</>}{data.cached_samples!=null&&<> · {data.cached_samples} muestras reutilizadas / {data.simulated_samples} nuevas</>}</p>
    {!running&&(error||state?.refinementError)&&<p className={"text-xs "+(planning?"text-rose-300":"text-rose-700")}>{error||state?.refinementError} · Se conserva la matriz inicial.</p>}
    {running&&state&&<div className="shrink-0 space-y-1 py-1 text-[11px]"><strong>{planning&&state.stage==="matchup_detail"?<>Matriz terminada · {state.message}</>:<>Preliminar · {state.message}</>}</strong><Progress value={state.total?Math.min(100,100*(state.completed??0)/state.total):undefined}/><div className="flex items-center justify-between"><span>{Math.round(state.elapsedSeconds??0)} s transcurridos</span><Button size="sm" variant="outline" disabled={mutating} onClick={onCancel}>Cancelar</Button></div>{error&&<p>{error}</p>}</div>}
    {planning&&showCandidates&&<div className="my-4 grid gap-3 lg:grid-cols-3">{sorted.filter(i=>scores[i]!=null).slice(0,3).map((i,rank)=><div key={i} className={"min-w-0 rounded-xl border p-3 "+(rank===0?"border-cyan-300/25 bg-cyan-300/[0.06]":"border-white/8 bg-white/[0.025]")}><div className="flex items-center justify-between gap-1"><strong className={"text-[11px] "+(rank===0?"text-cyan-200":"text-slate-300")}>{"Candidato de matriz "+(rank+1)}</strong><strong className="text-lg font-black tabular-nums text-white">{pct(scores[i])}</strong></div><div className="mt-3 grid grid-cols-2 gap-2 text-[10px] text-slate-300"><div className="min-w-0"><span className="font-semibold text-cyan-300">Lead</span><div className="flex">{rows[i].lead.map((n,k)=><ReplaySprite key={k} species={n} width={32} height={32} className="size-8 object-contain"/>)}</div><span>{rows[i].lead.join(" + ")}</span></div><div className="min-w-0 border-l border-white/10 pl-2"><span className="font-semibold text-violet-300">Backline</span><div className="flex">{rows[i].back.map((n,k)=><ReplaySprite key={k} species={n} width={32} height={32} className="size-8 object-contain"/>)}</div><span>{rows[i].back.join(" + ")}</span></div></div></div>)}</div>}
    <div className={planning?"mt-2 min-w-0 max-h-[520px] overflow-auto rounded-lg border border-white/10":"mt-2 min-h-0 min-w-0 max-h-[62vh] overflow-auto xl:max-h-none xl:flex-1"}><table className="min-h-full min-w-full border-collapse text-[10px]"><thead className={"sticky top-0 z-20 "+tableHead}><tr><th className={"sticky left-0 z-30 px-1 text-left "+tableHead}>Tu selección</th><th className="px-1">Win</th>{cols.map((c,j)=><th key={j} className={"min-w-[60px] border border-slate-400/25 p-0.5 "+(c.actual?"outline outline-2 -outline-offset-2 outline-[#52684c]":"")}><div className="flex flex-col items-center"><span className="inline-flex">{c.lead.map((n,k)=><ReplaySprite key={k} species={n} width={28} height={28} className="size-7 object-contain"/>)}</span><span className="inline-flex">{c.back.map((n,k)=><ReplaySprite key={k} species={n} width={28} height={28} className="size-7 object-contain"/>)}</span><span>{pct(c.probability)}{c.actual?" · Real":""}</span></div></th>)}</tr></thead>
    <tbody>{sorted.map(i=><tr key={i} className={rows[i].actual?"outline outline-2 -outline-offset-2 outline-[#52684c]":""}><th className={"sticky left-0 z-10 border border-slate-400/25 px-1 text-left "+tableHead}><PreviewPickIcons pick={rows[i]}/>{rows[i].actual&&<span className="block">Real</span>}</th><td className="border border-slate-400/25 px-1 text-center font-bold">{pct(scores[i])}</td>{cols.map((c,j)=>{const v=cell(i,j);return <td key={j} title={(samples(i,j)??0)+" partidas completadas · "+(v==null?"sin estimación":pct(v))} style={{backgroundColor:color(v),opacity:data.min_games_per_cell&&v!=null&&(samples(i,j)??0)<(data.games_per_cell??64)?0.65:1}} className={"border border-slate-400/25 px-1 text-center tabular-nums "+(c.actual?"outline outline-1 -outline-offset-1 outline-[#52684c]":"")}>{v==null?"—":Math.round(v*100)}</td>;})}</tr>)}</tbody></table></div>
    <p className={"mt-3 shrink-0 text-[10px] leading-5 "+muted}>Win ponderado por la distribución de selecciones evaluadas del rival; los porcentajes de cabecera son preferencias del modelo. {data.min_games_per_cell?"Celdas atenuadas: 16 muestras (incertidumbre aproximada ±25 puntos); refinadas: 64 (±12 puntos), cerca del 50% y bajo independencia. El refinamiento es selectivo y no garantiza el mejor pick.":"64 muestras tienen incertidumbre estadística (aprox. ±12 puntos al 95% cerca del 50%, si fueran independientes)."} {Object.values(data.evidence??{}).includes("inferred_spreads")?"SP/naturalezas no publicados inferidos. ":""}— indica cruce incompleto. {planning?"Ranking condicionado a las opciones evaluadas, no a partidas reales.":"Recuadro: selección real confirmada."}</p>
  </section>;
}
function usePreviewMatrix(api:string,enabled:boolean){
  const [state,setState]=useState<PreviewJob|null>(null),[error,setError]=useState(""),[refresh,setRefresh]=useState(0),[mutating,setMutating]=useState(false);
  const running=state?.phase==="queued"||state?.phase==="running";
  const track=enabled||running;
  useEffect(()=>{
    if(!track||mutating)return;
    let stopped=false,timer:ReturnType<typeof setTimeout>;
    const request=async(method:string)=>{
      const response=await fetch(api,{method,cache:"no-store"});
      const body=await response.json();
      if(!response.ok)throw new Error(body.error??body.detail??"No se pudo consultar la matriz.");
      return body as PreviewJob|null;
    };
    const poll=async()=>{
      try{
        let next=await request("GET");
        if(stopped)return;
        if(!next&&enabled)next=await request("POST");
        if(stopped)return;
        setState(next);setError("");
        if(next?.phase==="queued"||next?.phase==="running")timer=setTimeout(poll,1500);
      }catch(e){if(!stopped){setError(e instanceof Error?e.message:String(e));if(running)timer=setTimeout(poll,3000);}}
    };
    void poll();return()=>{stopped=true;clearTimeout(timer);};
  },[api,track,refresh,enabled,mutating,running]);
  async function mutate(method:string,refine=false){
    if(mutating)return;
    setMutating(true);
    try{setError("");const response=await fetch(refine?api+"?refine=1":api,{method});const body=await response.json();if(!response.ok)throw new Error(body.error??"Error de matriz");setState(body);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setMutating(false);setRefresh(n=>n+1);}
  }
  return {state,error,mutating,onRetry:()=>void mutate("POST"),onCancel:()=>void mutate("DELETE"),onRefine:()=>void mutate("POST",true)};
}

function ReplayReport({job,ownSide,matchId}:{job:Job;ownSide:Side|null;matchId:string}){
  const result=job.result!,r=result.report;
  const available=[0,...replayTurns(r)];
  const [turn,setTurn]=useState(0);
  const opening=turn===0;
  const [autoPlayTurn,setAutoPlayTurn]=useState<number|null>(null);
  const [side,setSide]=useState<Side>(()=>ownSide&&r.turns.some(t=>t.side===ownSide)?ownSide:r.turns[0]?.side??"p1");
  const [practice,setPractice]=useState(false),[revealed,setRevealed]=useState(false);
  const previewMatrix=usePreviewMatrix("/api/matches/"+encodeURIComponent(matchId)+"/analysis/"+encodeURIComponent(job.id)+"/preview-matrix",opening&&!practice);
  const focus=r.turns.find(t=>t.turn===turn&&t.side===side);
  const hidden=practice&&!revealed;
  const chooseTurn=(n:number)=>{if(n===turn||!available.includes(n))return;setAutoPlayTurn(practice||n===0?null:n);setTurn(n);setRevealed(false);};
  const chooseSide=(s:Side)=>{if(s===side)return;setAutoPlayTurn(null);setSide(s);setRevealed(false);};
  const position=opening?(practice?undefined:r.turns.find(t=>t.turn===1&&t.side===side)?.win):focus?.win, other:Side=side==="p1"?"p2":"p1";
  const g=grade(focus,r.review?.band);
  const search=focus?.search;
  const individualSlots=focus?.slots.filter((s):s is Slot=>!!s)??[];
  const decisionOverlay=!hidden&&search&&!search.skipped?<section aria-label="Comparación de jugadas" className="grid grid-cols-2 gap-1 text-slate-800">
    {[{label:"Tu jugada",action:search.played,value:search.played_win,cls:"border-slate-500/20 bg-white/45"},{label:"Mejor alternativa",action:search.best,value:search.best_win,cls:"border-[#7c9271]/30 bg-[#c8d9ba]/55"}].map(item=><div key={item.label} className={"flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0 rounded border px-1.5 py-0.5 text-[11px] leading-[14px] "+item.cls}>
      <strong className="shrink-0 whitespace-nowrap">{item.label}</strong>
      <span className="min-w-0 flex-1 basis-[160px] break-words"><ActionLine action={item.action} compact/></span>
      <strong className="ml-auto shrink-0 whitespace-nowrap font-mono tabular-nums">{pct(item.value)}</strong>
    </div>)}
  </section>:!hidden&&individualSlots.length>0?<section aria-label="Recomendaciones individuales de la IA" className="grid grid-cols-2 gap-1 text-slate-800">
    {individualSlots.map((slot,j)=><div key={j} className={"flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0 rounded border border-slate-500/20 bg-white/45 px-1.5 py-0.5 text-[11px] leading-[14px] "+(individualSlots.length===1?"col-span-2":"")}>
      <strong className="shrink-0">{slot.mon}</strong>
      <span className="min-w-0 flex-1 break-words text-slate-700">{slot.played??"No observado"}</span>
      <span className="ml-auto min-w-0 break-words rounded bg-[#c8d9ba]/55 px-1 font-medium text-[#34452f]" title="Preferencia de la política de la IA, no probabilidad de victoria">IA: {slot.top[0]?.[0]??"—"} · <strong className="whitespace-nowrap font-mono tabular-nums">{pct(slot.top[0]?.[1])}</strong></span>
    </div>)}
  </section>:undefined;
  const events=r.narration?.turns.find(t=>t.turn===turn)?.events??[];
  const turnControls=buildReplayTurnControls(available,turn,chooseTurn);
  const perspectiveControls=<div className="flex flex-wrap items-center justify-end gap-2"><div className="flex flex-wrap gap-1">{(["p1","p2"] as Side[]).filter(s=>r.turns.some(t=>t.side===s)).map(s=><Button key={s} size="sm" variant={side===s?"default":"outline"} onClick={()=>chooseSide(s)}>{r.replay.players[s]}</Button>)}<Button size="sm" variant={practice?"default":"outline"} onClick={()=>{setAutoPlayTurn(null);setPractice(v=>!v);setRevealed(false);}}>Practicar</Button></div></div>;
  const resultLabel=(s:Side)=>r.narration?.result===r.replay.players[s]?"WIN":r.narration?.result===r.replay.players[s==="p1"?"p2":"p1"]?"LOSS":"";
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
      {(["p1","p2"] as Side[]).map(s=><div key={s} className="flex flex-wrap items-center gap-2"><button type="button" onClick={()=>{if(r.turns.some(t=>t.side===s))chooseSide(s);}} disabled={!r.turns.some(t=>t.side===s)} className={"text-sm font-bold "+(side===s?"text-cyan-200":"text-slate-300")}>{r.replay.players[s]} {resultLabel(s)}</button><SpriteStrip names={r.species[s]??[]}/></div>)}
    </div>
    {opening&&<div className="grid gap-3 xl:grid-cols-[minmax(0,2.65fr)_minmax(280px,1fr)]"><div>{perspectiveControls}</div></div>}
    <div className={"grid gap-3 xl:grid-cols-[minmax(0,2.65fr)_minmax(280px,1fr)] "+(opening?"items-stretch":"items-start")}>
      <main className="min-w-0 space-y-2">
        {!opening&&perspectiveControls}
        <div className="flex gap-2">
          {position!=null&&Number.isFinite(position)&&<PositionEvaluationBar score={position} className={opening?"hidden sm:block":"mb-12 hidden sm:block"} label={opening?"Valor estimado al inicio del turno 1; no evaluación de selección":"Valor estimado al inicio; rival = complemento"}/>}
          <div className="min-w-0 flex-1">{opening?<div><ReplayOpeningPreview r={r} side={side} practice={practice} canStart={available.length>1} onStart={()=>chooseTurn(available[1])}/></div>:r.playback_log?<ReplayTurnScene key={turn+":"+side} log={r.playback_log} turn={turn} side={side} players={r.replay.players} visibleSets={r.visible_sets} allowPlayback={!hidden} autoPlay={!practice&&autoPlayTurn===turn} turnControls={turnControls} rosterSpecies={r.species} decisionOverlay={decisionOverlay}/>:<div><Battlefield r={r} t={focus} side={side}/>{decisionOverlay&&<div className="mt-2">{decisionOverlay}</div>}<div className="flex flex-wrap items-center justify-center gap-2 py-2" aria-label="Controles de turno">{turnControls.previous}{turnControls.indicator}{turnControls.next}</div><p className="text-xs text-slate-400">Repite el análisis para activar la reproducción.</p></div>}</div>
        </div>
        {!opening&&hidden?<div className="flex justify-between rounded border border-white/10 p-3 text-sm"><span>¿Qué jugarías?</span><Button onClick={()=>setRevealed(true)}>Revelar</Button></div>:null}

      </main>
      <aside className={"min-w-0 border-white/10 xl:border-l xl:pl-3 "+(opening?"relative min-h-0":"space-y-3 xl:max-h-[76vh] xl:overflow-y-auto")}>
        {opening?(!practice&&<div className="min-w-0 xl:absolute xl:inset-y-0 xl:left-3 xl:right-0"><PreviewMatrixPanel {...previewMatrix} side={side}/></div>):<>
        <Curve r={r} selected={turn} onSelect={chooseTurn} side={side} practice={hidden}/>
        <RivalPaste key={other} r={r} side={other}/>
        {!hidden&&<>
          <details className="border-y border-white/10 py-2 text-xs"><summary className="cursor-pointer text-slate-300">Log del turno</summary><div className="mt-2 max-h-48 space-y-1 overflow-auto text-slate-400">{events.map((e,j)=><p key={j}>{e.text?.replace(/⟦(?:us|them|p1|p2)\|([^⟧]+)⟧/g,"$1")}</p>)}</div></details>
        </>}
        </>}
      </aside>
    </div>
    {opening&&<div className="grid gap-3 xl:grid-cols-[minmax(0,2.65fr)_minmax(280px,1fr)]"><div className={position!=null&&Number.isFinite(position)?"sm:pl-10":""}><div className="flex flex-wrap items-center justify-center gap-2 py-2" aria-label="Controles de turno">{turnControls.previous}{turnControls.indicator}{turnControls.next}</div></div></div>}
    <details className="border-t border-white/10 pt-2 text-xs text-slate-400"><summary className="cursor-pointer">Datos del análisis</summary><div className="mt-2 grid gap-2 md:grid-cols-2">{(["p1","p2"] as Side[]).map(s=><div key={s}>{r.replay.players[s]} · {evidence[r.set_evidence[s]]??"Sets desconocidos"}</div>)}</div><p>{r.format_name} · {result.checkpoint} · {result.device} · {result.mode} · {job.elapsedSeconds??"—"} s</p><p>Valores estimados, no resultados garantizados. Sets y acciones pueden ser inferidos.</p>{!opening&&!hidden&&<div className="mt-3 space-y-3 text-slate-100" aria-label="Análisis del turno seleccionado"><p className="text-xs text-slate-400">Turno {turn} · {r.replay.players[side]}</p>
          <div className="space-y-2"><strong className="text-sm">{r.replay.players[side]}</strong>
            {result.mode==="search"&&<div className="flex items-center justify-between gap-1 text-xs"><span className={"rounded px-1.5 py-1 "+g.cls}>{g.label}</span><span>{pp(search?.median_gap)}</span></div>}
            {search&&!search.skipped?<div className="rounded-sm border border-emerald-300/20 bg-emerald-400/10 p-3"><div className="flex justify-between text-sm font-bold text-emerald-200"><span>Alternativa</span><span>{pp(search.median_gap)}</span></div><p className="mt-2 text-xs"><ActionLine action={search.best}/></p>{!!search.assumed?.length&&<p className="mt-1 text-[10px] text-amber-200">Acciones supuestas</p>}</div>:<p className="text-xs text-slate-400">{search?.skipped??"Fast · preferencias de la política"}</p>}
          </div>
          <details className="border-y border-white/10 py-2 text-xs"><summary className="cursor-pointer text-slate-300">Otras opciones</summary><div className="mt-2 space-y-2">{focus?.slots.map((s,j)=>s&&<div key={j} className="space-y-1"><strong>{s.mon}</strong>{s.top.map(([a,p])=><Meter key={a} title={a} value={p}/>)}{s.after&&<p className="text-slate-400">Condicionado a {s.after.mon}: {s.after.act}</p>}</div>)}</div></details>
          {result.mode==="search"&&focus&&<section><h3 className="text-sm font-bold">Respuestas del rival</h3><LookAhead key={side+":"+turn} t={focus} note={r.matrix_note}/></section>}
          {result.mode==="search"&&<details className="border-b border-white/10 py-2 text-xs"><summary className="cursor-pointer">RNG y matriz completa</summary>{focus?.chance&&!focus.chance.skipped?<div className="py-2"><p>RNG: {pp(focus.chance.dice)} · Decisiones: {pp(focus.chance.choices)}</p>{focus.chance.rolls?.map((x,j)=><p key={j}>{x.who} · {x.move} · {x.came} · {pp(x.effect)}</p>)}</div>:<p className="py-2 text-slate-400">Sin estimación disponible.</p>}{focus&&<MatrixView key={side+":"+turn} t={focus} note={r.matrix_note}/>}</details>}
          {focus&&result.mode==="search"&&<JointReview t={focus} band={r.review?.band??.05}/>}
        </div>}</details>
  </div>;
}
type SavedConfig={side:Side|"both";ownSide:Side|null;paste_p1:string;paste_p2:string};
type AnalysisEnvelope={job:Job|null;config:SavedConfig|null;savedAt:string|null;warning?:string;recovering?:boolean};
async function readAnalysis(response:Response):Promise<AnalysisEnvelope>{const data=await response.json();if(!response.ok)throw new Error(data.error??data.detail??"Error HTTP "+response.status);return data as AnalysisEnvelope;}
type AnalyzerPreview={players:Record<Side,string>;ownSide:Side|null;rosterMatches:boolean;publicPastes?:Record<Side,string>};
export function ReplayAnalyzerDialog({match,version}:{match:MatchRecord;version:TeamVersion}){
  const [open,setOpen]=useState(false),[side,setSide]=useState<Side|"both">("both");
  const [manualPastes,setManualPastes]=useState<Record<Side,boolean>>({p1:false,p2:false});
  const [paste1,setPaste1]=useState(""),[paste2,setPaste2]=useState(""),[job,setJob]=useState<Job|null>(null),[starting,setStarting]=useState(false),[error,setError]=useState("");
  const api="/api/matches/"+encodeURIComponent(match.id)+"/analysis";
  const [loaded,setLoaded]=useState(false),[loadError,setLoadError]=useState(false),[savedAt,setSavedAt]=useState<string|null>(null);
  const [hasSaved,setHasSaved]=useState(!!match.hasReplayAnalysis),[restored,setRestored]=useState(false),[savedOwnSide,setSavedOwnSide]=useState<Side|null>(null);
  const [refresh,setRefresh]=useState(0),[recovering,setRecovering]=useState(false);
  const [preview,setPreview]=useState<AnalyzerPreview|null>(null),[previewError,setPreviewError]=useState("");
  const teamSpecies=JSON.stringify(version.pokemon.map(p=>p.species));
  const savedPaste=serializeShowdownPaste(version.pokemon,version.mechanics??["mega"]);
  const completePaste=version.pokemon.length===6&&version.pokemon.every(p=>p.species.trim()&&p.ability.trim()&&p.evs.trim()&&p.nature.trim()&&p.moves.filter(m=>m.name.trim()).length===4);
  const pendingPreview=loaded&&!loadError&&!restored&&!job?.result&&!active(job)&&!preview&&!previewError;
  useEffect(()=>{
    if(!open||!pendingPreview)return;
    const controller=new AbortController();
    void (async()=>{
      try{
        const response=await fetch("/api/replays/analyzer-preview",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({replayUrl:match.replayUrl,teamSpecies:JSON.parse(teamSpecies)}),signal:controller.signal});
        const data=await response.json();
        if(!response.ok)throw new Error(data.error??"No se pudo identificar a los jugadores.");
        if(controller.signal.aborted)return;
        const next=data as AnalyzerPreview;
        if(next.ownSide==="p1"||next.ownSide==="p2"){
          setSide(next.ownSide);
          if(next.rosterMatches&&completePaste){
            if(next.ownSide==="p1")setPaste1(savedPaste);else setPaste2(savedPaste);
          }
        }
        setPreview(next);
      }catch(e){if(!controller.signal.aborted)setPreviewError(e instanceof Error?e.message:String(e));}
    })();
    return()=>controller.abort();
  },[open,pendingPreview,match.replayUrl,teamSpecies,savedPaste,completePaste]);
  const playerLabel=(s:Side)=>preview?.players[s]||job?.result?.report.replay.players[s]||(s==="p1"?"Jugador 1":"Jugador 2");
  function applyAnalysis(data:AnalysisEnvelope){
    setJob(data.job);setRecovering(!!data.recovering);setSavedAt(data.savedAt);if(data.savedAt)setHasSaved(true);
    if(data.config){setRestored(true);setSide(data.config.side);setPaste1(data.config.paste_p1);setPaste2(data.config.paste_p2);setSavedOwnSide(data.config.ownSide);}
    setError(data.warning??"");setLoadError(false);setLoaded(true);
  }
  const tracking=open||active(job)||recovering;
  useEffect(()=>{
    if(!tracking)return;
    let stopped=false,timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      try{
        const data=await readAnalysis(await fetch(api,{cache:"no-store"}));
        if(stopped)return;
        applyAnalysis(data);
        if(active(data.job)||data.recovering)timer=setTimeout(poll,data.recovering?3500:1200);
      }catch(e){if(!stopped){setError(e instanceof Error?e.message:String(e));setLoadError(true);setLoaded(true);timer=setTimeout(poll,3500);}}
    };
    void poll();return()=>{stopped=true;clearTimeout(timer);};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[tracking,api,refresh]);
  const busy=starting||!loaded||loadError||recovering||active(job)||pendingPreview;
  async function start(){
    if(busy)return;
    setStarting(true);setError("");
    try{
      const data=await readAnalysis(await fetch(api,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({side,ownSide:preview?.ownSide??savedOwnSide,paste_p1:paste1,paste_p2:paste2})}));
      applyAnalysis(data);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setStarting(false);setRefresh(n=>n+1);}
  }
  async function cancel(){
    try{applyAnalysis(await readAnalysis(await fetch(api,{method:"DELETE"})));}
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setRefresh(n=>n+1);}
  }
  const fill=(s:Side)=>{if(s==="p1")setPaste1(savedPaste);else setPaste2(savedPaste);};
  const editPaste=(s:Side,value:string)=>{if(s==="p1")setPaste1(value);else setPaste2(value);};
  return <Dialog open={open} onOpenChange={value=>{if(value&&!tracking){setLoaded(false);setLoadError(false);}setOpen(value);}}><DialogTrigger asChild><Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[10px] text-violet-300" title={hasSaved?"Ver análisis guardado":"Analizar replay con OpenVGC"}><Brain className="size-3.5"/>{hasSaved?"Ver análisis":"Analizar"}</Button></DialogTrigger>
  <DialogContent className="max-h-[94vh] w-[96vw] max-w-[96vw] overflow-y-auto border-white/10 bg-[#070b14] text-slate-100 sm:max-w-[96vw]"><DialogHeader><DialogTitle>Analizar replay · {match.opponentName}</DialogTitle><DialogDescription className="sr-only">Revisión de una partida terminada de Showdown con OpenVGCengine.</DialogDescription></DialogHeader>
  <details open={!job?.result} className="rounded-xl border border-white/10 bg-slate-950/50 p-3"><summary className="cursor-pointer text-xs font-semibold text-slate-300">Configuración del análisis{job?.result?" · "+job.result.mode.toUpperCase():""}</summary><div className="mt-3 space-y-3"><a href={match.replayUrl} target="_blank" rel="noreferrer" className="break-all text-xs text-cyan-300">Ver replay original</a><div className="flex flex-wrap gap-2">{(["both","p1","p2"] as const).map(s=><Button key={s} disabled={busy} variant={side===s?"default":"outline"} onClick={()=>setSide(s)}>{s==="both"?"Ambos jugadores":playerLabel(s)}</Button>)}</div>
  {!loaded?<p className="text-xs text-slate-400">Buscando análisis guardado…</p>:savedAt?<p className="text-xs text-emerald-300">Análisis guardado · {new Date(savedAt).toLocaleString()}</p>:restored?<p className="text-xs text-slate-400">Configuración del análisis recuperada.</p>:pendingPreview?<p className="text-xs text-slate-400">Identificando jugadores del replay…</p>:previewError?<p className="text-xs text-amber-200">No se pudo identificar tu lado automáticamente: {previewError}. Selección manual disponible.</p>:preview?.ownSide?<p className="text-xs text-slate-400">Trainer: {playerLabel(preview.ownSide)} · {preview.rosterMatches&&completePaste?"versión guardada precargada":"paste manual: la versión no coincide o está incompleta"}.</p>:<p className="text-xs text-amber-200">No hay coincidencia única con tus nombres de Trainer; selecciona el lado manualmente.</p>}
  <details><summary className="cursor-pointer text-sm text-slate-300">Pastes de los jugadores</summary>
    <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2">{(["p1","p2"] as Side[]).map(s=>{
      const override=s==="p1"?paste1:paste2;
      const publicPaste=preview?.publicPastes?.[s]??"";
      const showingSheet=!!publicPaste&&!override&&!manualPastes[s];
      return <div key={s} className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-1"><span className="text-xs">{playerLabel(s)}{preview?.ownSide===s?" · Tú":""}</span>
          <div className="flex flex-wrap gap-1">
            {(!preview?.ownSide||preview.ownSide===s)&&<Button disabled={busy} size="sm" variant="outline" onClick={()=>fill(s)}>Usar versión guardada</Button>}
            {publicPaste&&<Button disabled={busy} size="sm" variant="outline" onClick={()=>{editPaste(s,"");setManualPastes(prev=>({...prev,[s]:showingSheet}));}}>{showingSheet?"Introducir paste completo":"Usar hoja abierta"}</Button>}
          </div>
        </div>
        <p className="mt-1 text-[11px] text-slate-400">{showingSheet?"Hoja abierta de Showdown · SP no publicados; el motor los estima.":override?"Paste aportado · requiere SP y naturaleza explícitos.":publicPaste?"Introduce el paste completo o vuelve a usar la hoja abierta.":"Sin hoja abierta disponible · paste completo opcional."}</p>
        <Textarea rows={8} disabled={busy} readOnly={showingSheet} value={showingSheet?publicPaste:override} onChange={e=>editPaste(s,e.target.value)} placeholder="Paste con SP y naturaleza, opcional" className="mt-2 h-40 min-w-0 resize-y overflow-auto font-mono text-xs"/>
      </div>;
    })}</div>
    <p className="mt-2 text-xs text-slate-400">La hoja abierta se usa automáticamente desde el replay; solo los pastes completos aportados se envían como sustitución.</p>
  </details>
  <div className="flex gap-2"><Button disabled={busy} onClick={()=>void start()}>{starting&&<LoaderCircle className="size-4 animate-spin"/>}{job?.result?"Reanalizar partida":"Analizar partida"}</Button>{active(job)&&<Button variant="outline" onClick={()=>void cancel()}>Cancelar</Button>}</div>
  {error&&<p className="text-xs text-rose-300">{error}</p>}{job&&<div className="space-y-2 text-xs text-slate-300"><p>{job.message} · {job.elapsedSeconds??0} s{job.total&&job.completed!=null?" · "+job.completed+"/"+job.total:""}</p>{job.total&&job.completed!=null?<Progress value={Math.min(100,100*job.completed/job.total)}/>:active(job)?<LoaderCircle className="size-4 animate-spin"/>:null}</div>}
  </div></details>{loaded&&job?.result&&<ReplayReport key={job.id} job={job} matchId={match.id} ownSide={savedOwnSide??preview?.ownSide??null}/>}</DialogContent></Dialog>
}
