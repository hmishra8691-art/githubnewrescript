import { test } from "node:test";
import assert from "node:assert/strict";
import { ANALYSIS_MAX_TRIES, claimWantedMeta, clearWantedMeta, failWantedMeta, hasAnalysis, markWanted, wantedOf } from "./sessionAnalysisMark.ts";

const NOW = Date.parse("2026-12-10T10:00:00.000Z");
const ANALYSED = { origin: "live_session", sessionAnalysis: { status: "ready", analysis: { version: 1 } } };

test("a transcript is marked once, with who it is written for — never when it already has an analysis", () => {
  const m = markWanted({ origin: "live_session", warnings: ["w"] }, "user-1", "2026-12-10T10:00:00.000Z")!;
  assert.deepEqual(m, { origin: "live_session", warnings: ["w"], sessionAnalysisWanted: { by: "user-1", at: "2026-12-10T10:00:00.000Z", tries: 0 } });
  assert.equal(markWanted(m, "user-2", "2026-12-10T11:00:00.000Z"), null, "already marked");
  assert.equal(markWanted(ANALYSED, "user-1", "x"), null, "already analysed");
  assert.equal(hasAnalysis(ANALYSED), true); assert.equal(hasAnalysis({ sessionAnalysis: { status: "ready" } }), false); assert.equal(hasAnalysis(null), false);
  assert.equal(wantedOf({ sessionAnalysisWanted: "yes" }), null); assert.equal(wantedOf({}), null);
});

test("a turn is taken by raising tries and holding a lease; nobody else gets one while it is live", () => {
  const marked = markWanted({}, "u", "2026-12-10T09:00:00.000Z")!;
  const a = claimWantedMeta(marked, NOW)!;
  assert.deepEqual(a.claim, { by: "u", at: "2026-12-10T09:00:00.000Z", tries: 1, leaseUntil: "2026-12-10T10:05:00.000Z" });
  assert.equal(claimWantedMeta(a.meta, NOW + 60_000), null, "the page and the scheduler cannot both write it");
  /* the attempt was cut off (nothing wrote, nothing failed): the lease runs out and the next attempt is the second */
  const b = claimWantedMeta(a.meta, NOW + 301_000)!;
  assert.equal(b.claim.tries, 2);
  const c = claimWantedMeta(b.meta, NOW + 700_000)!;
  assert.equal(c.claim.tries, ANALYSIS_MAX_TRIES);
  assert.equal(claimWantedMeta(c.meta, NOW + 2_000_000), null, "three attempts is the most that is ever paid for");
  assert.equal(claimWantedMeta({}, NOW), null); assert.equal(claimWantedMeta({ ...ANALYSED, sessionAnalysisWanted: { by: "u", at: "x", tries: 0 } }, NOW), null, "written meanwhile");
});

test("a failure says why and lets go of the lease; writing the analysis removes the mark and nothing else", () => {
  const a = claimWantedMeta(markWanted({ keep: 1 }, "u", "2026-12-10T09:00:00.000Z")!, NOW)!;
  const f = failWantedMeta(a.meta, "the AI call was refused")!;
  assert.deepEqual(f.sessionAnalysisWanted, { by: "u", at: "2026-12-10T09:00:00.000Z", tries: 1, error: "the AI call was refused" });
  assert.equal(claimWantedMeta(f, NOW + 1000)!.claim.tries, 2, "it can be tried again at once");
  assert.equal(claimWantedMeta(f, NOW + 1000)!.claim.error, undefined, "a new attempt starts without the old reason");
  assert.deepEqual(clearWantedMeta({ ...f, sessionAnalysis: { status: "ready", analysis: {} } }), { keep: 1, sessionAnalysis: { status: "ready", analysis: {} } });
  assert.equal(failWantedMeta({}, "x"), null);
});
