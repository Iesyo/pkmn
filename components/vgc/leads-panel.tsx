import Image from "next/image";
import { Crown, Route } from "lucide-react";

import { getSpriteUrl } from "@/lib/pokemon-data";
import { MIN_BEST_LEAD_GAMES, rankBestLeads, winRate } from "@/lib/team-stats";
import type { LeadStat } from "@/lib/types";

type DisplayLead = { species: string[]; detail: string; value: string; label: string };
export type SimulatedLeads = { common: DisplayLead[]; best: DisplayLead[]; coverage: number };

function LeadRow({ lead, best = false }: { lead: DisplayLead; best?: boolean }) {
  return (
    <div className="grid grid-cols-[68px_minmax(0,1fr)_62px] items-center gap-2 rounded-xl border border-white/7 bg-black/15 p-2">
      <div className="flex -space-x-3">
        {lead.species.map((species) => (
          <div key={species} className="flex size-10 items-center justify-center rounded-full border border-slate-700 bg-slate-900">
            <Image src={getSpriteUrl(species)} alt={species} width={40} height={40} unoptimized className="h-9 w-9 object-contain" />
          </div>
        ))}
      </div>
      <div className="min-w-0">
        <p className="truncate text-[10px] font-semibold text-slate-300">{lead.species.join(" + ")}</p>
        <p className="mt-0.5 text-[9px] text-slate-500">
          {lead.detail}
        </p>
      </div>
      <div className="text-right">
        {best ? <Crown className="ml-auto mb-0.5 size-3 text-amber-300" /> : null}
        <span className="block text-xs font-black tabular-nums text-white">{lead.value}</span>
        <span className="block text-[9px] text-slate-500">{lead.label}</span>
      </div>
    </div>
  );
}

export function LeadsPanel(props: { leads: LeadStat[]; totalGames: number; simulation?: never } | { simulation: SimulatedLeads; totalGames: number; leads?: never }) {
  const { totalGames, simulation } = props;
  const realLeads = props.leads ?? [];
  const display = (lead: LeadStat, best = false): DisplayLead => ({
    species: lead.species,
    detail: best ? `${lead.wins} victorias en ${lead.games} partidas` : `${lead.games} de ${totalGames} partidas · ${lead.wins} victorias`,
    value: `${best ? winRate(lead.wins, lead.games) : winRate(lead.games, totalGames)}%`,
    label: best ? "victorias" : "de uso",
  });
  const leads = simulation ? simulation.common : realLeads.map(lead => display(lead));
  const common = leads.slice(0, 3);
  const best = (simulation ? simulation.best : rankBestLeads(realLeads).map(lead => display(lead, true))).slice(0, 3);
  const coveredGames = realLeads.reduce((sum, lead) => sum + lead.games, 0);

  return (
    <section className="space-y-2">
      <p className="text-[10px] text-slate-500">
        {simulation ? `Autojuego · frecuencia global de los leads publicados por el motor (hasta cuatro). Cruces detallados: ${simulation.coverage} de ${totalGames} partidas; score parcial, no victorias reales.` : <>
          Leads identificados: {coveredGames} de {totalGames} partidas
          {coveredGames < totalGames ? ` · ${totalGames - coveredGames} sin pareja confirmada en el replay` : ""}
        </>}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-white/8 bg-slate-950/65 p-3">
          <h3 className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400"><Route className="size-3.5 text-cyan-300" />Leads más usados</h3>
          <div className="space-y-2">
            {common.map((lead) => <LeadRow key={lead.species.join("-")} lead={lead} />)}
            {!common.length ? <p className="rounded-xl border border-dashed border-white/10 p-4 text-center text-[10px] text-slate-500">{simulation ? "El motor no publicó frecuencias globales." : "Registra partidas para descubrir tus leads frecuentes."}</p> : null}
            {leads.length > common.length ? (
              <details className="group">
                <summary className="cursor-pointer text-[10px] font-semibold text-cyan-300 hover:text-cyan-200">Ver las {leads.length - common.length} parejas restantes</summary>
                <div className="mt-2 space-y-2">
                  {leads.slice(common.length).map((lead) => <LeadRow key={lead.species.join("-")} lead={lead} />)}
                </div>
              </details>
            ) : null}
          </div>
        </div>
        <div className="rounded-2xl border border-white/8 bg-slate-950/65 p-3">
          <h3 className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400"><Crown className="size-3.5 text-amber-300" />Mejores leads</h3>
          <p className="mb-2 text-[9px] text-slate-500">Mínimo {MIN_BEST_LEAD_GAMES} partidas; las muestras pequeñas reciben menos peso. {simulation ? "Score en cruces detallados; la muestra puede no representar todas las partidas." : "El % muestra victorias reales."}</p>
          <div className="space-y-2">
            {best.map((lead) => <LeadRow key={lead.species.join("-")} lead={lead} best />)}
            {!best.length ? <p className="rounded-xl border border-dashed border-white/10 p-4 text-center text-[10px] text-slate-500">Aún no hay muestra suficiente.</p> : null}
          </div>
        </div>
      </div>
    </section>
  );
}
