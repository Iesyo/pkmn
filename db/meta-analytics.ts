import { getDatabase } from "./raw";
import { ANALYTICS_ALGORITHM, overviewQueries, detailQueries, publicationCountQuery, publicationPageQuery, filteredDetailQueries, filteredPublicationCountQuery, filteredPublicationPageQuery } from "@/lib/meta-analytics-queries.mjs";
import { META_PARSER_VERSION } from "@/lib/meta-corpus-parser.mjs";
import { buildVgcPastesSheetUrl,getVgcPastesFormat,type VgcPastesScoutingResponse,type VgcPastesTeam } from "@/lib/vgcpastes-scouting";
import type { MetaFilter } from "@/lib/meta-analytics-filters";
import type { MetaCohort, MetaRegulation, MetaOverview, MetaDetail } from "@/lib/meta-analytics-types";

export async function listMetaAnalyticsRegulations() {
  const db=await getDatabase();
  const rows=await db.prepare("SELECT id,label,catalog_fetched_at,featured_available,analytics_revision AS revision FROM meta_regulations ORDER BY id DESC").all<MetaRegulation>();
  return rows.results;
}

export class MetaAnalyticsUnavailable extends Error {}
const cacheAlgorithm=ANALYTICS_ALGORITHM*1000+META_PARSER_VERSION;
const inFlight=new Map<string,Promise<MetaOverview|MetaDetail>>();
// Avoid combinatorial growth of the persistent materialized cache.
const filteredMemo=new Map<string,MetaOverview|MetaDetail>();

async function readRegulation(db:D1Database,id:string) {
  return db.prepare("SELECT id,label,catalog_fetched_at,featured_available,analytics_revision AS revision FROM meta_regulations WHERE id=?").bind(id).first<MetaRegulation>();
}

export async function loadMetaAnalytics(regulationId:string,cohort:MetaCohort,speciesId:string,filters:MetaFilter[]=[]) {
  const db=await getDatabase();
  const regulation=await readRegulation(db,regulationId);
  if(!regulation) throw new MetaAnalyticsUnavailable("Regulación no registrada en el corpus.");
  if(!regulation.catalog_fetched_at) throw new MetaAnalyticsUnavailable("El catálogo aún no está completo. Termina Actualizar bases.");
  const key=JSON.stringify([regulationId,cohort,speciesId,regulation.revision,filters]);
  const memo=filters.length?filteredMemo.get(key):undefined;
  if(memo)return memo;
  const existing=inFlight.get(key);
  if(existing) return existing;
  const next:Promise<MetaOverview|MetaDetail>=compute(db,regulation,cohort,speciesId,filters).then(payload=>{
    if(filters.length){filteredMemo.set(key,payload);while(filteredMemo.size>64){const oldest=filteredMemo.keys().next().value;if(oldest===undefined)break;filteredMemo.delete(oldest);}}
    return payload;
  }).finally(()=>{if(inFlight.get(key)===next)inFlight.delete(key);});
  inFlight.set(key,next);
  return next;
}

