import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Teams sidebar header wraps the title and actions within its own width", () => {
  const dashboard = readFileSync(new URL("../app/vgc-dashboard.tsx", import.meta.url), "utf8");
  const header = dashboard.match(/<aside className="([^"]+)">\s*<div className="([^"]+)">\s*<div className="([^"]+)"><h2[^>]*>[^\n]+Teams<\/h2>[^\n]+<\/div>\s*<div className="([^"]+)"><ArchivedTeamsDialog[^\n]+<CreateFolderDialog[^\n]+<AddTeamDialog[^\n]+<\/div>/);
  assert.ok(header, "Teams sidebar and all three controls remain present");
  const classes = (index) => header[index].split(/\s+/);
  assert.ok(classes(1).includes("min-w-0"));
  assert.ok(classes(2).includes("flex-wrap"));
  assert.ok(classes(3).includes("min-w-0"));
  assert.ok(classes(3).includes("basis-36"));
  assert.ok(classes(4).includes("max-w-full"));
  assert.ok(classes(4).includes("flex-wrap"));
});
