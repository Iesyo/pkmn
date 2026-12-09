import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import * as browser from "../vendor/smogon-calc/dist/browser-entry.mjs";
import data from "../vendor/smogon-calc/champions-md-data.json" with { type: "json" };
const require = createRequire(import.meta.url);
const cjs = require("../vendor/smogon-calc/dist/index.js");

for (const [name, engine] of [["browser", browser], ["commonjs", cjs]]) {
  const {Pokemon, Move, Field, calculate, Generations, toID, MEGA_STONES} = engine;
  const max = (a,d,m,attacker={},defender={}) => {
    const result = calculate(0,new Pokemon(0,a,{level:50,...attacker}),new Pokemon(0,d,{level:50,...defender}),new Move(0,m),new Field({gameType:"Doubles"}));
    const range = result.range();
    assert.ok(range.every(Number.isFinite), a+" "+m+" "+d);
    return range[1];
  };
  test(name+": complete M-D data in Champions generation zero", () => {
    const gen = Generations.get(0);
    for (const [id,entry] of Object.entries(data.species)) {
      assert.deepEqual(gen.species.get(id)?.baseStats,entry.baseStats,id);
      const p = new Pokemon(0,entry.name,{level:50});
      assert.ok(p.maxHP()>0 && Number.isFinite(p.rawStats.spe),id);
      assert.ok(max(entry.name,"Regice","Protect")===0,id);
    }
    for (const id of Object.keys(data.items)) assert.ok(gen.items.get(id),id);
    for (const id of Object.keys(data.abilities)) assert.ok(gen.abilities.get(id),id);
    for (const id of Object.keys(data.moveNames)) assert.ok(gen.moves.get(id),id);
    assert.equal(gen.species.get(toID("Mewtwo")),undefined);
    assert.equal(MEGA_STONES.Tatsugirinite["Tatsugiri-Droopy"],"Tatsugiri-Droopy-Mega");
    assert.equal(MEGA_STONES.Heatranite.Heatran,"Heatran-Mega");
  });
  test(name+": canonical Showdown Aegislash and Champions Meteor Assault", () => {
    const gen = Generations.get(0);
    const shield = gen.species.get("aegislashshield");
    const aegislash = gen.species.get("aegislash");
    assert.equal(aegislash.name, "Aegislash");
    assert.deepEqual(aegislash.baseStats, shield.baseStats);
    assert.equal(aegislash.baseStats.def, 140);
    assert.equal(aegislash.baseStats.spd, 140);
    assert.equal(gen.moves.get("meteorassault").basePower, 170);
    assert.equal(new Move(0,"Meteor Assault").bp, 170);
    assert.equal(Generations.get(8).moves.get("meteorassault").basePower, 150);
    assert.ok(max("Sirfetch'd","Regice","Meteor Assault") > 0);
    assert.ok(max("Gengar","Aegislash","Shadow Ball") > 0);
  });
  test(name+": Regice vs Regice screenshot reproduction and old Indeedee regression", () => {
    const left={nature:"Bold",evs:{hp:32,def:30,spa:4}};
    const right={nature:"Modest",evs:{hp:32,def:2,spa:32}};
    for(const move of ["Blizzard","Flash Cannon","Ancient Power","Charge Beam"]) assert.ok(max("Regice","Regice",move,left,right)>0,move);
    for(const move of ["Blizzard","Thunderbolt","Ice Beam","Focus Blast"]) assert.ok(max("Regice","Regice",move,right,left)>0,move);
    assert.ok(max("Indeedee","Sneasler","Psychic")>0);
  });
  test(name+": M-D damage modifiers affect actual damage rolls", () => {
    assert.ok(max("Flygon","Regice","Earthquake",{item:"Choice Band"})>max("Flygon","Regice","Earthquake"));
    assert.ok(max("Regice","Regice","Thunderbolt",{item:"Choice Specs"})>max("Regice","Regice","Thunderbolt"));
    assert.ok(max("Regice","Regice","Thunderbolt",{},{item:"Assault Vest"})<max("Regice","Regice","Thunderbolt"));
    assert.ok(max("Zangoose","Regice","Quick Attack",{ability:"Toxic Boost",status:"psn"})>1.8*max("Zangoose","Regice","Quick Attack",{ability:"Immunity",status:"psn"}));
    const ratio=max("Regieleki","Regice","Thunderbolt",{ability:"Transistor"})/max("Regieleki","Regice","Thunderbolt",{ability:"Pressure"});
    assert.ok(ratio>1.2&&ratio<1.4);
    assert.equal(max("Regice","Tatsugiri","Water Pulse",{},{ability:"Storm Drain"}),0);
    assert.ok(max("Regidrago","Regice","Dragon Energy")>max("Regidrago","Regice","Dragon Energy",{curHP:50}));
  });
}
