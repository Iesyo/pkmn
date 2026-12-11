import { listMetaAnalyticsRegulations,loadMetaAnalytics,MetaAnalyticsUnavailable } from "@/db/meta-analytics";
import { readMetaFilters } from "@/lib/meta-analytics-filters";
import type { MetaCohort } from "@/lib/meta-analytics-types";

export const dynamic="force-dynamic";
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"cache-control":"no-store"}});
export async function GET(request:Request) {
  const params=new URL(request.url).searchParams;
  const regulation=params.get("regulation"),cohort=params.get("cohort")??"all",species=params.get("species")??"";
  if(!["all","featured","events"].includes(cohort)|| (regulation!==null&&!/^[a-z0-9-]{1,80}$/.test(regulation)) || (species!==""&&!/^[a-z0-9]{1,80}$/.test(species)))return json({error:"Filtros inválidos."},400);
  let filters;
  try{filters=readMetaFilters(params.get("filters"));}catch{return json({error:"Filtros inválidos."},400);}
  if(filters.length&&!species)return json({error:"Selecciona una especie."},400);
  try {
    if(!regulation)return json({regulations:await listMetaAnalyticsRegulations()});
    const result=await loadMetaAnalytics(regulation,cohort as MetaCohort,species,filters);
    if(!filters.length&&species&&"coverage" in result&&result.coverage.publications===0)return json({error:"No hay publicaciones para esa especie y cohorte."},404);
    return json(result);
  }catch(error){
    if(error instanceof MetaAnalyticsUnavailable)return json({error:error.message},409);
    console.error("Meta Analytics",error);
    return json({error:"No se pudieron consultar las estadísticas del corpus. Comprueba las migraciones."},503);
  }
}
