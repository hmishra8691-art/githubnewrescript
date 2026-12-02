import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDataset } from "../dataset.js";
import { runAnalysis } from "./index.js";
import { COLUMNAR, preAggregateStats } from "./crosstab.js";
import { categoricalColumn, numericColumn } from "../dataset.js";
import { def, synthRows, spec, D } from "./fixture.js";
import type { AnalysisDefinition } from "../types.js";

/*
 * M1 (2026-12-02): the crosstab's category cells are counted by a kernel over the dataset's column store, with the
 * counts of a whole layer kept as pre-aggregates. These run every table both ways — the kernel, and the per-case loop
 * it replaced — and require the same result, whole, apart from the timing the provenance records.
 */
const strip = (r: unknown) => JSON.parse(JSON.stringify(r, (k, v) => (k === "provenance" || k === "computedAt" || k === "computedMs" || k === "elapsedMs" || k === "ms" ? undefined : v)));
const both = (d: AnalysisDefinition, ds: ReturnType<typeof buildDataset>) => {
  COLUMNAR.on = false;
  const old = strip(runAnalysis(d, ds));
  COLUMNAR.on = true;
  const fresh = strip(runAnalysis(d, ds));
  const again = strip(runAnalysis(d, ds));
  return { old, fresh, again };
};

const shapes: [string, Partial<AnalysisDefinition>][] = [
  ["one row, one column", { rows: ["SAT"], columns: ["GENDER"] }],
  ["a banner of two", { rows: ["SAT"], columns: ["GENDER", "REGION"] }],
  ["counts", { rows: ["REGION"], columns: ["GENDER"], measure: "count" }],
  ["row %", { rows: ["REGION"], columns: ["GENDER"], measure: "pct_row" }],
  ["a multi-select as rows", { rows: ["AWARE"], columns: ["GENDER"] }],
  ["a multi-select as columns", { rows: ["SAT"], columns: ["AWARE"] }],
  ["multi by multi", { rows: ["CONSIDER"], columns: ["AWARE"] }],
  ["base: everyone", { rows: ["SAT"], columns: ["REGION"], options: { base: "all" } }],
  ["nets on rows and columns", { rows: ["SAT"], columns: ["REGION"], options: { nets: [{ variable: "SAT", label: "Top 2", codes: ["4", "5"] }, { variable: "REGION", label: "North+South", codes: ["1", "2"] }] } }],
  ["a net on a multi-select row", { rows: ["AWARE"], columns: ["GENDER"], options: { nets: [{ variable: "AWARE", label: "Alpha or Beta", codes: ["1", "2"] }] } }],
  ["banner layout, stacked rows", { rows: ["SAT", "REGION"], columns: ["GENDER"], options: { layout: "banner", stackRows: true } }],
  ["nested rows", { rows: ["REGION", "SAT"], columns: ["GENDER"], options: { nestRows: true } }],
  ["nested columns", { rows: ["SAT"], columns: ["GENDER", "REGION"], options: { nestCols: true } }],
  ["a layer", { rows: ["SAT"], columns: ["GENDER"], layers: ["REGION"] }],
  ["minimum base, hidden empty rows, sorted", { rows: ["SAT"], columns: ["REGION"], options: { minBase: 40, hideEmptyRows: true, sortRows: "desc" } }],
  ["significance against the total, no correction", { rows: ["SAT"], columns: ["REGION"], options: { sigVsTotal: true, correction: "none" } }],
  ["NPS rows", { rows: ["NPS"], columns: ["GENDER"] }],
  ["a mean (the loop keeps it)", { rows: ["SAT"], columns: ["GENDER"], measure: "mean" }],
  ["numeric rows (the loop keeps it)", { rows: ["AGE"], columns: ["REGION"] }],
];

