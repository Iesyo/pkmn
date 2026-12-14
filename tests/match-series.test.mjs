import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const source=readFileSync(new URL("../lib/match-series.ts",import.meta.url),"utf8");
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {parseBestOfThree,groupBestOfThree}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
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
