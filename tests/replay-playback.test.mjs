import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReplayPlayback,projectReplayRoster,projectLiveBattleEffects,groupNativeReplayTurns,battleEffectLabel} from '../lib/replay-playback.mjs';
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

test('field countdown respects initial weather, upkeep, replacement and side-specific conditions',()=>{
 const t=buildReplayPlayback('|-weather|SunnyDay\n|turn|1\n|-fieldstart|move: Trick Room\n|-fieldstart|move: Electric Terrain\n|-sidestart|p1: A|move: Tailwind\n|-sidestart|p1: A|move: Reflect\n|-sidestart|p2: B|move: Reflect\n|-weather|SunnyDay|[upkeep]\n|turn|2\n|-fieldstart|move: Grassy Terrain\n|-sideend|p2: B|Reflect\n|-weather|RainDance\n|turn|3\n|-fieldend|move: Trick Room\n|-weather|none\n|turn|4');
 const range=(snapshot,scope,name)=>{const e=snapshot.effects.find(x=>x.scope===scope&&x.name===name);return e?[e.remainingMin,e.remainingMax]:null};
 assert.deepEqual(range(t[1],'weather','SunnyDay'),[5,8]);
 assert.deepEqual(range(t[2],'weather','SunnyDay'),[4,7]);
 assert.deepEqual(range(t[2],'field','Trick Room'),[4,4]);
 assert.deepEqual(range(t[2],'p1','Tailwind'),[3,3]);
 assert.deepEqual(range(t[2],'p2','Reflect'),[4,7]);
 assert.equal(range(t[3],'p2','Reflect'),null);
 assert.deepEqual(range(t[3],'p1','Reflect'),[3,6]);
 assert.equal(range(t[3],'field','Electric Terrain'),null);
 assert.deepEqual(range(t[3],'field','Grassy Terrain'),[4,7]);
 assert.deepEqual(range(t[3],'weather','RainDance'),[4,7]);
 assert.equal(range(t[4],'field','Trick Room'),null);
 assert.equal(range(t[4],'weather','RainDance'),null);
});
test('extended duration converges only while effect is still observed; unbounded hazards do not invent a timer',()=>{
 const t=buildReplayPlayback('|turn|1\n|-sidestart|p2: B|move: Light Screen\n|-sidestart|p2: B|move: Stealth Rock\n|turn|2\n|turn|3\n|turn|4\n|turn|5\n|turn|6\n|turn|7\n|turn|8\n|-sideend|p2: B|move: Light Screen\n|turn|9');
 assert.deepEqual(t[6].effects.map(e=>[e.name,e.remainingMin,e.remainingMax]),[['Light Screen',3,3],['Stealth Rock',null,null]]);
 assert.deepEqual(t[8].effects.map(e=>e.remainingMax),[1,null]);
 assert.deepEqual(t[9].effects.map(e=>e.name),['Stealth Rock']);
});
test('damage and healing report observed max-HP percentage delta, critical and miss are explicit',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Gardevoir|100/100\n|switch|p2a: B|Regidrago|100/100\n|turn|1\n|move|p1a: A|Moonblast|p2a: B\n|-crit|p2a: B\n|-damage|p2a: B|51/100\n|-heal|p2a: B|71/100\n|move|p1a: A|Hypnosis|p2a: B|[miss]\n|-miss|p1a: A|p2a: B\n|-status|p2a: B|brn\n|-curestatus|p2a: B|brn\n|-start|p2a: B|confusion\n|-end|p2a: B|confusion\n|-damage|p2a: B|65/100|[from] brn');
 const f=t[1].frames;
 assert.equal(f[2].label,'Daño · -49% PS');
 assert.deepEqual(f[2].slotOutcomes.p2a.map(x=>x.text),['CRIT','Daño · -49% PS']);
 assert.equal(f[3].label,'Curación · +20% PS');
 assert.equal(f[4].outcomes[0].text,'MISS');
 assert.equal(f[5].label,'MISS');
 assert.equal(f[6].label,'Quemadura');assert.equal(f[6].active.p2a.status,'brn');
 assert.equal(f[7].label,'Curado · Quemadura');assert.equal(f[7].active.p2a.status,'');
 assert.equal(f[8].label,'confusion');assert.equal(f[9].label,'Termina · confusion');
 assert.deepEqual(f[10].slotOutcomes.p2a.map(x=>x.text),['Daño · -6% PS']);
});
test('unknown and public HP never invent damage or KO; simultaneous sethp updates both slots',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Gardevoir|bad\n|switch|p2a: B|Regidrago|100/100\n|turn|1\n|-damage|p1a: A|60/100\n|split|p2\n|-damage|p2a: B|1/300\n|-damage|p2a: B|1/100\n|-sethp|p1a: A|40/100|p2a: B|40/100');
 const f=t[1].frames;
 assert.equal(f[0].label,'Daño · PS ?');
 assert.equal(f[1].active.p2a.hp,1);
 assert.equal(f[1].label,'Daño · -99% PS');
 assert.deepEqual(f[2].slotOutcomes.p1a.map(x=>x.text),['Daño · -20% PS']);
 assert.deepEqual(f[2].slotOutcomes.p2a.map(x=>x.text),['Curación · +39% PS']);
});

