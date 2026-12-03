import data from "./champions-md-data.json" with { type: "json" };
// Shared data adapter for the vendored damage engine. Only the Champions
// generation is extended; no change to Gen 6-9, no unrestricted species fallback.
// Data derived from pinned Showdown sources, not from user-facing stat estimates.
function installChampionsMd(engine, data) {
  const generations = engine.Generations;
  const marker = Symbol.for("pkmn.champions-md-engine");
  if (generations[marker]) return engine;
  const originalGet = generations.get.bind(generations);
  const base = originalGet(0);
  const modern = [9,8,7,6].map(num => originalGet(num));
  function findModern(kind,id) {
    for (const generation of modern) {
      const value = generation[kind].get(id);
      if (value) return value;
    }
    return undefined;
  }
  function table(original, additions, transform) {
    const ids = new Set([...Object.keys(additions), ...Array.from(original, x => x.id)]);
    return {
      get(id) { return transform(id, original.get(id), additions[id]); },
      *[Symbol.iterator]() {
        for (const id of ids) {
          const value = this.get(id);
          if (value) yield value;
        }
      },
    };
  }
  const species = table(base.species, data.species, (id, current, extra) => {
    if (!extra) return current;
    const inherited = current ?? findModern("species",id) ?? {};
    return {...inherited,...extra, otherFormes: extra.otherFormes ?? []};
  });
  const abilities = table(base.abilities,data.abilities,(_id,current,extra) => current ?? extra);
  const items = table(base.items,data.items,(id,current,extra) => {
    if (!extra) return current;
    return {...(findModern("items",id) ?? {}),...current,...extra,...(engine.MEGA_STONES[extra.name] ? {megaStone:engine.MEGA_STONES[extra.name]} : {})};
  });
  const moveKeys = Object.fromEntries([...new Set([...Object.keys(data.moveNames),...Object.keys(data.moveOverrides)])].map(id => [id,true]));
  const moves = table(base.moves,moveKeys,(id,current,extra) => {
    if (!extra) return current;
    // Only moves listed in the pinned legal learnsets are eligible for import.
    const inherited = current ?? (data.moveNames[id] ? findModern("moves",id) : undefined);
    if (!inherited) return undefined;
    const override = data.moveOverrides[id] ?? {};
    return {...inherited,...override,flags:override.flags ?? inherited.flags};
  });
  const champions = {...base,species,abilities,items,moves};
  generations.get = function(num) { return num === 0 ? champions : originalGet(num); };
  Object.defineProperty(generations,marker,{value:true});
  return engine;
}

export function install(engine) { return installChampionsMd(engine,data); }
