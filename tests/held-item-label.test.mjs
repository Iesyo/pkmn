import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const component = "components/vgc/held-item-label.tsx";
const itemIndex = JSON.parse(read("lib/pokemon-item-icon-index.json"));
const require = createRequire(import.meta.url);
const module = { exports: {} };
const output = ts.transpileModule(read(component), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
  },
});
new Function("module", "exports", "require", output.outputText)(
  module,
  module.exports,
  (name) => name === "@/lib/pokemon-item-icon-index.json" ? itemIndex : require(name),
);
const { HeldItemLabel, HeldItemIcon } = module.exports;
const render = (props) => renderToStaticMarkup(createElement(HeldItemLabel, props));

test("renders the actual item icon after the name at the compact card size", () => {
  for (const [name, id] of [
    ["Gardevoirite", "gardevoirite"],
    ["Choice Specs", "choicespecs"],
    ["King's Rock", "kingsrock"],
    ["Sitrus Berry", "sitrusberry"],
  ]) {
    const html = render({ item: name, size: 14, truncate: true });
    const n = itemIndex.items[id];
    assert.ok(n > 0, name);
    assert.ok(html.indexOf('aria-hidden="true"') > html.indexOf("</span>"), html);
    assert.match(html, /background-size:224px auto/);
    assert.ok(html.includes(`background-position:${-(n % 16) * 14}px ${-Math.floor(n / 16) * 14}px`));
    assert.ok(html.includes("width:14px;height:14px"));
    assert.ok(html.includes("truncate"));
  }
});

test("preserves names and empty fallbacks without inventing an icon", () => {
  for (const item of [null, undefined, "", " ", "Sin objeto", "Unknown Item"]) {
    const html = render({ item, fallback: "Sin objeto" });
    assert.doesNotMatch(html, /background-image|aria-hidden/);
    assert.ok(html.includes(item?.trim() || "Sin objeto"));
  }
  const icon = renderToStaticMarkup(createElement(HeldItemIcon, { item: "  CHOICE SPECS  " }));
  assert.match(icon, /background-position:-96px -64px/);
});

test("all Pokémon card surfaces with declared held items use the same label", () => {
  const expected = {
    "team-builder.tsx": 1,
    "pokemon-card.tsx": 1,
    "team-builder-optimizer.tsx": 1,
    "scouting-paste-library.tsx": 1,
    "vgcpastes-scouting-browser.tsx": 1,
    "tournament-scouting-browser.tsx": 1,
    "replay-analyzer-dialog.tsx": 1,
    "replay-turn-scene.tsx": 1,
    "openvgc-sparring.tsx": 3,
    "war-room-sparring/index.tsx": 1,
  };
  for (const [file, count] of Object.entries(expected)) {
    const source = read("components/vgc/" + file);
    assert.equal(source.match(/<HeldItemLabel\b/g)?.length, count, file);
    assert.ok(source.includes('from "@/components/vgc/held-item-label"'), file);
    const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    assert.deepEqual(parsed.parseDiagnostics, [], file);
  }
  assert.doesNotMatch(read("components/vgc/replay-analyzer-dialog.tsx"), /itemicons-sheet\.png|<HeldItemIcon/);
});
