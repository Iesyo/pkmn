import { listMetaAnalyticsPublications,MetaAnalyticsUnavailable } from "@/db/meta-analytics";
import { readMetaFilters } from "@/lib/meta-analytics-filters";
import type { MetaCohort } from "@/lib/meta-analytics-types";

export const dynamic="force-dynamic";
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"cache-control":"no-store"}});
export async function GET(request:Request) {
  const params=new URL(request.url).searchParams;
  const regulation=params.get("regulation")??"",cohort=params.get("cohort")??"all",species=params.get("species")??"",page=Number(params.get("page")??1);
  if(!/^[a-z0-9-]{1,80}$/.test(regulation)||!["all","featured","events"].includes(cohort)||! /^[a-z0-9]{1,80}$/.test(species)||!Number.isSafeInteger(page)||page<1)return json({error:"Filtros inválidos."},400);
  let filters;
  try{filters=readMetaFilters(params.get("filters"));}catch{return json({error:"Filtros inválidos."},400);}
  try{return json(await listMetaAnalyticsPublications(regulation,cohort as MetaCohort,species,page,filters));}
  catch(error){
    if(error instanceof MetaAnalyticsUnavailable)return json({error:error.message},409);
    console.error("Meta Analytics publications",error);
    return json({error:"No se pudieron consultar los equipos publicados."},503);
  }
}
