import assert from "node:assert/strict";
import test from "node:test";
import { ensureChampionsRelease } from "../scripts/ensure-champions-release.mjs";

const season = { regulation: "M-D" };
const log = { log() {}, warn() {}, error() {} };

test("starts M-D activation once when the installed catalog is M-C", async () => {
  let calls = 0;
  const migrate = async () => { calls++; };
  assert.equal(await ensureChampionsRelease({season, installedRegulation: "M-C", migrate, log}), true);
  assert.equal(await ensureChampionsRelease({season, installedRegulation: "M-D", migrate, log}), true);
  assert.equal(calls, 1);
});

test("does not claim success if the activation fails", async () => {
  const migrate = async () => { throw new Error("gate failed"); };
  assert.equal(await ensureChampionsRelease({season, installedRegulation: "M-C", migrate, log}), false);
});

test("does not run the M-D migrator for an unknown future season", async () => {
  let calls = 0;
  const migrate = async () => { calls++; };
  assert.equal(await ensureChampionsRelease({season: {regulation: "M-E"}, installedRegulation: "M-D", migrate, log}), false);
  assert.equal(calls, 0);
});
