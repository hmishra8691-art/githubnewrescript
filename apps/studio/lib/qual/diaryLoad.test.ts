import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { FakeDb } from "../../../../scripts/lib/fakeSupabase.mjs";
import { diaryPlanOf, loadDiary } from "./diaryLoad.ts";

/* Q10 — the researcher's diary grid over an in-memory database. */
const def = (portal: Record<string, unknown> | null, access: Record<string, unknown> = { allowRetake: true }) => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Meal diary", version: "1", schemaVersion: 1, status: "live" },
  questions: [{ id: "q1", code: "Q1", variableName: "Q1", type: "open_text", text: "What did you eat?" }],
  flow: [{ type: "page", id: "p1", questionIds: ["q1"] }, { type: "end", id: "e", status: "complete" }],
  deployment: { access: { mode: "unique_links", ...access } },
  ...(portal ? { portal } : {}),
});
const PLAN = { days: 3, timezone: "UTC", graceHours: 0, tasks: [{ id: "meal", title: "Photograph your meal", needs: ["photo"] }] };
const NOW = Date.parse("2026-03-04T19:00:00Z");
const resp = (respondent_id: string, started_at: string, completed_at: string | null, over: Record<string, unknown> = {}) => ({ survey_id: "sv", respondent_id, status: completed_at ? "complete" : "in_progress", started_at, completed_at, is_test: false, deleted_at: null, ...over });
const seeded = () => {
  const d = new FakeDb();
  Object.assign(d.tables, {
    respondents: [
      { id: "r-a", survey_id: "sv", is_test: false, created_at: "2026-03-01T00:00:00Z", name: "Ana Private" },
      { id: "r-b", survey_id: "sv", is_test: false, created_at: "2026-03-01T00:01:00Z", name: "Ben Private" },
      { id: "r-c", survey_id: "sv", is_test: false, created_at: "2026-03-01T00:02:00Z" },
      { id: "r-t", survey_id: "sv", is_test: true, created_at: "2026-03-01T00:03:00Z" },
      { id: "r-x", survey_id: "other", is_test: false, created_at: "2026-03-01T00:04:00Z" },
    ],
    responses: [
      resp("r-a", "2026-03-02T09:00:00Z", "2026-03-02T09:10:00Z"), resp("r-a", "2026-03-03T09:00:00Z", "2026-03-03T09:10:00Z"), resp("r-a", "2026-03-04T09:00:00Z", "2026-03-04T09:10:00Z"),
      resp("r-b", "2026-03-02T09:00:00Z", "2026-03-02T09:10:00Z"),
      resp("r-b", "2026-03-03T09:00:00Z", "2026-03-03T09:10:00Z", { deleted_at: "2026-03-03T12:00:00Z" }),
      resp("r-x", "2026-03-02T09:00:00Z", "2026-03-02T09:10:00Z", { survey_id: "other" }),
    ],
  });
  return d;
};

test("the grid: every participant by day, under a code and never a name; deleted and test rows are left out", async () => {
  const v = await loadDiary(seeded() as never, "sv", def({ enabled: true, diary: PLAN }), NOW);
  assert.deepEqual(v.problems, []);
  assert.deepEqual(v.grid!.rows.map((r) => [r.label, r.days.join(",")]), [["P1", "done,done,done"], ["P2", "done,missed,open"], ["P3", "upcoming,upcoming,upcoming"]]);
  assert.equal(v.grid!.summary.started, 2);
  assert.equal(v.grid!.summary.keptUp, 1);
  assert.deepEqual(v.due, [{ id: "r-b", label: "P2", day: 3, makeUp: false }]);
  assert.doesNotMatch(JSON.stringify(v), /Private/);
});

test("no plan, no grid; a plan that cannot run says why", async () => {
  const none = await loadDiary(seeded() as never, "sv", def({ enabled: true }), NOW);
  assert.equal(none.plan, null);
  assert.equal(none.grid, null);
  const off = diaryPlanOf(def({ enabled: false, diary: PLAN }, { allowRetake: false }));
  assert.match(off.problems[0]!, /portal is off/);
  assert.ok(off.problems.some((p) => /stop after day 1/.test(p)));
});
