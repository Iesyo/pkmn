"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { getSpriteUrl } from "@/lib/pokemon-data";
import { buildReplayPlayback, type PlaybackMon } from "@/lib/replay-playback.mjs";

type Side = "p1" | "p2";
function ActiveSprite({ mon, motion, step, near }: {mon?:PlaybackMon;motion?:string;step:number;near:boolean}) {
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
  if(!mon)return <div className="grid min-h-28 place-items-center text-xs text-slate-500">—</div>;
  const hp=mon.hp;
  return <div className="min-w-0 text-center">
    <div className="mx-auto max-w-36 rounded-lg border border-white/10 bg-[#101b21]/95 px-2 py-1 text-left shadow-sm">
      <div className="flex items-center justify-between gap-1"><span className="truncate text-[11px] font-semibold text-white" title={mon.species}>{mon.species}</span>{mon.status&&<span className="rounded bg-slate-700 px-1 text-[9px] uppercase text-slate-200">{mon.status}</span>}</div>
      <div className="mt-1 flex items-center gap-1"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">{hp!=null&&<div className={"h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none "+(hp>50?"bg-emerald-400":hp>20?"bg-amber-400":"bg-rose-400")} style={{width:hp+"%"}}/>}</div><span className="text-[10px] font-mono text-slate-200">{hp==null?"—":hp+"%"}</span></div>
    </div>
    <div className="relative mx-auto mt-1 flex h-24 w-28 items-center justify-center sm:h-28 sm:w-32">
      <div className="absolute bottom-1 h-4 w-[88%] rounded-[100%] bg-black/25 blur-[2px]"/>
      <div ref={sprite} className={"relative "+(hp===0?"opacity-25 grayscale":"")}><Image src={getSpriteUrl(mon.species)} alt={mon.species} width={112} height={112} unoptimized className="size-24 object-contain sm:size-28"/></div>
    </div>
  </div>;
}
export function ReplayTurnScene({log,turn,side,players,allowPlayback}:{log:string;turn:number;side:Side;players:Record<Side,string>;allowPlayback:boolean}){
  const data=useMemo(()=>buildReplayPlayback(log),[log]);
  const scene=data[turn];
  const [step,setStep]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1);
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
  function row(s:Side,near:boolean){return <div className="space-y-1"><div className={"text-center text-[11px] font-bold "+(near?"text-emerald-200":"text-rose-200")}>{players[s]??s}</div><div className="grid grid-cols-2 gap-3 px-3 sm:px-8">{["a","b"].map(letter=>{const slot=s+letter;return <ActiveSprite key={slot} mon={active[slot]} motion={frame?.actor===slot?frame.kind:undefined} step={index} near={near}/>;})}</div></div>;}
  return <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-950/60">
    <div className="relative overflow-hidden bg-gradient-to-b from-[#1b3742] via-[#35504b] to-[#172f28] px-3 py-3">
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-emerald-950/40 to-transparent"/>
      <div className="relative space-y-2">{row(other,false)}<div className="mx-auto h-px w-4/5 bg-white/15"/>{row(side,true)}</div>
      <div className="relative mt-2 flex min-h-9 items-center justify-center rounded-lg bg-black/30 px-2 py-1 text-center text-xs text-white" aria-live="polite">{frame?.text??("Turno "+turn+" · Inicio")}</div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 p-2">
      <div className="flex items-center gap-1"><Button type="button" variant="outline" size="sm" disabled={!allowPlayback||index===0} onClick={()=>{setPlaying(false);setStep(0);}}>↺</Button><Button type="button" size="sm" disabled={!allowPlayback||count===0} onClick={()=>{if(index>=count)setStep(0);setPlaying(p=>!p);}}>{playing?"Pausa":"▶ Reproducir turno"}</Button><Button type="button" variant="outline" size="sm" disabled={!allowPlayback||index>=count} onClick={()=>{setPlaying(false);setStep(s=>Math.min(count,s+1));}}>Paso ›</Button></div>
      <div className="flex items-center gap-2"><span className="font-mono text-xs text-slate-400">{index}/{count}</span><Button type="button" variant="ghost" size="sm" onClick={()=>setSpeed(s=>s===1?2:1)}>{speed}×</Button></div>
    </div>
  </div>;
}