test('MISS targets are explicit, preserve HP and do not turn spread misses into damage',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Gardevoir|100/100\n|switch|p2a: B|Regidrago|100/100\n|switch|p2b: C|Froslass|100/100\n|turn|1\n|move|p1a: A|Hypnosis|p2a: B|[miss]\n|-miss|p1a: A|p2a: B\n|move|p1a: A|Hyper Voice|p2a: B|[spread] p2a,p2b\n|-miss|p1a: A|p2b: C\n|-damage|p2a: B|60/100\n|move|p1a: A|Hypnosis||[miss]\n|-miss|p1a: A|p2b: Wrong');
 const f=t[1].frames;
 assert.deepEqual(f[0].targets,[]);
 assert.equal(f[0].slotOutcomes.p2a[0].text,'MISS');
 assert.equal(f[1].label,'MISS');
 assert.equal(f[1].slotOutcomes.p2a[0].text,'MISS');
 assert.equal(f[1].active.p2a.hp,100);
 assert.deepEqual(f[2].targets,['p2a','p2b']);
 assert.equal(f[3].slotOutcomes.p2b[0].text,'MISS');
 assert.equal(f[4].active.p2b.hp,100);
 assert.equal(f[4].active.p2a.hp,60);
 assert.equal(f[5].slotOutcomes,undefined);
 assert.equal(f[6].slotOutcomes,undefined);
});

