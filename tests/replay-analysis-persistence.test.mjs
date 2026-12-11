import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
const migration=readFileSync(new URL("../drizzle/0012_replay_analyses.sql",import.meta.url),"utf8");
test("analysis survives reopen, isolates matches, preserves revisions and cascades",()=>{
 const dir=mkdtempSync(join(tmpdir(),"replay-db-")); const path=join(dir,"db.sqlite");
 let db=new DatabaseSync(path);
 try {
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE matches(id TEXT PRIMARY KEY); INSERT INTO matches VALUES ('a'),('b');");
  db.exec(migration);
  const insert=db.prepare("INSERT INTO replay_analyses(id,match_id,status,config_json,created_at) VALUES (?,?,?,?,?)");
  insert.run("first","a","pending","{}","2026-12-10");
  assert.throws(()=>insert.run("duplicate","a","pending","{}","2026-12-10"));
  db.exec("INSERT INTO replay_analysis_chunks VALUES ('first',0,'{\"report\":'),('first',1,'[1]}'); UPDATE replay_analyses SET status='completed' WHERE id='first';");
  insert.run("second","a","pending","{}","2026-12-11");
  insert.run("other","b","pending","{}","2026-12-11");
  db.exec("UPDATE replay_analyses SET status='error' WHERE id='second'");
  db.close(); db=new DatabaseSync(path); db.exec("PRAGMA foreign_keys=ON");
  assert.equal(db.prepare("SELECT id FROM replay_analyses WHERE match_id='a' AND status='completed'").get().id,"first");
  assert.deepEqual(JSON.parse(db.prepare("SELECT payload FROM replay_analysis_chunks WHERE analysis_id='first' ORDER BY part").all().map(r=>r.payload).join("")),{report:[1]});
  db.exec("DELETE FROM matches WHERE id='a'");
  assert.equal(db.prepare("SELECT count(*) n FROM replay_analysis_chunks").get().n,0);
  assert.equal(db.prepare("SELECT id FROM replay_analyses").get().id,"other");
 } finally {db.close();rmSync(dir,{recursive:true,force:true});}
});
test("saved replay is recovered without session storage or preview",()=>{
 const ui=readFileSync(new URL("../components/vgc/replay-analyzer-dialog.tsx",import.meta.url),"utf8");
 const api=readFileSync(new URL("../db/replay-analyses.ts",import.meta.url),"utf8");
 const py=readFileSync(new URL("../battle_lab/openvgc_audit.py",import.meta.url),"utf8");
 assert.ok(!ui.includes("sessionStorage"));
 assert.ok(ui.includes('hasSaved?"Ver análisis":"Analizar"'));
 assert.ok(ui.includes("!restored&&!job?.result"));
 assert.ok(api.includes('if (!pending) return resolved(db, matchId)'));
 assert.ok(api.indexOf("await db.batch")<api.indexOf('"/ack"'));
 assert.ok(py.indexOf('archive_replay(request["archive_id"], state, result)')<py.indexOf('write_json(folder / "state.json", state)'));
});
