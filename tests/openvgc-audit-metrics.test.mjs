import assert from "node:assert/strict";
import test from "node:test";
import { scoreInterval, pickComparison } from "../lib/openvgc-audit-metrics.mjs";

test("zero wins and all wins retain uncertainty",()=>{
  const [lo,hi]=scoreInterval(0,13);
  assert.equal(lo,0);
  assert.ok(hi>.20&&hi<.24);
  const [allLo,allHi]=scoreInterval(1,13);
  assert.ok(allLo>.76&&allLo<.80);
  assert.equal(allHi,1);
});
test("pick comparison uses pooled score, not weighted mean",()=>{
  const r=pickComparison({brought:.5,score_when_brought:.6},100,40);
  assert.deepEqual(r,{withScore:.6,withoutScore:.2,withGames:50,withoutGames:50});
});
test("small samples, missing and inconsistent results are not promoted",()=>{
  assert.equal(pickComparison({brought:.03,score_when_brought:1},100,40),undefined);
  assert.equal(pickComparison({brought:.5,score_when_brought:null},100,40),undefined);
  assert.equal(pickComparison({brought:.5,score_when_brought:1},100,10),undefined);
});
