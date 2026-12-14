import assert from "node:assert/strict";
import { test } from "node:test";
import { planSweep, sweepKey, type SweepHead, type SweepVerdict } from "./qualitySweep.ts";

const head = (id: number, survey: string, version: string | null = "v1", test = false): SweepHead => ({ id, survey_id: survey, version_id: version, is_test: test });
const verdicts = (m: Record<string, SweepVerdict>) => (k: string) => m[k];

test("what production showed: 99 rows of a survey with checks off are counted and none is read in full", () => {
  const heads = Array.from({ length: 99 }, (_, i) => head(i + 1, "off-survey"));
  const plan = planSweep(heads, verdicts({ [sweepKey(heads[0])]: "off" }));
  assert.deepEqual(plan, { assess: [], off: 99, noDefinition: 0, waiting: 0 });
});

test("rows behind a wall of switched-off rows are reached", () => {
  const wall = Array.from({ length: 150 }, (_, i) => head(i + 1, "off-survey"));
  const real = [head(900, "live-survey"), head(901, "live-survey")];
  const plan = planSweep([...wall, ...real], verdicts({ [sweepKey(wall[0])]: "off", [sweepKey(real[0])]: "assess" }));
  assert.deepEqual(plan.assess.map((h) => h.id), [900, 901]);
  assert.equal(plan.off, 150);
});

test("at most the limit is assessed, oldest first, and the rest is counted as waiting", () => {
  const heads = Array.from({ length: 7 }, (_, i) => head(i + 1, "s"));
  const plan = planSweep(heads, verdicts({ [sweepKey(heads[0])]: "assess" }), 5);
  assert.deepEqual(plan.assess.map((h) => h.id), [1, 2, 3, 4, 5]);
  assert.equal(plan.waiting, 2);
});

test("a row with no version, or a definition that could not be resolved, is never assessed", () => {
  const plan = planSweep([head(1, "s", null), head(2, "unknown"), head(3, "gone")], verdicts({ [sweepKey(head(3, "gone"))]: "no_definition" }));
  assert.deepEqual(plan, { assess: [], off: 0, noDefinition: 3, waiting: 0 });
});

test("a test session and a live one of the same version are decided separately", () => {
  const live = head(1, "s", "v1", false), trial = head(2, "s", "v1", true);
  assert.notEqual(sweepKey(live), sweepKey(trial));
  const plan = planSweep([live, trial], verdicts({ [sweepKey(live)]: "assess", [sweepKey(trial)]: "off" }));
  assert.deepEqual(plan.assess.map((h) => h.id), [1]);
  assert.equal(plan.off, 1);
});
