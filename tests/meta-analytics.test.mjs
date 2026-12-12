import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { overviewQueries,detailQueries,publicationCountQuery,publicationPageQuery,filteredDetailQueries,filteredPublicationCountQuery,filteredPublicationPageQuery } from "../lib/meta-analytics-queries.mjs";
import { META_PARSER_VERSION } from "../lib/meta-corpus-parser.mjs";

const format="champions-m-d";
async function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  for(const name of ["0013_meta_corpus.sql","0014_meta_mega_identity.sql","0015_meta_partial_observations.sql","0016_meta_analytics.sql"]){
    db.exec(await readFile(new URL("../drizzle/"+name,import.meta.url),"utf8"));
  }
  db.prepare("INSERT INTO meta_regulations(id,label,catalog_fetched_at) VALUES (?,?,?)").run(format,"M-D","2026-12-11");
  db.exec("INSERT INTO meta_regulations(id,label,catalog_fetched_at) VALUES ('champions-m-c','M-C','2026-12-11')");
  db.exec("INSERT INTO meta_pastes VALUES ('hash','raw','now'),('partial','raw partial','now'); INSERT INTO meta_paste_urls(url,paste_hash) VALUES ('a','hash'),('b','hash'),('d','partial')");
  for(const [source,url,featured,event] of [["a","a",1,"Regional"],["b","b",0,"-"],["c",null,null,"Regional"],["d","d",1,"Regional"]]){
    db.prepare("INSERT INTO meta_publications(regulation_id,source_id,paste_url,player_name,owner,tournament,rank,date_shared,featured,has_published_points,metadata_json,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(format,source,url,source,"",event,"","",featured,1,"{}","now","now");
    const species=[source==="a"?"Garchomp-Mega":"Garchomp","Rillaboom","Incineroar","Farigiraf","Pelipper","Charizard"];
    for(let i=0;i<species.length;i++){
      const name=species[i],base=name.replace(/-Mega$/,"").toLowerCase(),exact=name.toLowerCase().replace("-","");
      db.prepare("INSERT INTO meta_publication_roster(regulation_id,source_id,slot,species,species_id,base_species_id,mega_form_id) VALUES (?,?,?,?,?,?,?)")
        .run(format,source,i+1,name,exact,base,name.includes("-Mega")?exact:null);
    }
  }
  const team=db.prepare("INSERT INTO meta_teams(regulation_id,paste_hash,status,parser_version,parsed_at,observed_slots) VALUES (?,?,?,?,?,?)");
  team.run(format,"hash","parsed",META_PARSER_VERSION,"now",6);
  team.run(format,"partial","parsed",META_PARSER_VERSION,"now",4);
  const set=db.prepare("INSERT INTO meta_sets(regulation_id,paste_hash,slot,species,species_id,base_species_id,mega_form_id,item,ability,nature,tera_type,points_valid,points_kind,hp,atk,def,spa,spd,spe,moves_count,duplicate_moves) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  set.run(format,"hash",1,"Garchomp","garchomp","garchomp",null,"Clear Amulet","Rough Skin","Jolly",null,1,"SP",2,32,0,0,0,32,4,0);
  set.run(format,"partial",1,"Garchomp-Mega","garchompmega","garchomp","garchompmega",null,"Sand Force",null,null,0,null,null,null,null,null,null,null,3,1);
  const move=db.prepare("INSERT INTO meta_set_moves(regulation_id,paste_hash,slot,position,move,move_id) VALUES (?,?,?,?,?,?)");
  for(const [i,name] of ["Protect","Earthquake","Dragon Claw","Rock Slide"].entries())move.run(format,"hash",1,i+1,name,name.toLowerCase().replaceAll(" ",""));
  move.run(format,"partial",1,1,"Protect","protect");
  return db;
}

test("publication presence, distinct Mega identities and known-field denominators",async()=>{
  const db=await fixture();
  try{
    const over=cohort=>overviewQueries.map((sql,i)=>db.prepare(sql).all(i===0?{"?1":format,"?2":cohort,"?3":META_PARSER_VERSION}:{"?1":format,"?2":cohort}));
    const detail=(cohort,species="garchomp")=>detailQueries.map(sql=>db.prepare(sql).all({"?1":format,"?2":cohort,"?3":species,"?4":META_PARSER_VERSION}));
    const [coverage,ranking]=over("all");
    const [c,forms,partners,fields,spreads,combos]=detail("all");
    assert.equal(coverage[0].publications,4);
    assert.equal(coverage[0].downloaded,3);
    assert.equal(coverage[0].parsed,3);
    assert.equal(coverage[0].partial,1);
    assert.equal(ranking.find(x=>x.id==="garchomp").count,4);
    assert.equal(ranking.find(x=>x.id==="garchomp").name,"Garchomp");
    assert.equal(c[0].sets,3);
    assert.equal(c[0].publications_with_sets,3);
    assert.equal(c[0].moves,2);
    assert.equal(c[0].points,2);
    assert.equal(c[0].items,2);
    assert.equal(c[0].abilities,3);
    assert.equal(c[0].complete_sets,2);
    assert.equal(forms.find(x=>x.id==="garchompmega").count,1);
    assert.equal(partners.find(x=>x.id==="rillaboom").count,4);
    assert.equal(fields.find(x=>x.kind==="moves"&&x.name==="Protect").count,2);
    assert.equal(spreads[0].count,2);
    assert.equal(combos[0].count,2);
    assert.equal(combos[0].moves,"Dragon Claw / Earthquake / Protect / Rock Slide");
    assert.equal(over("featured")[0][0].publications,2);
    assert.equal(detail("featured")[0][0].points,1);
    assert.equal(over("events")[0][0].publications,3);
    assert.equal(detail("all","missing")[0][0].publications,0);
    assert.equal(detail("all","missing")[0][0].moves,0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  }finally{db.close();}
});

test("revision invalidation is scoped to affected regulations",async()=>{
  const db=await fixture();
  try{
    const revision=id=>db.prepare("SELECT analytics_revision AS revision FROM meta_regulations WHERE id=?").get(id).revision;
    const baseline=revision(format),other=revision("champions-m-c");
    db.prepare("INSERT INTO meta_analytics_cache VALUES (?,?,?,?,?,?,?)").run(format,"all","",baseline,1,"{}","now");
    db.exec("UPDATE meta_publications SET featured=1 WHERE source_id='a'");
    assert.equal(revision(format),baseline);
    db.exec("UPDATE meta_publications SET featured=1 WHERE source_id='b'");
    assert.equal(revision(format),baseline+1);
    db.exec("UPDATE meta_publication_roster SET species='Garchomp-Mega-Z',species_id='garchompmegaz',mega_form_id='garchompmegaz' WHERE source_id='a' AND slot=1");
    assert.equal(revision(format),baseline+2);
    db.exec("UPDATE meta_teams SET observed_slots=3 WHERE paste_hash='partial'");
    assert.equal(revision(format),baseline+3);
    assert.equal(revision("champions-m-c"),other);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM meta_analytics_cache c JOIN meta_regulations r ON r.id=c.regulation_id WHERE c.revision=r.analytics_revision").get().n,0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM meta_pastes").get().n,2);
  }finally{db.close();}
});


