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
