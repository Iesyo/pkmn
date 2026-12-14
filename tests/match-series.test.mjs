import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const source=readFileSync(new URL("../lib/match-series.ts",import.meta.url),"utf8");
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {parseBestOfThree,groupBestOfThree,summarizeBestOfThree}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
const line=(n,id="game-bestof3-gen9championsvgc2026regmd-123")=>'|uhtml|bestof|<h2><strong>Game '+n+'</strong> of <a href="/'+id+'">a best-of-3</a></h2>';
test("only official BO3 protocol establishes series identity",()=>{
 const a=parseBestOfThree(line(2));assert.equal(a.game,2);
 assert.deepEqual(parseBestOfThree(line(2)+"\n"+line(2).replace("|uhtml|","|uhtmlchange|")),a);
 assert.equal(parseBestOfThree("|c|user|"+line(2)),null);
 assert.equal(parseBestOfThree(line(1)+"\n"+line(2)),null);
 assert.equal(parseBestOfThree(line(4)),null);
 assert.equal(parseBestOfThree(line(1,"https://example.com")),null);
 assert.equal(parseBestOfThree(line(1,"game-bestof3-gen9championsvgc2026regmd-123-privatepw")),null);
});
test("group distinct games of one series, never group by opponent or missing evidence",()=>{
 const matches=[{id:"b"},{id:"x"},{id:"a"},{id:"y"}];
 const a=parseBestOfThree(line(1)),b=parseBestOfThree(line(2));
 let groups=groupBestOfThree(matches,{a,b});
 assert.deepEqual(groups.map(g=>g.games.map(x=>x.match.id)),[["a","b"],["x"],["y"]]);
 groups=groupBestOfThree(matches,{a,b,x:a});
 assert.equal(groups.length,4);
});

test("private series rooms share a canonical ID without storing passwords",()=>{
 const id="game-bestof3-gen9championsvgc2026regmd-123";
 const a=parseBestOfThree(line(1,id+"-"+"a".repeat(31)+"pw"));
 const b=parseBestOfThree(line(2,id+"-"+"b".repeat(31)+"pw"));
 const c=parseBestOfThree(line(3,id));
 assert.deepEqual(a,{seriesId:id,game:1});
 assert.deepEqual(b,{seriesId:id,game:2});
 assert.deepEqual(parseBestOfThree(line(1,id)+"\n"+line(1,id+"-"+"a".repeat(31)+"pw")),a);
 assert.equal(parseBestOfThree(line(1,id+"-"+"a".repeat(30)+"pw")),null);
 assert.equal(parseBestOfThree(line(1,id+"-"+"a".repeat(31)+"xx")),null);
 assert.equal(parseBestOfThree(line(1,id+"-"+"a".repeat(31)+"pw")+"\n"+line(2,id)),null);
 const groups=groupBestOfThree([{id:"c"},{id:"a"},{id:"b"}],{a,b,c});
 assert.deepEqual(groups.map(g=>g.games.map(x=>x.match.id)),[["a","b","c"]]);
});

test("set result is decisive only after two registered wins or losses",()=>{
 const summary=(...results)=>summarizeBestOfThree(results.map((result,index)=>({match:{result},index,game:index+1})));
 for(const [games,wins,losses,result] of [
  [[],0,0,"pending"],[["win"],1,0,"pending"],[["loss"],0,1,"pending"],[["win","loss"],1,1,"pending"],
  [["win","win"],2,0,"win"],[["loss","loss"],0,2,"loss"],[["win","loss","win"],2,1,"win"],[["loss","win","loss"],1,2,"loss"],
  [["win","win","win"],3,0,"pending"],[["loss","loss","loss"],0,3,"pending"]
 ]) assert.deepEqual(summary(...games),{wins,losses,result});
});
