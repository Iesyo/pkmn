import { getDatabase } from "./raw";
import { fetchShowdownReplay } from "@/lib/showdown-replay";
import { parseBestOfThree, type SeriesEvidence } from "@/lib/match-series";
import { DomainError } from "./queries";

export async function getMatchSeriesEvidence(input:unknown){
  if(!Array.isArray(input)||input.length>20||input.some(x=>typeof x!=="string"||x.length>100))
    throw new DomainError("Identificadores de partidas inválidos.");
  const ids=[...new Set(input as string[])];
  const db=await getDatabase();
  const evidence:Record<string,SeriesEvidence|null>={};
  const unresolved:string[]=[];
  // Only registered, official Showdown replay URLs. No external URL supplied by callers.
  for(let offset=0;offset<ids.length;offset+=3){
    await Promise.all(ids.slice(offset,offset+3).map(async id=>{
      const row=await db.prepare("SELECT m.replay_url,m.origin,e.match_id AS checked,e.series_id,e.game FROM matches m LEFT JOIN match_series_evidence e ON e.match_id=m.id WHERE m.id=?").bind(id).first<{replay_url:string;origin:string;checked:string|null;series_id:string|null;game:number|null}>();
      if(!row||row.origin!=="showdown"){evidence[id]=null;return;}
      if(row.checked){evidence[id]=row.series_id&&row.game?{seriesId:row.series_id,game:row.game}:null;return;}
      try{
        const {replay}=await fetchShowdownReplay(row.replay_url);
        const found=parseBestOfThree(replay.log);
        await db.prepare("INSERT INTO match_series_evidence(match_id,series_id,game,checked_at) VALUES(?,?,?,?) ON CONFLICT(match_id) DO NOTHING").bind(id,found?.seriesId??null,found?.game??null,new Date().toISOString()).run();
        evidence[id]=found;
      }catch{unresolved.push(id);}
    }));
  }
  return {evidence,unresolved};
}
