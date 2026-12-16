"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { getSpriteUrl, toId } from "@/lib/pokemon-data";
import { Activity, Gauge, Layers3 } from "lucide-react";
import type { TeamVersion } from "@/lib/types";
import { formatVersion } from "@/lib/team-builder";
import { PokemonCard } from "./pokemon-card";
import { SummaryMetric } from "./team-panel";
import { MatchupAttendanceView } from "./matchup-attendance";
import { LeadsPanel, type SimulatedLeads } from "./leads-panel";
import { MIN_BEST_LEAD_GAMES } from "@/lib/team-stats";
import { auditAttendance, pickComparison, scoreInterval } from "@/lib/openvgc-audit-metrics.mjs";

type MoveUse = { move: string; share: number; games: number; targets?: { to: string; share: number }[] };
type Mon = { mon: string; brought: number; led: number; score_when_brought: number | null; fainted: number | null; mega: number | null; switch: number; decisions?: number; moves: MoveUse[]; kos?: number; ko_list?: { victim: string; per_game: number }[] };
type Pair = { mine: string; theirs: string; games: number; share: number; score: number };
type Bring = { lead: string[]; back: string[] };
export type Matchup = {
  id: string; species: string[]; games: number; score: number; ci: number[];
  unfinished: number; my_bring: Bring; their_bring: Bring;
  detail?: { games: number; turns: number; mine: Mon[]; theirs: Mon[]; leads: Pair[]; pairings: Pair[] } | null;
};
type ObservedPick=Bring & {games:number;share:number};
type ObservedMatrix={games:number;rows:ObservedPick[];columns:ObservedPick[];matrix:(number|null)[][];counts:number[][]};
type PlanCandidate=Bring & {bring:number[];sources:("matrix"|"free_frequency"|"free_score")[];matrix_score:number|null;observed_score:number|null;observed_games:number;screen_score:number;screen_games:number};
type PlanValidation={requested_games:number;seed:number;picker:string;predicted_score:number|null;plan:Bring;baseline:Matchup;optimized:Matchup;delta:number|null;observed_matrix:ObservedMatrix; candidates?:PlanCandidate[];screening_games?:number;discovery_games?:number;discovery_score?:number;delta_ci?:number[]|null;recommended_method?:"free"|"plan";accepted?:boolean;reason?:string};
export type SingleMatchupDetail = { requested_games:number; own_species:string[]; opponent:Matchup; method:"fast_free_selection"; plan_validation?:PlanValidation };
export type OpenVgcResult = {
  version: string; checkpoint: string; device: string; mode: string;
  requestedGames: number; requestedOpponents: number;
  accepted: { id: string; label: string; inferredSets?: number; archetypes?: string[] }[];
  rejected: { id: string; reason: string }[];
  report: {
    team?: { species: string[] }; games: number; overall: { score: number; ci: number[] };
    opponents: Matchup[]; mons: Mon[]; leads: { lead: string; share: number }[]; caveats: string[];
  };
};