async function compute(db:D1Database,regulation:MetaRegulation,cohort:MetaCohort,speciesId:string,filters:MetaFilter[]):Promise<MetaOverview|MetaDetail> {
  const {id,revision}=regulation;
  const cached=filters.length?null:await db.prepare("SELECT payload FROM meta_analytics_cache WHERE regulation_id=? AND cohort=? AND species_id=? AND revision=? AND algorithm=?")
    .bind(id,cohort,speciesId,revision,cacheAlgorithm).first<{payload:string}>();
  if(cached) {
    try { return JSON.parse(cached.payload) as MetaOverview|MetaDetail; }
    catch { /* Invalid derived cache is recomputable from the corpus. */ }
  }
  // All read queries are evaluated within one D1 batch transaction. A changed
  // source revision prevents stale calculations from being cached.
  const statements=speciesId
    ? (filters.length?filteredDetailQueries:detailQueries).map(sql=>db.prepare(sql).bind(id,cohort,speciesId,META_PARSER_VERSION,...(filters.length?[JSON.stringify(filters)]:[])))
    : overviewQueries.map((sql,i)=>db.prepare(sql).bind(...(i===0?[id,cohort,META_PARSER_VERSION]:[id,cohort])));
  const results=await db.batch(statements);
  const rows=results.map(x=>x.results);
  const payload=(speciesId
    ? {coverage:rows[0][0],forms:rows[1],partners:rows[2],fields:rows[3],spreads:rows[4],combinations:rows[5]}
    : {coverage:rows[0][0],species:rows[1]}) as unknown as MetaOverview|MetaDetail;
  const current=await readRegulation(db,id);
  if(!current || current.revision!==revision || !current.catalog_fetched_at) throw new MetaAnalyticsUnavailable("El corpus cambió mientras se calculaban las estadísticas. Vuelve a consultar.");
  if(filters.length || (speciesId && payload.coverage.publications===0))return payload;
  await db.prepare(`INSERT INTO meta_analytics_cache(regulation_id,cohort,species_id,revision,algorithm,payload,built_at)
    SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM meta_regulations WHERE id=? AND analytics_revision=? AND catalog_fetched_at IS NOT NULL)
    ON CONFLICT(regulation_id,cohort,species_id) DO UPDATE SET revision=excluded.revision,algorithm=excluded.algorithm,payload=excluded.payload,built_at=excluded.built_at
    WHERE meta_analytics_cache.revision<=excluded.revision`)
    .bind(id,cohort,speciesId,revision,cacheAlgorithm,JSON.stringify(payload),new Date().toISOString(),id,revision).run();
  return payload;
}

// Local-only team browser; never refresh or fetch a catalogue to list teams.
export async function listMetaAnalyticsPublications(id:string,cohort:MetaCohort,speciesId:string,requestedPage:number,filters:MetaFilter[]=[]):Promise<VgcPastesScoutingResponse> {
  const db=await getDatabase();
  const regulation=await readRegulation(db,id),format=getVgcPastesFormat(id);
  if(!regulation?.catalog_fetched_at || !format)throw new MetaAnalyticsUnavailable("El catálogo aún no está completo.");
  const binds=filters.length?[id,cohort,speciesId,META_PARSER_VERSION,JSON.stringify(filters)]:[id,cohort,speciesId];
  const count=await db.prepare(filters.length?filteredPublicationCountQuery:publicationCountQuery).bind(...binds).first<{total:number}>();
  const totalItems=count?.total??0,pageSize=12,totalPages=Math.ceil(totalItems/pageSize);
  const page=Math.min(requestedPage,Math.max(1,totalPages));
  const rows=await db.prepare(filters.length?filteredPublicationPageQuery:publicationPageQuery).bind(...binds,pageSize,(page-1)*pageSize).all<{source_id:string;paste_url:string|null;featured:number|null;featured_category:string|null;metadata_json:string}>();
  const current=await readRegulation(db,id);
  if(!current?.catalog_fetched_at||current.revision!==regulation.revision)throw new MetaAnalyticsUnavailable("El corpus cambió durante la consulta. Reintenta.");
  const teams=rows.results.map(row=>({...JSON.parse(row.metadata_json) as VgcPastesTeam,id:row.source_id,pokepasteUrl:row.paste_url??"",featured:row.featured===null?undefined:Boolean(row.featured),featuredCategory:row.featured_category??undefined}));
  return {source:{label:"VGCPastes Repository",url:buildVgcPastesSheetUrl(format)},fetchedAt:regulation.catalog_fetched_at,format,formats:[format],pokemonOptions:[],query:{pokemon:[],player:"",event:"",rank:"",date:"",hasEvs:false,hasPaste:false,hasReplica:false,featuredOnly:cohort==="featured",page,pageSize},pagination:{page,pageSize,totalItems,totalPages,totalAvailable:totalItems},teams};
}
