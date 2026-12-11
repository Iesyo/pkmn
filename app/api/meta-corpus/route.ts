import { advanceMetaCorpus, metaCatalogFetchedAt, metaCorpusStatus, metaCorpusParseErrors, recordMetaCatalog, reprocessMetaCorpusErrors } from "@/db/meta-corpus";
import { discoverVgcPastesFormats, loadVgcPastesFormat, VGCPASTES_SOURCE_CACHE_TTL_MS } from "@/lib/vgcpastes-scouting-server";
import { DEFAULT_VGCPASTES_FORMAT_ID, getVgcPastesFormat } from "@/lib/vgcpastes-scouting";

export const dynamic="force-dynamic";
let busy=false;
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}});
export async function GET(request:Request) {
  try { return json(new URL(request.url).searchParams.get("errors")==="1" ? await metaCorpusParseErrors() : await metaCorpusStatus()); }
  catch (error) { console.error("Meta corpus status",error); return json({error:"No se pudo consultar el corpus. Comprueba las migraciones."},503); }
}
// Bounded ingest used by the global refresh and explicit maintenance calls.
// GET never downloads or mutates the corpus.
export async function POST(request:Request) {
  if (busy) return json({error:"Hay una sincronización del corpus en curso."},409);
  let payload:{format?:unknown;refreshCatalog?:unknown;action?:unknown};
  try { payload=await request.json(); if (!payload || typeof payload!=="object" || Array.isArray(payload)) throw Error(); }
  catch { return json({error:"Solicitud inválida."},400); }
  const requested=payload.format??"latest";
  if (typeof requested!=="string" || (requested!=="latest" && !getVgcPastesFormat(requested))) return json({error:"Regulación no reconocida."},400);
  if (busy) return json({error:"Hay una sincronización del corpus en curso."},409);
  busy=true;
  try {
    if (payload.action==="reprocess-errors") return json(await reprocessMetaCorpusErrors());
    const id=requested==="latest" ? ((await discoverVgcPastesFormats()).formats[0]?.id??DEFAULT_VGCPASTES_FORMAT_ID) : getVgcPastesFormat(requested)!.id;
    const last=await metaCatalogFetchedAt(id);
    const expired=!last || !Number.isFinite(Date.parse(last)) || Date.now()-Date.parse(last)>=VGCPASTES_SOURCE_CACHE_TTL_MS;
    if (payload.refreshCatalog===true || expired) {
      const source=await loadVgcPastesFormat(id,{force:payload.refreshCatalog===true});
      if (await metaCatalogFetchedAt(id)!==source.fetchedAt) await recordMetaCatalog(source);
    }
    return json(await advanceMetaCorpus(id));
  } catch(error) {
    console.error("Meta corpus ingest",error);
    return json({error:error instanceof Error ? error.message : "No se pudo sincronizar el corpus."},502);
  } finally { busy=false; }
}
