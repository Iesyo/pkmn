"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { serializeShowdownPaste } from "@/lib/team-builder";
import type { TeamVersion } from "@/lib/types";
import type { VgcPastesScoutingResponse, VgcPastesTeam } from "@/lib/vgcpastes-scouting";

import type { WarRoomSeason } from "@/lib/war-room-current.mjs";

const API = "/api/battle-lab/openvgc-audit";
const presets = [
  { label: "Rápido", opponents: 18, games: 12 },
  { label: "Normal", opponents: 40, games: 12 },
  { label: "Profundo", opponents: 100, games: 10 },
];

import { OpenVgcAuditReport, type OpenVgcResult } from "@/components/vgc/openvgc-audit-report";

type Health = { ready: boolean; format?: string; version?: string; message?: string; activeJobId?: string; activeTeamKey?: string };
type Job = {
  id: string; phase: "queued" | "running" | "completed" | "error" | "cancelled";
  stage?: string; message: string; completed?: number; total?: number;
  elapsedSeconds?: number; result?: OpenVgcResult;
};

async function payload<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) {
    throw new Error(typeof body.detail === "string" ? body.detail : typeof body.error === "string" ? body.error : "Error HTTP " + response.status);
  }
  return body as T;
}
const active = (job: Job | null) => job?.phase === "queued" || job?.phase === "running";

async function fetchField(season: WarRoomSeason, signal: AbortSignal) {
  const rows: VgcPastesTeam[] = [];
  for (let page = 1; page <= 20; page++) {
    const response = await payload<VgcPastesScoutingResponse>(await fetch(
      "/api/vgcpastes-scouting?format=" + encodeURIComponent(season.formatId) + "&hasPaste=1&pageSize=48&page=" + page,
      { cache: "no-store", signal }
    ));
    if (response.format.id !== season.formatId) throw new Error("La fuente no devolvió " + season.regulation + ".");
    rows.push(...response.teams);
    if (page >= response.pagination.totalPages) break;
  }
  const seen = new Set<string>();
  const prefix = season.regulation.replace("-", "");
  return rows.filter(row => row.id.toUpperCase().startsWith(prefix) && /^\d+$/.test(row.id.slice(prefix.length)) && row.pokepasteUrl)
    .sort((a, b) => (Date.parse(b.dateShared) || 0) - (Date.parse(a.dateShared) || 0) || a.id.localeCompare(b.id))
    .filter(row => {
      if (seen.has(row.pokepasteUrl)) return false;
      seen.add(row.pokepasteUrl);
      return true;
    });
}

function reportKey(team: TeamVersion) {
  const paste = serializeShowdownPaste(team.pokemon, team.mechanics ?? ["mega"]);
  let hash = 2166136261;
  for (let i = 0; i < paste.length; i++) hash = Math.imul(hash ^ paste.charCodeAt(i), 16777619);
  return "openvgc-audit:" + team.id + ":" + (hash >>> 0);
}

