"use client";

import { HeldItemLabel } from "@/components/vgc/held-item-label";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Flag, Undo2, Lightbulb, LayoutGrid, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ReplayTurnScene, ReplayTeamRail, buildReplayTurnControls, type LiveBattleBoard, type VisibleSet } from "@/components/vgc/replay-turn-scene";
import { getSpriteUrl, getMoveData } from "@/lib/pokemon-data";
import { availableActions, completePasses, legalJoint, targetCode } from "@/lib/openvgc-sparring-choices.mjs";
import { chooseRotatingRival, cleanRotation, type Rotation } from "@/lib/openvgc-rival-rotation.mjs";
import type { WarRoomCorpusTeam } from "@/lib/war-room";
import { inspectBattleReadyPaste, shuffledSparringCandidates, sparringCorpusCandidates } from "@/lib/war-room-sparring";
import type { TeamVersion, TeamGroup } from "@/lib/types";
import {getMoveData as getMoveDetails, type ShowdownSnapshot} from "@/lib/showdown-data";
import { projectLiveBattleEffects, groupNativeReplayTurns, type PlaybackVolatile, type PlaybackBoard } from "@/lib/replay-playback.mjs";

const API = "/api/battle-lab/openvgc-sparring";
const ROTATION_KEY="pkmn:openvgc:champions-m-d:rival-rotation:v1";
type SetSheet = {species:string;item?:string;ability?:string;moves?:string[];nature?:string};
type OwnMon = {species:string;item:string;ability:string;hp:number;max_hp:number;status:number;boosts:number[];moves:string[];pp:number[]};
type RivalMon = {species:string|null;hp_fraction:number;status:string|null;boosts:number[];fainted:boolean;mega:boolean;item?:string;ability?:string;effects?:PlaybackVolatile[]};
type Battle = {
  revision:number;node:number;turn:number;pending:string;winner:number|null;status:number;
  human_to_move:boolean;actions:number[];gimmick:number[];forced_mask:number[];min_switches:number;
  own:{mons:OwnMon[];active:number[];mega_used:boolean;conds:Record<string,number>;active_effects?:PlaybackVolatile[][]};
  opponent:{active:(RivalMon|null)[];preview:string[]};
  field:{weather:string;weather_turns?:number;terrain:string;terrain_turns?:number;trick_room:number;gravity?:number};
  opponent_conds?:Record<string,number>;
  rival_seen?:Record<string,{hp_fraction:number;fainted:boolean;item?:string;ability?:string}>;
  battle_log?:LogGroup[];
  history:{node:number;turn:number;pending:string}[];assisted:boolean;
  visible_sheets?:{p1:SetSheet[];p2:SetSheet[]};last_actions?:PublicEvent[];parent_node?:number|null;
  trace_available?:boolean;timeline?:PublicFrame[];
};
type PublicEvent = {kind?:"move"|"faint";slot:string;move:string;target:string|null};
type LogEntry = {frame:number;kind:string;text:string};
type LogGroup = {node:number;turn:number|null;forced:boolean;entries:LogEntry[]};
type PublicDetail = {slot:string;target:string;actor_species:string;target_species:string;move:string;kind:"hit"|"miss"|"blocked"|"immune"|"substitute"|"flinch"|"cant";percent:number|null;amount:number|null;critical:boolean;cause?:string;delayed?:boolean};
type PublicFrame = Pick<Battle,"own"|"opponent"|"field"|"opponent_conds"|"rival_seen"> & {phase:string;events:PublicEvent[];details?:PublicDetail[]};
type CoachHint = {revision:number;node:number;value:number;score:number;actions:Action[];source:"Fast"};
type PositionEvaluation = {revision:number;node:number;score:number|null;value?:number;source:"Fast"|"result"|"unavailable"};
type PreviewHint = {source:"Fast"|"Value";options:{bring:number[];probability:number}[]};
type MatchFormat="bo1"|"bo3";
type SeriesState={id:string;mode:MatchFormat;game:number;humanWins:number;rivalWins:number;finished:boolean;results:("win"|"loss"|"tie")[];canContinue:boolean};
type BringMode="head"|"value";
type TurnMode="fast"|"search_opening";
type TurnDecision={source:"Search"|"Fast";worlds?:number;arm?:string;elapsedMs?:number;reason?:string};
type Job = {lastTurnPolicy?:TurnDecision|null;capabilities?:{bringRequested:BringMode;bringPicker:BringMode|null;turnPolicy:string;chaos:string;seriesLeadMemory:boolean};series?:SeriesState;previewHint?:PreviewHint|null;archiveId?:string|null;archiveError?:string|null;evaluation?:PositionEvaluation|null;hint?:CoachHint|null;id:string;phase:string;stage?:string;message?:string;error?:string;commandId?:string;pendingCommandId?:string|null;preview?:{own:SetSheet[];opponent:SetSheet[]};battle?:Battle};
type Health = {ready:boolean;activeSessionId?:string|null;busy:boolean;message?:string};
type Action = [number,number];
const stats = ["Atk","Def","SpA","SpD","Spe","Acc","Eva"];
const statusNames = ["","brn","frz","par","psn","tox","slp"];
function boosts(values:number[]) {return Object.fromEntries(values.map((v,i)=>[stats[i]??String(i),v]));}
const rosterKey=(v:string)=>v.toLowerCase().replace(/-mega(?:-[xyz])?$/i,"").replace(/[^a-z0-9]/g,"");
const hpPercent=(fraction:number)=>fraction>0?Math.max(1,Math.min(100,Math.round(fraction*100))):0;
type CombatSetState={item?:string;ability?:string};
type SparringBoard=LiveBattleBoard&{ownHp:Record<string,number>;rivalHp:Record<string,number>;ownKnown:Record<string,CombatSetState>;rivalKnown:Record<string,CombatSetState>};
function board(b:Pick<Battle,"own"|"opponent"|"field"|"opponent_conds"|"rival_seen"|"revision">):SparringBoard {
  const active:PlaybackBoard={};
  b.own.active.slice(0,2).forEach((idx,i)=>{
    const m=b.own.mons[idx]; if(!m)return;
    active["p1"+"ab"[i]]={species:m.species,name:m.species,hp:m.hp>0?Math.max(1,Math.round(100*m.hp/Math.max(1,m.max_hp))):0,status:statusNames[m.status]??"",boosts:boosts(m.boosts),item:m.item,ability:m.ability,volatiles:b.own.active_effects?.[i]};
  });
  b.opponent.active.forEach((m,i)=>{
    if(!m?.species)return;
    active["p2"+"ab"[i]]={species:m.species,name:m.species,hp:m.hp_fraction>0?Math.max(1,Math.round(m.hp_fraction*100)):0,status:m.status==="none"?"":m.status??"",boosts:boosts(m.boosts),item:m.item,ability:m.ability,volatiles:m.effects};
  });
  const effects=projectLiveBattleEffects(b.field,b.own.conds,b.opponent_conds);
  const conditions=effects.map(e=>e.name);
  const ownHp=Object.fromEntries(b.own.mons.map(m=>[rosterKey(m.species),hpPercent(m.hp/Math.max(1,m.max_hp))]));
  const rivalHp=Object.fromEntries(Object.entries(b.rival_seen??{}).map(([key,m])=>[key,m.fainted?0:hpPercent(m.hp_fraction)]));
  const ownKnown=Object.fromEntries(b.own.mons.map(m=>[rosterKey(m.species),{item:m.item,ability:m.ability}]));
  const rivalKnown=Object.fromEntries(Object.entries(b.rival_seen??{}).map(([key,m])=>[key,{item:m.item,ability:m.ability}]));
  return {active,conditions,effects,revision:b.revision,ownHp,rivalHp,ownKnown,rivalKnown};
}
const cantLabels:Record<string,string>={Sleep:"Dormido",Freeze:"Congelado",Paralysis:"Parálisis",Confusion:"Confusión",Recharge:"Recarga",Truant:"Truant",Attract:"Attract","Throat Chop":"Throat Chop","Move restricted":"Movimiento restringido"};
const prevented=(d:PublicDetail)=>d.kind==="flinch"||d.kind==="cant";
function outcomeText(d:PublicDetail){
  if(d.kind==="cant")return cantLabels[d.cause??""]??d.cause??"No puede actuar";
  const amount=d.kind==="hit"?(d.percent?"−"+d.percent+"%":"0%"):d.kind==="miss"?"MISS":d.kind==="flinch"?"FLINCH":d.kind==="blocked"?"Bloqueado":d.kind==="immune"?(d.cause?d.cause+" · Sin efecto":"Sin efecto"):"Sustituto";
  return (d.critical?"CRIT · ":"")+amount;
}
function logText(entry:LogEntry){
  // Older archives retained only the net HP change; never reconstruct crits/misses.
  const match=entry.text.match(/^(.*): (\d+)% → (\d+)% PS\.$/);
  if(!match)return entry.text;
  const delta=Number(match[3])-Number(match[2]);
  return match[1]+": Cambio de PS "+(delta>0?"+":"")+delta+"% ("+match[2]+"% → "+match[3]+"%).";
}
function resolutionFrames(battle:Pick<Battle,"own"|"opponent"|"field"|"opponent_conds"|"rival_seen"|"revision"|"timeline"|"last_actions">,old:SparringBoard){
  const live=board(battle);
      let prior=old;
      const next:SparringBoard[]=[];
      for(const [i,point] of (battle.timeline??[]).entries()){
        const view=board({...battle,...point,rival_seen:point.rival_seen??{}});
        const motions:Record<string,string>={};
        for(const [slot,m] of Object.entries(view.active)){
          const p=prior.active[slot];
          if(!p||p.species!==m.species)motions[slot]="switch";
          else if(p.hp!=null&&m.hp!=null&&m.hp<p.hp)motions[slot]=m.hp===0?"faint":"damage";
          else if(p.hp!=null&&m.hp!=null&&m.hp>p.hp)motions[slot]="heal";
          else if(p.status!==m.status||p.item!==m.item||p.ability!==m.ability||JSON.stringify(p.boosts)!==JSON.stringify(m.boosts)||JSON.stringify(p.volatiles)!==JSON.stringify(m.volatiles))motions[slot]="status";
        }
        const events=point.events??[],moves=events.filter(e=>e.kind==="move");
        const labels:Record<string,string>={};
        const messages=events.map(e=>{
          const name=prior.active[e.slot]?.species??view.active[e.slot]?.species??"Pokémon";
          if(e.kind==="move"&&prior.active[e.slot]?.species===view.active[e.slot]?.species){labels[e.slot]=e.move;if(!motions[e.slot])motions[e.slot]="move";}
          if(e.kind==="faint"&&view.active[e.slot]?.hp===0)labels[e.slot]="KO";
          return e.kind==="faint"?name+" se debilitó":name+" usó "+e.move;
        });
        const outcomes:NonNullable<LiveBattleBoard["outcomes"]>={};
        const shields:string[]=[];
        const addOutcome=(slot:string,text:string,tone:"damage"|"critical"|"heal"|"neutral")=>{(outcomes[slot]??=[]).push({text,tone});};
        const details=point.details??[];
        const same=(slot:string,species:string)=>prior.active[slot]?.species===species&&view.active[slot]?.species===species;
        const valid=details.filter(d=>(d.delayed||same(d.slot,d.actor_species))&&same(d.target,d.target_species));
        for(const d of valid){
          if(prevented(d)){
            labels[d.slot]="No puede actuar";
            if(!motions[d.slot])motions[d.slot]="status";
            addOutcome(d.slot,outcomeText(d),"neutral");
            continue;
          }
          if(!d.delayed){labels[d.slot]??=d.move;if(!motions[d.slot])motions[d.slot]="move";}
          addOutcome(d.target,(d.delayed?d.move+" · ":"")+outcomeText(d),d.critical?"critical":d.kind==="hit"?"damage":"neutral");
          if(d.kind==="hit"&&!motions[d.target])motions[d.target]="damage";
          if(d.kind==="blocked"&&!shields.includes(d.target))shields.push(d.target);
        }
        for(const [slot,m] of Object.entries(view.active)){
          const old=prior.active[slot];
          if(!old||old.species!==m.species||old.hp==null||m.hp==null||old.hp===m.hp||outcomes[slot]?.some(o=>o.tone!=="neutral"))continue;
          const change=m.hp-old.hp;
          addOutcome(slot,(change>0?"+":"")+change+"% PS netos",change>0?"heal":"damage");
        }
        const move=moves.length===1?moves[0]:null;
        const impacts=valid.filter(d=>!prevented(d)&&!d.delayed);
        const first=impacts[0],oneAttack=first&&impacts.every(d=>d.slot===first.slot&&d.move===first.move);
        const attack=oneAttack?{actor:first.slot,targets:[...new Set(impacts.map(d=>d.target).filter(t=>t!==first.slot))],label:first.move}:move&&move.target&&!valid.some(d=>prevented(d)&&d.slot===move.slot)&&labels[move.slot]&&prior.active[move.target]?.species===view.active[move.target]?.species?{actor:move.slot,targets:[move.target],label:move.move}:undefined;
        next.push({...view,revision:live.revision*1000+i,actions:labels,motions,attack,outcomes,shields,animationMs:850,caption:[...messages,...valid.map(d=>d.target_species+" · "+(d.delayed?d.move+" · ":"")+outcomeText(d))].join(" · ")|| (point.phase==="end"?"Efectos de fin de resolución":"Cambio o efecto del combate")});
        prior=view;
      }
      // Unmodified upstream has no action HP snapshots. Show the actual result
      // atomically instead of pretending that final HP belongs to earlier moves.
      if(!next.length)next.push({...live,revision:live.revision*1000+999,caption:(battle.last_actions??[]).map(e=>{const name=old.active[e.slot]?.species??"Pokémon";return e.kind==="faint"?name+" se debilitó":name+" usó "+e.move;}).join(" · ")||"Resolución del combate"});
      else if(JSON.stringify(prior.active)!==JSON.stringify(live.active)||JSON.stringify(prior.conditions)!==JSON.stringify(live.conditions)||JSON.stringify(prior.effects)!==JSON.stringify(live.effects)||JSON.stringify(prior.ownHp)!==JSON.stringify(live.ownHp)||JSON.stringify(prior.rivalHp)!==JSON.stringify(live.rivalHp)||JSON.stringify(prior.ownKnown)!==JSON.stringify(live.ownKnown)||JSON.stringify(prior.rivalKnown)!==JSON.stringify(live.rivalKnown))next.push({...live,revision:live.revision*1000+999,caption:"Efectos finales"});

  return next;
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
const moveColors:Record<string,string>={"Fire":"from-orange-100 to-orange-300 border-orange-400","Water":"from-blue-100 to-blue-300 border-blue-400","Electric":"from-yellow-100 to-yellow-300 border-yellow-400","Grass":"from-green-100 to-green-300 border-green-400","Ice":"from-cyan-50 to-cyan-200 border-cyan-400","Fighting":"from-red-100 to-red-300 border-red-400","Poison":"from-fuchsia-100 to-fuchsia-300 border-fuchsia-400","Ground":"from-amber-50 to-amber-200 border-amber-400","Flying":"from-indigo-50 to-indigo-200 border-indigo-400","Psychic":"from-pink-50 to-pink-200 border-pink-400","Bug":"from-lime-100 to-lime-300 border-lime-400","Rock":"from-stone-100 to-stone-300 border-stone-400","Ghost":"from-violet-100 to-violet-300 border-violet-400","Dragon":"from-purple-100 to-purple-300 border-purple-400","Dark":"from-slate-200 to-slate-400 border-slate-500","Steel":"from-zinc-100 to-zinc-300 border-zinc-400","Fairy":"from-rose-50 to-rose-200 border-rose-400","Normal":"from-stone-50 to-stone-200 border-stone-400"};
function targetMon(b:Battle,slot:number,code:number){
  return code<2?b.opponent.active[code]:b.own.mons[b.own.active[code===2?1-slot:slot]];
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
function TeamRail({label,sheets,active,seen,known,own=false}:{label:string;sheets:VisibleSet[];active:PlaybackBoard;seen:Record<string,number>;known:Record<string,CombatSetState>;own?:boolean}){
  const cards=sheets.map(m=>{
    const found=Object.entries(active).find(([slot,v])=>slot.startsWith(own?"p1":"p2")&&rosterKey(v.species)===rosterKey(m.species))?.[1];
    const hp=found?.hp??seen[rosterKey(m.species)]??null;
    return {species:found?.species??m.species,hp,status:found?.status??"",active:!!found&&hp!==0,item:found?.item??known[rosterKey(m.species)]?.item??m.item,ability:found?.ability??known[rosterKey(m.species)]?.ability??m.ability};
  });
  return <ReplayTeamRail label={label} cards={cards} own={own} details={i=>{
    const m=sheets[i],card=cards[i],hp=card.hp;
    return <><strong>{card.species}</strong><p>PS: {hp==null?"No observados":hp===0?"KO":hp+"%"}{card.active?" · Activo":!own&&hp!=null?" · Última observación":""}</p><p>Objeto: <HeldItemLabel item={card.item} /></p><p>Habilidad: {card.ability||"—"}</p><p>Naturaleza: {m.nature||"—"}</p>{m.moves.map(move=><p key={move}>{move}</p>)}</>;
  }}/>;
}
function OpponentSheet({sheets,active,seen}:{sheets:VisibleSet[];active:PlaybackBoard;seen:Record<string,number>}){
  return <section className="shrink-0 rounded-md border border-white/10 bg-slate-950/50 p-1.5" aria-label="Paste rival">
    <h3 className="mb-1 text-xs font-semibold text-emerald-50">Equipo rival · hoja de entrenamiento</h3>
    <div className="grid grid-cols-3 gap-1 xl:grid-cols-6">
      {sheets.map((m,i)=>{
        const key=rosterKey(m.species);
        const onField=Object.entries(active).find(([slot,v])=>slot.startsWith("p2")&&rosterKey(v.species)===key)?.[1];
        const hp=onField?.hp??seen[key];
        const isActive=!!onField&&hp!==0;
        return <article key={i} className={"min-w-0 rounded border p-1 text-[10px] leading-tight "+(isActive?"border-emerald-400/80 bg-emerald-900/40":"border-white/10 bg-white/5")}>
          <img src={getSpriteUrl(m.species)} alt="" className={"mx-auto h-9 w-full object-contain [image-rendering:pixelated] "+(hp===0?"grayscale opacity-40":"")}/>
          <strong className="block break-words text-center text-slate-100">{m.species}</strong>
          <div className="mb-1 text-center text-[9px] text-emerald-200">{hp==null?"—":hp===0?"KO":hp+"%"}</div>
          <div className="space-y-0.5 break-words border-y border-white/10 py-1 [overflow-wrap:anywhere]">
            <p className="text-amber-200" title="Objeto"><HeldItemLabel item={m.item} /></p>
            <p className="text-sky-200" title="Habilidad">{m.ability||"—"}</p>
            <p className="text-violet-200" title="Naturaleza">{m.nature||"—"}</p>
          </div>
          <ul className="mt-1 space-y-0.5 text-slate-200 [overflow-wrap:anywhere]" aria-label={"Movimientos de "+m.species}>{m.moves.map((move,j)=><li key={j}>{move}</li>)}</ul>
        </article>;
      })}
    </div>
  </section>;
}
function BattleLog({groups,node,through}:{groups:LogGroup[];node:number;through:number}){
  const scroll=useRef<HTMLDivElement>(null);
  const visible=groups.map(g=>({...g,entries:g.node===node?g.entries.filter(e=>e.frame<=through):g.entries})).filter(g=>g.entries.length);
  const count=visible.reduce((n,g)=>n+g.entries.length,0);
  const follow=useRef(true);
  useEffect(()=>{if(scroll.current&&follow.current)scroll.current.scrollTop=scroll.current.scrollHeight;},[count,node]);
  return <div ref={scroll} onScroll={()=>{const el=scroll.current;if(el)follow.current=el.scrollHeight-el.clientHeight-el.scrollTop<36;}} role="log" aria-label="Log de batalla" className="h-full min-h-0 overflow-y-auto overscroll-contain rounded border border-emerald-100/10 bg-black/15 text-sm [scrollbar-gutter:stable]">
    {!visible.length&&<p className="px-3 py-3 text-xs text-emerald-100/65">Aún no hay eventos registrados.</p>}
    {visible.map(g=><section key={g.node} className="border-b border-white/10">
      <h4 className="sticky top-0 z-10 bg-[#19372b] px-3 py-1.5 text-xs font-bold text-emerald-100">{g.node===0?"Posición inicial":g.forced?"Cambio forzado":"Turno "+g.turn}</h4>
      <div className="space-y-1 px-3 py-2">{g.entries.map((entry,i)=><p key={i} className={"leading-snug "+(entry.kind==="move"?"font-semibold text-white":entry.kind==="critical"?"font-semibold text-orange-300":entry.kind==="miss"||entry.kind==="flinch"||entry.kind==="cant"||entry.kind==="blocked"||entry.kind==="immune"||entry.kind==="substitute"?"text-amber-200":entry.kind==="damage"||entry.kind==="faint"?"text-rose-200":entry.kind==="heal"?"text-emerald-200":entry.kind==="switch"?"text-sky-200":"text-emerald-100/80")}>{logText(entry)}</p>)}</div>
    </section>)}
  </div>;
}
type ArchivePosition = Pick<Battle,"own"|"opponent"|"field"|"opponent_conds"|"rival_seen"|"revision"|"timeline"|"last_actions"|"turn"|"node"|"pending"|"status"|"actions"|"gimmick"|"min_switches"> & {
  entries:LogEntry[];resolved_turn:number|null;forced:boolean;human_choice:Action[]|null;evaluation:PositionEvaluation|null;
};
type HistoryRow={series_id?:string|null;game_number?:number|null;match_format?:MatchFormat;series_score?:{human:number;rival:number}|null;id:string;played_at:string;rival_label:string;result:"win"|"loss"|"tie";turns:number;assisted:boolean;team_version_label?:string;is_draft?:boolean|null;draft_inferred?:boolean;own_species?:string[];rival_species?:string[]};
type NativeArchive=HistoryRow&{schema:string;source:"sparring";team_version_id:string;team_name:string;team_version_label:string;format:string;engine_version:string;checkpoint:string;own_paste:string;own_bring:number[];positions:ArchivePosition[];visible_sheets:{p1:SetSheet[];p2:SetSheet[]};trace_available:boolean};
export type MatchupDemoReplay=Pick<NativeArchive,"id"|"played_at"|"result"|"turns"|"rival_label"|"own_species"|"rival_species"|"assisted"|"checkpoint"|"positions"|"visible_sheets"|"own_bring"|"trace_available"> & {
  schema:"pkmn.openvgc.matchup-demo.v1";source:"matchup_demo";method:"free"|"plan"|"manual";selection:{own:string[];rival:string[]};
};
const resultLabel=(result:HistoryRow["result"])=>result==="win"?"Victoria":result==="loss"?"Derrota":"Empate";
function archivedChoice(before:ArchivePosition|undefined,choice:Action[]|null){
  if(!before||!choice)return [];
  return choice.flatMap(([a,mega],i)=>{
    if(a===20)return [];
    const actor=before.own.mons[before.own.active[i]];
    const target=a<16?(a%4<2?before.opponent.active[a%4]?.species:a%4===2?before.own.mons[before.own.active[1-i]]?.species:null):null;
    const move=a>=16?"Cambiar a "+(before.own.mons[a-16]?.species??"reserva"):actor?.moves[Math.floor(a/4)]??"Movimiento";
    return [(actor?.species??"Slot "+(i+1))+": "+(mega?"Mega · ":"")+move+(target?" → "+target:"")];
  });
}
export function NativeSparringAnalyzer({record}:{record:NativeArchive|MatchupDemoReplay}){
  const demo=record.source==="matchup_demo";
  const ownLabel=demo?"Bot · tu equipo":"Tú";
  const [selectedTurn,setSelectedTurn]=useState<number|null>(null),[frame,setFrame]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1);
  const positions=record.positions;
  const turns=useMemo(()=>groupNativeReplayTurns(positions),[positions]);
  const group=turns.find(g=>g.turn===selectedTurn)??turns[0];
  const turn=group?.turn??0;
  const start=group?.start??0,end=group?.end??0;
  const before=positions[start],p=positions[end];
  const frames=useMemo(()=>{
    if(!before)return [];
    const result=[{view:board(before),position:start,through:Infinity}];
    for(let n=start+1;n<=end;n++){
      const next=resolutionFrames(positions[n],board(positions[n-1]));
      next.forEach((view,i)=>result.push({view,position:n,through:i===next.length-1?Infinity:i}));
    }
    return result;
  },[positions,start,end,before]);
  const last=Math.max(0,frames.length-1),current=frames[Math.min(frame,last)],view=current?.view;
  useEffect(()=>{if(!playing)return;if(frame>=last){setPlaying(false);return;}const timer=setTimeout(()=>setFrame(v=>Math.min(last,v+1)),1200/speed);return()=>clearTimeout(timer);},[playing,frame,last,speed,turn]);
  const select=(n:number)=>{if(n===turn||!turns.some(g=>g.turn===n))return;setSelectedTurn(n);setFrame(0);setPlaying(true);};
  const jump=(n:number)=>{setPlaying(false);setFrame(Math.max(0,Math.min(last,n)));};
  const turnControls=buildReplayTurnControls(turns.map(g=>g.turn),turn,select);
  const nativePlayback={index:Math.min(frame,last),count:last,playing,speed,jump,toggle:()=>{if(playing)setPlaying(false);else if(last>0){if(frame>=last)setFrame(0);setPlaying(true);}},toggleSpeed:()=>setSpeed(s=>s===1?2:1)};
  if(!p||!view||!current)return <p className="text-sm text-slate-400">No hay posiciones guardadas.</p>;
  const adapt=(rows:SetSheet[],source:VisibleSet["source"])=>rows.map(m=>({...m,ability:m.ability??"",item:m.item??"",moves:m.moves??[],source}));
  const sheets={p1:adapt(record.visible_sheets.p1,"paste"),p2:adapt(record.visible_sheets.p2,"sheet")};
  const prevScore=before?.evaluation?.score,postScore=p.evaluation?.score,shown=frame===last?postScore:frame===0?prevScore:null;
  const score=(v:number|null|undefined)=>v==null?"—":Math.round(v*100)+"/100";
  const groups=positions.slice(0,current.position+1).map(q=>({node:q.node,turn:q.resolved_turn,forced:q.forced,entries:q.entries}));
  const chosen=positions.slice(start+1,end+1).flatMap((q,i)=>archivedChoice(positions[start+i],q.human_choice));
  const download=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download=(demo?"matchup-demo-":"sparring-")+record.id+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><strong>{resultLabel(record.result)} · {record.rival_label}</strong><p className="text-xs text-slate-400">{demo?`Demostración independiente · ${record.method==="free"?"Selección libre":record.method==="manual"?"Plan manual":"Plan evaluado"} · ${record.checkpoint}`:<>{record.team_name} · {record.is_draft?"Borrador de v":"v"}{record.team_version_label}</>} · {record.turns} turnos{record.assisted?" · Asistida":""}</p></div><Button variant="outline" size="sm" onClick={download}>Exportar replay JSON</Button></div>
    <div className="grid gap-3 lg:grid-cols-[minmax(0,68fr)_minmax(0,32fr)]">
      <div className="space-y-2">
        <ReplayTurnScene evaluation={demo?undefined:{score:shown,label:"Índice Fast registrado"}} log="" turn={turn} side="p1" players={{p1:ownLabel,p2:record.rival_label}} allowPlayback={false} visibleSets={sheets} live={{...view,animationMs:(view.animationMs??850)/speed}} nativePlayback={nativePlayback} turnControls={turnControls}
          liveTeams={{own:<TeamRail label={ownLabel} sheets={sheets.p1} active={view.active} seen={view.ownHp} known={view.ownKnown} own/>,rival:<TeamRail label={record.rival_label} sheets={sheets.p2} active={view.active} seen={view.rivalHp} known={view.rivalKnown}/>}}/>
      </div>
      <div className="flex h-[clamp(430px,72vh,760px)] min-h-0 flex-col gap-2 rounded-lg border border-white/10 bg-slate-950/50 p-3">
        <div className="shrink-0 space-y-1 text-sm"><h3 className="font-bold">Análisis nativo · Turno {turn}</h3>{!demo&&<p className="text-xs text-slate-300">Evaluación registrada: {score(prevScore)} → {score(postScore)}{prevScore!=null&&postScore!=null?" · Δ "+Math.round(100*(postScore-prevScore))+" pts":""}</p>}{chosen.map((x,i)=><p key={i} className="break-words text-xs text-emerald-100">{x}</p>)}{!demo&&<p className="text-[10px] text-slate-400">El cambio de valoración describe el resultado observado; no califica la decisión ni el azar.</p>}</div>
        <div className="min-h-0 flex-1 overflow-hidden"><BattleLog groups={groups} node={positions[current.position].node} through={current.through}/></div>
      </div>
    </div>
    {!positions.some(q=>q.timeline?.some(f=>f.details?.length))&&<p className="text-[10px] text-slate-400">Este replay conserva cambios netos de PS, pero no contiene la nueva traza de críticos y fallos.</p>}
  </div>;
}
function SparringHistory({team,group,refreshKey}:{team:TeamVersion;group?:TeamGroup;refreshKey:string}){
  const [open,setOpen]=useState(false),[rows,setRows]=useState<HistoryRow[]>([]),[offset,setOffset]=useState(0),[hasMore,setHasMore]=useState(false),[record,setRecord]=useState<NativeArchive|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(false);
  const [historyRevision,setHistoryRevision]=useState(0);
  const [deleting,setDeleting]=useState<string|null>(null);
  const deletionLock=useRef(false);
  const scope=useMemo(()=>({teamId:group?.id||team.teamId||team.id,versionIds:[...new Set([team.id,...(group?.versions??[]).map(v=>v.id)])],savedVersions:(group?.versions??[]).map(v=>({id:v.id,paste:v.paste}))}),[team.id,team.teamId,group]);
  useEffect(()=>{setOffset(0);setRecord(null);setRows([]);},[scope]);
  useEffect(()=>{if(!open)return;const controller=new AbortController();setLoading(true);setError("");request<{games:HistoryRow[];hasMore:boolean}>("/history",{...scope,offset},controller.signal).then(r=>{if(!controller.signal.aborted){setRows(r.games);setHasMore(r.hasMore);}}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[open,scope,offset,refreshKey,historyRevision]);
  async function analyze(id:string){setLoading(true);setError("");try{const r=await request<NativeArchive>("/history/"+id,scope);if(r.schema!=="pkmn.openvgc.sparring.v1"||!r.positions.length)throw Error("Replay nativo incompatible");setRecord(r);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setLoading(false);}}
  async function deleteReplay(row:HistoryRow){
    if(loading||deletionLock.current||!window.confirm("¿Borrar definitivamente la partida contra "+row.rival_label+"? Esta acción no se puede deshacer."))return;
    deletionLock.current=true;setDeleting(row.id);setError("");
    try{
      const response=await request<{deleted:boolean;id:string}>("/history/"+row.id+"/delete",scope);
      if(!response.deleted||response.id!==row.id)throw Error("No se confirmó el borrado de la partida.");
      setRows(old=>old.filter(r=>r.id!==row.id));
      if(rows.length===1&&offset>0)setOffset(v=>Math.max(0,v-50));
      setHistoryRevision(v=>v+1);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{deletionLock.current=false;setDeleting(null);}
  }
  return <Dialog open={open} onOpenChange={v=>{if(deletionLock.current)return;setOpen(v);if(!v)setRecord(null);}}><DialogTrigger asChild><Button size="sm" variant="outline">Historial Sparring</Button></DialogTrigger><DialogContent className="max-h-[94vh] w-[96vw] max-w-[96vw] overflow-y-auto border-white/10 bg-[#070b14] text-slate-100 sm:max-w-[96vw]"><DialogHeader><DialogTitle>Historial de Sparring · {group?.name??team.name}</DialogTitle><DialogDescription>Partidas guardadas manualmente de todas las versiones y borradores de este equipo. No forman parte de las estadísticas de Teams.</DialogDescription></DialogHeader>
    {error&&<p role="alert" className="text-sm text-rose-300">{error}</p>}
    {record?<><Button size="sm" variant="outline" onClick={()=>setRecord(null)}>Volver al historial</Button><NativeSparringAnalyzer key={record.id} record={record}/></>:<div className="space-y-2">
      {loading&&<p className="text-sm text-slate-400">Cargando historial…</p>}
      {!loading&&!rows.length&&!error&&<p className="text-sm text-slate-400">Todavía no hay partidas guardadas de este equipo.</p>}
      {rows.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/10 p-3"><div><strong className={row.result==="win"?"text-emerald-300":row.result==="loss"?"text-rose-300":"text-slate-200"}>{resultLabel(row.result)} · {row.rival_label}</strong><p className="text-xs text-slate-400">{row.is_draft?(row.draft_inferred?"Borrador (inferido)":"Borrador")+(row.team_version_label?" de v"+row.team_version_label:""):row.team_version_label?"v"+row.team_version_label:"Versión no identificada"} · {new Date(row.played_at).toLocaleString()} · {row.turns} turnos{row.assisted?" · Asistida":""}{row.match_format==="bo3"&&row.game_number?" · BO3 · Juego "+row.game_number+(row.series_score?" · "+row.series_score.human+"–"+row.series_score.rival:""):""}</p></div><div className="flex flex-1 flex-wrap items-center justify-center gap-2" aria-label="Equipos enfrentados"><div className="flex flex-wrap items-center gap-0.5">{row.own_species?.map((species,i)=><img key={i} src={getSpriteUrl(species)} alt={species} title={species} className="size-9 object-contain [image-rendering:pixelated]"/>)}</div><strong className="px-2 text-xs text-slate-400">VS</strong><div className="flex flex-wrap items-center gap-0.5">{row.rival_species?.map((species,i)=><img key={i} src={getSpriteUrl(species)} alt={species} title={species} className="size-9 object-contain [image-rendering:pixelated]"/>)}</div></div><div className="flex items-center gap-2"><Button size="sm" variant="outline" disabled={loading||!!deleting} onClick={()=>void analyze(row.id)}>Analizar</Button><Button size="sm" variant="outline" disabled={loading||!!deleting} className="border-rose-500/30 text-rose-300 hover:bg-rose-500/10 hover:text-rose-200" title="Borrar replay" aria-label={"Borrar replay contra "+row.rival_label} onClick={()=>void deleteReplay(row)}><Trash2 className="size-4" aria-hidden="true"/>{deleting===row.id?"Borrando…":"Borrar"}</Button></div></div>)}
      <div className="flex justify-between"><Button size="sm" variant="outline" disabled={loading||!!deleting||offset===0} onClick={()=>setOffset(v=>Math.max(0,v-50))}>Anterior</Button><Button size="sm" variant="outline" disabled={loading||!!deleting||!hasMore} onClick={()=>setOffset(v=>v+50)}>Siguiente</Button></div>
    </div>}
  </DialogContent></Dialog>;
}
export function OpenVgcSparring({team,group,snapshot,corpusTeams,preparedRival}:{team:TeamVersion;group?:TeamGroup;snapshot:ShowdownSnapshot|null;corpusTeams:WarRoomCorpusTeam[];preparedRival?:{paste:string;label:string}|null}){
  const ownReport=useMemo(()=>inspectBattleReadyPaste(team.paste),[team.paste]);
  const currentCorpus=useMemo(()=>corpusTeams.filter(t=>!t.historical&&t.formatId==="champions-m-d"),[corpusTeams]);
  const candidates=useMemo(()=>sparringCorpusCandidates(currentCorpus),[currentCorpus]);
  const [searchMessage,setSearchMessage]=useState("");
  const [rivalLabel,setRivalLabel]=useState("");
  const [rival,setRival]=useState("");
  const [matchFormat,setMatchFormat]=useState<MatchFormat>("bo1");
  const [bringMode,setBringMode]=useState<BringMode>("value");
  const [turnMode,setTurnMode]=useState<TurnMode>("fast");
  const [id,setId]=useState("");
  const [job,setJob]=useState<Job|null>(null);
  const [bring,setBring]=useState<number[]>([]);
  const [actions,setActions]=useState<(Action|null)[]>([null,null]);
  const [busy,setBusy]=useState(false);
  const [pending,setPending]=useState("");
  const [error,setError]=useState("");
  const lock=useRef(false);
  const rotation=useRef<Rotation|null>(null);
  const battle=job?.battle;
  const series=job?.series;
  const live=useMemo(()=>battle?board(battle):null,[battle]);
  const previous=useRef<SparringBoard|null>(null);
  const [display,setDisplay]=useState<SparringBoard|null>(null);
  const previousNode=useRef<number|null>(null);
  const [frames,setFrames]=useState<SparringBoard[]>([]);
  const [frameIndex,setFrameIndex]=useState(0);
  const [playing,setPlaying]=useState(false);
  const speed=1;
  const [movePicker,setMovePicker]=useState<{slot:number;move:number}|null>(null);
  const [megaDraft,setMegaDraft]=useState(false);
  useEffect(()=>{
    if(!live||!battle){previous.current=null;previousNode.current=null;setDisplay(null);setFrames([]);setPlaying(false);return;}
    const old=previous.current;
    if(old?.revision===live.revision)return;
    const oldNode=previousNode.current;
    previous.current=live;previousNode.current=battle.node;
    setMovePicker(null);setMegaDraft(false);setFrameIndex(0);
    // Only animate a forward edge; rewind restores without inventing actions.
    if(old&&battle.parent_node===oldNode&&battle.node!==oldNode){
      const next=resolutionFrames(battle,old);
      setFrames(next);setDisplay(next[0]);setPlaying(next.length>1);
    }else{setFrames([]);setPlaying(false);setDisplay(live);}
  },[live,battle]);
  useEffect(()=>{
    if(!playing||frameIndex>=frames.length-1){if(playing)setPlaying(false);return;}
    const timer=setTimeout(()=>{const next=frameIndex+1;setFrameIndex(next);setDisplay(frames[next]);},1600/speed);
    return()=>clearTimeout(timer);
  },[playing,frameIndex,frames,speed]);
  const animating=frames.length>0&&frameIndex<frames.length-1;
  const hint=!animating&&battle&&job?.hint?.revision===battle.revision&&job.hint.node===battle.node?job.hint:null;
  const evaluation=!animating&&battle&&job?.evaluation?.revision===battle.revision&&job.evaluation.node===battle.node?job.evaluation:null;
  // Native frame ids are revision*1000+index. Reveal log entries only as the displayed frame arrives.
  const logThrough=!battle||!display?-1:display.revision===battle.revision?Infinity:Math.floor(display.revision/1000)===battle.revision?display.revision%1000:-1;
  const shownTurn=battle?Math.max(1,animating?(battle.battle_log?.find(g=>g.node===battle.node)?.turn??battle.turn):battle.pending==="turn"?battle.turn+1:battle.turn):1;
  const visibleSets=useMemo(()=>{
    const adapt=(list:SetSheet[],source:VisibleSet["source"]):VisibleSet[]=>list.map(m=>({species:m.species,item:m.item??"",ability:m.ability??"",moves:m.moves??[],nature:m.nature,source}));
    return {p1:(battle?.own.mons??[]).map(m=>({...adapt([m],"paste")[0],nature:battle?.visible_sheets?.p1.find(s=>rosterKey(s.species)===rosterKey(m.species))?.nature,...(!animating?{hp:m.hp,max_hp:m.max_hp,pp:m.pp}:{})})),p2:adapt(battle?.visible_sheets?.p2??job?.preview?.opponent??[],"sheet")};
  },[battle,job?.preview,animating]);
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
  useEffect(()=>{setActions([null,null]);setMovePicker(null);setMegaDraft(false);},[battle?.revision,id]);
  useEffect(()=>{if(job?.stage==="preview")setBring([]);},[job?.stage,id]);
  const active=Boolean(id&&!job)||job?.phase==="queued"||job?.phase==="running";
  const blocked=busy||Boolean(pending)||Boolean(job?.pendingCommandId)||animating;
  async function launch(manual=false,prepared?:{paste:string;label:string}){
    if(lock.current||!ownReport.ready||team.format!=="champions")return;lock.current=true;setBusy(true);setError("");setSearchMessage("");
    try{
      let paste=prepared?.paste.trim()??rival.trim(),label=prepared?.label??"Paste manual",nextRotation:Rotation|null=null;
      if(!manual&&!prepared){
        if(!rotation.current){
          try{rotation.current=cleanRotation(JSON.parse(localStorage.getItem(ROTATION_KEY)??"null"));}
          catch{rotation.current=cleanRotation(null);}
        }
        const result=await chooseRotatingRival(shuffledSparringCandidates(currentCorpus),rotation.current,loadRivalPaste,(checked,total)=>setSearchMessage("Buscando rival distinto · "+checked+"/"+total));
        if(!result)throw new Error("No encontramos un rival completo en el corpus M-D. Reintenta o usa un paste manual.");
        paste=result.paste;label=result.candidate.playerName||result.candidate.id;nextRotation=result.state;
      }
      if(!inspectBattleReadyPaste(paste).ready)throw new Error("El paste rival debe contener seis sets completos.");
      setSearchMessage("Preparando partida…");
      const next=await request<Job>("",{teamPaste:team.paste,rivalPaste:paste,teamId:group?.id||team.teamId||team.id,isDraft:!group?.versions.some(v=>v.id===team.id&&v.paste.replace(/\r\n?/g,"\n").trim()===team.paste.replace(/\r\n?/g,"\n").trim()),teamVersionId:team.id,teamName:team.name,teamVersionLabel:team.version+"."+(team.minorVersion??0),rivalLabel:label,matchFormat,bringMode,turnMode});
      if(nextRotation){rotation.current=nextRotation;try{localStorage.setItem(ROTATION_KEY,JSON.stringify(nextRotation));}catch{/* Keep in-memory rotation if storage is unavailable. */}}
      setRivalLabel(label);
      setBring([]);setActions([null,null]);previous.current=null;previousNode.current=null;setFrames([]);setPlaying(false);setDisplay(null);setJob(next);setId(next.id);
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
    if(lock.current||!id||pending||job?.pendingCommandId)return;lock.current=true;setBusy(true);
    try{const next=await request<Job>("/"+id+"/cancel",{});setJob(next);setId("");setPending("");setDisplay(null);previous.current=null;previousNode.current=null;setFrames([]);setPlaying(false);}
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{lock.current=false;setBusy(false);}
  }
  const selected=battle?completePasses(battle,actions):actions;
  const currentSlot=selected.findIndex(a=>a===null);
  const available=battle&&currentSlot>=0&&battle.human_to_move?availableActions(battle,currentSlot,selected):[];
  const megaAvailable=available.some(a=>a[0]<16&&a[1]===1);
  const mode=megaDraft&&megaAvailable?1:0;
  const attackOptions=available.filter(a=>a[0]<16&&a[1]===mode);
  const targetOptions=movePicker?.slot===currentSlot?attackOptions.filter(a=>Math.floor(a[0]/4)===movePicker.move):[];
  const fieldSlots=["p2a","p2b","p1a","p1b"];
  const fieldTargets=currentSlot>=0?fieldSlots.filter(slot=>targetOptions.some(a=>a[0]%4===targetCode(currentSlot,slot))):[];
  function select(slot:number,a:Action){
    if(blocked||slot!==currentSlot||!available.some(x=>x[0]===a[0]&&x[1]===a[1]))return;
    setActions(old=>old.map((x,i)=>i===slot?a:x));setMovePicker(null);setMegaDraft(false);
  }
  function pickFieldTarget(slot:string){
    if(!movePicker||!battle||blocked)return;
    const choice=targetOptions.find(a=>a[0]%4===targetCode(currentSlot,slot));
    if(choice)select(currentSlot,choice);
  }
  function edit(slot:number){
    setActions(old=>old.map((a,i)=>i>=slot?null:a));setMovePicker(null);setMegaDraft(false);
  }
  const canAdvance=!!battle&&(!battle.human_to_move||legalJoint(battle,selected[0],selected[1]));
  const previousChoice=actions.reduce((last,a,i)=>a&&a[0]!==20&&(currentSlot<0||i<currentSlot)?i:last,-1);
  const currentMon=battle&&currentSlot>=0?battle.own.mons[battle.own.active[currentSlot]]:undefined;
  return <section className="space-y-3 rounded-xl border border-white/10 bg-slate-900/50 p-3">
    <header className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-bold text-white">Sparring · OpenVGC</h2><p className="text-xs text-slate-400">M-D · {active?job?.capabilities?.turnPolicy??"Fast":turnMode==="search_opening"?"Search apertura + Fast":"Fast"} · {(active?series?.mode??matchFormat:matchFormat).toUpperCase()} · entrenamiento experimental</p></div><div className="flex flex-wrap gap-2"><SparringHistory key={group?.id||team.teamId||team.id} team={team} group={group} refreshKey={job?.archiveId??""}/>{id&&(active||!job)&&<Button variant="outline" size="sm" disabled={busy||Boolean(pending)||Boolean(job?.pendingCommandId)} onClick={()=>void cancel()}>Cancelar sesión</Button>}</div></header>
    {job?.archiveError&&<p role="alert" className="text-xs text-amber-300">{job.archiveError} Puedes volver a pulsar Guardar partida.</p>}
    {(error||job?.error)&&<p role="alert" className="rounded border border-rose-500/30 p-2 text-xs text-rose-300">{error||job?.error}</p>}
    {active&&series?.mode==="bo3"&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/5 px-3 py-2" aria-label="Marcador BO3">
      <div className="flex items-center gap-3"><strong className="text-sm">BO3 · Juego {series.game}</strong><span className="text-sm font-bold tabular-nums text-cyan-200">Tú {series.humanWins} – {series.rivalWins} Rival</span><span className="flex gap-1">{series.results.map((result,i)=><span key={i} title={"Juego "+(i+1)+": "+resultLabel(result)} className={"rounded px-1.5 py-0.5 text-xs "+(result==="win"?"bg-emerald-900 text-emerald-200":result==="loss"?"bg-rose-900 text-rose-200":"bg-slate-700 text-slate-200")}>{result==="win"?"V":result==="loss"?"D":"E"}</span>)}</span></div>
      <span className="text-xs text-slate-300">{series.finished?(series.humanWins===2?"Serie ganada":"Serie perdida"):"Primero en ganar dos partidas · Rival adaptativo"}</span>
    </div>}
    {active&&job?.capabilities?.bringPicker&&<p className="text-xs text-slate-400">Selección: {job.capabilities.bringPicker==="value"?"Valor nativo":"Preview Fast"} · Turnos: {job.capabilities.turnPolicy}{job.capabilities.bringRequested==="value"&&job.capabilities.bringPicker==="head"?" · El checkpoint no incluye value_bring":""}{series?.mode==="bo3"?" · Azar observado: críticos y fallos":""}</p>}
    {active&&job?.lastTurnPolicy&&<p className="text-xs text-slate-400">Última decisión rival: {job.lastTurnPolicy.source==="Search"?`Search · ${job.lastTurnPolicy.worlds} hipótesis · ${job.lastTurnPolicy.elapsedMs} ms`:job.lastTurnPolicy.reason==="outside_opening"?"Fast · fuera de apertura":"Fast · búsqueda no disponible"}</p>}
    {!active&&<div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" aria-label="Selección de Pokémon"><span className="text-xs text-slate-400">Selección rival</span>{(["value","head"] as const).map(mode=><Button key={mode} size="sm" variant={bringMode===mode?"default":"outline"} aria-pressed={bringMode===mode} disabled={blocked} onClick={()=>setBringMode(mode)}>{mode==="value"?"Valor nativo":"Preview Fast"}</Button>)}</div>
      <div className="flex flex-wrap items-center gap-2" aria-label="Motor de turnos"><span className="text-xs text-slate-400">Motor de turnos</span>{(["fast","search_opening"] as const).map(mode=><Button key={mode} size="sm" variant={turnMode===mode?"default":"outline"} aria-pressed={turnMode===mode} disabled={blocked} onClick={()=>setTurnMode(mode)}>{mode==="fast"?"Fast":"Search apertura (experimental)"}</Button>)}{turnMode==="search_opening"&&<span className="text-xs text-amber-300">0.3.2 · Busca en el primer turno compatible; Fast después.</span>}</div>
      <div className="flex items-center gap-2" aria-label="Formato de serie"><span className="text-xs text-slate-400">Formato</span>{(["bo1","bo3"] as const).map(mode=><Button key={mode} size="sm" variant={matchFormat===mode?"default":"outline"} aria-pressed={matchFormat===mode} disabled={blocked} onClick={()=>setMatchFormat(mode)}>{mode.toUpperCase()}</Button>)}</div>
      <div className="rounded-lg border border-white/10 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-xs text-slate-400">Tu equipo de War Room</p><h3 className="text-sm font-bold text-white">{team.name}</h3></div><span className={"text-xs "+(ownReport.ready&&team.format==="champions"?"text-emerald-300":"text-amber-300")}>{ownReport.ready&&team.format==="champions"?"Paste completo":"Revisar equipo"}</span></div>
        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">{team.pokemon.map((m,i)=><div key={i} className="rounded-md border border-white/5 bg-slate-950/40 p-1 text-center text-xs"><Sprite species={m.species}/>{m.species}</div>)}</div>
        {(!ownReport.ready||team.format!=="champions")&&<details className="mt-2 text-xs text-amber-300"><summary>Requisitos de legalidad</summary>{team.format!=="champions"&&<p>Selecciona un equipo de Pokémon Champions.</p>}{ownReport.issues.map(issue=><p key={issue}>{issue}</p>)}</details>}
      </div>
      <div className="flex flex-wrap items-center gap-2"><Button disabled={blocked||!ownReport.ready||team.format!=="champions"||!candidates.length} onClick={()=>void launch()}>Buscar rival y pelear</Button><span className="text-xs text-slate-400">{candidates.length} candidatos M-D de VGCPastes / Mis pastes</span></div>
      {preparedRival&&<div className="flex flex-wrap items-center gap-2"><Button variant="outline" disabled={blocked||!ownReport.ready||team.format!=="champions"||!inspectBattleReadyPaste(preparedRival.paste).ready} onClick={()=>void launch(true,preparedRival)}>Jugar contra {preparedRival.label}</Button><span className="text-xs text-slate-400">Rival preparado en Matchup</span></div>}
      {searchMessage&&<p role="status" className="text-xs text-cyan-300">{searchMessage}</p>}
      <details className="rounded-lg border border-white/10 p-2"><summary className="cursor-pointer text-xs text-slate-400">Usar un paste rival manual</summary><textarea rows={5} value={rival} disabled={blocked} onChange={e=>setRival(e.target.value)} className="mt-2 w-full rounded-md border border-white/10 bg-slate-950 p-2 font-mono text-xs" placeholder="Seis sets con Stat Points y naturaleza"/><Button disabled={blocked||!ownReport.ready||team.format!=="champions"||!rival.trim()} onClick={()=>void launch(true)}>Preparar partida</Button></details>
    </div>}

    {active&&job?.stage!=="preview"&&!battle&&<p className="text-sm text-slate-400">{job?.message??"Cargando modelo…"}</p>}
    {active&&job?.stage==="preview"&&job.preview&&<div className="space-y-3">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Equipo rival · hoja abierta</h3>
          <span className="text-xs text-slate-400">{rivalLabel||"Rival"}</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {job.preview.opponent.map((m,i)=><article key={i} className="min-w-0 rounded-lg border border-white/10 bg-slate-950/50 p-2 text-xs">
            <div className="flex items-center gap-2">
              <img src={getSpriteUrl(m.species)} alt="" className="size-12 shrink-0 object-contain [image-rendering:pixelated]"/>
              <strong className="min-w-0 break-words text-sm text-slate-100">{m.species}</strong>
            </div>
            <div className="mt-1 space-y-1 border-y border-white/10 py-2 leading-tight">
              <p className="break-words"><span className="text-slate-400">Objeto: </span><span className="text-slate-100"><HeldItemLabel item={m.item} /></span></p>
              <p className="break-words"><span className="text-slate-400">Habilidad: </span><span className="text-slate-100">{m.ability||"—"}</span></p>
              <p className="break-words"><span className="text-slate-400">Naturaleza: </span><span className="text-slate-100">{m.nature||"—"}</span></p>
            </div>
            <ul className="mt-2 space-y-1" aria-label={"Movimientos de "+m.species}>{(m.moves??[]).map((move,j)=><li key={j} className="break-words rounded border border-white/10 bg-white/5 px-1.5 py-1 text-slate-200">{move}</li>)}</ul>
          </article>)}
        </div>
      </div>
      <p className="text-xs text-slate-300">Selecciona cuatro en orden: dos leads, dos reservas.</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{job.preview.own.map((m,i)=>{const rank=bring.indexOf(i);return <button key={i} type="button" disabled={blocked} onClick={()=>setBring(b=>b.includes(i)?b.filter(v=>v!==i):b.length<4?[...b,i]:b)} className={"relative rounded-lg border p-2 text-xs "+(rank>=0?"border-cyan-400 bg-cyan-400/10":"border-white/10")}><Sprite species={m.species}/>{m.species}<span className="block text-[10px] text-slate-400">{m.nature||"—"}</span>{rank>=0&&<span className="absolute right-1 top-1 rounded bg-cyan-500 px-1 text-slate-950">{rank+1}</span>}</button>;})}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={blocked||bring.length!==4} onClick={()=>void command({op:"start",bring})}>Comenzar combate</Button>
        {!job.previewHint&&<Button variant="outline" disabled={blocked} onClick={()=>void command({op:"preview_hint"})}><Lightbulb className="mr-1 size-4" aria-hidden="true"/>Pista de leads</Button>}
      </div>
      {job.previewHint&&<section className="space-y-2 rounded-lg border border-white/10 bg-slate-950/40 p-3" aria-label="Pistas de Team Preview">
        <div className="flex items-center gap-2"><Lightbulb className="size-4 text-amber-300" aria-hidden="true"/><h3 className="text-sm font-semibold">Pistas de leads · OpenVGC {job.previewHint.source==="Value"?"Valor":"Fast"}</h3></div>
        <div className="grid gap-2 lg:grid-cols-3">
          {job.previewHint.options.map((option,i)=>{
            const own=job.preview!.own;
            if(option.bring.length!==4||new Set(option.bring).size!==4||option.bring.some(n=>!Number.isInteger(n)||!own[n])||!Number.isFinite(option.probability))return null;
            const selected=bring.length===4&&option.bring.every((n,j)=>n===bring[j]);
            return <button key={i} type="button" disabled={blocked} aria-pressed={selected} onClick={()=>setBring([...option.bring])} className={"min-w-0 rounded-lg border p-2 text-left text-xs "+(selected?"border-cyan-400 bg-cyan-400/10":"border-white/10 hover:border-cyan-400/50")}>
              <div className="flex flex-wrap items-center justify-between gap-1"><strong>{i===0?"Primera opción":"Alternativa "+i}</strong><span className="text-cyan-200 tabular-nums">{(option.probability*100).toFixed(1)}% preferencia IA</span></div>
              <div className="mt-1 grid grid-cols-2 gap-2">{[option.bring.slice(0,2),option.bring.slice(2)].map((picks,j)=><div key={j} className="min-w-0"><p className="text-slate-400">{j===0?"Leads":"Reservas"}</p><div className="grid grid-cols-2 gap-1">{picks.map(n=><div key={n} className="min-w-0 text-center"><Sprite species={own[n].species}/><span className="break-words">{own[n].species}</span></div>)}</div></div>)}</div>
              <span className="mt-1 block text-slate-400">{selected?"Selección aplicada":"Usar selección"}</span>
            </button>;
          })}
        </div>
        <p className="text-xs text-slate-400">{job.previewHint.source==="Value"?"Selección por valor del modelo":"Preferencia del modelo"} según la hoja abierta rival, no probabilidad de victoria. Sin simulaciones ni revelar su selección real. Consultar marca la partida como asistida.</p>
      </section>}
    </div>}
    {battle&&display&&<div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,63fr)_minmax(0,37fr)]">
      <div className="min-w-0 rounded-md border border-white/10 bg-[#151b19]">
        <ReplayTurnScene evaluation={{score:evaluation?.score,label:evaluation?.source==="result"?"Resultado final":animating?"Resolviendo turno":"Evaluación Fast (índice del modelo, no probabilidad calibrada)"}} log="" turn={shownTurn} side="p1" players={{p1:"Tú",p2:rivalLabel||"OpenVGC"}} allowPlayback={false} visibleSets={visibleSets}
          liveTeams={{own:<TeamRail label="Tú" sheets={(battle.visible_sheets?.p1??battle.own.mons).map(m=>{const actual=!animating?battle.own.mons.find(x=>x.species.replace(/-Mega(?:-[XYZ])?$/i,"")===m.species):undefined;return {...m,ability:m.ability??"",item:m.item??"",moves:m.moves??[],source:"paste" as const,hp:actual?.hp,max_hp:actual?.max_hp};})} active={display.active} seen={display.ownHp} known={display.ownKnown} own/>,rival:<TeamRail label={rivalLabel||"Rival"} sheets={visibleSets.p2} active={display.active} seen={display.rivalHp} known={display.rivalKnown}/>}}
          live={{...display,caption:display.caption??(battle.pending==="over"?"Combate terminado":battle.human_to_move?"Elige tus acciones":"El rival debe cambiar"),animationMs:(display.animationMs??850)/speed,selectableSlots:blocked?[]:fieldTargets,onSelectSlot:pickFieldTarget}}/>
        {!battle.trace_available&&<p className="px-2 py-1 text-xs text-amber-300">Motor sin traza de impactos: la resolución se muestra completa.</p>}
        <div className="min-h-[190px] space-y-2 p-2">
        {battle.pending!=="over"&&battle.human_to_move&&<section className="space-y-2">
          {currentSlot>=0&&<div className="space-y-2">
            <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold">{battle.pending==="forced"?"¿Quién reemplazará a ":"¿Qué hará "}{currentMon?.species??"tu Pokémon"}?</h3>{!movePicker&&previousChoice>=0&&<Button variant="outline" size="sm" disabled={blocked||!active} onClick={()=>edit(previousChoice)}>Atrás</Button>}</div>
            {!movePicker?<>{available.some(a=>a[0]<16)&&<div className="space-y-2">
              {megaAvailable&&<label className={"inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-bold "+(mode?"border-violet-300 bg-violet-400/20 text-violet-100":"border-violet-400/30 text-violet-200")}><input type="checkbox" checked={mode===1} disabled={blocked||!active} onChange={e=>setMegaDraft(e.target.checked)}/>Megaevolución</label>}
              <p className="text-base font-bold italic text-orange-300">Battle</p><div className="grid grid-cols-2 gap-1 sm:grid-cols-4">{[0,1,2,3].map(move=>{
                const name=currentMon?.moves[move],data=getMoveData(name??""),details=getMoveDetails(snapshot,name??"","champions");
                const variants=attackOptions.filter(a=>Math.floor(a[0]/4)===move);
                return <div key={move} className="group/move relative min-w-0"><button type="button" disabled={!active||blocked||!variants.length} onClick={()=>{if(variants.length===1&&variants[0][0]%4===3)select(currentSlot,variants[0]);else setMovePicker({slot:currentSlot,move});}} className={"min-h-12 w-full rounded-md border bg-gradient-to-b p-1.5 text-center text-sm font-medium text-slate-900 shadow-sm transition enabled:hover:brightness-110 disabled:opacity-35 "+(moveColors[data.type??"Normal"]??moveColors.Normal)}>
                  {name||"—"}<span className="mt-1 flex justify-between text-[10px] font-normal opacity-80"><span>{data.type??"—"}</span><span>{currentMon?.pp[move]!=null?"PP "+currentMon.pp[move]:""}</span></span>
                </button>{name&&<div role="tooltip" className="pointer-events-none absolute bottom-full z-[60] mb-1 hidden w-56 max-w-[80vw] rounded-lg border border-slate-600 bg-slate-950 p-2 text-left text-xs text-slate-100 shadow-xl group-hover/move:block group-focus-within/move:block" style={move%2===0?{left:0}:{right:0}}><strong>{name}</strong>{details?<><div className="mt-1 grid grid-cols-2 gap-1 text-slate-300"><span>Potencia base: {details.basePower||"—"}</span><span>Precisión: {details.accuracy===true?"No falla":typeof details.accuracy==="number"?details.accuracy+"%":"—"}</span><span>{details.category==="Physical"?"Físico":details.category==="Special"?"Especial":"Estado"}</span><span>Prioridad: {details.priority??0}</span></div><p className="mt-1 break-words">{details.shortDesc||details.desc||"Efecto no disponible en el catálogo."}</p></>:<p className="mt-1 text-slate-400">Detalles no disponibles en el catálogo.</p>}</div>}</div>;
              })}</div>
            </div>}
            <div><p className="mb-1 text-base font-bold italic text-blue-300">Switch</p><div className="flex flex-wrap gap-1">{battle.own.mons.map((mon,index)=>{
              const choice=available.find(a=>a[0]===16+index);
              const hp=Math.round(100*mon.hp/Math.max(1,mon.max_hp));
              return <button key={index} type="button" disabled={!active||blocked||!choice} onClick={()=>choice&&select(currentSlot,choice)} className="relative flex min-w-[92px] items-center gap-1 overflow-hidden rounded-md border border-slate-400/60 bg-gradient-to-b from-slate-100 to-slate-300 px-1.5 py-1 pb-2 text-xs font-medium text-slate-900 enabled:hover:from-white disabled:opacity-40"><img src={getSpriteUrl(mon.species)} alt="" className={"size-7 object-contain "+(hp===0?"grayscale":"")}/><span>{mon.species}</span><span className="absolute inset-x-0 bottom-0 h-1 bg-slate-400"><span className={"block h-full "+(hp>50?"bg-green-600":hp>20?"bg-yellow-500":"bg-red-500")} style={{width:hp+"%"}}/></span></button>;
            })}{available.some(a=>a[0]===20)&&<Button size="sm" variant="outline" disabled={blocked||!active} onClick={()=>select(currentSlot,[20,0])}>Pasar</Button>}</div></div></>:<div className="space-y-2">
              <div className="flex items-center justify-between gap-2"><p className="text-sm font-bold">{mode?"Mega · ":""}{currentMon?.moves[movePicker.move]} — elige objetivo</p><Button variant="outline" size="sm" disabled={blocked} onClick={()=>setMovePicker(null)}>Atrás</Button></div>
              <div className="mx-auto grid max-w-lg grid-cols-2 gap-2">{fieldSlots.map(slot=>{
                const code=targetCode(currentSlot,slot),choice=targetOptions.find(a=>a[0]%4===code),mon=targetMon(battle,currentSlot,code);
                const hp=mon&&("hp_fraction" in mon?mon.hp_fraction*100:100*mon.hp/Math.max(1,mon.max_hp));
                return <button key={slot} type="button" disabled={!choice||blocked||!active} onClick={()=>choice&&select(currentSlot,choice)} className={"flex min-h-16 items-center gap-2 rounded-lg border p-2 text-left text-xs disabled:opacity-30 "+(slot.startsWith("p2")?"border-rose-400/50 bg-rose-950/50":"border-cyan-400/50 bg-cyan-950/50")}>{mon?.species&&<img src={getSpriteUrl(mon.species)} alt="" className="size-12 object-contain"/>}<span><strong className="block">{mon?.species??"—"}</strong><span className="text-slate-300">{slot.startsWith("p2")?"Rival":code===3?"Propio":"Aliado"}{hp!=null?" · "+Math.round(hp)+"% PS":""}</span></span></button>;
              })}</div>
            </div>}
          </div>}
          {currentSlot<0&&<div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold text-emerald-300">Acciones listas.</p>{previousChoice>=0&&<Button variant="outline" size="sm" disabled={blocked||!active} onClick={()=>edit(previousChoice)}>Atrás</Button>}</div>}
        </section>}
        {battle.pending!=="over"&&(!battle.human_to_move||canAdvance)&&<Button className="w-full" disabled={!active||blocked||!canAdvance} onClick={()=>void command({op:"advance",revision:battle.revision,actions:battle.human_to_move?selected:null})}>{blocked?"Resolviendo…":battle.human_to_move?"Confirmar jugada":"Continuar cambio rival"}</Button>}
      </div>
      </div>
      <aside className="flex h-[clamp(680px,85vh,860px)] min-h-0 min-w-0 self-start flex-col gap-2 overflow-hidden rounded-md border border-emerald-900/60 bg-gradient-to-br from-[#163329] to-[#081b14] p-2 xl:h-[clamp(570px,85vh,800px)]">
        <OpponentSheet sheets={visibleSets.p2} active={display.active} seen={display.rivalHp}/>
        <div className="shrink-0">
          <div className="flex items-start gap-3"><div className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-emerald-700/30"><Bot className="size-9 text-emerald-100"/></div><div className="relative flex-1 rounded-lg bg-slate-100 px-3 py-3 text-sm leading-relaxed text-slate-900 shadow-sm"><strong className="block text-xs text-emerald-800">Entrenamiento · OpenVGC Fast</strong>{battle.pending==="over"?(battle.winner===0?"Victoria.":battle.winner===1?"Derrota.":"Combate terminado."):animating?"Resolviendo el turno.":battle.human_to_move?"Tu turno.":"El rival debe seleccionar un reemplazo."}</div></div>
          {hint&&<div className="mt-1 space-y-1 rounded border border-emerald-100/15 bg-black/15 p-2 text-xs" aria-label="Pista de jugada">
            <strong className="text-emerald-100">Jugada sugerida</strong>
            <div className="space-y-1 border-t border-white/10 pt-1.5">{hint.actions.map(([action,mega],i)=>{
              if(action===20)return null;
              const actor=battle.own.mons[battle.own.active[i]];
              const target=action<16&&action%4!==3?targetMon(battle,i,action%4):null;
              const name=action>=16?"Cambiar a "+(battle.own.mons[action-16]?.species??"reserva"):actor?.moves[Math.floor(action/4)]??"Movimiento";
              return <p key={i} className="break-words text-emerald-50"><strong>{actor?.species??"Slot "+(i+1)}:</strong> {mega?"Mega · ":""}{name}{target?.species?" → "+target.species:""}</p>;
            })}</div>
            <p className="text-[10px] text-emerald-100/65">Sugerencia de la política Fast, sin búsqueda de alternativas.</p>
          </div>}
          <div className="mt-3 flex items-center justify-between border-t border-white/10 px-1 pt-2"><h3 className="text-sm font-bold text-emerald-50">Log de batalla</h3>{battle.assisted&&<span className="text-[10px] text-emerald-200">Asistida</span>}</div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden"><BattleLog groups={battle.battle_log??[]} node={battle.node} through={logThrough}/></div>
        <div className="shrink-0 space-y-2">
          {battle.status!==-1&&active&&!animating&&<Button className="w-full" disabled={blocked||!!job?.archiveId} onClick={()=>void command({op:"save",revision:battle.revision})}>{job?.archiveId?"Partida guardada":"Guardar partida"}</Button>}
          {series?.canContinue&&active&&!animating&&<Button className="w-full" disabled={blocked} onClick={()=>{if(job?.archiveId||window.confirm("¿Continuar sin guardar el replay de esta partida?"))void command({op:"next_game",revision:battle.revision});}}>Siguiente partida · Juego {series.game+1}</Button>}
          {series?.mode==="bo3"&&series.finished&&active&&!animating&&<Button className="w-full" variant="outline" disabled={blocked} onClick={()=>{if(job?.archiveId||window.confirm("¿Cerrar la serie sin guardar el replay de esta partida?"))void command({op:"close"});}}>Finalizar serie</Button>}
          <div className="grid grid-cols-4 gap-2">
            <Button variant="outline" size="sm" className="min-w-0" disabled={!active||blocked||(series?.mode==="bo3"&&battle.status!==-1)} onClick={()=>{if(window.confirm("¿Volver a Team Preview? Se reiniciará el combate con el mismo rival."))void command({op:"preview",revision:battle.revision});}} aria-label="Volver a Team Preview" title="Volver a Team Preview"><LayoutGrid className="size-4" aria-hidden="true"/></Button>
            <Button variant="outline" size="sm" className="min-w-0" disabled={!active||blocked} onClick={()=>{if(series?.mode!=="bo3"||window.confirm("¿Cerrar esta serie BO3? Las partidas no guardadas se perderán."))void command({op:"close"});}} aria-label="Cerrar partida" title="Cerrar partida"><Flag className="size-4" aria-hidden="true"/></Button>
            <Button variant="outline" size="sm" className="min-w-0" disabled={!active||blocked||battle.history.length<2} onClick={()=>void command({op:"undo",revision:battle.revision})} aria-label="Deshacer turno" title="Deshacer turno"><Undo2 className="size-4" aria-hidden="true"/></Button>
            <Button variant="outline" size="sm" className="min-w-0" disabled={!active||blocked||!battle.human_to_move||!!hint} onClick={()=>void command({op:"hint",revision:battle.revision})} aria-label="Solicitar evaluación y pista" title="Evaluación y pista Fast"><Lightbulb className="size-4" aria-hidden="true"/></Button>
          </div>
        </div>
      </aside>
    </div>}
  </section>;
}