test('Snowscape and grass coexist with independent timers and side screens',()=>{
 const t=buildReplayPlayback('|-fieldstart|move: Grassy Terrain\n|-weather|Snowscape|[from] ability: Snow Warning\n|turn|1\n|-sidestart|p1: A|move: Reflect\n|-sidestart|p1: A|move: Light Screen\n|-sidestart|p2: B|move: Aurora Veil\n|-weather|Snow|[upkeep]\n|turn|2\n|-sideend|p1: A|move: Reflect\n|-weather|none\n|turn|3\n|-fieldend|Grassy Terrain\n|turn|4');
 const state=s=>s.effects.map(e=>[e.scope,e.name,e.remainingMin,e.remainingMax]);
 assert.deepEqual(state(t[1]),[['field','Grassy Terrain',5,8],['weather','Snowscape',5,8]]);
 assert.deepEqual(state(t[2]),[['field','Grassy Terrain',4,7],['weather','Snowscape',4,7],['p1','Reflect',4,7],['p1','Light Screen',4,7],['p2','Aurora Veil',4,7]]);
 assert.deepEqual(state(t[3]),[['field','Grassy Terrain',3,6],['p1','Light Screen',3,6],['p2','Aurora Veil',3,6]]);
 assert.deepEqual(state(t[4]),[['p1','Light Screen',2,5],['p2','Aurora Veil',2,5]]);
 assert.deepEqual(state(t[1]),[['field','Grassy Terrain',5,8],['weather','Snowscape',5,8]]);
});
test('weather replacement does not remove terrain or screens regardless of activation order',()=>{
 const t=buildReplayPlayback('|-weather|Snow\n|turn|1\n|-fieldstart|move: Grassy Terrain\n|-sidestart|p2: B|move: Reflect\n|-weather|SunnyDay\n|-fieldstart|move: Psychic Terrain\n|turn|2\n|-sideend|p2: B|Reflect\n|turn|3');
 assert.deepEqual(t[2].effects.map(e=>e.name),['Reflect','SunnyDay','Psychic Terrain']);
 assert.deepEqual(t[3].effects.map(e=>e.name),['SunnyDay','Psychic Terrain']);
 assert.deepEqual(t[2].conditions,['SunnyDay','Psychic Terrain']);
});

test('native public field uses the replay effect model and preserves both sides',()=>{
 const effects=projectLiveBattleEffects({weather:'Snow',weather_turns:3,terrain:'Grassy',terrain_turns:2,trick_room:1},{reflect:4,light_screen:2},{reflect:1,aurora_veil:3,tailwind:2});
 assert.deepEqual(effects.map(e=>[e.scope,e.name,e.remainingMin,e.remainingMax]),[
 ['weather','snow',3,3],['field','grassyterrain',2,2],['field','trickroom',1,1],['p1','reflect',4,4],['p1','lightscreen',2,2],['p2','reflect',1,1],['p2','auroraveil',3,3],['p2','tailwind',2,2]]);
});
test('native field never invents timers or opponent side conditions',()=>{
 assert.deepEqual(projectLiveBattleEffects({weather:'Clear',terrain:'None',trick_room:0},{reflect:0},undefined),[]);
 const effects=projectLiveBattleEffects({weather:'Sand',terrain:'ElectricTerrain'},undefined,undefined);
 assert.deepEqual(effects.map(e=>[e.scope,e.name,e.remainingMin,e.remainingMax]),[['weather','sandstorm',null,null],['field','electricterrain',null,null]]);
 assert.deepEqual(projectLiveBattleEffects({weather:'Sun',terrain:'None'},undefined,undefined).map(e=>e.name),['sunnyday']);
 assert.deepEqual(projectLiveBattleEffects({weather:'Rain',terrain:'Psychic',gravity:2},{light_screen:0},{reflect:0}).map(e=>e.name),['raindance','psychicterrain','gravity']);
});

test('native archive navigation groups forced switches with the real turn',()=>{
 const positions=[null,1,null,null,2,null,3,null].map(resolved_turn=>({resolved_turn}));
 assert.deepEqual(groupNativeReplayTurns(positions),[{turn:1,start:0,end:3},{turn:2,start:3,end:5},{turn:3,start:5,end:7}]);
 assert.deepEqual(groupNativeReplayTurns([{resolved_turn:null}]),[{turn:0,start:0,end:0}]);
 assert.deepEqual(groupNativeReplayTurns([]),[]);
});
test('native archive retains all forced nodes and skips no real turn',()=>{
 const positions=[null,null,1,1,null,3].map(resolved_turn=>({resolved_turn}));
 const groups=groupNativeReplayTurns(positions);
 assert.deepEqual(groups,[{turn:1,start:0,end:4},{turn:3,start:4,end:5}]);
 assert.deepEqual(groups.flatMap(g=>Array.from({length:g.end-g.start},(_,i)=>g.start+i+1)),[1,2,3,4,5]);
});