test("publication pages use the same cohort and base identity as presence, including roster-only entries",async()=>{
  const db=await fixture();
  try{
    const count=(cohort,species)=>db.prepare(publicationCountQuery).get({"?1":format,"?2":cohort,"?3":species}).total;
    const page=(cohort,species,offset)=>db.prepare(publicationPageQuery).all({"?1":format,"?2":cohort,"?3":species,"?4":2,"?5":offset});
    assert.equal(count("all","garchomp"),4);
    assert.deepEqual(page("all","garchomp",0).map(x=>x.source_id),["a","b"]);
    assert.deepEqual(page("all","garchomp",2).map(x=>x.source_id),["c","d"]);
    assert.equal(page("all","garchomp",2)[0].paste_url,null);
    assert.deepEqual(page("featured","garchomp",0).map(x=>x.source_id),["a","d"]);
    assert.equal(count("events","garchomp"),3);
    assert.equal(count("all","missing"),0);
    assert.equal(count("all","garchompmega"),0);
  }finally{db.close();}
});

test("Meta Analytics embeds the existing Scouting team browser with a local publication scope",async()=>{
  const [view,browser,scouting,server]=await Promise.all(["components/vgc/meta-analytics-view.tsx","components/vgc/vgcpastes-scouting-browser.tsx","components/vgc/scouting-view.tsx","db/meta-analytics.ts"].map(path=>readFile(new URL("../"+path,import.meta.url),"utf8")));
  assert.doesNotMatch(view,/Combinaciones publicadas/);
  assert.match(view,/analyticsScope=\{\{regulation,cohort,species,name:selected.name,filters:filterKey\}\}/);
  assert.match(browser,/\/api\/meta-analytics\/teams\?/);
  assert.match(browser,/if\(analyticsRegulation\)return;/);
  assert.match(scouting,/<MetaAnalyticsView onImportTeam=\{onTournamentTeamImport\}/);
  assert.match(server,/publicationPageQuery\)\.bind\(\.\.\.binds,pageSize,\(page-1\)\*pageSize\)/);
});


