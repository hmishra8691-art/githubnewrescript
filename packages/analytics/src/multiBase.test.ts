import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDataset, runAnalysis, answeredCases, type AnalyticsRow } from "./index.js";
import { kdef } from "./analyses/knownFixture.js";

/* 10 respondents: 4 ticked Alpha (2 of them also Beta), 2 ticked Beta only, 3 were shown the question and ticked nothing, 1 was never asked */
const AWARE: (number[] | undefined)[] = [[1], [1], [1, 2], [1, 2], [2], [2], [], [], [], undefined];
const rows: AnalyticsRow[] = AWARE.map((aw, i) => ({
  id: `r${i}`, session_id: `s${i}`, respondent_code: `M${i}`, status: "complete", is_test: false, started_at: "2026-11-01T10:00:00Z", completed_at: "2026-11-01T10:10:00Z",
  answers: { q_gender: i % 2 ? 2 : 1, q_region: 1, ...(aw !== undefined ? { q_aware: aw } : {}) }, calculated: {}, embedded: {}, flags: [],
}));
const spec = { environment: "LIVE", dataset: "all" } as never;
const ds = () => buildDataset(kdef, rows, { spec });
const xt = (options: Record<string, unknown> = {}) => runAnalysis({ name: "x", kind: "crosstab", dataset: spec, variables: [], rows: ["AWARE"], columns: ["REGION"], measure: "pct_col", options: { minBase: 0, ...options } } as never, ds());
const cell = (r: ReturnType<typeof xt>, row: string) => (r.tables[0]!.rows as Record<string, unknown>[]).find((x) => x.row === row)!;

test("a multi-select is based on everyone shown the question, including those who ticked nothing", () => {
  const r = xt();
  assert.equal(r.tables[0]!.base!.n, 9, "9 were shown it; the one never asked is not in the base");
  assert.equal(cell(r, "Alpha").__total, 44.4);
  assert.equal(cell(r, "Beta").__total, 44.4);
  assert.equal(cell(r, "Alpha").__total__n, 4);
  assert.ok((r.tables[0]!.notes ?? []).some((n) => /everyone shown the question, including 3 respondents who ticked nothing/.test(n)));
});

test("the earlier base, those who ticked something, is an option and says who it leaves out", () => {
  const r = xt({ multiBase: "answered" });
  assert.equal(r.tables[0]!.base!.n, 6);
  assert.equal(cell(r, "Alpha").__total, 66.7);
  assert.ok((r.tables[0]!.notes ?? []).some((n) => /ticked at least one answer; 3 respondents shown the question who ticked nothing are left out/.test(n)));
});

test("a filtered table follows the same base rule", () => {
  const all = xt();
  const filtered = runAnalysis({ name: "x", kind: "crosstab", dataset: spec, variables: [], rows: ["AWARE"], columns: ["REGION"], measure: "pct_col", options: { minBase: 0 }, filter: { type: "rule", source: { kind: "question", ref: "REGION" }, operator: "eq", value: 1 } } as never, buildDataset(kdef, rows, { spec, filter: { type: "rule", source: { kind: "question", ref: "REGION" }, operator: "eq", value: 1 } as never }));
  assert.equal(filtered.tables[0]!.base!.n, all.tables[0]!.base!.n);
  assert.equal(cell(filtered, "Alpha").__total, cell(all, "Alpha").__total);
});

test("frequencies, the answered cases and the option flags use the same base", () => {
  const d = ds();
  const r = runAnalysis({ name: "d", kind: "descriptive", dataset: spec, variables: ["AWARE"], options: {} } as never, d);
  const t = r.tables.find((x) => /Brand awareness/.test(x.title))!;
  const row = (label: string) => (t.rows as Record<string, unknown>[]).find((x) => x.label === label)!;
  assert.equal(t.base!.n, 9);
  assert.equal(row("Alpha").validPct, 44.4);
  assert.equal(row("Alpha").pct, 40, "of all ten");
  assert.equal(row("Missing").count, 1, "only the respondent who was never asked");
  assert.deepEqual(answeredCases(d, ["AWARE"])!.filter(Boolean).length, 9);
  /* the 0/1 variable of one option already worked this way: 0 for shown-and-not-ticked, nothing for never asked */
  assert.deepEqual(d.cases.map((c) => c.vars.AWARE_1 ?? null), [1, 1, 1, 1, 0, 0, 0, 0, 0, null]);
});

test("a single-answer question is unchanged: no answer is still out of the base", () => {
  const r = runAnalysis({ name: "x", kind: "crosstab", dataset: spec, variables: [], rows: ["SAT"], columns: ["REGION"], measure: "pct_col", options: { minBase: 0 } } as never, ds());
  assert.equal(r.tables.length === 0 || (r.tables[0]!.base?.n ?? 0) === 0, true, "nobody answered SAT here");
});
