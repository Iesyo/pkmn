import { getDatabase } from "./raw";
import { META_PARSER_VERSION, metaId, parseMetaPaste, type MetaSet } from "@/lib/meta-corpus-parser.mjs";
import { observedMegaIdentity } from "@/lib/meta-mega-identity.mjs";
import type { VgcPastesFormat, VgcPastesTeam } from "@/lib/vgcpastes-scouting";

type Catalog = { format: VgcPastesFormat; teams: VgcPastesTeam[]; featuredAvailable: boolean; fetchedAt: string };
type Pending = { url: string; paste_hash: string | null; attempts: number };
const MAX_PASTE_BYTES = 64 * 1024;
const BATCH_SIZE = 12;
const CATALOG_CHUNK = 8;
const PAUSE_KEY="meta_corpus_pause_until";
class PasteRateLimitError extends Error {}
async function corpusPausedUntil(db:D1Database) {
  const row=await db.prepare("SELECT value FROM app_settings WHERE key=?").bind(PAUSE_KEY).first<{value:string}>();
  return row?.value && row.value>new Date().toISOString() ? row.value : null;
}

export async function recordMetaCatalog(source: Catalog) {
  if (!source.teams.length) throw new Error("No se puede registrar un catálogo vacío.");
  const db = await getDatabase();
  const id = source.format.id, now = source.fetchedAt;
  await db.prepare(`INSERT INTO meta_regulations(id,label,sheet_gid,featured_available) VALUES (?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET label=excluded.label,sheet_gid=excluded.sheet_gid,featured_available=excluded.featured_available,catalog_fetched_at=NULL`)
    .bind(id,source.format.label,source.format.gid,Number(source.featuredAvailable)).run();
  for (let i=0;i<source.teams.length;i+=CATALOG_CHUNK) {
    const statements: D1PreparedStatement[] = [];
    for (const team of source.teams.slice(i,i+CATALOG_CHUNK)) {
      if (team.pokemon.length !== 6) throw new Error("Roster de catálogo incompleto.");
      const url = team.pokepasteUrl || null;
      if (url) statements.push(db.prepare("INSERT OR IGNORE INTO meta_paste_urls(url) VALUES (?)").bind(url));
      statements.push(db.prepare(`INSERT INTO meta_publications(regulation_id,source_id,paste_url,player_name,owner,tournament,rank,date_shared,featured,featured_category,has_published_points,metadata_json,first_seen_at,last_seen_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(regulation_id,source_id) DO UPDATE SET
        paste_url=COALESCE(excluded.paste_url,meta_publications.paste_url),player_name=excluded.player_name,owner=excluded.owner,
        tournament=excluded.tournament,rank=excluded.rank,date_shared=excluded.date_shared,
        featured=COALESCE(excluded.featured,meta_publications.featured),
        featured_category=CASE WHEN excluded.featured IS NULL THEN meta_publications.featured_category ELSE excluded.featured_category END,
        has_published_points=excluded.has_published_points,metadata_json=excluded.metadata_json,last_seen_at=excluded.last_seen_at`)
        .bind(id,team.id,url,team.playerName,team.owner,team.tournament,team.rank,team.dateShared,source.featuredAvailable ? Number(Boolean(team.featured)) : null,source.featuredAvailable ? team.featuredCategory || null : null,Number(team.hasEvs),JSON.stringify(team),now,now));
      if (url) statements.push(db.prepare(`INSERT INTO meta_publication_pastes(regulation_id,source_id,paste_url,first_seen_at,last_seen_at)
        VALUES (?,?,?,?,?) ON CONFLICT(regulation_id,source_id,paste_url) DO UPDATE SET last_seen_at=excluded.last_seen_at`).bind(id,team.id,url,now,now));
      for (const [index,species] of team.pokemon.entries()) {
        statements.push(db.prepare(`INSERT INTO meta_publication_roster(regulation_id,source_id,slot,species,species_id,base_species_id,mega_form_id) VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(regulation_id,source_id,slot) DO UPDATE SET species=excluded.species,species_id=excluded.species_id,base_species_id=excluded.base_species_id,mega_form_id=excluded.mega_form_id`).bind(id,team.id,index+1,species,metaId(species),observedMegaIdentity(species,metaId).baseSpeciesId,observedMegaIdentity(species,metaId).megaFormId));
      }
    }
    await db.batch(statements);
  }
  // A partially imported catalogue is safe and resumable; freshness is set
  // only after every chunk succeeded. Removed publications are retained.
  await db.prepare("UPDATE meta_regulations SET catalog_fetched_at=? WHERE id=?").bind(now,id).run();
}

