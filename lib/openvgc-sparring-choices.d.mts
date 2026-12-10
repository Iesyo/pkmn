export type Choice = [number, number];
export type ChoiceMask = {actions:number[];gimmick:number[];human_to_move:boolean;min_switches:number};
export function isSwitch(a:number):boolean;
export function slotActions(b:ChoiceMask,slot:number):Choice[];
export function legalJoint(b:ChoiceMask,a:Choice|null,c:Choice|null):boolean;
export function completePasses(b:ChoiceMask,selected:(Choice|null)[]):(Choice|null)[];
export function availableActions(b:ChoiceMask,slot:number,selected:(Choice|null)[]):Choice[];
export function targetCode(slot:number,fieldSlot:string):number;
