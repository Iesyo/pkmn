import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReplayPlayback,projectReplayRoster} from '../lib/replay-playback.mjs';
test('snapshots preserve observed slots, health, switches and KO',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Garchomp, L50|100/100\n|switch|p2a: B|Rillaboom, L50|100/100\n|turn|1\n|move|p1a: A|Earthquake|p2a: B\n|-damage|p2a: B|0 fnt\n|faint|p2a: B\n|switch|p2a: C|Incineroar, L50|80/100\n|turn|2\n|-heal|p2a: C|90/100');
 assert.equal(t[1].start.p2a.hp,100);assert.equal(t[1].frames[0].target,'p2a');assert.equal(t[1].frames[2].active.p2a.hp,0);assert.equal(t[2].start.p2a.species,'Incineroar');assert.equal(t[2].frames[0].active.p2a.hp,90);
});
test('public split, unknown HP, form and slot changes',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Gardevoir, L50|bad\n|switch|p1b: B|Indeedee-F, L50|100/100\n|turn|1\n|split|p1\n|-damage|p1a: A|20/100\n|-damage|p1a: A|30/100\n|detailschange|p1a: A|Gardevoir-Mega, L50\n|swap|p1a: A|1\n|turn|2');
 assert.equal(t[1].start.p1a.hp,null);assert.equal(t[1].frames.length,3);assert.equal(t[1].frames[0].active.p1a.hp,30);assert.equal(t[2].start.p1b.species,'Gardevoir-Mega');assert.equal(t[2].start.p1a.species,'Indeedee-F');
});
test('mismatched actor does not overwrite active HP',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Garchomp|100/100\n|turn|1\n|-damage|p1a: B|5/100\n|turn|2');assert.equal(t[2].start.p1a.hp,100);assert.equal(t[1].frames.length,0);
});

test('weather, field and boosts persist across turns, clear and reset on switch',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Garchomp|100/100\n|-weather|Snow\n|-fieldstart|move: Psychic Terrain\n|turn|1\n|-unboost|p1a: A|spe|1\n|-boost|p1a: A|atk|2\n|turn|2\n|-clearnegativeboost|p1a: A\n|-fieldend|move: Psychic Terrain\n|-weather|none\n|turn|3\n|switch|p1a: B|Regieleki|100/100\n|turn|4');
 assert.deepEqual(t[1].conditions,['Snow','Psychic Terrain']);
 assert.deepEqual(t[2].start.p1a.boosts,{spe:-1,atk:2});
 assert.deepEqual(t[3].start.p1a.boosts,{atk:2});
 assert.deepEqual(t[3].conditions,[]);
 assert.deepEqual(t[4].start.p1a.boosts,{});
 assert.deepEqual(t[1].frames[0].active.p1a.boosts,{spe:-1});
});

test('explicit spread and single targets, never invent missing targets',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Regieleki|100/100\n|switch|p1b: D|Gardevoir|100/100\n|switch|p2a: B|Rillaboom|100/100\n|switch|p2b: C|Froslass|100/100\n|turn|1\n|move|p1a: A|Electroweb|p2a: B|[spread] p2a,p2b,p2a\n|move|p2a: B|Wood Hammer|p1b: D\n|move|p1b: D|Protect|p1b: D\n|move|p2b: C|Blizzard||[notarget]');
 assert.deepEqual(t[1].frames[0].targets,['p2a','p2b']);
 assert.equal(t[1].frames[0].label,'Electroweb');
 assert.deepEqual(t[1].frames[1].targets,['p1b']);
 assert.deepEqual(t[1].frames[2].targets,[]);
 assert.deepEqual(t[1].frames[3].targets,[]);
});
test('Protect is confirmed by protocol, survives subsequent events and resets on next turn',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Gardevoir|100/100\n|switch|p2a: B|Rillaboom|100/100\n|turn|1\n|move|p1a: A|Detect|p1a: A\n|-singleturn|p1a: A|Protect\n|move|p2a: B|Wood Hammer|p1a: A\n|-activate|p1a: A|move: Protect\n|turn|2\n|move|p1a: A|Protect|p1a: A\n|-fail|p1a: A');
 assert.deepEqual(t[1].frames[0].protectedSlots,[]);
 assert.deepEqual(t[1].frames[1].protectedSlots,['p1a']);
 assert.deepEqual(t[1].frames[2].protectedSlots,['p1a']);
 assert.equal(t[1].frames[3].label,'Bloqueado');
 assert.deepEqual(t[2].frames[0].protectedSlots,[]);
 assert.deepEqual(t[2].frames[1].protectedSlots,[]);
});
test('protection cleared by observed end, switching or fainting',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Gardevoir|100/100\n|turn|1\n|-singleturn|p1a: A|Protect\n|-end|p1a: A|Protect\n|-singleturn|p1a: A|Protect\n|switch|p1a: B|Regieleki|100/100\n|-singleturn|p1a: B|Protect\n|faint|p1a: B');
 for(const i of [1,3,5])assert.deepEqual(t[1].frames[i].protectedSlots,[]);
});

