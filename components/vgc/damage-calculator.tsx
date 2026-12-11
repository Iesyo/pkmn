"use client";

import Image from "next/image";
import { useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Crosshair, ShieldCheck, Sparkles, Swords, Zap } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  calculateEffectiveStats,
  calculateMoves,
  createCalculatorSession,
  getMegaForm,
  getSpeedOrder,
  type DamageFieldState,
  type DamageGender,
  type DamageOutcome,
  type DamagePokemonDraft,
  type DamageSideConditions,
  type DamageStat,
  type DamageStatus,
  type DamageTerrain,
  type DamageWeather,
  type EffectiveStatValues,
  type EffectiveStatsPair,
} from "@/lib/damage-calculator";
import { getSpriteUrl, toId } from "@/lib/pokemon-data";
import {
  formatMoveAccuracy,
  getAbilityData,
  getLegalAbilities,
  getLegalItems,
  getLegalMoves,
  getMoveData,
  getSpecies,
  getSpeciesOptions,
  moveFromSnapshot,
  type ShowdownSnapshot,
} from "@/lib/showdown-data";
import { NATURES, normalizeTeraType } from "@/lib/team-builder";
import { POKEMON_TYPES, type BattleMechanic, type PokemonSet } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { OpponentMetaPreset } from "@/lib/opponent-meta-presets";
import { OpponentMetaSetSelect } from "./opponent-meta-set-select";
import { PokemonLibraryVersionSelect } from "./pokemon-library-dialog";
import { PokemonStatEditor, type BoostableStat } from "./pokemon-stat-editor";
import { TypeBadge } from "./type-badge";

export type DamageCalculatorSession = {
  left: DamagePokemonDraft;
  right: DamagePokemonDraft;
  field: DamageFieldState;
  opponentSetSelectionId: string | null;
};

export type DamageCalculatorRivalSession = Pick<DamageCalculatorSession, "right" | "opponentSetSelectionId">;

type DamageCalculatorProps = {
  source: PokemonSet;
  format: string;
  dex: ShowdownSnapshot;
  mechanics: BattleMechanic[];
  session?: DamageCalculatorSession;
  defaultSession?: DamageCalculatorSession;
  rivalSession?: DamageCalculatorRivalSession | null;
  onSessionChange?: (session: DamageCalculatorSession) => void;
  effectiveStats?: EffectiveStatsPair;
};

const STATUS_OPTIONS: Array<{ value: DamageStatus; label: string }> = [
  { value: "", label: "Saludable" },
  { value: "brn", label: "Quemado" },
  { value: "par", label: "Paralizado" },
  { value: "psn", label: "Envenenado" },
  { value: "tox", label: "Tóxico" },
  { value: "slp", label: "Dormido" },
  { value: "frz", label: "Congelado" },
];

const GENDER_OPTIONS: Array<{ value: DamageGender | "auto"; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "M", label: "Macho" },
  { value: "F", label: "Hembra" },
  { value: "N", label: "Sin género" },
];

const BOOST_STAT_KEYS: Record<BoostableStat, DamageStat> = {
  Atk: "atk",
  Def: "def",
  SpA: "spa",
  SpD: "spd",
  Spe: "spe",
};

type DamageSideBooleanKey = Exclude<keyof DamageSideConditions, "switching">;
type AdvancedFieldToggleKey = "magicRoom" | "wonderRoom" | "auraBreak" | "fairyAura" | "darkAura";

const FIELD_SIDE_TOGGLES: Array<[DamageSideBooleanKey, string]> = [
  ["reflect", "Reflect"],
  ["lightScreen", "Light Screen"],
  ["auroraVeil", "Aurora Veil"],
  ["tailwind", "Tailwind"],
  ["helpingHand", "Helping Hand"],
  ["friendGuard", "Friend Guard"],
  ["protected", "Protect"],
];

const ADVANCED_SIDE_TOGGLES: Array<[DamageSideBooleanKey, string]> = [
  ["charge", "Charge"],
  ["flowerGift", "Flower Gift aliado"],
  ["battery", "Battery aliado"],
  ["powerSpot", "Power Spot aliado"],
  ["steelySpirit", "Steely Spirit aliado"],
  ["swordOfRuin", "Sword of Ruin aliado"],
  ["beadsOfRuin", "Beads of Ruin aliado"],
  ["tabletsOfRuin", "Tablets of Ruin aliado"],
  ["vesselOfRuin", "Vessel of Ruin aliado"],
  ["powerTrick", "Power Trick"],
];

const ADVANCED_FIELD_TOGGLES: Array<[AdvancedFieldToggleKey, string]> = [
  ["magicRoom", "Magic Room"],
  ["wonderRoom", "Wonder Room"],
  ["fairyAura", "Fairy Aura"],
  ["darkAura", "Dark Aura"],
  ["auraBreak", "Aura Break"],
];

