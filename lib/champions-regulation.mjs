import release from "./champions-release.json" with { type: "json" };
import { REQUIRED_M_D_SPECIES, REQUIRED_M_D_ITEMS, MD_SHOWDOWN_REVISION, MD_CALC_REVISION, MD_START } from "./champions-md-manifest.mjs";

const activeMd = release.regulation === "M-D";
export const CHAMPIONS_REGULATION = activeMd ? "M-D" : "M-C";
export const CHAMPIONS_PREVIOUS_REGULATION = activeMd ? "M-C" : "M-B";
export const CHAMPIONS_REGULATION_CACHE_ID = activeMd ? "m-d" : "m-c";
export const CHAMPIONS_REGULATION_STARTED_AT = activeMd ? MD_START : "2026-09-09T02:00:00.000Z";
export const CHAMPIONS_REGULATION_SOURCE = activeMd ? "https://champions-news.pokemon-home.com/en/page/878.html" : "https://www.pokemon.com/us/news/get-ready-for-regulation-set-m-c-in-pokemon-champions";
export const CHAMPIONS_SHOWDOWN_COMMIT = activeMd ? MD_SHOWDOWN_REVISION : "d3de52a17868aa22e6f5af251a68b86f573b75b1";
export const CHAMPIONS_CALC_COMMIT = activeMd ? MD_CALC_REVISION : "111407c919c2c886688db704ae97376e768b72e4";
export const CHAMPIONS_MD_VGCPASTES_GID = activeMd && /^\d+$/.test(release.vgcPastesMdGid) ? release.vgcPastesMdGid : "";
export const SHOWDOWN_SNAPSHOT_SCHEMA = 4;
export const CHAMPIONS_REGULATION_SNAPSHOT_ERROR_CODE = "CHAMPIONS_REGULATION_SNAPSHOT_INCOMPLETE";

// Showdown represents selectable formes as separate IDs. These 35 entries are
// the complete M-B -> M-C legality delta, including regional/cosmetic formes
// and the six newly legal Mega formes.
const M_C_SPECIES = Object.freeze([
  "wigglytuff",
  "persian",
  "persianalola",
  "farfetchd",
  "mrmime",
  "swalot",
  "absolmegaz",
  "salamence",
  "salamencemega",
  "garchompmegaz",
  "lucariomegaz",
  "gogoat",
  "golisopod",
  "golisopodmega",
  "rillaboom",
  "cinderace",
  "inteleon",
  "thievul",
  "toxtricity",
  "toxtricitylowkey",
  "grapploct",
  "perrserker",
  "sirfetchd",
  "pincurchin",
  "indeedee",
  "indeedeef",
  "pawmot",
  "arboliva",
  "squawkabilly",
  "squawkabillyblue",
  "squawkabillyyellow",
  "squawkabillywhite",
  "mabosstiff",
  "baxcalibur",
  "baxcaliburmega",
]);

const M_C_ITEMS = Object.freeze([
  "absolitez",
  "baxcalibrite",
  "garchompitez",
  "golisopite",
  "leek",
  "lucarionitez",
  "salamencite",
  "airballoon",
  "bindingband",
  "ejectbutton",
  "electricseed",
  "grassyseed",
  "mistyseed",
  "normalgem",
  "psychicseed",
  "redcard",
  "rockyhelmet",
  "terrainextender",
]);

export const CHAMPIONS_REQUIRED_SPECIES_IDS = Object.freeze(activeMd ? [...new Set([...M_C_SPECIES, ...REQUIRED_M_D_SPECIES])] : M_C_SPECIES);
export const CHAMPIONS_REQUIRED_ITEM_IDS = Object.freeze(activeMd ? [...new Set([...M_C_ITEMS, ...REQUIRED_M_D_ITEMS])] : M_C_ITEMS);

