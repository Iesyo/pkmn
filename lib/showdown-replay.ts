import { toId } from "./pokemon-data";
import { POKEMON_TYPES, type MatchResult, type MatchSource, type PokemonType, type ScoutingDamageObservation, type ScoutingPokemonEvidence } from "./types";

type PlayerSlot = "p1" | "p2";

export interface ReplayCaptureIssue {
  severity: string;
  message: string;
  frame?: number | null;
  alternatives?: string[];
  proposed_change?: string | null;
}

export interface ShowdownReplayDocument {
  log: string;
  inputlog?: string | null;
  uploadtime?: number | string | null;
  p1?: string;
  p2?: string;
  p1rating?: unknown;
  p2rating?: unknown;
  format?: string;
  // Segundo corte de Roku, 26 sep: `review_capture` (backend) ya adjunta
  // sus incidencias needs_review al replay real -esto las trae hasta acá
  // para que `importShowdownReplay` las sume a `warnings`, visibles antes
  // de confirmar la partida.
  issues?: ReplayCaptureIssue[];
  // Quinto corte de Roku, 26 sep: constancia positiva de que `issues`
  // viene de una corrida real del reconciliador actual (backend,
  // `reconcile.RECONCILE_VERSION`) -un artefacto de job viejo, de antes
  // de que `issues` existiera, no la trae. `hasCurrentReconciliation`
  // exige esto explícitamente: ausencia de `issues` nunca se lee como
  // "revisado, sin hallazgos".
  reconciliation_version?: string | null;
  source_battle_index?: number | null;
  ledger_source?: Record<string, unknown> | null;
}

// Historia de la validación COL-102 conservada para sus replays archivados.
// El motor vigente usa LEDGER_VERSION en champions_replay/ledger_pipeline.py;
// actualizar esa marca y CHAMPIONS_RECONCILIATION_VERSION juntas.
//
// r6, reapertura estructural del 26 sep: `_state_findings` (reconcile.py)
// ahora detecta la reentrada al slot donde la misma especie se acaba de
// debilitar (job real `10a7fba6fda04585`, partidas 1 y 5).
//
// r7, corte de Roku sobre el commit `afee177` (mismo día): quitada la
// fabricación de HP en `showdown._with_known_health` -un switch/drag con
// "0/max" ya no se convierte en "max/max"- y `_state_findings` ahora
// detecta cualquier switch/drag serializado con 0 PS reales que no venga
// justo tras el `faint` confirmado de esa misma especie en ese slot
// (`entrada_a_cero`), no sólo la reentrada de identidad ya cubierta por
// `reentrada_debilitado`.
//
// r8, corte de Roku sobre el commit `ff9e53f` (mismo día): un switch/drag
// sin lectura propia ni previa que cae al máximo -o a "100/100"- sostenido
// sólo por una lectura FUTURA o por ninguna lectura en absoluto ahora
// también trae su propia incidencia `blocking` (backend,
// `showdown._unsupported_health_issues`); antes quedaba "verificado" sin
// marca. Cualquier replay marcado con `col102-r7` -o antes- necesita
// pasar otra vez por esta versión.
//
// r9, reversión de Ies sobre r8 (mismo día): la incidencia `blocking` de
// r8 disparaba también en cualquier entrada SIN historial previo en
// absoluto, incluidos los dos líderes de cada combate -el HUD nunca
// muestra un número en el instante neutral del switch-, así que ningún
// replay del job real pasaba el gate automático. Revertido: una entrada
// genuinamente nueva vuelve a caer al máximo sin incidencia; sólo sigue
// bloqueada una identidad que YA tenía historial en este combate y
// reaparece sin lectura (`entrada_a_cero`/`reentrada_debilitado`, sin
// cambios). Cualquier replay marcado `col102-r8` necesita pasar otra vez
// por esta versión.
//
// r10, corte de Roku sobre r9 (mismo día, quinta vuelta): aceptó no
// bloquear una identidad sin historial, pero encontró que el recuerdo de
// "qué identidad se debilitó en este slot" vivía sólo mientras nadie más
// lo ocupara -se perdía en cuanto otro Pokémon entraba de por medio, así
// que el propio debilitado podía "volver" después de ese ocupante sin
// que nada lo atrapara. `pipeline._revived_identity_issues` (backend)
// sigue la identidad por lado+especie, no por slot, y sobrevive a
// cualquier ocupante intermedio hasta el final del combate. Cualquier
// replay marcado `col102-r9` -o antes- necesita pasar otra vez por esta
// versión.
//
// r11, sexta vuelta (26 sep), job real `10a7fba6fda04585`, partida 3
// (Buss): `pipeline.review_capture` (backend) marcaba `blocking` cualquier
// lado con `selected` incompleto por igual. Confirmado con Ies (conocimiento
// directo del cliente) y verificado sobre los frames reales del job: el
// panel rival del selector nunca numera, resalta ni atenúa sus seis
// tarjetas en ningún frame, desde el "0/4" propio hasta la pantalla "VS" -la
// pantalla "Select 4 Pokémon to send into battle" sólo existe para quien
// graba. `p2.selected` sólo se completa observando switches reales durante
// el combate, así que bloquear por su ausencia exige un dato que este
// formato de vídeo nunca puede dar. Ahora sólo la selección propia
// (`p1.selected`, leída de una pantalla real con marcador 1-4) sigue
// bloqueando si queda incompleta; la del rival incompleta queda como aviso.
// Cualquier replay marcado `col102-r10` -o antes- puede llevar una
// incidencia `blocking` por selección rival incompleta que ya no aplica;
// hay que pasarlo otra vez por esta versión.
//
// r12: la selección propia incompleta tampoco bloquea por sí sola. Los
// documentos r11 ya verificaron las demás incidencias: se admite esa versión
// reclasificando exclusivamente su mensaje exacto de selección propia.
// El job nuevo certifica ambos autómatas. Los replays anteriores mantienen
// su validación histórica; no se les atribuye una ejecución de Ledger.
export const CHAMPIONS_RECONCILIATION_VERSION = "champions-ledger-v1";
const LEGACY_RECONCILIATION_VERSION = "col102-r12";
const PREVIOUS_SELECTION_RECONCILIATION_VERSION = "col102-r11";

