import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { buildDataset, type AnalyticsRow } from "../dataset.js";
import { runAnalysis } from "./index.js";
import { caseClicks, cutTree, linkFromDistances } from "./interaction.js";
import type { AnalysisDefinition } from "../types.js";

const spec = { environment: "LIVE" as const, dataset: "all" as const };
const D = (kind: AnalysisDefinition["kind"], variables: string[], options?: Record<string, unknown>): AnalysisDefinition => ({ name: kind, kind, dataset: spec, variables, options });
const row = (i: number, answers: Record<string, unknown>): AnalyticsRow => ({ session_id: `s${i}`, status: "complete", is_test: false, answers, calculated: {}, embedded: {}, flags: [] } as never);

const def = SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  questions: [
    { id: "g", code: "G", variableName: "G", type: "single_select", text: "Gender", options: [{ code: 1, label: "Men" }, { code: 2, label: "Women" }] },
    { id: "h", code: "H", variableName: "H", type: "hotspot", variant: "hotspot.click", text: "Click what you notice first",
      settings: { imageUrl: "https://example.org/ad.png", maxSelections: 3, areas: [
        { code: "header", label: "Header", x: 0, y: 0, w: 100, h: 20 },
        { code: "logo", label: "Logo", x: 5, y: 5, w: 10, h: 10 },
        { code: "cta", label: "Buy button", x: 60, y: 70, w: 30, h: 15 },
      ] } },
    { id: "v", code: "V", variableName: "V", type: "media_timeline", variant: "media.video_timeline", text: "React",
      options: [{ code: "like", label: "Like" }, { code: "dislike", label: "Dislike" }] },
    { id: "c", code: "C", variableName: "C", type: "matrix_single", variant: "card.sortable", text: "Sort",
      rows: [{ code: "a", label: "Apples" }, { code: "b", label: "Bananas" }, { code: "k", label: "Kale" }, { code: "s", label: "Spinach" }],
      options: [{ code: 1, label: "Fruit" }, { code: 2, label: "Vegetables" }] },
    { id: "p", code: "P", variableName: "P", type: "hotspot", variant: "hotspot.click", text: "No areas", settings: { maxSelections: 1 } },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["g", "h", "v", "c", "p"] }, { type: "end", id: "e1", status: "complete" }],
});

/* ten respondents; the clicks, reactions and sorts are written out so every expected number can be counted by hand */
const rows: AnalyticsRow[] = [
  row(1, { g: 1, h: [{ x: 10, y: 10 }], v: [{ t: 2, code: "like" }, { t: 3, code: "like" }], c: { a: 1, b: 1, k: 2, s: 2 }, p: [{ x: 50, y: 50 }] }),
  row(2, { g: 1, h: [{ x: 10, y: 10 }, { x: 70, y: 75 }], v: [{ t: 2, code: "like" }], c: { a: 1, b: 1, k: 2, s: 2 }, p: [{ x: 52, y: 51 }] }),
  row(3, { g: 1, h: [{ x: 50, y: 10 }], v: [{ t: 12, code: "dislike" }], c: { a: 1, b: 1, k: 2, s: 2 } }),
  row(4, { g: 1, h: [{ x: 50, y: 50 }], v: [], c: { a: 1, b: 2, k: 2, s: 2 } }),
  row(5, { g: 1, h: [{ x: 70, y: 75 }, { x: 72, y: 76 }, { x: 10, y: 10 }], v: [{ t: 2, code: "like" }, { t: 13, code: "dislike" }], c: { a: 1, b: 1, k: 1, s: 2 } }),
  row(6, { g: 2, h: [{ x: 70, y: 75 }], v: [{ t: 12, code: "dislike" }, { t: 99, code: "like" }], c: { a: 1, b: 1, k: 2, s: 2 } }),
  row(7, { g: 2, h: [{ x: 70, y: 75 }], v: [{ t: 1, code: "gone" }], c: { a: 1, b: 1, k: 2, s: 2 } }),
  row(8, { g: 2, h: [{ x: 65, y: 72 }], v: [{ t: 2, code: "like" }], c: { a: 1, b: 1, k: 2 } }),
  row(9, { g: 2, h: [{ x: 61, y: 71 }], v: [{ t: 2, code: "like" }], c: { a: 2, b: 1, k: 2, s: 2 } }),
  row(10, { g: 2, v: [{ t: 3, code: "like" }] }),
];
const ds = buildDataset(def, rows, { spec });
const table = (r: ReturnType<typeof runAnalysis>, id: string) => r.tables.find((t) => t.id === id)!;

test("the area flags and the first-click area are ordinary variables in the dataset", () => {
  assert.equal(ds.byName.get("H_A_cta")?.role, "categorical");
  assert.equal(ds.byName.get("H_FIRST")?.role, "categorical");
  assert.equal(ds.byName.get("H_1_X")?.role, "complex", "raw coordinates stay out of general analyses");
  assert.equal(ds.byName.get("V_N")?.role, "numeric", "a reaction count is a number");
  assert.equal(ds.byName.get("H")?.role, "complex", "the question itself is the click map's variable");
  assert.deepEqual(ds.cases.map((c) => c.vars.H_A_cta), [0, 1, 0, 0, 1, 1, 1, 1, 1, undefined]);
  assert.deepEqual(ds.cases.map((c) => c.vars.H_FIRST), ["logo", "logo", "header", "outside", "cta", "cta", "cta", "cta", "cta", undefined]);
});

