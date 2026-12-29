import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { buildDataset, type AnalyticsRow } from "../dataset.js";
import { runAnalysis } from "./index.js";
import { kendallW } from "./basics.js";
import type { AnalysisDefinition } from "../types.js";

const spec = { environment: "LIVE" as const, dataset: "all" as const };
const D = (kind: AnalysisDefinition["kind"], variables: string[]): AnalysisDefinition => ({ name: kind, kind, dataset: spec, variables });
const row = (i: number, answers: Record<string, unknown>): AnalyticsRow => ({ session_id: `s${i}`, status: "complete", is_test: false, answers, calculated: {}, embedded: {}, flags: [] } as never);
const AREAS = [{ code: "logo", label: "Logo", x: 5, y: 5, w: 10, h: 10 }, { code: "cta", label: "Buy button", x: 60, y: 70, w: 30, h: 15 }];

const def = SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  questions: [
    { id: "h", code: "H", variableName: "H", type: "hotspot", variant: "hotspot.click", text: "Where would you click to buy?", settings: { maxSelections: 2, areas: AREAS, clickTarget: "cta" },
      options: [{ code: "like", label: "Like" }, { code: "dislike", label: "Dislike" }] },
    { id: "a", code: "A", variableName: "A", type: "annotation", variant: "hotspot.draw", text: "Mark what you notice", settings: { imageUrl: "https://example.org/ad.png", areas: AREAS } },
    { id: "r", code: "R", variableName: "R", type: "ranking", text: "Rank", options: [{ code: 1, label: "Price" }, { code: 2, label: "Taste" }, { code: 3, label: "Pack" }] },
  ],
  flow: [{ type: "page", id: "p", questionIds: ["h", "a", "r"] }, { type: "end", id: "e", status: "complete" }],
});
const C = (x: number, y: number, t?: number, tag?: string) => ({ x, y, ...(t != null ? { t } : {}), ...(tag ? { tag } : {}) });
const rows = [
  row(1, { h: [C(70, 75, 2, "like")], a: { pins: [{ x: 10, y: 10, comment: "nice logo" }], strokes: [] }, r: [1, 2, 3] }),
  row(2, { h: [C(70, 75, 4, "like"), C(10, 10, 6, "dislike")], a: { pins: [{ x: 70, y: 75, comment: "too small" }, { x: 72, y: 76 }], strokes: [] }, r: [1, 2, 3] }),
  row(3, { h: [C(10, 10, 9, "dislike")], a: { pins: [], strokes: [[{ x: 62, y: 72 }, { x: 80, y: 80 }]] }, r: [1, 3, 2] }),
  row(4, { h: [C(50, 50, 12, "like")], a: { pins: [{ x: 50, y: 50, comment: "what is this" }], strokes: [[{ x: 40, y: 40 }, { x: 45, y: 45 }]] }, r: [2, 1, 3] }),
  row(5, { h: [C(65, 72)], r: [1, 2] }),   // collected before times were recorded; an incomplete ranking
];
const ds = buildDataset(def, rows, { spec });
const table = (r: ReturnType<typeof runAnalysis>, id: string) => r.tables.find((t) => t.id === id)!;

test("the click details are variables: time to first click numeric, the hit and the tag coded", () => {
  assert.equal(ds.byName.get("H_FIRST_T")?.role, "numeric");
  assert.equal(ds.byName.get("H_HIT")?.role, "categorical");
  assert.equal(ds.byName.get("H_1_TAG")?.role, "categorical");
  assert.equal(ds.byName.get("H_TAG_like_N")?.role, "numeric");
  assert.deepEqual(ds.cases.map((c) => c.vars.H_HIT), [1, 1, 0, 0, 1]);
  assert.deepEqual(ds.cases.map((c) => c.vars.H_FIRST_T), [2, 4, 9, 12, undefined]);
});

test("first-click test: success rate, and the median time overall, when right and when wrong", () => {
  const r = runAnalysis(D("click_map", ["H"]), ds);
  assert.equal(r.error, undefined, r.error?.message);
  // first clicks on the button: respondents 1, 2, 5 → 3 of 5. Timed: 2, 4, 9, 12 → median 6.5; right 2, 4 → 3; wrong 9, 12 → 10.5
  assert.deepEqual(table(r, "first_click").rows[0], { measure: "First click on “Buy button”", n: 5, hit: 60, medianAll: 6.5, medianHit: 3, medianMiss: 10.5, timed: 4 });
  assert.match(r.insights.join(" | "), /First-click test: 60% clicked “Buy button” first; the median first click took 6\.5 s/);
});