test('confirmed breaking of protection removes shield',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Gardevoir|100/100\n|turn|1\n|-singleturn|p1a: A|Protect\n|-activate|p1a: A|move: Feint\n|-singleturn|p1a: A|Protect\n|-activate|p1a: A|move: Hyperspace Fury|[broken]');
 assert.deepEqual(t[1].frames[1].protectedSlots,[]);
 assert.deepEqual(t[1].frames[3].protectedSlots,[]);
});

test('roster cards retain public HP on bench and KO, synchronize and rewind across turns',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Gardevoir|100/100\n|switch|p2a: B|Regidrago|100/100\n|turn|1\n|-damage|p1a: A|30/100\n|switch|p1a: C|Regieleki|100/100\n|-damage|p2a: B|0 fnt\n|faint|p2a: B\n|turn|2\n|switch|p1a: A|Gardevoir|30/100\n|detailschange|p1a: A|Gardevoir-Mega\n|-heal|p1a: A|50/100');
 const names=['Gardevoir','Regieleki','Incineroar'];
 const cards=(snapshot,board,side='p1',species=names)=>projectReplayRoster(species,side,snapshot,board);
 assert.deepEqual(cards(t[1].roster,t[1].start).map(x=>[x.hp,x.active]),[[100,true],[null,false],[null,false]]);
 assert.deepEqual(cards(t[1].frames[1].roster,t[1].frames[1].active).map(x=>[x.hp,x.active]),[[30,false],[100,true],[null,false]]);
 assert.deepEqual(cards(t[2].roster,t[2].start,'p2',['Regidrago']).map(x=>[x.hp,x.active]),[[0,false]]);
 assert.deepEqual(cards(t[2].frames[2].roster,t[2].frames[2].active).map(x=>[x.species,x.hp,x.active]),[['Gardevoir-Mega',50,true],['Regieleki',100,false],['Incineroar',null,false]]);
 assert.equal(cards(t[1].roster,t[1].start)[0].hp,100);
});
test('public split and slot swaps preserve identity; duplicate preview fails closed',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Garchomp|100/100\n|switch|p1b: B|Incineroar|100/100\n|turn|1\n|split|p1\n|-damage|p1a: A|5/100\n|-damage|p1a: A|40/100\n|swap|p1a: A|1\n|switch|p1b: C|Regieleki|100/100');
 const f=t[1].frames[2], cards=projectReplayRoster(['Garchomp','Incineroar','Regieleki'],'p1',f.roster,f.active);
 assert.deepEqual(cards.map(x=>[x.hp,x.active]),[[40,false],[100,true],[100,true]]);
 assert.deepEqual(projectReplayRoster(['Garchomp','Garchomp'],'p1',f.roster,f.active).map(x=>x.hp),[null,null]);
});
test('Illusion reveal removes apparent observation without rewriting earlier snapshots',()=>{
 const t=buildReplayPlayback('|switch|p2a: B|Incineroar|100/100\n|turn|1\n|-damage|p2a: B|80/100\n|switch|p2a: C|Regidrago|100/100\n|switch|p2a: B|Incineroar|100/100\n|-damage|p2a: B|40/100\n|replace|p2a: Z|Zoroark|40/100');
 const names=['Incineroar','Zoroark','Regidrago'];
 const before=t[1].frames[3],after=t[1].frames[4];
 assert.deepEqual(projectReplayRoster(names,'p2',before.roster,before.active).map(x=>x.hp),[40,null,100]);
 assert.deepEqual(projectReplayRoster(names,'p2',after.roster,after.active).map(x=>x.hp),[80,40,100]);
});
