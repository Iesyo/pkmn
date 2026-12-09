export type PlaybackMon={name:string;species:string;hp:number|null;status:string;boosts?:Record<string,number>};
export type PlaybackBoard=Record<string,PlaybackMon>;
export type PlaybackFrame={active:PlaybackBoard;conditions:string[];protectedSlots:string[];kind:string;label?:string;targets?:string[];actor?:string;target?:string;text:string};
export type PlaybackTurn={start:PlaybackBoard;conditions:string[];frames:PlaybackFrame[]};
export function buildReplayPlayback(log:string):Record<number,PlaybackTurn>;