test("a crosstab of an area flag by gender works with no new statistics", () => {
  const r = runAnalysis({ ...D("crosstab", []), rows: ["H_A_cta"], columns: ["G"], measure: "pct_col" } as never, ds);
  assert.equal(r.error, undefined, r.error?.message);
  assert.ok(r.tables.length > 0);
  const rowsOf = r.tables[0].rows;
  const clicked = rowsOf.find((x) => x.row === "1" || x.row === "Clicked");
  assert.ok(clicked, `the table has a Clicked row: ${JSON.stringify(rowsOf.map((x) => x.row))}`);
  // men: 2 of the 5 who answered clicked the button (respondents 2 and 5); women: all 4 who answered
  assert.equal(clicked!["1"], 40); assert.equal(clicked!["2"], 100);
});

test("click map: respondents, clicks, share of clicks and first clicks per area", () => {
  const r = runAnalysis(D("click_map", ["H"]), ds);
  assert.equal(r.error, undefined, r.error?.message);
  const t = table(r, "click_areas");
  assert.equal(t.base?.n, 9, "nine respondents clicked; the tenth did not answer");
  const by = Object.fromEntries(t.rows.map((x) => [x.area, x]));
  // twelve clicks in all. logo: respondents 1, 2, 5 → 3 of 9; clicks 3 of 12; first click for 1 and 2
  assert.deepEqual(by["Logo"], { area: "Logo", n: 3, pct: 33.3, clicks: 3, clickShare: 25, first: 22.2 });
  // buy button: respondents 2, 5, 6, 7, 8, 9 → 6 of 9; clicks 2:1, 5:2, 6–9: 4 = 7; first clicks 5, 6, 7, 8, 9
  assert.deepEqual(by["Buy button"], { area: "Buy button", n: 6, pct: 66.7, clicks: 7, clickShare: 58.3, first: 55.6 });
  assert.deepEqual(by["Header"], { area: "Header", n: 1, pct: 11.1, clicks: 1, clickShare: 8.3, first: 11.1 });
  assert.deepEqual(by["Outside every area"], { area: "Outside every area", n: 1, pct: 11.1, clicks: 1, clickShare: 8.3, first: 11.1 });
  assert.equal(t.rows.reduce((s, x) => s + (x.clicks as number), 0), 12);
  const cm = r.chart.clickmap!;
  assert.equal(cm.clicks, 12); assert.equal(cm.respondents, 9); assert.equal(cm.points.length, 12);
  assert.equal(cm.points.filter((p) => p.first).length, 9, "one first click per respondent");
  assert.equal(cm.grid.flat().reduce((a, b) => a + b, 0), 12, "the density grid counts every click");
  assert.equal(cm.imageUrl, "https://example.org/ad.png");
  assert.equal(cm.areas.find((a) => a.code === "cta")!.pct, 66.7);
  assert.equal(r.recommendedCharts[0], "click_map");
  assert.match(r.insights[0], /Buy button.*66\.7%/);
});

test("click map without areas: the picture and the grid, no table, and it says how to get one", () => {
  const r = runAnalysis(D("click_map", ["P"], { grid: 10 }), ds);
  assert.equal(r.error, undefined);
  assert.equal(r.tables.length, 0);
  assert.equal(r.chart.clickmap!.clicks, 2);
  assert.equal(r.chart.clickmap!.grid.length, 10);
  assert.equal(r.chart.clickmap!.grid[5][5], 2);
  assert.match(r.insights.join(" "), /Draw areas of interest/);
});

test("click map refuses a question that is not a click question, and an empty selection", () => {
  assert.equal(runAnalysis(D("click_map", ["G"]), ds).error?.code, "not_computable");
  const none = buildDataset(def, [row(1, { g: 1 })], { spec });
  assert.match(runAnalysis(D("click_map", ["H"]), none).error!.message, /Nobody in this selection has clicked/);
});

test("clicks are read back in order, and a point off the image is ignored", () => {
  assert.deepEqual(caseClicks({ Q_1_X: 10, Q_1_Y: 20, Q_2_X: 130, Q_2_Y: 5, Q_3_X: "40", Q_3_Y: "50" }, "Q"), [{ x: 10, y: 20 }, { x: 40, y: 50 }]);
  assert.deepEqual(caseClicks({}, "Q"), []);
});

