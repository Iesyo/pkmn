import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("opening matrix is independent and cascades with its analysis revision",()=>{
 const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON; CREATE TABLE replay_analyses(id TEXT PRIMARY KEY); INSERT INTO replay_analyses VALUES ('a'),('b');");db.exec(read("drizzle/0017_replay_preview_matrices.sql"));
 db.exec("INSERT INTO replay_preview_matrices VALUES ('a','job1','completed','{}','now'); INSERT INTO replay_preview_matrices VALUES ('b','job2','pending',NULL,'now');");
 assert.throws(()=>db.exec("INSERT INTO replay_preview_matrices VALUES ('a','job3','pending',NULL,'now')"));
 db.exec("DELETE FROM replay_analyses WHERE id='a'");assert.equal(db.prepare("SELECT count(*) n FROM replay_preview_matrices").get().n,1);db.close();
});
test("opening matrix runs without rerunning the report and is only visible in opening",()=>{
 const ui=read("components/vgc/replay-analyzer-dialog.tsx"),db=read("db/replay-preview-matrices.ts"),worker=read("battle_lab/openvgc_replay.py");
 assert.ok(ui.includes("opening?(!practice&&<div")&&ui.includes("<PreviewMatrixPanel {...previewMatrix} side={side}/>")&&ui.includes("opening&&!practice"));
 assert.ok(ui.includes('if(!next&&enabled)next=await request("POST")'));
 assert.ok(db.includes("previewOnly:true")&&db.includes("status='pending'")&&db.includes('"/ack"'));
 assert.ok(worker.indexOf('if request.get("previewOnly")')<worker.indexOf('progress("positions"'));
});


test("old runtime cannot silently launch a normal replay for an opening matrix",()=>{
 const db=read("db/replay-preview-matrices.ts"),api=read("battle_lab/openvgc_audit.py"),ui=read("components/vgc/replay-analyzer-dialog.tsx"),dev=read("scripts/dev.mjs");
 assert.ok(db.includes('const LAUNCH="http://127.0.0.1:8765/openvgc-preview-matrix"'));
 assert.ok(db.includes('runtime("launch"')&&api.includes('@app.post("/openvgc-preview-matrix")'));
 assert.ok(api.includes('request.model_copy(update={"previewOnly": True})'));
 assert.ok(db.includes('if(returnedWrongReport)state={id:row.job_id,phase:"error"'));
 assert.ok(!db.includes('throw new DomainError("Resultado de matriz inválido."'));
 assert.ok(db.includes("Falta la migración 0017"));
 assert.ok(ui.includes('!running&&(error||state?.phase==="error"')&&ui.includes("if(running)timer=setTimeout(poll,3000)"));
 assert.ok(dev.includes("PKMN_PERSIST_PATH: persistState")&&dev.includes('"--persist-to",\n    persistState'));
});


test("opening field and matrix share the same desktop row and navigation stays outside it",()=>{
 const ui=read("components/vgc/replay-analyzer-dialog.tsx");
 assert.ok(ui.includes('opening?"items-stretch":"items-start"'));
 assert.ok(ui.includes('{opening&&<div className="grid gap-3')&&ui.includes('{!opening&&perspectiveControls}'));
 assert.ok(ui.includes('className={opening?"hidden sm:block":"mb-12 hidden sm:block"}'));
 assert.ok(ui.includes('xl:absolute xl:inset-y-0 xl:left-3 xl:right-0'));
 assert.ok(ui.includes('xl:max-h-none xl:flex-1')&&ui.includes('min-h-full min-w-full border-collapse'));
 const report=ui.slice(ui.indexOf("function ReplayReport("),ui.indexOf("type SavedConfig"));
 assert.ok(report.indexOf('</aside>')<report.indexOf('{opening&&<div className="grid gap-3',report.indexOf('</aside>')));
 assert.ok(report.includes('onStart={()=>chooseTurn(available[1])}/></div>:r.playback_log?'));
});


test("adaptive matrix publishes preliminary estimates without persisting running state",()=>{
 const matrix=read("battle_lab/openvgc_preview_matrix.py"),worker=read("battle_lab/openvgc_audit.py"),db=read("db/replay-preview-matrices.ts"),ui=read("components/vgc/replay-analyzer-dialog.tsx");
 assert.ok(matrix.includes("run_adaptive(CACHE_PATH,cache_key")&&matrix.includes("partial=preliminary"));
 assert.ok(worker.includes('state["result"]={"report":{"preview_matrix":partial_matrix}}'));
 assert.ok(db.includes('if(state.phase==="queued"||state.phase==="running")return fallback'));
 assert.ok(ui.includes("Preliminar · {state.message}")&&ui.includes("data.min_games_per_cell")&&ui.includes("0.65:1"));
});

test("initial matrix completes automatically; refinement is opt-in and retains its saved baseline",()=>{
 const ui=read("components/vgc/replay-analyzer-dialog.tsx"),db=read("db/replay-preview-matrices.ts"),route=read("app/api/matches/[id]/analysis/[analysisId]/preview-matrix/route.ts"),worker=read("battle_lab/openvgc_replay.py"),adaptive=read("battle_lab/openvgc_preview_adaptive.py");
 assert.ok(ui.includes("Refinar matriz")&&ui.includes('mutate("POST",true)')&&ui.includes('api+"?refine=1"'));
 assert.ok(route.includes('searchParams.get("refine")==="1"'));
 assert.ok(db.includes("previewRefine:canRefine")&&db.includes("fallback.result")&&db.includes('refinementError:state.message'));
 assert.ok(db.includes("SET job_id=?,status='pending',created_at=?")&&db.includes("refinement_available===true"));
 assert.ok(worker.includes('refine=request.get("previewRefine", False)'));
 assert.ok(adaptive.includes("if refine and selected:")&&adaptive.includes('"refinement_available":available'));
});
