"use client";

import { HeldItemIcon, HeldItemLabel } from "@/components/vgc/held-item-label";
import Image from "next/image";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeftRight, ShieldCheck, Play, Pause, StepForward, StepBack, SkipBack, SkipForward, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSpriteCandidates } from "@/lib/pokemon-data";
import { buildReplayPlayback, projectReplayRoster, replayEffectId, battleEffectLabel, type ReplayRosterCard, type PlaybackEffect, type PlaybackMon, type PlaybackBoard } from "@/lib/replay-playback.mjs";

type Side = "p1" | "p2";
export type VisibleSet={species:string;ability:string;item:string;moves:string[];source:"paste"|"sheet";nature?:string;hp?:number;max_hp?:number;pp?:number[]};
const speciesKey=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,"");
const megaBase=(s:string)=>s.replace(/-Mega(?:-?[XYZ])?$/i,"");
export function ReplaySprite({species,width,height,className}:{species:string;width:number;height:number;className:string}){
  const sources=getSpriteCandidates(species);
  const [attempt,setAttempt]=useState(0);
  const candidate=sources[attempt];
  const [loaded,setLoaded]=useState("");
  const title=candidate?.fallback?species+" · Sprite de forma base":species;
  return <span role="img" aria-label={candidate?title:species+" · Sprite no disponible"} title={candidate?title:species+" · Sprite no disponible"} className={className+" relative inline-flex items-center justify-center overflow-hidden"} style={{aspectRatio:width+"/"+height}}>
    {(!candidate||loaded!==candidate.url)&&<span aria-hidden="true" className="absolute inset-0 flex items-center justify-center px-1 text-center text-[10px] font-semibold text-slate-500">{species}</span>}
    {candidate&&<Image key={candidate.url} src={candidate.url} alt="" width={width} height={height} unoptimized onLoad={()=>setLoaded(candidate.url)} onError={()=>setAttempt(i=>Math.min(i+1,sources.length))} className={"h-full w-full object-contain [image-rendering:pixelated] "+(loaded===candidate.url?"visible":"invisible")}/>}
  </span>;
}
function ActiveSprite({ mon, motion, step, near, sets, slot, action, outcomes, shield, duration=420, selectable=false, onSelect }: {mon?:PlaybackMon;motion?:string;step:number;near:boolean;sets?:VisibleSet[];slot:string;action?:string;outcomes?:{text:string;tone:"damage"|"critical"|"heal"|"neutral"}[];shield:boolean;duration?:number;selectable?:boolean;onSelect?:()=>void}) {
  const sprite=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!sprite.current||!motion||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const direction=near?-1:1;
    const effects:Record<string,Keyframe[]>={
      move:[{transform:"translateY(0)"},{transform:"translateY("+(direction*18)+"px) scale(1.12)"},{transform:"translateY(0)"}],
      damage:[{transform:"translateX(0)"},{transform:"translateX(-7px)",filter:"brightness(1.8)"},{transform:"translateX(7px)"},{transform:"translateX(0)"}],
      heal:[{filter:"brightness(1)"},{filter:"brightness(1.5) drop-shadow(0 0 12px #86efac)"},{filter:"brightness(1)"}],
      switch:[{opacity:.15,transform:"scale(.65)"},{opacity:1,transform:"scale(1)"}],
      faint:[{opacity:1,transform:"translateY(0)"},{opacity:.25,transform:"translateY(20px)"}],
      status:[{filter:"brightness(1)"},{filter:"brightness(1.45)"},{filter:"brightness(1)"}],
    };
    if(!effects[motion])return;
    const animation=sprite.current.animate(effects[motion],{duration,easing:"ease-out"});
    return ()=>animation.cancel();
  },[step,motion,near,duration]);
  if(!mon)return <div className="grid h-40 place-items-center text-xs text-slate-400">—</div>;
  const hp=mon.hp;
  const exact=sets?.filter(x=>speciesKey(x.species)===speciesKey(mon.species))??[];
  const base=megaBase(mon.species);
  const matches=exact.length?exact:base!==mon.species?(sets?.filter(x=>speciesKey(x.species)===speciesKey(base))??[]):[];
  const sheet=matches.length===1?matches[0]:undefined;
  const boosts=Object.entries(mon.boosts??{}).filter(([,v])=>v!==0);
  const volatiles=mon.volatiles??[];
  const held=mon.item??sheet?.item;
  const volatileText=(v:(typeof volatiles)[number])=>battleEffectLabel(v.name)+(v.count==null?"":" · "+v.count);
  return <div className={"group relative min-w-0 text-center hover:z-30 focus-within:z-30 "+(selectable?"rounded-xl ring-2 ring-cyan-600 ring-offset-2 cursor-pointer":"")}>

    <div data-replay-slot={slot} className="relative mx-auto flex h-[clamp(100px,19vh,190px)] w-full items-center justify-center">
      <div ref={sprite} className={"relative "+(hp===0?"opacity-25 grayscale":"")}><ReplaySprite key={mon.transformedSpecies??mon.species} species={mon.transformedSpecies??mon.species} width={168} height={168} className="h-[clamp(96px,18vh,176px)] w-auto object-contain [image-rendering:pixelated]"/></div>
      {volatiles.some(v=>v.id==="substitute")&&<div className="pointer-events-none absolute inset-x-[18%] bottom-[10%] top-[12%] rounded-[45%] border-2 border-dashed border-emerald-700 bg-emerald-400/10" title="Substitute activo" aria-label="Substitute activo"/>}
      {action&&<div className="pointer-events-none absolute left-1/2 top-0 z-10 flex max-w-[96%] -translate-x-1/2 items-center gap-1 rounded-md border border-slate-500/25 bg-white/95 px-2 py-1 text-center text-xs font-bold leading-tight text-slate-800 shadow-sm" aria-label={mon.species+" · "+action}>{motion==="switch"&&<ArrowLeftRight className="size-3 shrink-0"/>}{action}</div>}
      {!!outcomes?.length&&<div className="pointer-events-none absolute inset-x-0 bottom-1 z-20 flex flex-wrap justify-center gap-0.5" aria-label={outcomes.map(o=>o.text).join(", ")}>{outcomes.map((o,i)=><span key={i} className={"rounded border border-white/80 px-1.5 py-0.5 text-xs font-black leading-tight shadow-md "+(o.tone==="critical"?"bg-orange-600 text-white":o.tone==="damage"?"bg-red-700 text-white":o.tone==="heal"?"bg-emerald-700 text-white":"bg-slate-800 text-white")}>{o.text}</span>)}</div>}
      {shield&&<div className="pointer-events-none absolute left-1 bottom-4 z-10 rounded-full border border-teal-500/40 bg-white/95 p-1.5 text-teal-700 shadow-sm" title="Protección confirmada" aria-label="Protección activa"><ShieldCheck className="size-6"/></div>}
      {boosts.length>0&&<div className="absolute right-1 top-3 flex max-w-[40%] flex-wrap justify-end gap-1">{boosts.map(([stat,value])=><span key={stat} className={"rounded border border-current/20 bg-white/90 px-1 text-[10px] font-bold "+(value<0?"text-orange-700":"text-green-700")}>{value>0?"+":""}{value} {stat}</span>)}</div>}
      {mon.status&&<span className="absolute bottom-1 right-2 rounded bg-slate-700 px-1 text-[10px] uppercase text-white">{mon.status}</span>}
    </div>
    {volatiles.length>0&&<div className="pointer-events-none absolute inset-x-0 bottom-7 z-10 flex max-h-10 flex-wrap justify-center gap-0.5 overflow-hidden" aria-label={volatiles.map(volatileText).join(", ")}>{volatiles.map(v=><span key={v.id} className="rounded border border-violet-600/30 bg-white/95 px-1 text-[10px] font-semibold text-violet-900" title={volatileText(v)}>{volatileText(v)}</span>)}</div>}
    <div className="mx-auto max-w-32"><div className="h-2 overflow-hidden rounded-full bg-slate-400/25">{hp!=null&&<div className={"h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none "+(hp>50?"bg-[#69a75d]":hp>20?"bg-[#d7a533]":"bg-[#d56a65]")} style={{width:hp+"%"}}/>}</div><span className="inline-flex max-w-full items-center justify-center gap-1 text-xs font-bold text-slate-700">{mon.species} · {hp==null?"—":hp+"%"}{held&&<span title={(mon.item===undefined?"Objeto inicial: ":"Objeto actual: ")+held}><HeldItemIcon item={held} size={16}/></span>}</span></div>
    <div tabIndex={0} role={selectable?"button":undefined} onClick={selectable?onSelect:undefined} onKeyDown={e=>{if(selectable&&(e.key==="Enter"||e.key===" ")){e.preventDefault();onSelect?.();}}} aria-label={mon.species+" · "+(hp==null?"PS desconocidos":hp+"% PS")+(selectable?" · seleccionar objetivo":"")} className="absolute inset-0 outline-none">
      <div className={"pointer-events-none absolute left-1/2 z-50 hidden w-60 -translate-x-1/2 rounded-md border border-slate-300 bg-[#f6f7f0] p-3 text-left text-xs text-slate-700 shadow-xl group-hover:block group-focus-within:block "+(near?"bottom-full":"top-full")}>
        <strong>{mon.species}</strong><p>PS: {hp==null?"—":hp+"%"}{sheet?.hp!=null&&sheet.max_hp!=null?" · "+sheet.hp+"/"+sheet.max_hp:""}</p>{mon.status&&<p>Estado: {mon.status}</p>}{boosts.map(([k,v])=><p key={k}>{k}: {v>0?"+":""}{v}</p>)}{volatiles.map(v=><p key={v.id}>{volatileText(v)}</p>)}{!sheet&&mon.item!==undefined&&<p>Objeto: {mon.item?<HeldItemLabel item={mon.item}/>:"—"}</p>}{!sheet&&(mon.ability||mon.abilitySuppressed)&&<p>Habilidad: {mon.abilitySuppressed?"Anulada":mon.ability}</p>}{sheet&&<div className="mt-2 border-t border-slate-300 pt-1"><p>Habilidad: {mon.abilitySuppressed?"Anulada":(mon.ability??sheet.ability)||"—"}</p><p>Objeto: <HeldItemLabel item={mon.item??sheet.item} /></p>{sheet.nature&&<p>Naturaleza: {sheet.nature}</p>}<div className="mt-1 grid grid-cols-2 gap-1">{sheet.moves.map((m,i)=><span key={m} className="rounded border border-slate-300 px-1 text-[10px]">{m}{sheet.pp?.[i]!=null?" · "+sheet.pp[i]+" PP":""}</span>)}</div><p className="mt-1 text-[10px] text-slate-500">{sheet.source==="paste"?"Paste aportado":"Hoja abierta"}</p></div>}
      </div>
    </div>
  </div>;
}
/** Shared vertical evaluation scale: own side below, opponent above. */
export function PositionEvaluationBar({score,className="",label="Valor estimado de la posición"}:{score:number|null|undefined;className?:string;label?:string}){
  const value=score!=null&&Number.isFinite(score)?Math.max(0,Math.min(100,score*100)):null;
  const own=value==null?null:Math.round(value);
  const title=own==null?label+" · Sin evaluación disponible":label+" · Tú "+own+" / Rival "+(100-own);
  return <div className={"relative w-8 shrink-0 overflow-hidden rounded-sm "+(value==null?"bg-slate-700/60":"bg-[#34452f]")+" "+className} title={title} role={own==null?"img":"meter"} aria-label={title} aria-valuemin={own==null?undefined:0} aria-valuemax={own==null?undefined:100} aria-valuenow={own??undefined}>
    {value!=null&&<div className="absolute inset-x-0 bottom-0 bg-[#a9bb97] transition-[height] duration-300 motion-reduce:transition-none" style={{height:value+"%"}}/>}
    <span className={"absolute inset-x-0 top-2 text-center text-[10px] font-bold "+(value!=null&&value>=97?"text-slate-900":"text-white")}>{own==null?"—":100-own}</span>
    <span className={"absolute inset-x-0 bottom-2 text-center text-[10px] font-bold "+(value==null||value<=3?"text-white":"text-slate-900")}>{own==null?"—":own}</span>
  </div>;
}
export type ReplayFieldEvaluation={score:number|null|undefined;label?:string;hideOnSmall?:boolean};
/** The evaluation bar stretches only against the actual field, never its footer. */
export function ReplayFieldRow({evaluation,children}:{evaluation?:ReplayFieldEvaluation;children:ReactNode}){
  return <div className="flex min-w-0 items-stretch gap-2" data-replay-field-row>
    {evaluation&&<PositionEvaluationBar score={evaluation.score} label={evaluation.label} className={evaluation.hideOnSmall?"hidden sm:block":""}/>}
    <div className="min-w-0 flex-1">{children}</div>
  </div>;
}
export function replayFieldFooterInset(evaluation?:ReplayFieldEvaluation){
  return evaluation?(evaluation.hideOnSmall?"sm:pl-10":"pl-10"):"";
}
export type LiveBattleBoard = {active:PlaybackBoard;conditions:string[];effects?:PlaybackEffect[];revision:number;motions?:Record<string,string>;actions?:Record<string,string>;outcomes?:Record<string,{text:string;tone:"damage"|"critical"|"heal"|"neutral"}[]>;shields?:string[];attack?:{actor:string;targets:string[];label:string};caption?:string;animationMs?:number;selectableSlots?:string[];onSelectSlot?:(slot:string)=>void};
const effectLabels:Record<string,string>={sunnyday:"Sol",raindance:"Lluvia",sandstorm:"Arena",snow:"Nieve",hail:"Granizo",trickroom:"Trick Room",reflect:"Reflect",lightscreen:"Light Screen",auroraveil:"Aurora Veil",tailwind:"Tailwind",electricterrain:"Campo eléctrico",grassyterrain:"Campo de hierba",mistyterrain:"Campo de niebla",psychicterrain:"Campo psíquico",gravity:"Gravedad"};
const replayEffectKey=replayEffectId;
type FieldVisual={background:string;pattern?:string;size?:string;motion?:[string,string];duration?:number};
const fieldVisuals:Record<string,FieldVisual>={
  sunnyday:{background:"radial-gradient(ellipse at 86% 0%, #ffe09a99 0%, #f8c24c36 38%, transparent 72%)",pattern:"repeating-conic-gradient(from 8deg at 86% 0%, #fff8dc30 0deg 9deg, transparent 9deg 28deg)"},
  raindance:{background:"linear-gradient(150deg,#6c9bc84d,#b3d6eb30)",pattern:"repeating-linear-gradient(115deg,transparent 0 16px,#4781b83b 17px 19px,transparent 20px 34px)",size:"76px 76px",motion:["0px 0px","-76px 76px"],duration:1700},
  sandstorm:{background:"linear-gradient(155deg,#d2aa694d,#dbb88433)",pattern:"radial-gradient(circle,#a37b3c55 1px,transparent 2px)",size:"23px 17px",motion:["0px 0px","92px 17px"],duration:3200},
  snow:{background:"linear-gradient(180deg,#c3defb33,transparent 65%)",pattern:"radial-gradient(circle at 20% 25%,#fff 0 2px,#7b9bb780 2.5px,transparent 3.5px),radial-gradient(circle at 75% 65%,#fff 0 1.4px,#7b9bb780 2px,transparent 2.8px)",size:"78px 92px",motion:["0px 0px","78px 92px"],duration:3700},
  hail:{background:"linear-gradient(160deg,#a8c9e94d,#eef8ff33)",pattern:"radial-gradient(circle,#f7fcffe0 1.5px,transparent 3px)",size:"24px 31px",motion:["0px 0px","24px 62px"],duration:2300},
  electricterrain:{background:"radial-gradient(ellipse at 50% 70%,#f8e56e75,transparent 72%)",pattern:"repeating-linear-gradient(125deg,transparent 0 42px,#e6c93828 43px 45px,transparent 46px 74px)",size:"148px 148px"},
  grassyterrain:{background:"radial-gradient(ellipse at 50% 80%,#65ad7273,transparent 78%)",pattern:"repeating-linear-gradient(72deg,transparent 0 20px,#4b954b45 21px 23px,transparent 24px 41px),repeating-linear-gradient(108deg,transparent 0 17px,#79b76b50 18px 20px,transparent 21px 37px)",size:"82px 20px"},
  mistyterrain:{background:"radial-gradient(ellipse at 35% 85%,#f6c6ed8c,transparent 75%),radial-gradient(ellipse at 75% 65%,#ffffff80,transparent 55%)"},
  psychicterrain:{background:"radial-gradient(ellipse at 50% 70%,#d89cda75,transparent 75%)",pattern:"repeating-radial-gradient(ellipse at 50% 70%,transparent 0 36px,#ae59bc28 37px 39px,transparent 40px 68px)"},
  trickroom:{background:"radial-gradient(ellipse at center,transparent 28%,#7254a44d 100%)",pattern:"linear-gradient(90deg,#7353a938 1px,transparent 1px),linear-gradient(0deg,#7353a938 1px,transparent 1px)",size:"34px 34px"},
  gravity:{background:"radial-gradient(ellipse at center,#5c708633,transparent 70%)"},
  wonderroom:{background:"radial-gradient(ellipse at center,#4384bb40,transparent 72%)"},
  magicroom:{background:"radial-gradient(ellipse at center,#ae72bc40,transparent 72%)"},
  reflect:{background:"radial-gradient(ellipse at center,#b7d7ff55,transparent 70%)",pattern:"repeating-linear-gradient(105deg,transparent 0 22px,#5d9fce29 23px 25px,transparent 26px 49px)"},
  lightscreen:{background:"radial-gradient(ellipse at center,#ffe28d55,transparent 70%)",pattern:"repeating-linear-gradient(105deg,transparent 0 22px,#e1a83929 23px 25px,transparent 26px 49px)"},
  auroraveil:{background:"linear-gradient(110deg,#77dbe54d,#c6a5f64d,#9be6c24d)"},
  tailwind:{background:"linear-gradient(90deg,transparent,#def8f033,transparent)",pattern:"repeating-linear-gradient(165deg,transparent 0 24px,#effffb85 25px 27px,transparent 28px 54px)",size:"108px 108px",motion:["0px 0px","108px 0px"],duration:1600},
  safeguard:{background:"radial-gradient(ellipse at center,#8ddfbc40,transparent 70%)"},
  mist:{background:"radial-gradient(ellipse at center,#ffffff80,transparent 75%)"},
  stealthrock:{background:"radial-gradient(ellipse at center,transparent 45%,#8c70584d 90%)",pattern:"radial-gradient(circle,#7c604b80 2px,transparent 3px)",size:"42px 25px"},
  spikes:{background:"linear-gradient(0deg,#9b77772b,transparent 60%)",pattern:"repeating-linear-gradient(135deg,transparent 0 32px,#7f555550 33px 35px,transparent 36px 55px)"},
  toxicspikes:{background:"radial-gradient(ellipse at center,#aa64b226,transparent 80%)",pattern:"radial-gradient(circle,#8b54a26b 2px,transparent 3px)",size:"34px 22px"},
  stickyweb:{background:"transparent",pattern:"repeating-linear-gradient(60deg,transparent 0 30px,#eae0c970 31px 32px,transparent 33px 60px),repeating-linear-gradient(120deg,transparent 0 30px,#eae0c970 31px 32px,transparent 33px 60px)"}
};
function FieldEffectLayer({visual,region,activated,eventIndex,ground}:{visual:FieldVisual;region:"all"|"own"|"rival";activated:boolean;eventIndex:number;ground:boolean}){
  const layer=useRef<HTMLDivElement>(null),pattern=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!layer.current||!activated||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const animation=layer.current.animate([{opacity:0},{opacity:1,offset:.55},{opacity:.8},{opacity:1}],{duration:600,easing:"ease-out"});
    return()=>animation.cancel();
  },[activated,eventIndex]);
  useEffect(()=>{
    if(!pattern.current||!visual.motion||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const animation=pattern.current.animate(visual.motion.map(backgroundPosition=>({backgroundPosition})),{duration:visual.duration??2500,iterations:Infinity,easing:"linear"});
    return()=>animation.cancel();
  },[visual]);
  return <div ref={layer} aria-hidden="true" className={"pointer-events-none absolute inset-x-0 "+(region==="all"?"inset-y-0":region==="own"?"bottom-0 h-1/2":"top-0 h-1/2")} style={{backgroundImage:visual.background}}>
    {visual.pattern&&<div ref={pattern} className="absolute inset-0" style={{backgroundImage:visual.pattern,backgroundSize:visual.size??"auto",maskImage:ground?"linear-gradient(180deg,transparent 8%,#000 30%,transparent 48%,transparent 53%,#000 77%,#000 90%,transparent)":undefined}}/>}
  </div>;
}
const screenColors:Record<string,string>={reflect:"#318ac8",lightscreen:"#c58b22",auroraveil:"#9274d0",wideguard:"#238c80",quickguard:"#a8448d",craftyshield:"#8671ab",matblock:"#835530"};
function ReplaySideScreens({effects,side}:{effects:PlaybackEffect[];side:Side}){
  const screens=Object.keys(screenColors).filter(id=>effects.some(e=>e.scope===side&&replayEffectKey(e.name)===id));
  if(!screens.length)return null;
  return <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-6 top-4">
    {screens.map((id,i)=><div key={id} className="absolute rounded-[50%] border-2" style={{inset:(i*9)+"px "+(i*12)+"px",borderColor:screenColors[id],background:"linear-gradient(0deg,transparent 72%,"+screenColors[id]+"18)",boxShadow:"0 0 8px "+screenColors[id]+"65,inset 0 0 7px "+screenColors[id]+"30"}}/>)}
  </div>;
}
function ReplayFieldEffects({effects,conditions,previousEffects,previousConditions,side,eventIndex}:{effects:PlaybackEffect[];conditions:string[];previousEffects:PlaybackEffect[];previousConditions:string[];side:Side;eventIndex:number}){
  const identity=(e:PlaybackEffect)=>e.scope+":"+replayEffectKey(e.name)+":"+e.start;
  const current=effects.map(e=>({id:identity(e),name:replayEffectKey(e.name),priority:e.scope==="weather"?3:e.scope==="field"?(replayEffectKey(e.name).endsWith("terrain")?0:1):2,region:(e.scope==="p1"||e.scope==="p2"?(e.scope===side?"own":"rival"):"all") as "all"|"own"|"rival"}));
  for(const name of conditions){const key=replayEffectKey(name);if(!current.some(e=>e.name===key))current.push({id:"fallback:"+key,name:key,priority:key.endsWith("terrain")?0:["snow","hail","sunnyday","raindance","sandstorm"].includes(key)?3:1,region:"all"});}
  const prior=new Set([...previousEffects.map(identity),...previousConditions.map(name=>"fallback:"+replayEffectKey(name))]);
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-[inherit]">
    {current.filter(e=>fieldVisuals[e.name]&&!screenColors[e.name]).sort((a,b)=>a.priority-b.priority).map(e=><FieldEffectLayer key={e.id} visual={fieldVisuals[e.name]} region={e.region} activated={eventIndex>0&&!prior.has(e.id)} eventIndex={eventIndex} ground={e.name==="grassyterrain"}/>)}
  </div>;
}
function ReplayEffectBar({effects,conditions,side,live=false,inHeader=false}:{effects:PlaybackEffect[];conditions:string[];side:Side;live?:boolean;inHeader?:boolean}){
  const key=replayEffectKey;
  const fallback=conditions.filter(name=>!effects.some(e=>key(e.name)===key(name)));
  if(!effects.length&&!fallback.length)return null;
  return <div className={(inHeader?"relative flex-1":"absolute inset-x-2 top-2 z-10")+" flex h-7 min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden whitespace-nowrap text-xs [scrollbar-width:thin]"} aria-label="Efectos activos del campo">
    {effects.map(e=>{
      const scoped=e.scope==="p1"||e.scope==="p2",own=e.scope===side;
      const name=effectLabels[key(e.name)]??battleEffectLabel(e.name);
      const remaining=e.remainingMax==null?null:e.remainingMin===e.remainingMax?String(e.remainingMax):e.remainingMin+"–"+e.remainingMax;
      return <span key={e.scope+":"+e.name} title={e.layers!=null?"Capas observadas":remaining==null?"Duración no confirmada; efecto activo":live?"Turnos restantes informados por el motor":"Turnos restantes estimados, incluido el turno actual; rango si puede haber extensión"} className={"inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-semibold "+(scoped?(own?"border-emerald-600/40 bg-emerald-50 text-emerald-900":"border-rose-600/40 bg-rose-50 text-rose-900"):"border-[#a5b49a] bg-[#f4f6ef] text-slate-800")}>{scoped&&(own?"Tú · ":"Rival · ")}{name}{e.layers!=null&&<b className="rounded bg-slate-800/10 px-1 font-mono">×{e.layers}</b>}{remaining!=null&&<b className="rounded bg-slate-800/10 px-1 font-mono tabular-nums">{remaining}t</b>}</span>;
    })}
    {fallback.map(name=><span key={name} className="shrink-0 rounded border border-[#a5b49a] bg-[#f4f6ef] px-1.5 py-0.5 font-semibold">{effectLabels[key(name)]??battleEffectLabel(name)}</span>)}
  </div>;
}
export function ReplayTeamRail({label,cards,details,own=false}:{label:string;cards:ReplayRosterCard[];details?:(index:number)=>ReactNode;own?:boolean}){
  const [open,setOpen]=useState<number|null>(null);
  return <section aria-label={label+" · PS del equipo"} className="rounded-md bg-[#b8c6ac]/65 p-1.5 text-slate-800">
    <p className="mb-1 truncate text-center text-[10px] font-bold" title={label}>{label}</p>
    <div className="grid grid-cols-3 gap-1">{cards.map((mon,i)=>{
      const hp=mon.hp;
      const description=mon.species+" · "+(hp===null?"PS no observados":hp===0?"0% · KO":hp+"% PS")+(mon.active?" · Activo":"");
      const tile=<>
        <ReplaySprite key={mon.transformedSpecies??mon.species} species={mon.transformedSpecies??mon.species} width={48} height={48} className={"mx-auto aspect-square w-full max-w-12 object-contain [image-rendering:pixelated] "+(hp===0?"grayscale opacity-35":"")}/>
        <span className="block text-center text-[10px] font-bold leading-4 tabular-nums">{hp===null?"—":hp===0?"KO":hp+"%"}</span>
        <div className="h-1 overflow-hidden rounded-full bg-slate-600/20">{hp!==null&&<div className={"h-full rounded-full "+(hp>50?"bg-green-600":hp>20?"bg-yellow-500":"bg-red-600")} style={{width:hp+"%"}}/>}</div>
      </>;
      return <div key={i} title={details?undefined:description} aria-label={details?undefined:description} className={"group relative min-w-0 rounded-md border p-0.5 hover:z-50 focus-within:z-50 "+(mon.active?"border-emerald-700 bg-white/85 ring-1 ring-emerald-500/70":hp===0?"border-slate-500/30 bg-slate-500/10":"border-transparent")}>
        {details?<button type="button" aria-label={description} aria-expanded={open===i} onClick={()=>setOpen(v=>v===i?null:i)} className="block w-full rounded-sm text-inherit focus:outline-none focus:ring-2 focus:ring-cyan-700">{tile}</button>:tile}
        {details&&<div className={"absolute top-0 z-50 w-48 rounded border border-slate-600 bg-slate-950 p-2 text-xs text-white shadow-lg group-hover:block group-focus-within:block "+(open===i?"block ":"hidden ")+(own?"left-full":"right-full")}>{details(i)}</div>}
      </div>;
    })}</div>
  </section>;
}
type ReplayTurnControls = {previous:ReactNode;indicator:ReactNode;next:ReactNode};
export function buildReplayTurnControls(available:number[],turn:number,onSelect:(turn:number)=>void):ReplayTurnControls{
  const i=available.indexOf(turn);
  const navClass="size-9 shrink-0 rounded-md border border-slate-500/25 bg-white/75 p-0 text-slate-700 shadow-sm opacity-70 hover:bg-white hover:text-slate-900 hover:opacity-100 focus-visible:opacity-100 disabled:opacity-25";
  return {
    previous:<div className="flex items-center gap-1" aria-label="Retroceder turnos">
      <Button type="button" size="icon" variant="outline" className={navClass} title={available[0]===0?"Vista previa":"Primer turno"} aria-label={available[0]===0?"Vista previa":"Primer turno"} disabled={i<=0} onClick={()=>onSelect(available[0])}><ChevronsLeft className="size-5"/></Button>
      <Button type="button" size="icon" variant="outline" className={navClass} title={available[i-1]===0?"Vista previa":"Turno anterior"} aria-label={available[i-1]===0?"Vista previa":"Turno anterior"} disabled={i<=0} onClick={()=>onSelect(available[i-1])}><ChevronLeft className="size-5"/></Button>
    </div>,
    indicator:<span className="flex items-baseline justify-center gap-1 whitespace-nowrap px-2">{turn===0?<strong className="text-lg">Vista previa</strong>:<><strong className="text-lg">Turno {turn}</strong><span className="text-xs text-slate-400">de {available[available.length-1]??turn}</span></>}</span>,
    next:<div className="flex items-center gap-1" aria-label="Avanzar turnos">
      <Button type="button" size="icon" variant="outline" className={navClass} title="Turno siguiente" aria-label="Turno siguiente" disabled={i<0||i>=available.length-1} onClick={()=>onSelect(available[i+1])}><ChevronRight className="size-5"/></Button>
      <Button type="button" size="icon" variant="outline" className={navClass} title="Último turno" aria-label="Último turno" disabled={i<0||i>=available.length-1} onClick={()=>onSelect(available[available.length-1])}><ChevronsRight className="size-5"/></Button>
    </div>,
  };
}
type NativeReplayControls={index:number;count:number;playing:boolean;speed:number;jump:(index:number)=>void;toggle:()=>void;toggleSpeed:()=>void};
export function ReplayTurnScene({log,turn,side,players,allowPlayback,visibleSets,live,liveTeams,turnControls,rosterSpecies,autoPlay=false,nativePlayback,decisionOverlay,evaluation}:{log:string;turn:number;side:Side;players:Record<Side,string>;allowPlayback:boolean;visibleSets?:Partial<Record<Side,VisibleSet[]>>;live?:LiveBattleBoard;liveTeams?:{own:ReactNode;rival:ReactNode};turnControls?:ReplayTurnControls;rosterSpecies?:Partial<Record<Side,string[]>>;autoPlay?:boolean;nativePlayback?:NativeReplayControls;decisionOverlay?:ReactNode;evaluation?:ReplayFieldEvaluation}){
  const data=useMemo(()=>buildReplayPlayback(log),[log]);
  const scene=useMemo(()=>live?{start:live.active,conditions:live.conditions,frames:[]}:data[turn],[live,data,turn]);
  const [step,setStep]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1);
  const [showOrder,setShowOrder]=useState(false);
  const liveEffects=live?.effects;
  const previousLiveEffects=useRef<PlaybackEffect[]>([]);
  const priorLiveEffects=useMemo(()=>previousLiveEffects.current,[liveEffects,live?.revision]);
  useEffect(()=>{previousLiveEffects.current=liveEffects??[];},[liveEffects,live?.revision]);
  const count=scene?.frames.length??0;
  const fieldRef=useRef<HTMLDivElement>(null);
  const [geometry,setGeometry]=useState<{width:number;height:number;slots:Record<string,{x:number;y:number}>}>({width:0,height:0,slots:{}});
  useLayoutEffect(()=>{
    const field=fieldRef.current;if(!field)return;
    const measure=()=>{const rect=field.getBoundingClientRect(),slots:Record<string,{x:number;y:number}>={};field.querySelectorAll<HTMLElement>("[data-replay-slot]").forEach(el=>{const r=el.getBoundingClientRect(),slot=el.dataset.replaySlot;if(slot)slots[slot]={x:r.left-rect.left+r.width/2,y:r.top-rect.top+r.height/2};});setGeometry({width:rect.width,height:rect.height,slots});};
    measure();const observer=new ResizeObserver(measure);observer.observe(field);field.querySelectorAll<HTMLElement>("[data-replay-slot]").forEach(el=>observer.observe(el));return()=>observer.disconnect();
  },[scene,side,step,allowPlayback]);
  const shouldAutoPlay=autoPlay&&!live&&allowPlayback&&count>0;
  useEffect(()=>{setStep(0);setPlaying(shouldAutoPlay);},[turn,side,allowPlayback,shouldAutoPlay]);
  useEffect(()=>{
    if(!allowPlayback||!playing)return;
    if(step>=count){setPlaying(false);return;}
    const id=window.setTimeout(()=>setStep(s=>Math.min(count,s+1)),(step>0&&scene?.frames[step-1]?.kind==="move"?1150:750)/speed);
    return ()=>window.clearTimeout(id);
  },[allowPlayback,playing,step,count,speed,scene]);
  if(!scene)return <div className="space-y-2"><ReplayFieldRow evaluation={evaluation}><div className="rounded-xl border border-white/10 p-4 text-sm text-slate-400">No hay eventos visuales de este turno.</div></ReplayFieldRow><div className={"space-y-2 "+replayFieldFooterInset(evaluation)}>{decisionOverlay}{turnControls&&<div className="flex flex-wrap items-center justify-center gap-2" aria-label="Controles de turno">{turnControls.previous}{turnControls.indicator}{turnControls.next}</div>}</div></div>;
  const index=allowPlayback?Math.min(step,count):0;
  const frame=index>0?scene.frames[index-1]:undefined;
  const active=frame?.active??scene.start;
  const previous=index>1?scene.frames[index-2]:undefined;
  const attack=live?.attack??(frame?.kind==="move"?frame:frame?.label==="Bloqueado"&&previous?.kind==="move"&&previous.targets?.includes(frame.actor??"")?previous:undefined);
  const arrows=(attack?.targets??[]).flatMap(target=>{
    const from=geometry.slots[attack?.actor??""],to=geometry.slots[target];
    if(!from||!to)return [];
    const dx=to.x-from.x,dy=to.y-from.y,length=Math.hypot(dx,dy);
    if(length<40)return [];
    const ux=dx/length,uy=dy/length;
    const inset=Math.min(100,length*.32);
    const x1=from.x+ux*inset,y1=from.y+uy*inset;
    const tipX=to.x-ux*inset,tipY=to.y-uy*inset;
    const head=Math.min(18,(length-2*inset)*.45),halfWidth=head*.58;
    const x2=tipX-ux*head,y2=tipY-uy*head;
    const points=tipX+","+tipY+" "+(x2-uy*halfWidth)+","+(y2+ux*halfWidth)+" "+(x2+uy*halfWidth)+","+(y2-ux*halfWidth);
    const color=attack?.actor?.slice(0,2)===target.slice(0,2)?"#1556a0":"#9b263c";
    return [{target,x1,y1,x2,y2,points,color}];
  });
  const other=side==="p1"?"p2":"p1";
  const conditions=frame?.conditions??scene.conditions;
  const replayEffects=liveEffects??frame?.effects??data[turn]?.effects??[];
  const replayRoster=frame?.roster??data[turn]?.roster;
  const replayTeams=liveTeams??(!live&&rosterSpecies?{
    own:<ReplayTeamRail label={players[side]} cards={projectReplayRoster(rosterSpecies[side]??[],side,replayRoster,active)}/>,
    rival:<ReplayTeamRail label={players[other]} cards={projectReplayRoster(rosterSpecies[other]??[],other,replayRoster,active)}/>,
  }:undefined);
  const inlineRoster=geometry.width>=760;
  const narrowDecisionHeader=!!decisionOverlay&&geometry.width<760;
  const order=scene.frames.filter(f=>f.kind==="move"||f.kind==="switch");
  function row(s:Side,near:boolean){
    return <div className={"relative mx-auto w-[63%] max-w-[620px] "+(near?"-left-[4%]":"left-[4%]")}>
      <div className="absolute inset-x-0 bottom-6 h-[36%] rounded-[100%] bg-[#b8c6ac]/80"/>
      <ReplaySideScreens effects={replayEffects} side={s}/>
      <div className="relative grid grid-cols-2 gap-1">{["a","b"].map(letter=>{const slot=s+letter;return <ActiveSprite key={slot} slot={slot} mon={active[slot]} sets={visibleSets?.[s]} motion={live?.motions?.[slot]??(frame?.actor===slot?frame.kind:undefined)} action={live?.actions?.[slot]??(frame?.actor===slot?(frame.label??(frame.kind==="damage"?"Daño":frame.kind==="heal"?"Curación":frame.kind==="faint"?"KO":frame.text.split(" · ").slice(1).join(" · ")||frame.text)):attack?.actor===slot?attack.label:undefined)} outcomes={live?.outcomes?.[slot]??(frame?.slotOutcomes?.[slot]??(frame?.actor===slot?frame.outcomes:undefined))?.filter(o=>frame?.actor!==slot||o.text!==frame.label)} shield={live?.shields?.includes(slot)??frame?.protectedSlots?.includes(slot)??false} step={live?.revision??index} near={near} duration={live?.animationMs??420} selectable={live?.selectableSlots?.includes(slot)} onSelect={()=>live?.onSelectSlot?.(slot)}/>;})}</div>
    </div>;
  }
  function jump(n:number){setPlaying(false);setStep(n);}
  const controls=nativePlayback??{index,count,playing,speed,jump,toggle:()=>{if(index>=count)setStep(0);setPlaying(p=>!p);},toggleSpeed:()=>setSpeed(s=>s===1?2:1)};
  const showPlayback=!live||!!nativePlayback;
  const playbackButtonClass="size-8 shrink-0 border-slate-500/20 bg-white/30 p-0 text-slate-700 hover:bg-white/90 hover:text-slate-900 disabled:opacity-30";
  return <div className="min-w-0 space-y-1">
    <ReplayFieldRow evaluation={evaluation}>
    <div ref={fieldRef} className={"relative isolate h-[clamp(460px,60vh,650px)] w-full min-w-0 overflow-visible rounded-sm border border-[#c8d2c2] bg-[#e2e8e4] px-2 text-slate-800 "+(decisionOverlay?"flex flex-col pb-4 pt-2":"py-4")} style={{backgroundImage:"radial-gradient(#ffffffa0 1px, transparent 1px)",backgroundSize:"13px 13px",height:narrowDecisionHeader?"clamp(540px, calc(60vh + 80px), 730px)":undefined}}>
      <ReplayFieldEffects effects={replayEffects} conditions={conditions} previousEffects={live?priorLiveEffects:previous?.effects??data[turn]?.effects??[]} previousConditions={live?[]:previous?.conditions??scene.conditions} side={side} eventIndex={live?.revision??index}/>
      {decisionOverlay?<div className="relative z-10 min-w-0 shrink-0 space-y-1" aria-label="Cabecera del análisis">
        {decisionOverlay}
        <div className="flex h-7 min-w-0 items-center justify-end gap-2">
          <ReplayEffectBar effects={replayEffects} conditions={conditions} side={side} live={!!live} inHeader/>
          {frame&&!frame.actor&&<div className="max-w-[42%] shrink-0 truncate rounded border border-slate-300 bg-white/95 px-2 py-1 text-center text-xs font-medium" title={frame.text}>{frame.text}</div>}
        </div>
      </div>:<ReplayEffectBar effects={replayEffects} conditions={conditions} side={side} live={!!live}/>}
      {live&&!nativePlayback&&<div className="absolute left-2 top-10 z-10 rounded border border-slate-700/30 bg-white/60 px-2 py-0.5 text-sm font-bold">Turno {turn}</div>}

      {replayTeams&&inlineRoster&&<><div className="absolute bottom-12 left-[1%] z-[5] w-[13%]">{replayTeams.own}</div><div className="absolute bottom-12 right-[1%] z-[5] w-[13%]">{replayTeams.rival}</div></>}
      <div className={decisionOverlay?"relative flex min-h-0 flex-1 flex-col justify-between gap-2 pb-12 pt-1":"relative flex h-full min-h-0 flex-col justify-between gap-2 pb-12 pt-10"}>{row(other,false)}{row(side,true)}</div>
      {arrows.length>0&&geometry.width>0&&<svg aria-hidden="true" viewBox={"0 0 "+geometry.width+" "+geometry.height} className="pointer-events-none absolute inset-0 z-[2] h-full w-full overflow-visible">
        {arrows.map(a=><g key={a.target}>
          <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} stroke="#ffffff" strokeWidth={9} strokeLinecap="round"/>
          <polygon points={a.points} fill="#ffffff" stroke="#ffffff" strokeWidth={5} strokeLinejoin="round"/>
          <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} stroke={a.color} strokeWidth={5} strokeLinecap="round"/>
          <polygon points={a.points} fill={a.color} stroke={a.color} strokeWidth={1} strokeLinejoin="round"/>
        </g>)}
      </svg>}
      {showPlayback&&<div className="absolute bottom-2 left-1/2 z-[11] flex max-w-[calc(100%-12px)] -translate-x-1/2 items-center justify-center gap-0.5 rounded-lg border border-slate-500/20 bg-white/45 p-1 text-slate-700 shadow-sm backdrop-blur-sm transition-colors hover:bg-white/85 focus-within:bg-white/85" aria-label="Reproducción del turno">
        <Button type="button" variant="outline" size="icon" className={playbackButtonClass} title="Inicio del turno" aria-label="Inicio del turno" disabled={(!allowPlayback&&!nativePlayback)||controls.index===0} onClick={()=>controls.jump(0)}><SkipBack className="size-4"/></Button>
        <Button type="button" variant="ghost" size="icon" className={playbackButtonClass} aria-label="Evento anterior" title="Evento anterior" disabled={(!allowPlayback&&!nativePlayback)||controls.index===0} onClick={()=>controls.jump(Math.max(0,controls.index-1))}><StepBack className="size-4"/></Button>
        <Button type="button" variant="outline" size="icon" className="size-8 shrink-0 border-[#889b7e]/60 bg-[#a9bb97]/85 p-0 text-[#34452f] hover:bg-[#b9c9aa] hover:text-[#263824] disabled:opacity-30" aria-label={controls.playing?"Pausar":"Reproducir"} title={controls.playing?"Pausar":"Reproducir"} disabled={(!allowPlayback&&!nativePlayback)||controls.count===0} onClick={controls.toggle}>{controls.playing?<Pause className="size-4"/>:<Play className="size-4"/>}</Button>
        <Button type="button" variant="ghost" size="icon" className={playbackButtonClass} aria-label="Evento siguiente" title="Evento siguiente" disabled={(!allowPlayback&&!nativePlayback)||controls.index>=controls.count} onClick={()=>controls.jump(Math.min(controls.count,controls.index+1))}><StepForward className="size-4"/></Button>
        <Button type="button" variant="outline" size="icon" className={playbackButtonClass} title="Fin del turno" aria-label="Fin del turno" disabled={(!allowPlayback&&!nativePlayback)||controls.index===controls.count} onClick={()=>controls.jump(controls.count)}><SkipForward className="size-4"/></Button>
        <Button type="button" variant="ghost" size="sm" className="h-8 shrink-0 px-2 text-xs text-slate-700 hover:bg-white/80 hover:text-slate-900" onClick={controls.toggleSpeed} title="Cambiar velocidad" aria-label="Cambiar velocidad">{controls.speed}×</Button>
      </div>}
      {allowPlayback&&<div className={"absolute right-2 z-10 max-w-[45%] rounded-md border border-[#c8d2c2] bg-[#f3f6ef]/95 text-[11px] shadow-sm "+(!live&&geometry.width<680?"bottom-14":"bottom-2")}><button type="button" onClick={()=>setShowOrder(v=>!v)} className="flex w-full items-center gap-2 px-2 py-1 font-semibold">{showOrder?"▾":"▸"} Orden real <span className="ml-auto">{order.length}</span></button>{showOrder&&<div className="max-h-32 overflow-y-auto border-t border-[#c8d2c2] px-2 py-1">{order.map((f,i)=><p key={i} className="py-0.5">{i+1}. {f.text}{f.target&&f.active[f.target]?" → "+f.active[f.target].species:""}</p>)}</div>}</div>}
      <div aria-live="polite" className="sr-only">{live?.caption??frame?.text??("T"+turn+" · Antes")}</div>
      {live?.caption&&<div className={"absolute z-10 rounded-md px-3 py-2 text-sm font-semibold "+(nativePlayback?"left-1/2 top-10 max-w-[70%] -translate-x-1/2 truncate border border-slate-300 bg-white/95 text-slate-800":"inset-x-3 bottom-2 bg-slate-900/85 text-white")} title={live.caption}>{live.caption}</div>}
      {!decisionOverlay&&frame&&!frame.actor&&<div className={"absolute left-1/2 z-10 max-w-[42%] -translate-x-1/2 truncate rounded border border-slate-300 bg-white/95 px-2 py-1 text-center text-xs font-medium "+(live?"top-2":"top-10")} title={frame.text}>{frame.text}</div>}
    </div>
    </ReplayFieldRow>
    {replayTeams&&!inlineRoster&&<div className={"grid grid-cols-2 gap-2 "+replayFieldFooterInset(evaluation)}>{replayTeams.own}{replayTeams.rival}</div>}
    {showPlayback&&turnControls&&<div className={"flex flex-wrap items-center justify-center gap-2 py-2 "+replayFieldFooterInset(evaluation)} aria-label="Controles de turno">{turnControls.previous}{turnControls.indicator}{turnControls.next}</div>}
  </div>;
}
