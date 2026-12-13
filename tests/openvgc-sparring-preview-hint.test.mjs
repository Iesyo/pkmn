import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = p => readFileSync(new URL("../"+p, import.meta.url), "utf8");
test("preview hint is optional, stage-scoped and does not start battle", () => {
 const api=read("battle_lab/openvgc_sparring_api.py");
 const worker=read("battle_lab/openvgc_sparring_worker.py");
 const ui=read("components/vgc/openvgc-sparring.tsx");
 assert.ok(api.includes('request.op == "preview_hint"') && api.includes('request.op in ("start", "preview_hint")'));
 assert.ok(worker.includes('if session is None and op == "preview_hint":'));
 assert.ok(worker.includes('assisted=restarted or preview_hint is not None'));
 assert.ok(worker.includes('previewHint=preview_hint'));
 assert.ok(ui.includes('command({op:"preview_hint"})') && ui.includes('onClick={()=>setBring([...option.bring])}'));
 assert.ok(ui.includes('blocked||bring.length!==4') && ui.includes('no probabilidad de victoria'));
});
test("preview policy uses only open sheet and does not consume opponent RNG", () => {
 const policy=read("battle_lab/openvgc_sparring_policy.py");
 const method=policy.slice(policy.indexOf("    def preview_hint("),policy.indexOf("    def position_value("));
 assert.ok(method.includes("visible = public_sheet(foe)") && method.includes("head_view(self, own, visible, FORMAT)") && method.includes("head_orders(self, own, visible, FORMAT)"));
 assert.ok(method.includes("candidate_options(own, orders, probs, None, limit=3)"));
 assert.ok(!/self\.gen|rival_bring|sample_bring|play_cells/.test(method));
 assert.ok(method.includes('{"bring": o["bring"], "probability": o["probability"]}'));
});
