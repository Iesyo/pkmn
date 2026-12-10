import assert from "node:assert/strict";
import test from "node:test";
import { availableActions, completePasses, legalJoint, targetCode } from "../lib/openvgc-sparring-choices.mjs";
const bits=(...a)=>a.reduce((m,i)=>m|(1<<i),0);
const fixture=(actions,gimmick=[0,0],min_switches=0)=>({actions,gimmick,min_switches,human_to_move:true});
test("mega is available before the attack and cannot be selected twice",()=>{
 const b=fixture([bits(0,1),bits(0,1)],[bits(0,1),bits(0,1)]);
 assert.deepEqual(availableActions(b,0,[null,null]),[[0,0],[0,1],[1,0],[1,1]]);
 assert.deepEqual(availableActions(b,1,[[0,1],null]),[[0,0],[1,0]]);
 assert.equal(legalJoint(b,[0,1],[0,1]),false);
});
test("switch reserves cannot be duplicated",()=>{
 const b=fixture([bits(16,17),bits(16,17)]);
 assert.deepEqual(availableActions(b,1,[[16,0],null]),[[17,0]]);
 assert.equal(legalJoint(b,[16,0],[16,0]),false);
});
test("forced replacement preselects pass and demands required switch",()=>{
 const b=fixture([bits(20),bits(16,17)], [0,0],1);
 const a=completePasses(b,[null,null]);
 assert.deepEqual(a,[[20,0],null]);
 assert.deepEqual(availableActions(b,1,a),[[16,0],[17,0]]);
 assert.equal(legalJoint(b,a[0],[16,0]),true);
});
test("only choices with a possible legal joint are offered",()=>{
 const b=fixture([bits(16,20),bits(16,20)],[0,0],1);
 assert.deepEqual(availableActions(b,1,[[20,0],null]),[[16,0]]);
 assert.deepEqual(availableActions(b,1,[[16,0],null]),[[20,0]]);
 assert.equal(legalJoint(b,[20,0],[20,0]),false);
});
test("target positions map correctly for both active slots",()=>{
 assert.deepEqual(["p2a","p2b","p1a","p1b"].map(s=>targetCode(0,s)),[0,1,3,2]);
 assert.deepEqual(["p2a","p2b","p1a","p1b"].map(s=>targetCode(1,s)),[0,1,2,3]);
 assert.equal(targetCode(1,"invalid"),-1);
});
test("invalid or stale actions cannot form a legal joint",()=>{
 const b=fixture([bits(3),bits(7)]);
 assert.equal(legalJoint(b,[3,0],[7,0]),true);
 assert.equal(legalJoint(b,[3,1],[7,0]),false);
 assert.equal(legalJoint(b,[0,0],[7,0]),false);
 assert.equal(legalJoint({...b,human_to_move:false},[3,0],[7,0]),false);
});