test("tagged clicks: what the clicks mean, by area", () => {
  const r = runAnalysis(D("click_map", ["H"]), ds);
  const t = table(r, "click_tags").rows;
  const by = Object.fromEntries(t.map((x) => [x.area, x]));
  // Buy button: clicks by 1 (like), 2 (like), 5 (untagged) → 3 clicks, 2 liked; 2 of 5 respondents liked there
  assert.deepEqual(by["Buy button"], { area: "Buy button", clicks: 3, t_0: 2, r_0: 40, t_1: 0, r_1: 0 });
  assert.deepEqual(by["Logo"], { area: "Logo", clicks: 2, t_0: 0, r_0: 0, t_1: 2, r_1: 40 });
  assert.deepEqual(by["Outside every area"], { area: "Outside every area", clicks: 1, t_0: 1, r_0: 20, t_1: 0, r_1: 0 });
});

test("image marks: pins, strokes and comments by area, and every mark on the picture", () => {
  const r = runAnalysis(D("image_marks", ["A"]), ds);
  assert.equal(r.error, undefined, r.error?.message);
  assert.equal(r.base.n, 4, "four respondents marked the image");
  const by = Object.fromEntries(table(r, "mark_areas").rows.map((x) => [x.area, x]));
  assert.deepEqual(by["Logo"], { area: "Logo", n: 1, pct: 25, pins: 1, strokes: 0, comments: 1 });
  // Buy button: respondent 2 (two pins, one comment) and respondent 3 (a stroke through it)
  assert.deepEqual(by["Buy button"], { area: "Buy button", n: 2, pct: 50, pins: 2, strokes: 1, comments: 1 });
  assert.deepEqual(by["Outside every area"], { area: "Outside every area", n: 1, pct: 25, pins: 1, strokes: 1, comments: 1 });
  assert.deepEqual(table(r, "mark_comments").rows, [{ area: "Buy button", comment: "too small" }, { area: "Logo", comment: "nice logo" }, { area: "Outside every area", comment: "what is this" }]);
  const cm = r.chart.clickmap!;
  assert.equal(cm.clicks, 4); assert.equal(cm.points.length, 4); assert.equal(cm.strokes!.length, 2); assert.equal(cm.noun, "pin");
  assert.equal(r.recommendedCharts[0], "click_map");
  assert.match(r.insights.join(" | "), /4 pins and 2 strokes from 4 respondents; 3 comments/);
  assert.equal(runAnalysis(D("image_marks", ["H"]), ds).error?.code, "not_computable");
});

