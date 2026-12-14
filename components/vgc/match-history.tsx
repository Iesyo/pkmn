"use client";

import Image from "next/image";
import { Fragment, useEffect, useMemo, useState } from "react";
import {groupBestOfThree,summarizeBestOfThree,type SeriesEvidence} from "@/lib/match-series";
import { ExternalLink, History, ListFilter, LoaderCircle, PencilLine, Save, Trash2, Trophy } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MatchQuickEntry } from "@/components/vgc/match-quick-entry";
import { ReplayAnalyzerDialog } from "@/components/vgc/replay-analyzer-dialog";
import { countMatchesByOrigin, filterMatchesByOrigin, getMatchOrigin, getMatchReplayHref, MAX_MATCH_NOTES_LENGTH, type MatchOrigin } from "@/lib/match-history";
import { getSpriteUrl } from "@/lib/pokemon-data";
import type { MatchRecord, TeamVersion } from "@/lib/types";

const dateFormatter = new Intl.DateTimeFormat("es-MX", {
  day: "2-digit",
  month: "short",
});

const fullDateFormatter = new Intl.DateTimeFormat("es-MX", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

function PokemonSpriteStrip({ species, label, tone = "violet", limit = 6 }: { species: string[]; label: string; tone?: "cyan" | "violet"; limit?: number }) {
  if (!species.length) return <span className="text-slate-700">Sin registrar</span>;

  return (
    <span className={tone === "cyan" ? "inline-flex min-w-max overflow-hidden rounded-md border border-cyan-300/15 bg-cyan-300/8" : "inline-flex min-w-max overflow-hidden rounded-md border border-violet-300/15 bg-violet-300/8"} aria-label={`${label}: ${species.join(", ")}`}>
      {species.slice(0, limit).map((name) => (
        <span key={name} className="flex size-8 items-center justify-center border-r border-white/8 last:border-r-0">
          <Image src={getSpriteUrl(name)} alt={name} title={name} width={30} height={30} unoptimized className="size-7 object-contain" />
        </span>
      ))}
    </span>
  );
}

function OriginBadge({ match }: { match: MatchRecord }) {
  const origin = getMatchOrigin(match);
  return origin === "showdown" ? (
    <Badge variant="outline" className="border-cyan-300/20 bg-cyan-300/8 text-[9px] text-cyan-200">Showdown</Badge>
  ) : (
    <Badge variant="outline" className="border-amber-300/20 bg-amber-300/8 text-[9px] text-amber-200">Champions</Badge>
  );
}

function isShowdownReplay(match: MatchRecord) {
  if (getMatchOrigin(match) !== "showdown") return false;
  try {
    const url = new URL(match.replayUrl.trim());
    return url.protocol === "https:" && url.host === "replay.pokemonshowdown.com" &&
      !url.username && !url.password && !url.search && !url.hash &&
      /^[a-z0-9][a-z0-9-]+(?:\.(?:log|json))?\/?$/i.test(url.pathname.slice(1));
  } catch { return false; }
}

function ReplayLink({ match }: { match: MatchRecord }) {
  const href = getMatchReplayHref(match);
  if (!href) return <span className="text-slate-700">—</span>;

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title="Abrir replay en otra pestaña"
      className="inline-flex items-center gap-1 font-semibold text-cyan-300 transition hover:text-cyan-200"
    >
      Ver <ExternalLink className="size-3" />
    </a>
  );
}

