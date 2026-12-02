import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeReport, type ReportLike } from "@rescript/analytics";
import { FakeDb } from "../../../scripts/lib/fakeSupabase.mjs";
import { KEEP_REVISIONS, missing0121, recordSave, revisionAt } from "./reportRevisions.ts";

/*
 * R11 — the save history (migration 0121) over an in-memory database: what a save records, how the copy two people
 * started from is found again, and that a missing table costs the history and never the save.
 */
const SURVEY = "sv", REPORT = "r1", ANA = "u-ana", BEN = "u-ben";
const blk = (id: string, title: string) => ({ id, type: "chart", title, analysisId: `a-${id}` });
const v0: ReportLike = { title: "Q3", blocks: [blk("a", "Awareness"), blk("b", "Satisfaction")] };
const db = () => { const d = new FakeDb(); Object.assign(d.tables, { analytics_report_revisions: [] }); return d; };
const rows = (d: FakeDb) => (d.tables.analytics_report_revisions as { revision: number; kind: string; summary: string; created_by: string | null; row_updated_at: string }[]);

test("the first save writes the state it found as the baseline, then itself; an unchanged save writes nothing more", async () => {
  const d = db();
  const v1 = { ...v0, blocks: [blk("a", "Awareness, prompted"), blk("b", "Satisfaction")] };
  const r = await recordSave(d as never, { surveyId: SURVEY, reportId: REPORT, userId: ANA, kind: "save", before: { name: "Q3", definition: v0, updatedAt: "2026-12-02T10:00:00.000Z" }, after: { name: "Q3", definition: v1, updatedAt: "2026-12-02T10:05:00.000Z" } });
  assert.equal(r.revision, 2);
  assert.equal(r.summary, "Edited chart “Awareness, prompted”.");
  assert.deepEqual(rows(d).map((x) => [x.revision, x.kind, x.created_by]), [[1, "baseline", null], [2, "save", ANA]]);
  const same = await recordSave(d as never, { surveyId: SURVEY, reportId: REPORT, userId: ANA, kind: "save", before: { name: "Q3", definition: v1, updatedAt: "2026-12-02T10:05:00.000Z" }, after: { name: "Q3", definition: v1, updatedAt: "2026-12-02T10:06:00.000Z" } });
  assert.equal(same.revision, null);
  assert.equal(rows(d).length, 2);
});

test("two people on one copy: the copy is found by its stamp and the edits merge; a stamp history never saw gives nothing", async () => {
  const d = db();
  const opened = "2026-12-02T10:00:00.000Z";
  /* Ana and Ben both open v0. Ana saves first. */
  const ana = { ...v0, blocks: [blk("a", "Awareness, prompted"), blk("b", "Satisfaction")] };
  await recordSave(d as never, { surveyId: SURVEY, reportId: REPORT, userId: ANA, kind: "save", before: { name: "Q3", definition: v0, updatedAt: opened }, after: { name: "Q3", definition: ana, updatedAt: "2026-12-02T10:05:00.000Z" } });
  /* Ben saves on the copy he opened: the route asks for that copy */
  const base = await revisionAt(d as never, REPORT, opened);
  assert.deepEqual(base, v0);
  const ben = { ...v0, blocks: [blk("a", "Awareness"), blk("b", "Satisfaction by region")] };
  const m = mergeReport(base!, ben, ana);
  assert.equal(m.clean, true);
  assert.deepEqual((m.merged.blocks ?? []).map((b) => b.title), ["Awareness, prompted", "Satisfaction by region"]);
  const rec = await recordSave(d as never, { surveyId: SURVEY, reportId: REPORT, userId: BEN, kind: "merge", before: { name: "Q3", definition: ana, updatedAt: "2026-12-02T10:05:00.000Z" }, after: { name: "Q3", definition: m.merged, updatedAt: "2026-12-02T10:07:00.000Z" } });
  assert.equal(rec.revision, 3);
  assert.equal(rows(d)[2].kind, "merge");
  assert.equal(rows(d)[2].summary, "Edited chart “Satisfaction by region”.", "the merge row says what it added to the saved copy");
  assert.equal(await revisionAt(d as never, REPORT, "2026-12-01T00:00:00.000Z"), null);
  assert.equal(await revisionAt(d as never, REPORT, "not a date"), null);
  assert.equal(await revisionAt(d as never, "another-report", opened), null);
});

test("a restore is a new revision that names the one brought back; old revisions past the limit are dropped", async () => {
  const d = db();
  const r = await recordSave(d as never, { surveyId: SURVEY, reportId: REPORT, userId: BEN, kind: "restore", restoredFrom: 1, before: { name: "Q3", definition: { ...v0, title: "Changed" }, updatedAt: "2026-12-02T11:00:00.000Z" }, after: { name: "Q3", definition: v0, updatedAt: "2026-12-02T11:01:00.000Z" } });
  assert.equal(r.summary, "Restored revision 1.");
  assert.equal(rows(d).at(-1)!.kind, "restore");
  /* fill past the limit */
  const t = d.tables.analytics_report_revisions as Record<string, unknown>[];
  for (let i = t.length + 1; i <= KEEP_REVISIONS; i++) t.push({ report_id: REPORT, survey_id: SURVEY, revision: i, kind: "save", row_updated_at: `x${i}` });
  await recordSave(d as never, { surveyId: SURVEY, reportId: REPORT, userId: ANA, kind: "save", before: { name: "Q3", definition: v0, updatedAt: "2026-12-02T11:01:00.000Z" }, after: { name: "Q3", definition: { ...v0, title: "Q3 final" }, updatedAt: "2026-12-02T11:02:00.000Z" } });
  assert.equal(rows(d).length, KEEP_REVISIONS);
  assert.equal(Math.min(...rows(d).map((x) => x.revision)), 2);
});

test("without migration 0121 the history is missing and the save is not an error", async () => {
  const d = new FakeDb();
  const r = await recordSave(d as never, { surveyId: SURVEY, reportId: REPORT, userId: ANA, kind: "save", before: { name: "Q3", definition: v0, updatedAt: "2026-12-02T10:00:00.000Z" }, after: { name: "Q3", definition: { ...v0, title: "New" }, updatedAt: "2026-12-02T10:05:00.000Z" } });
  assert.equal(r.revision, null);
  assert.equal(r.summary, "Changed the title.");
  assert.equal(await revisionAt(d as never, REPORT, "2026-12-02T10:00:00.000Z"), null);
  assert.ok(missing0121('relation "public.analytics_report_revisions" does not exist'));
  assert.ok(!missing0121("permission denied"));
});
