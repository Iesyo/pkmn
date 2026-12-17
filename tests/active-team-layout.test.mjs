import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const dashboard = await readFile(new URL("../app/vgc-dashboard.tsx", import.meta.url), "utf8");
const header = dashboard.split("<header ")[1].split("</header>")[0];
const main = dashboard.split("<main ")[1].split("</main>")[0];

test("active team criterion is a single compact control inside the existing global header", () => {
  assert.equal((dashboard.match(/void changeActiveTeamMode\(value\)/g) ?? []).length, 1);
  assert.match(header, /<DropdownMenuTrigger asChild>/);
  assert.match(header, /aria-label=\{activeTeamDetail\}/);
  assert.match(header, /<DropdownMenuRadioGroup[^>]+value=\{activeTeamMode\}/);
  assert.doesNotMatch(main, /changeActiveTeamMode|activeTeamSaving|activeTeamError/);
  assert.match(header, /<DropdownMenuRadioItem value="latest-version"/);
  assert.match(header, /<DropdownMenuRadioItem value="latest-replay"/);
});

test("long team names and state feedback stay within the header or its menu", () => {
  assert.match(header, /min-w-0 truncate font-semibold text-cyan-100/);
  assert.match(header, /activeTeamFallback/);
  assert.match(header, /Sin replays: se usa la última versión/);
  assert.match(header, /role="alert" className="sr-only"/);
  assert.match(header, /aria-live="polite"/);
  for (const tab of ["Comparador", "Teams", "Team Builder", "Scouting", "War Room"]) assert.ok(header.includes('aria-label="' + tab + '"'));
});
