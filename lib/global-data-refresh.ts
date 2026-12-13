"use client";

import { useSyncExternalStore } from "react";
import { loadShowdownSnapshot, ShowdownRefreshUnchangedError, type ShowdownSnapshot } from "./showdown-data";
import { CHAMPIONS_REGULATION } from "./champions-regulation.mjs";
import { META_SPEED_INDEX_VERSION, type MetaSpeedIndex } from "./meta-speed-tiers";

type SourceResult = { source: string; ok: boolean; detail: string };
type CatalogStatus = { phase: "loading" | "ready" | "error"; detail: string };
type TournamentStatus = { detail: string; stale: boolean };
type RefreshState = { busy: boolean; stage: string; epoch: number; results: SourceResult[]; catalog: CatalogStatus; tournaments: TournamentStatus | null };
const initial: RefreshState = { busy: false, stage: "", epoch: 0, results: [], catalog: { phase: "loading", detail: "" }, tournaments: null };
let state = initial;
const listeners = new Set<() => void>();
function publish(next: RefreshState) {
  state = next;
  listeners.forEach(listener => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useGlobalDataRefresh() {
  return useSyncExternalStore(subscribe, () => state, () => initial);
}

// A single catalogue read per refresh epoch, shared by the header, Builder
// and War Room. Failed reads can be retried without replacing the draft.
let catalogRequest: { epoch: number; promise: Promise<ShowdownSnapshot> } | null = null;
export function loadGlobalShowdownSnapshot(): Promise<ShowdownSnapshot> {
  const epoch = state.epoch;
  if (catalogRequest?.epoch === epoch) return catalogRequest.promise;
  publish({ ...state, catalog: { phase: "loading", detail: state.catalog.detail } });
  const request = {
    epoch,
    promise: loadShowdownSnapshot().then(snapshot => {
      if (catalogRequest === request && state.epoch === epoch) publish({ ...state, catalog: { phase: "ready", detail: snapshot.metadata.captured } });
      return snapshot;
    }).catch(error => {
      if (catalogRequest === request) {
        catalogRequest = null;
        if (state.epoch === epoch) publish({ ...state, catalog: { phase: "error", detail: error instanceof Error ? error.message : "No se pudo cargar la Pokédex" } });
      }
      throw error;
    }),
  };
  catalogRequest = request;
  return request.promise;
}

export function reportTournamentStatus(detail: string, stale: boolean, epoch: number) {
  if (state.epoch !== epoch) return;
  if (state.tournaments?.detail === detail && state.tournaments.stale === stale) return;
  publish({ ...state, tournaments: { detail, stale } });
}

let cachedSpeed: MetaSpeedIndex | null = null;
let pendingSpeed: Promise<MetaSpeedIndex> | null = null;
export function getCachedMetaSpeedIndex() { return cachedSpeed; }
export async function loadMetaSpeedIndex(force = false, reuseSource = false): Promise<MetaSpeedIndex> {
  if (pendingSpeed) {
    if (!force) return pendingSpeed;
    try { await pendingSpeed; } catch { /* manual refresh retries a failed read */ }
  }
  if (!force && cachedSpeed?.version === META_SPEED_INDEX_VERSION && cachedSpeed.regulation === CHAMPIONS_REGULATION && cachedSpeed.expiresAt > Date.now() && cachedSpeed.processed === cachedSpeed.eligible) return cachedSpeed;
  if (pendingSpeed) return pendingSpeed;
  pendingSpeed = fetch("/api/meta-speed-tiers" + (reuseSource ? "?reuseSource=1" : ""), { method: force ? "POST" : "GET", cache: "no-store" })
    .then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo cargar VGCPastes.");
      if (data.version !== META_SPEED_INDEX_VERSION || data.regulation !== CHAMPIONS_REGULATION || !Array.isArray(data.distributions)) throw new Error("Índice incompatible con la regulación instalada.");
      cachedSpeed = data as MetaSpeedIndex;
      return cachedSpeed;
    }).finally(() => { pendingSpeed = null; });
  return pendingSpeed;
}

