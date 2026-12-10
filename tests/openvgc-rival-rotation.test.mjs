import test from "node:test";
import assert from "node:assert/strict";
import { chooseRotatingRival, fingerprint } from "../lib/openvgc-rival-rotation.mjs";
const pool = ["a","b","c","d"].map(id=>({id}));
const pastes={a:"A @ X\n- P\n- Q",b:"A @ X\n- Q\n- P",c:"C @ X\n- P",d:"D @ X\n- P"};
const load=async c=>pastes[c.id];
test("rotation skips same paste and survives serialization",async()=>{
 let state=null,chosen=[];
 for(let i=0;i<6;i++){
  const result=await chooseRotatingRival(pool,state,load);
  chosen.push(result.candidate.id);
  state=JSON.parse(JSON.stringify(result.state));
 }
 assert.deepEqual(chosen,["a","c","d","a","c","d"]);
});
test("fingerprints ignore nicknames and set order",()=>{
 assert.equal(fingerprint("Nick (A) @ X\n- Q\n- P"),fingerprint(pastes.a));
 assert.equal(fingerprint(pastes.a+"\n\n"+pastes.c),fingerprint(pastes.c+"\n\n"+pastes.a));
});
test("tries beyond twenty inaccessible candidates",async()=>{
 const list=Array.from({length:157},(_,i)=>({id:String(i)}));
 const result=await chooseRotatingRival(list,null,async c=>{if(c.id!=="156")throw Error("incomplete");return pastes.a});
 assert.equal(result.candidate.id,"156");
});
test("single usable paste can repeat only after checking alternatives",async()=>{
 const list=[{id:"c"},{id:"bad"}];const loader=async c=>{if(c.id==="bad")throw Error("bad");return pastes.c};
 const a=await chooseRotatingRival(list,null,loader);
 const b=await chooseRotatingRival(list,a.state,loader);
 assert.equal(b.candidate.id,"c");
});
