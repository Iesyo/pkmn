"use client";

import { loadGlobalShowdownSnapshot, useGlobalDataRefresh } from "@/lib/global-data-refresh";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Crosshair, ExternalLink, Gamepad2, Info, Loader2, RefreshCw, Search, Shield, Swords, Users } from "lucide-react";

import { OpenVgcAudit } from "@/components/vgc/openvgc-audit";
import { WarRoomSparring } from "@/components/vgc/war-room-sparring";
import { OpenVgcSparring } from "@/components/vgc/openvgc-sparring";
import { OpenVgcMatchup } from "@/components/vgc/openvgc-matchup";
import { inspectBattleReadyPaste } from "@/lib/war-room-sparring";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Combobox, ComboboxChip, ComboboxChips, ComboboxChipsInput, ComboboxContent, ComboboxEmpty, ComboboxItem, ComboboxList, ComboboxValue, useComboboxAnchor } from "@/components/ui/combobox";
import { MAX_VGCPASTES_POKEMON_FILTERS, normalizePokemonSearch } from "@/lib/vgcpastes-scouting";
import { getVgcPastesScoutingSpeciesIdentity, normalizeVgcPastesScoutingSpeciesFilters } from "@/lib/vgcpastes-scouting-search";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CHAMPIONS_REGULATION } from "@/lib/champions-regulation.mjs";
import { currentWarRoomSeason, warRoomReadiness, warRoomCatalogMessage } from "@/lib/war-room-current.mjs";
import { parseShowdownPaste } from "@/lib/paste";
import { getSpriteUrl, toId } from "@/lib/pokemon-data";
import { formatVersion } from "@/lib/team-builder";
import { hydrateSetFromSnapshot, type ShowdownSnapshot } from "@/lib/showdown-data";
import type { PokemonSet, TeamGroup, TeamVersion } from "@/lib/types";
import { cn } from "@/lib/utils";
import { legalityAudit, isWarRoomCorpusResponse, prepareMatchup, type WarRoomAuditResult, type WarRoomCorpusResponse, type WarRoomCorpusTeam, type WarRoomMatchupResult } from "@/lib/war-room";

type WarRoomMode = "audit" | "matchup" | "sparring";

type RivalSetState = {
  teamId: string;
  status: "idle" | "loading" | "exact" | "preview";
  sets: PokemonSet[] | null;
  paste?: string;
  error: string;
};

const MODES: Array<{
  id: WarRoomMode;
  label: string;
  short: string;
  description: string;
  icon: typeof Shield;
}> = [
  {
    id: "audit",
    label: "Auditar mi Team",
    short: "Audit",
    description: "Audita el rendimiento del Team en partidas simuladas contra el meta competitivo.",
    icon: Shield,
  },
  {
    id: "matchup",
    label: "Preparar un matchup",
    short: "Matchup",
    description: "Mejores cuatro, lead, backline y líneas alternativas contra un rival.",
    icon: Crosshair,
  },
  {
    id: "sparring",
    label: "Sparring",
    short: "Sparring",
    description: "Juega contra OpenVGC con tu Team y un rival completo de VGCPastes o Mis pastes.",
    icon: Gamepad2,
  },
];

const EMPTY_RIVAL_STATE: RivalSetState = {
  teamId: "",
  status: "idle",
  sets: null,
  error: "",
};
function pasteEvidenceTeamKey(team: TeamVersion) {
  return team.pokemon.map((set) => [
    toId(set.species),
    toId(set.item),
    toId(set.ability),
    toId(set.nature),
    set.evs.trim().toLowerCase(),
    ...set.moves.map((move) => toId(move.name)),
  ].join("|")).join("::");
}

function apiError(payload: unknown, fallback: string) {
  if (payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string") return payload.error;
  return fallback;
}

async function readJson(response: Response) {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const text = await response.text();
  if (!contentType.includes("json")) throw new Error("El servidor respondió con una página en lugar de datos de War Room.");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("El servidor devolvió datos incompletos.");
  }
}

function sourceLabel(scope: "exact-set" | "team-preview" | "corpus") {
  if (scope === "exact-set") return "Set exacto";
  if (scope === "team-preview") return "Team preview";
  return "Corpus";
}

