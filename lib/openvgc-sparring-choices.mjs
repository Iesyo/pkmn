// OpenVGC M-D joint legality: 0..15 move/target, 16..19 switch, 20 pass.
// Derived from native masks and legal::joint_is_legal in v0.3.0.
// The engine remains the final authority.
export const isSwitch = a => a >= 16 && a < 20;
export function slotActions(b, slot) {
  const normal = b.actions[slot] >>> 0;
  const mega = b.gimmick[slot] >>> 0;
  const out = [];
  for (let a = 0; a <= 20; a++) {
    if (normal & (1 << a)) out.push([a,0]);
    if (a < 16 && (mega & (1 << a))) out.push([a,1]);
  }
  return out;
}
export function legalJoint(b, a, c) {
  if (!a || !c || !b.human_to_move) return false;
  const contains = (slot, pair) => slotActions(b,slot).some(x=>x[0]===pair[0]&&x[1]===pair[1]);
  return contains(0,a)&&contains(1,c)&&!(a[1]&&c[1])&&
    !(isSwitch(a[0])&&a[0]===c[0])&&
    Number(isSwitch(a[0]))+Number(isSwitch(c[0]))>=b.min_switches;
}
export function completePasses(b, selected) {
  return [0,1].map(slot=>{
    const all=slotActions(b,slot);
    return all.length===1&&all[0][0]===20?all[0]:selected[slot]??null;
  });
}
export function availableActions(b,slot,selected) {
  const other=selected[1-slot];
  const counterparts=other?[other]:slotActions(b,1-slot);
  return slotActions(b,slot).filter(a=>counterparts.some(c=>slot===0?legalJoint(b,a,c):legalJoint(b,c,a)));
}
export function targetCode(slot, fieldSlot) {
  if(fieldSlot==="p2a")return 0;
  if(fieldSlot==="p2b")return 1;
  if(fieldSlot==="p1"+"ab"[slot])return 3;
  if(fieldSlot==="p1"+"ab"[1-slot])return 2;
  return -1;
}
