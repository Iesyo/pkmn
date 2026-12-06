import { toId } from "./pokemon-data";
import { CHAMPIONS_REGULATION, CHAMPIONS_REGULATION_CACHE_ID } from "./champions-regulation.mjs";

export const WAR_ROOM_CURRENT_FORMAT_ID = `champions-${CHAMPIONS_REGULATION_CACHE_ID}` as const;
const activeLetter = /^M-([A-Z])$/.exec(CHAMPIONS_REGULATION)?.[1] ?? "C";
const recencyWeights = [1, 0.65, 0.45, 0.30];
export const WAR_ROOM_REGULATION_EVIDENCE = [
  ...Array.from({length: activeLetter.charCodeAt(0) - 64}, (_, index) => {
    const shortLabel = "M-" + String.fromCharCode(activeLetter.charCodeAt(0) - index);
    return {
      formatId: "champions-" + shortLabel.toLowerCase(), formatLabel: "Champions " + shortLabel,
      shortLabel, regulationWeight: recencyWeights[index] ?? 0.2,
      historical: index !== 0, setEvidenceEligible: true,
    };
  }),
  { formatId: "sv-regulation-i", formatLabel: "SV Regulation I", shortLabel: "SV-I", regulationWeight: 0.2, historical: true, setEvidenceEligible: false },
];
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
