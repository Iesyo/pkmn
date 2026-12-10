import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

for (const name of ["components/vgc/replay-analyzer-dialog.tsx", "components/vgc/replay-turn-scene.tsx", "components/vgc/openvgc-sparring.tsx"]) {
 test(name + " parses without syntax errors", () => {
  const code = readFileSync(new URL("../" + name, import.meta.url), "utf8");
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const errors = source.parseDiagnostics.map(d => {
    const pos = source.getLineAndCharacterOfPosition(d.start ?? 0);
    return `${pos.line + 1}:${pos.character + 1} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
  });
  assert.deepEqual(errors, []);
});
}

test("replay field effects never participate in battlefield sizing",()=>{
  const code=readFileSync(new URL("../components/vgc/replay-turn-scene.tsx",import.meta.url),"utf8");
  assert.ok(code.includes("h-[clamp(460px,60vh,650px)] w-full min-w-0"));
  assert.ok(code.includes('absolute inset-x-2 top-2 z-10 flex h-7 min-w-0'));
  assert.ok(code.includes('overflow-x-auto overflow-y-hidden whitespace-nowrap'));
  assert.ok(code.includes('pointer-events-none absolute inset-0 z-0 overflow-hidden'));
  assert.ok(code.includes('relative flex h-full min-h-0 flex-col'));
  assert.ok(code.includes('!live&&<><ReplayFieldEffects'));
  assert.ok(code.includes('prefers-reduced-motion: reduce'));
  assert.ok(code.includes('eventIndex>0&&!prior.has(e.id)'));
});
