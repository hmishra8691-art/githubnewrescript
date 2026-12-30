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
  /* every clip is in the result: a summary line each, and the other clip's own trace table */
  const both = runAnalysis(D("reaction_timeline", ["V"]), ds);
  assert.deepEqual(table(both, "dial_clips").rows.map((x) => [x.clip, x.n, x.mean]), [["Clip 1", 2, 65], ["Clip 2", 2, 25]]);
  assert.deepEqual(table(both, "dial_trace_1").rows.map((x) => x.mean), [30, 20]);
  assert.match(both.insights.join(" "), /2 clips were rated: Clip 1 65, Clip 2 25\. The chart shows Clip 1/);
  assert.match(table(both, "dial_trace").title, /— Clip 1$/);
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
  /* Box's M on the same complete cases (reference: M 3.500, χ² 3.167, df 18) */
  const bx = table(r, "manova_box").rows[0];
  assert.deepEqual([bx.m, bx.chi2, bx.df, bx.verdict], [3.5, 3.167, "18", "No evidence that they differ"]);
  assert.ok(!r.warnings.some((w) => /covariance matrices/.test(w)), "nothing to warn about when they do not differ");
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

test("dial trace by group: one line per group on the same steps, and each group's mean over the clip", () => {
  const rows = [
    row(1, { g: 1, v: [{ t: 0, d: 50 }, { t: 1, d: 80 }] }), row(2, { g: 1, v: [{ t: 0, d: 50 }, { t: 1, d: 60 }] }),
    row(3, { g: 2, v: [{ t: 0, d: 50 }, { t: 1, d: 20 }] }), row(4, { g: 2, v: [{ t: 0, d: 40 }, { t: 1, d: 30 }] }),
    row(5, { g: 3, v: [] }),
  ];
  const ds = buildDataset(def, rows, { spec });
  const r = runAnalysis(D("reaction_timeline", ["V"], { by: "G" }), ds);
  assert.deepEqual(r.chart.series!.map((x) => [x.name, x.values]), [["A", [50, 70]], ["B", [45, 25]]]);
  const t = table(r, "dial_by");
  assert.deepEqual(t.columns.map((c) => c.label), ["Time", "A (n = 2)", "B (n = 2)"]);
  assert.deepEqual(t.rows.map((x) => [x.time, x.m_0, x.m_1]), [["0:00", 50, 45], ["0:01", 70, 25], ["Whole clip", 60, 35]]);
  assert.match(r.insights.join(" "), /A averaged 60 and B 35/);
  /* the trace for everyone is still there */
  assert.deepEqual(table(r, "dial_trace").rows.map((x) => x.mean), [47.5, 47.5]);
  /* …and, being flat, it names no highest or lowest moment */
  assert.deepEqual(table(r, "dial_summary").rows.map((x) => x.measure), ["Respondents with a trace", "Mean position (0–100)", "Highest and lowest moment"]);
  /* one group only: nothing to compare, and it says so */
  const one = runAnalysis(D("reaction_timeline", ["V"], { by: "G" }), buildDataset(def, rows.slice(0, 2), { spec }));
  assert.ok(one.warnings.some((w) => /Fewer than two groups of Cell have a recorded trace/.test(w)));
  assert.equal(one.chart.series!.length, 1);
});

test("the video's length stored on the clip ends the trace and the reaction timeline; without it the result says what it assumed", () => {
  const withLength = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def)), questions: def.questions.map((q) => (q.id === "v" ? { ...q, settings: { ...q.settings, videos: [{ url: "https://example.org/a.mp4", duration: 4 }] } } : q)) });
  const r = runAnalysis(D("reaction_timeline", ["V"]), buildDataset(withLength, dialRows, { spec }));
  assert.deepEqual(table(r, "dial_trace").rows.map((x) => x.time), ["0:00", "0:01", "0:02", "0:03"], "positions after the stored length are left out, and the trace ends there");
  assert.ok(!r.warnings.some((w) => /length is taken as/.test(w)));
  assert.ok(runAnalysis(D("reaction_timeline", ["V"]), buildDataset(def, dialRows, { spec })).warnings.some((w) => /length is taken as 0:06.*Store the clip's length on the question/.test(w)));
  /* the analysis option still wins over the stored length */
  assert.equal(table(runAnalysis(D("reaction_timeline", ["V"], { duration: 2 }), buildDataset(withLength, dialRows, { spec })), "dial_trace").rows.length, 2);
});

