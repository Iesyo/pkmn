export type PlaybackVolatile={id:string;name:string;count?:number;lifetime?:"switch"|"turn"|"move"};
export type PlaybackMon={name:string;species:string;hp:number|null;status:string;boosts?:Record<string,number>;volatiles?:PlaybackVolatile[];item?:string;ability?:string;abilitySuppressed?:boolean;transformedSpecies?:string};
export type PlaybackBoard=Record<string,PlaybackMon>;
export type PlaybackRosterMon=PlaybackMon&{side:'p1'|'p2';previewSpecies:string};
export type PlaybackRoster=Record<string,PlaybackRosterMon>;
export type ReplayRosterCard={species:string;hp:number|null;status:string;active:boolean};
export type PlaybackOutcome={text:string;tone:'damage'|'critical'|'heal'|'neutral'};
export type PlaybackEffect={scope:'weather'|'field'|'p1'|'p2';name:string;start:number|null;elapsed:number;layers?:number;remainingMin:number|null;remainingMax:number|null};
export type PlaybackFrame={effects:PlaybackEffect[];outcomes?:PlaybackOutcome[];slotOutcomes?:Record<string,PlaybackOutcome[]>;roster:PlaybackRoster;active:PlaybackBoard;conditions:string[];protectedSlots:string[];kind:string;label?:string;targets?:string[];actor?:string;target?:string;text:string};
export type PlaybackTurn={effects:PlaybackEffect[];roster:PlaybackRoster;start:PlaybackBoard;conditions:string[];frames:PlaybackFrame[]};
export function buildReplayPlayback(log:string):Record<number,PlaybackTurn>;
export function projectReplayRoster(names:string[],side:'p1'|'p2',roster:PlaybackRoster|undefined,active:PlaybackBoard):ReplayRosterCard[];
export function replayEffectId(value:string):string;
export function battleEffectLabel(value:string):string;

export function projectLiveBattleEffects(field:{weather?:string;weather_turns?:number;terrain?:string;terrain_turns?:number;trick_room?:number;gravity?:number;magic_room?:number;wonder_room?:number;fairy_lock?:number;mud_sport?:number;water_sport?:number},ownConditions?:Record<string,number>,rivalConditions?:Record<string,number>):PlaybackEffect[];

export function groupNativeReplayTurns(positions:ReadonlyArray<{resolved_turn:number|null}>):{turn:number;start:number;end:number}[];

export function projectReplayPreview(log:string|undefined,names:string[],side:"p1"|"p2"):{leads:string[];back:string[];unassigned:string[];unseen:string[];leftOut:boolean;hasEvidence:boolean};
