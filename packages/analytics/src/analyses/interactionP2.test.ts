import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { parseTree } from "@rescript/engine";
import { buildDataset, type AnalyticsRow } from "../dataset.js";
import { runAnalysis } from "./index.js";
import type { AnalysisDefinition } from "../types.js";

/* December 2026 audit, P2: the tree test, the dial trace and MANOVA, each on rows built from stored answers */

const spec = { environment: "LIVE" as const, dataset: "all" as const };
const D = (kind: AnalysisDefinition["kind"], variables: string[], options: Record<string, unknown> = {}): AnalysisDefinition => ({ name: kind, kind, dataset: spec, variables, options });
const row = (i: number, answers: Record<string, unknown>): AnalyticsRow => ({ session_id: `s${i}`, status: "complete", is_test: false, answers, calculated: {}, embedded: {}, flags: [] } as never);
const TREE = "Shop\n  Clothing\n  Shoes\nHelp\n  Returns\n  Contact us\nAbout";
const H = parseTree(TREE).hash;

const def = SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  questions: [
    { id: "t", code: "T", variableName: "T", type: "tree_test", variant: "experimental.tree_test", text: "Where would you send an item back?", settings: { tree: TREE, treeTargets: ["2.1"] } },
    { id: "v", code: "V", variableName: "V", type: "media_timeline", variant: "media.video_timeline", text: "Move the dial", settings: { timelineMode: "dial" } },
    { id: "g", code: "G", variableName: "G", type: "single_select", text: "Cell", options: [{ code: 1, label: "A" }, { code: 2, label: "B" }, { code: 3, label: "C" }, { code: 4, label: "D" }] },
    { id: "y1", code: "Y1", variableName: "Y1", type: "numeric", text: "Y1" },
    { id: "y2", code: "Y2", variableName: "Y2", type: "numeric", text: "Y2" },
    { id: "y3", code: "Y3", variableName: "Y3", type: "numeric", text: "Y3" },
  ],
  flow: [{ type: "page", id: "p", questionIds: ["t", "v", "g", "y1", "y2", "y3"] }, { type: "end", id: "e", status: "complete" }],
});
const T = (path: string[], chosen: string | null, t: number, extra: Record<string, unknown> = {}) => ({ h: H, path, chosen, t, ...extra });
const table = (r: ReturnType<typeof runAnalysis>, id: string) => r.tables.find((x) => x.id === id)!;

/* ---- tree test: 10 answers on the current tree, 1 on an earlier one, 1 not shown the question */
const treeRows = [
  row(1, { t: T(["2", "2.1"], "2.1", 4) }), row(2, { t: T(["2", "2.1"], "2.1", 6) }), row(3, { t: T(["2"], "2.1", 5) }), row(4, { t: T(["2", "2.1"], "2.1", 8) }),
  row(5, { t: T(["1", "1.2", "2", "2.1"], "2.1", 20) }), row(6, { t: T(["1", "2", "2.1"], "2.1", 16) }),
  row(7, { t: T(["2", "2.2"], "2.2", 7) }), row(8, { t: T(["1", "1.1"], "1.1", 9) }),
  row(9, { t: T(["1", "3", "2", "2.2"], "2.2", 30) }),
  row(10, { t: T(["1", "2", "3"], null, 40, { gaveUp: true }) }),
  row(11, { t: { h: "0badc0de", path: ["1"], chosen: "1.1", t: 3 } }),
  row(12, {}),
];

test("tree test: the five outcomes, success and directness with their intervals, and median times", () => {
  const ds = buildDataset(def, treeRows, { spec });
  const r = runAnalysis(D("tree_test", ["T"]), ds);
  assert.ok(r.tables.length > 1, JSON.stringify(r.warnings));
  const out = Object.fromEntries(table(r, "tree_outcomes").rows.map((x) => [x.outcome, [x.n, x.pct]]));
  assert.deepEqual(out, { "Direct success": [4, 40], "Indirect success": [2, 20], "Direct failure": [2, 20], "Indirect failure": [1, 10], "Gave up": [1, 10] });
  const sum = Object.fromEntries(table(r, "tree_summary").rows.map((x) => [String(x.measure).split(" — ")[0], x]));
  assert.equal(sum.Success.n, 6); assert.equal(sum.Success.pct, 60);
  /* Wilson's interval for 6 of 10: 31.3% to 83.2% */
  assert.equal(sum.Success.low, 31.3); assert.equal(sum.Success.high, 83.2);
  assert.equal(sum.Success.seconds, 7, "median of 4, 5, 6, 8, 16, 20");
  assert.equal(sum.Directness.n, 6, "four direct successes and two direct failures");
  assert.equal(sum["Gave up"].n, 1);
  assert.equal(sum.Everyone.seconds, 8.5);
  assert.equal(r.base.n, 10);
  assert.ok(r.warnings.some((w) => /1 answer\(s\) were given against an earlier version of the tree/.test(w)));
  assert.match(r.insights[0], /60% found a right place \(n = 10\); 40% went straight there, 10% gave up/);
});