test("tree test: every item of the tree with who opened and chose it, and the most common paths", () => {
  /* only the question itself is offered as the thing to analyse: its path and place columns are text and categories */
  const dsT = buildDataset(def, treeRows, { spec });
  assert.deepEqual(dsT.variables.filter((x) => x.name.startsWith("T") && x.role === "complex").map((x) => x.name), ["T"]);
  assert.equal(dsT.byName.get("T_PATH")?.role, "text"); assert.equal(dsT.byName.get("T_CHOSEN")?.role, "categorical");
  const r = runAnalysis(D("tree_test", ["T"]), buildDataset(def, treeRows, { spec }));
  const items = Object.fromEntries(table(r, "tree_items").rows.map((x) => [String(x.item).trim(), [x.opened, x.stopped, x.n, x.right]]));
  /* Help: opened by 8 of the 10 (everyone but the one who chose Shop > Clothing and... counted by hand below) */
  assert.deepEqual(items.Returns, [60, 60, 6, "Yes"]);
  assert.deepEqual(items["Contact us"], [20, 20, 2, ""]);
  assert.deepEqual(items.Shop, [50, 0, 0, ""]);
  assert.deepEqual(items.Help, [90, 0, 0, ""], "nine of ten opened Help: all but the respondent who went Shop > Clothing");
  assert.deepEqual(items.About, [20, 0, 0, ""]);
  assert.match(String(table(r, "tree_items").rows[1].item), /^\u00a0+Clothing$/, "a second-level item is indented");
  const paths = table(r, "tree_paths").rows;
  assert.deepEqual([paths[0].path, paths[0].outcome, paths[0].n, paths[0].pct], ["Help → Returns ⇒ Returns", "Direct success", 3, 30]);
  assert.ok(paths.some((x) => x.path === "Shop → Help → About ⇒ gave up" && x.outcome === "Gave up" && x.n === 1));
  assert.match(table(r, "tree_paths").notes![0], /All 8 different paths/);
});

test("tree test: several tasks together — a line per task, the mean of the rates, tasks right per respondent", () => {
  const two = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def)), questions: [...def.questions, { id: "t2", code: "T2", variableName: "T2", type: "tree_test", variant: "experimental.tree_test", text: "Where would you look for <b>shoes</b>?", settings: { tree: TREE, treeTargets: ["1.2"] } }], flow: [{ type: "page", id: "p", questionIds: ["t", "t2", "v", "g", "y1", "y2", "y3"] }, { type: "end", id: "e", status: "complete" }] });
  /* T2: the first five find it directly, the next three go wrong, two give up; respondent 11 (stale on T) answers T2 */
  const second = (i: number) => (i <= 5 ? T(["1", "1.2"], "1.2", 3) : i <= 8 ? T(["2", "2.2"], "2.2", 9) : i <= 10 ? T(["3"], null, 15, { gaveUp: true }) : T(["1", "1.2"], "1.2", 4));
  const rows = treeRows.slice(0, 11).map((r, k) => ({ ...r, answers: { ...(r as { answers: Record<string, unknown> }).answers, t2: second(k + 1) } })) as never;
  const ds = buildDataset(two, rows, { spec });
  const r = runAnalysis(D("tree_test", ["T", "T2"]), ds);
  const tasks = table(r, "tree_tasks").rows;
  assert.deepEqual(tasks.map((x) => [String(x.task).slice(0, 2), x.n, x.success, x.direct, x.gaveUp]), [["T ", 10, 60, 60, 10], ["T2", 11, 54.5, 81.8, 18.2], ["Al", null, 57.3, 70.9, 14.1]]);
  assert.match(String(tasks[1].task), /^T2 — Where would you look for shoes\?$/, "markup is not shown in the task's text");
  /* the ten who answered both: respondents 1–5 got both, 6 got T only, 7–10 neither */
  assert.deepEqual(table(r, "tree_person").rows.map((x) => [x.right, x.n]), [["0", 4], ["1", 1], ["2", 5]]);
  assert.equal(table(r, "tree_person").base!.n, 10);
  assert.match(r.insights[0], /Across 2 tasks the success rate averaged 57\.3%: highest on T \(60%\), lowest on T2 \(54\.5%\)/);
  assert.deepEqual(r.chart.categories, ["T", "T2"]);
  assert.ok(table(r, "tree_summary_T") && table(r, "tree_paths_T2"), "each task keeps its own tables");
  assert.ok(r.warnings.some((w) => /^T: 1 answer\(s\) were given against an earlier version/.test(w)));
  /* a task nobody answered is named, and the rest still runs */
  const none = runAnalysis(D("tree_test", ["T", "T2"]), buildDataset(two, treeRows.slice(0, 10), { spec }));
  assert.ok(none.warnings.some((w) => /^T2: nobody in this selection has answered/.test(w)));
  assert.equal(table(none, "tree_tasks").rows.length, 2);
});

