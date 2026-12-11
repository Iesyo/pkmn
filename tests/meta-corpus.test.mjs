import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { megaBaseSpecies, observedMegaIdentity } from "../lib/meta-mega-identity.mjs";
import { parseMetaPaste, observedPoints, metaId } from "../lib/meta-corpus-parser.mjs";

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


test("Mega identity collapses transformations without erasing source forms",()=>{
  for(const [source,base] of [["Garchomp-Mega","Garchomp"],["Garchomp-Mega-Z","Garchomp"],["Charizard-Mega-X","Charizard"],["Charizard-Mega-Y","Charizard"],["Floette-Eternal-Mega","Floette-Eternal"],["Indeedee-F","Indeedee-F"],["Rotom-Wash","Rotom-Wash"]]){
    assert.equal(megaBaseSpecies(source),base);
    assert.deepEqual(observedMegaIdentity(source,metaId),{baseSpeciesId:metaId(base),megaFormId:source===base?null:metaId(source)});
  }
});
test("0014 backfills both exact and base identities without altering existing raw",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec(await readFile(new URL("../drizzle/0013_meta_corpus.sql",import.meta.url),"utf8"));
    db.exec("INSERT INTO meta_regulations(id,label) VALUES ('md','M-D'); INSERT INTO meta_pastes VALUES ('hash','raw','now'); INSERT INTO meta_teams VALUES ('md','hash',1,'parsed',NULL,'now');");
    const add=db.prepare("INSERT INTO meta_sets(regulation_id,paste_hash,slot,species,species_id,points_valid,moves_count) VALUES ('md','hash',?,?,?,0,0)");
    for(const [i,name] of ["Garchomp-Mega","Garchomp-Mega-Z","Charizard-Mega-Y","Floette-Eternal-Mega","Indeedee-F","Rotom-Wash"].entries())add.run(i+1,name,metaId(name));
    db.exec(await readFile(new URL("../drizzle/0014_meta_mega_identity.sql",import.meta.url),"utf8"));
    for(const row of db.prepare("SELECT species,species_id,base_species_id,mega_form_id FROM meta_sets").all()){
      const expected=observedMegaIdentity(row.species,metaId);
      assert.equal(row.species_id,metaId(row.species));
      assert.equal(row.base_species_id,expected.baseSpeciesId);
      assert.equal(row.mega_form_id,expected.megaFormId);
    }
    assert.equal(db.prepare("SELECT raw FROM meta_pastes").get().raw,"raw");
  }finally{db.close();}
});
test("public paste readers share one archival gateway",async()=>{
  for(const path of ["app/api/pokepaste-import/route.ts","app/api/meta-speed-tiers/route.ts","app/api/war-room/paste-evidence/route.ts"]){
    const source=await readFile(new URL("../"+path,import.meta.url),"utf8");
    assert.match(source,/readSharedMetaPaste\(/);
    assert.doesNotMatch(source,/await fetch\(/);
  }
});


test("corpus accepts incomplete published rosters and deduplicates moves without inventing data",()=>{
  const chiYu="Chi-Yu @ Choice Scarf\r\nAbility: Beads of Ruin\r\nLevel: 50\r\nTera Type: Ghost\r\nEVs: 4 HP / 252 SpA / 252 Spe\r\nModest Nature\r\nIVs: 0 Atk\r\n- Heat Wave\r\n- Dark Pulse\r\n- Overheat\r\n- Dark Pulse";
  const complete=raw.split("\n\n");complete[2]=chiYu;
  const sets=parseMetaPaste(complete.join("\r\n\r\n"),"sv-regulation-i");
  assert.equal(sets.length,6);
  assert.deepEqual(sets[2].moves,["Heat Wave","Dark Pulse","Overheat"]);
  assert.equal(sets[2].duplicateMoves,1);
  assert.equal(sets[2].points.spe,252);
  const partial=parseMetaPaste(["Zamazenta-Crowned","Miraidon","Cresselia","Chien-Pao"].map(name=>name+"\n- Protect").join("\n\n"),"sv-regulation-i");
  assert.equal(partial.length,4);
  assert.deepEqual(partial.map(x=>x.slot),[1,2,3,4]);
  assert.throws(()=>parseMetaPaste(complete.join("\n\n")+"\n\nPikachu\n- Protect","sv-regulation-i"));
  assert.throws(()=>parseMetaPaste(chiYu+"\n- Protect\n- Snarl","sv-regulation-i"));
});
test("0015 promotes unchanged v1 successes and leaves errors for targeted reprocessing",async()=>{
  const db=new DatabaseSync(":memory:");
  try {
    for(const name of ["0013_meta_corpus.sql","0014_meta_mega_identity.sql"])db.exec(await readFile(new URL("../drizzle/"+name,import.meta.url),"utf8"));
    db.exec("INSERT INTO meta_regulations(id,label) VALUES ('sv','SV'); INSERT INTO meta_pastes VALUES ('ok','original','now'),('bad','partial','now'); INSERT INTO meta_teams(regulation_id,paste_hash,parser_version,status,error,parsed_at) VALUES ('sv','ok',1,'parsed',NULL,'now'),('sv','bad',1,'error','old','now');");
    const add=db.prepare("INSERT INTO meta_sets(regulation_id,paste_hash,slot,species,species_id,points_valid,moves_count) VALUES ('sv','ok',?,?,?,0,1)");
    for(let i=1;i<=6;i++)add.run(i,"Charizard","charizard");
    db.exec(await readFile(new URL("../drizzle/0015_meta_partial_observations.sql",import.meta.url),"utf8"));
    const ok=db.prepare("SELECT * FROM meta_teams WHERE paste_hash='ok'").get();
    const bad=db.prepare("SELECT * FROM meta_teams WHERE paste_hash='bad'").get();
    assert.equal(ok.parser_version,2);assert.equal(ok.observed_slots,6);
    assert.equal(bad.parser_version,1);assert.equal(bad.status,"error");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM meta_pastes").get().n,2);
  }finally{db.close();}
});
