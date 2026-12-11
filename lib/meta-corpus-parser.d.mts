export const META_PARSER_VERSION: number;
export function metaId(value: unknown): string;
export type MetaPoints = Record<"hp"|"atk"|"def"|"spa"|"spd"|"spe", number>;
export type MetaSet = {slot:number;species:string;speciesId:string;item:string|null;ability:string|null;nature:string|null;level:number|null;teraType:string|null;pointsKind:"SP"|"EV"|null;pointsRaw:string|null;points:MetaPoints|null;moves:string[];duplicateMoves:number};
export function observedPoints(raw:string|null,kind:"SP"|"EV"):MetaPoints|null;
export function parseMetaPaste(raw:string,formatId:string):MetaSet[];
