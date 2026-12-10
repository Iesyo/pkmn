export type Rotation={used:string[];fingerprints:string[];last:string|null};
export function rivalKey(c:{id:string;pokepasteUrl?:string|null;savedPasteId?:string|null}):string;
export function fingerprint(paste:string):string;
export function cleanRotation(raw:unknown):Rotation;
export function chooseRotatingRival<T extends {id:string;pokepasteUrl?:string|null;savedPasteId?:string|null}>(shuffled:T[],history:unknown,load:(c:T)=>Promise<string>,progress?:(checked:number,total:number)=>void):Promise<{candidate:T;paste:string;state:Rotation}|null>;
