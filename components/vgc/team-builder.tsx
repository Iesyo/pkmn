"use client";

import Image from "next/image";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Clipboard, Database, Download, Eraser, FolderOpen, Loader2, Plus, RefreshCw, Save, Shield, Swords, Upload, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { getSpriteUrl, toId } from "@/lib/pokemon-data";
import { parseShowdownPaste } from "@/lib/paste";
import { ShowdownRefreshUnchangedError, getLegalAbilities, hydrateSetFromSnapshot, isItemLegal, isMoveLegal, isSpeciesAvailable, loadShowdownSnapshot, type ShowdownSnapshot } from "@/lib/showdown-data";
import { analyzeTypes } from "@/lib/team-stats";
import { BATTLE_FORMATS, DEFAULT_BATTLE_FORMAT, DEFAULT_BATTLE_MECHANICS, MECHANIC_LABELS, cloneForBuilder, emptyPokemon, formatVersion, getStatRules, isCompleteTeam, parseEvs, serializeShowdownPaste } from "@/lib/team-builder";
import type { TournamentTeamBuilderImport } from "@/lib/tournament-scouting";
import { type BattleMechanic, type PokemonSet, type TeamGroup, type TeamVersion } from "@/lib/types";
import { cn } from "@/lib/utils";
import { browserSessionStorage, readSessionDraft, writeSessionDraft } from "@/lib/session-draft.mjs";
import { TypeBadge } from "./type-badge";
import { PokemonLibraryDialog } from "./pokemon-library-dialog";
import type { DamageCalculatorRivalSession, DamageCalculatorSession } from "./damage-calculator";
import { pokemonLockState, togglePokemonFullLock, type WarRoomOptimizationLocks } from "@/lib/war-room";
import { Lock, Unlock, Pencil, Sparkles, Gauge } from "lucide-react";
import { MetaSpeedTiers } from "./meta-speed-tiers";
import { calculateEffectiveStats, createCalculatorSession } from "@/lib/damage-calculator";

const TeamBuilderOptimizer = lazy(async () => {
  const optimizer = await import("./team-builder-optimizer");
  return { default: optimizer.TeamBuilderOptimizer };
});

const DamageCalculatorView = lazy(async () => {
  const calculator = await import("./damage-calculator");
  return { default: calculator.DamageCalculatorView };
});

type BuilderProps = {
  groups: TeamGroup[];
  initialVersion?: TeamVersion;
  initialImport?: TournamentTeamBuilderImport;
  onTeamCreated: (team: TeamGroup) => void;
  onVersionCreated: (version: TeamVersion) => void;
  onOpenWarRoom: (version: TeamVersion) => void;
};

function importedDraftMessage(initialImport: TournamentTeamBuilderImport) {
  const estimates = initialImport.estimates;
  const estimatedFields = [
    estimates?.nature ? `${estimates.nature} ${estimates.nature === 1 ? "naturaleza" : "naturalezas"}` : "",
    estimates?.statPoints ? `${estimates.statPoints} ${estimates.statPoints === 1 ? "repartición" : "reparticiones"} de Stat Points` : "",
  ].filter(Boolean);
  const estimateNotice = estimatedFields.length
    ? ` Se completaron ${estimatedFields.join(" y ")} con la opción meta de mayor uso; son estimaciones.`
    : "";
  return `${initialImport.sourceLabel} importado como borrador. Revisa el formato y guarda cuando esté listo.${estimateNotice}`;
}

function mechanicsForFormat(format: string): BattleMechanic[] {
  return [...(BATTLE_FORMATS.find((entry) => entry.id === format)?.mechanics ?? [])];
}

function BuilderCoverage({ pokemon, teraEnabled }: { pokemon: PokemonSet[]; teraEnabled: boolean }) {
  const [useTera, setUseTera] = useState(false);
  const ready = pokemon.filter((set) => set.species);
  const analysis = useMemo(() => analyzeTypes(ready, teraEnabled && useTera), [ready, teraEnabled, useTera]);

  return (
    <aside className="rounded-[24px] border border-white/8 bg-[#0b1220]/92 p-4 shadow-[0_24px_80px_rgba(0,0,0,0.32)] xl:sticky xl:top-24">
      <div className="flex items-start justify-between gap-3">
        <div><p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.15em] text-slate-200"><Shield className="size-4 text-cyan-300" />Type coverage</p><p className="mt-1 text-[10px] text-slate-600">Se actualiza con cada cambio</p></div>
        {teraEnabled ? <div className="flex items-center gap-2"><span className="text-[9px] text-slate-500">Tera</span><Switch checked={useTera} onCheckedChange={setUseTera} aria-label="Usar tipos Tera" /></div> : null}
      </div>
      <div className="mt-4 grid grid-cols-6 gap-1.5">
        {analysis.coverage.map((entry) => <div key={entry.type} className="rounded-lg border border-white/6 bg-white/[0.025] p-1 text-center"><TypeBadge type={entry.type} className="w-full px-0.5 text-[7px]">{entry.type.slice(0, 3).toUpperCase()}</TypeBadge><p className={entry.count ? "mt-1 text-[9px] font-black text-emerald-300" : "mt-1 text-[9px] font-black text-slate-700"}>{entry.count}×</p></div>)}
      </div>
      <div className="my-4 h-px bg-white/7" />
      <p className="mb-2 text-[9px] font-black uppercase tracking-[0.13em] text-slate-500">Defensive weaknesses</p>
      <div className="flex flex-wrap gap-1.5">{analysis.defense.filter((entry) => entry.count > 0).map((entry) => <TypeBadge key={entry.type} type={entry.type} className="gap-1 text-[8px]"><span>{entry.type}</span><strong className="text-rose-300">{entry.count}↓</strong>{entry.resistances ? <span className="text-emerald-300">{entry.resistances}↑</span> : null}</TypeBadge>)}</div>
      <p className="mb-2 mt-4 text-[9px] font-black uppercase tracking-[0.13em] text-slate-500">Resistances & immunities</p>
      <div className="flex flex-wrap gap-1.5">{analysis.resistances.map((entry) => <TypeBadge key={entry.type} type={entry.type} className="text-[8px]">{entry.type} {entry.count}↑</TypeBadge>)}{analysis.immunities.map((entry) => <TypeBadge key={entry.type} type={entry.type} className="text-[8px]">{entry.type} {entry.count}◎</TypeBadge>)}</div>
      <p className="mb-2 mt-4 text-[9px] font-black uppercase tracking-[0.13em] text-slate-500">Blind spots</p>
      <div className="flex flex-wrap gap-1.5">{analysis.blindSpots.map((type) => <TypeBadge key={type} type={type} className="text-[8px]">{type}</TypeBadge>)}</div>
    </aside>
  );
}

