import { toId } from "./pokemon-data";
import { CHAMPIONS_REGULATION, CHAMPIONS_REGULATION_CACHE_ID } from "./champions-regulation.mjs";

export const WAR_ROOM_CURRENT_FORMAT_ID = `champions-${CHAMPIONS_REGULATION_CACHE_ID}` as const;
const md = CHAMPIONS_REGULATION === "M-D";

const ALL_REGULATIONS = [
  { formatId: "champions-m-d", formatLabel: "Champions M-D", shortLabel: "M-D", regulationWeight: 1, historical: false, setEvidenceEligible: true },
  { formatId: "champions-m-c", formatLabel: "Champions M-C", shortLabel: "M-C", regulationWeight: md ? 0.65 : 1, historical: md, setEvidenceEligible: true },
  { formatId: "champions-m-b", formatLabel: "Champions M-B", shortLabel: "M-B", regulationWeight: md ? 0.45 : 0.65, historical: true, setEvidenceEligible: true },
  { formatId: "champions-m-a", formatLabel: "Champions M-A", shortLabel: "M-A", regulationWeight: md ? 0.30 : 0.45, historical: true, setEvidenceEligible: true },
  { formatId: "sv-regulation-i", formatLabel: "SV Regulation I", shortLabel: "SV-I", regulationWeight: 0.2, historical: true, setEvidenceEligible: false },
] as const;
export const WAR_ROOM_REGULATION_EVIDENCE = ALL_REGULATIONS.filter(entry => md || entry.formatId !== "champions-m-d");
export type WarRoomRegulationEvidence = (typeof WAR_ROOM_REGULATION_EVIDENCE)[number];
export const WAR_ROOM_HISTORICAL_REGULATIONS = WAR_ROOM_REGULATION_EVIDENCE.filter(entry => entry.historical);

export function getWarRoomRegulationEvidence(formatId: unknown): WarRoomRegulationEvidence | null {
  if (typeof formatId !== "string") return null;
  return WAR_ROOM_REGULATION_EVIDENCE.find(entry => entry.formatId === formatId) ?? null;
}

export function inferWarRoomRegulationEvidence(format: unknown): WarRoomRegulationEvidence | null {
  if (typeof format !== "string") return null;
  const key = toId(format);
  for (const reg of WAR_ROOM_REGULATION_EVIDENCE) {
    const id = toId(reg.formatId);
    const short = toId(reg.shortLabel);
    if (key === short || key.includes(id)) return reg;
  }
  if (key === "regulationi") return getWarRoomRegulationEvidence("sv-regulation-i");
  return null;
}