// damage-calc landed the six formes before Showdown finalized M-C. Keeping the
// abilities from the regulation source here bridges that short upstream lag;
// the selected base ability is retained only when the Mega forme allows it.
export const CHAMPIONS_M_C_MEGA_ABILITIES = Object.freeze({
  "Absol-Mega-Z": Object.freeze(["Sharpness"]),
  "Salamence-Mega": Object.freeze(["Aerilate"]),
  "Garchomp-Mega-Z": Object.freeze(["Levitate"]),
  "Lucario-Mega-Z": Object.freeze(["Aura Guard"]),
  "Golisopod-Mega": Object.freeze(["Tough Claws"]),
  "Baxcalibur-Mega": Object.freeze(["Thermal Exchange", "Ice Body"]),
});

export const CHAMPIONS_MEGA_ABILITIES = Object.freeze({
  ...CHAMPIONS_M_C_MEGA_ABILITIES,
  "Heatran-Mega": Object.freeze(["Water Compaction"]),
  "Latias-Mega": Object.freeze(["Levitate"]),
  "Latios-Mega": Object.freeze(["Levitate"]),
  "Tatsugiri-Curly-Mega": Object.freeze(["Special Order"]),
  "Tatsugiri-Droopy-Mega": Object.freeze(["Special Order"]),
  "Tatsugiri-Stretchy-Mega": Object.freeze(["Special Order"]),
  ...(activeMd ? release.megaAbilities : {}),
});

export function championsRegulationSnapshotIssues(snapshot) {
  const species = new Set(snapshot?.formats?.champions ?? []);
  const items = new Set(snapshot?.itemFormats?.champions ?? []);
  const missingSpecies = CHAMPIONS_REQUIRED_SPECIES_IDS.filter((id) => !species.has(id) || !snapshot?.species?.[id]);
  const missingItems = CHAMPIONS_REQUIRED_ITEM_IDS.filter((id) => !items.has(id) || !snapshot?.items?.[id]);
  return { missingSpecies, missingItems };
}

export function detectChampionsRegulation(snapshot) {
  const { missingSpecies, missingItems } = championsRegulationSnapshotIssues(snapshot);
  if (!missingSpecies.length && !missingItems.length) return CHAMPIONS_REGULATION;
  if (!activeMd) return "M-B";
  const species = new Set(snapshot?.formats?.champions ?? []);
  const items = new Set(snapshot?.itemFormats?.champions ?? []);
  return M_C_SPECIES.every(id => species.has(id) && snapshot?.species?.[id]) && M_C_ITEMS.every(id => items.has(id) && snapshot?.items?.[id]) ? "M-C" : "M-B";
}

export class ChampionsRegulationSnapshotError extends Error {
  constructor(missingSpecies, missingItems) {
    const details = [
      missingSpecies.length ? `Pokémon: ${missingSpecies.join(", ")}` : "",
      missingItems.length ? `objetos: ${missingItems.join(", ")}` : "",
    ].filter(Boolean).join("; ");
    super(
      `Showdown todavía no expone la Regulación ${CHAMPIONS_REGULATION} completa${details ? ` (${details})` : ""}.`,
    );
    this.name = "ChampionsRegulationSnapshotError";
    this.code = CHAMPIONS_REGULATION_SNAPSHOT_ERROR_CODE;
    this.missingSpecies = [...missingSpecies];
    this.missingItems = [...missingItems];
  }
}

export function isChampionsRegulationSnapshotError(error) {
  return Boolean(
    error
    && typeof error === "object"
    && error.code === CHAMPIONS_REGULATION_SNAPSHOT_ERROR_CODE,
  );
}

export function assertChampionsRegulationSnapshot(snapshot) {
  const { missingSpecies, missingItems } = championsRegulationSnapshotIssues(snapshot);
  const metadataRegulation = snapshot?.metadata?.regulation;
  const revisionReady = !activeMd || snapshot?.metadata?.sourceRevision === MD_SHOWDOWN_REVISION;
  if (metadataRegulation === CHAMPIONS_REGULATION && missingSpecies.length === 0 && missingItems.length === 0 && revisionReady) return;

  throw new ChampionsRegulationSnapshotError(missingSpecies, missingItems);
}
