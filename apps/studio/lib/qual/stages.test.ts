import { test } from "node:test";
import assert from "node:assert/strict";
import { QUAL_STAGES, QUAL_TABS, qualTabLabel, stageOfQualTab } from "./stages.ts";

test("every tool is in exactly one stage, and no stage names a tool that does not exist", () => {
  const placed = QUAL_STAGES.flatMap((s) => s.tabs);
  assert.equal(placed.length, QUAL_TABS.length);
  assert.deepEqual([...placed].sort(), QUAL_TABS.map((t) => t.key).sort());
  assert.equal(new Set(placed).size, placed.length);
});

test("the five stages, in the order a study runs", () => {
  assert.deepEqual(QUAL_STAGES.map((s) => s.label), ["Planning", "Discussion guides", "Participants & booking", "Interviews & sessions", "Transcripts & analysis"]);
  for (const s of QUAL_STAGES) { assert.ok(s.tabs.length > 0); assert.ok(s.hint.length > 20); }
});

test("the keys other things point at are unchanged", () => {
  for (const k of ["plan", "guide", "ai", "booking", "sessions", "transcripts", "coding", "themes", "analysis", "synthesis", "board", "fromsurvey", "diary", "double", "highlights", "groups", "live", "alerts", "report"] as const) assert.ok(qualTabLabel(k));
  assert.equal(stageOfQualTab("live").key, "sessions");
  assert.equal(stageOfQualTab("report").key, "analysis");
  assert.equal(stageOfQualTab("fromsurvey").key, "planning");
});
