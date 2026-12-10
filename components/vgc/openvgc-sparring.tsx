"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ReplayTurnScene, type LiveBattleBoard } from "@/components/vgc/replay-turn-scene";
import { getSpriteUrl } from "@/lib/pokemon-data";
import type { WarRoomCorpusTeam } from "@/lib/war-room";
import { inspectBattleReadyPaste, shuffledSparringCandidates, sparringCorpusCandidates } from "@/lib/war-room-sparring";
import type { TeamVersion } from "@/lib/types";
import type { PlaybackBoard } from "@/lib/replay-playback.mjs";

const API = "/api/battle-lab/openvgc-sparring";
type SetSheet = {species:string;item?:string;ability?:string;moves?:string[]};
type OwnMon = {species:string;hp:number;max_hp:number;status:number;boosts:number[];moves:string[];pp:number[]};
type RivalMon = {species:string|null;hp_fraction:number;status:string|null;boosts:number[];fainted:boolean;mega:boolean};
type Battle = {
  revision:number;node:number;turn:number;pending:string;winner:number|null;status:number;
  human_to_move:boolean;actions:number[];gimmick:number[];forced_mask:number[];min_switches:number;
  own:{mons:OwnMon[];active:number[];mega_used:boolean;conds:Record<string,number>};
  opponent:{active:(RivalMon|null)[];preview:string[]};
  field:{weather:string;terrain:string;trick_room:number};
  history:{node:number;turn:number;pending:string}[];assisted:boolean;
};
type Job = {id:string;phase:string;stage?:string;message?:string;error?:string;commandId?:string;pendingCommandId?:string|null;preview?:{own:SetSheet[];opponent:SetSheet[]};battle?:Battle};
type Health = {ready:boolean;activeSessionId?:string|null;busy:boolean;message?:string};
type Action = [number,number];
const stats = ["Atk","Def","SpA","SpD","Spe","Acc","Eva"];
const statusNames = ["","brn","frz","par","psn","tox","slp"];
function boosts(values:number[]) {return Object.fromEntries(values.map((v,i)=>[stats[i]??String(i),v]));}
function board(b:Battle):LiveBattleBoard {
  const active:PlaybackBoard={};
  b.own.active.slice(0,2).forEach((idx,i)=>{
    const m=b.own.mons[idx]; if(!m)return;
    active["p1"+"ab"[i]]={species:m.species,name:m.species,hp:Math.round(100*m.hp/Math.max(1,m.max_hp)),status:statusNames[m.status]??"",boosts:boosts(m.boosts)};
  });
  b.opponent.active.forEach((m,i)=>{
    if(!m?.species)return;
    active["p2"+"ab"[i]]={species:m.species,name:m.species,hp:Math.round(m.hp_fraction*100),status:m.status==="none"?"":m.status??"",boosts:boosts(m.boosts)};
  });
  const conditions:string[]=[];
  if(b.field.weather&&!["None","Clear"].includes(b.field.weather))conditions.push(b.field.weather);
  if(b.field.terrain&&!["None","Clear"].includes(b.field.terrain))conditions.push(b.field.terrain);
  if(b.field.trick_room)conditions.push("Trick Room · "+b.field.trick_room);
  if(b.own.conds.tailwind)conditions.push("Tailwind propio · "+b.own.conds.tailwind);
  return {active,conditions,revision:b.revision};
}
async function request<T>(path="",data?:unknown,signal?:AbortSignal):Promise<T>{
  const res=await fetch(API+path,{cache:"no-store",signal,...(data===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)})});
  const result=await res.json();
  if(!res.ok)throw new Error(typeof result.detail==="string"?result.detail:"HTTP "+res.status);
  return result as T;
}
function Sprite({species}:{species:string}){
  return <img src={getSpriteUrl(species)} alt={species} className="mx-auto h-14 w-14 object-contain [image-rendering:pixelated]"/>;
}
function choices(b:Battle,slot:number){
  const m=b.own.mons[b.own.active[slot]];
  const target=(i:number)=>i===3?"propio":i===2?"aliado":b.opponent.active[i]?.species??("rival "+(i+1));
  return Array.from({length:21},(_,a)=>a).filter(a=>(b.actions[slot]&(1<<a))!==0).map(a=>({
    a,label:a===20?"Pasar":a>=16?"Cambiar → "+(b.own.mons[a-16]?.species??"reserva"): (m?.moves[Math.floor(a/4)]??"Movimiento")+" · "+target(a%4)
  }));
}
async function loadRivalPaste(candidate:WarRoomCorpusTeam):Promise<string>{
  const response=candidate.savedPasteId
    ? await fetch("/api/scouting-pastes/"+encodeURIComponent(candidate.savedPasteId),{cache:"no-store",signal:AbortSignal.timeout(10000)})
    : await fetch("/api/pokepaste-import",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url:candidate.pokepasteUrl}),signal:AbortSignal.timeout(10000)});
  const data=await response.json();
  if(!response.ok)throw new Error("No se pudo recuperar el paste");
  const paste=candidate.savedPasteId?data.item?.paste:data.paste;
  if(typeof paste!=="string"||!inspectBattleReadyPaste(paste).ready)throw new Error("Paste incompleto");
  return paste;
}
export function OpenVgcSparring({team,corpusTeams}:{team:TeamVersion;corpusTeams:WarRoomCorpusTeam[]}){
  const ownReport=useMemo(()=>inspectBattleReadyPaste(team.paste),[team.paste]);
  const currentCorpus=useMemo(()=>corpusTeams.filter(t=>!t.historical&&t.formatId==="champions-m-d"),[corpusTeams]);
  const candidates=useMemo(()=>sparringCorpusCandidates(currentCorpus),[currentCorpus]);
  const [searchMessage,setSearchMessage]=useState("");
  const [rivalLabel,setRivalLabel]=useState("");
  const [rival,setRival]=useState("");
  const [id,setId]=useState("");
  const [job,setJob]=useState<Job|null>(null);
  const [bring,setBring]=useState<number[]>([]);
  const [actions,setActions]=useState<(Action|null)[]>([null,null]);
  const [busy,setBusy]=useState(false);
  const [pending,setPending]=useState("");
  const [error,setError]=useState("");
  const lock=useRef(false);
  const battle=job?.battle;
  const live=useMemo(()=>battle?board(battle):null,[battle]);
  const previous=useRef<LiveBattleBoard|null>(null);
  const [display,setDisplay]=useState<LiveBattleBoard|null>(null);
  useEffect(()=>{
    if(!live){previous.current=null;setDisplay(null);return;}
    const old=previous.current;
    if(old?.revision===live.revision)return;
    const motions:Record<string,string>={};
    if(old)for(const [slot,m] of Object.entries(live.active)){
      const p=old.active[slot];
      if(!p||p.species!==m.species)motions[slot]="switch";
      else if(p.hp!=null&&m.hp!=null&&m.hp<p.hp)motions[slot]=m.hp===0?"faint":"damage";
      else if(p.hp!=null&&m.hp!=null&&m.hp>p.hp)motions[slot]="heal";
    }
    previous.current=live;setDisplay({...live,motions});
  },[live]);
  useEffect(()=>{
    let alive=true;
    request<Health>("/health").then(h=>{if(alive&&h.activeSessionId)setId(h.activeSessionId);}).catch(e=>{if(alive)setError(e.message);});
    return()=>{alive=false;};
  },[]);
  useEffect(()=>{
    if(!id)return;
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try{
        const next=await request<Job>("/"+id,undefined,controller.signal);
        if(controller.signal.aborted)return;
        setJob(next);
        if(next.phase==="error")setError(next.message??"Error de OpenVGC.");
        if(next.commandId)setPending(p=>p===next.commandId?"":p);
        if(next.phase!=="queued"&&next.phase!=="running")setPending("");
        if(next.phase==="queued"||next.phase==="running")timer=setTimeout(poll,180);
      }catch(e){if(!controller.signal.aborted){setError(e instanceof Error?e.message:String(e));timer=setTimeout(poll,1500);}}
    }
    void poll();return()=>{controller.abort();clearTimeout(timer);};
  },[id]);
  useEffect(()=>{setActions([null,null]);},[battle?.revision]);
  const active=Boolean(id&&!job)||job?.phase==="queued"||job?.phase==="running";
  const blocked=busy||Boolean(pending)||Boolean(job?.pendingCommandId);
  async function launch(manual=false){
    if(lock.current||!ownReport.ready||team.format!=="champions")return;lock.current=true;setBusy(true);setError("");setSearchMessage("");
    try{
      let paste=rival.trim(),label="Paste manual";
      if(!manual){
        paste="";
        const pool=shuffledSparringCandidates(currentCorpus).slice(0,20);
        for(let i=0;i<pool.length;i++){
          setSearchMessage("Buscando rival completo · "+(i+1)+"/"+pool.length);
          try{paste=await loadRivalPaste(pool[i]);label=pool[i].playerName||pool[i].id;break;}catch{/* Saltar fuentes inaccesibles o incompletas sin inferir datos. */}
        }
        if(!paste)throw new Error("No encontramos un rival completo entre los candidatos consultados. Reintenta o usa un paste manual.");
      }
      if(!inspectBattleReadyPaste(paste).ready)throw new Error("El paste rival debe contener seis sets completos.");
      setSearchMessage("Preparando partida…");
      const next=await request<Job>("",{teamPaste:team.paste,rivalPaste:paste});
      setRivalLabel(label);
      setBring([]);setActions([null,null]);previous.current=null;setDisplay(null);setJob(next);setId(next.id);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{lock.current=false;setBusy(false);setSearchMessage("");}
  }
  async function command(data:Record<string,unknown>){
    if(lock.current||blocked||!id)return;lock.current=true;setBusy(true);setError("");
    try{const ack=await request<{commandId:string}>("/"+id+"/command",data);setPending(ack.commandId);}
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{lock.current=false;setBusy(false);}
  }
  async function cancel(){
    if(lock.current||!id)return;lock.current=true;setBusy(true);
    try{const next=await request<Job>("/"+id+"/cancel",{});setJob(next);setId("");setPending("");setDisplay(null);previous.current=null;}
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{lock.current=false;setBusy(false);}
  }
  function select(slot:number,a:number,mega=0){setActions(old=>old.map((x,i):Action|null=>i===slot?[a,mega]:x));}
  const canAdvance=!!battle&&(!battle.human_to_move||(actions.every(Boolean)&&!(
    actions[0]&&actions[1]&&actions[0][0]>=16&&actions[0][0]<20&&actions[0][0]===actions[1][0]
  )&&!(actions[0]?.[1]&&actions[1]?.[1])));
  return <section className="space-y-3 rounded-xl border border-white/10 bg-slate-900/50 p-3">
    <header className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-bold text-white">Sparring · OpenVGC</h2><p className="text-xs text-slate-400">M-D · Fast · BO1 · entrenamiento experimental</p></div>{id&&(active||!job)&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>void cancel()}>Cancelar sesión</Button>}</header>
    {(error||job?.error)&&<p role="alert" className="rounded border border-rose-500/30 p-2 text-xs text-rose-300">{error||job?.error}</p>}
    {!active&&<div className="space-y-3">
      <div className="rounded-lg border border-white/10 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs text-slate-400">Tu equipo de War Room</p><h3 className="text-sm font-bold text-white">{team.name}</h3></div><span className={"text-xs "+(ownReport.ready&&team.format==="champions"?"text-emerald-300":"text-amber-300")}>{ownReport.ready&&team.format==="champions"?"Paste completo":"Revisar equipo"}</span></div>
        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">{team.pokemon.map((m,i)=><div key={i} className="rounded-md border border-white/5 bg-slate-950/40 p-1 text-center text-xs"><Sprite species={m.species}/>{m.species}</div>)}</div>
        {(!ownReport.ready||team.format!=="champions")&&<details className="mt-2 text-xs text-amber-300"><summary>Requisitos de legalidad</summary>{team.format!=="champions"&&<p>Selecciona un equipo de Pokémon Champions.</p>}{ownReport.issues.map(issue=><p key={issue}>{issue}</p>)}</details>}
      </div>
      <div className="flex flex-wrap items-center gap-2"><Button disabled={blocked||!ownReport.ready||team.format!=="champions"||!candidates.length} onClick={()=>void launch()}>Buscar rival y pelear</Button><span className="text-xs text-slate-400">{candidates.length} candidatos M-D de VGCPastes / Mis pastes</span></div>
      {searchMessage&&<p role="status" className="text-xs text-cyan-300">{searchMessage}</p>}
      <details className="rounded-lg border border-white/10 p-2"><summary className="cursor-pointer text-xs text-slate-400">Usar un paste rival manual</summary><textarea rows={5} value={rival} disabled={blocked} onChange={e=>setRival(e.target.value)} className="mt-2 w-full rounded-md border border-white/10 bg-slate-950 p-2 font-mono text-xs" placeholder="Seis sets con Stat Points y naturaleza"/><Button disabled={blocked||!ownReport.ready||team.format!=="champions"||!rival.trim()} onClick={()=>void launch(true)}>Preparar partida</Button></details>
    </div>}
    {active&&rivalLabel&&<p className="text-xs text-slate-400">Rival: {rivalLabel}</p>}
    {active&&job?.stage!=="preview"&&!battle&&<p className="text-sm text-slate-400">{job?.message??"Cargando modelo…"}</p>}
    {active&&job?.stage==="preview"&&job.preview&&<div className="space-y-3">
      <div className="grid grid-cols-6 gap-1">{job.preview.opponent.map((m,i)=><div key={i} className="text-center text-[10px] text-slate-400"><Sprite species={m.species}/>{m.species}</div>)}</div>
      <p className="text-xs text-slate-300">Selecciona cuatro en orden: dos leads, dos reservas.</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{job.preview.own.map((m,i)=>{const rank=bring.indexOf(i);return <button key={i} type="button" disabled={blocked} onClick={()=>setBring(b=>b.includes(i)?b.filter(v=>v!==i):b.length<4?[...b,i]:b)} className={"relative rounded-lg border p-2 text-xs "+(rank>=0?"border-cyan-400 bg-cyan-400/10":"border-white/10")}><Sprite species={m.species}/>{m.species}{rank>=0&&<span className="absolute right-1 top-1 rounded bg-cyan-500 px-1 text-slate-950">{rank+1}</span>}</button>;})}</div>
      <Button disabled={blocked||bring.length!==4} onClick={()=>void command({op:"start",bring})}>Comenzar combate</Button>
    </div>}
    {battle&&display&&<div className="grid gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(240px,1fr)]">
      <div><ReplayTurnScene log="" turn={battle.turn} side="p1" players={{p1:"Tú",p2:"OpenVGC"}} allowPlayback={false} live={display}/>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <Button variant="outline" size="sm" disabled={!active||blocked||battle.history.length<2} onClick={()=>void command({op:"undo",revision:battle.revision})}>Deshacer turno</Button>
          <select aria-label="Retroceder a posición" value={battle.node} disabled={!active||blocked} className="rounded border border-white/10 bg-slate-950 p-1 text-xs" onChange={e=>void command({op:"rewind",node:Number(e.target.value),revision:battle.revision})}>{battle.history.map(h=><option key={h.node} value={h.node}>T{h.turn} · {h.pending==="forced"?"Cambio":"Posición"} #{h.node}</option>)}</select>
          <Button variant="outline" size="sm" disabled={!active||blocked} onClick={()=>void command({op:"close"})}>Cerrar partida</Button>
        </div>
      </div>
      <aside className="space-y-2"><div className="text-sm font-bold text-white">Turno {battle.turn}{battle.assisted&&<span className="ml-2 text-xs text-amber-300">Asistida</span>}</div>
        {battle.pending==="over"?<p className="text-sm">{battle.winner===0?"Victoria":battle.winner===1?"Derrota":"Combate terminado"}</p>:battle.human_to_move?<>
          {[0,1].map(slot=><div key={slot} className="space-y-1 rounded-lg border border-white/10 p-2"><p className="text-xs font-bold">{battle.own.mons[battle.own.active[slot]]?.species??"Slot "+(slot+1)}</p><div className="grid grid-cols-1 gap-1">{choices(battle,slot).map(c=><button key={c.a} type="button" disabled={!active||blocked} onClick={()=>select(slot,c.a)} className={"rounded border px-2 py-1 text-left text-xs "+(actions[slot]?.[0]===c.a?"border-cyan-400 bg-cyan-400/15":"border-white/10 hover:bg-white/5")}>{c.label}</button>)}</div>{actions[slot]&&(battle.gimmick[slot]&(1<<actions[slot]![0]))!==0&&<label className="flex gap-2 text-xs"><input type="checkbox" checked={Boolean(actions[slot]?.[1])} disabled={blocked} onChange={e=>select(slot,actions[slot]![0],e.target.checked?1:0)}/>Mega</label>}</div>)}
        </>:<p className="text-xs text-slate-400">El rival debe elegir un cambio.</p>}
        {battle.pending!=="over"&&<Button className="w-full" disabled={!active||blocked||!canAdvance} onClick={()=>void command({op:"advance",revision:battle.revision,actions:battle.human_to_move?actions:null})}>{blocked?"Resolviendo…":battle.human_to_move?"Confirmar jugada":"Continuar"}</Button>}
      </aside>
    </div>}
  </section>;
}
