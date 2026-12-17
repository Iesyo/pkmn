import type { TeamGroup, TeamVersion } from "./types";

export type ActiveTeamMode = "latest-version" | "latest-replay";

export function normalizeActiveTeamMode(value: unknown): ActiveTeamMode {
  return value === "latest-replay" ? "latest-replay" : "latest-version";
}

// SQLite CURRENT_TIMESTAMP is UTC, although it has no offset in its text form.
function timestamp(value: string | undefined): number {
  if (!value) return -Infinity;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)
    ? value.replace(" ", "T") + "Z" : value;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : -Infinity;
}

export function resolveActiveTeam(groups: TeamGroup[], mode: ActiveTeamMode): {
  version: TeamVersion | undefined;
  source: ActiveTeamMode;
} {
  const versions = groups.flatMap(group => group.versions).filter(version => !version.demo);
  let latest = versions[0];
  let replayVersion: TeamVersion | undefined;
  let latestSave = -Infinity;
  let latestOrder = -Infinity;
  for (const version of versions) {
    if (!latest || timestamp(version.createdAt) > timestamp(latest.createdAt)) latest = version;
    if (mode !== "latest-replay") continue;
    for (const match of version.matches) {
      if (!match.hasReplayArtifact && !match.replayUrl?.trim()) continue;
      const saved = timestamp(match.savedAt);
      if (!Number.isFinite(saved)) continue;
      const order = match.saveOrder ?? -Infinity;
      if (saved > latestSave || (saved === latestSave && order > latestOrder)) {
        latestSave = saved;
        latestOrder = order;
        replayVersion = version;
      }
    }
  }
  return replayVersion ? { version: replayVersion, source: "latest-replay" }
    : { version: latest, source: "latest-version" };
}
