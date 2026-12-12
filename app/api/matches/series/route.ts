import {getMatchSeriesEvidence} from "@/db/match-series";
import {apiError} from "@/lib/http";
export const dynamic="force-dynamic";
export async function POST(request:Request){
  try{const body=await request.json() as {ids?:unknown};return Response.json(await getMatchSeriesEvidence(body.ids),{headers:{"cache-control":"no-store"}});}
  catch(error){return apiError(error);}
}
