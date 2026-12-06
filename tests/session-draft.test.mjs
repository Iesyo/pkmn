import assert from "node:assert/strict";
import test from "node:test";
import { readSessionDraft, writeSessionDraft, browserSessionStorage } from "../lib/session-draft.mjs";

const memoryStorage = () => {
  const map = new Map();
  return { getItem: key => map.get(key) ?? null, setItem: (key,value) => map.set(key,value) };
};
const isDraft = value => Boolean(value && typeof value.teamName === "string" && Array.isArray(value.pokemon));

test("restores the last committed draft and view after a simulated page reload", () => {
  const storage = memoryStorage();
  const draft = {teamName:"Regice",pokemon:[{species:"Regice",evs:"32 HP / 30 Def / 4 SpA"}],selectedSlot:0,calculatorSessions:{slot:{field:{weather:"Snow"}}}};
  assert.equal(writeSessionDraft(storage,"builder",draft),true);
  assert.equal(writeSessionDraft(storage,"active-view","builder"),true);
  assert.deepEqual(readSessionDraft(storage,"builder",isDraft),draft);
  assert.equal(readSessionDraft(storage,"active-view",v=>typeof v==="string"),"builder");
  draft.pokemon[0].evs="32 HP / 32 SpA / 2 Def";
  writeSessionDraft(storage,"builder",draft);
  assert.deepEqual(readSessionDraft(storage,"builder",isDraft),draft);
  assert.equal(readSessionDraft(memoryStorage(),"builder",isDraft),null,"a different tab cannot inherit this storage instance");
});
test("invalid drafts and denied browser storage cannot crash the editor", () => {
  const storage = memoryStorage();
  storage.setItem("pkmn.session.v1.builder","{invalid");
  assert.equal(readSessionDraft(storage,"builder",isDraft),null);
  writeSessionDraft(storage,"builder",{teamName:123});
  assert.equal(readSessionDraft(storage,"builder",isDraft),null);
  const blocked = {getItem(){throw Error("denied")},setItem(){throw Error("quota")}};
  assert.equal(readSessionDraft(blocked,"builder",isDraft),null);
  assert.equal(writeSessionDraft(blocked,"builder",{}),false);
  assert.equal(writeSessionDraft(null,"builder",{}),false);
  assert.equal(browserSessionStorage(),null);
});