test("unweighted: every table shape gives the same result with the kernel as with the loop, and again from the pre-aggregates", () => {
  const ds = buildDataset(def, synthRows(500, 7), { spec });
  for (const [name, extra] of shapes) {
    const { old, fresh, again } = both(D("crosstab", [], { name, ...extra }), ds);
    assert.deepEqual(fresh, old, name);
    assert.deepEqual(again, old, `${name}, second run`);
  }
});

test("weighted (rim weights): the same, to the last digit", () => {
  const ds = buildDataset(def, synthRows(500, 9), { spec, weighting: { rim: [{ variable: "GENDER", targets: { "1": 0.5, "2": 0.5 } }, { variable: "REGION", targets: { "1": 0.25, "2": 0.25, "3": 0.25, "4": 0.25 } }] } });
  assert.ok(ds.weighted);
  for (const [name, extra] of shapes) {
    const { old, fresh } = both(D("crosstab", [], { name, ...extra }), ds);
    assert.deepEqual(fresh, old, name);
  }
});

test("a filtered analysis has its own column store and pre-aggregates; the whole dataset's are untouched", () => {
  const ds = buildDataset(def, synthRows(400, 3), { spec });
  const d = D("crosstab", [], { rows: ["SAT"], columns: ["GENDER"] });
  const whole = strip(runAnalysis(d, ds));
  const filtered = { ...d, filter: { type: "rule", source: { kind: "question", ref: "q_region" }, operator: "eq", value: 1 } } as AnalysisDefinition;
  COLUMNAR.on = false; const oldF = strip(runAnalysis(filtered, ds)); COLUMNAR.on = true;
  assert.deepEqual(strip(runAnalysis(filtered, ds)), oldF);
  assert.deepEqual(strip(runAnalysis(d, ds)), whole);
});

test("the pre-aggregates are used: a repeated table counts nothing again", () => {
  const ds = buildDataset(def, synthRows(300, 5), { spec });
  const d = D("crosstab", [], { rows: ["SAT"], columns: ["GENDER", "REGION"] });
  runAnalysis(d, ds);
  const before = { ...preAggregateStats };
  runAnalysis(d, ds);
  assert.equal(preAggregateStats.misses, before.misses, "no new count");
  assert.ok(preAggregateStats.hits > before.hits);
});

test("the column helpers read the store and still hand out fresh arrays: a caller's change does not reach the next caller", () => {
  const ds = buildDataset(def, synthRows(50, 2), { spec });
  const a = categoricalColumn(ds, "AWARE");
  const want = JSON.stringify(a);
  (a as unknown[])[0] = "changed";
  if (Array.isArray(a[1])) (a[1] as string[]).push("x");
  assert.equal(JSON.stringify(categoricalColumn(ds, "AWARE")), want);
  const n = numericColumn(ds, "AGE");
  const wantN = JSON.stringify(n);
  n[0] = -1;
  assert.equal(JSON.stringify(numericColumn(ds, "AGE")), wantN);
  /* the values themselves are what the case objects hold */
  assert.deepEqual(numericColumn(ds, "AGE"), ds.cases.map((c) => { const v = c.vars.AGE; if (v == null || v === "") return null; const x = Number(v); return Number.isFinite(x) ? x : null; }));
});

test("a variable written to the cases before it is declared is not kept: the store never serves it stale", async () => {
  const { storedColumns } = await import("../columns.js");
  const ds = buildDataset(def, synthRows(40, 4), { spec });
  const before = storedColumns(ds);
  categoricalColumn(ds, "NOT_YET");          // read while undeclared: all no answer
  assert.equal(storedColumns(ds), before, "not kept");
  ds.cases.forEach((c, i) => { c.vars.NOT_YET = i % 2 ? "1" : "2"; });
  ds.byName.set("NOT_YET", { name: "NOT_YET", label: "Later", role: "categorical", categories: [{ code: "1", label: "One" }, { code: "2", label: "Two" }] } as never);
  assert.deepEqual(categoricalColumn(ds, "NOT_YET").slice(0, 2), ["2", "1"], "the values written are what is read");
});
