import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReplayPlayback} from '../lib/replay-playback.mjs';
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