export function OpenVgcAudit({ team, season }: { team: TeamVersion; season: WarRoomSeason }) {
  const [preset, setPreset] = useState(0);
  const [mode, setMode] = useState<"fast" | "search">("fast");
  const [job, setJob] = useState<Job | null>(null);
  const [jobId, setJobId] = useState("");
  const [loading, setLoading] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [ready, setReady] = useState<boolean | null>(null);
  const controller = useRef<AbortController | null>(null);
  const key = season.formatId + ":" + reportKey(team);
  const [engineVersion, setEngineVersion] = useState("");
  const spec = presets[preset];

  async function check() {
    try {
      const result = await payload<Health>(await fetch(API + "/health", { cache: "no-store" }));
      const compatible = result.ready && result.format === season.battleFormat;
      setReady(compatible);
      setEngineVersion(result.version ?? "");
      if (!compatible) {
        setError(result.ready ? "El motor instalado no soporta " + season.regulation + "." : result.message ?? "Motor no configurado.");
        return false;
      }
      if (result.activeJobId) {
        if (result.activeTeamKey === key) setJobId(result.activeJobId);
        setError(result.activeTeamKey === key ? "" : "Hay una auditoría activa para otro Team.");
        return false;
      }
      setError(result.ready ? "" : result.message ?? "Motor no configurado.");
      return result.ready;
    } catch (e) {
      setReady(false);
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  useEffect(() => {
    let alive = true;
    fetch(API + "/health", { cache: "no-store" }).then(response => payload<Health>(response)).then(result => {
      if (!alive) return;
      const compatible = result.ready && result.format === season.battleFormat;
      setReady(compatible);
      setEngineVersion(result.version ?? "");
      if (!compatible) setError(result.ready ? "El motor instalado no soporta " + season.regulation + "." : result.message ?? "Motor no configurado.");
      if (compatible && result.activeJobId && result.activeTeamKey === key) setJobId(result.activeJobId);
    }).catch(() => {
      if (alive) { setReady(false); setError("Battle Lab local no responde o necesita reiniciarse."); }
    });
    try { setJobId(sessionStorage.getItem(key) ?? ""); } catch { /* storage unavailable */ }
    return () => { alive = false; controller.current?.abort(); };
  }, [key, season.battleFormat, season.regulation]);

  useEffect(() => {
    if (!jobId) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    async function poll() {
      try {
        const response = await fetch(API + "/" + encodeURIComponent(jobId), { cache: "no-store", signal: abort.signal });
        if (response.status === 404) {
          try { sessionStorage.removeItem(key); } catch { /* storage unavailable */ }
          setJobId(""); setJob(null); setError("La auditoría anterior ya no está en el runtime local.");
          return;
        }
        const next = await payload<Job>(response);
        if (abort.signal.aborted) return;
        setJob(next); if (failures >= 3) setError(""); failures = 0;
        if (active(next)) timer = setTimeout(poll, 1100);
      } catch (e) {
        if (abort.signal.aborted) return;
        failures++;
        if (failures >= 3) setError("No se pudo consultar el progreso. Se reintentará la conexión local.");
        timer = setTimeout(poll, Math.min(5000, 1000 * failures));
      }
    }
    void poll();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [jobId, key]);

  async function start() {
    if (loading || launching || active(job)) return;
    const abort = new AbortController();
    controller.current = abort;
    setError(""); setLoading(true); setMessage("Consultando VGCPastes " + season.regulation + "…"); setJob(null); setJobId("");
    try {
      if (!(await check()) || abort.signal.aborted) return;
      const teamPaste = serializeShowdownPaste(team.pokemon, team.mechanics ?? ["mega"]);
      const rows = (await fetchField(season, abort.signal)).slice(0, Math.min(200, spec.opponents * 2));
      const opponents: { id: string; label: string; teamPaste: string }[] = [];
      for (let i = 0; i < rows.length; i += 6) {
        const batch = await Promise.all(rows.slice(i, i + 6).map(async row => {
          try {
            const data = await payload<{ paste: string }>(await fetch("/api/pokepaste-import", {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({ url: row.pokepasteUrl }), signal: abort.signal,
            }));
            return { id: row.id, label: (row.playerName || row.id).slice(0, 160), teamPaste: data.paste };
          } catch { return null; }
        }));
        if (abort.signal.aborted) return;
        for (const row of batch) if (row) opponents.push(row);
        setMessage("Pastes " + season.regulation + ": " + opponents.length + " recuperados de " + Math.min(i + 6, rows.length) + " revisados");
      }
      if (opponents.length < 6) throw new Error("No hay suficientes pastes " + season.regulation + " disponibles.");
      setMessage("Iniciando validación con el motor " + season.regulation + "…");
      // Do not abort the POST once dispatched; retain its job ID for reload recovery.
      if (abort.signal.aborted) return;
      setLoading(false); setLaunching(true);
      const next = await payload<Job>(await fetch(API, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ teamPaste, opponents, opponentLimit: spec.opponents, gamesPerOpponent: spec.games, mode, seed: 42, teamKey: key }),
      }));
      try { sessionStorage.setItem(key, next.id); } catch { /* storage unavailable */ }
      if (!abort.signal.aborted) { setJob(next); setJobId(next.id); }
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!abort.signal.aborted) { setLoading(false); setLaunching(false); setMessage(""); }
    }
  }

  async function cancel() {
    try {
      if (loading) { controller.current?.abort(); setLoading(false); setMessage(""); return; }
      const next = await payload<Job>(await fetch(API + "/" + encodeURIComponent(jobId) + "/cancel", { method: "POST" }));
      setJob(next);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  const result = job?.result;
  const progress = job?.total && job.completed != null ? Math.min(100, job.completed / job.total * 100) : 0;
  const busy = loading || launching || active(job);
  return (
    <section className="space-y-4 rounded-3xl border border-emerald-300/20 bg-slate-950/65 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-emerald-300">openVGCengine {engineVersion ? "· v" + engineVersion : ""} · {season.regulation}</p>
          <h2 className="mt-1 text-lg font-black text-white">Auditoría profunda de combate</h2>
          <p className="mt-1 text-xs text-slate-400">Motor Rust y política PPO. Ambos equipos son pilotados por la IA; no es un pronóstico de victorias humanas.</p>
        </div>
        <span className="text-xs text-slate-400">{ready === null ? "Comprobando instalación…" : ready ? "Instalación localizada" : "Requiere configuración"}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {presets.map((p, i) => <Button key={p.label} disabled={busy} variant={preset === i ? "default" : "outline"} onClick={() => setPreset(i)}>{p.label} · {p.opponents}</Button>)}
        <Button disabled={busy} variant={mode === "fast" ? "default" : "outline"} onClick={() => setMode("fast")}>Fast</Button>
        <Button disabled={busy} variant={mode === "search" ? "default" : "outline"} onClick={() => setMode("search")}>Search</Button>
      </div>
      <p className="text-xs text-slate-400">{spec.opponents} rivales {season.regulation} objetivo · {spec.opponents * spec.games} partidas objetivo. {mode === "fast" ? "Fast muestrea rivales; el número real por rival puede variar." : "Search examina respuestas y reparte partidas por rival y lado; puede ser lento en CPU."} Los spreads desconocidos de rivales se infieren según el motor.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || ready !== true || team.format !== "champions"} onClick={() => void start()}>Auditar mi Team</Button>
        {(loading || active(job)) && <Button variant="outline" onClick={() => void cancel()}>Cancelar</Button>}
        {!busy && ready !== true && <Button variant="outline" onClick={() => void check()}>Comprobar instalación</Button>}
      </div>
      {team.format !== "champions" && <p className="text-xs text-amber-300">Selecciona un Team de Pokémon Champions.</p>}
      {error && <p className="text-xs text-rose-300">{error}</p>}
      {(loading || launching || job) && <div className="space-y-2 text-xs text-slate-300">
        <p>{message || job?.message} {job?.elapsedSeconds != null ? " · " + Math.round(job.elapsedSeconds) + " s" : ""}</p>
        {job?.total ? <><Progress value={progress} /><p>{Math.floor(job.completed ?? 0)} / {job.total} {job.stage === "preflight" ? "pastes" : "partidas"}{job.stage === "games" && active(job) && progress > 0 && job.elapsedSeconds != null ? " · ETA aprox. " + Math.round(job.elapsedSeconds * (100 / progress - 1)) + " s" : ""}</p></> : null}
      </div>}
      {result && <OpenVgcAuditReport result={result} team={team}/>}
    </section>
  );
}
