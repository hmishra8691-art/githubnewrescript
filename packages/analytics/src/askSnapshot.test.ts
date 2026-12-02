import { test } from "node:test";
import assert from "node:assert/strict";
import { runAnalysis } from "./analyses/index.js";
import { kds } from "./analyses/knownFixture.js";
import { askSnapshot, askTokens, blockTitles } from "./askSnapshot.js";
import { restrictToRule, type FrozenAnswers } from "./viewerAccess.js";
import { filterDataset } from "./dataset.js";
import type { AnalysisResult } from "./types.js";

const D = { environment: "LIVE" as const, dataset: "all" as const };
const ds = kds();
const run = (d = ds) => ({
  sat: runAnalysis({ name: "Satisfaction by gender", kind: "crosstab", dataset: D, variables: ["SAT", "GENDER"], rows: ["SAT"], columns: ["GENDER"], measure: "pct_col" } as never, d),
  region: runAnalysis({ name: "Region", kind: "crosstab", dataset: D, variables: ["REGION", "GENDER"], rows: ["REGION"], columns: ["GENDER"], measure: "pct_col" } as never, d),
}) as Record<string, AnalysisResult>;
const all = run();
const view: FrozenAnswers = { results: all, filters: [], filterResults: null, drill: null };

/* every number in a result's first table, its bases and its tests: what an answer may quote */
const held = (r: AnalysisResult) => new Set<number>([r.base.n, ...Object.values(r.tables[0].columnBases ?? {}), ...r.tables[0].rows.flatMap((row) => Object.values(row).filter((v): v is number => typeof v === "number"))]);

test("tokens: stop words dropped, plurals and endings folded", () => {
  assert.deepEqual(askTokens("How many respondents are satisfied in the regions?"), ["satisfi", "region"]);
  assert.deepEqual(askTokens("  ?? "), []);
});

test("the analysis is found from its name, and the answer carries the table, chart, base and test", () => {
  const a = askSnapshot("How satisfied are people overall?", view);
  assert.equal(a.status, "answered");
  assert.equal(a.resultId, "sat");
  assert.equal(a.table!.title, all.sat.tables[0].title);
  assert.deepEqual(a.chart, all.sat.chart);
  assert.equal(a.base!.n, all.sat.base.n);
  assert.match(a.answer, /Base: n = 11 \(All respondents\)\./);
  assert.match(a.tests![0].sentence, /^Chi-square test .*: p = 0\.812, not significant at 5%\.$/);
  assert.match(a.answer, /Highest: /);
  const ok = held(all.sat);
  for (const x of a.numbers) assert.ok(ok.has(x), `${x} is not in the snapshot`);
});

test("a column and a row named in the question are the ones read", () => {
  const a = askSnapshot("satisfaction among female, don't know", view);
  const row = all.sat.tables[0].rows.find((r) => r.row === "Don't know")!;
  assert.match(a.answer, new RegExp(`Don't know: ${row["2"]}% among Female\\.`));
  assert.ok(a.notes.some((n) => /Base for Female: n = 5\./.test(n)));
});

test("a question the report does not cover is refused, with what it does cover; nothing is computed", () => {
  const a = askSnapshot("What is the average income by education?", view);
  assert.equal(a.status, "not_in_report");
  assert.match(a.answer, /does not show that.*cannot run new cuts.*It covers: /);
  assert.deepEqual(a.covers!.sort(), ["Region", "Satisfaction by gender"]);
  assert.equal(a.table, undefined);
  assert.deepEqual(a.numbers, []);
  assert.equal(askSnapshot("   ", view).status, "empty_question");
});

test("a viewer filter or a drill value named in the question answers from that frozen variant", () => {
  const north = run(filterDataset(ds, { type: "rule", source: { kind: "question", ref: "REGION" }, operator: "eq", value: 1 } as never));
  const withParts: FrozenAnswers = { results: all, filters: [{ id: "f1", name: "North stores" }], filterResults: { f1: north }, drill: { label: "Gender", values: [{ value: 1, label: "Male" }], results: { "1": north } } };
  const a = askSnapshot("satisfaction in north stores", withParts);
  assert.equal(a.scope, "North stores");
  assert.equal(a.base!.n, north.sat.base.n);
  assert.notEqual(a.base!.n, all.sat.base.n);
  assert.match(a.answer, /^Satisfaction by gender \(North stores\)\./);
  const d = askSnapshot("region for male", withParts);
  assert.equal(d.scope, "Gender: Male");
  assert.equal(d.resultId, "region");
});

test("a restricted viewer can only be answered from their own segment", () => {
  const north = run(filterDataset(ds, { type: "rule", source: { kind: "question", ref: "REGION" }, operator: "eq", value: 1 } as never));
  const south = run(filterDataset(ds, { type: "rule", source: { kind: "question", ref: "REGION" }, operator: "eq", value: 2 } as never));
  const frozen: FrozenAnswers = { results: all, filters: [{ id: "n", name: "North stores" }, { id: "s", name: "South stores" }], filterResults: { n: north, s: south }, drill: null };
  const got = restrictToRule(frozen, { id: "r", emails: ["a@b.co"], domains: [], sees: { kind: "filter", filterId: "n" } } as never);
  assert.ok("view" in got);
  const mine = (got as { view: FrozenAnswers }).view;
  const a = askSnapshot("satisfaction in south stores", mine);
  assert.equal(a.scope, null, "the other segment is not in the payload, so it cannot be named");
  assert.equal(a.base!.n, north.sat.base.n);
  assert.notEqual(north.sat.base.n, south.sat.base.n);
  assert.deepEqual(a.table, north.sat.tables[0]);
  assert.ok(!JSON.stringify(mine).includes("South stores"));
});

test("block titles are the words matched first; an errored analysis is never an answer", () => {
  const titles = blockTitles({ blocks: [{ type: "chart", title: "Happiness with the brand", analysisId: "sat" }], widgets: [{ title: "Where they live", analysisId: "region" }] });
  assert.deepEqual(titles, { sat: "Happiness with the brand", region: "Where they live" });
  assert.equal(askSnapshot("happiness", view, { titles }).resultId, "sat");
  assert.equal(askSnapshot("where do they live", view, { titles }).title, "Where they live");
  const broken = { ...view, results: { sat: { ...all.sat, error: { code: "no_data", message: "x" } } as AnalysisResult } };
  assert.equal(askSnapshot("satisfaction", broken).status, "not_in_report");
});