function PokemonPill({ species, tone = "slate" }: { species: string; tone?: "cyan" | "violet" | "amber" | "slate" }) {
  const tones = {
    cyan: "border-cyan-300/18 bg-cyan-300/7 text-cyan-100",
    violet: "border-violet-300/18 bg-violet-300/7 text-violet-100",
    amber: "border-amber-300/18 bg-amber-300/7 text-amber-100",
    slate: "border-white/8 bg-white/[0.025] text-slate-300",
  };
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 rounded-full border py-1 pr-2.5 pl-1.5 text-[10px] font-bold", tones[tone])}>
      <Image src={getSpriteUrl(species)} alt="" width={24} height={24} unoptimized className="size-6 shrink-0 object-contain" />
      <span className="truncate">{species}</span>
    </span>
  );
}

function EvidenceNote({ children }: { children: React.ReactNode }) {
  return <div className="flex items-start gap-2 rounded-xl border border-cyan-300/10 bg-cyan-300/[0.035] px-3 py-2.5 text-[10px] leading-4 text-slate-400"><Info className="mt-0.5 size-3.5 shrink-0 text-cyan-300" />{children}</div>;
}

function LegalityView({ legality }: { legality: WarRoomAuditResult["legality"] }) {
  const legalityLabel = legality.status === "legal" ? "Legal" : legality.status === "review" ? "Revisar" : "Bloqueado";
  return (
    <section className="rounded-[24px] border border-white/8 bg-slate-900/45 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-[9px] font-black uppercase tracking-[0.16em] text-cyan-300">Chequeo reglamentario</p><h2 className="mt-1 text-lg font-black text-white">Champions {CHAMPIONS_REGULATION}, campo por campo</h2></div>
          <Badge variant="outline" className={cn("text-[9px]", legality.status === "legal" ? "border-emerald-300/20 bg-emerald-300/7 text-emerald-200" : legality.status === "review" ? "border-amber-300/20 bg-amber-300/7 text-amber-200" : "border-rose-300/20 bg-rose-300/7 text-rose-200")}>{legalityLabel}</Badge>
        </div>
        {legality.issues.length ? (
          <div className="mt-4 grid gap-2 lg:grid-cols-2">
            {legality.issues.map((issue) => (
              <div key={issue.id} className={cn("rounded-xl border px-3 py-2.5", issue.severity === "blocker" ? "border-rose-300/14 bg-rose-300/[0.045]" : "border-amber-300/14 bg-amber-300/[0.045]")}>
                <div className="flex items-center gap-2"><AlertTriangle className={cn("size-3.5", issue.severity === "blocker" ? "text-rose-300" : "text-amber-300")} /><strong className="text-[10px] text-slate-200">{issue.subject}</strong></div>
                <p className="mt-1 text-[10px] leading-4 text-slate-500">{issue.detail}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-300/12 bg-emerald-300/[0.04] px-4 py-3 text-xs text-emerald-200"><CheckCircle2 className="size-4" />No se detectaron infracciones ni campos incompletos.</div>
        )}
    </section>
  );
}

function RivalPicker({
  teams,
  selected,
  query,
  onQueryChange,
  core,
  onCoreChange,
  onSelect,
}: {
  teams: WarRoomCorpusTeam[];
  selected: WarRoomCorpusTeam | null;
  query: string;
  onQueryChange: (value: string) => void;
  core: string[];
  onCoreChange: (value: string[]) => void;
  onSelect: (team: WarRoomCorpusTeam) => void;
}) {
  const pokemonAnchor = useComboboxAnchor();
  const [limit, setLimit] = useState(12);
  const pokemonIndex = useMemo(() => teams.map((team) => ({
    team,
    species: new Set(team.pokemon.map((name) => normalizePokemonSearch(getVgcPastesScoutingSpeciesIdentity(name)))),
  })), [teams]);
  const pokemonOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const team of teams) for (const name of team.pokemon) {
      const species = getVgcPastesScoutingSpeciesIdentity(name);
      const key = normalizePokemonSearch(species);
      if (key && !options.has(key)) options.set(key, species);
    }
    return [...options.values()].sort((a, b) => a.localeCompare(b));
  }, [teams]);
  const matching = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const coreKeys = normalizeVgcPastesScoutingSpeciesFilters(core).map(normalizePokemonSearch);
    return pokemonIndex.filter(({ team, species }) =>
      coreKeys.every((key) => species.has(key)) &&
      (!normalized || `${team.playerName} ${team.tournament} ${team.rank} ${team.pokemon.join(" ")}`.toLocaleLowerCase().includes(normalized))
    ).map(({ team }) => team);
  }, [pokemonIndex, core, query]);
  const visible = matching.slice(0, limit);
  return (
    <section className="rounded-[24px] border border-white/8 bg-slate-900/45 p-5">
      <div className="flex items-start gap-3"><div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-violet-300/15 bg-violet-300/7"><Search className="size-4 text-violet-300" /></div><div><p className="text-[9px] font-black uppercase tracking-[0.16em] text-violet-300">Rival target</p><h2 className="mt-1 text-lg font-black text-white">Selecciona un equipo publicado</h2></div></div>
      <div className="mt-4 grid min-w-0 gap-2">
        <label className="text-[10px] font-black uppercase tracking-wide text-slate-500">Buscar core · hasta {MAX_VGCPASTES_POKEMON_FILTERS} Pokémon</label>
        <Combobox items={pokemonOptions} multiple value={core} onValueChange={(value: string[]) => { onCoreChange(normalizeVgcPastesScoutingSpeciesFilters(value)); setLimit(12); }}>
          <ComboboxValue>{(selectedValue: string[]) => <ComboboxChips ref={pokemonAnchor} className="min-h-10 border-white/10 bg-slate-950/70">
            {selectedValue.map((species) => <ComboboxChip key={species} className="bg-cyan-300/10 text-cyan-100">{species}</ComboboxChip>)}
            <ComboboxChipsInput aria-label="Buscar Pokémon rival" placeholder={selectedValue.length ? "Añadir otro Pokémon" : "Ej. Sneasler"} disabled={selectedValue.length >= MAX_VGCPASTES_POKEMON_FILTERS} />
          </ComboboxChips>}</ComboboxValue>
          <ComboboxContent anchor={pokemonAnchor} className="border-white/10 bg-slate-950">
            <ComboboxEmpty>No encontramos ese Pokémon en este formato.</ComboboxEmpty>
            <ComboboxList>{(species: string) => <ComboboxItem key={species} value={species} disabled={core.length >= MAX_VGCPASTES_POKEMON_FILTERS && !core.includes(species)}>{species}</ComboboxItem>}</ComboboxList>
          </ComboboxContent>
        </Combobox>
      </div>
      <Input type="search" value={query} onChange={(event) => { onQueryChange(event.target.value); setLimit(12); }} placeholder="Jugador, evento o Pokémon…" className="mt-2 border-white/10 bg-slate-950/70" />
      <p className="mt-2 text-[10px] text-slate-500">{matching.length} equipos{core.length ? " · deben contener todos los Pokémon" : ""}</p>
      <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto pr-1">
        {visible.map((team) => (
          <button key={team.id} type="button" onClick={() => onSelect(team)} className={cn("w-full rounded-xl border px-3 py-2.5 text-left transition", selected?.id === team.id ? "border-violet-300/35 bg-violet-300/9" : "border-white/7 bg-slate-950/45 hover:border-violet-300/20 hover:bg-violet-300/[0.035]")}>
            <div className="flex items-center justify-between gap-2"><span className="flex min-w-0 items-center gap-2"><strong className="truncate text-[10px] text-slate-200">{team.playerName}</strong>{team.source === "scouting-library" ? <Badge variant="outline" className="shrink-0 border-cyan-300/15 bg-cyan-300/7 text-[7px] text-cyan-200">Mis pastes</Badge> : null}</span><span className="shrink-0 font-mono text-[8px] text-slate-700">{team.id}</span></div>
            <p className="mt-1 truncate text-[9px] text-slate-600">{[team.rank, team.tournament].filter((value) => value && value !== "-").join(" · ") || `Champions ${CHAMPIONS_REGULATION}`}</p>
            <div className="mt-2 flex gap-0.5">{team.pokemon.map((species, index) => <Image key={`${team.id}-${species}-${index}`} src={getSpriteUrl(species)} alt={species} title={species} width={28} height={28} unoptimized className="size-7 object-contain" />)}</div>
          </button>
        ))}
        {!visible.length ? <p className="px-3 py-8 text-center text-xs text-slate-600">No hay equipos con esa búsqueda.</p> : null}
        {visible.length < matching.length ? <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => setLimit((value) => value + 12)}>Ver más ({matching.length - visible.length})</Button> : null}
      </div>
    </section>
  );
}