export async function metaCatalogFetchedAt(formatId: string) {
  const db=await getDatabase();
  return (await db.prepare("SELECT catalog_fetched_at FROM meta_regulations WHERE id=?").bind(formatId).first<{catalog_fetched_at:string|null}>())?.catalog_fetched_at ?? null;
}

async function downloadPaste(url: string) {
  if (!/^https:\/\/pokepast\.es\/[a-z0-9]+$/i.test(url)) throw new Error("URL de PokéPaste inválida.");
  const response = await fetch(url+"/raw",{headers:{accept:"text/plain"},redirect:"manual",signal:AbortSignal.timeout(10_000)});
  if (response.status===429) throw new PasteRateLimitError("PokéPaste HTTP 429; pausa de descarga.");
  if (!response.ok) throw new Error("PokéPaste HTTP "+response.status);
  const length=Number(response.headers.get("content-length"));
  if (length>MAX_PASTE_BYTES) throw new Error("Paste demasiado grande.");
  if (!response.body) throw new Error("Paste vacío.");
  const reader=response.body.getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0, raw="";
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>MAX_PASTE_BYTES) throw new Error("Paste demasiado grande.");
      raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
  } finally { await reader.cancel().catch(()=>undefined); reader.releaseLock(); }
  if (!raw.trim() || /^\s*(?:<!doctype|<html)/i.test(raw)) throw new Error("Respuesta sin contenido de paste.");
  return raw;
}

async function contentHash(raw: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),byte=>byte.toString(16).padStart(2,"0")).join("");
}

const downloads=new Map<string,Promise<{hash:string;raw:string}|null>>();
function readOrArchivePaste(entry:Pending) {
  const pending=downloads.get(entry.url);
  if (pending) return pending;
  const next:Promise<{hash:string;raw:string}|null>=archivePaste(entry).finally(()=>{if(downloads.get(entry.url)===next) downloads.delete(entry.url);});
  downloads.set(entry.url,next);
  return next;
}

// Only URLs already registered by the public VGCPastes catalogue are
// persisted. Imports from an arbitrary user-provided URL remain private.
export async function readSharedMetaPaste(url:string):Promise<string> {
  if (!/^https:\/\/pokepast\.es\/[a-z0-9]+$/i.test(url)) throw new Error("URL de PokéPaste inválida.");
  const db=await getDatabase();
  const entry=await db.prepare("SELECT url,paste_hash,attempts,retry_after FROM meta_paste_urls WHERE url=?").bind(url).first<Pending & {retry_after:string|null}>();
  if (!entry) return downloadPaste(url);
  if (!entry.paste_hash && entry.retry_after && entry.retry_after>new Date().toISOString()) throw new Error("PokéPaste pendiente de reintento.");
  const archived=await readOrArchivePaste(entry);
  if (!archived) throw new Error("PokéPaste no disponible; se reintentará.");
  return archived.raw;
}

async function archivePaste(entry: Pending) {
  const db=await getDatabase();
  // Re-read the URL to handle another regulation having already downloaded it.
  const existing=await db.prepare("SELECT p.hash,p.raw FROM meta_paste_urls u JOIN meta_pastes p ON p.hash=u.paste_hash WHERE u.url=?")
    .bind(entry.url).first<{hash:string;raw:string}>();
  if (existing) return existing;
  if (await corpusPausedUntil(db)) return null;
  let raw:string;
  try { raw=await downloadPaste(entry.url); }
  catch (error) {
    if (error instanceof PasteRateLimitError) {
      await db.prepare("INSERT INTO app_settings(key,value,updated_at) VALUES (?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP")
        .bind(PAUSE_KEY,new Date(Date.now()+60*60_000).toISOString()).run();
    }
    const delay=Math.min(12*60,15*Math.pow(2,Math.min(entry.attempts,6)))*60_000;
    await db.prepare("UPDATE meta_paste_urls SET attempts=attempts+1,retry_after=?,last_error=? WHERE url=? AND paste_hash IS NULL")
      .bind(new Date(Date.now()+delay).toISOString(),String(error instanceof Error ? error.message : error).slice(0,500),entry.url).run();
    return null;
  }
  const hash=await contentHash(raw), now=new Date().toISOString();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO meta_pastes(hash,raw,fetched_at) VALUES (?,?,?)").bind(hash,raw,now),
    db.prepare("UPDATE meta_paste_urls SET paste_hash=?,fetched_at=?,attempts=attempts+1,retry_after=NULL,last_error=NULL WHERE url=? AND paste_hash IS NULL").bind(hash,now,entry.url),
  ]);
  return db.prepare("SELECT p.hash,p.raw FROM meta_paste_urls u JOIN meta_pastes p ON p.hash=u.paste_hash WHERE u.url=?")
    .bind(entry.url).first<{hash:string;raw:string}>();
}

