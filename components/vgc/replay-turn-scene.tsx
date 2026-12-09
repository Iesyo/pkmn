"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { getSpriteUrl } from "@/lib/pokemon-data";
import { buildReplayPlayback, type PlaybackMon } from "@/lib/replay-playback.mjs";

type Side = "p1" | "p2";
export type VisibleSet={species:string;ability:string;item:string;moves:string[];source:"paste"|"sheet"};
const speciesKey=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,"");
function ActiveSprite({ mon, motion, step, near, sets }: {mon?:PlaybackMon;motion?:string;step:number;near:boolean;sets?:VisibleSet[]}) {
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
    const animation=sprite.current.animate(effects[motion],{duration:420,easing:"ease-out"});
    return ()=>animation.cancel();
  },[step,motion,near]);
  if(!mon)return <div className="grid h-40 place-items-center text-xs text-slate-400">—</div>;
  const hp=mon.hp;
  const matches=sets?.filter(x=>speciesKey(x.species)===speciesKey(mon.species))??[];
  const sheet=matches.length===1?matches[0]:undefined;
  const boosts=Object.entries(mon.boosts??{}).filter(([,v])=>v!==0);
  return <div className="group relative min-w-0 text-center">
    <div className="relative mx-auto flex h-[clamp(100px,19vh,190px)] w-full items-center justify-center">
      <div ref={sprite} className={"relative "+(hp===0?"opacity-25 grayscale":"")}><Image src={getSpriteUrl(mon.species)} alt={mon.species} width={168} height={168} unoptimized className="h-[clamp(96px,18vh,176px)] w-auto object-contain [image-rendering:pixelated]"/></div>
      {boosts.length>0&&<div className="absolute right-1 top-3 flex max-w-[40%] flex-wrap justify-end gap-1">{boosts.map(([stat,value])=><span key={stat} className={"rounded border border-current/20 bg-white/90 px-1 text-[10px] font-bold "+(value<0?"text-orange-700":"text-green-700")}>{value>0?"+":""}{value} {stat}</span>)}</div>}
      {mon.status&&<span className="absolute bottom-1 right-2 rounded bg-slate-700 px-1 text-[10px] uppercase text-white">{mon.status}</span>}
    </div>
    <div className="mx-auto max-w-32"><div className="h-2 overflow-hidden rounded-full bg-slate-400/25">{hp!=null&&<div className={"h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none "+(hp>50?"bg-[#69a75d]":hp>20?"bg-[#d7a533]":"bg-[#d56a65]")} style={{width:hp+"%"}}/>}</div><span className="text-xs font-bold text-slate-700">{hp==null?"—":hp+"%"}</span></div>
    <div tabIndex={0} aria-label={mon.species+" · "+(hp==null?"PS desconocidos":hp+"% PS")} className="absolute inset-0 outline-none">
      <div className="pointer-events-none absolute bottom-full left-1/2 z-20 hidden w-56 -translate-x-1/2 rounded-md border border-slate-300 bg-[#f6f7f0] p-2 text-left text-xs text-slate-700 shadow-lg group-hover:block group-focus-within:block">
        <strong>{mon.species}</strong><p>PS: {hp==null?"—":hp+"%"}</p>{mon.status&&<p>Estado: {mon.status}</p>}{boosts.map(([k,v])=><p key={k}>{k}: {v>0?"+":""}{v}</p>)}{sheet&&<div className="mt-2 border-t border-slate-300 pt-1"><p>Habilidad: {sheet.ability||"—"}</p><p>Objeto: {sheet.item||"—"}</p><div className="mt-1 grid grid-cols-2 gap-1">{sheet.moves.map(m=><span key={m} className="rounded border border-slate-300 px-1 text-[10px]">{m}</span>)}</div><p className="mt-1 text-[10px] text-slate-500">{sheet.source==="paste"?"Paste aportado":"Hoja abierta"}</p></div>}
      </div>
    </div>
  </div>;
}
export function ReplayTurnScene({log,turn,side,players,allowPlayback,visibleSets}:{log:string;turn:number;side:Side;players:Record<Side,string>;allowPlayback:boolean;visibleSets?:Partial<Record<Side,VisibleSet[]>>}){
  const data=useMemo(()=>buildReplayPlayback(log),[log]);
  const scene=data[turn];
  const [step,setStep]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1);
  const [showOrder,setShowOrder]=useState(false);
  const count=scene?.frames.length??0;
  useEffect(()=>{setStep(0);setPlaying(false);},[turn,side,allowPlayback]);
  useEffect(()=>{
    if(!allowPlayback||!playing)return;
    if(step>=count){setPlaying(false);return;}
    const id=window.setTimeout(()=>setStep(s=>Math.min(count,s+1)),700/speed);
    return ()=>window.clearTimeout(id);
  },[allowPlayback,playing,step,count,speed]);
  if(!scene)return <div className="rounded-xl border border-white/10 p-4 text-sm text-slate-400">No hay eventos visuales de este turno.</div>;
  const index=allowPlayback?Math.min(step,count):0;
  const frame=index>0?scene.frames[index-1]:undefined;
  const active=frame?.active??scene.start;
  const other=side==="p1"?"p2":"p1";
  const conditions=frame?.conditions??scene.conditions;
  const order=scene.frames.filter(f=>f.kind==="move"||f.kind==="switch");
  function row(s:Side,near:boolean){
    return <div className={"relative mx-auto w-[63%] max-w-[620px] "+(near?"mr-[23%]":"ml-[23%]")}>
      <div className="absolute inset-x-0 bottom-6 h-[36%] rounded-[100%] bg-[#b8c6ac]/80"/>
      <div className="relative grid grid-cols-2 gap-1">{["a","b"].map(letter=>{const slot=s+letter;return <ActiveSprite key={slot} mon={active[slot]} sets={visibleSets?.[s]} motion={frame?.actor===slot?frame.kind:undefined} step={index} near={near}/>;})}</div>
    </div>;
  }
  function jump(n:number){setPlaying(false);setStep(n);}
  return <div className="space-y-1">
    <div className="flex flex-wrap items-center gap-1 text-xs">
      <Button type="button" variant="outline" size="sm" disabled={index===0} onClick={()=>jump(0)}>Antes</Button>
      <Button type="button" variant="outline" size="sm" disabled={!allowPlayback||index===count} onClick={()=>jump(count)}>Después</Button>
      <Button type="button" variant="ghost" size="sm" disabled={!allowPlayback||count===0} onClick={()=>{if(index>=count)setStep(0);setPlaying(p=>!p);}}>{playing?"Ⅱ":"▶"}</Button>
      <Button type="button" variant="ghost" size="sm" disabled={!allowPlayback||index>=count} onClick={()=>jump(Math.min(count,index+1))}>Paso ›</Button>
      <Button type="button" variant="ghost" size="sm" onClick={()=>setSpeed(s=>s===1?2:1)}>{speed}×</Button>
      <span className="ml-auto font-mono text-slate-400">{index}/{count}</span>
    </div>
    <div className="relative min-h-[clamp(390px,55vh,590px)] overflow-visible rounded-sm border border-[#c8d2c2] bg-[#e2e8e4] px-2 py-4 text-slate-800" style={{backgroundImage:"radial-gradient(#ffffffa0 1px, transparent 1px)",backgroundSize:"13px 13px"}}>
      <div className="absolute left-2 top-2 z-10 flex max-w-[42%] flex-col items-start gap-1">{conditions.map(x=><span key={x} className="rounded-sm border border-[#c8d2c2] bg-[#f4f6ef]/95 px-1.5 py-0.5 text-xs font-semibold">{x}</span>)}</div>
      <div className="flex min-h-[clamp(360px,51vh,560px)] flex-col justify-between gap-5 pb-7 pt-4">{row(other,false)}{row(side,true)}</div>
      {allowPlayback&&<div className="absolute bottom-2 right-2 z-10 max-w-[45%] rounded-md border border-[#c8d2c2] bg-[#f3f6ef]/95 text-[11px] shadow-sm"><button type="button" onClick={()=>setShowOrder(v=>!v)} className="flex w-full items-center gap-2 px-2 py-1 font-semibold">{showOrder?"▾":"▸"} Orden real <span className="ml-auto">{order.length}</span></button>{showOrder&&<div className="max-h-32 overflow-y-auto border-t border-[#c8d2c2] px-2 py-1">{order.map((f,i)=><p key={i} className="py-0.5">{i+1}. {f.text}{f.target&&f.active[f.target]?" → "+f.active[f.target].species:""}</p>)}</div>}</div>}
      <div aria-live="polite" className="absolute bottom-2 left-2 max-w-[48%] truncate rounded bg-[#f4f6ef]/95 px-2 py-1 text-[11px] font-medium">{frame?.text??("T"+turn+" · Antes")}</div>
    </div>
  </div>;
}