export function hasCurrentReconciliation(document: ShowdownReplayDocument | null | undefined): boolean {
  return document?.reconciliation_version === CHAMPIONS_RECONCILIATION_VERSION
    || document?.reconciliation_version === LEGACY_RECONCILIATION_VERSION
    || document?.reconciliation_version === PREVIOUS_SELECTION_RECONCILIATION_VERSION;
}

interface ReplaySide {
  slot: PlayerSlot;
  name: string;
  initialRating: number | null;
  finalRating: number | null;
  team: string[];
  selected: string[];
  lead: string[];
  movesUsed: Record<string, string[]>;
}

export interface ImportedReplayMatch {
  replayUrl: string;
  origin: MatchSource;
  replayArtifact: ShowdownReplayDocument | null;
  result: MatchResult;
  playerName: string;
  opponentName: string;
  opponentSelected: string[];
  opponentPicks: string[];
  selected: string[];
  lead: string[];
  movesUsed: Record<string, string[]>;
  rating: number | null;
  playedAt: string | null;
  format: string;
  warnings: string[];
  // Roku, revisión del tercer corte, 26 sep: `warnings` aplana severidad,
  // frame y alternativas a texto plano -esto conserva la estructura para
  // que la UI decida qué mostrar y `hasBlockingIssues` pueda usarla para
  // bloquear el guardado, en vez de perderla en el camino.
  issues: ReplayCaptureIssue[];
  // Roku, revisión del cuarto corte, 26 sep: identifican el replay dentro
  // de su job de Champions -"Guardar partida" los manda a `createMatch`,
  // que vuelve a buscar el replay canónico ahí en vez de confiar en lo
  // que este objeto ya trae. `null` para partidas de Showdown o para un
  // archivo reconstruido importado a mano, sin job detrás.
  championsJobId: string | null;
  championsReplayNumber: number | null;
}

/** Roku, revisión del tercer corte, 26 sep: "Guardar partida" no revisaba
 * `issues` -una incidencia `severity: "blocking"` detectada por el
 * backend podía persistirse igual. Esta misma función la usa tanto el
 * botón (cliente) como `createMatch` (servidor, `db/queries.ts`) -una
 * sola fuente de verdad, para que el cliente no sea la única barrera. */
export function hasBlockingIssues(document: ShowdownReplayDocument | null | undefined): boolean {
  return (document?.issues ?? []).some((issue) => issue.severity === "blocking");
}

export interface ScoutingReplayEvidence {
  playerName: string;
  opponentName: string;
  pokemon: ScoutingPokemonEvidence[];
  observations: ScoutingDamageObservation[];
}

export class ReplayValidationError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "ReplayValidationError";
  }
}

export function normalizeShowdownReplayUrl(value: string) {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new ReplayValidationError("Pega un enlace válido de replay.pokemonshowdown.com.");
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "replay.pokemonshowdown.com" ||
    parsed.port ||
    parsed.username ||
    parsed.password
  ) {
    throw new ReplayValidationError("El replay debe pertenecer a replay.pokemonshowdown.com.");
  }

  const replayId = decodeURIComponent(parsed.pathname)
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.(?:json|log|inputlog)$/i, "");
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(replayId)) {
    throw new ReplayValidationError("La URL no contiene un identificador de replay válido.");
  }

  const replayUrl = `https://replay.pokemonshowdown.com/${replayId}`;
  return { replayId, replayUrl, jsonUrl: `${replayUrl}.json` };
}