function SlotCard({ pokemon, selected, onClick, onClear, lockState, onToggleLock }: { pokemon: PokemonSet; selected: boolean; onClick: () => void; onClear: () => void; lockState: "none" | "partial" | "full"; onToggleLock: () => void }) {
  return (
    <div className={cn("relative h-56 min-w-0 overflow-hidden rounded-2xl border transition", selected ? "border-cyan-300/55 bg-cyan-300/8 shadow-[0_0_24px_rgba(103,232,249,0.10)]" : "border-white/8 bg-[#0c1424] hover:border-white/16")}>
      <button type="button" onClick={onClick} aria-pressed={selected} aria-label={pokemon.species ? `Editar ${pokemon.species}` : `Elegir Pokémon para el slot ${pokemon.slot}`} className="flex h-full w-full min-w-0 flex-col p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-300/60">
        <span className="absolute left-2 top-2 z-10 flex size-5 items-center justify-center rounded-full border border-white/8 bg-slate-900/90 text-[9px] font-black text-slate-500">{pokemon.slot}</span>
        {pokemon.species ? (
          <>
            <div className="flex h-16 shrink-0 items-center justify-center"><Image src={getSpriteUrl(pokemon.species)} alt={pokemon.species} width={72} height={72} unoptimized className="size-16 object-contain" /></div>
            <div className="min-w-0">
              <p className="w-full min-w-0 truncate text-xs font-black text-white">{pokemon.species}</p>
              <p className="mt-0.5 truncate text-[9px] font-semibold text-amber-200/90">{pokemon.item || "Sin objeto"}</p>
              <div className="mt-0.5 flex h-4 min-w-0 flex-nowrap gap-1 overflow-hidden">{pokemon.types.map((type) => <TypeBadge key={type} type={type} className="shrink-0 px-1.5 py-0 text-[7px]">{type}</TypeBadge>)}</div>
              <p className="mt-1 truncate text-[9px] font-semibold text-fuchsia-300/85">{pokemon.nature || "Sin naturaleza"}</p>
              <p className="mt-0.5 truncate text-[9px] font-semibold text-emerald-300/80">{pokemon.ability || "Sin habilidad"}</p>
              <div className="mt-1.5 space-y-0.5 pb-2">
                {pokemon.moves.map((move, moveIndex) => <p key={`${pokemon.id}-move-${moveIndex}`} className="flex min-w-0 items-center gap-1 text-[8px] leading-[11px] text-slate-500"><span className="shrink-0 text-slate-700">•</span><span className={cn("truncate", move.name ? "text-slate-400" : "text-slate-700")}>{move.name || "Movimiento"}</span></p>)}
              </div>
            </div>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center text-center"><Plus className="size-8 text-slate-700" /><p className="mt-2 text-xs font-black text-slate-500">Elegir Pokémon</p><p className="mt-1 text-[9px] text-slate-700">Slot {pokemon.slot}</p></div>
        )}
      </button>
      {pokemon.species ? <button type="button" onClick={onToggleLock} aria-pressed={lockState === "partial" ? "mixed" : lockState === "full"} aria-label={`${lockState === "full" ? "Liberar" : "Bloquear"} identidad y set de ${pokemon.species}`} title={lockState === "full" ? "Liberar Pokémon completo" : lockState === "partial" ? "Bloqueo parcial · proteger Pokémon completo" : "Bloquear Pokémon completo"} className={cn("absolute right-10 top-2 z-20 flex size-6 items-center justify-center rounded-full border border-white/8 bg-slate-900/90", lockState === "full" ? "text-cyan-300" : lockState === "partial" ? "text-amber-300" : "text-slate-500")}>{lockState === "none" ? <Unlock className="size-3.5" /> : <Lock className="size-3.5" />}</button> : null}
      {pokemon.species ? <button type="button" onClick={onClear} title={`Quitar ${pokemon.species}`} aria-label={`Quitar ${pokemon.species} del Team`} className="absolute right-2 top-2 z-20 flex size-6 items-center justify-center rounded-full border border-white/8 bg-slate-900/90 text-slate-500 transition hover:border-rose-300/25 hover:bg-rose-300/10 hover:text-rose-300"><X className="size-3.5" /></button> : null}
    </div>
  );
}

