"use client";

import { loadGlobalShowdownSnapshot, refreshAllDataSources, useGlobalDataRefresh } from "@/lib/global-data-refresh";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeftRight, BookOpen, ChevronDown, Database, Flame, Hammer, History, Layers, Library, RefreshCw, ScanSearch, Swords } from "lucide-react";

import { LibraryCard } from "@/components/vgc/library-card";
import { ArchiveTeamDialog, ArchivedTeamsDialog, type ArchivedTeamSummary } from "@/components/vgc/team-archive-dialogs";
import { CreateFolderDialog, TeamFolderSection, type FolderDropPosition } from "@/components/vgc/team-folders";
import { TeamOrderItem, type TeamDropPosition } from "@/components/vgc/team-order-item";
import { TeamPanel } from "@/components/vgc/team-panel";
import { TeamSelector } from "@/components/vgc/team-selector";
import { TeamBuilder } from "@/components/vgc/team-builder";
import { ScoutingView } from "@/components/vgc/scouting-view";
import { WarRoom } from "@/components/vgc/war-room";
import { AddTeamDialog, NewVersionDialog, ShowdownNamesDialog } from "@/components/vgc/team-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { TeamFolder, TeamGroup, TeamVersion } from "@/lib/types";
import { formatVersion } from "@/lib/team-builder";
import { browserSessionStorage, readSessionDraft, writeSessionDraft } from "@/lib/session-draft.mjs";
import { readComparisonSelection, resolveComparedVersions, writeComparisonSelection, type ComparisonSelection } from "@/lib/comparison-selection";
import { normalizeActiveTeamMode, resolveActiveTeam, type ActiveTeamMode } from "@/lib/active-team";
import type { TournamentTeamBuilderImport } from "@/lib/tournament-scouting";

type ConnectionState = "checking" | "ready" | "error";
type TeamsPayload = { teams?: TeamGroup[]; folders?: TeamFolder[]; archivedTeams?: ArchivedTeamSummary[] };
type TeamOrganization = Record<string, { folderId: string | null; sortOrder: number }>;
type PendingBuilderImport = TournamentTeamBuilderImport & { token: number };
type PendingBuilderVersion = { version: TeamVersion; token: number };
type PendingWarRoomTeam = { team: TeamVersion; token: number };

function sortFolders(folders: TeamFolder[]) {
  return [...folders].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "es", { sensitivity: "base" }));
}

function sortTeams(teams: TeamGroup[]) {
  return [...teams].sort((a, b) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    || a.name.localeCompare(b.name, "es", { sensitivity: "base" })
    || a.id.localeCompare(b.id),
  );
}

function applyTeamOrganization(teams: TeamGroup[], organization: TeamOrganization) {
  return teams.map((team) => {
    const next = organization[team.id];
    return next ? { ...team, ...next } : team;
  });
}

function reorderFolders(
  folders: TeamFolder[],
  draggedId: string,
  targetId: string | null,
  position: FolderDropPosition,
) {
  const dragged = folders.find((folder) => folder.id === draggedId);
  if (!dragged) return folders;
  const remaining = folders.filter((folder) => folder.id !== draggedId);
  let insertAt = remaining.length;
  if (targetId) {
    const targetIndex = remaining.findIndex((folder) => folder.id === targetId);
    if (targetIndex < 0) return folders;
    insertAt = targetIndex + (position === "after" ? 1 : 0);
  }
  const reordered = [...remaining.slice(0, insertAt), dragged, ...remaining.slice(insertAt)];
  if (reordered.every((folder, index) => folder.id === folders[index]?.id)) return folders;
  return reordered.map((folder, sortOrder) => ({ ...folder, sortOrder }));
}

function reorderTeamGroups(
  teams: TeamGroup[],
  draggedId: string,
  targetId: string,
  position: TeamDropPosition,
) {
  const dragged = teams.find((team) => team.id === draggedId);
  const target = teams.find((team) => team.id === targetId);
  if (!dragged || !target || dragged.id === target.id) return teams;

  const sourceFolderId = dragged.folderId ?? null;
  const targetFolderId = target.folderId ?? null;
  const source = sortTeams(teams.filter((team) => (team.folderId ?? null) === sourceFolderId && team.id !== draggedId));
  const targetBase = sourceFolderId === targetFolderId
    ? source
    : sortTeams(teams.filter((team) => (team.folderId ?? null) === targetFolderId && team.id !== draggedId));
  const targetIndex = targetBase.findIndex((team) => team.id === targetId);
  if (targetIndex < 0) return teams;

  const insertAt = targetIndex + (position === "after" ? 1 : 0);
  const nextTarget = [
    ...targetBase.slice(0, insertAt),
    dragged,
    ...targetBase.slice(insertAt),
  ];
  const sourceOrder = new Map(source.map((team, sortOrder) => [team.id, sortOrder]));
  const targetOrder = new Map(nextTarget.map((team, sortOrder) => [team.id, sortOrder]));
  let changed = sourceFolderId !== targetFolderId;

  const result = teams.map((team) => {
    const nextTargetOrder = targetOrder.get(team.id);
    if (nextTargetOrder !== undefined) {
      if ((team.folderId ?? null) !== targetFolderId || (team.sortOrder ?? 0) !== nextTargetOrder) changed = true;
      return { ...team, folderId: targetFolderId, sortOrder: nextTargetOrder };
    }
    if (sourceFolderId !== targetFolderId) {
      const nextSourceOrder = sourceOrder.get(team.id);
      if (nextSourceOrder !== undefined) {
        if ((team.sortOrder ?? 0) !== nextSourceOrder) changed = true;
        return { ...team, sortOrder: nextSourceOrder };
      }
    }
    return team;
  });

  return changed ? result : teams;
}

