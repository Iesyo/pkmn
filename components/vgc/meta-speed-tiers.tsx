"use client";

import { useEffect, useMemo, useState } from "react";
import { getCachedMetaSpeedIndex, loadMetaSpeedIndex, useGlobalDataRefresh } from "@/lib/global-data-refresh";
import { Gauge } from "lucide-react";
import { CHAMPIONS_REGULATION } from "@/lib/champions-regulation.mjs";
import { resolveBattleSpeciesName, type DamagePokemonDraft } from "@/lib/damage-calculator";
import { compareSpeed, type MetaSpeedIndex } from "@/lib/meta-speed-tiers";
import { parseEvs } from "@/lib/team-builder";

function percent(n: number, total: number) {
  return total ? (100 * n / total).toLocaleString("es-MX", { maximumFractionDigits: 1 }) : "0";
}

export function MetaSpeedTiers({ draft, speed, trickRoom, format, enabled }: { draft: DamagePokemonDraft; speed: number | null; trickRoom: boolean; format: string; enabled: boolean }) {
  const [index, setIndex] = useState<MetaSpeedIndex | null>(getCachedMetaSpeedIndex);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { busy: globalBusy, epoch: dataEpoch } = useGlobalDataRefresh();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(12);
  const selected = draft.set;
  const species = useMemo(() => {
    if (!selected.species) return "";
    try { return resolveBattleSpeciesName(format, draft); }
    catch { return selected.species; }
  }, [format, draft, selected.species]);
  const points = parseEvs(selected.evs).Spe;
  const nature = selected.nature;

  useEffect(() => {
    if (!enabled || format !== "champions" || globalBusy) return;
    let active = true;
    let running = false;
    const run = async () => {
      if (running || !active) return;
      running = true;
      setLoading(true); setError("");
      try {
        let next = await loadMetaSpeedIndex();
        if (!active) return;
        setIndex(next);
        // Only during indexing. No network calls on slot, SP, or nature edits.
        while (active && next.processed < next.eligible && !next.warning) {
          const previous = next.processed;
          next = await loadMetaSpeedIndex();
          if (!active) return;
          setIndex(next);
          if (next.processed <= previous) break;
        }
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "No se pudo cargar Speed Tiers.");
      } finally { running = false; if (active) setLoading(false); }
    };
    void run();
    const checkExpiry = () => { const cached = getCachedMetaSpeedIndex(); if (cached && cached.expiresAt <= Date.now()) void run(); };
    window.addEventListener("focus", checkExpiry);
    const timer = window.setInterval(checkExpiry, 60 * 60 * 1000);
    return () => { active = false; window.removeEventListener("focus", checkExpiry); window.clearInterval(timer); };
  }, [enabled, format, globalBusy, dataEpoch]);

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
      
    </div>
    {format !== "champions" ? <p className="mt-2 text-[10px]">Disponible para Pokémon Champions.</p> : <>
      <p className="mt-1 text-[9px] text-slate-500">VGCPastes · {CHAMPIONS_REGULATION} · SP observados</p>
      <div className="mt-3 rounded-xl border border-cyan-300/15 bg-cyan-300/5 p-2">
        <div className="flex items-center justify-between gap-2"><strong className="truncate text-xs text-white">{species || "Elige un Pokémon"}</strong><strong className="text-xl tabular-nums text-cyan-300">{speed ?? "—"}</strong></div>
        <p className="text-[9px] text-slate-500">{points} SP · {nature || "Naturaleza sin declarar"}</p>
        <p className="mt-1 text-[9px] text-cyan-300/80">Speed de la calculadora{trickRoom ? " · Trick Room activo" : ""}</p>
        {speed === null && selected.species ? <p className="mt-1 text-[9px] text-slate-500">Completa el cruce en la calculadora para obtener la Speed efectiva.</p> : null}
        <p className="mt-1 text-[8px] text-slate-500">Rivales de VGCPastes con Choice Scarf incluido; sin modificadores de campo ni habilidades condicionales. Formas Mega separadas.</p>
      </div>
      {index ? <p className="mt-2 text-[9px] text-slate-500">{index.usable} pastes útiles · {index.processed}/{index.eligible} revisados{index.failed ? " · "+index.failed+" fallidos" : ""} · {new Date(index.fetchedAt).toLocaleDateString("es-MX")}</p> : null}
      {loading ? <p role="status" className="mt-2 text-[10px] text-cyan-300">Indexando pastes por lotes… {index ? index.processed+"/"+index.eligible : ""}</p> : null}
      {error || index?.warning ? <p role="alert" className="mt-2 text-[10px] text-amber-300">{error || index?.warning}</p> : null}
      {index && !loading && !index.distributions.length ? <p className="mt-2 text-[10px]">Sin spreads verificables todavía.</p> : null}
      {speed !== null && index?.distributions.length ? <>
        <div className="mt-3 space-y-1 rounded-lg border border-white/8 p-2">
          {nearby.above.slice().reverse().map(t => <div key={t.species+t.speed} className="flex justify-between gap-1 text-[9px]"><b className={trickRoom ? "text-emerald-300" : "text-rose-300"}>{t.speed}</b><span className="flex-1 truncate">{t.species}</span><span>{percent(t.count,t.total)}%</span></div>)}
          {nearby.equal.map(t => <div key={t.species+t.speed} className="flex justify-between gap-1 text-[9px] text-amber-300"><b>{t.speed}</b><span className="flex-1 truncate">{t.species}</span><span>{percent(t.count,t.total)}%</span></div>)}
          <div className="flex justify-between rounded bg-cyan-300/10 px-1 py-1 text-[10px] font-bold text-cyan-200"><span>Tu Pokémon</span><span>{speed}</span></div>
          {nearby.below.map(t => <div key={t.species+t.speed} className="flex justify-between gap-1 text-[9px]"><b className={trickRoom ? "text-rose-300" : "text-emerald-300"}>{t.speed}</b><span className="flex-1 truncate">{t.species}</span><span>{percent(t.count,t.total)}%</span></div>)}
        </div>
        <div className="mt-3 flex justify-between text-[9px]"><span className="text-emerald-300">{trickRoom ? "Antes en TR" : "Superas"}</span><span className="text-amber-300">Empate</span><span className="text-rose-300">Después</span></div>
        <input value={query} onChange={e=>{setQuery(e.target.value);setLimit(12);}} placeholder="Buscar Pokémon…" aria-label="Buscar Pokémon rival" className="mt-2 w-full rounded-lg border border-white/10 bg-slate-950 px-2 py-1 text-[10px]" />
        <div className="mt-2 space-y-2">
          {matching.slice(0,limit).map(d => <div key={d.species} title={d.wins+" antes · "+d.ties+" empates · "+d.losses+" después · "+d.scarfCount+" Choice Scarf de "+d.total}>
            <div className="flex justify-between gap-1 text-[10px]"><span className="truncate font-semibold">{d.species}</span><b className="text-emerald-300">{percent(d.wins,d.total)}%</b></div>
            <div className="mt-0.5 flex h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div className="bg-emerald-400" style={{width:100*d.wins/d.total+"%"}}/><div className="bg-amber-400" style={{width:100*d.ties/d.total+"%"}}/><div className="bg-rose-400" style={{width:100*d.losses/d.total+"%"}}/>
            </div>
            <div className="mt-0.5 flex justify-between text-[8px] text-slate-500"><span>{d.tiers[0].speed}–{d.tiers[d.tiers.length-1].speed} Spe</span><span>n={d.total} · empate {percent(d.ties,d.total)}%</span></div>
            {d.scarfCount > 0 ? <p className="text-[8px] text-slate-500">Scarf: {percent(d.scarfCount,d.total)}% ({d.scarfCount}/{d.total})</p> : null}
          </div>)}
          {matching.length > limit ? <button type="button" className="text-[10px] text-cyan-300" onClick={()=>setLimit(v=>v+24)}>Mostrar más ({matching.length-limit})</button> : null}
        </div>
        <p className="mt-3 text-[8px] text-slate-600">Porcentaje de ejemplares observados por especie, no uso poblacional ni probabilidad de ganar.</p>
      </> : null}
    </>}
  </aside>;
}
