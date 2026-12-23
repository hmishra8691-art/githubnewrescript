import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyPrefs, MAX_DISMISSED, parsePrefs, prefsKey, prunePrefs, withDismissed, withMode, withNotesRestored } from "./prefs.ts";

test("what the browser holds is read defensively: anything unreadable is an empty document", () => {
  for (const raw of [null, undefined, "", "not json", "[]", "7", '{"mode":5,"dismissed":"x"}']) assert.deepEqual(parsePrefs(raw), emptyPrefs());
  assert.deepEqual(parsePrefs('{"mode":{"a":"visual","b":"advanced","c":"sideways"},"dismissed":{"a":["one",2,"two"],"b":"no"}}'), { mode: { a: "visual", b: "advanced" }, dismissed: { a: ["one", "two"] } });
});

test("a choice of editor and a set-aside note survive a round trip, per quota", () => {
  let p = withMode(emptyPrefs(), "q1", "advanced");
  p = withDismissed(p, "q1", "Q1: Male is in no cell here");
  p = withDismissed(p, "q1", "Q1: Male is in no cell here");
  p = withMode(p, "q2", "visual");
  const back = parsePrefs(JSON.stringify(p));
  assert.deepEqual(back, { mode: { q1: "advanced", q2: "visual" }, dismissed: { q1: ["Q1: Male is in no cell here"] } });
  assert.deepEqual(withNotesRestored(back, "q1").dismissed.q1, []);
  assert.equal(prefsKey("quota", "abc"), "rescript.visual.quota.abc");
  assert.notEqual(prefsKey("quota", "abc"), prefsKey("listfill", "abc"));
});

test("the document cannot grow without end, and forgets quotas that are gone", () => {
  let p = emptyPrefs();
  for (let i = 0; i < MAX_DISMISSED + 5; i++) p = withDismissed(p, "q1", `note ${i}`);
  assert.equal(p.dismissed.q1.length, MAX_DISMISSED);
  assert.equal(p.dismissed.q1[0], "note 5");
  p = withMode(withMode(p, "q1", "visual"), "gone", "advanced");
  assert.deepEqual(Object.keys(prunePrefs(p, ["q1"]).mode), ["q1"]);
  assert.deepEqual(prunePrefs(p, []), emptyPrefs());
});