test("tree test: where people started and where they ended, with the right ones marked", () => {
  const ds = buildDataset(def, treeRows, { spec });
  const r = runAnalysis(D("tree_test", ["T"]), ds);
  assert.deepEqual(table(r, "tree_first").rows.map((x) => [x.item, x.n, x.right]), [["Help", 5, "Yes"], ["Shop", 5, "No"]]);
  assert.deepEqual(table(r, "tree_destinations").rows.map((x) => [x.place, x.n, x.right]), [["Help > Returns", 6, "Yes"], ["Help > Contact us", 2, "No"], ["Shop > Clothing", 1, "No"]]);
  assert.deepEqual(r.chart.categories, ["Direct success", "Indirect success", "Direct failure", "Indirect failure", "Gave up"]);
  assert.ok(r.insights.some((s) => /most common wrong place was “Help > Contact us” \(20%\)/.test(s)));
});

test("tree test: with no right destination marked there is no success rate, only where people went; and it refuses other questions", () => {
  const open = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def)), questions: def.questions.map((q) => (q.id === "t" ? { ...q, settings: { ...q.settings, treeTargets: [] } } : q)) });
  const r = runAnalysis(D("tree_test", ["T"]), buildDataset(open, treeRows, { spec }));
  assert.equal(r.tables.find((x) => x.id === "tree_outcomes"), undefined);
  assert.ok(!table(r, "tree_summary").rows.some((x) => /Success/.test(String(x.measure))));
  assert.match(r.insights[0], /no right destination is marked/);
  assert.deepEqual(r.chart.categories, ["Help > Returns", "Help > Contact us", "Shop > Clothing"]);
  const ds = buildDataset(def, treeRows, { spec });
  assert.match(runAnalysis(D("tree_test", ["G"]), ds).warnings.join(" "), /needs a Tree Test question/);
  assert.match(runAnalysis(D("tree_test", ["T"]), buildDataset(def, [row(1, {}), row(2, { t: { h: "0badc0de", path: [], chosen: "1" } })], { spec })).warnings.join(" "), /All 1 answers were given against an earlier version/);
});

/* ---- dial: three respondents over 6 seconds, one with no trace (the video did not play), one flat */
const dialRows = [
  row(1, { v: [0, 1, 2, 3, 4, 5].map((t) => ({ t, d: [50, 60, 70, 80, 60, 40][t] })) }),
  row(2, { v: [0, 1, 2, 3, 4, 5].map((t) => ({ t, d: [50, 50, 60, 90, 50, 30][t] })) }),
  row(3, { v: [0, 1, 2, 3, 4, 5].map((t) => ({ t, d: 50 })) }),
  row(4, { v: [] }),
  row(5, {}),
];

test("dial trace: the mean position per second with its interval, the highest and lowest moments", () => {
  const ds = buildDataset(def, dialRows, { spec });
  assert.equal(ds.cases[0].vars.V_DIAL_N, 6); assert.equal(ds.cases[0].vars.V_DIAL_MEAN, 60);
  const r = runAnalysis(D("reaction_timeline", ["V"]), ds);
  const trace = table(r, "dial_trace");
  assert.deepEqual(trace.rows.map((x) => [x.time, x.n, x.mean]), [["0:00", 3, 50], ["0:01", 3, 53.3], ["0:02", 3, 60], ["0:03", 3, 73.3], ["0:04", 3, 53.3], ["0:05", 3, 40]]);
  /* second 3: 80, 90, 50 → mean 73.33, sd 20.82, t(2, .975) = 4.303 → ± 51.7, held inside 0–100 */
  assert.equal(trace.rows[3].sd, 20.8); assert.equal(trace.rows[3].low, 21.6); assert.equal(trace.rows[3].high, 100);
  assert.equal(trace.rows[0].low, 50, "no spread at the start: everyone begins at 50");
  assert.equal(r.base.n, 3);
  assert.match(r.insights[1], /highest at 0:03 \(73\.3\) and lowest at 0:05 \(40\)/);
  assert.ok(r.warnings.some((w) => /1 respondent\(s\) saw the question but have no dial position recorded/.test(w)));
  assert.ok(r.warnings.some((w) => /1 respondent\(s\) never moved the dial/.test(w)));
  assert.deepEqual(r.chart.series![0].values, [50, 53.3, 60, 73.3, 53.3, 40]);
  /* wider steps: a respondent counts once per step, with the mean of their own positions in it */
  const wide = runAnalysis(D("reaction_timeline", ["V"], { bin: 3 }), ds);
  assert.deepEqual(table(wide, "dial_trace").rows.map((x) => [x.time, x.n, x.mean]), [["0:00", 3, 54.4], ["0:03", 3, 55.6]]);
});

