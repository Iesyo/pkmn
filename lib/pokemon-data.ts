import type { PokemonType } from "./types";
import pokemonTypeIndex from "./pokemon-type-index.json";

export const SHOWDOWN_SNAPSHOT = {
  source: "Pokémon Showdown data",
  label: "Regulación M-C · snapshot 2026-09",
  url: "https://github.com/smogon/pokemon-showdown/tree/master/data",
} as const;

export function toId(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

const speciesTypes: Record<string, PokemonType[]> = {
  kleavor: ["Bug", "Rock"],
  miraidon: ["Electric", "Dragon"],
  incineroar: ["Fire", "Dark"],
  ogerponwellspring: ["Grass", "Water"],
  farigiraf: ["Normal", "Psychic"],
  urshifurapidstrike: ["Fighting", "Water"],
  urshifurapid: ["Fighting", "Water"],
  koraidon: ["Fighting", "Dragon"],
  fluttermane: ["Ghost", "Fairy"],
  rillaboom: ["Grass"],
  ragingbolt: ["Electric", "Dragon"],
  amoonguss: ["Grass", "Poison"],
  chiyu: ["Dark", "Fire"],
  calyrexshadow: ["Psychic", "Ghost"],
  calyrexice: ["Psychic", "Ice"],
  ironhands: ["Fighting", "Electric"],
  tornadus: ["Flying"],
  landorustherian: ["Ground", "Flying"],
  whimsicott: ["Grass", "Fairy"],
  pelipper: ["Water", "Flying"],
  archaludon: ["Steel", "Dragon"],
  chienpao: ["Dark", "Ice"],
  dragonite: ["Dragon", "Flying"],
  gholdengo: ["Steel", "Ghost"],
  indeedeef: ["Psychic", "Normal"],
  indeedee: ["Psychic", "Normal"],
  ursalunabloodmoon: ["Ground", "Normal"],
  ironcrown: ["Steel", "Psychic"],
  terapagos: ["Normal"],
  zamazentacrowned: ["Fighting", "Steel"],
  groudon: ["Ground"],
  kyogre: ["Water"],
};

const catalogLabels: Record<string, string> = {
  kleavor: "Kleavor", miraidon: "Miraidon", incineroar: "Incineroar",
  ogerponwellspring: "Ogerpon-Wellspring", farigiraf: "Farigiraf",
  urshifurapidstrike: "Urshifu-Rapid-Strike", koraidon: "Koraidon",
  fluttermane: "Flutter Mane", rillaboom: "Rillaboom", ragingbolt: "Raging Bolt",
  amoonguss: "Amoonguss", chiyu: "Chi-Yu", calyrexshadow: "Calyrex-Shadow",
  calyrexice: "Calyrex-Ice", ironhands: "Iron Hands", tornadus: "Tornadus",
  landorustherian: "Landorus-Therian", whimsicott: "Whimsicott", pelipper: "Pelipper",
  archaludon: "Archaludon", chienpao: "Chien-Pao", dragonite: "Dragonite",
  gholdengo: "Gholdengo", indeedeef: "Indeedee-F", indeedee: "Indeedee",
  ursalunabloodmoon: "Ursaluna-Bloodmoon", ironcrown: "Iron Crown", terapagos: "Terapagos",
  zamazentacrowned: "Zamazenta-Crowned", groudon: "Groudon", kyogre: "Kyogre",
};

export const POKEMON_CATALOG = Object.keys(speciesTypes).map((id) => ({
  name: catalogLabels[id] ?? id,
  types: speciesTypes[id],
}));

const moveTypes: Record<string, PokemonType> = {
  stoneaxe: "Rock",
  xscissor: "Bug",
  closecombat: "Fighting",
  uturn: "Bug",
  electrodrift: "Electric",
  dracometeor: "Dragon",
  voltswitch: "Electric",
  protect: "Normal",
  fakeout: "Normal",
  flareblitz: "Fire",
  knockoff: "Dark",
  partingshot: "Dark",
  ivycudgel: "Water",
  hornleech: "Grass",
  followme: "Normal",
  spikyshield: "Grass",
  trickroom: "Psychic",
  psychic: "Psychic",
  helpinghand: "Normal",
  surgingstrikes: "Water",
  aquajet: "Water",
  detect: "Fighting",
  collisioncourse: "Fighting",
  flamecharge: "Fire",
  dragonclaw: "Dragon",
  moonblast: "Fairy",
  shadowball: "Ghost",
  icywind: "Ice",
  grassyglide: "Grass",
  woodhammer: "Grass",
  thunderclap: "Electric",
  snarl: "Dark",
  spore: "Grass",
  ragepowder: "Bug",
  pollenpuff: "Bug",
  heatwave: "Fire",
  darkpulse: "Dark",
  overheat: "Fire",
  bodypress: "Fighting",
  heavyslam: "Steel",
  behemothbash: "Steel",
  earthpower: "Ground",
  hypervoice: "Normal",
  dazzlinggleam: "Fairy",
  expandingforce: "Psychic",
};

const moveLabels: Record<string, string> = {
    stoneaxe: "Stone Axe", xscissor: "X-Scissor", closecombat: "Close Combat", uturn: "U-turn",
    electrodrift: "Electro Drift", dracometeor: "Draco Meteor", voltswitch: "Volt Switch",
    fakeout: "Fake Out", flareblitz: "Flare Blitz", knockoff: "Knock Off", partingshot: "Parting Shot",
    ivycudgel: "Ivy Cudgel", hornleech: "Horn Leech", followme: "Follow Me", spikyshield: "Spiky Shield",
    trickroom: "Trick Room", helpinghand: "Helping Hand", surgingstrikes: "Surging Strikes",
    aquajet: "Aqua Jet", collisioncourse: "Collision Course", flamecharge: "Flame Charge",
    dragonclaw: "Dragon Claw", moonblast: "Moonblast", shadowball: "Shadow Ball", icywind: "Icy Wind",
    grassyglide: "Grassy Glide", woodhammer: "Wood Hammer", thunderclap: "Thunderclap",
    ragepowder: "Rage Powder", pollenpuff: "Pollen Puff", heatwave: "Heat Wave",
    darkpulse: "Dark Pulse", bodypress: "Body Press", heavyslam: "Heavy Slam",
    behemothbash: "Behemoth Bash", earthpower: "Earth Power", hypervoice: "Hyper Voice",
    dazzlinggleam: "Dazzling Gleam", expandingforce: "Expanding Force",
};

export const MOVE_CATALOG = Object.keys(moveTypes).map((id) => {
  const spaced = id.replace(/([a-z])([A-Z])/g, "$1 $2");
  const known = moveLabels[id];
  return known ?? spaced.charAt(0).toUpperCase() + spaced.slice(1);
}).sort();

const statusMoves = new Set([
  "protect",
  "detect",
  "partingshot",
  "followme",
  "spikyshield",
  "trickroom",
  "helpinghand",
  "spore",
  "ragepowder",
]);

const spriteAliases: Record<string, string> = {
  urshifurapidstrike: "urshifu-rapidstrike",
  urshifurapid: "urshifu-rapidstrike",
  ogerponwellspring: "ogerpon-wellspring",
  calyrexshadow: "calyrex-shadow",
  calyrexice: "calyrex-ice",
  landorustherian: "landorus-therian",
  indeedeef: "indeedee-f",
  ursalunabloodmoon: "ursaluna-bloodmoon",
  zamazentacrowned: "zamazenta-crowned",
};

// Most Showdown forms use `<base>-<forme>` as their sprite slug even though
// the battle ID removes punctuation (Floette-Eternal -> floetteeternal). These
// are actual species names whose hyphen belongs to the base name, so they must
// keep the compact battle ID instead of being interpreted as forms.
const hyphenatedBaseSpriteIds = new Set([
  "nidoranf",
  "nidoranm",
  "hooh",
  "porygonz",
  "jangmoo",
  "hakamoo",
  "kommoo",
  "wochien",
  "chienpao",
  "tinglu",
  "chiyu",
]);

const megaSpriteAliases: Record<string, string> = {
  floetteeternalmega: "floette-mega",
  meowsticmmega: "meowstic-mmega",
  meowsticmega: "meowstic-mmega",
  meowsticfmega: "meowstic-fmega",
  magearnaoriginalmega: "magearna-originalmega",
  tatsugiricurlymega: "tatsugiri-curlymega",
  tatsugirimega: "tatsugiri-curlymega",
  tatsugiridroopymega: "tatsugiri-droopymega",
  tatsugiristretchymega: "tatsugiri-stretchymega",
};

const animatedMegaSpriteIds = new Set([
  "malamarmega",
  "raichumegax",
  "raichumegay",
]);

const conditionalEffects: Record<string, string> = {
  levitate: "Levitate: inmunidad condicional a Ground",
  flashfire: "Flash Fire: inmunidad condicional a Fire",
  waterabsorb: "Water Absorb: inmunidad condicional a Water",
  stormdrain: "Storm Drain: inmunidad condicional a Water",
  lightningrod: "Lightning Rod: inmunidad condicional a Electric",
  motordrive: "Motor Drive: inmunidad condicional a Electric",
  sapsipper: "Sap Sipper: inmunidad condicional a Grass",
  airballoon: "Air Balloon: inmunidad temporal a Ground",
};

export function getSpeciesTypes(species: string): PokemonType[] {
  const id = toId(species);
  const types = (pokemonTypeIndex.species as Record<string, PokemonType[]>)[id] ?? speciesTypes[id];
  return types ? [...types] : [];
}

export function getStoredSpeciesTypes(species: string, stored: PokemonType[]): PokemonType[] {
  const known = getSpeciesTypes(species);
  if (!stored.length) return known;
  // Older imports used Normal when the species was absent from the small
  // hand-written catalog. Repair those rows on read without rewriting versions.
  if (stored.length === 1 && stored[0] === "Normal" && known.length && (known.length !== 1 || known[0] !== "Normal")) {
    return known;
  }
  return stored;
}

export function getMoveData(move: string) {
  const id = toId(move);
  const known = (pokemonTypeIndex.moves as unknown as Record<string, [PokemonType, boolean]>)[id];
  return {
    type: known?.[0] ?? moveTypes[id] ?? null,
    damaging: known?.[1] ?? !statusMoves.has(id),
  };
}

function getMegaSpriteSlug(species: string) {
  const explicit = megaSpriteAliases[toId(species)];
  if (explicit) return explicit;
  const match = species.match(/^(.*)-Mega(?:-?([XYZ]))?$/i);
  if (!match) return null;
  const base = match[1].toLowerCase().replace(/[^a-z0-9-]+/g, "");
  const variant = match[2]?.toLowerCase();
  return variant ? `${base}-mega${variant}` : `${base}-mega`;
}

function getFormSpriteSlug(species: string) {
  const id = toId(species);
  if (hyphenatedBaseSpriteIds.has(id) || !species.includes("-")) return id;

  const [base, ...formeParts] = species.split("-").map((part) => part.trim()).filter(Boolean);
  if (!base || !formeParts.length) return id;
  return `${toId(base)}-${toId(formeParts.join("-"))}`;
}

export function getSpriteUrl(species: string) {
  const id = toId(species);
  const slug = getMegaSpriteSlug(species) ?? spriteAliases[id] ?? getFormSpriteSlug(species);
  if (animatedMegaSpriteIds.has(id)) {
    // Some current Z-A Megas are available in Showdown's animated catalog
    // before they reach the Gen 5-style static catalog.
    return `https://play.pokemonshowdown.com/sprites/ani/${slug}.gif`;
  }

  // The Gen 5-style static catalog is the default because it is visually
  // consistent across the rest of the app. Mega X/Y/Z use -megax/-megay/-megaz.
  return `https://play.pokemonshowdown.com/sprites/gen5/${slug}.png`;
}

/** Ordered sprite catalogs, keeping the actual form before any base fallback. */
export function getSpriteCandidates(species: string): {url:string;fallback:boolean}[] {
  const root="https://play.pokemonshowdown.com/sprites/";
  const primary=getSpriteUrl(species);
  const slug=getMegaSpriteSlug(species)??spriteAliases[toId(species)]??getFormSpriteSlug(species);
  const base=species.replace(/-Mega(?:-?[XYZ])?$/i,"");
  const baseName=toId(base)==="tatsugiricurly"?"Tatsugiri":toId(base)==="meowsticm"?"Meowstic":base;
  const exact=[primary,root+"gen5/"+slug+".png",root+"gen5ani/"+slug+".gif",root+"ani/"+slug+".gif",root+"home/"+slug+".png"];
  const all=[...exact.map(url=>({url,fallback:false})),...(base!==species?[{url:getSpriteUrl(baseName),fallback:true}]:[])];
  return all.filter((x,i)=>all.findIndex(y=>y.url===x.url)===i);
}

export function getConditionalEffect(ability: string, item: string) {
  return [conditionalEffects[toId(ability)], conditionalEffects[toId(item)]].filter(
    (value): value is string => Boolean(value),
  );
}