function downloadShowdownPaste(paste: string, requestedName: string) {
  const baseName = requestedName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "battle-lab-team";
  const blob = new Blob([`${paste.trimEnd()}\n`], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${baseName}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function PasteDialog({ mode, paste, downloadName = "", onImport }: { mode: "import" | "export"; paste: string; downloadName?: string; onImport?: (paste: string) => void }) {
  const [value, setValue] = useState(paste);
  const [copied, setCopied] = useState(false);
  const action = mode === "import" ? (
    <Button onClick={() => onImport?.(value)} className="w-full gap-2 bg-cyan-300 text-slate-950 hover:bg-cyan-200"><Download className="size-4" />Cargar equipo</Button>
  ) : (
    <>
      <Button onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); }} className="w-full gap-2 bg-cyan-300 text-slate-950 hover:bg-cyan-200">{copied ? <Check className="size-4" /> : <Clipboard className="size-4" />}{copied ? "Copiado" : "Copiar paste"}</Button>
      <Button variant="outline" onClick={() => downloadShowdownPaste(value, downloadName)} className="w-full gap-2 border-cyan-300/20 bg-cyan-300/5 text-cyan-100 hover:bg-cyan-300/10"><Download className="size-4" />Descargar .txt</Button>
    </>
  );
  return (
    <Dialog onOpenChange={(open) => { if (open) { setValue(paste); setCopied(false); } }}>
      <DialogTrigger asChild><Button variant="outline" className="gap-2 rounded-full border-white/10 bg-white/4">{mode === "import" ? <Download className="size-4" /> : <Upload className="size-4" />}{mode === "import" ? "Importar" : "Exportar"}</Button></DialogTrigger>
      <DialogContent className="grid h-[88vh] max-h-[40rem] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden border-white/10 bg-slate-950 text-slate-100 sm:h-[38rem] sm:max-w-2xl">
        <DialogHeader className="pr-8 text-left"><DialogTitle>{mode === "import" ? "Importar Showdown paste" : "Exportar a Showdown"}</DialogTitle><DialogDescription className="text-slate-500">{mode === "import" ? "Pega seis sets completos o una URL de PokéPaste para cargarlos en el Builder." : "Copia el paste o descarga el .txt que Battle Lab puede leer desde Drive."}</DialogDescription></DialogHeader>
        <div className="min-h-0"><Textarea value={value} onChange={(event) => setValue(event.target.value)} readOnly={mode === "export"} className="field-sizing-fixed h-full min-h-0 resize-none overflow-y-auto rounded-2xl border-white/10 bg-black/35 font-mono text-[11px] leading-5 scrollbar-thin" /></div>
        <div className={cn("grid grid-cols-1 gap-2 border-t border-white/8 pt-4", mode === "export" ? "sm:grid-cols-3" : "sm:grid-cols-2")}>{action}<DialogClose asChild><Button variant="outline" className="w-full border-white/10 bg-white/4 text-slate-300 hover:bg-white/8 hover:text-white">Cerrar</Button></DialogClose></div>
      </DialogContent>
    </Dialog>
  );
}

