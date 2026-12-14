import { getDatabase } from "./raw";
import { fetchShowdownReplay } from "@/lib/showdown-replay";
import { parseBestOfThree, SERIES_PARSER_VERSION, type SeriesEvidence } from "@/lib/match-series";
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
      const row=await db.prepare("SELECT m.replay_url,m.origin,e.match_id AS checked,e.series_id,e.game,e.parser_version FROM matches m LEFT JOIN match_series_evidence e ON e.match_id=m.id WHERE m.id=?").bind(id).first<{replay_url:string;origin:string;checked:string|null;series_id:string|null;game:number|null;parser_version:number|null}>();
      if(!row||row.origin!=="showdown"){evidence[id]=null;return;}
      if(row.checked&&(row.parser_version??0)>=SERIES_PARSER_VERSION){evidence[id]=row.series_id&&row.game?{seriesId:row.series_id,game:row.game}:null;return;}
      try{
        const {replay}=await fetchShowdownReplay(row.replay_url);
        const found=parseBestOfThree(replay.log);
        await db.prepare("INSERT INTO match_series_evidence(match_id,series_id,game,checked_at,parser_version) VALUES(?,?,?,?,?) ON CONFLICT(match_id) DO UPDATE SET series_id=excluded.series_id,game=excluded.game,checked_at=excluded.checked_at,parser_version=excluded.parser_version WHERE match_series_evidence.parser_version < excluded.parser_version").bind(id,found?.seriesId??null,found?.game??null,new Date().toISOString(),SERIES_PARSER_VERSION).run();
        evidence[id]=found;
      }catch{unresolved.push(id);}
    }));
  }
  return {evidence,unresolved};
}