function PlanPokemon({ title, species, tone }: { title: string; species: string[]; tone: "cyan" | "violet" | "slate" }) {
  return (
    <div><p className="text-[9px] font-black uppercase tracking-[0.14em] text-slate-600">{title}</p><div className="mt-2 flex flex-wrap gap-1.5">{species.map((name) => <PokemonPill key={name} species={name} tone={tone} />)}</div></div>
  );
}

function MatchupView({ result, rivalState }: { result: WarRoomMatchupResult | null; rivalState: RivalSetState }) {
  if (!result) {
    return <section className="rounded-[24px] border border-dashed border-white/10 bg-slate-900/30 px-6 py-20 text-center"><Crosshair className="mx-auto size-9 text-slate-700" /><h2 className="mt-4 text-lg font-black text-white">Elige un rival para preparar la hoja de partida</h2><p className="mx-auto mt-2 max-w-lg text-xs leading-5 text-slate-600">War Room intentará cargar su PokéPaste exacto; si no existe, trabajará con los seis del team preview y lo marcará explícitamente.</p></section>;
  }
  const plan = result.recommended;
  return (
    <div className="space-y-4">
      <section className="rounded-[24px] border border-white/8 bg-slate-900/45 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div><div className="flex flex-wrap items-center gap-2"><p className="text-[9px] font-black uppercase tracking-[0.16em] text-violet-300">{result.rival.playerName}</p><Badge variant="outline" className={cn("text-[8px]", result.evidenceScope === "exact-set" ? "border-emerald-300/18 bg-emerald-300/7 text-emerald-200" : "border-amber-300/18 bg-amber-300/7 text-amber-200")}>{sourceLabel(result.evidenceScope)}</Badge>{rivalState.status === "loading" ? <Badge variant="outline" className="gap-1 border-cyan-300/15 text-[8px] text-cyan-200"><Loader2 className="size-2.5 animate-spin" />Cargando paste</Badge> : null}</div><h2 className="mt-1 text-xl font-black text-white">Plan de matchup</h2><p className="mt-1 text-[10px] text-slate-500">{[result.rival.rank, result.rival.tournament].filter((value) => value && value !== "-").join(" · ") || `Champions ${CHAMPIONS_REGULATION}`}</p></div>
          <div className="flex flex-wrap gap-1.5">{result.rival.pokemon.map((species) => <PokemonPill key={species} species={species} />)}</div>
        </div>
        {rivalState.error ? <p className="mt-3 rounded-xl border border-amber-300/15 bg-amber-300/7 px-3 py-2 text-[10px] text-amber-100">{rivalState.error} Se mantiene el análisis de team preview.</p> : null}
      </section>

      {plan ? (
        <section className="overflow-hidden rounded-[24px] border border-cyan-300/15 bg-gradient-to-br from-cyan-300/[0.07] via-slate-900/55 to-violet-300/[0.05]">
          <div className="h-px bg-gradient-to-r from-cyan-300 via-violet-300 to-transparent" />
          <div className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[9px] font-black uppercase tracking-[0.16em] text-cyan-300">Recomendación principal</p><h2 className="mt-1 text-xl font-black text-white">{plan.intent}</h2></div><div className="text-right"><p className="font-mono text-2xl font-black text-cyan-200">{plan.fit}</p><p className="text-[8px] uppercase tracking-wide text-slate-600">índice de encaje · no win rate</p></div></div>
            <div className="mt-5 grid gap-5 md:grid-cols-2"><PlanPokemon title="Lead recomendado" species={plan.lead} tone="cyan" /><PlanPokemon title="Backline" species={plan.backline} tone="violet" /></div>
            <div className="mt-4 rounded-xl border border-white/7 bg-slate-950/35 px-4 py-3"><p className="text-[9px] font-black uppercase tracking-wide text-slate-600">Por qué</p><ul className="mt-2 space-y-1 text-[10px] leading-4 text-slate-400">{plan.reasons.map((reason) => <li key={reason}>• {reason}</li>)}</ul></div>
          </div>
        </section>
      ) : null}

      <section className="rounded-[24px] border border-white/8 bg-slate-900/45 p-5">
        <p className="text-[9px] font-black uppercase tracking-[0.16em] text-cyan-300">Selection matrix</p><h2 className="mt-1 text-lg font-black text-white">Los seis, ordenados para este rival</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {result.picks.map((pick) => {
            const selected = plan ? [...plan.lead, ...plan.backline].some((species) => toId(species) === toId(pick.species)) : false;
            const lead = plan?.lead.some((species) => toId(species) === toId(pick.species));
            return (
              <article key={pick.id} className={cn("rounded-2xl border p-4", selected ? "border-cyan-300/18 bg-cyan-300/[0.04]" : "border-white/7 bg-slate-950/45 opacity-70")}>
                <div className="flex items-center gap-3"><Image src={getSpriteUrl(pick.species)} alt={pick.species} width={52} height={52} unoptimized className="size-13 object-contain" /><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><h3 className="truncate text-sm font-black text-white">{pick.species}</h3>{selected ? <Badge variant="outline" className="border-cyan-300/15 bg-cyan-300/7 text-[8px] text-cyan-200">{lead ? "Lead" : "Back"}</Badge> : <span className="text-[8px] uppercase text-slate-700">Bench</span>}</div><div className="mt-2 flex items-center gap-2"><Progress value={pick.fit} className="h-1.5 bg-white/7 [&_[data-slot=progress-indicator]]:bg-cyan-300" /><span className="font-mono text-[9px] text-cyan-200">{pick.fit}</span></div></div></div>
                <div className="mt-3 grid grid-cols-4 gap-1 text-center text-[8px]"><span className="rounded-lg bg-white/3 px-1 py-1.5 text-slate-500">ATK <strong className="block text-slate-300">{pick.offense}</strong></span><span className="rounded-lg bg-white/3 px-1 py-1.5 text-slate-500">SAFE <strong className="block text-slate-300">{pick.safety}</strong></span><span className="rounded-lg bg-white/3 px-1 py-1.5 text-slate-500">SPEED <strong className="block text-slate-300">{pick.speed}</strong></span><span className="rounded-lg bg-white/3 px-1 py-1.5 text-slate-500">UTIL <strong className="block text-slate-300">{pick.utility}</strong></span></div>
                <p className="mt-3 text-[9px] leading-4 text-slate-600">Cubre: {pick.covers.join(", ") || "sin cobertura supereficaz directa"}.</p>
                {pick.damage[0] ? <p className="mt-1 text-[9px] leading-4 text-emerald-300/70">Mejor daño neutral: {pick.damage[0].move} → {pick.damage[0].target}, hasta {pick.damage[0].maxPercent}%.</p> : null}
                {pick.incomingDamage[0] ? <p className="mt-1 text-[9px] leading-4 text-rose-300/70">Mayor presión recibida: {pick.incomingDamage[0].source} con {pick.incomingDamage[0].move}, hasta {pick.incomingDamage[0].maxPercent}%.</p> : null}
              </article>
            );
          })}
        </div>
      </section>

      {result.alternatives.length ? <section className="rounded-[24px] border border-white/8 bg-slate-900/45 p-5"><p className="text-[9px] font-black uppercase tracking-[0.16em] text-violet-300">Fallback lines</p><h2 className="mt-1 text-lg font-black text-white">Planes alternativos</h2><div className="mt-4 grid gap-3 lg:grid-cols-2">{result.alternatives.map((alternative) => <article key={alternative.id} className="rounded-2xl border border-white/7 bg-slate-950/50 p-4"><div className="flex items-start justify-between gap-3"><div><p className="text-[9px] font-black text-violet-200">{alternative.label}</p><h3 className="mt-1 text-sm font-black text-white">{alternative.intent}</h3></div><span className="font-mono text-sm font-bold text-violet-200">{alternative.fit}</span></div><div className="mt-4 grid gap-3 sm:grid-cols-2"><PlanPokemon title="Lead" species={alternative.lead} tone="violet" /><PlanPokemon title="Backline" species={alternative.backline} tone="slate" /></div><p className="mt-3 text-[10px] leading-4 text-slate-500">{alternative.reasons.join(" ")}</p></article>)}</div></section> : null}

      <div className="grid gap-2 lg:grid-cols-3">{result.notes.map((note) => <EvidenceNote key={note}>{note}</EvidenceNote>)}</div>
    </div>
  );
}

