import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyPrefs, MAX_DISMISSED, parsePrefs, prefsKey, prunePrefs, withDismissed, withLayout, withMode, withNotesRestored } from "./prefs.ts";

test("what the browser holds is read defensively: anything unreadable is an empty document", () => {
  for (const raw of [null, undefined, "", "not json", "[]", "7", '{"mode":5,"dismissed":"x"}']) assert.deepEqual(parsePrefs(raw), emptyPrefs());
  assert.deepEqual(parsePrefs('{"mode":{"a":"visual","b":"advanced","c":"sideways"},"dismissed":{"a":["one",2,"two"],"b":"no"}}'), { mode: { a: "visual", b: "advanced" }, dismissed: { a: ["one", "two"] }, layout: {} });
});

test("a choice of editor and a set-aside note survive a round trip, per quota", () => {
  let p = withMode(emptyPrefs(), "q1", "advanced");
  p = withDismissed(p, "q1", "Q1: Male is in no cell here");
  p = withDismissed(p, "q1", "Q1: Male is in no cell here");
  p = withMode(p, "q2", "visual");
  const back = parsePrefs(JSON.stringify(p));
  assert.deepEqual(back, { mode: { q1: "advanced", q2: "visual" }, dismissed: { q1: ["Q1: Male is in no cell here"] }, layout: {} });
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

test("the shape of a quota's table survives a round trip; anything malformed in it is dropped, never trusted", () => {
  const layout = { tables: [{ dims: [{ key: "q1", on: ["q1=1", "q1=2"], extra: [] }, { key: "q5", on: ["q5[18..]"], extra: [{ questionId: "q5", codes: [], range: { min: "18" } }, { questionId: "q5", codes: [], range: { max: "17", maxOpen: true } }] }] }] };
  const back = parsePrefs(JSON.stringify(withLayout(emptyPrefs(), "quota1", layout)));
  assert.deepEqual(back.layout.quota1, layout);
  const bad = JSON.stringify({ layout: { a: { tables: [{ dims: [{ key: 5 }] }, { dims: [] }, "x", { dims: [{ key: "q1", on: ["ok", 3], extra: [{ questionId: "q1" }, { questionId: "q1", codes: ["1"], mode: "sideways", range: "no" }, null] }] }] }, b: "no", c: { tables: "no" } } });
  assert.deepEqual(parsePrefs(bad).layout, { a: { tables: [{ dims: [{ key: "q1", on: ["ok"], extra: [{ questionId: "q1", codes: ["1"] }] }] }] } });
  assert.deepEqual(prunePrefs(back, []).layout, {});
});