test("reaction timeline: reactions per step, respondents counted once per step, peaks, and what was left out", () => {
  const r = runAnalysis(D("reaction_timeline", ["V"], { duration: 20, bin: 5 }), ds);
  assert.equal(r.error, undefined, r.error?.message);
  assert.equal(r.base.n, 10, "all ten answered, including the one who never reacted");
  const t = table(r, "reaction_timeline");
  assert.deepEqual(t.rows.map((x) => x.time), ["0:00–0:05", "0:05–0:10", "0:10–0:15", "0:15–0:20"]);
  // likes in 0–5 s: respondents 1 (twice), 2, 5, 8, 9, 10 → 6 respondents, 7 taps
  assert.equal(t.rows[0].p_0, 60); assert.equal(t.rows[0].n_0, 7);
  // dislikes in 10–15 s: respondents 3, 5, 6 → 3 respondents
  assert.equal(t.rows[2].p_1, 30); assert.equal(t.rows[2].n_1, 3);
  assert.equal(t.rows[0].any, 60);
  const peaks = table(r, "reaction_peaks").rows;
  assert.deepEqual(peaks[0], { reaction: "Like", total: 7, peak: "0:00–0:05", peakPct: 60 });
  assert.deepEqual(peaks[1], { reaction: "Dislike", total: 3, peak: "0:10–0:15", peakPct: 30 });
  assert.deepEqual(r.chart.series!.map((s) => s.values), [[60, 0, 0, 0], [0, 0, 30, 0]]);
  assert.ok(r.warnings.some((w) => /1 reaction\(s\) timed after the end/.test(w)), "the tap at 99 s on a 20 s video");
  assert.ok(r.warnings.some((w) => /1 reaction\(s\) carry a code the question no longer has/.test(w)));
  assert.match(r.insights[0], /0:00–0:05.*60%.*Like/);
  assert.match(r.insights[1], /8 of 10 respondents reacted at least once/);
});

test("reaction timeline with no length given takes the latest reaction and says so", () => {
  const r = runAnalysis(D("reaction_timeline", ["V"]), ds);
  assert.equal(r.error, undefined);
  assert.ok(r.warnings.some((w) => /length is taken as 1:39/.test(w)));
  assert.equal(runAnalysis(D("reaction_timeline", ["H"]), ds).error?.code, "not_computable");
});

test("card sort: cards by pile, similarity of each pair, and the grouping", () => {
  const r = runAnalysis(D("card_sort", ["C"]), ds);
  assert.equal(r.error, undefined, r.error?.message);
  assert.equal(r.base.n, 9);
  const piles = table(r, "cards_by_pile").rows;
  // Apples: fruit for 8 of 9
  assert.deepEqual(piles[0], { card: "Apples", n: 9, p_0: 88.9, p_1: 11.1 });
  assert.deepEqual(piles[3], { card: "Spinach", n: 8, p_0: 0, p_1: 100 }, "respondent 8 did not place Spinach");
  const sim = r.chart.matrix!;
  assert.deepEqual(sim.rows, ["Apples", "Bananas", "Kale", "Spinach"]);
  // Apples & Bananas together: all but respondents 4 and 9 → 7 of 9
  assert.equal(sim.values[0][1], 77.8); assert.equal(sim.values[1][0], 77.8);
  // Kale & Spinach: placed both by 8; apart only for respondent 5 → 7 of 8
  assert.equal(sim.values[2][3], 87.5);
  // Apples & Kale: together for 5 (both fruit) and 9 (both vegetables) → 2 of 9
  assert.equal(sim.values[0][2], 22.2);
  assert.equal(sim.values[0][0], 100);
  const groups = table(r, "card_groups").rows;
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.cards).sort(), ["Apples, Bananas", "Kale, Spinach"]);
  assert.deepEqual(groups.find((g) => g.cards === "Apples, Bananas"), { group: "Group 1", cards: "Apples, Bananas", size: 2, agreement: 77.8, pile: "Fruit" });
  assert.equal(groups.find((g) => g.cards === "Kale, Spinach")!.pile, "Vegetables");
  assert.equal(r.chart.dendrogram!.length, 3);
  assert.deepEqual(r.chart.dendrogram![0], { left: 2, right: 3, height: 12.5, size: 2 }, "the closest pair merges first");
  assert.equal(r.recommendedCharts[0], "dendrogram");
  assert.ok(r.recommendedCharts.includes("heatmap") && r.recommendedCharts.includes("bar_stacked_100"));
  assert.match(r.insights[0], /Kale.*Spinach.*87\.5%/);
});

test("card sort refuses what is not a sort", () => {
  assert.equal(runAnalysis(D("card_sort", ["G"]), ds).error?.code, "not_computable");
  assert.equal(runAnalysis(D("card_sort", ["H"]), ds).error?.code, "not_computable");
});

test("average linkage from distances, and cutting the tree", () => {
  const Dm = [[0, 1, 9, 9], [1, 0, 9, 9], [9, 9, 0, 2], [9, 9, 2, 0]];
  const m = linkFromDistances(Dm);
  assert.deepEqual(m, [{ left: 0, right: 1, height: 1, size: 2 }, { left: 2, right: 3, height: 2, size: 2 }, { left: 4, right: 5, height: 9, size: 4 }]);
  assert.deepEqual(cutTree(m, 4, 2), [0, 0, 1, 1]);
  assert.deepEqual(cutTree(m, 4, 1), [0, 0, 0, 0]);
  assert.deepEqual(cutTree(m, 4, 4), [0, 1, 2, 3]);
  assert.deepEqual(cutTree(m, 4, 3), [0, 0, 1, 2]);
});