const MAX_REPLAY_BYTES = 5_000_000;

function replayText(value: unknown, limit: number) {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized ? normalized.slice(0, limit) : undefined;
}

function normalizeReplayIssues(value: unknown, reconciliationVersion: string | null): ReplayCaptureIssue[] {
  if (!Array.isArray(value)) return [];
  const issues: ReplayCaptureIssue[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    const message = replayText(raw.message, 400);
    if (!message) continue;
    issues.push({
      severity: reconciliationVersion === PREVIOUS_SELECTION_RECONCILIATION_VERSION
        && /^La selección del jugador contiene [0-3]\/4 Pokémon\.$/.test(message)
        && raw.severity === "blocking"
        ? "warning"
        : replayText(raw.severity, 40) ?? "warning",
      message,
      frame: typeof raw.frame === "number" ? raw.frame : null,
      alternatives: Array.isArray(raw.alternatives)
        ? raw.alternatives.filter((item): item is string => typeof item === "string").slice(0, 10)
        : [],
      proposed_change: replayText(raw.proposed_change, 200) ?? null,
    });
  }
  return issues;
}

export function normalizeShowdownReplayDocument(value: unknown): ShowdownReplayDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ReplayValidationError("El replay reconstruido debe ser un documento JSON válido.");
  }
  const rawReplay = value as Record<string, unknown>;
  const log = Array.isArray(rawReplay.log)
    ? rawReplay.log.filter((line): line is string => typeof line === "string").join("\n")
    : typeof rawReplay.log === "string"
      ? rawReplay.log
      : "";
  const byteLength = new TextEncoder().encode(log).byteLength;
  if (byteLength > MAX_REPLAY_BYTES) {
    throw new ReplayValidationError("El replay excede el tamaño permitido.", 413);
  }
  if (!log.trim()) {
    throw new ReplayValidationError("El replay reconstruido no contiene un registro de batalla.", 422);
  }

  const reconciliationVersion = replayText(rawReplay.reconciliation_version, 40) ?? null;
  return {
    log,
    inputlog: replayText(rawReplay.inputlog, 10_000) ?? null,
    uploadtime: typeof rawReplay.uploadtime === "number" || typeof rawReplay.uploadtime === "string"
      ? rawReplay.uploadtime
      : null,
    p1: replayText(rawReplay.p1, 80),
    p2: replayText(rawReplay.p2, 80),
    p1rating: rawReplay.p1rating,
    p2rating: rawReplay.p2rating,
    format: replayText(rawReplay.format, 100),
    issues: normalizeReplayIssues(rawReplay.issues, reconciliationVersion),
    reconciliation_version: reconciliationVersion,
    source_battle_index: typeof rawReplay.source_battle_index === "number"
      && Number.isInteger(rawReplay.source_battle_index) && rawReplay.source_battle_index >= 0
      ? rawReplay.source_battle_index : null,
    ledger_source: rawReplay.ledger_source && typeof rawReplay.ledger_source === "object"
      && !Array.isArray(rawReplay.ledger_source)
      ? rawReplay.ledger_source as Record<string, unknown>
      : null,
  };
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderShowdownReplayHtml(value: unknown, replayId = "champions-reconstructed") {
  const document = normalizeShowdownReplayDocument(value);
  const title = escapeHtml(
    `${document.format || "Pokémon Champions"}: ${document.p1 || "Player 1"} vs. ${document.p2 || "Player 2"}`,
  );
  const safeId = escapeHtml(replayId);
  const protocol = document.log.replaceAll("/", "\\/");
  const embedVersion = Math.floor(Date.now() / 86_400_000);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="upgrade-insecure-requests" />
  <title>${title}</title>
  <style>
    html,body{font-family:Verdana,sans-serif;font-size:10pt;margin:0;padding:0;background:#eef2f5}
    body{padding:12px 0}.wrapper{max-width:1180px;margin:0 auto}
  </style>
</head>
<body>
  <div class="wrapper replay-wrapper">
    <input type="hidden" name="replayid" value="${safeId}" />
    <div class="battle"></div><div class="battle-log"></div>
    <div class="replay-controls"></div><div class="replay-controls-2"></div>
    <h1 style="font-weight:normal;text-align:center">${title}</h1>
    <script type="text/plain" class="battle-log-data">${protocol}</script>
  </div>
  <script src="https://play.pokemonshowdown.com/js/replay-embed.js?version${embedVersion}"></script>
</body>
</html>`;
}

export async function fetchShowdownReplay(value: string) {
  const urls = normalizeShowdownReplayUrl(value);
  let response: Response;
  try {
    response = await fetch(urls.jsonUrl, {
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new ReplayValidationError(
      timedOut
        ? "Showdown tardó demasiado en responder. Intenta nuevamente."
        : "No pudimos conectar con Showdown en este momento.",
      timedOut ? 504 : 502,
    );
  }
  if (response.status >= 300 && response.status < 400) {
    throw new ReplayValidationError("Showdown intentó redirigir el replay a una ubicación no permitida.", 502);
  }
  if (response.status === 404) {
    throw new ReplayValidationError("Showdown no encontró ese replay o ya no está disponible.", 404);
  }
  if (!response.ok) {
    throw new ReplayValidationError("Showdown no pudo entregar el replay en este momento.", 502);
  }

  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REPLAY_BYTES) {
    throw new ReplayValidationError("El replay excede el tamaño permitido.", 413);
  }
  const body = await response.text();
  if (new TextEncoder().encode(body).byteLength > MAX_REPLAY_BYTES) {
    throw new ReplayValidationError("El replay excede el tamaño permitido.", 413);
  }

  let rawReplay: unknown;
  try {
    rawReplay = JSON.parse(body);
  } catch {
    throw new ReplayValidationError("Showdown devolvió un replay ilegible.", 502);
  }
  return { urls, replay: normalizeShowdownReplayDocument(rawReplay) };
}

function addUnique(list: string[], value: string) {
  const id = toId(value);
  if (!id || list.some((entry) => toId(entry) === id)) return;
  list.push(value);
}

function replaceSpecies(list: string[], previous: string | undefined, next: string) {
  if (!previous) {
    addUnique(list, next);
    return;
  }
  const index = list.findIndex((entry) => toId(entry) === toId(previous));
  if (index < 0) {
    addUnique(list, next);
    return;
  }
  if (list.some((entry, entryIndex) => entryIndex !== index && toId(entry) === toId(next))) {
    list.splice(index, 1);
    return;
  }
  list[index] = next;
}

function ensureMovesUsed(movesUsed: Record<string, string[]>, species: string) {
  const existing = Object.keys(movesUsed).find((name) => toId(name) === toId(species));
  if (existing) return movesUsed[existing];
  movesUsed[species] = [];
  return movesUsed[species];
}

function replaceMovesUsed(movesUsed: Record<string, string[]>, previous: string | undefined, next: string) {
  const nextMoves = ensureMovesUsed(movesUsed, next);
  if (!previous || toId(previous) === toId(next)) return;
  const previousKey = Object.keys(movesUsed).find((name) => toId(name) === toId(previous));
  if (!previousKey) return;
  for (const move of movesUsed[previousKey]) addUnique(nextMoves, move);
  delete movesUsed[previousKey];
}

function detailsSpecies(details: string) {
  return (details.split(",", 1)[0]?.trim() ?? "").replace(/-\*$/, "");
}

function teamSpeciesFromDetails(details: string) {
  // A Mega reentry is the same team member. Normalize before collecting
  // picks and moves, preserving regional/gender forms and the replay log.
  return detailsSpecies(details).replace(/-Mega(?:-[XYZ])?$/i, "");
}

function playerSlot(value: string): PlayerSlot | null {
  const slot = value.slice(0, 2);
  return slot === "p1" || slot === "p2" ? slot : null;
}

function decodeHtmlText(value: string) {
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/&rarr;|&#8594;|&#x2192;/gi, "→")
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function ratingFromObject(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of ["r", "elo", "rating"]) {
    const candidate = Number(record[key]);
    if (Number.isFinite(candidate) && candidate > 0) return Math.round(candidate);
  }
  return null;
}

function extractFinalRating(log: string, playerName: string) {
  if (!playerName) return null;
  const text = decodeHtmlText(log);
  const pattern = new RegExp(
    `${escapeRegExp(playerName)}(?:'s|’s) rating:\\s*\\d+\\s*(?:→|->)\\s*(\\d+)`,
    "i",
  );
  const match = text.match(pattern);
  return match ? Number(match[1]) : null;
}

function parseTeamChoice(inputLog: string | null | undefined, slot: PlayerSlot, team: string[]) {
  if (!inputLog || !team.length) return null;
  const match = inputLog.match(new RegExp(`^>${slot}\\s+team\\s+([1-6]+)\\s*$`, "m"));
  if (!match) return null;

  const ordered = [...match[1]]
    .map((digit) => team[Number(digit) - 1])
    .filter((species): species is string => Boolean(species));
  const selected: string[] = [];
  for (const species of ordered.slice(0, 4)) addUnique(selected, species);
  return { selected, lead: selected.slice(0, 2) };
}

function parseReplay(document: ShowdownReplayDocument) {
  const sides: Record<PlayerSlot, ReplaySide> = {
    p1: { slot: "p1", name: document.p1?.trim() ?? "", initialRating: null, finalRating: null, team: [], selected: [], lead: [], movesUsed: {} },
    p2: { slot: "p2", name: document.p2?.trim() ?? "", initialRating: null, finalRating: null, team: [], selected: [], lead: [], movesUsed: {} },
  };
  const activeSpecies = new Map<string, string>();
  let started = false;
  let turnStarted = false;
  let winnerName = "";
  let tied = false;
  let timestamp: number | null = null;

  for (const line of document.log.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const parts = line.split("|");
    const command = parts[1];

    if (command === "player") {
      const slot = playerSlot(parts[2] ?? "");
      if (!slot) continue;
      sides[slot].name = parts[3]?.trim() || sides[slot].name;
      const rating = Number(parts[5]);
      sides[slot].initialRating = Number.isFinite(rating) && rating > 0 ? Math.round(rating) : null;
      continue;
    }
    if (command === "poke") {
      const slot = playerSlot(parts[2] ?? "");
      const species = teamSpeciesFromDetails(parts[3] ?? "");
      if (slot && species) addUnique(sides[slot].team, species);
      continue;
    }
    if (command === "start") {
      started = true;
      continue;
    }
    if (command === "turn") {
      turnStarted = true;
      continue;
    }
    if (command === "switch" || command === "drag" || command === "replace") {
      const identifier = parts[2] ?? "";
      const slot = playerSlot(identifier);
      const species = teamSpeciesFromDetails(parts[3] ?? "");
      if (!slot || !species) continue;
      const position = identifier.split(":", 1)[0];
      const previous = activeSpecies.get(position);
      if (command === "replace") {
        replaceSpecies(sides[slot].selected, previous, species);
        if (started && !turnStarted) replaceSpecies(sides[slot].lead, previous, species);
        replaceMovesUsed(sides[slot].movesUsed, previous, species);
      } else {
        addUnique(sides[slot].selected, species);
        if (started && !turnStarted) addUnique(sides[slot].lead, species);
        ensureMovesUsed(sides[slot].movesUsed, species);
      }
      activeSpecies.set(position, species);
      continue;
    }
    if (command === "move") {
      const identifier = parts[2] ?? "";
      const slot = playerSlot(identifier);
      const position = identifier.split(":", 1)[0];
      const species = activeSpecies.get(position);
      const sourceMove = parts
        .slice(5)
        .find((part) => /^\[from\]\s*move:/i.test(part))
        ?.replace(/^\[from\]\s*move:\s*/i, "")
        .trim();
      const move = sourceMove || parts[3]?.trim();
      if (slot && species && move) addUnique(ensureMovesUsed(sides[slot].movesUsed, species), move);
      continue;
    }
    if (command === "win") {
      winnerName = parts.slice(2).join("|").trim();
      continue;
    }
    if (command === "tie") {
      tied = true;
      continue;
    }
    if (command === "t:") {
      const candidate = Number(parts[2]);
      if (!timestamp && Number.isFinite(candidate) && candidate > 0) timestamp = candidate;
    }
  }

  for (const slot of ["p1", "p2"] as const) {
    const teamChoice = parseTeamChoice(document.inputlog, slot, sides[slot].team);
    if (teamChoice?.selected.length) {
      sides[slot].selected = teamChoice.selected;
      sides[slot].lead = teamChoice.lead;
    }
    for (const species of sides[slot].selected) ensureMovesUsed(sides[slot].movesUsed, species);
    sides[slot].finalRating =
      extractFinalRating(document.log, sides[slot].name) ??
      ratingFromObject(document[`${slot}rating`]);
  }

  return { sides, winnerName, tied, timestamp };
}

function speciesCompatible(left: string, right: string) {
  const leftId = toId(left);
  const rightId = toId(right);
  return Boolean(leftId && rightId && (leftId === rightId || leftId.startsWith(rightId) || rightId.startsWith(leftId)));
}

function mapToCanonicalSpecies(species: string[], canonicalTeam: string[]) {
  return species.map((name) => {
    const exact = canonicalTeam.find((candidate) => toId(candidate) === toId(name));
    if (exact) return exact;
    const compatible = canonicalTeam.filter((candidate) => speciesCompatible(candidate, name));
    return compatible.length === 1 ? compatible[0] : name;
  });
}

function mapMovesUsedToCanonical(
  movesUsed: Record<string, string[]>,
  selected: string[],
  canonicalTeam: string[],
) {
  const result: Record<string, string[]> = {};
  for (const species of selected) {
    const canonical = mapToCanonicalSpecies([species], canonicalTeam)[0];
    const moves: string[] = [];
    for (const [sourceSpecies, sourceMoves] of Object.entries(movesUsed)) {
      if (!speciesCompatible(sourceSpecies, canonical)) continue;
      for (const move of sourceMoves) addUnique(moves, move);
    }
    result[canonical] = moves;
  }
  return result;
}

function teamOverlap(side: ReplaySide, canonicalTeam: string[]) {
  const matched = new Set<string>();
  for (const replaySpecies of side.team) {
    const canonical = canonicalTeam.find((candidate) => speciesCompatible(candidate, replaySpecies));
    if (canonical) matched.add(toId(canonical));
  }
  return matched.size;
}

/** Public OTS only: never read inputlog, private split lines, EVs or IVs. */
export function replayPublicPastes(log: string): Record<PlayerSlot, string> {
  const candidates = {p1: new Set<string>(), p2: new Set<string>()};
  const lines = log.split(/\r?\n/);
  for (let i=0; i<lines.length; i++) {
    let line=lines[i];
    if (line.startsWith("|split|")) { if(i+2>=lines.length) break; line=lines[i+2]; i+=2; }
    const match=/^\|showteam\|(p[12])\|(.+)$/.exec(line);
    if (!match) continue;
    const sets=match[2].split("]").map(packed=>{
      const f=packed.split("|");
      const species=(f[1]||f[0]||"").trim();
      if(f.length<6||!species)return "";
      return [
        species+(f[2]?" @ "+f[2]:""),
        ...(f[3]?["Ability: "+f[3]]:[]),
        ...(f[5]? [f[5]+" Nature"]:[]),
        ...(f[4]||"").split(",").filter(Boolean).map(move=>"- "+move),
      ].join("\n");
    });
    if(sets.length!==6||sets.some(s=>!s))continue;
    candidates[match[1] as PlayerSlot].add(sets.join("\n\n"));
  }
  return {p1:candidates.p1.size===1?[...candidates.p1][0]:"",p2:candidates.p2.size===1?[...candidates.p2][0]:""};
}

/** Analyzer defaults: identity must be unambiguous; never guess which player gets a full paste. */
export function replayAnalyzerPreview(document: ShowdownReplayDocument, showdownNames: string[], teamSpecies: string[]) {
  const { sides } = parseReplay(document);
  const configured = new Set(showdownNames.map(toId).filter(Boolean));
  const matching = (["p1", "p2"] as const).filter(slot => configured.has(toId(sides[slot].name)));
  const ownSide = matching.length === 1 ? matching[0] : null;
  const rosterKey = (names: string[]) => names.map(toId).sort();
  const expected = rosterKey(teamSpecies);
  const observed = ownSide ? rosterKey(sides[ownSide].team) : [];
  const rosterMatches = expected.length === 6 && new Set(expected).size === 6 && expected.every(Boolean)
    && observed.length === 6 && expected.every((name, i) => name === observed[i]);
  return { players: {p1: sides.p1.name, p2: sides.p2.name}, ownSide, rosterMatches, publicPastes: replayPublicPastes(document.log) };
}

function identifyOwnSlot(sides: Record<PlayerSlot, ReplaySide>, showdownNames: string[], canonicalTeam: string[]) {
  const configuredNames = new Set(showdownNames.map(toId).filter(Boolean));
  const byName = (["p1", "p2"] as const).filter((slot) => configuredNames.has(toId(sides[slot].name)));
  if (byName.length === 1) return byName[0];

  const p1Score = teamOverlap(sides.p1, canonicalTeam);
  const p2Score = teamOverlap(sides.p2, canonicalTeam);
  if (p1Score !== p2Score && Math.max(p1Score, p2Score) >= 2) {
    return p1Score > p2Score ? "p1" : "p2";
  }

  throw new ReplayValidationError(
    showdownNames.length
      ? "El replay no coincide con tus Showdown Name(s) ni con esta versión del Team."
      : "Añade tu Showdown Name en Trainer para identificar tu lado del replay.",
    422,
  );
}

function replayDate(document: ShowdownReplayDocument, timestamp: number | null) {
  const uploadTime = Number(document.uploadtime);
  const seconds = Number.isFinite(uploadTime) && uploadTime > 0 ? uploadTime : timestamp;
  if (!seconds) return null;
  const milliseconds = seconds > 1_000_000_000_000 ? seconds : seconds * 1000;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function importShowdownReplay(
  document: ShowdownReplayDocument,
  options: {
    replayUrl: string;
    showdownNames: string[];
    teamSpecies: string[];
    origin?: MatchSource;
    replayArtifact?: ShowdownReplayDocument | null;
    championsJobId?: string;
    championsReplayNumber?: number;
  },
): ImportedReplayMatch {
  if (!document.log?.trim()) {
    throw new ReplayValidationError("Showdown no devolvió el registro de esta partida.", 422);
  }

  const parsed = parseReplay(document);
  if (parsed.tied) {
    throw new ReplayValidationError("La partida terminó en empate y el historial todavía admite victoria o derrota.", 422);
  }
  if (!parsed.winnerName) {
    throw new ReplayValidationError("El replay no contiene un resultado final.", 422);
  }

  const ownSlot = identifyOwnSlot(parsed.sides, options.showdownNames, options.teamSpecies);
  const opponentSlot: PlayerSlot = ownSlot === "p1" ? "p2" : "p1";
  const own = parsed.sides[ownSlot];
  const opponent = parsed.sides[opponentSlot];
  const selected = mapToCanonicalSpecies(own.selected, options.teamSpecies).slice(0, 4);
  const lead = mapToCanonicalSpecies(own.lead, options.teamSpecies).slice(0, 2);
  const movesUsed = mapMovesUsedToCanonical(own.movesUsed, selected, options.teamSpecies);
  const opponentSelected = (opponent.team.length ? opponent.team : opponent.selected).slice(0, 6);
  const opponentPicks = opponent.selected.slice(0, 4);
  const warnings: string[] = [];

  if (selected.length !== 4) warnings.push(`El replay confirmó ${selected.length}/4 picks propios. Puedes guardar únicamente los conocidos.`);
  if (lead.length !== 2) warnings.push(`El replay confirmó ${lead.length}/2 leads propios. Completa sólo si conoces el dato.`);
  if (opponentPicks.length !== 4) warnings.push(`El replay confirmó ${opponentPicks.length}/4 picks rivales. Puedes guardar únicamente los conocidos.`);
  if (own.finalRating === null) warnings.push("Showdown no publicó el rating final para esta partida.");

  return {
    replayUrl: options.replayUrl,
    origin: options.origin ?? (options.replayUrl ? "showdown" : "champions"),
    replayArtifact: options.replayArtifact
      ? normalizeShowdownReplayDocument(options.replayArtifact)
      : null,
    result: toId(parsed.winnerName) === toId(own.name) ? "win" : "loss",
    playerName: own.name,
    opponentName: opponent.name || "Rival",
    opponentSelected,
    opponentPicks,
    selected,
    lead,
    movesUsed,
    rating: own.finalRating,
    playedAt: replayDate(document, parsed.timestamp),
    format: document.format?.trim() ?? "",
    warnings,
    issues: document.issues ?? [],
    championsJobId: options.championsJobId?.trim() || null,
    championsReplayNumber:
      typeof options.championsReplayNumber === "number" && Number.isInteger(options.championsReplayNumber)
        ? options.championsReplayNumber
        : null,
  };
}

interface HealthReading {
  current: number;
  maximum: number;
}

function parseHealth(value: string, previous?: HealthReading): HealthReading | null {
  const token = value.trim().split(" ", 1)[0];
  if (token === "0" && previous) return { current: 0, maximum: previous.maximum };
  const match = token.match(/^(\d+)\/(\d+)$/);
  if (!match) return null;
  const current = Number(match[1]);
  const maximum = Number(match[2]);
  return maximum > 0 ? { current, maximum } : null;
}

function canonicalType(value: string): PokemonType | null {
  return POKEMON_TYPES.find((type) => toId(type) === toId(value)) ?? null;
}

/**
 * Extracts only facts visible in a public replay. Hidden information remains null;
 * the inverse calculator consumes the direct-damage observations separately.
 */
export function collectScoutingReplayEvidence(
  document: ShowdownReplayDocument,
  options: { showdownNames: string[]; teamSpecies: string[] },
): ScoutingReplayEvidence {
  const parsed = parseReplay(document);
  const ownSlot = identifyOwnSlot(parsed.sides, options.showdownNames, options.teamSpecies);
  const opponentSlot: PlayerSlot = ownSlot === "p1" ? "p2" : "p1";
  const pokemon = new Map<string, ScoutingPokemonEvidence>();
  const activeSpecies = new Map<string, string>();
  const health = new Map<string, HealthReading>();
  const observations: ScoutingDamageObservation[] = [];
  let turn = 0;
  let lastObservation = -1;
  let pendingMove: { attackerPosition: string; targetPosition: string; attacker: string; move: string; attackerSlot: PlayerSlot } | null = null;

  function ensurePokemon(species: string) {
    const existingKey = [...pokemon.keys()].find((key) => toId(key) === toId(species));
    if (existingKey) return pokemon.get(existingKey)!;
    const entry: ScoutingPokemonEvidence = {
      species,
      brought: false,
      moves: [],
      item: null,
      ability: null,
      teraType: null,
    };
    pokemon.set(species, entry);
    return entry;
  }

  for (const species of parsed.sides[opponentSlot].team) ensurePokemon(species);

  for (const line of document.log.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const parts = line.split("|");
    const command = parts[1];

    if (command === "turn") {
      turn = Number(parts[2]) || turn;
      pendingMove = null;
      continue;
    }

    if (command === "switch" || command === "drag" || command === "replace" || command === "detailschange") {
      const identifier = parts[2] ?? "";
      const slot = playerSlot(identifier);
      const position = identifier.split(":", 1)[0];
      const species = detailsSpecies(parts[3] ?? "");
      if (!slot || !position || !species) continue;
      activeSpecies.set(position, species);
      const reading = parseHealth(parts[4] ?? "", health.get(position));
      if (reading) health.set(position, reading);
      if (slot === opponentSlot) ensurePokemon(species).brought = true;
      continue;
    }

    if (command === "move") {
      const attackerIdentifier = parts[2] ?? "";
      const attackerPosition = attackerIdentifier.split(":", 1)[0];
      const attackerSlot = playerSlot(attackerIdentifier);
      const targetPosition = (parts[4] ?? "").split(":", 1)[0];
      const attacker = activeSpecies.get(attackerPosition);
      const sourceMove = parts
        .slice(5)
        .find((part) => /^\[from\]\s*move:/i.test(part))
        ?.replace(/^\[from\]\s*move:\s*/i, "")
        .trim();
      const move = sourceMove || parts[3]?.trim();
      pendingMove = attackerSlot && attacker && move && targetPosition
        ? { attackerPosition, targetPosition, attacker, move, attackerSlot }
        : null;
      if (attackerSlot === opponentSlot && attacker && move) {
        addUnique(ensurePokemon(attacker).moves, move);
      }
      continue;
    }

    if (command === "-damage") {
      const targetIdentifier = parts[2] ?? "";
      const targetPosition = targetIdentifier.split(":", 1)[0];
      const previous = health.get(targetPosition);
      const reading = parseHealth(parts[3] ?? "", previous);
      if (reading) health.set(targetPosition, reading);
      const indirect = parts.slice(4).some((part) => /^\[from\]/i.test(part));
      if (!indirect && pendingMove && pendingMove.targetPosition === targetPosition && previous && reading) {
        const defender = activeSpecies.get(targetPosition);
        const damagePercent = (previous.current / previous.maximum - reading.current / reading.maximum) * 100;
        if (defender && damagePercent > 0) {
          const coarseHealth = previous.maximum <= 100 || reading.maximum <= 100;
          observations.push({
            turn,
            attacker: pendingMove.attacker,
            defender,
            move: pendingMove.move,
            direction: pendingMove.attackerSlot === ownSlot ? "outgoing" : "incoming",
            damagePercent: Number(damagePercent.toFixed(2)),
            tolerance: coarseHealth ? 1.25 : Number((100 / Math.max(previous.maximum, reading.maximum)).toFixed(2)),
            critical: false,
          });
          lastObservation = observations.length - 1;
        }
      }
      continue;
    }

    if (command === "-crit") {
      if (lastObservation >= 0) observations[lastObservation] = { ...observations[lastObservation], critical: true };
      continue;
    }

    const targetIdentifier = parts[2] ?? "";
    const targetSlot = playerSlot(targetIdentifier);
    const targetPosition = targetIdentifier.split(":", 1)[0];
    const targetSpecies = activeSpecies.get(targetPosition);
    if (targetSlot !== opponentSlot || !targetSpecies) continue;
    const entry = ensurePokemon(targetSpecies);

    if (command === "-item" || command === "-enditem") {
      entry.item = parts[3]?.trim() || entry.item;
    } else if (command === "-ability") {
      entry.ability = parts[3]?.trim() || entry.ability;
    } else if (command === "-terastallize") {
      entry.teraType = canonicalType(parts[3] ?? "");
    } else if (command === "-activate") {
      const ability = parts.slice(3).find((part) => /^ability:/i.test(part))?.replace(/^ability:\s*/i, "").trim();
      if (ability) entry.ability = ability;
    }

    for (const tag of parts.slice(3)) {
      const item = tag.match(/^\[from\]\s*item:\s*(.+)$/i)?.[1]?.trim();
      const ability = tag.match(/^\[from\]\s*ability:\s*(.+)$/i)?.[1]?.trim();
      if (item) entry.item = item;
      if (ability) entry.ability = ability;
    }
  }

  return {
    playerName: parsed.sides[ownSlot].name,
    opponentName: parsed.sides[opponentSlot].name || "Rival",
    pokemon: [...pokemon.values()],
    observations,
  };
}
