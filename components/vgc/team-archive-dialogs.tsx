"use client";

import { useState } from "react";
import { Trash2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { TeamGroup } from "@/lib/types";

export interface ArchivedTeamSummary { id: string; name: string; archivedAt: string }
type Changed = (id: string, archived: boolean) => Promise<void>;

async function changeArchive(id: string, archived: boolean) {
  const response = await fetch(`/api/teams/${encodeURIComponent(id)}`, {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ archived }),
  });
  const payload = await response.json() as { archived?: boolean; error?: string };
  if (!response.ok || payload.archived !== archived) throw new Error(payload.error || "No se pudo completar la operación.");
}

export function ArchiveTeamDialog({ team, onChanged }: { team: TeamGroup; onChanged: Changed }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await changeArchive(team.id, true); await onChanged(team.id, true); setOpen(false); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo eliminar."); }
    finally { setBusy(false); }
  }
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!busy) { setOpen(next); setError(""); } }}>
      <AlertDialogTrigger asChild><Button type="button" variant="outline" size="icon" title="Eliminar equipo" aria-label={`Eliminar ${team.name}`} className="border-rose-300/20 text-rose-300"><Trash2 className="size-4" /></Button></AlertDialogTrigger>
      <AlertDialogContent className="border-white/10 bg-slate-950 text-slate-100">
        <AlertDialogHeader><AlertDialogTitle>Eliminar {team.name}?</AlertDialogTitle><AlertDialogDescription>Se moverá a la papelera y dejará de aparecer en los selectores. Se conservarán sus {team.versions.length} versiones y todas sus partidas. Podrás restaurarlo desde Teams.</AlertDialogDescription></AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel><Button type="button" variant="destructive" disabled={busy} onClick={() => void confirm()}>{busy ? "Eliminando..." : "Mover a papelera"}</Button></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ArchivedTeamsDialog({ teams, onChanged }: { teams: ArchivedTeamSummary[]; onChanged: Changed }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function restore(id: string) {
    if (busy) return;
    setBusy(id);
    setError("");
    try { await changeArchive(id, false); await onChanged(id, false); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo restaurar."); }
    finally { setBusy(null); }
  }
  return (
    <Dialog onOpenChange={() => { if (!busy) setError(""); }}>
      <DialogTrigger asChild><Button type="button" variant="ghost" size="sm" title="Papelera de equipos" aria-label={`Papelera de equipos (${teams.length})`} className="gap-1 text-slate-400"><Trash2 className="size-4" />{teams.length}</Button></DialogTrigger>
      <DialogContent className="border-white/10 bg-slate-950 text-slate-100">
        <DialogHeader><DialogTitle>Papelera de equipos</DialogTitle><DialogDescription>Restaura un equipo para volver a verlo en Teams y en los selectores. Su historial permanece intacto.</DialogDescription></DialogHeader>
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="max-h-[55vh] space-y-2 overflow-auto">
          {teams.length === 0 && <p className="text-sm text-slate-400">La papelera está vacía.</p>}
          {teams.map((team) => <div key={team.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 p-3"><span className="min-w-0 break-words text-sm font-semibold">{team.name}</span><Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void restore(team.id)} className="gap-2"><RotateCcw className="size-3.5" />{busy === team.id ? "Restaurando..." : "Restaurar"}</Button></div>)}
        </div>
      </DialogContent>
    </Dialog>
  );
}
