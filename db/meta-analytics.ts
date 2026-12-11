import { getDatabase } from "./raw";
import { ANALYTICS_ALGORITHM, overviewQueries, detailQueries } from "@/lib/meta-analytics-queries.mjs";
import { META_PARSER_VERSION } from "@/lib/meta-corpus-parser.mjs";
import type { MetaCohort, MetaRegulation, MetaOverview, MetaDetail } from "@/lib/meta-analytics-types";

export async function listMetaAnalyticsRegulations() {
  const db=await getDatabase();
  const rows=await db.prepare("SELECT id,label,catalog_fetched_at,featured_available,analytics_revision AS revision FROM meta_regulations ORDER BY id DESC").all<MetaRegulation>();
  return rows.results;
}

export class MetaAnalyticsUnavailable extends Error {}
const cacheAlgorithm=ANALYTICS_ALGORITHM*1000+META_PARSER_VERSION;
const inFlight=new Map<string,Promise<MetaOverview|MetaDetail>>();

async function readRegulation(db:D1Database,id:string) {
  return db.prepare("SELECT id,label,catalog_fetched_at,featured_available,analytics_revision AS revision FROM meta_regulations WHERE id=?").bind(id).first<MetaRegulation>();
}

export async function loadMetaAnalytics(regulationId:string,cohort:MetaCohort,speciesId:string) {
  const db=await getDatabase();
  const regulation=await readRegulation(db,regulationId);
  if(!regulation) throw new MetaAnalyticsUnavailable("Regulación no registrada en el corpus.");
  if(!regulation.catalog_fetched_at) throw new MetaAnalyticsUnavailable("El catálogo aún no está completo. Termina Actualizar bases.");
  const key=JSON.stringify([regulationId,cohort,speciesId,regulation.revision]);
  const existing=inFlight.get(key);
  if(existing) return existing;
  const next:Promise<MetaOverview|MetaDetail>=compute(db,regulation,cohort,speciesId).finally(()=>{if(inFlight.get(key)===next)inFlight.delete(key);});
  inFlight.set(key,next);
  return next;
}

async function compute(db:D1Database,regulation:MetaRegulation,cohort:MetaCohort,speciesId:string):Promise<MetaOverview|MetaDetail> {
  const {id,revision}=regulation;
  const cached=await db.prepare("SELECT payload FROM meta_analytics_cache WHERE regulation_id=? AND cohort=? AND species_id=? AND revision=? AND algorithm=?")
    .bind(id,cohort,speciesId,revision,cacheAlgorithm).first<{payload:string}>();
  if(cached) {
    try { return JSON.parse(cached.payload) as MetaOverview|MetaDetail; }
    catch { /* Invalid derived cache is recomputable from the corpus. */ }
  }
  // All read queries are evaluated within one D1 batch transaction. A changed
  // source revision prevents stale calculations from being cached.
  const statements=speciesId
    ? detailQueries.map(sql=>db.prepare(sql).bind(id,cohort,speciesId,META_PARSER_VERSION))
    : overviewQueries.map((sql,i)=>db.prepare(sql).bind(...(i===0?[id,cohort,META_PARSER_VERSION]:[id,cohort])));
  const results=await db.batch(statements);
  const rows=results.map(x=>x.results);
  const payload=(speciesId
    ? {coverage:rows[0][0],forms:rows[1],partners:rows[2],fields:rows[3],spreads:rows[4],combinations:rows[5]}
    : {coverage:rows[0][0],species:rows[1]}) as unknown as MetaOverview|MetaDetail;
  const current=await readRegulation(db,id);
  if(!current || current.revision!==revision || !current.catalog_fetched_at) throw new MetaAnalyticsUnavailable("El corpus cambió mientras se calculaban las estadísticas. Vuelve a consultar.");
  if(speciesId && payload.coverage.publications===0)return payload;
  await db.prepare(`INSERT INTO meta_analytics_cache(regulation_id,cohort,species_id,revision,algorithm,payload,built_at)
    SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM meta_regulations WHERE id=? AND analytics_revision=? AND catalog_fetched_at IS NOT NULL)
    ON CONFLICT(regulation_id,cohort,species_id) DO UPDATE SET revision=excluded.revision,algorithm=excluded.algorithm,payload=excluded.payload,built_at=excluded.built_at
    WHERE meta_analytics_cache.revision<=excluded.revision`)
    .bind(id,cohort,speciesId,revision,cacheAlgorithm,JSON.stringify(payload),new Date().toISOString(),id,revision).run();
  return payload;
}
