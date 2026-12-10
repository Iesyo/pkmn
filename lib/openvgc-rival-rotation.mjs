// Persistent no-repeat rotation for the M-D rival corpus. No raw paste is stored.
export function rivalKey(c){return c.pokepasteUrl?.trim().replace(/\/+$/,"")||String(c.savedPasteId??c.id)}

export function fingerprint(paste){
  const canon=paste.replace(/\r\n?/g,"\n").trim().split(/\n\s*\n+/).map(block=>{
    const lines=block.split("\n").map(s=>s.trim().toLowerCase().replace(/\s+/g," ")).filter(Boolean);
    const header=lines.shift()??"";
    const [identity,item=""]=header.split(/\s+@\s+/);
    const gender=identity.match(/\s+\(([mf])\)$/)?.[1]??"";
    const base=identity.replace(/\s+\([mf]\)$/,"");
    const species=base.match(/\(([^()]+)\)$/)?.[1]??base;
    return [species,gender,item,...lines.sort()].join("\n");
  }).sort().join("\n\n");
  let h=14695981039346656037n;
  for(const c of canon){h^=BigInt(c.codePointAt(0));h=BigInt.asUintN(64,h*1099511628211n)}
  return h.toString(16);
}

export function cleanRotation(raw){
  const strings=x=>Array.isArray(x)?[...new Set(x.filter(v=>typeof v==="string"))].slice(-2000):[];
  return {used:strings(raw?.used),fingerprints:strings(raw?.fingerprints),last:typeof raw?.last==="string"?raw.last:null};
}

export async function chooseRotatingRival(shuffled,history,load,progress=()=>{}){
  const state=cleanRotation(history), last=state.last;
  const pool=[...new Map(shuffled.map(c=>[rivalKey(c),c])).values()];
  const loaded=new Map();
  let checked=0, lastCandidate=null;
  async function tryCycle(reset){
    const used=new Set(reset?[]:state.used), fps=new Set(reset?[]:state.fingerprints);
    for(const c of pool){
      const key=rivalKey(c);
      if(used.has(key))continue;
      used.add(key);
      if(!loaded.has(key)){
        progress(++checked,pool.length);
        try{const paste=await load(c);loaded.set(key,{paste,fp:fingerprint(paste)})}
        catch{loaded.set(key,null)}
      }
      const item=loaded.get(key);
      if(!item)continue;
      if(item.fp===last){lastCandidate??={candidate:c,...item};continue}
      if(fps.has(item.fp))continue;
      fps.add(item.fp);
      return {candidate:c,paste:item.paste,state:cleanRotation({used:[...used],fingerprints:[...fps],last:item.fp})};
    }
    return null;
  }
  const result=await tryCycle(false)??await tryCycle(true);
  if(result)return result;
  if(lastCandidate)return {candidate:lastCandidate.candidate,paste:lastCandidate.paste,state:{used:[rivalKey(lastCandidate.candidate)],fingerprints:[lastCandidate.fp],last:lastCandidate.fp}};
  return null;
}