function MatchNotesDialog({ match, onSaved }: { match: MatchRecord; onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(match.notes);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setDraft(match.notes);
      setError("");
    }
    setOpen(nextOpen);
  }

  async function saveNotes(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/matches/${encodeURIComponent(match.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notes: draft }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? "No pudimos guardar las notas.");
      }
      await onSaved?.();
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No pudimos guardar las notas.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" title="Ver o editar notas" className="h-7 max-w-40 gap-1 px-1.5 text-[10px] text-slate-400 hover:text-cyan-200">
          <PencilLine className="size-3 shrink-0" />
          <span className="truncate">{match.notes || "Añadir nota"}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="border-white/10 bg-slate-950 text-slate-100 sm:max-w-lg">
        <form onSubmit={saveNotes}>
          <DialogHeader>
            <DialogTitle>Notas de la partida</DialogTitle>
            <DialogDescription className="text-slate-400">{match.opponentName} · {fullDateFormatter.format(new Date(match.playedAt))}. Se conservan con este replay.</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="Notas de la partida" value={draft} onChange={(event) => setDraft(event.target.value)} readOnly={!onSaved} maxLength={MAX_MATCH_NOTES_LENGTH} placeholder="Qué funcionó, qué revisar..." className="my-4 min-h-36 border-white/10 bg-white/5 text-slate-100" />
          {error ? <p role="alert" className="mb-3 text-xs text-rose-300">{error}</p> : null}
          {onSaved ? <DialogFooter><Button type="submit" disabled={saving || draft === match.notes} className="gap-1.5 bg-cyan-300 text-slate-950 hover:bg-cyan-200">{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}Guardar notas</Button></DialogFooter> : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MatchHistoryTable({
  matches,
  version,
  deletingMatchId,
  onDelete,
  onNotesSaved,
  showOrigin = false,
  showFullDate = false,
}: {
  matches: MatchRecord[];
  version: TeamVersion;
  deletingMatchId: string | null;
  onDelete: (match: MatchRecord) => void;
  onNotesSaved?: () => void;
  showOrigin?: boolean;
  showFullDate?: boolean;
}) {
  const isChampions = version.format === "champions";
  const formatter = showFullDate ? fullDateFormatter : dateFormatter;
  const [series,setSeries]=useState<Record<string,SeriesEvidence|null>>({});
  const seriesIds=version.demo?"":matches.filter(isShowdownReplay).map(m=>m.id).join(",");
  useEffect(()=>{
    if(!seriesIds)return;
    let stopped=false;
    const ids=seriesIds.split(",");
    async function load(){
      for(let i=0;i<ids.length&&!stopped;i+=10){
        try{
          const response=await fetch("/api/matches/series",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ids:ids.slice(i,i+10)})});
          if(!response.ok)continue;
          const payload=await response.json() as {evidence:Record<string,SeriesEvidence|null>};
          if(!stopped)setSeries(old=>({...old,...payload.evidence}));
        }catch{/* Keep the ordinary history available if Showdown is unavailable. */}
      }
    }
    void load();return()=>{stopped=true;};
  },[seriesIds]);
  const groups=useMemo(()=>groupBestOfThree(matches,series),[matches,series]);

  return (
    <Table>
      <TableHeader>
        <TableRow className="border-white/7 hover:bg-transparent">
          <TableHead className="h-9 text-[9px] uppercase tracking-wider text-slate-600">Partida</TableHead>
          <TableHead className="h-9 text-[9px] uppercase tracking-wider text-slate-600">Rival</TableHead>
          {showOrigin ? <TableHead className="h-9 text-[9px] uppercase tracking-wider text-slate-600">Origen</TableHead> : null}
          <TableHead className="h-9 text-[9px] uppercase tracking-wider text-slate-600">{isChampions ? "Pokémon rival" : "Equipo rival"}</TableHead>
          <TableHead className="h-9 text-[9px] uppercase tracking-wider text-slate-600">Picks rival</TableHead>
          <TableHead className="h-9 text-[9px] uppercase tracking-wider text-slate-600">Tus picks</TableHead>
          <TableHead className="h-9 text-right text-[9px] uppercase tracking-wider text-slate-600">Rating</TableHead>
          <TableHead className="h-9 text-right text-[9px] uppercase tracking-wider text-slate-600">Replay</TableHead>
          <TableHead className="h-9 text-[9px] uppercase tracking-wider text-slate-600">Notas</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.map(group=>{
          const set = summarizeBestOfThree(group.games);
          return <Fragment key={group.key}>
          {group.seriesId&&<TableRow className="border-white/10 bg-white/[0.035] hover:bg-white/[0.035]">
            <TableCell colSpan={showOrigin?9:8} className="py-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <Badge variant="outline" className="border-violet-300/30 text-violet-200">BO3</Badge>
                <strong className="text-slate-200">{group.games[0].match.opponentName}</strong>
                <Badge variant="outline" className={set.result === "win" ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-200" : set.result === "loss" ? "border-rose-300/20 bg-rose-300/10 text-rose-200" : "border-slate-400/20 bg-slate-400/10 text-slate-400"}>
                  {set.result === "win" ? "SET WIN" : set.result === "loss" ? "SET LOSS" : "PENDIENTE"}
                </Badge>
                <span className="font-mono text-slate-300">{set.wins}–{set.losses}</span>
                <span className="text-slate-500">{group.games.length} partidas registradas</span>
              </div>
            </TableCell>
          </TableRow>}
          {group.games.map(({match,index,game})=>(
          <TableRow key={match.id} className="border-white/6 text-[10px] hover:bg-white/[0.025]">
            <TableCell className="py-2.5">
              <div className="flex min-w-max items-center gap-2">
                <span className="font-mono text-slate-600">{game?("Game "+game):String(index + 1).padStart(2, "0")}</span>
                <Badge className={match.result === "win" ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-200" : "border-rose-300/20 bg-rose-300/10 text-rose-200"} variant="outline">
                  {match.result === "win" ? "WIN" : "LOSS"}
                </Badge>
                <span className="text-slate-600">{formatter.format(new Date(match.playedAt))}</span>
              </div>
            </TableCell>
            <TableCell className="max-w-36 truncate font-medium text-slate-300">{match.opponentName}</TableCell>
            {showOrigin ? <TableCell><OriginBadge match={match} /></TableCell> : null}
            <TableCell>
              <PokemonSpriteStrip species={match.opponentSelected} label={isChampions ? "Pokémon rival" : "Equipo rival"} />
            </TableCell>
            <TableCell><PokemonSpriteStrip species={match.opponentPicks ?? []} label="Picks rival" limit={4} /></TableCell>
            <TableCell><PokemonSpriteStrip species={match.selected} label="Tus picks" tone="cyan" limit={4} /></TableCell>
            <TableCell className="text-right font-mono tabular-nums text-slate-400">{match.rating ?? "—"}</TableCell>
            <TableCell className="text-right">
              <div className="flex min-w-max items-center justify-end gap-1.5">
                <ReplayLink match={match} />
                {isShowdownReplay(match) && !version.demo ? <ReplayAnalyzerDialog match={match} version={version} /> : null}
                {!version.demo ? (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={deletingMatchId !== null}
                        title="Eliminar esta partida"
                        aria-label={`Eliminar partida contra ${match.opponentName}`}
                        className="rounded-full text-slate-600 hover:bg-rose-300/10 hover:text-rose-300"
                      >
                        {deletingMatchId === match.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent className="border-white/10 bg-slate-950 text-slate-100">
                      <AlertDialogHeader>
                        <AlertDialogTitle>¿Eliminar esta partida?</AlertDialogTitle>
                        <AlertDialogDescription className="text-slate-400">
                          Se quitará el registro contra {match.opponentName}, su replay y cualquier análisis de Scouting asociado. Las estadísticas del Team se recalcularán automáticamente. Esta acción no se puede deshacer.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel className="border-white/10 bg-white/4 text-slate-200">Cancelar</AlertDialogCancel>
                        <AlertDialogAction variant="destructive" onClick={() => onDelete(match)}>Eliminar partida</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : null}
              </div>
            </TableCell>
            <TableCell><MatchNotesDialog match={match} onSaved={!version.demo ? onNotesSaved : undefined} /></TableCell>
          </TableRow>
          ))}
        </Fragment>;
        })}
      </TableBody>
    </Table>
  );
}

export function MatchHistory({
  version,
  onMatchCreated,
}: {
  version: TeamVersion;
  onMatchCreated?: () => void;
}) {
  const matches = version.matches;
  const [deletingMatchId, setDeletingMatchId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [historyFilter, setHistoryFilter] = useState<MatchOrigin>("all");
  const isChampions = version.format === "champions";
  const originCounts = useMemo(() => countMatchesByOrigin(matches), [matches]);
  const filteredMatches = useMemo(() => filterMatchesByOrigin(matches, historyFilter), [historyFilter, matches]);

  async function removeMatch(match: MatchRecord) {
    if (deletingMatchId) return;
    setDeletingMatchId(match.id);
    setDeleteError("");

    try {
      const response = await fetch(`/api/matches/${encodeURIComponent(match.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? "No pudimos eliminar la partida.");
      }
      await onMatchCreated?.();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "No pudimos eliminar la partida.");
    } finally {
      setDeletingMatchId(null);
    }
  }

  const filters: Array<{ value: MatchOrigin; label: string; count: number }> = [
    { value: "all", label: "Todos", count: matches.length },
    { value: "champions", label: "Champions", count: originCounts.champions },
    { value: "showdown", label: "Showdown", count: originCounts.showdown },
  ];

  return (
    <section className="overflow-hidden rounded-2xl border border-white/8 bg-slate-950/65">
      <div className="flex items-center justify-between gap-3 border-b border-white/7 px-4 py-3">
        <h3 className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400"><History className="size-3.5 text-violet-300" />Historial reciente</h3>
        <div className="flex items-center gap-2">
          <span className="hidden text-[10px] text-slate-600 sm:inline">Últimas {Math.min(matches.length, 10)} de {matches.length}</span>
          {matches.length ? (
            <Dialog>
              <DialogTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 rounded-full px-2.5 text-[10px] font-bold text-slate-400 hover:bg-white/6 hover:text-white">
                  <ListFilter className="size-3" />Historial completo
                </Button>
              </DialogTrigger>
              <DialogContent className="max-h-[92vh] w-[96vw] max-w-[96vw] overflow-hidden border-white/10 bg-[#070b14] p-0 text-slate-100 sm:max-w-[96vw]">
                <DialogHeader className="border-b border-white/7 px-5 py-4 pr-12">
                  <DialogTitle className="flex items-center gap-2 text-base"><History className="size-4 text-violet-300" />Historial completo · {version.name}</DialogTitle>
                  <DialogDescription className="text-xs text-slate-500">Todas las partidas guardadas de esta versión, separadas por su origen de registro.</DialogDescription>
                </DialogHeader>

                <div className="flex flex-wrap items-center gap-2 border-b border-white/7 px-5 py-3">
                  {filters.map((filter) => {
                    const active = historyFilter === filter.value;
                    const tone = filter.value === "champions" ? "amber" : filter.value === "showdown" ? "cyan" : "slate";
                    return (
                      <Button
                        key={filter.value}
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-pressed={active}
                        onClick={() => setHistoryFilter(filter.value)}
                        className={
                          active
                            ? tone === "amber"
                              ? "h-8 rounded-full border-amber-300/30 bg-amber-300/12 px-3 text-[10px] font-bold text-amber-100"
                              : tone === "cyan"
                                ? "h-8 rounded-full border-cyan-300/30 bg-cyan-300/12 px-3 text-[10px] font-bold text-cyan-100"
                                : "h-8 rounded-full border-white/20 bg-white/10 px-3 text-[10px] font-bold text-white"
                            : "h-8 rounded-full border-white/8 bg-white/[0.025] px-3 text-[10px] font-bold text-slate-500 hover:bg-white/6 hover:text-slate-200"
                        }
                      >
                        {filter.label}<span className="font-mono text-[9px] opacity-70">{filter.count}</span>
                      </Button>
                    );
                  })}
                </div>

                <div className="max-h-[72vh] overflow-auto">
                  {filteredMatches.length ? (
                    <MatchHistoryTable
                      matches={filteredMatches}
                      version={version}
                      deletingMatchId={deletingMatchId}
                      onDelete={(match) => void removeMatch(match)}
                      onNotesSaved={onMatchCreated}
                      showOrigin
                      showFullDate
                    />
                  ) : (
                    <div className="flex min-h-52 flex-col items-center justify-center px-6 text-center">
                      <Trophy className="size-6 text-slate-700" />
                      <p className="mt-2 text-xs font-semibold text-slate-400">No hay partidas en esta categoría</p>
                      <p className="mt-1 text-[10px] text-slate-600">Cambia de filtro para ver el resto del historial.</p>
                    </div>
                  )}
                </div>
              </DialogContent>
            </Dialog>
          ) : null}
        </div>
      </div>
      <div className="border-b border-white/7 bg-white/[0.018] px-4 py-3">
        <div className="mb-2.5">
          <p className="text-xs font-bold text-slate-300">{isChampions ? "Registrar partida" : "Agregar replay"}</p>
          <p className="mt-0.5 text-[10px] text-slate-600">
            {isChampions
              ? "Sin enlace abre el registro rápido Champions; con un replay, Showdown importa automáticamente el resultado y las selecciones."
              : "Pega el enlace: Showdown completa automáticamente el resultado y las selecciones."}
          </p>
        </div>
        <MatchQuickEntry version={version} onCreated={onMatchCreated} />
        {deleteError ? <p role="status" className="mt-2 text-[10px] font-semibold text-rose-300">{deleteError}</p> : null}
      </div>
      {matches.length ? (
        <div className="overflow-x-auto">
          <MatchHistoryTable
            matches={matches.slice(0, 10)}
            version={version}
            deletingMatchId={deletingMatchId}
            onDelete={(match) => void removeMatch(match)}
            onNotesSaved={onMatchCreated}
          />
        </div>
      ) : (
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <Trophy className="size-6 text-slate-700" />
          <p className="mt-2 text-xs font-semibold text-slate-400">Todavía no hay partidas</p>
          <p className="mt-1 max-w-xs text-[10px] leading-4 text-slate-600">Registra el primer resultado para empezar a medir este equipo.</p>
        </div>
      )}
    </section>
  );
}