async function normalizeArchivedPaste(regulationId:string,hash:string,raw:string) {
  const db=await getDatabase();
  const existing=await db.prepare("SELECT parser_version FROM meta_teams WHERE regulation_id=? AND paste_hash=?").bind(regulationId,hash).first<{parser_version:number}>();
  if (existing?.parser_version===META_PARSER_VERSION) return;
  let sets:MetaSet[]=[];
  let error:string|null=null;
  try { sets=parseMetaPaste(raw,regulationId); }
  catch (caught) { error=String(caught instanceof Error ? caught.message : caught).slice(0,500); }
  const statements=[
    db.prepare(`INSERT INTO meta_teams(regulation_id,paste_hash,parser_version,status,error,parsed_at,observed_slots) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(regulation_id,paste_hash) DO UPDATE SET parser_version=excluded.parser_version,status=excluded.status,error=excluded.error,parsed_at=excluded.parsed_at,observed_slots=excluded.observed_slots`)
      .bind(regulationId,hash,META_PARSER_VERSION,error?"error":"parsed",error,new Date().toISOString(),sets.length),
    db.prepare("DELETE FROM meta_sets WHERE regulation_id=? AND paste_hash=?").bind(regulationId,hash),
  ];
  for (const set of sets) {
    const points=set.points;
    const identity=observedMegaIdentity(set.species,metaId);
    statements.push(db.prepare(`INSERT INTO meta_sets(regulation_id,paste_hash,slot,species,species_id,item,ability,nature,level,tera_type,points_kind,points_raw,hp,atk,def,spa,spd,spe,points_valid,moves_count,base_species_id,mega_form_id,duplicate_moves)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(regulationId,hash,set.slot,set.species,set.speciesId,set.item,set.ability,set.nature,set.level,set.teraType,set.pointsKind,set.pointsRaw,
        points?.hp??null,points?.atk??null,points?.def??null,points?.spa??null,points?.spd??null,points?.spe??null,Number(Boolean(points)),set.moves.length,identity.baseSpeciesId,identity.megaFormId,set.duplicateMoves));
    for (const [index,move] of set.moves.entries()) statements.push(db.prepare("INSERT INTO meta_set_moves(regulation_id,paste_hash,slot,position,move,move_id) VALUES (?,?,?,?,?,?)")
      .bind(regulationId,hash,set.slot,index+1,move,metaId(move)));
  }
  await db.batch(statements);
}

export async function advanceMetaCorpus(regulationId:string) {
  const db=await getDatabase(),now=new Date().toISOString();
  const pending=await db.prepare(`SELECT DISTINCT u.url,u.paste_hash,u.attempts
    FROM meta_publication_pastes p JOIN meta_paste_urls u ON u.url=p.paste_url
    LEFT JOIN meta_teams t ON t.regulation_id=p.regulation_id AND t.paste_hash=u.paste_hash
    WHERE p.regulation_id=? AND (
      (u.paste_hash IS NULL AND (u.retry_after IS NULL OR u.retry_after<=?))
      OR (u.paste_hash IS NOT NULL AND (t.parser_version IS NULL OR t.parser_version<>?))
    ) ORDER BY u.attempts,u.url LIMIT ?`).bind(regulationId,now,META_PARSER_VERSION,BATCH_SIZE).all<Pending>();
  // Small batches with one writer; successful content is durable even if
  // normalization or the caller's connection fails.
  for (let i=0;i<pending.results.length;i+=3) {
    if (await corpusPausedUntil(db)) break;
    const archived=await Promise.all(pending.results.slice(i,i+3).map(readOrArchivePaste));
    const unique=new Map(archived.filter((x):x is {hash:string;raw:string}=>Boolean(x)).map(x=>[x.hash,x.raw]));
    for (const [hash,raw] of unique) await normalizeArchivedPaste(regulationId,hash,raw);
  }
  return metaCorpusStatus();
}

export async function metaCorpusStatus() {
  const db=await getDatabase();
  const result=await db.prepare(`SELECT r.id,r.label,r.catalog_fetched_at,r.featured_available,
    (SELECT COUNT(*) FROM meta_publications p WHERE p.regulation_id=r.id) AS publications,
    (SELECT COUNT(DISTINCT p.paste_url) FROM meta_publication_pastes p WHERE p.regulation_id=r.id) AS urls,
    (SELECT COUNT(DISTINCT p.paste_url) FROM meta_publication_pastes p JOIN meta_paste_urls u ON u.url=p.paste_url LEFT JOIN meta_teams t ON t.regulation_id=p.regulation_id AND t.paste_hash=u.paste_hash WHERE p.regulation_id=r.id AND ((u.paste_hash IS NULL AND (u.retry_after IS NULL OR u.retry_after<=?)) OR (u.paste_hash IS NOT NULL AND (t.parser_version IS NULL OR t.parser_version<>?)))) AS pending,
    (SELECT COUNT(DISTINCT p.paste_url) FROM meta_publication_pastes p JOIN meta_paste_urls u ON u.url=p.paste_url WHERE p.regulation_id=r.id AND u.paste_hash IS NOT NULL) AS downloaded,
    (SELECT COUNT(DISTINCT p.paste_url) FROM meta_publication_pastes p JOIN meta_paste_urls u ON u.url=p.paste_url WHERE p.regulation_id=r.id AND u.paste_hash IS NULL AND u.last_error IS NOT NULL) AS download_errors,
    (SELECT COUNT(*) FROM meta_teams t WHERE t.regulation_id=r.id AND t.parser_version=? AND t.status='parsed') AS parsed_teams,
    (SELECT COUNT(*) FROM meta_teams t WHERE t.regulation_id=r.id AND t.parser_version=? AND t.status='error') AS parse_errors,
    (SELECT COUNT(*) FROM meta_teams t WHERE t.regulation_id=r.id AND t.status='parsed' AND t.observed_slots<6) AS partial_teams,
    (SELECT COUNT(*) FROM meta_sets s WHERE s.regulation_id=r.id AND s.duplicate_moves>0) AS sets_with_duplicate_moves,
    (SELECT COUNT(*) FROM meta_sets s JOIN meta_teams t ON t.regulation_id=s.regulation_id AND t.paste_hash=s.paste_hash WHERE s.regulation_id=r.id AND t.parser_version=? AND t.status='parsed') AS observed_sets
    FROM meta_regulations r ORDER BY r.id DESC`).bind(new Date().toISOString(),META_PARSER_VERSION,META_PARSER_VERSION,META_PARSER_VERSION,META_PARSER_VERSION).all();
  return {regulations:result.results,pausedUntil:await corpusPausedUntil(db)};
}

// A fresh completed catalogue survives process restarts. Historical rows
// remain in the corpus; the active listing is exactly the completed snapshot.
export async function readMetaCatalog(formatId:string) {
  const db=await getDatabase();
  const row=await db.prepare("SELECT label,sheet_gid,catalog_fetched_at,featured_available FROM meta_regulations WHERE id=?").bind(formatId).first<{label:string;sheet_gid:string;catalog_fetched_at:string|null;featured_available:number}>();
  if (!row?.catalog_fetched_at) return null;
  const rows=await db.prepare("SELECT metadata_json,featured,featured_category FROM meta_publications WHERE regulation_id=? AND last_seen_at=? ORDER BY source_id").bind(formatId,row.catalog_fetched_at).all<{metadata_json:string;featured:number|null;featured_category:string|null}>();
  if (!rows.results.length) return null;
  const teams=rows.results.map(entry=>({...JSON.parse(entry.metadata_json) as VgcPastesTeam,featured:entry.featured===null?undefined:Boolean(entry.featured),featuredCategory:entry.featured_category??undefined}));
  return {format:{id:formatId,label:row.label,gid:row.sheet_gid},teams,featuredAvailable:Boolean(row.featured_available),fetchedAt:row.catalog_fetched_at};
}

// Read-only, bounded diagnostic of failed public inputs. Never download or
// mutate a paste while inspecting an error.
export async function metaCorpusParseErrors() {
  const db=await getDatabase();
  const rows=await db.prepare(`SELECT t.regulation_id,t.paste_hash,t.parser_version,t.error,t.parsed_at,
    (SELECT MIN(u.url) FROM meta_paste_urls u WHERE u.paste_hash=t.paste_hash) AS url,
    p.raw FROM meta_teams t JOIN meta_pastes p ON p.hash=t.paste_hash
    WHERE t.status='error' ORDER BY t.regulation_id,t.paste_hash LIMIT 20`).all();
  const count=await db.prepare("SELECT COUNT(*) AS total FROM meta_teams WHERE status='error'").first<{total:number}>();
  return {total:count?.total??0,errors:rows.results};
}

// Reprocess only obsolete errors from already archived raw; no source access.
export async function reprocessMetaCorpusErrors() {
  const db=await getDatabase();
  const rows=await db.prepare("SELECT t.regulation_id,t.paste_hash,p.raw FROM meta_teams t JOIN meta_pastes p ON p.hash=t.paste_hash WHERE t.status='error' AND t.parser_version<>? ORDER BY t.regulation_id,t.paste_hash LIMIT ?").bind(META_PARSER_VERSION,BATCH_SIZE).all<{regulation_id:string;paste_hash:string;raw:string}>();
  for(const row of rows.results) await normalizeArchivedPaste(row.regulation_id,row.paste_hash,row.raw);
  return {...await metaCorpusStatus(),reprocessed:rows.results.length};
}
