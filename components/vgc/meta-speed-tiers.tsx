"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Gauge, RefreshCw } from "lucide-react";
import { CHAMPIONS_REGULATION } from "@/lib/champions-regulation.mjs";
import { getMegaForm, getBoostedStatValue } from "@/lib/damage-calculator";
import { championsSpeed, compareSpeed, type MetaSpeedIndex } from "@/lib/meta-speed-tiers";
import { parseEvs } from "@/lib/team-builder";
import type { PokemonSet } from "@/lib/types";
import { cn } from "@/lib/utils";

let cached: MetaSpeedIndex | null = null;
let pending: Promise<MetaSpeedIndex> | null = null;
const endpoint = "/api/meta-speed-tiers";
function loadIndex(force: boolean) {
  if (!force && cached?.regulation === CHAMPIONS_REGULATION && cached.expiresAt > Date.now() && cached.processed === cached.eligible) return Promise.resolve(cached);
  if (pending) return pending;
  pending = fetch(endpoint, { method: force ? "POST" : "GET", cache: "no-store" })
    .then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo cargar VGCPastes.");
      if (data.regulation !== CHAMPIONS_REGULATION || !Array.isArray(data.distributions)) throw new Error("Índice incompatible con la regulación instalada.");
      cached = data as MetaSpeedIndex;
      return cached;
    }).finally(() => { pending = null; });
  return pending;
}

function percent(n: number, total: number) {
  return total ? (100 * n / total).toLocaleString("es-MX", { maximumFractionDigits: 1 }) : "0";
}

