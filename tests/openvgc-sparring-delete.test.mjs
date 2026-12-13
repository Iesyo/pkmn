import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("saved replay deletion is confirmed and scoped through the local API",()=>{
 const ui=read("components/vgc/openvgc-sparring.tsx");
 const api=read("battle_lab/openvgc_sparring_api.py");
 const proxy=read("app/api/battle-lab/[...path]/route.ts");
 assert.ok(ui.includes('window.confirm("¿Borrar definitivamente la partida contra "'));
 assert.ok(ui.includes('"/history/"+row.id+"/delete",scope'));
 assert.ok(ui.includes("response.deleted||response.id!==row.id"));
 assert.ok(ui.includes("setRows(old=>old.filter(r=>r.id!==row.id))"));
 assert.ok(ui.includes("setHistoryRevision(v=>v+1)"));
 assert.ok(ui.includes("rows.length===1&&offset>0"));
 assert.ok(api.includes('@app.post("/openvgc-sparring/history/{game_id}/delete")'));
 assert.ok(api.includes("history.delete_team_game(request.teamId, request.versionIds, game_id)"));
 assert.ok(proxy.includes(String.raw`\/history(?:\/[a-f0-9]{32}(?:\/delete)?)?`));
});
