import assert from "node:assert/strict";
import test from "node:test";
import { scoreInterval, pickComparison, auditAttendance } from "../lib/openvgc-audit-metrics.mjs";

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

test("audit attendance uses preview and matchup score uses only real simulated picks",()=>{
  const rows = auditAttendance([
    {games:100,species:["A","B","C"],detail:{games:100,theirs:[{mon:"A",brought:.4,score_when_brought:.75},{mon:"B",brought:.5,score_when_brought:.2},{mon:"C",brought:0,score_when_brought:null}]}},
    {games:50,species:["A","D"],detail:null},
    {games:20,species:["E"],detail:{games:20,theirs:[{mon:"E",brought:1,score_when_brought:.5}]}},
  ]);
  assert.equal(rows.totalGames,170);
  assert.equal(rows.gamesWithPicks,120);
  assert.equal(rows.highest[0].species,"A");
  assert.equal(rows.highest[0].games,150);
  assert.equal(rows.best[0].games,40);
  assert.equal(rows.best[0].winRate,75);
  assert.equal(rows.worst[0].species,"B");
  assert.equal(rows.worst[0].winRate,20);
  assert.deepEqual(rows.best.map(r=>r.species),["A"]);
  assert.deepEqual(rows.worst.map(r=>r.species),["B"]);
});
test("audit attendance does not fabricate pick results when detail is missing",()=>{
  const r=auditAttendance([{games:10,species:["A"],detail:null}]);
  assert.equal(r.highest[0].attendanceRate,100);
  assert.equal(r.gamesWithPicks,0);
  assert.deepEqual(r.best,[]);
  assert.deepEqual(r.worst,[]);
});