test("conditional statistics and publication pages share AND filters on the same observed set",async()=>{
  const db=await fixture();
  try{
    const args=(filters,cohort="all")=>({"?1":format,"?2":cohort,"?3":"garchomp","?4":META_PARSER_VERSION,"?5":JSON.stringify(filters.map(([kind,value])=>({kind,value})))});
    const results=(filters,cohort)=>filteredDetailQueries.map(sql=>db.prepare(sql).all(args(filters,cohort)));
    const ids=(filters,cohort)=>db.prepare(filteredPublicationPageQuery).all({...args(filters,cohort),"?6":12,"?7":0}).map(x=>x.source_id);
    const count=(filters,cohort)=>db.prepare(filteredPublicationCountQuery).get(args(filters,cohort)).total;
    const cases=[
      [[["form","garchomp"]],["b","c","d"]],
      [[["form","garchompmega"]],["a"]],
      [[["partner","rillaboom"]],["a","b","c","d"]],
      [[["items","clear amulet"]],["a","b"]],
      [[["moves","protect"],["items","clear amulet"]],["a","b"]],
      [[["moves","protect"],["moves","earthquake"]],["a","b"]],
      [[["spread","SP:2:32:0:0:0:32"],["natures","jolly"]],["a","b"]],
      [[["items","clear amulet"],["abilities","sand force"]],[]],
      [[["items",""]],[]],
      [[["form","garchompmega"],["items","clear amulet"]],[]],
    ];
    for(const [filters,expected] of cases){
      assert.deepEqual(ids(filters),expected);
      assert.equal(count(filters),expected.length);
      assert.equal(results(filters)[0][0].publications,expected.length);
    }
    assert.deepEqual(ids([["items","clear amulet"]],"featured"),["a"]);
    const data=results([["items","clear amulet"]]);
    assert.equal(data[0][0].sets,2);
    assert.equal(data[3].find(x=>x.kind==="items"&&x.name==="Clear Amulet").count,2);
    assert.equal(data[4][0].count,2);
    assert.equal(results([["form","garchompmega"]])[0][0].sets,0);
    assert.equal(results([["form","garchompmega"]])[1][0].id,"garchompmega");
  }finally{db.close();}
});

test("Scouting opens analytics and restores the complete browser selection before querying",async()=>{
  const [scouting,view,browser]=await Promise.all(["components/vgc/scouting-view.tsx","components/vgc/meta-analytics-view.tsx","components/vgc/vgcpastes-scouting-browser.tsx"].map(path=>readFile(new URL("../"+path,import.meta.url),"utf8")));
  assert.match(scouting,/useState<ScoutingMode>\("analytics"\)/);
  assert.match(view,/setInitial\(readSelection\(\)\)/);
  assert.match(view,/initial\?<MetaAnalyticsContent/);
  for(const field of ["regulation","cohort","species","query","activeFilters"])assert.ok(view.includes("initial."+field),field);
  assert.match(view,/JSON\.stringify\(\{regulation,cohort,species,query,activeFilters\}\)/);
  assert.match(view,/readMetaFilters\(JSON\.stringify\(raw\.activeFilters\)\)/);
  assert.match(view,/if\(next!==species\)setActiveFilters\(\[\]\)/);
  assert.match(view,/if\(regulation&&next!==regulation\)\{setActiveFilters\(\[\]\);setSpecies\(""\);\}/);
  assert.match(browser,/saved\?\.scope===analyticsPageScope&&Number\.isSafeInteger\(saved\.page\)/);
  assert.match(browser,/if\(!analyticsPageScope\)return;/);
});
