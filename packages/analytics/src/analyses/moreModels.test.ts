import { test } from "node:test";
import assert from "node:assert/strict";
import { synthDataset, D } from "./fixture.js";
import { runAnalysis } from "./index.js";
import { ANALYSIS_KINDS } from "../types.js";
import { analysisReadiness } from "../planCheck.js";
import { categoricalColumn, categoriesOf } from "../dataset.js";
import { correspondence } from "../stats/correspondence.js";

/** M7: the three new models as analyses, on the fixture (women more satisfied; a modest country lift; Service unrelated). */
const ds = synthDataset(400);
const table = (r: ReturnType<typeof runAnalysis>, id: string) => r.tables.find((t) => t.id === id)!;

test("ordinal regression: a rating outcome, odds ratios, cut points, the per-cut check", () => {
  const r = runAnalysis(D("regression", ["SAT", "GENDER", "ITEMS_c"], { options: { model: "ordinal" } }), ds);
  assert.equal(r.error, undefined, r.warnings.join(" "));
  assert.deepEqual(r.tables.map((t) => t.id), ["fit", "coef", "thresholds", "parallel"]);
  const g = table(r, "coef").rows.find((x) => /Gender/.test(String(x.term)))!;
  assert.ok(Number(g.or) > 3, `women's odds of a higher rating: ${g.or}`);
  assert.match(String(g.p), /001/);
  const s = table(r, "coef").rows.find((x) => /Service/.test(String(x.term)))!;
  assert.ok(Math.abs(Number(s.or) - 1) < 0.35, `service is unrelated: ${s.or}`);
  /* nobody in the fixture answered 1: the empty level is left out and said */
  assert.equal(table(r, "thresholds").rows.length, 3);
  assert.match(r.warnings.join(" "), /Nobody answered “1”: the model is over the 4 levels that were used/);
  assert.match(r.insights[0]!, /Ordinal \(proportional-odds\) model of Overall satisfaction over 4 levels with answers/);
  assert.equal(r.tests[0]!.test, "lr_model");
  assert.ok(r.chart.series![0]!.ci!.every((c) => c && c[0] < c[1]));
});

test("ordinal regression refuses a number as the outcome, and warns on a choice that is not marked as a scale", () => {
  const num = runAnalysis(D("regression", ["AGE", "GENDER"], { options: { model: "ordinal" } }), ds);
  assert.match(num.error!.message, /needs an ordered outcome.*use linear regression/);
  const two = runAnalysis(D("regression", ["GENDER", "AGE"], { options: { model: "ordinal" } }), ds);
  assert.match(two.warnings.join(" "), /only two levels.*logistic/);
});

test("correspondence map: two single-choice variables — the result is the statistic on their crosstab, drawn on equal axes", () => {
  const r = runAnalysis(D("correspondence", ["COUNTRY", "SAT"]), ds);
  assert.equal(r.error, undefined, r.warnings.join(" "));
  const rc = categoriesOf(ds, "COUNTRY"), cc = categoriesOf(ds, "SAT");
  const a = categoricalColumn(ds, "COUNTRY"), b = categoricalColumn(ds, "SAT");
  const t = rc.map((x) => cc.map((y) => a.filter((v, i) => v === x.code && b[i] === y.code).length));
  const direct = correspondence(t, rc.map((c) => c.label), cc.map((c) => c.label));
  assert.ok(!("error" in direct));
  assert.equal(table(r, "dimensions").rows[0]!.inertia, Math.round(direct.dimensions[0]!.inertia * 1e4) / 1e4);
  assert.equal(r.chart.points!.length, direct.rows.length + direct.columns.length);
  assert.equal(r.chart.equalAxes, true);
  assert.deepEqual([...new Set(r.chart.points!.map((p) => p.group))], ["Country", "Overall satisfaction"]);
  assert.equal(r.tests[0]!.df, (direct.rows.length - 1) * (direct.columns.length - 1));
  assert.match(r.insights.join(" "), /Read distances among the row points and among the column points/);
  assert.equal(r.base.n, 400);
});

test("correspondence map: a multiple-choice variable counts each option chosen, says so, and gives no independence test", () => {
  const r = runAnalysis(D("correspondence", ["REGION", "AWARE"]), ds);
  assert.equal(r.error, undefined, r.warnings.join(" "));
  assert.match(r.warnings.join(" "), /counted once for each option chosen/);
  assert.equal(r.tests.length, 0);
  const counts = table(r, "counts").rows.reduce((s, row) => s + Number(row.c0) + Number(row.c1) + Number(row.c2), 0);
  assert.ok(counts > 400, "more answers than respondents");
  assert.match(runAnalysis(D("correspondence", ["REGION", "AGE"]), ds).error!.message, /table of counts.*numeric/);
  assert.match(runAnalysis(D("correspondence", ["REGION"]), ds).error!.message, /two variables/);
});

test("segmentation tree: satisfaction splits first on gender; the segments partition the sample; what it is not is said", () => {
  const r = runAnalysis(D("tree", ["SAT", "REGION", "GENDER", "AGE", "COUNTRY"]), ds);
  assert.equal(r.error, undefined, r.warnings.join(" "));
  const splits = table(r, "splits").rows;
  assert.equal(splits[0]!.at, "Everyone"); assert.equal(splits[0]!.by, "Gender");
  const seg = table(r, "segments").rows;
  assert.equal(seg.at(-1)!.segment, "All");
  assert.equal(seg.slice(0, -1).reduce((s, x) => s + Number(x.n), 0), 400);
  assert.ok(String(seg[0]!.segment).includes("Female") && String(seg.at(-2)!.segment).includes("Male"), "ordered highest to lowest");
  assert.ok(Number(seg[0]!.index) > 100 && Number(seg.at(-2)!.index) < 100);
  assert.match(r.warnings.join(" "), /describes this sample: it was not pruned or checked on respondents held back/);
  assert.ok(r.chart.tree![0]!.children!.length >= 2);
  assert.match(r.tests[0]!.note!, /First split \(Gender\)/);
});

test("segmentation tree: a rating split on its answers, a numeric predictor in bands, and no tree when nothing separates", () => {
  const cat = runAnalysis(D("tree", ["SAT", "GENDER", "AGE"], { options: { outcome: "category", target: "5" } }), ds);
  assert.equal(cat.error, undefined);
  assert.match(table(cat, "segments").columns[3]!.label, /% 5/);
  const none = runAnalysis(D("tree", ["P_CHEAP", "REGION", "AGE"]), ds);
  assert.match(none.warnings.join(" "), /there is no tree/);
  assert.equal(table(none, "segments").rows.length, 2, "everyone, and the total");
  const bad = runAnalysis(D("tree", ["SAT", "TEXT"]), ds);
  assert.match(bad.error!.message, /None of the variables can be split on/);
  assert.match(runAnalysis(D("tree", ["SAT"]), ds).error!.message, /an outcome followed by at least one variable/);
});

test("the new kinds are listed, and a definition without variables is not ready", () => {
  for (const k of ["correspondence", "tree"] as const) {
    assert.ok(ANALYSIS_KINDS.some((x) => x.kind === k));
    assert.equal(analysisReadiness(D(k, [])).ready, false);
  }
});
