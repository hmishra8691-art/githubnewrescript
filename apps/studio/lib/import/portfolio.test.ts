import { test } from "node:test";
import assert from "node:assert/strict";
import { qsfFixture } from "@rescript/import/fixtures";
import { assessUploads, portfolioPlan, readEntries } from "./portfolio.ts";

/* I8 — files to entries, entries back through the wire, entries to a plan. */
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

test("uploads are assessed, survive the round trip to the page and back, and plan as one portfolio", async () => {
  const qsf = qsfFixture();
  const entries = await assessUploads([{ name: "a.qsf", bytes: bytes(qsf) }, { name: "a copy.qsf", bytes: bytes(qsf) }, { name: "notes.bin", bytes: new Uint8Array([9, 8, 7, 250, 251]) }]);
  assert.deepEqual(entries.map((e) => e.tier === "unreadable"), [false, false, true]);
  const back = readEntries(JSON.parse(JSON.stringify(entries)));
  assert.ok(!("error" in back));
  assert.deepEqual(back, entries);
  const plan = portfolioPlan(back);
  assert.deepEqual(plan.duplicates, [{ keep: "a.qsf", same: ["a copy.qsf"] }]);
  assert.equal(plan.byTier.unreadable, 1);
  assert.equal(plan.files, 3);
});

test("what the page sends back is rebuilt, not trusted", () => {
  assert.ok("error" in readEntries("x"));
  assert.ok("error" in readEntries([{ fileName: "a", fingerprint: "f", tier: "great" }]));
  assert.ok("error" in readEntries(Array.from({ length: 81 }, () => ({ fileName: "a", fingerprint: "f", tier: "ready" }))));
  const r = readEntries([{ fileName: "a.qsf", fingerprint: "f", tier: "ready", minutes: -5, questions: "many", evil: "<script>", texts: [{ k: "k", t: "t".repeat(500) }, 7], confidence: { confirmed: 3, x: "y" } }]);
  assert.ok(!("error" in r));
  assert.equal(r[0]!.minutes, 0);
  assert.equal(r[0]!.questions, 0);
  assert.equal(r[0]!.texts.length, 1);
  assert.equal(r[0]!.texts[0]!.t.length, 90);
  assert.deepEqual(r[0]!.confidence, { confirmed: 3, x: 0 });
  assert.ok(!("evil" in r[0]!));
});
