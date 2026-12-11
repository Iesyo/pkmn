// Observations only: no default nature, level, item or points.
export const META_PARSER_VERSION = 2;
export const metaId = value => String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const stats = ["hp","atk","def","spa","spd","spe"];
const natures = new Set("Adamant Bashful Bold Brave Calm Careful Docile Gentle Hardy Hasty Impish Jolly Lax Lonely Mild Modest Naive Naughty Quiet Quirky Rash Relaxed Sassy Serious Timid".toLowerCase().split(" "));
export function observedPoints(raw, kind) {
  if (raw == null || !raw.trim()) return null;
  const values = Object.fromEntries(stats.map(s => [s, 0]));
  const seen = new Set();
  const max = kind === "SP" ? 32 : 252;
  for (const part of raw.split("/")) {
    const match = /^(\d+)\s+(HP|Atk|Def|SpA|SpD|Spe)$/i.exec(part.trim());
    if (!match) return null;
    const stat = match[2].toLowerCase(), value = Number(match[1]);
    if (seen.has(stat) || !Number.isSafeInteger(value) || value > max) return null;
    seen.add(stat); values[stat] = value;
  }
  return Object.values(values).reduce((sum,n) => sum+n, 0) <= (kind === "SP" ? 66 : 510) ? values : null;
}
export function parseMetaPaste(raw, formatId) {
  const blocks = raw.replace(/\r\n?/g,"\n").trim().split(/\n\s*\n/);
  if (!raw.trim() || blocks.length > 6) throw new Error("Cantidad de sets no reconocida; el original se conserva.");
  const kind = formatId.startsWith("champions-") ? "SP" : "EV";
  return blocks.map((block, index) => {
    const [header,...lines] = block.split("\n").map(x=>x.trim()).filter(Boolean);
    const at = header.lastIndexOf(" @ ");
    const identity = (at >= 0 ? header.slice(0,at) : header).replace(/\s+\((?:M|F)\)$/i,"").trim();
    const species = identity.match(/^(.*?)\s+\(([^()]+)\)$/)?.[2]?.trim() ?? identity;
    if (!metaId(species)) throw new Error("Especie ausente en slot "+(index+1));
    const itemValue = at >= 0 ? header.slice(at+3).trim() : "";
    const item = itemValue && !/^(?:\?|unknown|hidden|-)$/i.test(itemValue) ? (/^(?:none|no item)$/i.test(itemValue) ? "" : itemValue) : null;
    const fields = new Map(), moves = [];
    const moveIds=new Set();
    let duplicateMoves=0;
    let pointsLabel = null;
    const field = (key,value) => { if (fields.has(key)) throw new Error("Campo duplicado en slot "+(index+1)+": "+key); fields.set(key,value.trim()); };
    for (const line of lines) {
      const match = /^(Ability|Level|Tera Type|EVs|SP|Stat Points):\s*(.*)$/i.exec(line);
      if (match) { const key = match[1].toLowerCase(); const isPoints = /^(evs|sp|stat points)$/.test(key); if (isPoints) pointsLabel=key; field(isPoints ? "points" : key,match[2]); continue; }
      if (/ Nature$/i.test(line)) { field("nature",line.slice(0,-7)); continue; }
      if (/^-\s+/.test(line)) { const name = line.replace(/^-\s+/,"").trim(); const id=metaId(name); if (id && !/^(?:unknown|hidden)$/i.test(name)) { if(moveIds.has(id)) duplicateMoves++; else { moveIds.add(id); moves.push(name); } } }
    }
    if (moves.length > 4) throw new Error("Más de cuatro movimientos distintos en slot "+(index+1));
    if (blocks.length < 6 && !fields.size && !moves.length && at < 0) throw new Error("Set parcial sin campos reconocibles en slot "+(index+1));
    const levelRaw = fields.get("level") ?? "";
    const level = /^(?:[1-9]\d?|100)$/.test(levelRaw) ? Number(levelRaw) : null;
    const natureRaw = fields.get("nature") ?? "";
    const known = value => value && !/^(?:\?|unknown|hidden|-)$/i.test(value) ? value : null;
    const pointsRaw = fields.get("points") ?? null;
    return {
      slot:index+1, species, speciesId:metaId(species), item, ability:known(fields.get("ability")), nature:natures.has(natureRaw.toLowerCase()) ? natureRaw : null,
      level, teraType:known(fields.get("tera type")), pointsKind:pointsRaw === null ? null : pointsLabel === "sp" || pointsLabel === "stat points" ? "SP" : kind, pointsRaw,
      points:kind === "EV" && pointsLabel !== null && pointsLabel !== "evs" ? null : observedPoints(pointsRaw,kind), moves, duplicateMoves,
    };
  });
}