const ABILITY_ON_ABILITIES = new Set([
  "Analytic",
  "Dauntless Shield",
  "Electromorphosis",
  "Flash Fire",
  "Intimidate",
  "Intrepid Sword",
  "Minus",
  "Plus",
  "Slow Start",
  "Stakeout",
  "Teraform Zero",
  "Unburden",
]);

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function CalculatorPokemonPanel({
  side,
  draft,
  onChange,
  format,
  dex,
  mechanics,
  outcomes,
  opponentReady,
  effectiveStats,
  tailwind,
  showGender,
  autoLoadMetaOnMount,
  selectedOpponentSetId,
}: {
  side: "left" | "right";
  draft: DamagePokemonDraft;
  onChange: (next: DamagePokemonDraft, opponentSetSelectionId?: string | null) => void;
  format: string;
  dex: ShowdownSnapshot;
  mechanics: BattleMechanic[];
  outcomes: DamageOutcome[];
  opponentReady: boolean;
  effectiveStats: EffectiveStatValues | null;
  tailwind: boolean;
  showGender: boolean;
  autoLoadMetaOnMount: boolean;
  selectedOpponentSetId: string | null;
}) {
  const set = draft.set;
  const manualMetaEditCountRef = useRef(0);
  const speciesOptions = useMemo(() => getSpeciesOptions(dex, format), [dex, format]);
  const selectedSpecies = getSpecies(dex, set.species, format);
  const megaForm = mechanics.includes("mega") ? getMegaForm(set) : null;
  const megaActive = Boolean(megaForm && draft.megaActive);
  const battleSpeciesName = megaActive ? megaForm! : set.species;
  const battleSpecies = getSpecies(dex, battleSpeciesName, format) ?? selectedSpecies;
  const displayTypes = megaActive ? battleSpecies?.types ?? set.types : set.types;
  const legalMoves = useMemo(() => getLegalMoves(dex, set.species, format), [dex, set.species, format]);
  const legalItems = useMemo(() => getLegalItems(dex, format), [dex, format]);
  const legalAbilities = megaActive ? getLegalAbilities(dex, battleSpeciesName, format) : getLegalAbilities(dex, set.species, format);
  const displayedAbility = megaActive ? legalAbilities[0] ?? set.ability : set.ability;
  const abilityInfo = getAbilityData(dex, displayedAbility, format);
  const showAbilityOn = ABILITY_ON_ABILITIES.has(displayedAbility);
  const showAlliesFainted = displayedAbility === "Supreme Overlord";
  const showAdvancedPokemonState = showGender || showAbilityOn || showAlliesFainted;

  function updateSet(
    next: PokemonSet,
    origin: "manual" | "species" | "meta" | "library" = "manual",
    setSelectionId?: string,
  ) {
    if (side === "right") {
      if (origin === "species") {
        manualMetaEditCountRef.current = 0;
      } else if (origin === "manual" || origin === "library") {
        manualMetaEditCountRef.current += 1;
      }
    }
    const nextMegaForm = mechanics.includes("mega") ? getMegaForm(next) : null;
    const abilityChanged = next.ability !== set.ability;
    const nextSelectionId = side !== "right"
      ? undefined
      : origin === "meta" || origin === "library"
        ? setSelectionId ?? null
        : null;
    onChange({
      ...draft,
      set: next,
      megaActive: draft.megaActive && Boolean(nextMegaForm),
      abilityOn: abilityChanged ? false : Boolean(draft.abilityOn),
      alliesFainted: abilityChanged && next.ability !== "Supreme Overlord" ? 0 : draft.alliesFainted ?? 0,
    }, nextSelectionId);
  }

  function chooseSpecies(value: string | null) {
    const nextSpecies = value ? getSpecies(dex, value, format) : null;
    if (!nextSpecies) return;
    updateSet({
      ...set,
      species: nextSpecies.name,
      nickname: nextSpecies.name,
      types: nextSpecies.types,
      ability: getLegalAbilities(dex, nextSpecies.name, format)[0] ?? "",
      item: "",
      nature: set.nature || "Serious",
      evs: "",
      moves: Array.from({ length: 4 }, () => ({ name: "", type: null, damaging: false, usage: 0 })),
    }, "species");
  }

  function chooseLibraryVersion(librarySet: PokemonSet, setSelectionId?: string) {
    updateSet({
      ...librarySet,
      id: set.id,
      slot: set.slot,
      mechanics: { ...librarySet.mechanics },
      moves: Array.from({ length: 4 }, (_, moveIndex) => librarySet.moves[moveIndex]
        ? { ...librarySet.moves[moveIndex], usage: 0 }
        : { name: "", type: null, damaging: false, usage: 0 }),
      types: [...librarySet.types],
      performance: set.performance,
    }, setSelectionId ? "library" : "manual", setSelectionId);
  }

  function chooseMove(index: number, value: string | null) {
    const nextMove = value
      ? moveFromSnapshot(dex, value, format)
      : { name: "", type: null, damaging: false, usage: 0 } as PokemonSet["moves"][number];
    updateSet({
      ...set,
      moves: set.moves.map((move, moveIndex) => moveIndex === index ? nextMove : move),
    });
  }

  function chooseOpponentMetaPreset(preset: OpponentMetaPreset, automatic: boolean) {
    if (side !== "right" || (automatic && manualMetaEditCountRef.current > 0)) return;
    const canonicalItem = legalItems.find((item) => toId(item) === toId(preset.item));
    const canonicalAbility = getLegalAbilities(dex, set.species, format)
      .find((ability) => toId(ability) === toId(preset.ability));
    const canonicalNature = NATURES.find((nature) => toId(nature) === toId(preset.nature));
    const canonicalMoves = preset.moves.map((move) => legalMoves.find((legalMove) => toId(legalMove) === toId(move)));
    if (!canonicalItem || !canonicalAbility || !canonicalNature || canonicalMoves.some((move) => !move)) return;

    updateSet({
      ...set,
      item: canonicalItem,
      ability: canonicalAbility,
      nature: canonicalNature,
      evs: preset.evs,
      moves: canonicalMoves.map((move) => moveFromSnapshot(dex, move!, format)),
    }, "meta", `meta:${preset.id}`);
  }

  return (
    <section className="min-w-0 rounded-[24px] border border-white/8 bg-[#0b1220]/95 p-4 shadow-[0_24px_70px_rgba(0,0,0,0.26)]">
      <div className="flex items-center justify-between gap-3 border-b border-white/7 pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-12 shrink-0 items-center justify-center">
            {set.species ? <Image src={getSpriteUrl(battleSpeciesName)} alt={battleSpeciesName} width={56} height={56} unoptimized className="size-12 object-contain" /> : <div aria-hidden="true" className="size-10 rounded-xl border border-dashed border-white/8 bg-white/[0.02]" />}
          </div>
          <div className="min-w-0">
            <p className="text-[9px] font-black uppercase tracking-[0.15em] text-cyan-300/75">{side === "left" ? "Tu Pokémon" : "Rival"}</p>
            <h3 className="truncate text-base font-black text-white">{battleSpeciesName || "Selecciona un Pokémon"}</h3>
            <div className="mt-1 flex min-h-4 gap-1">{displayTypes.map((type) => <TypeBadge key={type} type={type} className="text-[7px]">{type}</TypeBadge>)}</div>
          </div>
        </div>
        <Badge variant="outline" className="border-white/10 bg-white/3 text-slate-400">{format === "champions" ? "Champions" : format.toUpperCase()}</Badge>
      </div>

      <div className="mt-4 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 content-start gap-2">
            <Label>Pokémon</Label>
            <Combobox items={speciesOptions} value={set.species || null} onValueChange={chooseSpecies}>
              <ComboboxInput placeholder="Buscar especie..." className="w-full min-w-0 border-white/10 bg-white/4" />
              <ComboboxContent className="border-white/10 bg-slate-950"><ComboboxEmpty>No disponible en este formato.</ComboboxEmpty><ComboboxList>{(name: string) => <ComboboxItem key={name} value={name}>{name}</ComboboxItem>}</ComboboxList></ComboboxContent>
            </Combobox>
          </div>
          {side === "right" && format === "champions" ? (
            <OpponentMetaSetSelect
              species={set.species}
              format={format}
              selectedSetId={selectedOpponentSetId}
              autoLoadOnMount={autoLoadMetaOnMount}
              onLoadMeta={chooseOpponentMetaPreset}
              onLoadLibrary={chooseLibraryVersion}
            />
          ) : (
            <PokemonLibraryVersionSelect species={set.species} format={format} onLoad={(librarySet) => chooseLibraryVersion(librarySet)} />
          )}
        </div>

        <div className="grid gap-2"><Label>Objeto</Label><Combobox items={legalItems} value={set.item || null} onValueChange={(value) => updateSet({ ...set, item: value ?? "" })}><ComboboxInput placeholder="Buscar objeto..." className="w-full border-white/10 bg-white/4" showClear /><ComboboxContent className="border-white/10 bg-slate-950"><ComboboxEmpty>No disponible.</ComboboxEmpty><ComboboxList>{(item: string) => <ComboboxItem key={item} value={item}>{item}</ComboboxItem>}</ComboboxList></ComboboxContent></Combobox></div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid content-start gap-2"><Label>Habilidad</Label><Select value={displayedAbility || "none"} disabled={megaActive} onValueChange={(value) => updateSet({ ...set, ability: value === "none" ? "" : value })}><SelectTrigger title={abilityInfo?.desc || abilityInfo?.shortDesc || undefined} className="w-full border-white/10 bg-white/4"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Sin definir</SelectItem>{legalAbilities.map((ability) => <SelectItem key={ability} value={ability}>{ability}</SelectItem>)}</SelectContent></Select>{abilityInfo?.shortDesc ? <p title={abilityInfo.desc || abilityInfo.shortDesc} className="line-clamp-2 text-[9px] leading-4 text-slate-500">{abilityInfo.shortDesc}</p> : null}</div>
          <div className="grid content-start gap-2"><Label>Naturaleza</Label><Select value={set.nature || "Serious"} onValueChange={(value) => updateSet({ ...set, nature: value })}><SelectTrigger className="w-full border-white/10 bg-white/4"><SelectValue /></SelectTrigger><SelectContent>{NATURES.map((nature) => <SelectItem key={nature} value={nature}>{nature}</SelectItem>)}</SelectContent></Select></div>
        </div>

        {mechanics.includes("tera") || mechanics.includes("dynamax") ? (
          <div className="grid gap-3 rounded-2xl border border-white/7 bg-black/15 p-3 sm:grid-cols-2">
            {mechanics.includes("tera") ? <div className="grid gap-2"><Label>Tipo Tera</Label><Select value={set.teraType ?? "none"} onValueChange={(value) => updateSet({ ...set, teraType: normalizeTeraType(value === "none" ? "" : value) })}><SelectTrigger className="w-full border-white/10 bg-white/4"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Sin definir</SelectItem>{POKEMON_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent></Select></div> : null}
            {mechanics.includes("dynamax") ? <div className="grid gap-2"><Label>Dynamax Level</Label><Input type="number" min={0} max={10} value={set.mechanics?.dynamaxLevel ?? 10} onChange={(event) => updateSet({ ...set, mechanics: { ...set.mechanics, dynamaxLevel: clamp(Number(event.target.value) || 0, 0, 10) } })} className="border-white/10 bg-white/4" /><ToggleCard label="Forma Gigantamax" checked={set.mechanics?.gigantamax ?? false} onChange={(checked) => updateSet({ ...set, mechanics: { ...set.mechanics, gigantamax: checked } })} /></div> : null}
          </div>
        ) : null}

        <div className="relative">
          <PokemonStatEditor
            pokemon={set}
            format={format}
            baseStats={battleSpecies?.baseStats ?? null}
            battleAbility={displayedAbility}
            fireType={displayTypes.some(type => type.toLowerCase() === "fire")}
            onChange={updateSet}
            boosts={{
              Atk: draft.boosts.atk,
              Def: draft.boosts.def,
              SpA: draft.boosts.spa,
              SpD: draft.boosts.spd,
              Spe: draft.boosts.spe,
            }}
            effectiveStats={effectiveStats}
            tailwind={tailwind}
            stableHeight
            onBoostChange={(stat, value) => {
              const damageStat = BOOST_STAT_KEYS[stat];
              onChange({ ...draft, boosts: { ...draft.boosts, [damageStat]: value } });
            }}
          />
          {megaForm ? (
            <label className={cn("absolute bottom-3 right-3 flex h-8 items-center gap-2 rounded-lg border px-2.5 text-[9px] font-black uppercase tracking-[0.08em] shadow-sm", megaActive ? "border-fuchsia-300/30 bg-fuchsia-300/10 text-fuchsia-100" : "border-white/8 bg-slate-950/90 text-slate-500")}>
              <span>Mega</span>
              <Switch checked={megaActive} onCheckedChange={(checked) => onChange({ ...draft, megaActive: checked })} aria-label={`Mega Evolución de ${set.species}`} />
            </label>
          ) : null}
        </div>

        <div>
          <div className="flex items-center justify-between gap-3"><Label>Movimientos</Label><span className="text-[9px] text-slate-600">Datos Showdown + resultados en vivo</span></div>
          <div className="mt-2 space-y-2">
            {set.moves.map((move, index) => {
              const selectedElsewhere = new Set(set.moves.filter((_, moveIndex) => moveIndex !== index).map((entry) => toId(entry.name)).filter(Boolean));
              const options = legalMoves.filter((name) => !selectedElsewhere.has(toId(name)));
              const outcome = outcomes.find((entry) => toId(entry.move) === toId(move.name));
              const technical = getMoveData(dex, move.name, format);
              const technicalLine = technical && move.name
                ? [
                    technical.category,
                    `${technical.basePower ?? 0} BP`,
                    `${formatMoveAccuracy(technical.accuracy)} Acc`,
                    `${technical.pp ?? 0} PP`,
                    technical.priority ? `${technical.priority > 0 ? "+" : ""}${technical.priority} Pri` : "",
                  ].filter(Boolean).join(" · ")
                : "";
              return <div key={index} className="rounded-xl border border-white/5 bg-white/[0.015] p-1.5"><div className="grid grid-cols-[minmax(0,1fr)_62px_88px] gap-2"><Combobox items={options} value={move.name || null} onValueChange={(value) => chooseMove(index, value)}><ComboboxInput title={technical?.desc || technical?.shortDesc || undefined} placeholder={`Movimiento ${index + 1}`} className="w-full border-white/10 bg-white/4" showClear /><ComboboxContent className="border-white/10 bg-slate-950"><ComboboxEmpty>No disponible o repetido.</ComboboxEmpty><ComboboxList>{(name: string) => <ComboboxItem key={name} value={name}>{name}</ComboboxItem>}</ComboboxList></ComboboxContent></Combobox><div className="flex items-center justify-center rounded-lg border border-white/7 bg-white/[0.025]">{move.type ? <TypeBadge type={move.type} className="text-[7px]">{move.type.slice(0, 3)}</TypeBadge> : <span className="text-[8px] text-slate-600">Status</span>}</div><InlineDamageRange move={move} outcome={outcome} ready={opponentReady} /></div>{technicalLine ? <div title={technical?.desc || technical?.shortDesc || undefined} className="mt-1 grid gap-0.5 px-1"><p className="font-mono text-[10px] leading-4 text-cyan-100/85">{technicalLine}</p>{technical?.shortDesc ? <p className="line-clamp-1 text-[10px] leading-4 text-slate-400">{technical.shortDesc}</p> : null}</div> : null}</div>;
            })}
          </div>
        </div>

        <div>
          <Label>Estado</Label>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Select value={draft.status || "healthy"} onValueChange={(value) => onChange({ ...draft, status: value === "healthy" ? "" : value as DamageStatus })}><SelectTrigger className="w-full border-white/10 bg-white/4"><SelectValue /></SelectTrigger><SelectContent>{STATUS_OPTIONS.map((option) => <SelectItem key={option.value || "healthy"} value={option.value || "healthy"}>{option.label}</SelectItem>)}</SelectContent></Select>
            <ToggleCard label="Crítico" checked={draft.critical} onChange={(checked) => onChange({ ...draft, critical: checked })} />
            <div className="grid gap-2"><Label>Nivel</Label><Input type="number" min={1} max={100} disabled={format === "champions"} value={format === "champions" ? 50 : set.level} onChange={(event) => updateSet({ ...set, level: clamp(Number(event.target.value) || 50, 1, 100) })} className="border-white/10 bg-white/4" /></div>
            <div className="grid gap-2"><Label>HP actual</Label><div className="relative"><Input type="number" min={1} max={100} value={draft.hpPercent} onChange={(event) => onChange({ ...draft, hpPercent: clamp(Number(event.target.value) || 1, 1, 100) })} className="border-white/10 bg-white/4 pr-8" /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">%</span></div></div>
            {set.teraType ? <ToggleCard label={`Tera ${set.teraType}`} checked={draft.teraActive} onChange={(checked) => onChange({ ...draft, teraActive: checked })} /> : null}
            {mechanics.includes("dynamax") ? <ToggleCard label="Dynamax" checked={draft.dynamaxActive} onChange={(checked) => onChange({ ...draft, dynamaxActive: checked })} /> : null}
            {mechanics.includes("zmove") ? <ToggleCard label="Z-Move" checked={draft.zMoveActive} onChange={(checked) => onChange({ ...draft, zMoveActive: checked })} /> : null}
          </div>
          {showAdvancedPokemonState ? (
            <details className="mt-3 rounded-xl border border-white/7 bg-white/[0.02] px-3 py-2">
              <summary className="cursor-pointer select-none text-[9px] font-black uppercase tracking-[0.1em] text-slate-500">Estado avanzado</summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {showGender ? (
                  <div className="grid gap-1.5"><Label>Género</Label><Select value={draft.gender || "auto"} onValueChange={(value) => onChange({ ...draft, gender: value === "auto" ? "" : value as DamageGender })}><SelectTrigger className="w-full border-white/8 bg-black/20"><SelectValue /></SelectTrigger><SelectContent>{GENDER_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select></div>
                ) : null}
                {showAbilityOn ? <ToggleCard label="Habilidad activada" checked={Boolean(draft.abilityOn)} onChange={(abilityOn) => onChange({ ...draft, abilityOn })} /> : null}
                {showAlliesFainted ? <div className="grid gap-1.5"><Label>Aliados caídos</Label><Input type="number" min={0} max={5} value={draft.alliesFainted ?? 0} onChange={(event) => onChange({ ...draft, alliesFainted: clamp(Number(event.target.value) || 0, 0, 5) })} className="border-white/8 bg-black/20" /></div> : null}
              </div>
            </details>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function InlineDamageRange({ move, outcome, ready }: { move: PokemonSet["moves"][number]; outcome?: DamageOutcome; ready: boolean }) {
  const isStatus = Boolean(move.name) && !move.damaging;
  const label = !move.name
    ? "—"
    : isStatus
      ? "Estado"
      : !ready
        ? "—"
        : outcome?.error
          ? "N/D"
          : outcome
            ? `${outcome.minPercent}–${outcome.maxPercent}%`
            : "—";

  return (
    <div
      aria-label={move.name ? `Daño de ${move.name}: ${label}` : "Daño no disponible"}
      className={cn(
        "flex min-w-0 items-center justify-center rounded-lg border px-1 text-center text-[9px] font-black tabular-nums",
        isStatus ? "border-white/7 bg-white/[0.025] text-slate-500" : outcome?.error ? "border-rose-300/15 bg-rose-300/5 text-rose-300" : "border-cyan-300/12 bg-cyan-300/5 text-cyan-200",
      )}
    >
      {label}
    </div>
  );
}

function ToggleCard({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className={cn("flex min-h-10 items-center justify-between gap-2 rounded-xl border px-2.5 text-[9px] font-bold", checked ? "border-cyan-300/25 bg-cyan-300/8 text-cyan-100" : "border-white/7 bg-white/3 text-slate-500")}><span>{label}</span><Switch checked={checked} onCheckedChange={onChange} /></label>;
}

function SpeedComparisonCard({
  leftName,
  rightName,
  leftSpeed,
  rightSpeed,
  trickRoom,
}: {
  leftName: string;
  rightName: string;
  leftSpeed: number | null;
  rightSpeed: number | null;
  trickRoom: boolean;
}) {
  const ready = leftSpeed !== null && rightSpeed !== null;
  const order = ready ? getSpeedOrder(leftSpeed, rightSpeed, trickRoom) : null;
  const leftWins = order === "left";
  const rightWins = order === "right";
  const tie = order === "tie";
  const ariaLabel = !ready
    ? "Orden por Speed: selecciona ambos Pokémon"
    : tie
      ? `Orden por Speed: ${leftName} y ${rightName}, Speed tie en ${leftSpeed}`
      : `Orden por Speed: ${leftName} ${leftSpeed}, ${rightName} ${rightSpeed}. ${leftWins ? leftName : rightName} gana el orden${trickRoom ? " con Trick Room" : ""}`;

  return (
    <div
      aria-label={ariaLabel}
      className={cn(
        "my-4 rounded-2xl border p-3 text-center",
        trickRoom ? "border-violet-300/20 bg-violet-300/[0.06]" : "border-amber-300/15 bg-amber-300/[0.045]",
      )}
    >
      <div className="flex items-center justify-center gap-1.5 text-[9px] font-black uppercase tracking-[0.12em] text-slate-400">
        <Zap className={cn("size-3.5", trickRoom ? "text-violet-300" : "text-amber-300")} />
        Orden por Speed
      </div>
      <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <p className={cn("text-lg font-black tabular-nums", tie ? "text-amber-200" : leftWins ? "text-cyan-200" : "text-slate-500")}>{leftSpeed ?? "—"}</p>
        <div className={cn("flex size-7 items-center justify-center rounded-full border text-[9px] font-black", trickRoom ? "border-violet-300/20 bg-violet-300/10 text-violet-200" : "border-white/8 bg-black/20 text-slate-600")}>{tie ? "=" : "VS"}</div>
        <p className={cn("text-lg font-black tabular-nums", tie ? "text-amber-200" : rightWins ? "text-cyan-200" : "text-slate-500")}>{rightSpeed ?? "—"}</p>
      </div>
    </div>
  );
}

function FieldSideSection({
  label,
  value,
  onChange,
  onSwitchingChange,
}: {
  label: string;
  value: DamageSideConditions;
  onChange: (key: DamageSideBooleanKey, checked: boolean) => void;
  onSwitchingChange: (value: DamageSideConditions["switching"]) => void;
}) {
  return (
    <div className="mt-3">
      <p className="text-[9px] font-black uppercase tracking-[0.12em] text-slate-500">{label}</p>
      <div className="mt-2 grid gap-1.5">
        {FIELD_SIDE_TOGGLES.map(([key, toggleLabel]) => <ToggleCard key={key} label={toggleLabel} checked={Boolean(value[key])} onChange={(checked) => onChange(key, checked)} />)}
      </div>
      <details className="mt-2 rounded-xl border border-white/6 bg-black/10 px-2.5 py-2">
        <summary className="cursor-pointer select-none text-[8px] font-black uppercase tracking-[0.1em] text-slate-600">Efectos avanzados</summary>
        <div className="mt-2 grid gap-1.5">
          {ADVANCED_SIDE_TOGGLES.map(([key, toggleLabel]) => <ToggleCard key={key} label={toggleLabel} checked={Boolean(value[key])} onChange={(checked) => onChange(key, checked)} />)}
          <div className="grid gap-1.5"><Label>Cambio</Label><Select value={value.switching || "none"} onValueChange={(next) => onSwitchingChange(next === "none" ? "" : next as DamageSideConditions["switching"])}><SelectTrigger className="w-full border-white/8 bg-black/20"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Ninguno</SelectItem><SelectItem value="in">Entrando</SelectItem><SelectItem value="out">Saliendo</SelectItem></SelectContent></Select></div>
        </div>
      </details>
    </div>
  );
}

function FieldPanel({
  value,
  onChange,
  leftName,
  rightName,
  leftSpeed,
  rightSpeed,
}: {
  value: DamageFieldState;
  onChange: (next: DamageFieldState) => void;
  leftName: string;
  rightName: string;
  leftSpeed: number | null;
  rightSpeed: number | null;
}) {
  function updateSide(side: "left" | "right", key: DamageSideBooleanKey, checked: boolean) {
    onChange({ ...value, [side]: { ...value[side], [key]: checked } });
  }

  function updateSwitching(side: "left" | "right", switching: DamageSideConditions["switching"]) {
    onChange({ ...value, [side]: { ...value[side], switching } });
  }

  return (
    <section className="rounded-[24px] border border-cyan-300/10 bg-cyan-300/[0.035] p-3 xl:sticky xl:top-4">
      <div className="text-center"><Zap className="mx-auto size-5 text-amber-300" /><p className="mt-2 text-[10px] font-black uppercase tracking-[0.16em] text-slate-300">Campo</p><p className="mt-1 text-[9px] text-slate-600">Condiciones compartidas</p></div>
      <div className="mt-4 space-y-3">
        <div className="grid gap-1.5"><Label>Combate</Label><Select value={value.gameType} onValueChange={(gameType) => onChange({ ...value, gameType: gameType as DamageFieldState["gameType"] })}><SelectTrigger className="w-full border-white/8 bg-black/20"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Doubles">Dobles · VGC</SelectItem><SelectItem value="Singles">Individual</SelectItem></SelectContent></Select></div>
        <div className="grid gap-1.5"><Label>Clima</Label><Select value={value.weather || "none"} onValueChange={(weather) => onChange({ ...value, weather: weather === "none" ? "" : weather as DamageWeather })}><SelectTrigger className="w-full border-white/8 bg-black/20"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Ninguno</SelectItem><SelectItem value="Sun">Sol</SelectItem><SelectItem value="Rain">Lluvia</SelectItem><SelectItem value="Sand">Arena</SelectItem><SelectItem value="Snow">Nieve</SelectItem></SelectContent></Select></div>
        <div className="grid gap-1.5"><Label>Terreno</Label><Select value={value.terrain || "none"} onValueChange={(terrain) => onChange({ ...value, terrain: terrain === "none" ? "" : terrain as DamageTerrain })}><SelectTrigger className="w-full border-white/8 bg-black/20"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Ninguno</SelectItem><SelectItem value="Electric">Eléctrico</SelectItem><SelectItem value="Grassy">Hierba</SelectItem><SelectItem value="Psychic">Psíquico</SelectItem><SelectItem value="Misty">Niebla</SelectItem></SelectContent></Select></div>
        <ToggleCard label="Gravedad" checked={value.gravity} onChange={(gravity) => onChange({ ...value, gravity })} />
        <ToggleCard label="Trick Room" checked={Boolean(value.trickRoom)} onChange={(trickRoom) => onChange({ ...value, trickRoom })} />
        <details className="rounded-xl border border-white/6 bg-black/10 px-2.5 py-2">
          <summary className="cursor-pointer select-none text-[8px] font-black uppercase tracking-[0.1em] text-slate-600">Campo avanzado</summary>
          <div className="mt-2 grid gap-1.5">
            {ADVANCED_FIELD_TOGGLES.map(([key, label]) => <ToggleCard key={key} label={label} checked={Boolean(value[key])} onChange={(checked) => onChange({ ...value, [key]: checked })} />)}
          </div>
        </details>
      </div>
      <div className="my-4 h-px bg-white/7" />
      <FieldSideSection label="Tu lado" value={value.left} onChange={(key, checked) => updateSide("left", key, checked)} onSwitchingChange={(switching) => updateSwitching("left", switching)} />
      <SpeedComparisonCard leftName={leftName} rightName={rightName} leftSpeed={leftSpeed} rightSpeed={rightSpeed} trickRoom={Boolean(value.trickRoom)} />
      <FieldSideSection label="Lado rival" value={value.right} onChange={(key, checked) => updateSide("right", key, checked)} onSwitchingChange={(switching) => updateSwitching("right", switching)} />
    </section>
  );
}

function OutcomeList({ title, attacker, defender, outcomes }: { title: string; attacker: string; defender: string; outcomes: DamageOutcome[] }) {
  return (
    <section className="w-full min-w-0 rounded-[22px] border border-white/8 bg-black/20 p-3">
      <div className="flex items-center justify-between gap-3"><div><p className="text-[9px] font-black uppercase tracking-[0.14em] text-cyan-300/70">{title}</p><p className="mt-1 text-xs font-bold text-slate-300">{attacker || "Atacante"} <span className="text-slate-600">→</span> {defender || "Defensor"}</p></div><Crosshair className="size-4 text-rose-300" /></div>
      <div className="mt-3 grid min-h-64 content-start gap-2 md:grid-cols-2 xl:grid-cols-4">
        {outcomes.length ? outcomes.map((outcome) => <article key={outcome.move} className={cn("min-w-0 rounded-2xl border bg-white/[0.025] p-3", outcome.error ? "border-rose-300/20" : "border-white/7")}><div className="flex items-start justify-between gap-2"><p className="truncate text-xs font-black text-white">{outcome.move}</p><Swords className="size-3.5 shrink-0 text-amber-300" /></div><p className="mt-3 text-xl font-black tabular-nums text-cyan-200">{outcome.minPercent}–{outcome.maxPercent}%</p><p className="mt-1 text-[10px] font-bold tabular-nums text-slate-400">{outcome.min}–{outcome.max} HP</p><p className="mt-2 min-h-8 text-[9px] leading-4 text-emerald-300/80">{outcome.koChance}</p><p className="mt-2 line-clamp-3 text-[10px] leading-4 text-slate-400">{outcome.description}</p>{outcome.rolls.length ? <p className="mt-2 truncate font-mono text-[9px] leading-4 text-slate-500">Rolls: {outcome.rolls.join(", ")}</p> : null}{outcome.error ? <p className="mt-2 text-[9px] leading-4 text-rose-300">{outcome.error}</p> : null}</article>) : <div className="col-span-full flex h-64 items-center justify-center rounded-2xl border border-dashed border-white/8 px-4 py-6 text-center text-xs text-slate-600">Elige al menos un movimiento para ver daño.</div>}
      </div>
    </section>
  );
}

export function DamageCalculatorView({ source, format, dex, mechanics, session: savedSession, defaultSession, rivalSession, onSessionChange, effectiveStats: providedEffectiveStats }: DamageCalculatorProps) {
  const [localSession, setLocalSession] = useState<DamageCalculatorSession>(() => createCalculatorSession(source));
  const [autoLoadOpponentMetaOnMount] = useState(() => !savedSession?.right.set.species && !rivalSession?.right.set.species);
  const baseSession = savedSession ?? defaultSession ?? localSession;
  const session = rivalSession ? { ...baseSession, ...rivalSession } : baseSession;
  const { left, right, field } = session;

  function updateSession(next: DamageCalculatorSession) {
    setLocalSession(next);
    onSessionChange?.(next);
  }

  function setLeft(next: DamagePokemonDraft) {
    updateSession({ ...session, left: next });
  }

  function setRight(next: DamagePokemonDraft, opponentSetSelectionId?: string | null) {
    updateSession({
      ...session,
      right: next,
      opponentSetSelectionId: opponentSetSelectionId === undefined
        ? session.opponentSetSelectionId ?? null
        : opponentSetSelectionId,
    });
  }

  function setField(next: DamageFieldState) {
    updateSession({ ...session, field: next });
  }

  const effectiveStats = useMemo(() => providedEffectiveStats ?? calculateEffectiveStats(format, left, right, field), [providedEffectiveStats, format, left, right, field]);
  const leftOutcomes = useMemo(() => calculateMoves(format, left, right, field), [format, left, right, field]);
  const rightOutcomes = useMemo(() => calculateMoves(format, right, left, field, true), [format, left, right, field]);
  const leftSpeed = effectiveStats.left?.spe ?? null;
  const rightSpeed = effectiveStats.right?.spe ?? null;
  const showGender = left.set.ability === "Rivalry" || right.set.ability === "Rivalry";

  return (
    <div className="w-full min-w-0 space-y-4 p-4 text-slate-100 sm:p-5">
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_190px_minmax(0,1fr)]">
        <CalculatorPokemonPanel side="left" draft={left} onChange={setLeft} format={format} dex={dex} mechanics={mechanics} outcomes={leftOutcomes} opponentReady={Boolean(right.set.species)} effectiveStats={effectiveStats.left} tailwind={field.left.tailwind} showGender={showGender} autoLoadMetaOnMount={false} selectedOpponentSetId={null} />
        <div className="order-first xl:order-none"><FieldPanel value={field} onChange={setField} leftName={left.set.species} rightName={right.set.species} leftSpeed={leftSpeed} rightSpeed={rightSpeed} /><div className="mt-3 hidden items-center justify-center gap-2 text-[9px] font-black uppercase tracking-[0.13em] text-slate-700 xl:flex"><ShieldCheck className="size-3.5" /><ArrowLeftRight className="size-3.5" /><Swords className="size-3.5" /></div></div>
        <CalculatorPokemonPanel side="right" draft={right} onChange={setRight} format={format} dex={dex} mechanics={mechanics} outcomes={rightOutcomes} opponentReady={Boolean(left.set.species)} effectiveStats={effectiveStats.right} tailwind={field.right.tailwind} showGender={showGender} autoLoadMetaOnMount={autoLoadOpponentMetaOnMount} selectedOpponentSetId={session.opponentSetSelectionId ?? null} />
      </div>
      <OutcomeList title="Daño infligido" attacker={left.set.species} defender={right.set.species} outcomes={leftOutcomes} />
      <OutcomeList title="Daño recibido" attacker={right.set.species} defender={left.set.species} outcomes={rightOutcomes} />
      <div className="rounded-2xl border border-amber-300/10 bg-amber-300/5 px-4 py-3 text-[10px] leading-5 text-amber-100/65">
        <Sparkles className="mr-2 inline size-3.5 text-amber-300" />
        Motor oficial de Pokémon Showdown · stats efectivos y daño se recalculan localmente con cada cambio.
        {format === "champions" ? (
          <> Sets rivales: estimación estadística de <a href="https://championsbattledata.com/" target="_blank" rel="noreferrer" className="text-cyan-200/75 underline underline-offset-2">Pokémon Champions Battle Data</a>.</>
        ) : null}
      </div>
    </div>
  );
}
