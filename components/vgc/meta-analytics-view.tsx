"use client";

import { useEffect,useMemo,useState } from "react";
import Image from "next/image";
import { BarChart3, Search, Loader2 } from "lucide-react";
import { getSpriteUrl } from "@/lib/pokemon-data";
import { useGlobalDataRefresh } from "@/lib/global-data-refresh";
import type { MetaCohort,MetaDetail,MetaOverview,MetaRegulation,MetaSpread } from "@/lib/meta-analytics-types";

const card="rounded-2xl border border-white/8 bg-slate-950/60 p-4";
const selectStyle="rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200";
const number=(n:number|null|undefined)=>(n??0).toLocaleString("es-MX");
const pct=(n:number,d:number)=>d>0?(100*n/d).toFixed(1)+"%":"—";
const stats=["hp","atk","def","spa","spd","spe"] as const;
const TOP_FREQUENCY_LIMIT=10;
const statLabels=["HP","Atk","Def","SpA","SpD","Spe"];
async function getData<T>(params:URLSearchParams,signal:AbortSignal):Promise<T>{
  const response=await fetch("/api/meta-analytics?"+params,{cache:"no-store",signal});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"No se pudo consultar Meta Analytics.");
  return data as T;
}

function Frequencies({title,rows,denominator,total}:{title:string;rows:{name:string;count:number}[];denominator:number;total?:number}){
  return <section className={card}>
    <div className="mb-3 flex items-baseline justify-between gap-2"><h3 className="text-sm font-bold text-slate-100">{title}</h3><span className="text-[10px] text-slate-500" title="Muestra con información conocida">{number(denominator)}{total===undefined?"":"/"+number(total)} observ.</span></div>
    {rows.length===0?<p className="text-xs text-slate-500">Sin datos publicados.</p>:<div className="space-y-2">{rows.map((row,i)=><div key={i} className="space-y-1">
      <div className="flex justify-between gap-2 text-xs"><span className="truncate text-slate-300" title={row.name}>{row.name||"Sin objeto (explícito)"}</span><span className="shrink-0 font-mono text-cyan-200" title={number(row.count)+" observaciones"}>{pct(row.count,denominator)}</span></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/6"><div className="h-full rounded-full bg-cyan-400/70" style={{width:denominator?Math.min(100,row.count*100/denominator)+"%":"0%"}}/></div>
    </div>)}</div>}
  </section>;
}