export function VgcDashboard() {
  const globalRefresh = useGlobalDataRefresh();
  const dataEpoch = globalRefresh.epoch;
  useEffect(() => { void loadGlobalShowdownSnapshot().catch(() => undefined); }, [dataEpoch]);
  const [storedGroups, setStoredGroups] = useState<TeamGroup[]>([]);
  const [archivedTeams, setArchivedTeams] = useState<ArchivedTeamSummary[]>([]);
  const [teamFolders, setTeamFolders] = useState<TeamFolder[]>([]);
  const [folderOrderSaving, setFolderOrderSaving] = useState(false);
  const folderOrderSavingRef = useRef(false);
  const [teamOrderSaving, setTeamOrderSaving] = useState(false);
  const teamOrderSavingRef = useRef(false);
  const [showdownNames, setShowdownNames] = useState<string[]>([]);
  const [activeTeamMode, setActiveTeamMode] = useState<ActiveTeamMode>("latest-version");
  const [activeTeamSaving, setActiveTeamSaving] = useState(false);
  const [activeTeamError, setActiveTeamError] = useState("");
  const [connection, setConnection] = useState<ConnectionState>("checking");
  const [activeView, setActiveView] = useState("compare");
  const [viewRestored, setViewRestored] = useState(false);
  const [comparisonIds, setComparisonIds] = useState<ComparisonSelection>(() => {
    const defaults = { leftVersionId: "", rightVersionId: "" };
    if (typeof window === "undefined") return defaults;
    try {
      return readComparisonSelection(window.localStorage) ?? defaults;
    } catch {
      return defaults;
    }
  });
  const [libraryTeamId, setLibraryTeamId] = useState("");
  const [libraryVersionId, setLibraryVersionId] = useState("");
  const [builderVersionId, setBuilderVersionId] = useState("");
  const [builderImport, setBuilderImport] = useState<PendingBuilderImport | null>(null);
  const [builderDraft, setBuilderDraft] = useState<PendingBuilderVersion | null>(null);
  const builderImportSequence = useRef(0);
  const builderDraftSequence = useRef(0);
  const [warRoomMounted, setWarRoomMounted] = useState(false);
  const [warRoomTeam, setWarRoomTeam] = useState<PendingWarRoomTeam | null>(null);
  const warRoomSequence = useRef(0);

  useEffect(() => {
    const view = readSessionDraft(browserSessionStorage(), "active-view", (value): value is string =>
      typeof value === "string" && ["compare", "library", "builder", "scouting", "war-room"].includes(value));
    if (view) {
      setActiveView(view);
      if (view === "war-room") setWarRoomMounted(true);
    }
    setViewRestored(true);
  }, []);
  useEffect(() => {
    if (viewRestored) writeSessionDraft(browserSessionStorage(), "active-view", activeView);
  }, [viewRestored, activeView]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/teams", { cache: "no-store" });
      const payload = (await response.json()) as TeamsPayload;
      if (!response.ok) throw new Error("Persistence unavailable");
      setStoredGroups(payload.teams ?? []);
      setArchivedTeams(payload.archivedTeams ?? []);
      setTeamFolders(sortFolders(payload.folders ?? []));
      setConnection("ready");
    } catch {
      setConnection("error");
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/teams", { cache: "no-store" }),
      fetch("/api/settings", { cache: "no-store" }),
    ])
      .then(async ([teamsResponse, settingsResponse]) => {
        const teamsPayload = (await teamsResponse.json()) as TeamsPayload;
        const settingsPayload = (await settingsResponse.json()) as { showdownNames?: string[]; activeTeamMode?: ActiveTeamMode };
        if (!teamsResponse.ok || !settingsResponse.ok) throw new Error("Persistence unavailable");
        return {
          teams: teamsPayload.teams ?? [],
          folders: teamsPayload.folders ?? [],
          archivedTeams: teamsPayload.archivedTeams ?? [],
          showdownNames: settingsPayload.showdownNames ?? [],
          activeTeamMode: normalizeActiveTeamMode(settingsPayload.activeTeamMode),
        };
      })
      .then(({ teams, folders, archivedTeams: archived, showdownNames: savedNames, activeTeamMode: savedMode }) => {
        if (!active) return;
        setStoredGroups(teams);
        setArchivedTeams(archived);
        setTeamFolders(sortFolders(folders));
        setShowdownNames(savedNames);
        setActiveTeamMode(savedMode);
        setConnection("ready");
        void fetch("/api/replays/backfill", { method: "POST" })
          .then(async (response) => {
            const payload = (await response.json()) as { updated?: number };
            if (!response.ok || !payload.updated) return null;
            const teamsResponse = await fetch("/api/teams", { cache: "no-store" });
            if (!teamsResponse.ok) return null;
            return (await teamsResponse.json()) as TeamsPayload;
          })
          .then((payload) => {
            if (!active || !payload) return;
            setStoredGroups(payload.teams ?? []);
      setArchivedTeams(payload.archivedTeams ?? []);
            setTeamFolders(sortFolders(payload.folders ?? []));
          })
          .catch(() => undefined);
      })
      .catch(() => {
        if (active) setConnection("error");
      });
    return () => {
      active = false;
    };
  }, []);

  const versions = useMemo(() => storedGroups.flatMap((group) => group.versions), [storedGroups]);
  const activeTeam = useMemo(() => resolveActiveTeam(storedGroups, activeTeamMode), [storedGroups, activeTeamMode]);
  const activeVersion = activeTeam.version;
  const { left, right } = resolveComparedVersions(storedGroups, comparisonIds.leftVersionId, comparisonIds.rightVersionId, activeVersion);
  const leftVersionId = left?.id;
  const rightVersionId = right?.id;

  useEffect(() => {
    if (connection !== "ready" || !leftVersionId || !rightVersionId) return;
    try {
      writeComparisonSelection(window.localStorage, {
        leftVersionId: comparisonIds.leftVersionId ? leftVersionId : "",
        rightVersionId: comparisonIds.rightVersionId ? rightVersionId : "",
      });
    } catch {
      // Keep the current comparison usable when browser storage is unavailable.
    }
  }, [connection, leftVersionId, rightVersionId, comparisonIds]);

  const explicitLibraryTeam = storedGroups.find((team) => team.id === libraryTeamId);
  const libraryTeam = explicitLibraryTeam ?? storedGroups.find((team) => team.id === activeVersion?.teamId) ?? storedGroups[0];
  const libraryVersion = explicitLibraryTeam
    ? libraryTeam?.versions.find((version) => version.id === libraryVersionId) ?? libraryTeam?.versions[0]
    : activeVersion ?? libraryTeam?.versions[0];
  const folderIds = useMemo(() => new Set(teamFolders.map((folder) => folder.id)), [teamFolders]);
  const unfiledTeams = useMemo(
    () => sortTeams(storedGroups.filter((team) => !team.folderId || !folderIds.has(team.folderId))),
    [folderIds, storedGroups],
  );

  async function changeActiveTeamMode(value: string) {
    if (activeTeamSaving || value === activeTeamMode) return;
    setActiveTeamSaving(true);
    setActiveTeamError("");
    try {
      const response = await fetch("/api/settings", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ activeTeamMode: value }),
      });
      const payload = (await response.json()) as { activeTeamMode?: ActiveTeamMode };
      if (!response.ok || payload.activeTeamMode !== value) throw new Error("No se pudo guardar el criterio del equipo activo.");
      setActiveTeamMode(payload.activeTeamMode);
      setLibraryTeamId("");
      setLibraryVersionId("");
    } catch {
      setActiveTeamError("No se pudo guardar el criterio. Intenta de nuevo.");
    } finally {
      setActiveTeamSaving(false);
    }
  }

  function handleTeamCreated(team: TeamGroup) {
    setStoredGroups((current) => [{ ...team, folderId: team.folderId ?? null, sortOrder: team.sortOrder ?? 0 }, ...current.filter((entry) => entry.id !== team.id)]);
    setLibraryTeamId(team.id);
    setLibraryVersionId(team.versions[0].id);
    setActiveView("library");
    setConnection("ready");
  }

  function handleVersionCreated(version: TeamVersion) {
    setStoredGroups((current) => current.map((team) => team.id === version.teamId ? { ...team, versions: [version, ...team.versions] } : team));
    setLibraryVersionId(version.id);
  }

  function handleBuilderTeamCreated(team: TeamGroup) {
    setStoredGroups((current) => [{ ...team, folderId: team.folderId ?? null, sortOrder: team.sortOrder ?? 0 }, ...current.filter((entry) => entry.id !== team.id)]);
    setConnection("ready");
  }

  function handleFolderCreated(folder: TeamFolder) {
    setTeamFolders((current) => sortFolders([...current.filter((entry) => entry.id !== folder.id), folder]));
  }

  function handleFolderRenamed(folder: TeamFolder) {
    setTeamFolders((current) => sortFolders(current.map((entry) => entry.id === folder.id ? folder : entry)));
  }

  async function handleFolderReordered(
    draggedId: string,
    targetId: string | null,
    position: FolderDropPosition,
  ) {
    if (folderOrderSavingRef.current || teamOrderSavingRef.current) return;
    const previous = teamFolders;
    const next = reorderFolders(previous, draggedId, targetId, position);
    if (next === previous) return;

    folderOrderSavingRef.current = true;
    setFolderOrderSaving(true);
    setTeamFolders(next);
    try {
      const response = await fetch("/api/team-folders/reorder", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ folderIds: next.map((folder) => folder.id) }),
      });
      const payload = (await response.json()) as { folders?: TeamFolder[] };
      if (!response.ok) throw new Error("Could not reorder folders");
      setTeamFolders(sortFolders(payload.folders ?? next));
      setConnection("ready");
    } catch {
      setTeamFolders(previous);
      setConnection("error");
      void refresh();
    } finally {
      folderOrderSavingRef.current = false;
      setFolderOrderSaving(false);
    }
  }

  async function handleTeamReordered(
    draggedId: string,
    targetId: string,
    position: TeamDropPosition,
  ) {
    if (teamOrderSavingRef.current || folderOrderSavingRef.current) return;
    const previous = storedGroups;
    const next = reorderTeamGroups(previous, draggedId, targetId, position);
    if (next === previous) return;

    teamOrderSavingRef.current = true;
    setTeamOrderSaving(true);
    setStoredGroups(next);
    try {
      const response = await fetch("/api/teams/reorder", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ teamId: draggedId, targetTeamId: targetId, position }),
      });
      const payload = (await response.json()) as { organization?: TeamOrganization };
      if (!response.ok || !payload.organization) throw new Error("Could not reorder teams");
      setStoredGroups((current) => applyTeamOrganization(current, payload.organization!));
      setConnection("ready");
    } catch {
      setStoredGroups(previous);
      setConnection("error");
      void refresh();
    } finally {
      teamOrderSavingRef.current = false;
      setTeamOrderSaving(false);
    }
  }

  async function handleTeamArchiveChanged(teamId: string, archived: boolean) {
    if (archived) {
      const team = storedGroups.find((entry) => entry.id === teamId);
      setStoredGroups((current) => current.filter((entry) => entry.id !== teamId));
      if (team) {
        setArchivedTeams((current) => [{ id: team.id, name: team.name, archivedAt: new Date().toISOString() }, ...current.filter((entry) => entry.id !== teamId)]);
        if (libraryTeamId === teamId) { setLibraryTeamId(""); setLibraryVersionId(""); }
        if (team.versions.some((version) => version.id === builderVersionId)) setBuilderVersionId("");
      }
    } else {
      setArchivedTeams((current) => current.filter((entry) => entry.id !== teamId));
    }
    await refresh();
  }

  async function handleFolderDeleted(folderId: string) {
    try {
      const response = await fetch(`/api/team-folders/${folderId}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not delete folder");
      await refresh();
    } catch {
      setConnection("error");
    }
  }

  async function moveTeam(teamId: string, folderId: string | null) {
    if (teamOrderSavingRef.current || folderOrderSavingRef.current) return;
    const team = storedGroups.find((entry) => entry.id === teamId);
    if (!team || (team.folderId ?? null) === folderId) return;
    const previous = storedGroups;
    const optimisticOrder = sortTeams(storedGroups.filter((entry) => entry.id !== teamId && (entry.folderId ?? null) === folderId)).length;
    setStoredGroups((current) => current.map((entry) => entry.id === teamId ? { ...entry, folderId, sortOrder: optimisticOrder } : entry));
    try {
      const response = await fetch(`/api/teams/${teamId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ folderId }),
      });
      const payload = (await response.json()) as { organization?: TeamOrganization };
      if (!response.ok || !payload.organization) throw new Error("Could not move team");
      setStoredGroups((current) => applyTeamOrganization(current, payload.organization!));
      setConnection("ready");
    } catch {
      setStoredGroups(previous);
      setConnection("error");
      void refresh();
    }
  }

  function selectLibraryTeam(team: TeamGroup) {
    setLibraryTeamId(team.id);
    setLibraryVersionId(team.versions[0]?.id ?? "");
  }

  function openInBuilder(version: TeamVersion) {
    setBuilderImport(null);
    setBuilderDraft(null);
    setBuilderVersionId(version.id);
    setActiveView("builder");
  }

  function openWarRoomDraftInBuilder(version: TeamVersion) {
    builderDraftSequence.current += 1;
    setBuilderImport(null);
    setBuilderVersionId("");
    setBuilderDraft({ version, token: builderDraftSequence.current });
    setActiveView("builder");
    window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  }

  function openInWarRoom(team: TeamVersion) {
    warRoomSequence.current += 1;
    setWarRoomMounted(true);
    setWarRoomTeam({ team, token: warRoomSequence.current });
    setActiveView("war-room");
    window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  }

  function changeActiveView(view: string) {
    if (view === "war-room") setWarRoomMounted(true);
    setActiveView(view);
  }

  function importTournamentTeam(request: TournamentTeamBuilderImport) {
    builderImportSequence.current += 1;
    setBuilderVersionId("");
    setBuilderDraft(null);
    setBuilderImport({ ...request, token: builderImportSequence.current });
    setActiveView("builder");
    window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  }

  const basesError = connection === "error" || globalRefresh.catalog.phase === "error";
  const basesLoading = !basesError && (connection === "checking" || globalRefresh.catalog.phase === "loading");
  const basesDate = globalRefresh.catalog.phase === "ready" ? globalRefresh.catalog.detail : "";
  const basesDetail = [
    connection === "ready" ? "SQLite listo" : connection === "error" ? "Persistencia no disponible" : "Conectando a SQLite",
    globalRefresh.catalog.phase === "ready" ? "Showdown · " + basesDate : globalRefresh.catalog.phase === "error" ? "Showdown: " + globalRefresh.catalog.detail : "Cargando Pokédex",
  ].join(" · ");

  const activeTeamLabel = activeVersion ? `${activeVersion.name} · v${formatVersion(activeVersion)}` : "Sin equipo";
  const activeTeamFallback = activeTeamMode === "latest-replay" && activeTeam.source !== activeTeamMode && Boolean(activeVersion);
  const activeTeamModeLabel = activeTeamMode === "latest-replay" ? "Último replay guardado" : "Última versión guardada";
  const activeTeamDetail = `Equipo activo: ${activeTeamLabel} · ${activeTeamModeLabel}${activeTeamFallback ? " (sin replays: se usa última versión)" : ""}`;

  return (
    <Tabs value={activeView} onValueChange={changeActiveView} className="vgc-app min-h-screen">
      <header className="sticky top-0 z-40 border-b border-white/7 bg-[#070b14]/88 backdrop-blur-2xl">
        <div className="mx-auto grid w-full max-w-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-3 py-3 sm:px-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative hidden size-10 shrink-0 items-center justify-center rounded-2xl border border-cyan-300/20 min-[420px]:flex bg-gradient-to-br from-cyan-300/20 to-violet-400/15 shadow-[0_0_30px_rgba(34,211,238,0.12)]"><Flame className="size-5 text-cyan-200" /><span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-[#070b14] bg-emerald-400" /></div>
            <div className="min-w-0">
              <p className="truncate text-sm font-black leading-4 tracking-[-0.02em] text-white sm:text-base">Like No One Ever Was</p>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={activeTeamDetail} title={activeTeamError || activeTeamDetail} disabled={connection !== "ready" || activeTeamSaving} className="group flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md text-left text-[11px] leading-none text-slate-400 transition-colors hover:text-cyan-100 focus-visible:outline-2 focus-visible:outline-cyan-300/70 disabled:cursor-default disabled:opacity-65 data-[state=open]:text-cyan-100">
                    <span className="hidden shrink-0 font-medium xl:inline">Activo</span>
                    <span className="min-w-0 truncate font-semibold text-cyan-100">{activeTeamLabel}</span>
                    <span className={activeTeamFallback ? "shrink-0 rounded bg-amber-300/10 px-1 py-0.5 font-bold text-amber-200" : "shrink-0 rounded bg-white/6 px-1 py-0.5 font-bold text-slate-400"}>
                      {activeTeamSaving ? "Guardando" : activeTeamFallback ? "Sin replay" : activeTeamMode === "latest-replay" ? "Replay" : "Versión"}
                    </span>
                    {activeTeamError ? <AlertTriangle className="size-3 shrink-0 text-rose-300" aria-hidden="true" /> : null}
                    <ChevronDown className="size-3 shrink-0 text-slate-500 transition-colors group-hover:text-cyan-200" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" sideOffset={9} className="w-60 rounded-xl border-white/10 bg-[#0e1728] p-1.5 text-slate-200 shadow-xl">
                  <DropdownMenuLabel className="px-2 py-1.5"><span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">Equipo activo</span><span className="mt-1 block break-words text-xs font-semibold text-cyan-100">{activeTeamLabel}</span></DropdownMenuLabel>
                  <DropdownMenuRadioGroup aria-label="Criterio del equipo activo" value={activeTeamMode} onValueChange={(value) => void changeActiveTeamMode(value)}>
                    <DropdownMenuRadioItem value="latest-version" className="rounded-lg py-2 text-xs focus:bg-cyan-300/10 focus:text-cyan-100"><Layers className="size-4 text-slate-400" />Última versión guardada</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="latest-replay" className="rounded-lg py-2 text-xs focus:bg-cyan-300/10 focus:text-cyan-100"><History className="size-4 text-slate-400" />Último replay guardado</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                  {activeTeamFallback ? <><DropdownMenuSeparator className="bg-white/8" /><p className="px-2 py-1.5 text-[10px] text-amber-200">Sin replays: se usa la última versión.</p></> : null}
                  {activeTeamError ? <p className="px-2 py-1.5 text-xs text-rose-300">{activeTeamError}</p> : null}
                </DropdownMenuContent>
              </DropdownMenu>
              <span className="sr-only" role="status" aria-live="polite">{activeTeamSaving ? "Guardando criterio" : activeTeamDetail}</span>
              {activeTeamError ? <span role="alert" className="sr-only">{activeTeamError}</span> : null}
            </div>
          </div>

          <TabsList className="col-span-2 row-start-2 h-10 justify-self-center rounded-full border border-white/8 bg-white/4 p-1 lg:col-span-1 lg:col-start-2 lg:row-start-1">
            <TabsTrigger value="compare" aria-label="Comparador" title="Comparador" className="gap-2 rounded-full px-2.5 text-xs data-[state=active]:bg-white data-[state=active]:text-slate-950 sm:px-3 xl:px-4"><ArrowLeftRight className="size-3.5" /><span className="hidden lg:inline">Comparador</span></TabsTrigger>
            <TabsTrigger value="library" aria-label="Teams" title="Teams" className="gap-2 rounded-full px-2.5 text-xs data-[state=active]:bg-white data-[state=active]:text-slate-950 sm:px-3 xl:px-4"><Library className="size-3.5" /><span className="hidden lg:inline">Teams</span></TabsTrigger>
            <TabsTrigger value="builder" aria-label="Team Builder" title="Team Builder" className="gap-2 rounded-full px-2.5 text-xs data-[state=active]:bg-white data-[state=active]:text-slate-950 sm:px-3 xl:px-4"><Hammer className="size-3.5" /><span className="hidden lg:inline">Team Builder</span></TabsTrigger>
            <TabsTrigger value="scouting" aria-label="Scouting" title="Scouting" className="gap-2 rounded-full px-2.5 text-xs data-[state=active]:bg-white data-[state=active]:text-slate-950 sm:px-3 xl:px-4"><ScanSearch className="size-3.5" /><span className="hidden lg:inline">Scouting</span></TabsTrigger>
            <TabsTrigger value="war-room" aria-label="War Room" title="War Room" className="gap-2 rounded-full px-2.5 text-xs data-[state=active]:bg-white data-[state=active]:text-slate-950 sm:px-3 xl:px-4"><Swords className="size-3.5" /><span className="hidden lg:inline">War Room</span></TabsTrigger>
          </TabsList>

          <div className="col-start-2 row-start-1 flex min-w-0 items-center justify-end gap-2 lg:col-start-3">
            <Badge variant="outline" role="status" aria-live="polite" aria-label={"Estado global de las bases: " + basesDetail} title={basesDetail} className={basesError ? "gap-1.5 whitespace-nowrap border-rose-300/15 bg-rose-300/7 text-rose-200" : basesLoading ? "gap-1.5 whitespace-nowrap border-white/10 text-slate-400" : "gap-1.5 whitespace-nowrap border-emerald-300/15 bg-emerald-300/7 text-emerald-300"}>{basesError ? <AlertTriangle className="size-3" /> : basesLoading ? <RefreshCw className="size-3 animate-spin" /> : <Database className="size-3" />}<span className="max-w-24 truncate xl:max-w-32">{basesDate || (basesError ? "Sin bases" : "Cargando")}</span></Badge>
            <Button type="button" variant="outline" size="sm" title="Actualizar todas las bases" aria-label="Actualizar todas las bases" disabled={globalRefresh.busy} onClick={() => void refreshAllDataSources()} className="h-8 gap-1.5 rounded-full border-cyan-300/20 bg-cyan-300/5 px-2 text-[10px] text-cyan-200"><RefreshCw className={globalRefresh.busy ? "size-3.5 animate-spin" : "size-3.5"} /><span className="hidden max-w-28 truncate 2xl:inline">{globalRefresh.busy ? globalRefresh.stage : "Actualizar bases"}</span></Button>
            <div className="hidden min-w-0 max-w-44 items-center gap-2 2xl:flex [&>button]:max-w-full">
            <ShowdownNamesDialog names={showdownNames} onSaved={setShowdownNames} />
            </div>
          </div>
        </div>
        {globalRefresh.tournaments || globalRefresh.busy || globalRefresh.results.length ? <div role="status" aria-live="polite" aria-label="Detalle de actualización de bases" className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 border-t border-white/5 px-4 py-1.5 text-[10px] text-slate-400">
          {globalRefresh.tournaments ? <Badge variant="outline" title={globalRefresh.tournaments.detail} className={globalRefresh.tournaments.stale ? "border-amber-300/20 bg-amber-300/8 text-amber-200" : "border-white/10 text-slate-400"}>Torneos · {globalRefresh.tournaments.stale ? "Caché de respaldo" : "Disponible"}</Badge> : null}
          {globalRefresh.busy ? <span className="text-cyan-200">Actualizando {globalRefresh.stage}…</span> : globalRefresh.results.length ? <span>{globalRefresh.results.every(result => result.ok) ? "Bases revisadas" : "Actualización parcial"}</span> : null}
          {globalRefresh.results.filter(result => result.source !== "Showdown" || !result.ok).map(result => <span key={result.source} title={result.detail} className={result.ok ? "text-emerald-300" : "text-amber-300"}>{result.ok ? "✓" : "!"} {result.source}{!result.ok || result.source === "OpenVGCengine" ? ": " + result.detail : ""}</span>)}
        </div> : null}
      </header>

      <main className="relative mx-auto w-full max-w-none px-3 py-6 sm:px-4 lg:px-5 lg:py-8">
        <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[520px] bg-[radial-gradient(circle_at_18%_12%,rgba(34,211,238,0.10),transparent_34%),radial-gradient(circle_at_82%_8%,rgba(217,70,239,0.09),transparent_34%)]" />
        <div className="mb-4 flex flex-wrap justify-end gap-2 lg:hidden"><ShowdownNamesDialog names={showdownNames} onSaved={setShowdownNames} /></div>

        <TabsContent value="compare" className="mt-0 outline-none">
          <section aria-label="Selección de equipos" className="relative mb-5 grid items-center gap-3 xl:grid-cols-[minmax(0,1fr)_72px_minmax(0,1fr)]">
            <TeamSelector label="Team A" value={left?.id ?? ""} groups={storedGroups} onChange={(leftVersionId) => setComparisonIds((current) => ({ ...current, leftVersionId }))} accent="cyan" onUseActive={() => setComparisonIds(current => ({ ...current, leftVersionId: "" }))} usingActive={!comparisonIds.leftVersionId} />
            <div className="mx-auto hidden size-14 items-center justify-center rounded-full border border-white/10 bg-slate-950 text-sm font-black italic tracking-tight text-white shadow-[0_0_35px_rgba(255,255,255,0.08)] xl:flex">VS</div>
            <TeamSelector label="Team B" value={right?.id ?? ""} groups={storedGroups} onChange={(rightVersionId) => setComparisonIds((current) => ({ ...current, rightVersionId }))} accent="violet" />
          </section>
          {left && right ? <div className="grid items-start gap-5 xl:grid-cols-2"><TeamPanel version={left} accent="cyan" onMatchCreated={refresh} /><TeamPanel version={right} accent="violet" onMatchCreated={refresh} /></div> : <div className="rounded-2xl border border-white/8 bg-slate-950/55 px-5 py-10 text-center text-sm text-slate-500">No hay equipos guardados para comparar. Guarda un equipo desde Team Builder.</div>}
        </TabsContent>

        <TabsContent value="library" className="mt-0 outline-none">
          <div className="grid items-start gap-5 lg:grid-cols-[310px_minmax(0,1fr)]">
            <aside className="min-w-0 rounded-[24px] border border-white/8 bg-slate-900/40 p-3 backdrop-blur-xl lg:sticky lg:top-24">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-3">
                <div className="min-w-0 flex-1 basis-36"><h2 className="flex items-center gap-2 text-sm font-black text-white"><BookOpen className="size-4 text-cyan-300" />Teams</h2><p className="mt-1 text-[10px] text-slate-600">{storedGroups.length} equipos · versiones inmutables · {teamFolders.length} carpetas</p></div>
                <div className="ml-auto flex max-w-full flex-none flex-wrap items-center justify-end gap-1.5"><ArchivedTeamsDialog teams={archivedTeams} onChanged={handleTeamArchiveChanged} /><CreateFolderDialog onCreated={handleFolderCreated} /><AddTeamDialog onCreated={handleTeamCreated} /></div>
              </div>
              <ScrollArea className="h-[calc(100vh-250px)] min-h-80 pr-2">
                <div className="space-y-2">
                  {storedGroups.length || teamFolders.length ? (
                    <>
                      {teamFolders.map((folder) => {
                        const teams = sortTeams(storedGroups.filter((team) => team.folderId === folder.id));
                        return (
                          <TeamFolderSection
                            key={folder.id}
                            folder={folder}
                            teamCount={teams.length}
                            onDropTeam={(teamId, folderId) => void moveTeam(teamId, folderId)}
                            onDropFolder={(folderId, targetFolderId, dropPosition) => void handleFolderReordered(folderId, targetFolderId, dropPosition)}
                            onRenamed={handleFolderRenamed}
                            onDeleted={handleFolderDeleted}
                            reorderDisabled={folderOrderSaving || teamOrderSaving}
                          >
                            {teams.map((team) => (
                              <TeamOrderItem
                                key={team.id}
                                teamId={team.id}
                                onDropTeam={(teamId, targetTeamId, dropPosition) => void handleTeamReordered(teamId, targetTeamId, dropPosition)}
                                disabled={teamOrderSaving || folderOrderSaving}
                              >
                                <LibraryCard team={team} folders={teamFolders} selected={team.id === libraryTeam?.id} onClick={() => selectLibraryTeam(team)} onMove={(folderId) => void moveTeam(team.id, folderId)} />
                              </TeamOrderItem>
                            ))}
                          </TeamFolderSection>
                        );
                      })}
                      <TeamFolderSection
                        folder={null}
                        teamCount={unfiledTeams.length}
                        onDropTeam={(teamId, folderId) => void moveTeam(teamId, folderId)}
                        onDropFolder={(folderId, targetFolderId, dropPosition) => void handleFolderReordered(folderId, targetFolderId, dropPosition)}
                        onRenamed={handleFolderRenamed}
                        onDeleted={handleFolderDeleted}
                        reorderDisabled={folderOrderSaving || teamOrderSaving}
                      >
                        {unfiledTeams.map((team) => (
                          <TeamOrderItem
                            key={team.id}
                            teamId={team.id}
                            onDropTeam={(teamId, targetTeamId, dropPosition) => void handleTeamReordered(teamId, targetTeamId, dropPosition)}
                            disabled={teamOrderSaving || folderOrderSaving}
                          >
                            <LibraryCard team={team} folders={teamFolders} selected={team.id === libraryTeam?.id} onClick={() => selectLibraryTeam(team)} onMove={(folderId) => void moveTeam(team.id, folderId)} />
                          </TeamOrderItem>
                        ))}
                      </TeamFolderSection>
                    </>
                  ) : <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-8 text-center"><BookOpen className="mx-auto size-6 text-slate-700" /><p className="mt-3 text-xs font-semibold text-slate-400">No hay Teams guardados</p><p className="mt-1 text-[10px] leading-4 text-slate-600">Agrega un equipo o créalo desde Team Builder.</p></div>}
                </div>
              </ScrollArea>
            </aside>
            <div className="min-w-0">
              {libraryTeam && libraryVersion ? <><div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/8 bg-slate-950/60 p-3"><div><p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-500">Equipo seleccionado</p><p className="mt-1 text-sm font-bold text-white">{libraryTeam.name}</p></div><div className="flex flex-wrap items-center gap-2">{explicitLibraryTeam ? <Button type="button" variant="outline" size="sm" onClick={() => { setLibraryTeamId(""); setLibraryVersionId(""); }} className="border-cyan-300/15 text-cyan-200">Usar equipo activo</Button> : null}<Select value={libraryVersion.id} onValueChange={(value) => { setLibraryTeamId(libraryTeam.id); setLibraryVersionId(value); }}><SelectTrigger className="min-w-44 border-white/10 bg-white/4 sm:min-w-48"><SelectValue /></SelectTrigger><SelectContent className="border-white/10 bg-slate-950 text-slate-200">{libraryTeam.versions.map((version) => <SelectItem key={version.id} value={version.id}>Versión {formatVersion(version)} · {version.games} G</SelectItem>)}</SelectContent></Select><NewVersionDialog team={libraryTeam} onCreated={(version) => { handleVersionCreated(version); setLibraryTeamId(version.teamId); }} /><ArchiveTeamDialog key={libraryTeam.id} team={libraryTeam} onChanged={handleTeamArchiveChanged} /></div></div><TeamPanel version={libraryVersion} accent="cyan" onMatchCreated={refresh} extraAction={<div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => openInWarRoom(libraryVersion)} className="gap-2 rounded-full border-rose-300/15 bg-rose-300/5 text-rose-100"><Swords className="size-4" />Enviar a War Room</Button><Button variant="outline" onClick={() => openInBuilder(libraryVersion)} className="gap-2 rounded-full border-cyan-300/15 bg-cyan-300/5 text-cyan-100"><Hammer className="size-4" />Editar en Builder</Button></div>} /></> : <div className="rounded-2xl border border-white/8 bg-slate-950/55 px-5 py-12 text-center"><BookOpen className="mx-auto size-7 text-slate-700" /><p className="mt-3 text-sm font-semibold text-slate-400">Todavía no hay equipos guardados</p><p className="mt-1 text-xs text-slate-600">Crea tu primer Team para ver aquí sus versiones, estadísticas e historial.</p></div>}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="builder" forceMount className="mt-0 outline-none">
          <TeamBuilder key={builderImport ? `tournament-${builderImport.token}` : builderDraft ? `war-room-${builderDraft.token}` : builderVersionId} groups={storedGroups} activeVersion={activeVersion} initialVersion={builderDraft?.version ?? versions.find((version) => version.id === builderVersionId)} initialImport={builderImport ?? undefined} onTeamCreated={handleBuilderTeamCreated} onVersionCreated={handleVersionCreated} onOpenWarRoom={openInWarRoom} />
        </TabsContent>

        <TabsContent value="scouting" className="mt-0 outline-none">
          <ScoutingView onTournamentTeamImport={importTournamentTeam} />
        </TabsContent>

        {warRoomMounted ? (
          <TabsContent value="war-room" forceMount className="mt-0 outline-none">
            <WarRoom key={warRoomTeam ? `team-${warRoomTeam.token}` : "war-room"} groups={storedGroups} activeVersion={activeVersion} initialTeam={warRoomTeam?.team} onOpenBuilder={openWarRoomDraftInBuilder} />
          </TabsContent>
        ) : null}
      </main>
      <footer className="border-t border-white/7 px-4 py-5 text-center text-[10px] text-slate-700">Like No One Ever Was · evidencia de Pokémon Showdown, VGCPastes y Battle Data · los índices orientan decisiones, no predicen victorias</footer>
    </Tabs>
  );
}