test('confirmed flinch is shown on the prevented actor without attack or HP loss',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Incineroar|100/100\n|switch|p2a: B|Charizard|100/100\n|turn|1\n|move|p1a: A|Fake Out|p2a: B\n|-damage|p2a: B|80/100\n|cant|p2a: B|flinch\n|cant|p1a: Wrong|flinch\n|cant|p1a: A|par');
 const f=t[1].frames;
 assert.equal(f.length,4);
 assert.equal(f[2].actor,'p2a');
 assert.equal(f[2].label,'No puede actuar');
 assert.deepEqual(f[2].slotOutcomes.p2a,[{text:'FLINCH',tone:'neutral'}]);
 assert.equal(f[2].active.p2a.hp,80);
 assert.equal(f[2].target,undefined);
 assert.equal(f[2].targets,undefined);
 assert.equal(f[3].slotOutcomes,undefined);
});

test('volatile lifecycle preserves simultaneous effects, updates counts, rewinds and clears on switch/KO',()=>{
 const t=buildReplayPlayback('|switch|p2a: A|Garchomp|100/100\n|switch|p2b: B|Indeedee-F|100/100\n|turn|1\n|-start|p2a: A|Substitute\n|-start|p2a: A|move: Taunt\n|-start|p2a: A|perish3\n|-singleturn|p2a: A|Helping Hand\n|-start|p2b: B|confusion\n|turn|2\n|-start|p2a: A|perish2\n|-end|p2a: A|Substitute\n|swap|p2a: A|1\n|switch|p2b: C|Regieleki|100/100\n|faint|p2a: B\n|turn|3');
 const ids=m=>(m.volatiles??[]).map(v=>[v.id,v.count??null]);
 assert.deepEqual(ids(t[1].frames[3].active.p2a),[['substitute',null],['taunt',null],['perishsong',3],['helpinghand',null]]);
 assert.deepEqual(ids(t[2].start.p2a),[['substitute',null],['taunt',null],['perishsong',3]]);
 assert.deepEqual(ids(t[2].frames[1].active.p2a),[['taunt',null],['perishsong',2]]);
 assert.deepEqual(ids(t[2].frames[2].active.p2b),[['taunt',null],['perishsong',2]]);
 assert.deepEqual(ids(t[3].start.p2a),[]);assert.deepEqual(ids(t[3].start.p2b),[]);
 assert.equal(t[1].frames[2].active.p2a.volatiles[2].count,3);
});
test('side hazards track layers without timers, swap scopes, and expire guards',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Garchomp|100/100\n|turn|1\n|-sidestart|p1: player|Spikes\n|-sidestart|p1: player|move: Spikes\n|-sidestart|p2: player|Stealth Rock\n|-singleturn|p1a: A|Wide Guard\n|turn|2\n|-swapsideconditions\n|-sideend|p2: player|Spikes\n|turn|3');
 const stats=s=>s.effects.map(e=>[e.scope,e.name,e.layers??null,e.remainingMax]);
 assert.deepEqual(stats(t[2]),[['p1','Spikes',2,null],['p2','Stealth Rock',1,null]]);
 assert.deepEqual(stats(t[2].frames[0]),[['p2','Spikes',2,null],['p1','Stealth Rock',1,null]]);
 assert.deepEqual(stats(t[3]),[['p1','Stealth Rock',1,null]]);
 assert.equal(t[1].frames[3].effects.find(e=>e.name==='Wide Guard').remainingMax,1);
});
test('additional confirmed battle events preserve identities and never fabricate HP',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Garchomp|100/100\n|switch|p2a: B|Incineroar|100/100\n|turn|1\n|-setboost|p1a: A|atk|-3\n|-boost|p2a: B|def|2\n|-swapboost|p1a: A|p2a: B|atk, def\n|-invertboost|p2a: B\n|-activate|p2a: B|ability: Intimidate\n|-enditem|p2a: B|Sitrus Berry|[eat]\n|-block|p1a: A|ability: Armor Tail\n|-start|p1a: Wrong|Taunt\n|-fieldactivate|move: Perish Song\n|-singleturn|p1a: A|Spiky Shield\n|turn|2');
 const f=t[1].frames;
 assert.deepEqual(f[2].active.p1a.boosts,{def:2});assert.deepEqual(f[2].active.p2a.boosts,{atk:-3});
 assert.deepEqual(f[3].active.p2a.boosts,{atk:3});
 assert.equal(f[4].label,'Intimidate');assert.equal(f[5].label,'Consumió · Sitrus Berry');
 assert.equal(f[6].label,'Bloqueado · Armor Tail');assert.equal(f[7].label,'Perish Song');
 assert.deepEqual(f[8].protectedSlots,['p1a']);assert.equal(f[8].active.p2a.hp,100);
 assert.equal(f.length,9);
});
test('native public hazards, guard and additional rooms distinguish layers from timers',()=>{
 const effects=projectLiveBattleEffects({weather:'None',terrain:'None',magic_room:3,wonder_room:2},{spikes:2,stealth_rock:1,wide_guard:1,unknown_private_key:4},{toxic_spikes:3,mist:2});
 assert.deepEqual(effects.map(e=>[e.scope,e.name,e.layers??null,e.remainingMax]),[
 ['field','magicroom',null,3],['field','wonderroom',null,2],['p1','spikes',2,null],['p1','stealthrock',1,null],['p1','wideguard',null,1],['p2','toxicspikes',2,null],['p2','mist',null,2]]);
});