const pct = (n: number | null | undefined) => typeof n === "number" && Number.isFinite(n) ? (n * 100).toFixed(1) + "%" : "—";
const panel = "rounded-[24px] border border-white/8 bg-slate-900/45 p-5";
const tile = "rounded-2xl border border-white/8 bg-slate-950/55 p-4";
const pairNames = (s: string) => s.split(/\s*\+\s*|\//).map(n => n.trim()).filter(Boolean);
const pairKey = (s: string) => pairNames(s).sort().join(" + ");
const tone = (n: number) => n >= .55 ? "text-emerald-200" : n < .45 ? "text-rose-200" : "text-slate-200";
const label = (n: number) => n >= .55 ? "Favorable" : n < .45 ? "Difícil" : "Parejo";

function Interval({ score, games }: { score: number; games: number }) {
  const [low, high] = scoreInterval(score, games);
  return <span className="text-[10px] text-slate-400">IC95% aprox. {pct(low)}–{pct(high)}</span>;
}
function Sprite({ name, species = name, size = 38 }: { name: string; species?: string; size?: number }) {
  return <Image src={getSpriteUrl(species)} alt={name} title={name} width={size} height={size} unoptimized className="shrink-0 object-contain" style={{width:size,height:size}} />;
}
function Strip({ names, aliases = {}, size = 36 }: { names: string[]; aliases?: Record<string,string>; size?: number }) {
  return <div className="flex flex-wrap items-center gap-1.5">{names.map((name,i) => <span key={name+"-"+i} className="rounded-lg border border-white/8 bg-slate-950/70 p-1"><Sprite name={name} species={aliases[name] ?? name} size={size}/></span>)}</div>;
}
function Meter({ title, value, accent = "cyan", detail }: { title: string; value: number | null; accent?: "cyan" | "rose" | "violet" | "emerald"; detail?: string }) {
  const colors = {cyan:"[&_[data-slot=progress-indicator]]:bg-cyan-300",rose:"[&_[data-slot=progress-indicator]]:bg-rose-300",violet:"[&_[data-slot=progress-indicator]]:bg-violet-300",emerald:"[&_[data-slot=progress-indicator]]:bg-emerald-300"};
  return <div className="space-y-1"><div className="flex justify-between gap-2 text-[11px]"><span className="text-slate-300">{title}</span><strong className="font-mono text-slate-100">{pct(value)}</strong></div>{value != null && <Progress value={Math.max(0, Math.min(100,value*100))} className={"h-2 bg-white/7 "+colors[accent]}/>}{detail && <p className="text-[10px] text-slate-400">{detail}</p>}</div>;
}
function Heading({ title, note, color = "text-cyan-300" }: {title:string;note?:string;color?:string}) {
  return <div className="mb-4"><h3 className={"text-lg font-black "+color}>{title}</h3>{note && <p className="mt-1 text-xs leading-5 text-slate-400">{note}</p>}</div>;
}

type Aggregate = { key: string; games: number; points: number; rivals: Set<string> };
function add(map: Map<string, Aggregate>, key: string, games: number, score: number, id: string) {
  if (!key || games <= 0 || !Number.isFinite(score)) return;
  const row = map.get(key) ?? { key, games: 0, points: 0, rivals: new Set<string>() };
  row.games += games; row.points += games * score; row.rivals.add(id); map.set(key,row);
}
function aggregate(result: OpenVgcResult) {
  const archetypes = new Map<string,Aggregate>(), threats = new Map<string,Aggregate>(), cores = new Map<string,Aggregate>(), leads = new Map<string,Aggregate>();
  const meta = new Map(result.accepted.map(x=>[x.id,x]));
  let leadCoverage = 0, detailedGames = 0;
  for (const r of result.report.opponents) {
    for (const tag of new Set(meta.get(r.id)?.archetypes ?? [])) add(archetypes,tag,r.games,r.score,r.id);
    if (!r.detail) continue;
    detailedGames += r.detail.games;
    // Upstream points_brought uses focus-team points for BOTH roles. Its
    // opponent rows already give our score conditional on their actual pick.
    r.detail.theirs.forEach((m,i) => {
      const n = Math.round(m.brought*r.detail!.games);
      if (m.score_when_brought != null) add(threats,r.species[i] ?? m.mon,n,m.score_when_brought,r.id);
    });
    const aliases = Object.fromEntries(r.detail.theirs.map((m,i)=>[m.mon,r.species[i] ?? m.mon]));
    const mineAliases = Object.fromEntries(result.report.mons.map((m,i)=>[m.mon,result.report.team?.species[i] ?? m.mon]));
    const normalize = (s:string,a:Record<string,string>) => pairKey(pairNames(s).map(n=>a[n] ?? n).join(" + "));
    // Upstream report returns only top six joint lead combinations per rival.
    // These rows are a subset, not the complete lead distribution.
    for (const l of r.detail.leads ?? []) {
      leadCoverage += l.games;
      add(cores,normalize(l.theirs,aliases),l.games,l.score,r.id);
      add(leads,normalize(l.mine,mineAliases),l.games,l.score,r.id);
    }
  }
  const rows = (map:Map<string,Aggregate>) => [...map.values()].map(r=>({...r,score:r.points/r.games}));
  return {archetypes:rows(archetypes).sort((a,b)=>a.score-b.score), threats:rows(threats).sort((a,b)=>a.score-b.score), cores:rows(cores).sort((a,b)=>a.score-b.score), leads:rows(leads).sort((a,b)=>b.games-a.games), leadCoverage,detailedGames};
}

function MonCard({mon,species, games, rival=false, comparison, planning=false}: {mon:Mon;species:string;games:number;rival?:boolean;planning?:boolean;comparison?:{withScore:number;withoutScore:number;withGames:number;withoutGames:number}}) {
  const brought = Math.round(mon.brought*games);
  const score = planning && rival && mon.score_when_brought!=null ? 1-mon.score_when_brought : mon.score_when_brought;
  return <article className={tile+" space-y-3"}>
    <div className="flex items-center gap-3"><Sprite name={mon.mon} species={species} size={58}/><div className="min-w-0 flex-1"><strong className="text-sm text-white">{mon.mon}</strong><p className="text-[11px] text-slate-400">≈ {brought} picks · {Math.round(mon.led*games)} leads</p></div><strong className={"font-mono text-lg "+(score==null?"text-slate-400":tone(score))}>{pct(score)}</strong></div>
    <Meter title="Selección" value={mon.brought}/><Meter title="Lead" value={mon.led} accent="violet"/>
    <Meter title={rival&&!planning?"Nuestro score cuando lo eligen":"Score al elegirlo"} value={score} accent="emerald"/>
    {comparison && <div className="rounded-xl border border-white/8 p-3 space-y-2"><Meter title="Score con pick" value={comparison.withScore} accent="emerald"/><Meter title="Score sin pick" value={comparison.withoutScore} accent="violet"/><p className="text-[10px] text-slate-400">≈ {comparison.withGames} con / {comparison.withoutGames} sin · diferencia observada {((comparison.withScore-comparison.withoutScore)*100).toFixed(1)} pp, sin ajuste por rival o lado.</p></div>}
    <div className="grid grid-cols-2 gap-2 text-xs text-slate-400">
      <span>KO recibido: <b className="text-slate-200">{pct(mon.fainted)}</b></span><span>Switch: <b className="text-slate-200">{pct(mon.switch)}</b></span>
      {mon.mega!=null && <span>Mega: <b className="text-slate-200">{pct(mon.mega)}</b></span>}
      {mon.kos!=null && <span>KO atribuidos/pick: <b className="text-slate-200">{mon.kos}</b></span>}
    </div>
    <details open={planning||undefined}><summary className="cursor-pointer text-xs font-bold text-cyan-200">Movimientos · {mon.decisions ?? "—"} decisiones</summary><div className="mt-3 space-y-2">{mon.moves.map(m=><div key={m.move}><Meter title={m.move} value={m.share} detail={pct(m.games)+" de picks con uso · cuota de decisiones"} />{m.targets?.length ? <p className="text-[10px] text-slate-400">Objetivos: {m.targets.map(t=>t.to+" "+pct(t.share)).join(" · ")}</p>:null}</div>)}</div></details>
    {mon.ko_list?.length ? <p className="text-[10px] text-slate-400">KO atribuidos: {mon.ko_list.map(k=>k.victim+" "+k.per_game+"/pick").join(" · ")}</p>:null}
  </article>;
}
function MatchupCard({row,meta,ownAliases,expanded=false}: {row:Matchup;meta?:OpenVgcResult["accepted"][number];ownAliases:Record<string,string>;expanded?:boolean}) {
  const aliases = Object.fromEntries((row.detail?.theirs ?? []).map((m,i)=>[m.mon,row.species[i] ?? m.mon]));
  return <article className={tile+" space-y-3"}>
    <div className="flex items-start justify-between gap-3"><div><strong className="text-sm text-white">{meta?.label ?? row.id}</strong><p className="text-[11px] text-slate-400">{row.id} · {row.games} partidas{row.unfinished ? " · "+row.unfinished+" sin terminar":""}</p></div><div className="text-right"><strong className={"font-mono text-xl font-black "+tone(row.score)}>{pct(row.score)}</strong><p className="text-[10px] text-slate-400">{label(row.score)}</p></div></div>
    <Meter title="Score" value={row.score} accent={row.score<.45?"rose":"emerald"}/><Interval score={row.score} games={row.games}/>
    <Strip names={row.species}/>
    {!!meta?.archetypes?.length && <div className="flex flex-wrap gap-1">{meta.archetypes.map(t=><Badge key={t} variant="outline" className="text-[10px] text-slate-300">{t}</Badge>)}</div>}
    <div className="grid gap-2 sm:grid-cols-2">{[{title:"Tus 4 frecuentes",bring:row.my_bring,aliases:ownAliases},{title:"Sus 4 frecuentes",bring:row.their_bring,aliases}].map(x=><div key={x.title} className="rounded-xl bg-white/[0.03] p-2"><p className="text-[10px] font-bold text-slate-300">{x.title}</p><p className="mt-1 text-[10px] text-cyan-300">Lead</p><Strip names={x.bring.lead} aliases={x.aliases} size={28}/><p className="mt-1 text-[10px] text-violet-300">Back</p><Strip names={x.bring.back} aliases={x.aliases} size={28}/></div>)}</div>
    {row.detail && <details open={expanded||undefined}><summary className="cursor-pointer text-xs font-bold text-cyan-200">Análisis del matchup · {row.detail.turns} turnos de media</summary><div className="mt-3 space-y-3"><p className="text-xs text-slate-300">Cruces de leads frecuentes (hasta seis)</p>{row.detail.leads.map((l,i)=><div key={i} className="rounded-lg border border-white/8 p-2"><div className="flex flex-wrap items-center justify-between gap-2"><Strip names={pairNames(l.mine)} aliases={ownAliases} size={26}/><span className="text-xs text-slate-500">vs</span><Strip names={pairNames(l.theirs)} aliases={aliases} size={26}/><strong className={"text-xs "+tone(l.score)}>{pct(l.score)} · {l.games} p.</strong></div></div>)}<p className="text-xs text-slate-300">Selecciones de cuatro enfrentadas (hasta seis)</p>{row.detail.pairings.map((p,i)=><div key={i} className="rounded-lg border border-white/8 p-2"><div className="flex flex-wrap items-center gap-2"><Strip names={pairNames(p.mine)} aliases={ownAliases} size={23}/><span className="text-xs text-slate-500">vs</span><Strip names={pairNames(p.theirs)} aliases={aliases} size={23}/><strong className={"text-xs "+tone(p.score)}>{pct(p.score)} · {p.games} p.</strong></div></div>)}<h4 className="text-xs font-bold text-white">Tu roster en este matchup</h4><div className="grid gap-2 md:grid-cols-2">{row.detail.mine.map((m,i)=><MonCard key={i} mon={m} species={ownAliases[m.mon] ?? m.mon} games={row.detail!.games}/>)}</div><h4 className="text-xs font-bold text-white">Roster rival en este matchup</h4><div className="grid gap-2 md:grid-cols-2">{row.detail.theirs.map((m,i)=><MonCard key={i} mon={m} species={row.species[i] ?? m.mon} games={row.detail!.games} rival/>)}</div></div></details>}
  </article>;
}
export function OpenVgcMatchupSummary({detail}:{detail:SingleMatchupDetail}) {
  const v=detail.plan_validation;
  const row=v?.recommended_method==="plan"?v.optimized:detail.opponent, d=row.detail;
  if(!d)return null;
  const metrics=[{label:"Score rival",value:pct(1-row.score),color:tone(1-row.score)},{label:"Partidas terminadas",value:row.games+"/"+detail.requested_games,color:"text-slate-100"},{label:"Turnos de media",value:String(d.turns),color:"text-slate-100"}];
  const validScore=Number.isFinite(row.score)&&row.games>0;
  return <div className="space-y-2">
    <div className="grid grid-cols-2 divide-x divide-white/8 rounded-xl border border-white/8 bg-slate-950/40 sm:grid-cols-4">
      <div className="min-w-0 px-3 py-3">
        <p className="text-[10px] font-semibold text-slate-400">Dificultad del matchup</p>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <strong className={"text-xl font-black tabular-nums "+(validScore?tone(row.score):"text-slate-400")}>{validScore?pct(row.score):"—"}</strong>
          <span className={"text-xs font-bold "+(validScore?tone(row.score):"text-slate-400")}>{validScore?label(row.score):"Sin datos"}</span>
        </div>
        <p className="text-[10px] text-slate-500">{v?.recommended_method==="plan"?"Plan confirmado":v?.recommended_method==="free"?"Selección libre conservada":"Tu score simulado"}</p>
      </div>
      {metrics.map(m=><div key={m.label} className="min-w-0 px-3 py-3"><p className="text-[10px] font-semibold text-slate-400">{m.label}</p><strong className={"text-xl font-black tabular-nums "+m.color}>{m.value}</strong></div>)}</div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400"><span>Autojuego Fast · {v?.recommended_method==="plan"?"plan confirmado":"selección libre"} · muestra independiente de la matriz</span><Interval score={row.score} games={row.games}/>{row.unfinished>0&&<span>{row.unfinished} sin terminar</span>}<span>Score: victoria = 1, empate = 0.5.</span></div>
  </div>;
}

function PlanValidationPanel({validation:v}:{validation:PlanValidation}) {
  const o=v.observed_matrix;
  const represented=o.counts.flat().reduce((a,b)=>a+b,0);
  const hybrid=!!v.candidates;
  const accepted=v.recommended_method==="plan";
  const sourceName={matrix:"Matriz forzada",free_frequency:"Libre · frecuencia",free_score:"Libre · rendimiento"} as const;
  return <section className="space-y-3 border-t border-white/8 pt-4">
    <div><h3 className="text-base font-bold text-white">{hybrid?"Selección de estrategia · validación independiente":"Validación independiente del plan"}</h3><p className="mt-1 text-xs text-slate-400">Mismos picks rivales, mismas semillas de combate y mismo modelo Fast, con hojas abiertas. El rival mantiene su selección libre en cada comparación.</p></div>
    {hybrid&&<div className="rounded-xl border border-white/8 bg-slate-950/40 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Estrategia recomendada</p>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><strong className="text-sm text-white">{accepted?"Plan confirmado":"Conservar selección libre"}</strong><strong className={"text-xl font-black tabular-nums "+tone(accepted?v.optimized.score:v.baseline.score)}>{pct(accepted?v.optimized.score:v.baseline.score)}</strong></div>
      <p className="text-[10px] text-slate-400">{accepted?"La mejora se sostiene en una muestra nueva.":"El candidato no acreditó una mejora suficiente; no se sustituye el selector libre."}</p>
    </div>}
    {hybrid&&<div className="space-y-2">
      <div><h4 className="text-xs font-bold text-white">Candidatos de ambas matrices</h4><p className="text-[10px] text-slate-400">{v.discovery_games}/{v.requested_games} partidas libres de descubrimiento · {v.screening_games} por candidato en una muestra distinta. La primera fila pasa a confirmación.</p></div>
      <div className="overflow-auto rounded-xl border border-white/8"><table className="w-full min-w-[480px] text-left text-[10px]"><thead className="bg-slate-900 text-slate-400"><tr><th className="p-2">Lead / backline</th><th>Origen</th><th>Estimación</th><th>Libre observado</th><th className="p-2">Evaluación</th></tr></thead><tbody>{v.candidates!.map((c,i)=><tr key={c.bring.join("-")} className={"border-t border-white/8 "+(i===0?"bg-cyan-300/[0.06]":"")}><td className="p-2"><div className="flex flex-wrap items-center gap-2"><Strip names={c.lead} size={25}/><span className="text-slate-500">/</span><Strip names={c.back} size={25}/></div></td><td className="pr-2">{c.sources.map(x=>sourceName[x]).join(" · ")}</td><td className="pr-2">{pct(c.matrix_score)}</td><td className="pr-2">{pct(c.observed_score)} · n={c.observed_games}</td><td className="p-2"><strong className={tone(c.screen_score)}>{pct(c.screen_score)}</strong><span className="block text-slate-400">{c.screen_games}/{v.screening_games}{i===0?" · finalista":""}</span></td></tr>)}</tbody></table></div>
    </div>}
    <div className="grid gap-2 sm:grid-cols-3">
      {[{title:"Selección libre · confirmación",score:v.baseline.score,n:v.baseline.games},{title:"Estimación de la matriz · finalista",score:v.predicted_score,n:null},{title:"Candidato · confirmación",score:v.optimized.score,n:v.optimized.games}].map(m=><div key={m.title} className="rounded-xl border border-white/8 bg-slate-950/40 p-3"><p className="text-[10px] font-semibold text-slate-400">{m.title}</p><strong className={"text-xl font-black tabular-nums "+(m.score==null?"text-slate-400":tone(m.score))}>{pct(m.score)}</strong><p className="text-[10px] text-slate-400">{m.n===null?(m.score==null?"Candidato de selección libre":"Muestra de descubrimiento"):m.n+"/"+v.requested_games+" partidas independientes"}</p>{m.n!==null&&m.score!==null&&<Interval score={m.score} games={m.n}/>}</div>)}
    </div>
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/8 bg-slate-950/40 p-3">
      <div><p className="text-[10px] font-bold text-cyan-300">Lead del finalista</p><Strip names={v.plan.lead} size={30}/></div><div><p className="text-[10px] font-bold text-violet-300">Backline</p><Strip names={v.plan.back} size={30}/></div>
      <div className="ml-auto text-right"><p className="text-[10px] text-slate-400">Diferencia vs selección libre</p><strong className={"text-lg font-black tabular-nums "+(v.delta==null?"text-slate-400":v.delta>0?"text-emerald-200":v.delta<0?"text-rose-200":"text-slate-200")}>{v.delta==null?"Sin comparación completa":(v.delta>0?"+":"")+(100*v.delta).toFixed(1)+" pp"}</strong></div>
    </div>
    <p className="text-[10px] leading-5 text-slate-400">{v.delta_ci?"IC conservador 95% del cambio emparejado (Hoeffding, asumiendo pares independientes): "+v.delta_ci.map(x=>(100*x).toFixed(1)+" pp").join(" a ")+". Solo se recomienda el candidato si el límite inferior supera cero. ":""}La diferencia es descriptiva de esta muestra, no una garantía de mejora. El score cuenta empates como medio punto. Descubrimiento, evaluación y confirmación usan muestras separadas.</p>
    <details className="rounded-xl border border-white/8 bg-slate-950/40 p-3">
      <summary className="cursor-pointer text-xs font-bold text-cyan-200">Matriz observada · selección libre</summary>
      <p className="my-2 text-[10px] text-slate-400">Cruces realmente ocurridos durante el descubrimiento libre, distinguiendo leads y reservas. Hasta diez selecciones frecuentes por lado; {represented}/{o.games} partidas representadas. Cada celda indica score y n; las vacías no se observaron.</p>
      <div className="max-h-[480px] overflow-auto rounded-lg border border-white/8"><table className="min-w-full border-collapse text-[10px]"><thead className="sticky top-0 z-10 bg-slate-900"><tr><th className="px-2 text-left">Tu selección / Rival</th>{o.columns.map((c,j)=><th key={j} className="min-w-[88px] border border-white/8 p-1"><Strip names={c.lead} size={20}/><Strip names={c.back} size={20}/><span>{pct(c.share)}</span></th>)}</tr></thead><tbody>{o.rows.map((r,i)=><tr key={i}><th className="sticky left-0 z-[1] border border-white/8 bg-slate-900 p-1 text-left"><div className="flex gap-1"><Strip names={r.lead} size={20}/><Strip names={r.back} size={20}/></div><span>{pct(r.share)}</span></th>{o.columns.map((_,j)=>{const score=o.matrix[i]?.[j],n=o.counts[i]?.[j]??0;return <td key={j} className={"border border-white/8 p-1 text-center tabular-nums "+(n>=8&&score!=null?(score>=.55?"bg-emerald-400/10 text-emerald-200":score<.45?"bg-rose-400/10 text-rose-200":"text-slate-200"):"text-slate-400")}>{score==null?"—":<><strong>{pct(score)}</strong><span className="block text-[9px]">n={n}</span></>}</td>;})}</tr>)}</tbody></table></div>
      <p className="mt-2 text-[10px] text-slate-400">Celdas con menos de 8 partidas permanecen neutras; no se interpretan como evidencia sólida.</p>
    </details>
  </section>;
}

export function OpenVgcSingleMatchupReport({detail}:{detail:SingleMatchupDetail}) {
  const [tab,setTab]=useState<"mine"|"theirs"|"crosses">("mine");
  const [focus,setFocus]=useState<{side:"mine"|"theirs";index:number}|null>(null);
  const [sample,setSample]=useState<"free"|"plan"|null>(null);
  const validation=detail.plan_validation;
  const forced=(sample??validation?.recommended_method??"free")==="plan"&&!!validation;
  const row=forced?validation!.optimized:detail.opponent, d=row.detail;
  if(!d)return null;
  const ownAliases=Object.fromEntries(d.mine.map((m,i)=>[m.mon,detail.own_species[i]??m.mon]));
  const rivalAliases=Object.fromEntries(d.theirs.map((m,i)=>[m.mon,row.species[i]??m.mon]));
  const tabs=[{id:"mine",label:"Tu equipo"},{id:"theirs",label:"Equipo rival"},{id:"crosses",label:"Cruces frecuentes"}] as const;
  const rival=tab==="theirs";
  const mons=rival?d.theirs:d.mine;
  const names=rival?row.species:detail.own_species;
  const ranked=mons.map((m,i)=>({index:i,mon:m,name:names[i]??m.mon,games:Math.round(m.brought*d.games),score:m.score_when_brought==null?null:rival?1-m.score_when_brought:m.score_when_brought}))
    .sort((a,b)=>Number(b.games>=8&&b.score!=null)-Number(a.games>=8&&a.score!=null)||(b.score??-1)-(a.score??-1)||b.games-a.games);
  const selected=(focus?.side===tab?ranked.find(m=>m.index===focus.index):undefined)??ranked[0];
  const bring=rival?row.their_bring:row.my_bring;
  const aliases=rival?rivalAliases:ownAliases;
  return <section className="min-w-0 space-y-4 border-t border-white/8 pt-4">
    {validation&&<PlanValidationPanel validation={validation}/>}
    <div><h3 className="text-base font-bold text-white">Rendimiento en combate</h3><p className="mt-1 text-xs text-slate-400">Explora movimientos, objetivos y KOs de {forced?"las partidas de confirmación del candidato":"las partidas de selección libre"}.</p></div>
    {validation&&<div role="group" aria-label="Muestra de combate" className="flex flex-wrap gap-2"><Button type="button" size="sm" variant={forced?"outline":"default"} onClick={()=>{setSample("free");setFocus(null);}}>Selección libre</Button><Button type="button" size="sm" variant={forced?"default":"outline"} onClick={()=>{setSample("plan");setFocus(null);}}>{validation.recommended_method==="free"?"Candidato evaluado":"Plan confirmado"}</Button></div>}
    <div role="group" aria-label="Detalle del enfrentamiento" className="flex flex-wrap gap-1 rounded-xl border border-white/8 bg-slate-950/60 p-1">
      {tabs.map(t=><button key={t.id} type="button" aria-pressed={tab===t.id} onClick={()=>{setTab(t.id);setFocus(null);}} className={"flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition "+(tab===t.id?"bg-cyan-300/12 text-cyan-100 ring-1 ring-cyan-300/20":"text-slate-400 hover:bg-white/5 hover:text-white")}>{t.label}</button>)}
    </div>
    {tab!=="crosses"?<div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <div className="rounded-xl border border-white/8 bg-slate-950/40 p-3"><p className="text-[10px] font-semibold text-slate-400">{forced&&!rival?"Cuatro del candidato finalista":"Cuatro más frecuentes · selección libre"}</p><div className="mt-2 grid grid-cols-2 gap-2"><div><p className="mb-1 text-[10px] font-bold text-cyan-300">Lead</p><Strip names={bring.lead} aliases={aliases} size={30}/></div><div><p className="mb-1 text-[10px] font-bold text-violet-300">Backline</p><Strip names={bring.back} aliases={aliases} size={30}/></div></div></div>
        <div className="space-y-1"><div className="flex justify-between gap-2 px-2 text-[10px] text-slate-400"><span>Pokémon · elige para ver detalle</span><span>Score al elegirlo</span></div>{ranked.map(m=><button type="button" key={m.index} aria-pressed={selected?.index===m.index} onClick={()=>setFocus({side:rival?"theirs":"mine",index:m.index})} className={"flex w-full items-center gap-2 rounded-xl border p-2 text-left transition "+(selected?.index===m.index?"border-cyan-300/35 bg-cyan-300/[0.07]":"border-white/8 bg-slate-950/40 hover:border-white/20")}>
          <Sprite name={m.name} size={36}/><div className="min-w-0 flex-1"><strong className="block truncate text-xs text-white">{m.name}</strong><p className="text-[10px] text-slate-400">≈ {m.games} picks · {pct(m.mon.brought)} selección{m.games<8?" · muestra baja":""}</p></div><strong className={"text-sm tabular-nums "+(m.score==null||m.games<8?"text-slate-400":tone(m.score))}>{pct(m.score)}</strong>
        </button>)}</div>
      </div>
      {selected&&<MonCard key={(forced?"plan":"free")+tab+selected.index} mon={selected.mon} species={selected.name} games={d.games} rival={rival} planning comparison={pickComparison({...selected.mon,score_when_brought:selected.score},d.games,(rival?1-row.score:row.score)*d.games)}/>}
    </div>:<div className="grid min-w-0 gap-3 lg:grid-cols-2">{[{title:"Cruces de leads",rows:d.leads},{title:"Cruces de cuatro",rows:d.pairings}].map(group=><section key={group.title} className="min-w-0 rounded-xl border border-white/8 bg-slate-950/40 p-3"><h4 className="text-sm font-bold text-white">{group.title}</h4><p className="mb-2 mt-1 text-[10px] text-slate-400">Hasta seis cruces observados · {group.rows.reduce((n,p)=>n+p.games,0)}/{d.games} partidas representadas</p><div className="space-y-2">{group.rows.map((p,i)=><div key={i} className="rounded-lg border border-white/7 bg-white/[0.025] p-2"><div className="flex flex-wrap items-center gap-2"><Strip names={pairNames(p.mine)} aliases={ownAliases} size={25}/><span className="text-[10px] text-slate-500">vs</span><Strip names={pairNames(p.theirs)} aliases={rivalAliases} size={25}/></div><div className="mt-2 flex justify-between text-[10px] text-slate-400"><span>{p.games} partidas</span><strong className={tone(p.score)}>{pct(p.score)} tu score</strong></div></div>)}{!group.rows.length&&<p className="text-xs text-slate-400">Sin cruces detallados.</p>}</div></section>)}</div>}
    <p className="text-[10px] leading-5 text-slate-400">Orden por score condicionado al pick (prioriza al menos 8 picks). Para el rival se muestra su propio score. No indica causalidad ni probabilidad de victoria humana; los objetivos y KOs son los atribuidos por el motor.</p>
  </section>;
}
export function OpenVgcAuditReport({result, team}: {result:OpenVgcResult;team:TeamVersion}) {
  const [showAll,setShowAll]=useState(false);
  const report=result.report;
  const a=useMemo(()=>aggregate(result),[result]);
  const attendance=useMemo(()=>auditAttendance(report.opponents),[report.opponents]);
  const meta=useMemo(()=>new Map(result.accepted.map(x=>[x.id,x])),[result]);
  const ownAliases=Object.fromEntries(report.mons.map((m,i)=>[m.mon,report.team?.species[i] ?? m.mon]));
  // Global frequencies and partial joint-lead scores have different denominators.
  // Never turn the latter into exact victories or infer frequencies for unlisted pairs.
  const frequencies = new Map<string, number>();
  for (const lead of report.leads) {
    const names = pairNames(lead.lead).map(n=>ownAliases[n]??n);
    if (names.length!==2 || names[0]===names[1] || !Number.isFinite(lead.share) || lead.share<=0 || lead.share>1) continue;
    const key=pairKey(names.join(" + "));
    frequencies.set(key,(frequencies.get(key)??0)+lead.share);
  }
  const scoredLeads = a.leads.filter(r=>pairNames(r.key).length===2 && r.games>0 && Number.isFinite(r.score) && r.score>=0 && r.score<=1);
  const simulationLeads: SimulatedLeads = {
    coverage:a.leadCoverage,
    common:[...frequencies.entries()].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0])).map(([key,share])=>{
      const score=scoredLeads.find(r=>r.key===key);
      return {species:pairNames(key),value:pct(share),label:"de uso",
        detail:`≈ ${Math.round(share*report.games)} de ${report.games} partidas`+(score?` · score parcial ${pct(score.score)} (n=${score.games})`:" · sin score detallado")};
    }),
    best:scoredLeads.filter(r=>r.games>=MIN_BEST_LEAD_GAMES).sort((a,b)=>
      scoreInterval(b.score,b.games)[0]-scoreInterval(a.score,a.games)[0] || b.score-a.score || b.games-a.games || a.key.localeCompare(b.key)
    ).map(r=>({species:pairNames(r.key),value:pct(r.score),label:"score parcial",detail:`${r.games} partidas del detalle`})),
  };
  const sorted=[...report.opponents].sort((x,y)=>x.score-y.score || y.games-x.games || x.id.localeCompare(y.id));
  const difficult=sorted.filter(r=>r.score<.45), favorable=sorted.filter(r=>r.score>=.55).reverse();
  const coverage=report.opponents.length;
  const inferred=result.accepted.reduce((s,r)=>s+(r.inferredSets??0),0);
  const rosters=new Set(sorted.map(r=>[...r.species].sort().join("|"))).size;
  const minGames=Math.min(...sorted.map(r=>r.games)), maxGames=Math.max(...sorted.map(r=>r.games));
  const weighted=sorted.reduce((s,r)=>s+r.score,0)/Math.max(coverage,1);
  // Derive pooled points from actual sampled matchups, not the differently
  // weighted overall Search score. Fractions in the engine report are rounded.
  const pooledPoints=sorted.reduce((s,r)=>s+r.games*r.score,0);
  const [overallLow,overallHigh]=report.overall.ci;
  const mostUsed = [...report.mons].sort((x,y)=>y.brought-x.brought)[0];
  const metricStyle = "border-white/8 bg-white/[0.025]";
  // Identity is based on the audited species, not the selected slot or real-match stats.
  const auditedMon = (species:string) => {
    const matches = report.mons.filter((m,i)=>toId(report.team?.species[i] ?? m.mon)===toId(species));
    return matches.length===1?matches[0]:undefined;
  };
  // Fast uses a pooled result; Search uses a weighted opponent mean. Keep
  // the latter's upstream interval rather than applying a pooled formula.
  const globalIC=result.mode==="fast"?scoreInterval(report.overall.score,report.games):[overallLow,overallHigh];
  return <div className="space-y-4">
    <section className={panel}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-black tracking-[-0.03em] text-white">{team.name}</h2>
        <Badge variant="outline" className="border-cyan-300/20 bg-cyan-300/10 text-cyan-200">v{formatVersion(team)}</Badge>
        <Badge variant="outline" className="border-white/8 bg-white/3 text-slate-400">Auditoría simulada</Badge>
      </div>
      <p className="mt-1 text-xs text-slate-500">Autojuego OpenVGC · el motor pilota ambos equipos; no estima directamente tu win rate humano.</p>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <SummaryMetric icon={Gauge} label="Score global" value={pct(report.overall.score)} detail="autojuego" className="border-cyan-300/15 bg-cyan-300/5" />
        <SummaryMetric icon={Activity} label="Muestra" value={report.games+"/"+result.requestedGames} detail="partidas simuladas" className={metricStyle} />
        <SummaryMetric icon={Gauge} label="Score medio por rival" value={coverage?pct(weighted):"—"} detail={coverage+"/"+result.requestedOpponents+" rivales"} className={metricStyle} />
        <SummaryMetric icon={Layers3} label="Más usado" value={pct(mostUsed?.brought)} detail={mostUsed?(ownAliases[mostUsed.mon]??mostUsed.mon):"sin datos"} className={metricStyle} />
      </div>
      <p className="mt-3 text-xs text-slate-400">IC95% aprox. {pct(globalIC[0])}–{pct(globalIC[1])} · {result.checkpoint} · {result.device} · {result.mode}</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-3 xl:grid-cols-6">{[["Rosters únicos",rosters],["Validados",result.accepted.length],["Rechazados",result.rejected.length],["Sets inferidos",inferred],["Partidas por rival",coverage?minGames+"–"+maxGames:"—"],["Sin terminar",sorted.reduce((s,r)=>s+(r.unfinished??0),0)]].map(([k,v])=><div key={k} className="rounded-xl border border-white/8 bg-slate-950/50 p-3"><p className="text-[10px] text-slate-400">{k}</p><strong className="text-sm text-white">{v}</strong></div>)}</div>
      {(report.games!==result.requestedGames || coverage<result.requestedOpponents) && <p className="mt-3 text-xs text-amber-300">Cobertura parcial: interpreta solo las partidas realmente evaluadas.</p>}
    </section>
    <section className={panel}>
      <Heading title="Equipo auditado" note="Métricas simuladas; Lead % es frecuencia de selección inicial, no win rate como lead. Barras de movimientos: proporción de picks en que se usó el movimiento. Los conteos del motor son aproximados."/>
      <div className="grid gap-3 sm:grid-cols-2">
        {team.pokemon.map(pokemon=>{
          const m=auditedMon(pokemon.species);
          const simulatedSet={...pokemon,moves:pokemon.moves.map(move=>{
            const observed=m?.moves.find(x=>toId(x.move)===toId(move.name));
            return {...move,usage:observed && Number.isFinite(observed.games)?Math.round(observed.games*1000)/10:null};
          })};
          return <PokemonCard key={pokemon.id} pokemon={simulatedSet} totalGames={report.games} accent="cyan" audit={{
            score:m?.score_when_brought??null,selection:m?.brought??null,lead:m?.led??null,
            details:m?<details className="border-t border-white/7 pt-2"><summary className="cursor-pointer text-xs font-bold text-cyan-200">Detalle de simulación</summary><div className="mt-2"><MonCard mon={m} species={pokemon.species} games={report.games} comparison={pickComparison(m,report.games,pooledPoints)}/></div></details>:undefined,
          }}/>;
        })}
      </div>
    </section>
    <LeadsPanel simulation={simulationLeads} totalGames={report.games} />
    <MatchupAttendanceView {...attendance} simulated emptyLabel="Sin evidencia en esta simulación" />
    <section className={panel}><Heading title="Rendimiento por arquetipo" color="text-fuchsia-300" note="Mismo clasificador de pastes de la auditoría anterior. Los estilos pueden solaparse."/>
      {a.archetypes.length?<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{a.archetypes.map(r=><article key={r.key} className={tile+" space-y-2"}><strong className="text-sm text-white">{r.key}</strong><Meter title="Score" value={r.score} accent="violet"/><p className="text-xs text-slate-400">{r.games} partidas · {r.rivals.size} rivales</p><Interval score={r.score} games={r.games}/></article>)}</div>:<p className="text-xs text-slate-400">Esta ejecución no contiene etiquetas de arquetipo. Aparecerán en una nueva auditoría con el runtime actualizado.</p>}
    </section>
    <div className="grid gap-4 xl:grid-cols-2">
      <section className={panel}><Heading title="Matchups favorables" color="text-emerald-200" note="Score ≥ 55%; señales exploratorias, no garantías."/><div className="space-y-3">{favorable.slice(0,5).map(r=><MatchupCard key={r.id} row={r} meta={meta.get(r.id)} ownAliases={ownAliases}/>)}</div>{!favorable.length && <p className="text-xs text-slate-400">Ninguno en este rango.</p>}</section>
      <section className={panel}><Heading title="Matchups duros" color="text-rose-200" note="Score < 45%; ordenados de peor a mejor."/><div className="space-y-3">{difficult.slice(0,5).map(r=><MatchupCard key={r.id} row={r} meta={meta.get(r.id)} ownAliases={ownAliases}/>)}</div>{!difficult.length && <p className="text-xs text-slate-400">Ninguno en este rango.</p>}</section>
    </div>
    <section className={panel}><Button variant="outline" onClick={()=>setShowAll(v=>!v)}>{showAll?"Ocultar":"Ver"} todos los matchups ({coverage})</Button>{showAll && <div className="mt-4 grid gap-3 xl:grid-cols-2">{sorted.map(r=><MatchupCard key={r.id} row={r} meta={meta.get(r.id)} ownAliases={ownAliases}/>)}</div>}</section>
    <section className={panel}><Heading title="Pokémon rivales ligados a derrotas" color="text-amber-300" note="Basado en los cuatro Pokémon realmente elegidos por el rival; no en el roster completo. Asociación, no causalidad. Score de tu equipo condicionado a ese pick."/><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{a.threats.filter(r=>r.games>=8&&r.rivals.size>=2&&r.score<.5).slice(0,12).map(r=><article key={r.key} className={tile+" space-y-2"}><div className="flex items-center gap-2"><Sprite name={r.key} size={48}/><strong className="text-sm text-white">{r.key}</strong></div><Meter title="Nuestro score" value={r.score} accent="rose"/><p className="text-xs text-slate-400">≈ {r.games} partidas · {r.rivals.size} rivales</p><Interval score={r.score} games={r.games}/></article>)}</div>{!a.threats.some(r=>r.games>=8&&r.rivals.size>=2&&r.score<.5)&&<p className="text-xs text-slate-400">Sin señales negativas con muestra suficiente (mínimo 8 partidas y 2 rivales).</p>}</section>
    <section className={panel}><Heading title="Cores / leads rivales difíciles" color="text-amber-300" note="Cruces de leads observados en el detalle parcial (hasta seis por rival); no equivale a todos los picks ni a la distribución completa."/><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{a.cores.filter(r=>r.games>=4&&r.score<.5).slice(0,12).map(r=><article key={r.key} className={tile+" space-y-2"}><Strip names={pairNames(r.key)}/><Meter title="Nuestro score" value={r.score} accent="rose"/><p className="text-xs text-slate-400">{r.games} partidas · {r.rivals.size} rivales · muestra parcial</p></article>)}</div>{!a.cores.some(r=>r.games>=4&&r.score<.5)&&<p className="text-xs text-slate-400">Sin cruces negativos con al menos 4 partidas.</p>}</section>
    <section className={panel}><Heading title="Límites de evidencia" note="No mezclamos resultados LIGHT históricos con M-D. No hay replays individuales en este informe, así que no se pueden recuperar todavía el ajuste rival+lado, el score con/sin movimiento, ni los patrones de derrota basados en secuencias de turnos. Las frecuencias redondeadas se muestran como aproximadas."/>
      {result.rejected.length>0&&<details className="text-xs text-slate-400"><summary>Rivales rechazados</summary>{result.rejected.map(r=><p key={r.id}>{r.id}: {r.reason}</p>)}</details>}
      <p className="text-xs text-slate-400">Cobertura detallada: {a.detailedGames}/{report.games} partidas.</p>
    </section>
  </div>;
}