test("a planned MANOVA becomes the analysis that runs it: outcomes as variables, the plan's group as its grouping", async () => {
  const { testDefinition } = await import("../planBridge.js");
  const d = testDefinition({ id: "t1", method: "manova", variables: ["Y1", "Y2", "Y3"], groupBy: "G", priority: 1, tier: "essential", hypotheses: [], reason: "cells on three measures" } as never, spec, def);
  assert.equal(d.kind, "manova"); assert.deepEqual(d.variables, ["Y1", "Y2", "Y3"]); assert.equal(d.options!.by, "G");
  const r = runAnalysis(d, buildDataset(def, manovaRows, { spec }));
  assert.equal(table(r, "manova_tests").rows[1].value, 0.4719);
});

/* ---- Q-method: the two hand-written viewpoints of stats/qmethod.test.ts, as a Q-sort question's answers */
test("Q-method on a Q-sort question: viewpoints, statement scores with their piles, what sets them apart", () => {
  const A = [3, 2, 2, 1, 1, 1, 0, 0, 0, 0, -1, -1, -1, -2, -2, -3], B = [-3, -2, -1, 0, 1, 2, 0, -1, 3, 0, 2, -2, 1, 0, -1, 1];
  const swap = (s: number[], i: number, j: number) => { const o = [...s]; [o[i], o[j]] = [o[j], o[i]]; return o; };
  const people = [A, swap(A, 0, 1), swap(A, 3, 6), swap(swap(A, 10, 13), 1, 3), swap(A, 14, 15), swap(A, 6, 10), B, swap(B, 0, 1), swap(B, 8, 5), swap(swap(B, 2, 3), 9, 12), swap(B, 11, 14), swap(B, 4, 6)];
  const qdef = SurveyDefinition.parse({
    meta: { id: "s", code: "S", title: "S", version: "1.0" },
    questions: [{ id: "qs", code: "QS", variableName: "QS", type: "matrix_single", variant: "dragdrop.buckets", text: "Sort", settings: { bucketExact: true },
      rows: A.map((_, j) => ({ code: `s${j + 1}`, label: `Statement ${j + 1}` })), options: [-3, -2, -1, 0, 1, 2, 3].map((c) => ({ code: c, label: String(c), meta: { capacity: [1, 2, 3, 4, 3, 2, 1][c + 3] } })) }],
    flow: [{ type: "page", id: "p", questionIds: ["qs"] }, { type: "end", id: "e", status: "complete" }],
  });
  const rows = [...people.map((s, i) => row(i + 1, { qs: Object.fromEntries(s.map((x, j) => [`s${j + 1}`, x])) })), row(50, { qs: { s1: 3, s2: 2 } }), row(51, {})];
  const ds = buildDataset(qdef, rows, { spec });
  const r = runAnalysis(D("q_method", ["QS"]), ds);
  const f = table(r, "q_factors").rows;
  assert.deepEqual(f.map((x) => [x.factor, x.n]), [["Viewpoint 1", 6], ["Viewpoint 2", 6], ["Defining no viewpoint", 0]]);
  assert.equal(r.base.n, 12);
  assert.ok(r.warnings.some((w) => /1 respondent\(s\) did not place every statement/.test(w)));
  const st = table(r, "q_statements");
  assert.deepEqual(st.columns.map((c) => c.label), ["Statement", "Viewpoint 1 z", "Viewpoint 1 pile", "Viewpoint 2 z", "Viewpoint 2 pile", "Reading"]);
  /* one of the two viewpoints is A's order, the other B's: statement 1 sits at +3 on one and −3 on the other */
  assert.deepEqual([st.rows[0].a_0, st.rows[0].a_1].map(Number).sort((a, b) => a - b), [-3, 3]);
  assert.match(String(st.rows[0].note), /Distinguishes Viewpoint 1, Viewpoint 2/);
  assert.equal(st.rows[6].note, "Consensus");
  assert.equal(table(r, "q_loadings").rows.length, 12);
  assert.match(String(table(r, "q_loadings").rows[0].defines), /^Viewpoint [12]$/);
  assert.match(r.insights[0], /2 viewpoints are shared among the 12 sorts/);
  assert.equal(r.chart.series!.length, 2); assert.equal(r.chart.categories!.length, 16);
  /* asking for one viewpoint gives one; too few statements is refused in words */
  assert.equal(table(runAnalysis(D("q_method", ["QS"], { factors: 1 }), ds), "q_factors").rows.length, 2);
  assert.match(runAnalysis(D("q_method", ["Y1", "Y2"]), buildDataset(def, manovaRows, { spec })).warnings.join(" "), /at least five statements/);
});
