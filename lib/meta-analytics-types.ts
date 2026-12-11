export type MetaCohort="all"|"featured"|"events";
export type MetaRegulation={id:string;label:string;catalog_fetched_at:string|null;featured_available:number;revision:number};
export type MetaFrequency={id:string;name:string;count:number};
export type MetaSpread={kind:"SP"|"EV";hp:number;atk:number;def:number;spa:number;spd:number;spe:number;count:number};
export type MetaCombination=MetaSpread & {species:string;item:string;ability:string;nature:string;moves:string};
export type MetaOverview={coverage:{publications:number;downloaded:number|null;parsed:number|null;partial:number|null};species:MetaFrequency[]};
export type MetaDetail={
  coverage:{publications:number;sets:number;publications_with_sets:number;items:number;abilities:number;natures:number;tera:number;points:number;moves:number;complete_sets:number};
  forms:MetaFrequency[];partners:MetaFrequency[];
  fields:{kind:"items"|"abilities"|"natures"|"tera"|"moves";name:string;count:number}[];
  spreads:MetaSpread[];combinations:MetaCombination[];
};
