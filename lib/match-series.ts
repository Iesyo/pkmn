import type { MatchRecord } from "./types";

export type SeriesEvidence = { seriesId: string; game: number };

export const SERIES_PARSER_VERSION = 2;

// Official protocol record emitted by Showdown's room-battle-bestof.
// Private room passwords are accepted but never retained in evidence.
// Never infer a series from adjacent ratings, names, timestamps or species.
export function parseBestOfThree(log: string): SeriesEvidence | null {
  const found = new Map<string, SeriesEvidence>();
  for (const line of log.split(/\r?\n/)) {
    const m = /^\|uhtml(?:change)?\|bestof\|<h2><strong>Game ([123])<\/strong> of <a href="\/(game-bestof3-[a-z0-9]+-[0-9]+)(?:-[a-z0-9]{31}pw)?">a best-of-3<\/a><\/h2>$/i.exec(line);
    if (!m) continue;
    const entry = {seriesId:m[2].toLowerCase(),game:Number(m[1])};
    found.set(entry.seriesId+":"+entry.game,entry);
  }
  return found.size===1 ? [...found.values()][0] : null;
}

export type HistoryGroup = {key:string;seriesId?:string;games:{match:MatchRecord;index:number;game?:number}[]};
export function groupBestOfThree(matches: MatchRecord[], evidence: Record<string,SeriesEvidence|null>): HistoryGroup[] {
  const buckets = new Map<string,HistoryGroup>();
  const result: HistoryGroup[] = [];
  const invalid = new Set<string>(), seen = new Set<string>();
  for (const match of matches) {
    const e=evidence[match.id];
    if (!e) continue;
    const k=e.seriesId+":"+e.game;
    if(seen.has(k)) invalid.add(e.seriesId);
    seen.add(k);
  }
  matches.forEach((match,index)=>{
    const e=evidence[match.id];
    if(!e||invalid.has(e.seriesId)){result.push({key:match.id,games:[{match,index}]});return;}
    let group=buckets.get(e.seriesId);
    if(!group){group={key:e.seriesId,seriesId:e.seriesId,games:[]};buckets.set(e.seriesId,group);result.push(group);}
    group.games.push({match,index,game:e.game});
  });
  for(const group of result)if(group.seriesId)group.games.sort((a,b)=>(a.game??0)-(b.game??0));
  return result;
}

// A BO3 is decided only when either side has two recorded victories.
export function summarizeBestOfThree(games: HistoryGroup["games"]) {
  const wins = games.filter(g => g.match.result === "win").length;
  const losses = games.filter(g => g.match.result === "loss").length;
  const result = wins === 2 && losses <= 1 ? "win" : losses === 2 && wins <= 1 ? "loss" : "pending";
  return { wins, losses, result };
}
