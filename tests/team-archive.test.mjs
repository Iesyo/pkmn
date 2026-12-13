import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migration = readFileSync(new URL("../drizzle/0019_owned_team_archive.sql", import.meta.url), "utf8");
const source = readFileSync(new URL("../db/team-archive.ts", import.meta.url), "utf8");
const owned = readFileSync(new URL("../db/scouting-pastes.ts", import.meta.url), "utf8");
const update = source.match(/"(UPDATE teams SET archived_at[^"]+)"/)?.[1];
const archivedQuery = source.match(/"(SELECT id, name, archived_at AS archivedAt[^"]+)"/)?.[1];
const activeQuery = owned.match(/"(SELECT id FROM teams WHERE scope = 'owned' AND archived_at IS NULL)"/)?.[1];
assert.ok(update && archivedQuery && activeQuery);

test("archive and restore only the requested owned team, without cascading deletion", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE teams(id TEXT PRIMARY KEY, name TEXT, scope TEXT, folder_id TEXT);
      CREATE TABLE team_versions(id TEXT PRIMARY KEY, team_id TEXT REFERENCES teams(id) ON DELETE CASCADE);
      CREATE TABLE matches(id TEXT PRIMARY KEY, team_version_id TEXT REFERENCES team_versions(id) ON DELETE CASCADE);
      INSERT INTO teams VALUES ('a','A','owned','folder'),('b','B','owned',NULL),('s','Scouting','scouting',NULL);
      INSERT INTO team_versions VALUES ('v','a');
      INSERT INTO matches VALUES ('m','v');`);
    db.exec(migration);
    const active = () => db.prepare(activeQuery).all().map(row => row.id).sort();
    const archived = () => db.prepare(archivedQuery).all();
    const change = db.prepare(update);
    assert.deepEqual(active(), ["a","b"]);
    assert.equal(archived().length, 0);
    assert.equal(change.run(1,"a").changes, 1);
    assert.deepEqual(active(), ["b"]);
    assert.equal(archived()[0].id, "a");
    const time = archived()[0].archivedAt;
    assert.ok(time);
    assert.equal(change.run(1,"a").changes, 1);
    assert.equal(archived()[0].archivedAt, time);
    assert.equal(change.run(1,"s").changes, 0);
    assert.equal(change.run(1,"missing").changes, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM team_versions").get().n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM matches").get().n, 1);
    assert.equal(db.prepare("SELECT folder_id FROM teams WHERE id = 'a'").get().folder_id, "folder");
    assert.equal(change.run(0,"a").changes, 1);
    assert.deepEqual(active(), ["a","b"]);
    assert.equal(archived().length, 0);
    assert.equal(change.run(0,"a").changes, 1);
  } finally { db.close(); }
});