export function WarRoom({ groups, initialTeam }: { groups: TeamGroup[]; initialTeam?: TeamVersion; onOpenBuilder: (version: TeamVersion) => void }) {
  const versions = useMemo(() => {
    const stored = groups.flatMap((group) => group.versions);
    return initialTeam && !stored.some((version) => version.id === initialTeam.id)
      ? [initialTeam, ...stored]
      : stored;
  }, [groups, initialTeam]);
  const [mode, setMode] = useState<WarRoomMode>("audit");
  const [teamId, setTeamId] = useState(initialTeam?.id ?? "");
  const [loadedResources, setResources] = useState<{ corpus: WarRoomCorpusResponse; snapshot: ShowdownSnapshot } | null>(null);
  const [season, setSeason] = useState(() => currentWarRoomSeason());
  const { catalogReady, legacyReady } = warRoomReadiness(season);
  const resources = catalogReady && loadedResources?.corpus.regulation === season?.regulation ? loadedResources : null;
  useEffect(() => {
    const update = () => setSeason(currentWarRoomSeason());
    update();
    const timer = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", update); };
  }, []);
  const [resourceError, setResourceError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const { epoch: dataEpoch } = useGlobalDataRefresh();
  const [rivalQuery, setRivalQuery] = useState("");
  const [rivalCore, setRivalCore] = useState<string[]>([]);
  const [rivalId, setRivalId] = useState("");
  const [rivalState, setRivalState] = useState<RivalSetState>(EMPTY_RIVAL_STATE);
  const [preparedRival,setPreparedRival] = useState<{paste:string;label:string}|null>(null);
  const rivalRequest = useRef(0);
  const selectedTeam = versions.find((version) => version.id === teamId) ?? versions[0] ?? null;
  const workingTeam = selectedTeam;
  const workingTeamKey = useMemo(() => workingTeam ? pasteEvidenceTeamKey(workingTeam) : "", [workingTeam]);
  const selectedRival = resources?.corpus.teams.find((team) => team.id === rivalId) ?? null;
  useEffect(() => {
    let active = true;
    if (!catalogReady || !season) return;
    const formatId = season.formatId;
    const load = async () => {
      setResourceError("");
      try {
        const [response, snapshot] = await Promise.all([
          fetch(`/api/war-room?format=${formatId}`, { cache: "no-store" }),
          loadGlobalShowdownSnapshot(),
        ]);
        const payload = await readJson(response);
        if (!response.ok) throw new Error(apiError(payload, "No pudimos cargar el corpus de War Room."));
        if (!isWarRoomCorpusResponse(payload)) throw new Error("El corpus competitivo llegó en un formato inesperado.");
        if (active) setResources({ corpus: payload, snapshot });
      } catch (caught) {
        if (active) setResourceError(caught instanceof Error ? caught.message : "No pudimos iniciar War Room.");
      }
    };
    void load();
    return () => { active = false; };
  }, [reloadKey, season, catalogReady, dataEpoch]);

  const legality = useMemo(() => mode === "audit" && workingTeam && resources
    ? legalityAudit(workingTeam.pokemon.filter((set) => set.species.trim()), resources.snapshot, workingTeam.format ?? "champions")
    : null, [mode, resources, workingTeam]);

  const matchup = useMemo(() => workingTeam && selectedRival && resources
    ? prepareMatchup(workingTeam.pokemon.filter((set) => set.species.trim()), selectedRival, resources.snapshot, rivalState.teamId === selectedRival.id ? rivalState.sets : null)
    : null, [resources, rivalState.sets, rivalState.teamId, selectedRival, workingTeam]);

  const rivalPaste = selectedRival && rivalState.teamId === selectedRival.id && rivalState.status === "exact" ? rivalState.paste ?? "" : "";
  const matchupReady = Boolean(workingTeam?.format === "champions" && season?.battleFormat === "gen9championsvgc2026regmd" && workingTeam && inspectBattleReadyPaste(workingTeam.paste).ready && rivalPaste && rivalState.sets?.length === 6);
  const canPractice = matchupReady && inspectBattleReadyPaste(rivalPaste).ready;

  function changeTeam(value: string) {
    setTeamId(value);
  }

  async function selectRival(team: WarRoomCorpusTeam) {
    rivalRequest.current += 1;
    const requestId = rivalRequest.current;
    setRivalId(team.id);
    const hasExactSource = Boolean(team.savedPasteId || team.pokepasteUrl);
    setRivalState({ teamId: team.id, status: hasExactSource ? "loading" : "preview", sets: null, error: "" });
    if (!hasExactSource || !resources) return;
    try {
      const response = team.savedPasteId
        ? await fetch(`/api/scouting-pastes/${encodeURIComponent(team.savedPasteId)}`, { cache: "no-store" })
        : await fetch("/api/pokepaste-import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: team.pokepasteUrl }),
        });
      const payload = await readJson(response);
      if (!response.ok) throw new Error(apiError(payload, "No pudimos cargar el PokéPaste rival."));
      const paste = team.savedPasteId && payload && typeof payload === "object" && "item" in payload && payload.item && typeof payload.item === "object" && "paste" in payload.item && typeof payload.item.paste === "string"
        ? payload.item.paste
        : payload && typeof payload === "object" && "paste" in payload && typeof payload.paste === "string"
          ? payload.paste
          : "";
      if (!paste) throw new Error("El PokéPaste rival llegó en un formato inesperado.");
      const sets = parseShowdownPaste(paste).map((set) => hydrateSetFromSnapshot(resources.snapshot, set, "champions"));
      if (requestId === rivalRequest.current) setRivalState({ teamId: team.id, status: "exact", sets, paste, error: "" });
    } catch (caught) {
      if (requestId === rivalRequest.current) setRivalState({ teamId: team.id, status: "preview", sets: null, error: caught instanceof Error ? caught.message : "No pudimos cargar el PokéPaste rival." });
    }
  }

  if (!versions.length) {
    return <section className="rounded-[28px] border border-dashed border-white/10 bg-slate-900/35 px-6 py-24 text-center"><Swords className="mx-auto size-10 text-slate-700" /><h1 className="mt-4 text-xl font-black text-white">War Room necesita un Team</h1><p className="mx-auto mt-2 max-w-lg text-xs leading-5 text-slate-600">Guarda una versión en Teams o envía el borrador actual desde Team Builder para auditarlo, preparar matchups y practicar.</p></section>;
  }

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-[28px] border border-white/8 bg-slate-900/45 shadow-[0_32px_90px_rgba(0,0,0,0.25)]">
        <div className="h-px bg-gradient-to-r from-rose-400 via-amber-300 to-cyan-300" />
        <div className="p-5">
          <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
            <div className="max-w-3xl"><div className="flex flex-wrap items-center gap-2"><Swords className="size-5 text-rose-300" /><p className="text-[10px] font-black uppercase tracking-[0.18em] text-rose-200">War Room</p><Badge variant="outline" className="border-cyan-300/15 bg-cyan-300/7 text-[9px] text-cyan-200">Champions {season?.regulation ?? "sin confirmar"}</Badge></div><h1 className="mt-2 text-2xl font-black tracking-tight text-white">Del dato a una decisión de torneo</h1><p className="mt-1 text-xs leading-5 text-slate-500">Audita, prepara y prueba el Team en combate. Cada conclusión declara si proviene del set exacto, del team preview o del corpus.</p></div>
            <div className="min-w-0 xl:w-[420px]"><label className="text-[9px] font-black uppercase tracking-[0.14em] text-slate-600">Team y versión de trabajo</label><Select value={selectedTeam?.id ?? ""} onValueChange={changeTeam}><SelectTrigger className="mt-2 w-full border-white/10 bg-slate-950/70"><SelectValue /></SelectTrigger><SelectContent className="border-white/10 bg-slate-950 text-slate-200">{versions.map((version) => { const storedGroup = groups.find((group) => group.versions.some((entry) => entry.id === version.id)); return <SelectItem key={version.id} value={version.id}>{storedGroup ? `${storedGroup.name} · v${formatVersion(version)}` : `${version.name} · borrador`}</SelectItem>; })}</SelectContent></Select></div>
          </div>
          <div className="mt-5 grid gap-2 border-t border-white/7 pt-5 md:grid-cols-2 xl:grid-cols-3">
            {MODES.map((entry) => {
              const Icon = entry.icon;
              const active = mode === entry.id;
              return <button key={entry.id} type="button" onClick={() => setMode(entry.id)} className={cn("rounded-2xl border p-4 text-left transition", active ? "border-rose-300/25 bg-rose-300/[0.07] shadow-[0_0_28px_rgba(251,113,133,0.05)]" : "border-white/7 bg-slate-950/45 hover:border-white/14 hover:bg-white/[0.035]")}><div className="flex items-center gap-2"><Icon className={cn("size-4", active ? "text-rose-300" : "text-slate-600")} /><strong className={cn("text-xs", active ? "text-white" : "text-slate-400")}>{entry.label}</strong></div><p className="mt-2 text-[10px] leading-4 text-slate-600">{entry.description}</p></button>;
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-[9px] text-slate-600">
            {(["exact-set", "team-preview", "corpus"] as const).map((scope) => <Badge key={scope} variant="outline" className="border-white/8 bg-white/[0.025] text-[8px] text-slate-500">{sourceLabel(scope)}</Badge>)}
            {resources ? <><span className="inline-flex items-center gap-1.5"><Users className="size-3 text-violet-300" />{resources.corpus.tournamentTeamCount ? `${resources.corpus.tournamentTeamCount.toLocaleString("es-MX")} torneo · ` : ""}{resources.corpus.vgcPastesTeamCount.toLocaleString("es-MX")} VGCPastes · {resources.corpus.savedTeamCount.toLocaleString("es-MX")} en Mis pastes</span><a href={resources.corpus.source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-cyan-300 hover:text-cyan-200">Abrir fuente VGCPastes <ExternalLink className="size-3" /></a></> : null}
          </div>
        </div>
      </section>

      {!catalogReady ? <section className="rounded-2xl border border-amber-300/20 p-4 text-xs text-amber-200">{warRoomCatalogMessage(season)}</section> : null}
      {mode === "sparring" && season?.battleFormat !== "gen9championsvgc2026regmd" && !legacyReady ? <section className="rounded-2xl border border-amber-300/20 p-4 text-xs text-amber-200">Sparring necesita un motor y modelo validados para {season?.regulation ?? "la regulación vigente"}.</section> : null}
      {catalogReady && !resources ? (
        <section className="rounded-[24px] border border-white/8 bg-slate-900/40 px-6 py-20 text-center">
          {resourceError ? <><AlertTriangle className="mx-auto size-8 text-rose-300" /><h2 className="mt-3 text-lg font-black text-white">War Room no pudo iniciar</h2><p className="mx-auto mt-2 max-w-lg text-xs leading-5 text-slate-500">{resourceError}</p><Button type="button" variant="outline" onClick={() => setReloadKey((value) => value + 1)} className="mt-5 gap-2 border-cyan-300/18 bg-cyan-300/7 text-cyan-100"><RefreshCw className="size-4" />Reintentar</Button></> : <><Loader2 className="mx-auto size-8 animate-spin text-cyan-300" /><h2 className="mt-3 text-sm font-black text-white">Cruzando regulación, Pokédex y corpus…</h2><p className="mt-1 text-xs text-slate-600">La primera carga puede tardar unos segundos.</p></>}
        </section>
      ) : null}

      {workingTeam && mode === "audit" && season ? (
        <OpenVgcAudit key={season.formatId + ":" + workingTeamKey} team={workingTeam} season={season} />
      ) : null}
      {mode === "audit" && legality ? <LegalityView legality={legality} /> : null}

      {resources && workingTeam ? <div hidden={mode !== "matchup"}><div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)]"><div className="min-w-0 self-start xl:sticky xl:top-4"><RivalPicker teams={resources.corpus.teams} selected={selectedRival} query={rivalQuery} onQueryChange={setRivalQuery} core={rivalCore} onCoreChange={setRivalCore} onSelect={(team) => void selectRival(team)} /></div><div className="min-w-0 space-y-4">
        <div hidden={!selectedRival}><OpenVgcMatchup teamPaste={workingTeam.paste} rivalPaste={rivalPaste} format={season?.battleFormat??""} ready={matchupReady} canPractice={canPractice} own={{name:workingTeam.name,species:workingTeam.pokemon.map(p=>p.species).filter(Boolean),note:"v"+formatVersion(workingTeam)}} rival={selectedRival?{name:selectedRival.playerName||selectedRival.id,species:selectedRival.pokemon,note:[selectedRival.rank,selectedRival.tournament].filter(v=>v&&v!=="-").join(" · ")}:null} onPractice={()=>{if(selectedRival&&canPractice){setPreparedRival({paste:rivalPaste,label:selectedRival.playerName||selectedRival.id});setMode("sparring");}}}/></div>
        {selectedRival ? <details className="rounded-xl border border-white/8 bg-slate-900/30 p-3" open={!matchupReady&&rivalState.status!=="loading"?true:undefined}><summary className="cursor-pointer text-xs font-semibold text-slate-400">Análisis estructural complementario (heurístico, no win rate)</summary><div className="mt-3"><MatchupView result={matchup} rivalState={rivalState}/></div></details> : <MatchupView result={matchup} rivalState={rivalState}/>} 
      </div></div></div> : null}

      {workingTeam && season?.battleFormat === "gen9championsvgc2026regmd" ? <div hidden={mode !== "sparring"}><OpenVgcSparring team={workingTeam} group={groups.find(g=>g.versions.some(v=>v.id===workingTeam.id))??groups.find(g=>g.id===workingTeam.teamId)} snapshot={resources?.snapshot??null} corpusTeams={resources?.corpus.teams ?? []} preparedRival={preparedRival} /></div> : null}
      {legacyReady && resources && workingTeam && mode === "sparring" ? <details className="rounded-xl border border-white/10 p-3"><summary className="cursor-pointer text-xs text-slate-400">Sparring clásico (Showdown)</summary><WarRoomSparring team={workingTeam} corpusTeams={resources.corpus.teams} /></details> : null}
    </div>
  );
}