function MyTeamsDialog({ groups, onLoad }: { groups: TeamGroup[]; onLoad: (versionId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [teamId, setTeamId] = useState("");
  const [versionId, setVersionId] = useState("");
  const savedGroups = groups
    .map((group) => ({ ...group, versions: group.versions.filter((version) => !version.demo) }))
    .filter((group) => group.versions.length > 0);
  const selectedTeam = savedGroups.find((group) => group.id === teamId) ?? savedGroups[0];
  const selectedVersion = selectedTeam?.versions.find((version) => version.id === versionId) ?? selectedTeam?.versions[0];

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      const team = savedGroups.find((group) => group.id === teamId) ?? savedGroups[0];
      const version = team?.versions.find((entry) => entry.id === versionId) ?? team?.versions[0];
      setTeamId(team?.id ?? "");
      setVersionId(version?.id ?? "");
    }
    setOpen(nextOpen);
  }

  function selectTeam(nextTeamId: string) {
    const team = savedGroups.find((group) => group.id === nextTeamId);
    setTeamId(nextTeamId);
    setVersionId(team?.versions[0]?.id ?? "");
  }

  function loadSelection() {
    if (!selectedVersion) return;
    onLoad(selectedVersion.id);
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild><Button variant="outline" className="gap-2 rounded-full border-cyan-300/15 bg-cyan-300/5 text-cyan-100"><FolderOpen className="size-4" />My Teams</Button></DialogTrigger>
      <DialogContent className="max-h-[88vh] overflow-hidden border-white/10 bg-slate-950 text-slate-100 sm:max-w-2xl">
        <DialogHeader><DialogTitle>My Teams</DialogTitle><DialogDescription className="text-slate-500">Elige primero el Team y luego la versión exacta que quieres abrir. Al guardar, el original permanecerá intacto.</DialogDescription></DialogHeader>
        {savedGroups.length ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">Equipo</Label>
                <Select value={selectedTeam?.id ?? ""} onValueChange={selectTeam}>
                  <SelectTrigger className="w-full border-white/10 bg-white/4"><SelectValue placeholder="Seleccionar Team" /></SelectTrigger>
                  <SelectContent className="border-white/10 bg-slate-950 text-slate-200">
                    {savedGroups.map((group) => <SelectItem key={group.id} value={group.id}>{group.name} · {group.versions.length} {group.versions.length === 1 ? "versión" : "versiones"}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">Versión</Label>
                <Select value={selectedVersion?.id ?? ""} onValueChange={setVersionId} disabled={!selectedTeam}>
                  <SelectTrigger className="w-full border-white/10 bg-white/4"><SelectValue placeholder="Seleccionar versión" /></SelectTrigger>
                  <SelectContent className="border-white/10 bg-slate-950 text-slate-200">
                    {selectedTeam?.versions.map((version) => <SelectItem key={version.id} value={version.id}>v{formatVersion(version)} · {BATTLE_FORMATS.find((entry) => entry.id === version.format)?.label ?? version.format}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {selectedVersion ? (
              <div className="rounded-2xl border border-white/8 bg-white/[0.025] p-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <div className="grid shrink-0 grid-cols-6 gap-1">{selectedVersion.pokemon.map((set) => <Image key={set.id} src={getSpriteUrl(set.species)} alt={set.species} width={38} height={38} unoptimized className="size-9 object-contain" />)}</div>
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-black text-white">{selectedVersion.name}</p><p className="mt-1 text-[10px] text-slate-500">{BATTLE_FORMATS.find((entry) => entry.id === selectedVersion.format)?.label ?? selectedVersion.format}</p></div>
                  <Badge variant="outline" className="w-fit shrink-0 border-cyan-300/20 bg-cyan-300/5 text-cyan-200">v{formatVersion(selectedVersion)}</Badge>
                </div>
                <Button type="button" onClick={loadSelection} className="mt-4 w-full gap-2 bg-cyan-300 font-black text-slate-950 hover:bg-cyan-200"><FolderOpen className="size-4" />Cargar versión</Button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-5 py-10 text-center"><FolderOpen className="mx-auto size-6 text-slate-600" /><p className="mt-3 text-sm font-bold text-slate-300">Todavía no hay Teams guardados.</p><p className="mt-1 text-xs text-slate-600">Completa el equipo actual y usa Guardar en Teams.</p></div>
        )}
      </DialogContent>
    </Dialog>
  );
}

type BuilderSessionDraft = {
  teamName: string;
  sourceTeamId: string;
  format: string;
  mechanics: BattleMechanic[];
  pokemon: PokemonSet[];
  selectedSlot: number;
  slotRevisions: number[];
  calculatorSessions: Record<string, DamageCalculatorSession>;
  sharedRival: DamageCalculatorRivalSession | null;
  builderMode?: "edit" | "optimize";
  optimizationLocks?: WarRoomOptimizationLocks;
};
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
function isPokemonDraft(value: unknown): value is PokemonSet {
  return isRecord(value) && typeof value.id === "string" && typeof value.slot === "number"
    && ["species","nickname","item","ability","evs","nature"].every(key => typeof value[key] === "string")
    && typeof value.level === "number" && Array.isArray(value.types) && Array.isArray(value.moves)
    && value.moves.length === 4 && value.moves.every(move => isRecord(move) && typeof move.name === "string")
    && isRecord(value.performance);
}
function isCalculatorPokemon(value: unknown) {
  return isRecord(value) && isPokemonDraft(value.set) && isRecord(value.boosts)
    && typeof value.hpPercent === "number";
}
function isCalculatorSession(value: unknown) {
  return isRecord(value) && isCalculatorPokemon(value.left) && isCalculatorPokemon(value.right)
    && isRecord(value.field) && isRecord(value.field.left) && isRecord(value.field.right)
    && (value.opponentSetSelectionId === null || typeof value.opponentSetSelectionId === "string");
}
function isOptimizationLocks(value: unknown): value is WarRoomOptimizationLocks {
  return isRecord(value) && Object.values(value).every(lock => isRecord(lock)
    && ["identity", "item", "ability", "nature", "statPoints"].every(key => typeof lock[key] === "boolean")
    && Array.isArray(lock.moves) && lock.moves.length === 4 && lock.moves.every(move => typeof move === "boolean"));
}
function isBuilderSessionDraft(value: unknown): value is BuilderSessionDraft {
  return isRecord(value) && typeof value.teamName === "string" && typeof value.sourceTeamId === "string"
    && typeof value.format === "string" && BATTLE_FORMATS.some(entry => entry.id === value.format)
    && Array.isArray(value.mechanics) && value.mechanics.every(m => ["tera","dynamax","mega","zmove"].includes(m))
    && Array.isArray(value.pokemon) && value.pokemon.length === 6 && value.pokemon.every(isPokemonDraft)
    && typeof value.selectedSlot === "number" && Number.isInteger(value.selectedSlot) && value.selectedSlot >= 0 && value.selectedSlot < 6
    && Array.isArray(value.slotRevisions) && value.slotRevisions.length === 6 && value.slotRevisions.every(n => Number.isSafeInteger(n) && n >= 0)
    && (value.builderMode === undefined || value.builderMode === "edit" || value.builderMode === "optimize")
    && (value.optimizationLocks === undefined || isOptimizationLocks(value.optimizationLocks))
    && isRecord(value.calculatorSessions) && Object.values(value.calculatorSessions).every(isCalculatorSession)
    && (value.sharedRival === null || (isRecord(value.sharedRival) && isCalculatorPokemon(value.sharedRival.right)
      && (value.sharedRival.opponentSetSelectionId === null || typeof value.sharedRival.opponentSetSelectionId === "string")));
}

export function TeamBuilder({ groups, initialVersion, initialImport, onTeamCreated, onVersionCreated, onOpenWarRoom }: BuilderProps) {
  const [initialImportState] = useState(() => {
    if (!initialImport) return null;
    try {
      return { pokemon: cloneForBuilder(parseShowdownPaste(initialImport.paste)), error: "" };
    } catch (caught) {
      return {
        pokemon: Array.from({ length: 6 }, (_, index) => emptyPokemon(index + 1)),
        error: caught instanceof Error ? caught.message : "No pudimos importar el PokéPaste.",
      };
    }
  });
  const [teamName, setTeamName] = useState(initialImport?.suggestedName ?? (initialVersion?.demo ? `${initialVersion.name} Copy` : initialVersion?.name ?? ""));
  const [sourceTeamId, setSourceTeamId] = useState(initialImport ? "" : initialVersion?.demo ? "" : initialVersion?.teamId ?? "");
  const [format, setFormat] = useState(initialImport ? DEFAULT_BATTLE_FORMAT : initialVersion?.format ?? DEFAULT_BATTLE_FORMAT);
  const [mechanics, setMechanics] = useState<BattleMechanic[]>(initialImport ? [...DEFAULT_BATTLE_MECHANICS] : initialVersion?.mechanics ?? [...DEFAULT_BATTLE_MECHANICS]);
  const [pokemon, setPokemon] = useState<PokemonSet[]>(initialImportState?.pokemon ?? (initialVersion ? cloneForBuilder(initialVersion.pokemon) : Array.from({ length: 6 }, (_, index) => emptyPokemon(index + 1))));
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [builderMode, setBuilderMode] = useState<"edit" | "optimize">("edit");
  const [sidePanel, setSidePanel] = useState<"speed" | "coverage">("speed");
  const [optimizerStarted, setOptimizerStarted] = useState(false);
  const [optimizerEpoch, setOptimizerEpoch] = useState(0);
  const [optimizationLocks, setOptimizationLocks] = useState<WarRoomOptimizationLocks>({});
  const [slotRevisions, setSlotRevisions] = useState(() => Array.from({ length: 6 }, () => 0));
  const [dex, setDex] = useState<ShowdownSnapshot | null>(null);
  const [dexError, setDexError] = useState("");
  const [refreshingDex, setRefreshingDex] = useState(false);
  const [calculatorSessions, setCalculatorSessions] = useState<Record<string, DamageCalculatorSession>>({});
  const [sharedRival, setSharedRival] = useState<DamageCalculatorRivalSession | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(initialImport && !initialImportState?.error ? importedDraftMessage(initialImport) : "");
  const [error, setError] = useState(initialImportState?.error ?? "");
  const [draftReady, setDraftReady] = useState(false);
  const [draftStorageOk, setDraftStorageOk] = useState(true);
  const restoreAttempted = useRef(false);
  // Explicit imports and version selection intentionally start a new draft.
  // Only an ordinary page reload restores the last draft in this browser tab.
  useEffect(() => {
    if (restoreAttempted.current) return;
    restoreAttempted.current = true;
    if (!initialImport && !initialVersion) {
      const draft = readSessionDraft(browserSessionStorage(), "builder", isBuilderSessionDraft);
      if (draft) {
        setTeamName(draft.teamName);
        setSourceTeamId(draft.sourceTeamId);
        setFormat(draft.format);
        setMechanics(draft.mechanics);
        setPokemon(draft.pokemon);
        setSelectedSlot(draft.selectedSlot);
        setSlotRevisions(draft.slotRevisions);
        setCalculatorSessions(draft.calculatorSessions);
        setSharedRival(draft.sharedRival);
        setBuilderMode(draft.builderMode ?? "edit");
        setOptimizerStarted(draft.builderMode === "optimize");
        setOptimizationLocks(draft.optimizationLocks ?? {});
        if (draft.teamName || draft.pokemon.some(set => set.species)) setMessage("Borrador recuperado de esta pestaña. Guardar en Teams sigue siendo manual.");
      }
    }
    setDraftReady(true);
  }, [initialImport, initialVersion]);
  // Persist the committed UI state synchronously after React updates, without
  // relying on a background timer or an unreliable unload event.
  useLayoutEffect(() => {
    if (!draftReady) return;
    const draft: BuilderSessionDraft = { teamName, sourceTeamId, format, mechanics, pokemon, selectedSlot, slotRevisions, calculatorSessions, sharedRival, builderMode, optimizationLocks };
    setDraftStorageOk(writeSessionDraft(browserSessionStorage(), "builder", draft));
  }, [draftReady, teamName, sourceTeamId, format, mechanics, pokemon, selectedSlot, slotRevisions, calculatorSessions, sharedRival, builderMode, optimizationLocks]);
  const selected = pokemon[selectedSlot];
  const calculatorSessionKey = `${selected.id}:${format}:${slotRevisions[selectedSlot]}`;
  // Same saved slot and shared opponent as DamageCalculatorView. Calculate
  // once for both consumers, including before the calculator is mounted.
  const defaultCalculatorSession = useMemo(() => createCalculatorSession(selected), [selected]);
  const baseCalculatorSession = calculatorSessions[calculatorSessionKey] ?? defaultCalculatorSession;
  const calculatorSession = useMemo(() => sharedRival ? { ...baseCalculatorSession, ...sharedRival } : baseCalculatorSession, [baseCalculatorSession, sharedRival]);
  const { left: calculatorLeft, right: calculatorRight, field: calculatorField } = calculatorSession;
  const calculatorStatsEnabled = draftReady && Boolean(dex) && (builderMode === "edit" || sidePanel === "speed");
  const calculatorEffectiveStats = useMemo(
    () => calculatorStatsEnabled
      ? calculateEffectiveStats(format, calculatorLeft, calculatorRight, calculatorField)
      : { left: null, right: null },
    [calculatorStatsEnabled, format, calculatorLeft, calculatorRight, calculatorField],
  );
  const storedVersions = groups.filter((team) => !team.versions[0]?.demo).flatMap((team) => team.versions);
  const paste = useMemo(() => serializeShowdownPaste(pokemon, mechanics), [pokemon, mechanics]);
  const complete = isCompleteTeam(pokemon);
  const optimizerTeam = useMemo<TeamVersion>(() => ({
    id: "builder-optimizer-draft",
    teamId: sourceTeamId,
    name: teamName.trim() || "Borrador de Team Builder",
    version: initialVersion?.version ?? 0,
    minorVersion: initialVersion?.minorVersion,
    format, mechanics, paste, createdAt: initialVersion?.createdAt ?? "",
    pokemon, matches: [], games: 0, wins: 0, leads: [],
  }), [sourceTeamId, teamName, initialVersion, format, mechanics, paste, pokemon]);

  function toggleFullLock(set: PokemonSet) {
    if (!set.species) return;
    setOptimizationLocks(current => {
      const next = togglePokemonFullLock(current[set.id]);
      if (next.identity) return { ...current, [set.id]: next };
      const remaining = { ...current };
      delete remaining[set.id];
      return remaining;
    });
  }

  function resetOptimizer(slotId?: string) {
    setOptimizerEpoch(current => current + 1);
    setOptimizationLocks(current => {
      if (!slotId) return {};
      const next = { ...current };
      delete next[slotId];
      return next;
    });
  }

  // Apply only to the real Builder draft. Invalidate affected calculator sessions
  // so an old left-side set cannot overwrite an accepted recommendation.
  function applyOptimizedPokemon(nextPokemon: PokemonSet[]) {
    const changed = new Set(pokemon.filter((set, index) => nextPokemon[index] !== set).map(set => set.id));
    if (!changed.size) return;
    setPokemon(nextPokemon);
    setCalculatorSessions(current => Object.fromEntries(Object.entries(current).filter(([key]) => ![...changed].some(id => key.startsWith(`${id}:`)))));
    setSlotRevisions(current => current.map((revision, index) => changed.has(pokemon[index].id) ? revision + 1 : revision));
    setMessage("");
  }

  useEffect(() => {
    let active = true;
    loadShowdownSnapshot()
      .then((snapshot) => {
        if (!active) return;
        setDex(snapshot);
        setPokemon((current) => current.map((set) => hydrateSetFromSnapshot(snapshot, set, format)));
      })
      .catch((caught) => { if (active) setDexError(caught instanceof Error ? caught.message : "No pudimos cargar la Pokédex."); });
    return () => { active = false; };
  }, [format]);

  function loadVersion(versionId: string) {
    const version = storedVersions.find((entry) => entry.id === versionId);
    if (!version) return;
    resetOptimizer();
    const nextPokemon = cloneForBuilder(version.pokemon);
    setTeamName(version.name); setSourceTeamId(version.teamId); setFormat(version.format ?? DEFAULT_BATTLE_FORMAT); setMechanics(version.mechanics ?? mechanicsForFormat(version.format ?? DEFAULT_BATTLE_FORMAT)); setPokemon(dex ? nextPokemon.map((set) => hydrateSetFromSnapshot(dex, set, version.format ?? DEFAULT_BATTLE_FORMAT)) : nextPokemon); setSelectedSlot(0); setCalculatorSessions({}); setSharedRival(null); setSlotRevisions((current) => current.map((revision) => revision + 1)); setError(""); setMessage(`Cargado ${version.name} v${formatVersion(version)}. Los cambios crearán una versión nueva.`);
  }

  function resetBuilder() {
    resetOptimizer(); setBuilderMode("edit");
    setTeamName(""); setSourceTeamId(""); setFormat(DEFAULT_BATTLE_FORMAT); setMechanics([...DEFAULT_BATTLE_MECHANICS]); setPokemon(Array.from({ length: 6 }, (_, index) => emptyPokemon(index + 1))); setSelectedSlot(0); setCalculatorSessions({}); setSharedRival(null); setSlotRevisions((current) => current.map((revision) => revision + 1)); setMessage(""); setError("");
  }

  function clearSlot(index: number) {
    const slotId = pokemon[index]?.id;
    if (!slotId) return;
    resetOptimizer(slotId);
    setPokemon((current) => current.map((set, currentIndex) => currentIndex === index ? emptyPokemon(set.slot) : set));
    setCalculatorSessions((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${slotId}:`))));
    setSlotRevisions((current) => current.map((revision, currentIndex) => currentIndex === index ? revision + 1 : revision));
    setSelectedSlot(index);
    setMessage("Pokémon eliminado del Team. El slot quedó libre.");
    setError("");
  }

  function loadPokemonFromLibrary(librarySet: PokemonSet, label: string) {
    const slot = pokemon[selectedSlot];
    if (!slot) return;
    resetOptimizer(slot.id);
    const nextSet: PokemonSet = {
      ...librarySet,
      id: slot.id,
      slot: slot.slot,
      mechanics: { ...librarySet.mechanics },
      moves: Array.from({ length: 4 }, (_, moveIndex) => librarySet.moves[moveIndex] ? { ...librarySet.moves[moveIndex], usage: 0 } : { name: "", type: null, damaging: false, usage: 0 }),
      types: [...librarySet.types],
      performance: { games: 0, wins: 0, leadGames: 0, leadWins: 0, selectionRate: 0 },
    };
    const hydrated = dex ? hydrateSetFromSnapshot(dex, nextSet, format) : nextSet;
    setPokemon((current) => current.map((set, index) => index === selectedSlot ? hydrated : set));
    setCalculatorSessions((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${slot.id}:`))));
    setSlotRevisions((current) => current.map((revision, index) => index === selectedSlot ? revision + 1 : revision));
    setMessage(`${label} cargado en el slot ${slot.slot}. Puedes editarlo normalmente; al guardar se reutilizará la versión si ya existe o se creará una nueva si cambió el set.`);
    setError("");
  }

  async function importPaste(value: string) {
    setError("");
    try {
      const input = value.trim();
      let pasteToImport = value;
      let importedFromUrl = false;

      if (/^https?:\/\//i.test(input)) {
        const response = await fetch("/api/pokepaste-import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: input }),
        });
        const payload = (await response.json()) as { paste?: string; error?: string };
        if (!response.ok || !payload.paste) {
          throw new Error(payload.error || "No pudimos importar ese PokéPaste.");
        }
        pasteToImport = payload.paste;
        importedFromUrl = true;
      }

      const imported = cloneForBuilder(parseShowdownPaste(pasteToImport));
      resetOptimizer();
      setPokemon(dex ? imported.map((set) => hydrateSetFromSnapshot(dex, set, format)) : imported);
      setSelectedSlot(0); setCalculatorSessions({}); setSharedRival(null); setSlotRevisions((current) => current.map((revision) => revision + 1)); setMessage(importedFromUrl ? "PokéPaste importado desde URL. Revisa el formato y guarda cuando esté listo." : "Paste importado. Revisa el formato y guarda cuando esté listo.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "No pudimos importar el paste."); }
  }

  function changeFormat(nextFormat: string) {
    resetOptimizer();
    const previousRules = getStatRules(format);
    const nextRules = getStatRules(nextFormat);
    setFormat(nextFormat); setCalculatorSessions({}); setSharedRival(null);
    if (nextFormat !== "custom") setMechanics(mechanicsForFormat(nextFormat));
    if (previousRules.totalMax !== nextRules.totalMax) {
      setPokemon((current) => current.map((set) => ({ ...set, evs: "" })));
      setMessage(`La escala cambió a ${nextRules.label}; reiniciamos la distribución para evitar valores incompatibles.`);
    }
  }

  async function refreshDatabases() {
    setRefreshingDex(true); setDexError(""); setMessage("");
    try {
      const snapshot = await loadShowdownSnapshot({ fresh: true });
      setDex(snapshot); setPokemon((current) => current.map((set) => hydrateSetFromSnapshot(snapshot, set, format)));
      setMessage(`Bases actualizadas: ${Object.keys(snapshot.species).length.toLocaleString("es-MX")} Pokémon, ${Object.keys(snapshot.moves).length.toLocaleString("es-MX")} movimientos y ${Object.keys(snapshot.items ?? {}).length.toLocaleString("es-MX")} objetos · ${snapshot.metadata.captured}.`);
    } catch (caught) {
      if (caught instanceof ShowdownRefreshUnchangedError) setMessage(caught.message);
      else setDexError(caught instanceof Error ? caught.message : "No pudimos actualizar las bases de datos.");
    }
    finally { setRefreshingDex(false); }
  }

  async function saveTeam() {
    setError(""); setMessage("");
    if (teamName.trim().length < 2) { setError("Ponle un nombre al Team."); return; }
    if (!complete) { setError("Completa los seis Pokémon y sus cuatro movimientos."); return; }
    if (!dex) { setError("Espera a que termine de cargar la Pokédex de Showdown."); return; }
    const statRules = getStatRules(format);
    if (pokemon.some((set) => Object.values(parseEvs(set.evs)).reduce((sum, value) => sum + value, 0) > statRules.totalMax)) { setError(`Revisa ${statRules.label}: algún Pokémon supera el máximo de ${statRules.totalMax}.`); return; }
    if (pokemon.some((set) => Object.values(parseEvs(set.evs)).some((value) => value > statRules.perStatMax))) { setError(`Revisa ${statRules.label}: ningún stat puede superar ${statRules.perStatMax}.`); return; }
    const unavailable = pokemon.find((set) => !isSpeciesAvailable(dex, set.species, format));
    if (unavailable) { setError(`${unavailable.species} no está disponible en ${BATTLE_FORMATS.find((entry) => entry.id === format)?.label ?? format}.`); return; }
    const invalidAbility = pokemon.find((set) => set.ability && !getLegalAbilities(dex, set.species, format).includes(set.ability));
    if (invalidAbility) { setError(`${invalidAbility.ability} no es una habilidad válida de ${invalidAbility.species}.`); return; }
    const invalidItem = pokemon.find((set) => !isItemLegal(dex, set.item, format));
    if (invalidItem) { setError(`${invalidItem.item} no está disponible en ${BATTLE_FORMATS.find((entry) => entry.id === format)?.label ?? format}.`); return; }
    const invalidMove = pokemon.flatMap((set) => set.moves.map((move) => ({ set, move }))).find(({ set, move }) => move.name && !isMoveLegal(dex, set.species, move.name, format));
    if (invalidMove) { setError(`${invalidMove.move.name} no está disponible para ${invalidMove.set.species} en este formato.`); return; }
    const duplicatedMoves = pokemon.find((set) => {
      const moveIds = set.moves.map((move) => toId(move.name)).filter(Boolean);
      return new Set(moveIds).size !== moveIds.length;
    });
    if (duplicatedMoves) { setError(`${duplicatedMoves.species} tiene movimientos repetidos.`); return; }
    setSaving(true);
    try {
      const response = await fetch(sourceTeamId ? `/api/teams/${sourceTeamId}/versions` : "/api/teams", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: teamName, paste, format, mechanics, builderSets: pokemon.map((set) => ({ types: set.types, moves: set.moves, mechanics: set.mechanics })) }) });
      const payload = (await response.json()) as { team?: TeamGroup; version?: TeamVersion; error?: string };
      if (!response.ok) throw new Error(payload.error || "No pudimos guardar el Team.");
      if (payload.team) { onTeamCreated(payload.team); const created = payload.team.versions[0]; setSourceTeamId(payload.team.id); setMessage(`Guardado como ${payload.team.name} v${formatVersion(created)}.`); }
      if (payload.version) { onVersionCreated(payload.version); setMessage(`Nueva versión guardada: v${formatVersion(payload.version)}.`); }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "No pudimos guardar el Team."); }
    finally { setSaving(false); }
  }

  function openWarRoom() {
    setError("");
    setMessage("");
    if (!pokemon.some((set) => set.species.trim())) {
      setError("Agrega al menos un Pokémon antes de enviar el borrador a War Room.");
      return;
    }
    onOpenWarRoom({
      id: `builder-war-room-${Date.now()}`,
      teamId: sourceTeamId,
      name: teamName.trim() || "Borrador de Team Builder",
      version: initialVersion?.version ?? 0,
      minorVersion: initialVersion?.minorVersion,
      format,
      mechanics: [...mechanics],
      paste,
      createdAt: new Date().toISOString(),
      pokemon: cloneForBuilder(pokemon),
      matches: [],
      games: 0,
      wins: 0,
      leads: [],
    });
  }

  return (
    <section className="space-y-4">
      <div className="rounded-[24px] border border-white/8 bg-slate-900/45 p-4 shadow-[0_24px_80px_rgba(0,0,0,0.24)]">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid flex-1 gap-3 sm:grid-cols-[minmax(220px,1fr)_300px]">
            <div className="grid gap-1.5"><Label htmlFor="builder-name" className="text-[10px] uppercase tracking-[0.14em] text-slate-500">Nombre del Team</Label><Input id="builder-name" value={teamName} onChange={(event) => setTeamName(event.target.value)} disabled={Boolean(sourceTeamId)} placeholder="Ej. Aurora Protocol" className="border-white/10 bg-black/20" /></div>
            <div className="grid gap-1.5"><Label className="text-[10px] uppercase tracking-[0.14em] text-slate-500">Formato</Label><Select value={format} onValueChange={changeFormat}><SelectTrigger className="w-full border-white/10 bg-black/20"><SelectValue /></SelectTrigger><SelectContent>{BATTLE_FORMATS.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.label}</SelectItem>)}</SelectContent></Select></div>
          </div>
          <div className="flex flex-wrap gap-2"><MyTeamsDialog groups={groups} onLoad={loadVersion} /><PokemonLibraryDialog format={format} onLoad={loadPokemonFromLibrary} /><PasteDialog mode="import" paste="" onImport={importPaste} /><PasteDialog mode="export" paste={paste} downloadName={teamName} /><Button variant="outline" onClick={openWarRoom} className="gap-2 rounded-full border-violet-300/15 bg-violet-300/5 text-violet-100"><Swords className="size-4" />Enviar a War Room</Button><Button variant="outline" onClick={resetBuilder} className="gap-2 rounded-full border-rose-300/15 bg-rose-300/5 text-rose-200"><Eraser className="size-4" />Nuevo</Button><Button onClick={saveTeam} disabled={saving} className="gap-2 rounded-full bg-cyan-300 px-5 font-black text-slate-950 hover:bg-cyan-200">{saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}{sourceTeamId ? "Guardar versión" : "Guardar en Teams"}</Button></div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-[9px] font-black uppercase tracking-[0.14em] text-slate-600">Mecánicas</span>{(["tera", "dynamax", "mega", "zmove"] as BattleMechanic[]).map((mechanic) => <label key={mechanic} className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px]", mechanics.includes(mechanic) ? "border-cyan-300/20 bg-cyan-300/8 text-cyan-100" : "border-white/7 bg-white/3 text-slate-600", format !== "custom" && "pointer-events-none opacity-75")}><Checkbox checked={mechanics.includes(mechanic)} disabled={format !== "custom"} onCheckedChange={(checked) => setMechanics((current) => checked ? [...new Set([...current, mechanic])] : current.filter((entry) => entry !== mechanic))} />{MECHANIC_LABELS[mechanic]}</label>)}<div className="ml-auto flex flex-wrap items-center gap-2"><div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-white/10 bg-slate-950/60 p-0.5" role="group" aria-label="Modo de Team Builder"><button type="button" title="Editar" aria-label="Editar" aria-pressed={builderMode === "edit"} onClick={() => setBuilderMode("edit")} className={cn("flex size-6 items-center justify-center rounded-md transition focus-visible:outline focus-visible:outline-cyan-300", builderMode === "edit" ? "bg-cyan-300/15 text-cyan-200" : "text-slate-500 hover:text-slate-200")}><Pencil className="size-3.5" /></button><button type="button" title="Optimizar" aria-label="Optimizar" aria-pressed={builderMode === "optimize"} onClick={() => { setOptimizerStarted(true); setBuilderMode("optimize"); }} className={cn("flex size-6 items-center justify-center rounded-md transition focus-visible:outline focus-visible:outline-cyan-300", builderMode === "optimize" ? "bg-cyan-300/15 text-cyan-200" : "text-slate-500 hover:text-slate-200")}><Sparkles className="size-3.5" /></button></div><span className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[9px]", dex ? "bg-emerald-300/7 text-emerald-300" : "bg-white/4 text-slate-500")}>{dex ? <Database className="size-3" /> : <Loader2 className="size-3 animate-spin" />}{dex ? `Showdown · ${dex.metadata.captured}` : "Cargando Pokédex"}</span><Button type="button" variant="ghost" size="sm" onClick={refreshDatabases} disabled={refreshingDex} className="h-7 gap-1.5 rounded-full border border-white/8 bg-white/3 px-2.5 text-[9px] text-slate-400 hover:bg-cyan-300/8 hover:text-cyan-100">{refreshingDex ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}Actualizar bases</Button></div></div>
        {draftReady ? <p className="mt-2 text-[10px] text-slate-400">{draftStorageOk ? "Borrador protegido en esta pestaña · no crea versiones automáticamente" : "No se pudo guardar el borrador local; guarda el equipo antes de recargar."}</p> : null}
        {message ? <p className="mt-3 rounded-xl border border-emerald-300/15 bg-emerald-300/5 px-3 py-2 text-xs text-emerald-200">{message}</p> : null}{error ? <p role="alert" className="mt-3 rounded-xl border border-rose-300/20 bg-rose-300/8 px-3 py-2 text-xs text-rose-200">{error}</p> : null}{dexError ? <p role="alert" className="mt-3 flex items-center gap-2 rounded-xl border border-rose-300/20 bg-rose-300/8 px-3 py-2 text-xs text-rose-200"><AlertTriangle className="size-4" />{dexError}</p> : null}
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[270px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-2 xl:sticky xl:top-24">
          <div role="group" aria-label="Panel lateral" className="flex justify-end gap-1">
            <button type="button" title="Speed Tiers" aria-label="Speed Tiers" aria-pressed={sidePanel === "speed"} onClick={() => setSidePanel("speed")} className={cn("rounded-md p-1.5", sidePanel === "speed" ? "bg-cyan-300/15 text-cyan-200" : "text-slate-500")}><Gauge className="size-3.5" /></button>
            <button type="button" title="Type Coverage" aria-label="Type Coverage" aria-pressed={sidePanel === "coverage"} onClick={() => setSidePanel("coverage")} className={cn("rounded-md p-1.5", sidePanel === "coverage" ? "bg-cyan-300/15 text-cyan-200" : "text-slate-500")}><Shield className="size-3.5" /></button>
          </div>
          <MetaSpeedTiers draft={calculatorLeft} speed={calculatorEffectiveStats.left?.spe ?? null} trickRoom={Boolean(calculatorField.trickRoom)} format={format} enabled={sidePanel === "speed"} />
          {sidePanel === "coverage" ? <BuilderCoverage pokemon={pokemon} teraEnabled={mechanics.includes("tera")} /> : null}
        </div>
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 2xl:grid-cols-6">{pokemon.map((set, index) => <SlotCard key={set.id} pokemon={set} selected={index === selectedSlot} onClick={() => setSelectedSlot(index)} onClear={() => clearSlot(index)} lockState={pokemonLockState(optimizationLocks[set.id])} onToggleLock={() => toggleFullLock(set)} />)}</div>
          {builderMode === "edit" ? <div className="overflow-hidden rounded-[26px] border border-white/8 bg-[#0b1220]/92 shadow-[0_28px_90px_rgba(0,0,0,0.30)]">
            <div data-team-calculator className="min-h-[44rem]">
              {dex && draftReady ? (
                <Suspense fallback={<div role="status" className="flex h-full items-center justify-center gap-2 p-6 text-sm text-cyan-200"><Loader2 className="size-4 animate-spin" />Cargando calculadora…</div>}>
                  <DamageCalculatorView
                    key={calculatorSessionKey}
                    source={selected}
                    format={format}
                    dex={dex}
                    mechanics={mechanics}
                    session={calculatorSessions[calculatorSessionKey]}
                    defaultSession={defaultCalculatorSession}
                    rivalSession={sharedRival}
                    effectiveStats={calculatorEffectiveStats}
                    onSessionChange={(nextSession) => {
                      setCalculatorSessions((current) => ({ ...current, [calculatorSessionKey]: nextSession }));
                      setSharedRival({
                        right: nextSession.right,
                        opponentSetSelectionId: nextSession.opponentSetSelectionId,
                      });
                      const next = { ...nextSession.left.set, id: selected.id, slot: selected.slot };
                      if (serializeShowdownPaste([selected], mechanics) !== serializeShowdownPaste([next], mechanics)) {
                        if (toId(selected.species) !== toId(next.species)) resetOptimizer(selected.id);
                        else setOptimizerEpoch(current => current + 1);
                      }
                      setPokemon((current) => current.map((set, index) => index === selectedSlot ? { ...nextSession.left.set, id: set.id, slot: set.slot } : set));
                      setMessage("");
                    }}
                  />
                </Suspense>
              ) : (
                <div role="status" className="flex h-full items-center justify-center gap-2 p-6 text-sm text-cyan-200"><Loader2 className="size-4 animate-spin" />Cargando calculadora…</div>
              )}
            </div>
          </div> : null}
          {optimizerStarted && draftReady ? <Suspense fallback={<p role="status" className="text-xs text-slate-400">Cargando optimizador…</p>}>
            <TeamBuilderOptimizer key={optimizerEpoch} team={optimizerTeam} snapshot={dex} enabled={builderMode === "optimize"} optimizationLocks={optimizationLocks} setOptimizationLocks={setOptimizationLocks} onPokemonChange={applyOptimizedPokemon} />
          </Suspense> : null}
        </div>
      </div>
    </section>
  );
}