function Spreads({rows,denominator,total}:{rows:MetaSpread[];denominator:number;total:number}){
  return <section className={card}><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-bold text-slate-100">Distribuciones SP / EV</h3><span className="text-[10px] text-slate-500">{number(denominator)}/{number(total)} observ.</span></div>
    {!rows.length?<p className="text-xs text-slate-500">Sin puntos publicados válidos.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-[10px] text-slate-500"><tr><th>Tipo</th>{statLabels.map(x=><th key={x} className="px-1 text-right">{x}</th>)}<th className="text-right">%</th></tr></thead><tbody>{rows.map((row,i)=><tr key={i} className="border-t border-white/5 font-mono text-slate-300"><td className="py-2">{row.kind}</td>{stats.map(key=><td key={key} className="px-1 text-right">{row[key]}</td>)}<td className="text-right text-cyan-200">{pct(row.count,denominator)}</td></tr>)}</tbody></table></div>}
  </section>;
}

export function MetaAnalyticsView(){
  const {epoch}=useGlobalDataRefresh();
  const [regulations,setRegulations]=useState<MetaRegulation[]>([]);
  const [regulation,setRegulation]=useState("");
  const [cohort,setCohort]=useState<MetaCohort>("all");
  const [overview,setOverview]=useState<MetaOverview|null>(null);
  const [species,setSpecies]=useState("");
  const [detail,setDetail]=useState<MetaDetail|null>(null);
  const [query,setQuery]=useState("");
  const [listLoading,setListLoading]=useState(true);
  const [overviewLoading,setOverviewLoading]=useState(false);
  const [detailLoading,setDetailLoading]=useState(false);
  const [listError,setListError]=useState("");
  const [overviewError,setOverviewError]=useState("");
  const [detailError,setDetailError]=useState("");

  useEffect(()=>{
    const c=new AbortController();
    setListLoading(true);setListError("");
    getData<{regulations:MetaRegulation[]}>(new URLSearchParams(),c.signal).then(data=>{
      if(c.signal.aborted)return;
      const sorted=[...data.regulations].sort((a,b)=>Number(b.id.startsWith("champions-"))-Number(a.id.startsWith("champions-"))||b.id.localeCompare(a.id));
      setRegulations(sorted);
      setRegulation(current=>sorted.some(x=>x.id===current)?current:sorted.find(x=>x.catalog_fetched_at)?.id??sorted[0]?.id??"");
    }).catch(error=>{if(!c.signal.aborted)setListError(error.message);}).finally(()=>{if(!c.signal.aborted)setListLoading(false);});
    return ()=>c.abort();
  },[epoch]);

  useEffect(()=>{
    if(!regulation)return;
    const c=new AbortController();
    setOverview(null);setDetail(null);setOverviewLoading(true);setOverviewError("");
    getData<MetaOverview>(new URLSearchParams({regulation,cohort}),c.signal).then(data=>{
      if(c.signal.aborted)return;
      setOverview(data);
      setSpecies(current=>data.species.some(x=>x.id===current)?current:data.species[0]?.id??"");
    }).catch(error=>{if(!c.signal.aborted){setOverviewError(error.message);setSpecies("");}}).finally(()=>{if(!c.signal.aborted)setOverviewLoading(false);});
    return ()=>c.abort();
  },[regulation,cohort,epoch]);

  useEffect(()=>{
    setDetail(null);setDetailError("");
    if(!regulation||!species||!overview){setDetailLoading(false);return;}
    const c=new AbortController();setDetailLoading(true);
    getData<MetaDetail>(new URLSearchParams({regulation,cohort,species}),c.signal).then(data=>{if(!c.signal.aborted)setDetail(data);}).catch(error=>{if(!c.signal.aborted)setDetailError(error.message);}).finally(()=>{if(!c.signal.aborted)setDetailLoading(false);});
    return ()=>c.abort();
  },[regulation,cohort,species,overview]);

  const selected=overview?.species.find(x=>x.id===species);
  const filtered=useMemo(()=>overview?.species.filter(x=>x.name.toLowerCase().includes(query.toLowerCase().trim()))??[],[overview,query]);
  const total=overview?.coverage.publications??0;
  const coverage=detail?.coverage;
  return <section className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-lg font-black text-white"><BarChart3 className="size-5 text-cyan-300"/>Meta Analytics</h2><p className="mt-1 text-xs text-slate-500">Presencia en equipos publicados de VGCPastes, no uso en combate.</p></div>
      <div className="flex flex-wrap gap-2">
        <label className="flex flex-col gap-1 text-[10px] text-slate-500">Regulación<select className={selectStyle} value={regulation} onChange={e=>{setOverview(null);setDetail(null);setRegulation(e.target.value);}} disabled={listLoading||!regulations.length}>{regulations.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-[10px] text-slate-500">Muestra<select className={selectStyle} value={cohort} onChange={e=>{setOverview(null);setDetail(null);setCohort(e.target.value as MetaCohort);}}><option value="all">Todos</option><option value="featured">Featured confirmado</option><option value="events">Con torneo / evento</option></select></label>
      </div>
    </div>
    {listError||overviewError?<p role="alert" className="text-xs text-amber-200">{listError||overviewError}</p>:null}
    {listLoading||overviewLoading?<p className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="size-4 animate-spin"/>Consultando estadísticas…</p>:null}
    {!listLoading&&!listError&&!regulations.length?<p className="text-xs text-slate-400">Todavía no hay regulaciones en el corpus. Usa Actualizar bases.</p>:null}
    {overview?<><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {([["Publicaciones",total],["Con paste descargado",overview.coverage.downloaded],["Con sets interpretados",overview.coverage.parsed],["Pastes parciales",overview.coverage.partial]] as const).map(([label,n])=><div key={label} className="rounded-xl border border-white/8 bg-slate-950/60 px-3 py-2"><p className="text-[10px] text-slate-500">{label}</p><p className="text-lg font-black tabular-nums text-slate-100">{number(n)}</p></div>)}
    </div>
    <div className="grid items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
      <aside className={card}>
        <h3 className="mb-3 text-sm font-bold text-slate-100">Ranking de especies</h3>
        <label className="mb-3 flex items-center gap-2 rounded-lg border border-white/10 px-2"><Search className="size-4 text-slate-500"/><input aria-label="Buscar Pokémon" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar Pokémon" className="w-full bg-transparent py-2 text-xs text-slate-200 outline-none"/></label>
        <div className="max-h-[70vh] space-y-1 overflow-y-auto pr-1">
          {filtered.map(row=><button key={row.id} type="button" aria-pressed={species===row.id} onClick={()=>{if(species!==row.id){setDetail(null);setSpecies(row.id);}}} className={"flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition "+(species===row.id?"bg-cyan-300/12 ring-1 ring-cyan-300/25":"hover:bg-white/5")}>
            <Image src={getSpriteUrl(row.name)} alt="" width={32} height={32} unoptimized className="size-8 shrink-0 object-contain"/>
            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-200">{row.name}</span><span className="shrink-0 text-right font-mono text-xs text-cyan-200" title={number(row.count)+" publicaciones"}>{pct(row.count,total)}</span>
          </button>)}
          {!filtered.length?<p className="text-xs text-slate-500">Sin coincidencias.</p>:null}
        </div>
      </aside>
      <div className="min-w-0 space-y-4">
        {selected?<div className={card+" flex items-center gap-4"}><Image src={getSpriteUrl(selected.name)} alt={selected.name} width={64} height={64} unoptimized className="size-16 object-contain"/><div><h3 className="text-xl font-black text-white">{selected.name}</h3><p className="text-sm font-bold text-cyan-200">{pct(selected.count,total)} <span className="text-xs font-normal text-slate-400">· {number(selected.count)} / {number(total)} publicaciones</span></p>{coverage?<p className="text-[10px] text-slate-500">{number(coverage.publications_with_sets)} publicaciones con sets observados · {number(coverage.sets)} sets</p>:null}</div></div>:null}
        {detailLoading?<p className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="size-4 animate-spin"/>Calculando detalle…</p>:null}
        {detailError?<p role="alert" className="text-xs text-amber-200">{detailError}</p>:null}
        {detail&&coverage?<><div className="grid gap-3 md:grid-cols-2">
          <Frequencies title="Formas publicadas" rows={detail.forms} denominator={coverage.publications}/>
          <Frequencies title="Compañeros frecuentes · Top 10" rows={detail.partners.slice(0,TOP_FREQUENCY_LIMIT)} denominator={coverage.publications}/>
          {([["moves","Movimientos (4 únicos) · Top 10"],["items","Objetos · Top 10"],["abilities","Habilidades"],["natures","Naturalezas"],["tera","Teratipos"]] as const).filter(([key])=>key!=="tera"||coverage.tera>0).map(([key,title])=><Frequencies key={key} title={title} rows={detail.fields.filter(x=>x.kind===key).slice(0,key==="moves"||key==="items"?TOP_FREQUENCY_LIMIT:undefined)} denominator={coverage[key]} total={coverage.sets}/>)}
          <Spreads rows={detail.spreads} denominator={coverage.points} total={coverage.sets}/>
        </div>
        <section className={card}><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-bold text-slate-100">Combinaciones publicadas</h3><span className="text-[10px] text-slate-500">{number(coverage.complete_sets)}/{number(coverage.sets)} observ.</span></div>
          {!detail.combinations.length?<p className="text-xs text-slate-500">Sin combinaciones con puntos, naturaleza, habilidad, objeto y cuatro movimientos conocidos.</p>:<div className="grid gap-2 lg:grid-cols-2">{detail.combinations.map((row,i)=><article key={i} className="rounded-lg border border-white/8 bg-white/[0.025] p-3 text-xs text-slate-300"><div className="flex justify-between gap-2"><strong className="text-slate-100">{row.species} · {row.item||"Sin objeto"}</strong><span className="font-mono text-cyan-200">{pct(row.count,coverage.complete_sets)}</span></div><p className="mt-1 text-slate-400">{row.ability} · {row.nature}</p><p className="mt-2 font-mono text-[10px]">{row.kind}: {stats.map((s,index)=>row[s]+" "+statLabels[index]).join(" / ")}</p><p className="mt-2">{row.moves}</p></article>)}</div>}
        </section><p className="text-[10px] leading-relaxed text-slate-500">Cada publicación cuenta una vez para presencia y compañeros. Formas Mega explícitas agrupadas por base; no se deduce activación por objeto. Los detalles de sets agrupan las formas publicadas de la especie; sus porcentajes usan solo las observaciones conocidas del campo. No se imputan puntos ni movimientos. Las listas muestran las opciones más frecuentes.</p></>:null}
      </div>
    </div></>:null}
  </section>;
}