test("ranking: preference share sums to 100, and agreement is Kendall's W on complete rankings", () => {
  const r = runAnalysis(D("ranking", ["R"]), ds);
  assert.equal(r.error, undefined, r.error?.message);
  const rows2 = table(r, "ranking").rows;
  const total = rows2.reduce((t, x) => t + (x.share as number), 0);
  assert.ok(Math.abs(total - 100) < 0.2, `shares sum to ${total}`);
  assert.equal(rows2[0].item, "Price");
  const ag = Object.fromEntries(table(r, "ranking_agreement").rows.map((x) => [String(x.stat).split(" (")[0], x.value]));
  // complete rankings: 4 respondents. rank sums: Price 1+1+1+2 = 5, Taste 2+2+3+1 = 8, Pack 3+3+2+3 = 11 → S = 18, W = 12·18 / (16·24) = 0.5625
  assert.equal(ag["Kendall's W"], 0.563);
  assert.equal(ag["Respondents who ranked every item"], 4);
  assert.equal(ag["Chi-square"], 4.5); assert.equal(ag["Degrees of freedom"], 2);
  assert.match(r.insights.join(" | "), /partly agree on the order: Kendall's W = 0\.56 among the 4 who ranked every item/);
});

test("Kendall's W: 1 when everyone agrees, 0 when the orders cancel, null when there is too little", () => {
  assert.equal(kendallW([[1, 1, 1], [2, 2, 2], [3, 3, 3]])!.w, 1);
  assert.equal(kendallW([[1, 3, 2], [2, 1, 3], [3, 2, 1]])!.w, 0);
  assert.equal(kendallW([[1, 2], [2, 1]]), null, "two items");
  assert.equal(kendallW([[1, null], [2, 1], [3, null]]), null, "one complete ranking");
  assert.equal(kendallW([[1, 1, 1], [2, 2, 1], [3, 3, 3]])!.n, 2, "a ranking with a repeated rank is not complete");
});

/* ------------------------------------------------------------ open and hybrid card sorts */

const sortDef = (sortMode: "open" | "hybrid") => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  questions: [{ id: "c", code: "C", variableName: "C", type: "matrix_single", variant: "card.sortable", text: "Sort", settings: { sortMode },
    rows: [{ code: "a", label: "Apples" }, { code: "b", label: "Bananas" }, { code: "k", label: "Kale" }, { code: "s", label: "Spinach" }],
    options: [{ code: 1, label: "Healthy" }, { code: 2, label: "Treats" }] }],
  flow: [{ type: "page", id: "p", questionIds: ["c"] }, { type: "end", id: "e", status: "complete" }],
});
/* five respondents; "Fruit" is spelled four ways and must come out as one pile */
const openRows = [
  row(1, { c: { a: "own:Fruit", b: "own:Fruit", k: "own:Greens", s: "own:Greens" } }),
  row(2, { c: { a: "own:fruits", b: "own:fruits", k: "own:Vegetables", s: "own:Vegetables" } }),
  row(3, { c: { a: "own:FRUIT.", b: "own:FRUIT.", k: "own:greens", s: "own:greens" } }),
  row(4, { c: { a: "own:Fruit", b: "own:Yellow", k: "own:Greens", s: "own:Greens" } }),
  row(5, { c: { a: "own:Sweet", b: "own:Sweet", k: "own:#2", s: "own:#2" } }),
];

test("open sort: piles respondents made are grouped by name; the similarity does not care what they were called", () => {
  const dso = buildDataset(sortDef("open"), openRows, { spec });
  const r = runAnalysis(D("card_sort", ["C"]), dso);
  assert.equal(r.error, undefined, r.error?.message);
  assert.equal(r.base.n, 5);
  const cats = table(r, "card_categories").rows;
  assert.deepEqual(cats[0], { category: "Fruit", n: 4, pct: 80, cards: "Apples, Bananas", spellings: "FRUIT., fruits" });
  assert.deepEqual(cats[1], { category: "Greens", n: 3, pct: 60, cards: "Kale, Spinach", spellings: "greens" });
  assert.deepEqual(cats.map((c) => c.category), ["Fruit", "Greens", "Sweet", "Vegetables", "Yellow"], "an unnamed pile is not a category");
  const sim = r.chart.matrix!;
  // Apples & Bananas share a pile for 1, 2, 3, 5 → 80%; Kale & Spinach for all five, the unnamed pile included → 100%; Apples & Kale never
  assert.equal(sim.values[0][1], 80); assert.equal(sim.values[2][3], 100); assert.equal(sim.values[0][2], 0);
  const piles = table(r, "cards_by_pile");
  assert.deepEqual(piles.columns.map((c) => c.label), ["Card", "n", "Fruit", "Greens", "Sweet", "Vegetables", "Yellow", "Unnamed or other"]);
  assert.deepEqual(piles.rows[0], { card: "Apples", n: 5, p_0: 80, p_1: 0, p_2: 20, p_3: 0, p_4: 0, other: 0 });
  assert.equal(piles.rows[2].other, 20, "Kale in an unnamed pile for one respondent");
  const groups = table(r, "card_groups").rows;
  assert.deepEqual(groups.map((g) => g.cards).sort(), ["Apples, Bananas", "Kale, Spinach"], "cut at two groups, the number a typical respondent made");
  assert.equal(groups.find((g) => g.cards === "Apples, Bananas")!.pile, "Fruit");
});

