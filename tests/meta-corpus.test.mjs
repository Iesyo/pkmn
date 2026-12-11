import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { parseMetaPaste, observedPoints } from "../lib/meta-corpus-parser.mjs";

const names=["Charizard","Rillaboom","Incineroar","Farigiraf","Garchomp","Indeedee-F"];
const raw=names.map((n,i)=>n+(i===0?" @ Sitrus Berry\nAbility: Blaze\nLevel: 50\nEVs: 32 HP / 32 Spe / 2 Def\nTimid Nature\n- Protect":"\n- Protect")).join("\n\n");

test("meta paste parser preserves missing values and validates allocation units",()=>{
  const sets=parseMetaPaste(raw,"champions-m-d");
  assert.equal(sets.length,6);
  assert.deepEqual(sets[0].points,{hp:32,atk:0,def:2,spa:0,spd:0,spe:32});
  assert.equal(sets[0].item,"Sitrus Berry");
  assert.equal(sets[1].item,null);
  assert.equal(sets[1].nature,null);
  assert.equal(sets[1].level,null);
  assert.equal(sets[1].points,null);
  assert.equal(observedPoints("32 HP / 32 Spe / 3 Def","SP"),null);
  assert.equal(observedPoints("1 HP / 1 HP","SP"),null);
  assert.equal(observedPoints("252 HP / 252 Spe / 6 Def","EV").def,6);
  assert.equal(parseMetaPaste(raw.replace("EVs:","SP:"),"sv-regulation-i")[0].points,null);
  assert.equal(parseMetaPaste(raw.replace("EVs:","Stat Points:"),"champions-m-d")[0].points.spe,32);
  assert.equal(parseMetaPaste(raw.replace(" @ Sitrus Berry"," @ None"),"champions-m-d")[0].item,"");
  assert.throws(()=>parseMetaPaste(raw.replace("Timid Nature","Timid Nature\nAdamant Nature"),"champions-m-d"));
  assert.throws(()=>parseMetaPaste("Charizard","champions-m-d"));
});

test("corpus migration keeps publications separate from raw content and enforces relations",async()=>{
  const migration=await readFile(new URL("../drizzle/0013_meta_corpus.sql",import.meta.url),"utf8");
  const db=new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON;");
    db.exec(migration);
    db.exec(migration);
    db.exec("INSERT INTO meta_regulations(id,label) VALUES ('md','M-D'),('mc','M-C'); INSERT INTO meta_pastes VALUES ('hash','raw','now'); INSERT INTO meta_paste_urls(url,paste_hash) VALUES ('url1','hash'),('url2','hash');");
    const add=db.prepare("INSERT INTO meta_publications(regulation_id,source_id,paste_url,player_name,owner,tournament,rank,date_shared,has_published_points,metadata_json,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    add.run("md","1","url1","A","","event1","","",1,"{}","now","now");
    add.run("md","2","url2","B","","event2","","",1,"{}","now","now");
    add.run("mc","1","url1","A","","event1","","",1,"{}","now","now");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM meta_publications").get().n,3);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM meta_pastes").get().n,1);
    assert.throws(()=>add.run("md","1","url1","A","","event1","","",1,"{}","now","now"));
    db.exec("INSERT INTO meta_teams VALUES ('md','hash',1,'parsed',NULL,'now'); INSERT INTO meta_sets(regulation_id,paste_hash,slot,species,species_id,points_valid,moves_count) VALUES ('md','hash',1,'Charizard','charizard',0,1); INSERT INTO meta_set_moves VALUES ('md','hash',1,1,'Protect','protect');");
    assert.throws(()=>db.exec("INSERT INTO meta_sets(regulation_id,paste_hash,slot,species,species_id,points_valid,moves_count) VALUES ('md','hash',7,'Charizard','charizard',0,1)"));
    assert.throws(()=>db.exec("INSERT INTO meta_set_moves VALUES ('mc','hash',1,1,'Protect','protect')"));
    db.exec("DELETE FROM meta_sets WHERE regulation_id='md' AND paste_hash='hash'");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM meta_set_moves").get().n,0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM meta_pastes").get().n,1);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  } finally {db.close();}
});
