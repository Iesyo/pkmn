import {getPreviewMatrix,startPreviewMatrix,cancelPreviewMatrix} from "@/db/replay-preview-matrices";
import {apiError} from "@/lib/http";
export const dynamic="force-dynamic";
type Context={params:Promise<{id:string;analysisId:string}>};
const json=(value:unknown)=>Response.json(value,{headers:{"cache-control":"no-store"}});
export async function GET(_request:Request,context:Context){try{const {id,analysisId}=await context.params;return json(await getPreviewMatrix(id,analysisId));}catch(error){return apiError(error);}}
export async function POST(request:Request,context:Context){try{const {id,analysisId}=await context.params;return json(await startPreviewMatrix(id,analysisId,new URL(request.url).searchParams.get("refine")==="1"));}catch(error){return apiError(error);}}
export async function DELETE(_request:Request,context:Context){try{const {id,analysisId}=await context.params;return json(await cancelPreviewMatrix(id,analysisId));}catch(error){return apiError(error);}}