test("hybrid sort: the researcher's piles and the respondents' own sit side by side", () => {
  const rs = [row(1, { c: { a: 1, b: 2, k: 1, s: 1 } }), row(2, { c: { a: 1, b: "own:Fruit", k: "own:Leaves", s: "own:Leaves" } }), row(3, { c: { a: 1, b: 2, k: 9, s: "" } })];
  const r = runAnalysis(D("card_sort", ["C"]), buildDataset(sortDef("hybrid"), rs, { spec }));
  assert.equal(r.error, undefined, r.error?.message);
  const piles = table(r, "cards_by_pile");
  assert.deepEqual(piles.columns.map((c) => c.label).slice(2), ["Healthy", "Treats", "Fruit", "Leaves", "Unnamed or other"]);
  assert.deepEqual(piles.rows[0], { card: "Apples", n: 3, p_0: 100, p_1: 0, p_2: 0, p_3: 0, other: 0 });
  // Kale: respondent 3's pile "9" does not exist, so they did not place it → base 2: Healthy 50, Leaves 50
  assert.deepEqual(piles.rows[2], { card: "Kale", n: 2, p_0: 50, p_1: 0, p_2: 0, p_3: 50, other: 0 });
});

test("open sort: piles merged by hand are counted as one, into a pile of the respondents' or one of the researcher's", async () => {
  const { parseCategoryMerges } = await import("./interaction.js");
  assert.deepEqual(parseCategoryMerges("Fruit = Sweet, Yellow\nnot a merge\n Greens=Vegetables ;  "), [{ into: "Fruit", from: ["Sweet", "Yellow"] }, { into: "Greens", from: ["Vegetables"] }]);
  const dso = buildDataset(sortDef("open"), openRows, { spec });
  const r = runAnalysis({ ...D("card_sort", ["C"]), options: { merge: "Fruit = sweet, Yellow\nGreens = vegetable, Leaves" } }, dso);
  const cats = table(r, "card_categories").rows;
  /* Fruit: respondents 1–4 already, and 5 through "Sweet"; Greens: 1, 3, 4 and 2 through "Vegetables" */
  assert.deepEqual(cats.map((c) => [c.category, c.n, c.pct]), [["Fruit", 5, 100], ["Greens", 4, 80]]);
  assert.ok(r.warnings.some((w) => /Merged by hand: sweet, Yellow → Fruit; vegetable, Leaves → Greens/.test(w)));
  assert.ok(r.warnings.some((w) => /No respondent made a pile called “Leaves”/.test(w)), "a name nobody used is said, not ignored");
  /* into one of the researcher's own piles (hybrid): the pile's own column gains them */
  const hy = buildDataset(sortDef("hybrid"), [row(1, { c: { a: 1, b: "own:Good for you", k: 1, s: 1 } }), row(2, { c: { a: 1, b: 1, k: 1, s: "own:good for you" } }), row(3, { c: { a: 2, b: 2, k: 1, s: 1 } })], { spec });
  const before = runAnalysis(D("card_sort", ["C"]), hy), after = runAnalysis({ ...D("card_sort", ["C"]), options: { merge: "Healthy = Good for you" } }, hy);
  const healthy = (r2: ReturnType<typeof runAnalysis>, card: string) => table(r2, "cards_by_pile").rows.find((x) => x.card === card)!.p_0;
  assert.equal(healthy(before, "Bananas"), 33.3); assert.equal(healthy(after, "Bananas"), 66.7);
  assert.equal(after.tables.find((t) => t.id === "card_categories"), undefined, "nothing is left that respondents made");
});

test("open sort: each card's pile is also a coded variable — spellings folded — that a crosstab can read", () => {
  const dso = buildDataset(sortDef("hybrid"), [...openRows, row(6, { c: { a: 1, b: 2, k: "own:Greens", s: "own:#1" } })], { spec });
  assert.equal(dso.byName.get("C_a_PILE")?.role, "categorical");
  assert.deepEqual(dso.cases.map((c) => c.vars.C_a_PILE), ["fruit", "fruit", "fruit", "fruit", "sweet", "Healthy"]);
  assert.deepEqual(dso.cases.map((c) => c.vars.C_s_PILE), ["green", "vegetable", "green", "green", "", ""], "an unnamed pile is no category");
  const r = runAnalysis(D("descriptive", ["C_a_PILE"]), dso);
  const freq = Object.fromEntries(r.tables[0].rows.map((x) => [x.label, x.count]));
  assert.deepEqual(freq, { Healthy: 1, Missing: 0, fruit: 4, sweet: 1 });
});