test("dial trace: another clip is its own trace, and nobody traced is refused in words", () => {
  const two = [row(1, { v: [{ t: 0, d: 50 }, { t: 1, d: 70 }, { t: 0, d: 20, v: 1 }, { t: 1, d: 10, v: 1 }] }), row(2, { v: [{ t: 0, d: 50 }, { t: 1, d: 90 }, { t: 0, d: 40, v: 1 }, { t: 1, d: 30, v: 1 }] })];
  const ds = buildDataset(def, two, { spec });
  assert.deepEqual(table(runAnalysis(D("reaction_timeline", ["V"]), ds), "dial_trace").rows.map((x) => x.mean), [50, 80]);
  assert.deepEqual(table(runAnalysis(D("reaction_timeline", ["V"], { clip: 1 }), ds), "dial_trace").rows.map((x) => x.mean), [30, 20]);
  assert.ok(runAnalysis(D("reaction_timeline", ["V"]), ds).warnings.some((w) => /This is clip 1\. 2 respondent\(s\) also have positions on another clip/.test(w)));
  assert.match(runAnalysis(D("reaction_timeline", ["V"]), buildDataset(def, [row(1, { v: [] })], { spec })).warnings.join(" "), /has a dial position recorded — the video did not play/);
});

/* ---- MANOVA: the reference data of stats/manova.test.ts, as survey answers */
const manovaRows = Array.from({ length: 61 }, (_, i) => {
  const k = i % 4;
  const y1 = k * 0.8 + Math.sin(i * 1.3) * 2;
  return row(i, { g: k + 1, y1, y2: -0.5 * k + Math.cos(i * 0.7) * 1.5 + 0.3 * y1, y3: Math.sin(i * 2.1) + 0.05 * (i % 7) });
});

test("MANOVA: the four multivariate tests, the per-outcome follow-up at the corrected level, the group means", () => {
  const ds = buildDataset(def, [...manovaRows, row(100, { g: 1, y1: 1 }), row(101, { y1: 1, y2: 2, y3: 3 })], { spec });
  const r = runAnalysis(D("manova", ["Y1", "Y2", "Y3"], { by: "G" }), ds);
  assert.ok(r.tables.length > 1, JSON.stringify(r.warnings));
  const m = table(r, "manova_tests").rows;
  assert.deepEqual(m.map((x) => [x.test, x.value, x.f, x.df]), [["Wilks' lambda", 0.5287, 4.457, "9, 134"], ["Pillai's trace", 0.4719, 3.547, "9, 171"], ["Hotelling–Lawley trace", 0.8901, 5.307, "9, 161"], ["Roy's largest root", 0.8887, 16.885, "3, 57"]]);
  assert.match(String(m[1].p), /^<? ?0?\.00[01]|<\.001|< ?0\.001/);
  assert.equal(r.base.n, 61);
  assert.ok(r.warnings.some((w) => /2 respondent\(s\) are missing the group or at least one outcome/.test(w)));
  const f = table(r, "manova_followup");
  assert.equal(f.rows.length, 3);
  assert.match(f.columns[5].label, /0\.0167/);
  assert.deepEqual(table(r, "manova_means").rows.map((x) => x.n), [16, 15, 15, 15]);
  assert.match(r.insights[0], /Taken together, the 3 outcomes differ significantly between the 4 groups of Cell \(Pillai's trace = 0\.472, F\(9, 171\) = 3\.55/);
  assert.match(r.insights[1], /^On its own, only Y1 differs between the groups at the corrected level \(η² = 0\.351\)\.$/);
  assert.deepEqual(r.chart.categories, ["Y1", "Y2", "Y3"]);
  assert.equal(r.chart.series!.length, 4);
});

test("MANOVA says what it needs instead of running", () => {
  const ds = buildDataset(def, manovaRows, { spec });
  const why = (d: AnalysisDefinition) => runAnalysis(d, ds).warnings.join(" ");
  assert.match(why(D("manova", ["Y1"], { by: "G" })), /at least two outcomes/);
  assert.match(why(D("manova", ["Y1", "Y2"])), /Choose the grouping variable/);
  assert.match(why(D("manova", ["Y1", "Y2", "G"], { by: "G" })), /cannot also be an outcome/);
  const dep = buildDataset(def, manovaRows.map((x) => ({ ...x, answers: { ...(x as { answers: Record<string, number> }).answers, y3: (x as { answers: Record<string, number> }).answers.y1 * 2 } })) as never, { spec });
  assert.match(runAnalysis(D("manova", ["Y1", "Y2", "Y3"], { by: "G" }), dep).warnings.join(" "), /linear combinations of each other/);
});
