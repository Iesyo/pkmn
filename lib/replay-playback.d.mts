export type PlaybackMon={name:string;species:string;hp:number|null;status:string};
export type PlaybackBoard=Record<string,PlaybackMon>;
export type PlaybackFrame={active:PlaybackBoard;kind:string;actor?:string;target?:string;text:string};
export type PlaybackTurn={start:PlaybackBoard;frames:PlaybackFrame[]};
export function buildReplayPlayback(log:string):Record<number,PlaybackTurn>;