export function MetaSpeedTiers({ selected, format, enabled }: { selected: PokemonSet; format: string; enabled: boolean }) {
  const [index, setIndex] = useState<MetaSpeedIndex | null>(cached);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const lastRefresh = useRef(0);
  const [query, setQuery] = useState("");
  const [mega, setMega] = useState(false);
  const [tailwind, setTailwind] = useState(false);
  const [trickRoom, setTrickRoom] = useState(false);
  const [boost, setBoost] = useState(0);
  const [scarf, setScarf] = useState(false);
  const [limit, setLimit] = useState(12);
  const megaForm = getMegaForm(selected);
  const species = mega && megaForm ? megaForm : selected.species;
  const points = parseEvs(selected.evs).Spe;
  const nature = selected.nature;
  const base = useMemo(() => championsSpeed(species, points, nature), [species, points, nature]);
  const speed = base === null ? null : Math.floor(getBoostedStatValue(base, boost) * (tailwind ? 2 : 1) * (scarf && selected.item === "Choice Scarf" ? 1.5 : 1));

  useEffect(() => {
    if (!enabled || format !== "champions") return;
    let active = true;
    let running = false;
    const run = async (force: boolean) => {
      if (running || !active) return;
      running = true;
      setLoading(true); setError("");
      try {
        let next = await loadIndex(force);
        if (!active) return;
        setIndex(next);
        // Only during indexing. No network calls on slot, SP, or nature edits.
        while (active && next.processed < next.eligible && !next.warning) {
          const previous = next.processed;
          next = await loadIndex(false);
          if (!active) return;
          setIndex(next);
          if (next.processed <= previous) break;
        }
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "No se pudo cargar Speed Tiers.");
      } finally { running = false; if (active) setLoading(false); }
    };
    const force = refresh !== lastRefresh.current;
    lastRefresh.current = refresh;
    void run(force);
    const checkExpiry = () => { if (cached && cached.expiresAt <= Date.now()) void run(false); };
    window.addEventListener("focus", checkExpiry);
    const timer = window.setInterval(checkExpiry, 60 * 60 * 1000);
    return () => { active = false; window.removeEventListener("focus", checkExpiry); window.clearInterval(timer); };
  }, [enabled, format, refresh]);

  const comparisons = useMemo(() => speed === null || !index ? [] : index.distributions.map(d => ({
    ...d, ...compareSpeed(d, speed, trickRoom),
  })), [index, speed, trickRoom]);
  // Sort rival tiers only when the index changes, not on SP edits.
  const tiers = useMemo(() => (index?.distributions ?? []).flatMap(d => d.tiers.map(t => ({ ...t, species: d.species, total: d.total }))).sort((a,b) => a.speed-b.speed || b.count-a.count), [index]);
  const nearby = useMemo(() => {
    if (speed === null) return { above: [], equal: [], below: [] };
    const bound = (value: number) => {
      let low = 0, high = tiers.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (tiers[mid].speed < value) low = mid + 1;
        else high = mid;
      }
      return low;
    };
    const first = bound(speed), end = bound(speed+1);
    return {
      above: tiers.slice(end,end+3),
      equal: tiers.slice(first, Math.min(end,first+3)),
      below: tiers.slice(Math.max(0,first-3),first).reverse(),
    };
  }, [tiers, speed]);
  const matching = comparisons.filter(d => d.species.toLowerCase().includes(query.trim().toLowerCase()));

  if (!enabled) return null;
  return <aside className="max-h-[calc(100vh-8rem)] overflow-y-auto rounded-[24px] border border-white/8 bg-[#0b1220]/92 p-3 text-slate-300">
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider"><Gauge className="size-4 text-cyan-300" />Speed Tiers</h2>
      <button type="button" title="Actualizar índice VGCPastes" aria-label="Actualizar índice VGCPastes" disabled={loading || format !== "champions"} onClick={() => setRefresh(v => v + 1)} className="rounded-md p-1 text-slate-400 hover:text-cyan-300 disabled:opacity-50"><RefreshCw className={cn("size-3.5", loading && "animate-spin")} /></button>
    </div>
    {format !== "champions" ? <p className="mt-2 text-[10px]">Disponible para Pokémon Champions.</p> : <>
      <p className="mt-1 text-[9px] text-slate-500">VGCPastes · {CHAMPIONS_REGULATION} · SP observados</p>
      <div className="mt-3 rounded-xl border border-cyan-300/15 bg-cyan-300/5 p-2">
        <div className="flex items-center justify-between gap-2"><strong className="truncate text-xs text-white">{species || "Elige un Pokémon"}</strong><strong className="text-xl tabular-nums text-cyan-300">{speed ?? "—"}</strong></div>
        <p className="text-[9px] text-slate-500">{base === null ? "Selecciona especie y naturaleza" : points + " SP · " + nature}</p>
        <div className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-[9px]">
          {megaForm ? <label><input type="checkbox" checked={mega} onChange={e => setMega(e.target.checked)} /> Mega</label> : null}
          <label><input type="checkbox" checked={tailwind} onChange={e => setTailwind(e.target.checked)} /> Tailwind propio</label>
          <label><input type="checkbox" checked={trickRoom} onChange={e => setTrickRoom(e.target.checked)} /> Trick Room</label>
          {selected.item === "Choice Scarf" ? <label><input type="checkbox" checked={scarf} onChange={e => setScarf(e.target.checked)} /> Scarf propio</label> : null}
          <label>Boost <select aria-label="Nivel de velocidad" value={boost} onChange={e => setBoost(Number(e.target.value))} className="rounded bg-slate-900">{Array.from({length:13},(_,i)=>i-6).map(n=><option key={n} value={n}>{n > 0 ? "+"+n : n}</option>)}</select></label>
        </div>
        <p className="mt-1 text-[8px] text-slate-500">Rivales sin modificadores; formas Mega separadas. No incluye activaciones de habilidades ni prioridad.</p>
      </div>
      {index ? <p className="mt-2 text-[9px] text-slate-500">{index.usable} pastes útiles · {index.processed}/{index.eligible} revisados{index.failed ? " · "+index.failed+" fallidos" : ""} · {new Date(index.fetchedAt).toLocaleDateString("es-MX")}</p> : null}
      {loading ? <p role="status" className="mt-2 text-[10px] text-cyan-300">Indexando pastes por lotes… {index ? index.processed+"/"+index.eligible : ""}</p> : null}
      {error || index?.warning ? <p role="alert" className="mt-2 text-[10px] text-amber-300">{error || index?.warning}</p> : null}
      {index && !loading && !index.distributions.length ? <p className="mt-2 text-[10px]">Sin spreads verificables todavía.</p> : null}
      {speed !== null && index?.distributions.length ? <>
        <div className="mt-3 space-y-1 rounded-lg border border-white/8 p-2">
          {nearby.above.slice().reverse().map(t => <div key={t.species+t.speed} className="flex justify-between gap-1 text-[9px]"><b className="text-rose-300">{t.speed}</b><span className="flex-1 truncate">{t.species}</span><span>{percent(t.count,t.total)}%</span></div>)}
          {nearby.equal.map(t => <div key={t.species+t.speed} className="flex justify-between gap-1 text-[9px] text-amber-300"><b>{t.speed}</b><span className="flex-1 truncate">{t.species}</span><span>{percent(t.count,t.total)}%</span></div>)}
          <div className="flex justify-between rounded bg-cyan-300/10 px-1 py-1 text-[10px] font-bold text-cyan-200"><span>Tu Pokémon</span><span>{speed}</span></div>
          {nearby.below.map(t => <div key={t.species+t.speed} className="flex justify-between gap-1 text-[9px]"><b className="text-emerald-300">{t.speed}</b><span className="flex-1 truncate">{t.species}</span><span>{percent(t.count,t.total)}%</span></div>)}
        </div>
        <div className="mt-3 flex justify-between text-[9px]"><span className="text-emerald-300">{trickRoom ? "Antes en TR" : "Superas"}</span><span className="text-amber-300">Empate</span><span className="text-rose-300">Después</span></div>
        <input value={query} onChange={e=>{setQuery(e.target.value);setLimit(12);}} placeholder="Buscar Pokémon…" aria-label="Buscar Pokémon rival" className="mt-2 w-full rounded-lg border border-white/10 bg-slate-950 px-2 py-1 text-[10px]" />
        <div className="mt-2 space-y-2">
          {matching.slice(0,limit).map(d => <div key={d.species} title={d.wins+" antes · "+d.ties+" empates · "+d.losses+" después"}>
            <div className="flex justify-between gap-1 text-[10px]"><span className="truncate font-semibold">{d.species}</span><b className="text-emerald-300">{percent(d.wins,d.total)}%</b></div>
            <div className="mt-0.5 flex h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div className="bg-emerald-400" style={{width:100*d.wins/d.total+"%"}}/><div className="bg-amber-400" style={{width:100*d.ties/d.total+"%"}}/><div className="bg-rose-400" style={{width:100*d.losses/d.total+"%"}}/>
            </div>
            <div className="mt-0.5 flex justify-between text-[8px] text-slate-500"><span>{d.tiers[0].speed}–{d.tiers[d.tiers.length-1].speed} Spe</span><span>n={d.total} · empate {percent(d.ties,d.total)}%</span></div>
          </div>)}
          {matching.length > limit ? <button type="button" className="text-[10px] text-cyan-300" onClick={()=>setLimit(v=>v+24)}>Mostrar más ({matching.length-limit})</button> : null}
        </div>
        <p className="mt-3 text-[8px] text-slate-600">Porcentaje de ejemplares observados por especie, no uso poblacional ni probabilidad de ganar.</p>
      </> : null}
    </>}
  </aside>;
}