async function requestJson(url: string, method = "POST", body?: unknown) {
  const response = await fetch(url, { method, cache: "no-store", ...(body === undefined ? {} : {headers:{"content-type":"application/json"},body:JSON.stringify(body)}) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Respuesta " + response.status);
  return data;
}

export async function refreshAllDataSources() {
  if (state.busy) return;
  const results: SourceResult[] = [];
  let corpusFormats:string[]=[];
  publish({ ...state, busy: true, stage: "Showdown", results: [] });
  async function step(source: string, task: () => Promise<string>) {
    publish({ ...state, stage: source, results: [...results] });
    try { results.push({ source, ok: true, detail: await task() }); }
    catch (error) { results.push({ source, ok: false, detail: error instanceof Error ? error.message : "No se pudo actualizar" }); }
    publish({ ...state, results: [...results] });
  }
  try {
    await step("OpenVGCengine", async () => {
      const response = await fetch("/api/battle-lab/openvgc-release/check", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "No se pudo consultar el motor local");
      return data.available ? `v${data.active} → v${data.latest} disponible (${data.supported ? "candidata" : "requiere revisión"})` : `v${data.active} · ${data.checkpoint} · al día`;
    });
    await step("Showdown", async () => {
      try {
        const snapshot = await loadShowdownSnapshot({ fresh: true });
        catalogRequest = { epoch: state.epoch + 1, promise: Promise.resolve(snapshot) };
        publish({ ...state, catalog: { phase: "ready", detail: snapshot.metadata.captured } });
        return snapshot.metadata.captured;
      } catch (error) {
        if (error instanceof ShowdownRefreshUnchangedError) return error.message;
        throw error;
      }
    });
    await step("VGCPastes", async () => {
      const data = await requestJson("/api/vgcpastes-scouting");
      corpusFormats=Array.isArray(data.formats) ? data.formats.filter((id:unknown):id is string=>typeof id==="string") : [];
      if (data.failed?.length) throw new Error("No se actualizaron: " + data.failed.map((label:string)=>data.failureDetails?.[label] ?? label).join("; "));
      return data.updated + " formatos revisados";
    });
    if (corpusFormats.length) await step("Meta Corpus", async () => {
      // Bound every HTTP request. Preserve every completed batch on disk,
      // even when the browser closes. Stop on a rate-limit pause.
      let total=0, downloaded=0, failures=0, parseErrors=0;
      const incomplete:string[]=[];
      for (const format of corpusFormats) {
        let pending=1, batches=0;
        let last:{urls:number;downloaded:number;pending:number;download_errors:number;parse_errors:number}|undefined;
        while (pending>0 && batches<40) {
          const data=await requestJson("/api/meta-corpus","POST",{format});
          last=data.regulations?.find((entry:{id:string})=>entry.id===format);
          if (!last) throw new Error("No hay estado para "+format);
          pending=last.pending;
          publish({...state,stage:"Meta Corpus "+format+" "+last.downloaded+"/"+last.urls});
          if (data.pausedUntil) throw new Error("Descargas pausadas por límite de la fuente; progreso conservado.");
          batches++;
          if (pending>0 && batches<40) await new Promise<void>(resolve=>setTimeout(resolve,750));
        }
        if (last) {
          total+=last.urls; downloaded+=last.downloaded; failures+=last.download_errors; parseErrors+=last.parse_errors;
          if (pending>0) incomplete.push(format);
        }
      }
      if (incomplete.length || failures || parseErrors) throw new Error(downloaded+"/"+total+" pastes guardados; "+failures+" descargas y "+parseErrors+" lecturas pendientes de revisión"+(incomplete.length?"; continuar actualización: "+incomplete.join(", "):""));
      return downloaded+"/"+total+" pastes guardados";
    });
    await step("Torneos", async () => {
      const data = await requestJson("/api/tournament-scouting");
      return data.message || "Archivo actualizado";
    });
    await step("Battle Data", async () => {
      const data = await requestJson("/api/opponent-meta/refresh");
      if (data.failed) throw new Error(data.failed + " especies no actualizadas; se conserva su caché");
      return data.updated ? data.updated + " especies actualizadas" : "Sin especies en caché; se consultan al usarlas";
    });
    await step("Speed Tiers", async () => {
      let next = await loadMetaSpeedIndex(true, true);
      while (next.processed < next.eligible && !next.warning) {
        publish({ ...state, stage: "Speed Tiers " + next.processed + "/" + next.eligible });
        const previous = next.processed;
        next = await loadMetaSpeedIndex();
        if (next.processed <= previous) throw new Error("Indexación incompleta");
      }
      if (next.warning) throw new Error(next.warning);
      if (next.failed) throw new Error(next.failed + " pastes fallidos; " + next.usable + " útiles guardados");
      return next.usable + " pastes útiles";
    });
  } finally {
    publish({ ...state, busy: false, stage: "", epoch: state.epoch + 1, results: [...results], tournaments: null });
  }
}
