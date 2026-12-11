export type MetaFilterKind="form"|"partner"|"moves"|"items"|"abilities"|"natures"|"tera"|"spread";
export type MetaFilter={kind:MetaFilterKind;value:string};
const kinds=new Set<MetaFilterKind>(["form","partner","moves","items","abilities","natures","tera","spread"]);
export function normalizeMetaFilterValue(kind:MetaFilterKind,value:string){
  return kind==="spread"?value:value.trim().toLowerCase();
}
export function readMetaFilters(raw:string|null):MetaFilter[]{
  if(!raw)return [];
  if(raw.length>4096)throw new Error("Demasiados filtros.");
  const data:unknown=JSON.parse(raw);
  if(!Array.isArray(data)||data.length>16)throw new Error("Filtros inválidos.");
  const result:MetaFilter[]=[];
  for(const f of data){
    if(!f||typeof f!=="object"||!kinds.has(f.kind)||typeof f.value!=="string"||f.value.length>120)throw new Error("Filtro inválido.");
    const kind=f.kind as MetaFilterKind,value=normalizeMetaFilterValue(kind,f.value);
    if((!value&&kind!=="items")||(["form","partner"].includes(kind)&&! /^[a-z0-9]{1,80}$/.test(value))||(kind==="spread"&&!/^(SP|EV):(?:\d{1,3}:){5}\d{1,3}$/.test(value)))throw new Error("Valor de filtro inválido.");
    if(result.some(x=>x.kind===kind&&x.value===value))continue;
    if(kind!=="partner"&&kind!=="moves"&&result.some(x=>x.kind===kind))throw new Error("Filtro repetido.");
    result.push({kind,value});
  }
  if(result.filter(x=>x.kind==="moves").length>4||result.filter(x=>x.kind==="partner").length>5)throw new Error("Demasiados movimientos o compañeros.");
  return result.sort((a,b)=>a.kind.localeCompare(b.kind)||a.value.localeCompare(b.value));
}