test('unknown public actor effect is retained without inventing state; item reveals survive explicit changes',()=>{
 const t=buildReplayPlayback('|switch|p1a: A|Garchomp|100/100\n|turn|1\n|-item|p1a: A|Sitrus Berry\n|-enditem|p1a: A|Sitrus Berry|[eat]\n|-futureeffect|p1a: A|New Effect\n|-futureeffect|p1a: Wrong|Fake\n\n');
 assert.equal(t[1].frames[0].active.p1a.item,'Sitrus Berry');
 assert.equal(t[1].frames[1].active.p1a.item,'');
 assert.equal(t[1].frames[2].label,'New Effect');
 assert.equal(t[1].frames[2].active.p1a.hp,100);
 assert.equal(t[1].frames[2].active.p1a.volatiles,undefined);
 assert.equal(t[1].frames.length,3);
});

test('native delayed effects are position-scoped, and never expose private source or HP',()=>{
 const effects=projectLiveBattleEffects({weather:'None',terrain:'None'},{wish_a:1,healing_wish_b:1,wish_hp:100},{future_sight_a:2,doom_desire_b:1,future_source:2});
 assert.deepEqual(effects.map(e=>[e.scope,battleEffectLabel(e.name),e.remainingMax]),[
  ['p1','Wish · posición A',1],['p1','Healing Wish · posición B',null],
  ['p2','Future Sight · posición A',2],['p2','Doom Desire · posición B',1]
 ]);
 assert.deepEqual(projectLiveBattleEffects({},{wish_a:0},{future_sight_a:0}),[]);
});

test('explicit replay delayed effects survive occupant changes until a confirmed end or impact',()=>{
 const t=buildReplayPlayback('|switch|p2a: A|Charizard|100/100\n|turn|1\n|-start|p2a: A|move: Future Sight\n|switch|p2a: B|Farigiraf|100/100\n|turn|2\n|-damage|p2a: B|80/100|[from] move: Future Sight\n|turn|3');
 assert.equal(t[1].frames[0].effects[0].name,'futuresighta');
 assert.equal(t[2].effects[0].name,'futuresighta');
 assert.equal(t[2].start.p2a.species,'Farigiraf');
 assert.deepEqual(t[2].frames[0].effects,[]);
 assert.deepEqual(t[3].effects,[]);
});
