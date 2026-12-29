import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { passageTokens } from "@rescript/engine";
import { buildDataset, type AnalyticsRow } from "../dataset.js";
import { runAnalysis } from "./index.js";
import { caseMarks } from "./interaction.js";
import type { AnalysisDefinition } from "../types.js";

const spec = { environment: "LIVE" as const, dataset: "all" as const };
const D = (kind: AnalysisDefinition["kind"], variables: string[]): AnalysisDefinition => ({ name: kind, kind, dataset: spec, variables });
const row = (i: number, answers: Record<string, unknown>): AnalyticsRow => ({ session_id: `s${i}`, status: "complete", is_test: false, answers, calculated: {}, embedded: {}, flags: [] } as never);

/*
 * words:  0 Our 1 new 2 oat 3 bar 4 is 5 baked 6 fresh 7 every 8 morning | 9 It 10 has 11 40 12 less 13 sugar | 14 Would 15 you 16 try 17 it
 * sentences: S1 = 0–8, S2 = 9–13, S3 = 14–17
 */
const PASSAGE = "Our new oat bar is baked fresh every morning. It has 40% less sugar! Would you try it?";
const question = (passage = PASSAGE) => ({
  id: "t", code: "T", variableName: "T", type: "text_highlight", variant: "text.highlighter", text: "Mark what stands out", settings: { passage },
  options: [{ code: "like", label: "Like", meta: { valence: 1 } }, { code: "dislike", label: "Dislike", meta: { valence: -1 } }],
});
const defOf = (passage?: string) => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  questions: [{ id: "g", code: "G", variableName: "G", type: "single_select", text: "Gender", options: [{ code: 1, label: "Men" }, { code: 2, label: "Women" }] }, question(passage)],
  flow: [{ type: "page", id: "p", questionIds: ["g", "t"] }, { type: "end", id: "e", status: "complete" }],
});
const def = defOf();
const h = passageTokens(def.questions[1]).hash;
const A = (marks: unknown[], none = false) => ({ h, marks, ...(none ? { none: true } : {}) });
const L = (s: number, e: number, note?: string) => ({ s, e, tag: "like", ...(note ? { note } : {}) });
const X = (s: number, e: number, note?: string) => ({ s, e, tag: "dislike", ...(note ? { note } : {}) });
/* eight answered (two of them "nothing stands out"), one skipped, one answered an earlier text */
const rows = [
  row(1, { g: 1, t: A([L(5, 6, "sounds real"), X(11, 13)]) }),          // likes "baked fresh", dislikes "40% less sugar"
  row(2, { g: 1, t: A([L(5, 8)]) }),                                     // likes "baked fresh every morning"
  row(3, { g: 1, t: A([L(6, 6), L(12, 13)]) }),                          // likes "fresh" and "less sugar"
  row(4, { g: 1, t: A([X(11, 13, "what does 40% of nothing mean")]) }),  // dislikes "40% less sugar"
  row(5, { g: 2, t: A([L(2, 3)]) }),                                     // likes "oat bar"
  row(6, { g: 2, t: A([L(12, 13), X(14, 17)]) }),                        // likes "less sugar", dislikes the question
  row(7, { g: 2, t: A([], true) }),
  row(8, { g: 2, t: A([], true) }),
  row(9, { g: 2 }),
  row(10, { g: 1, t: { h: "0badc0de", marks: [L(0, 3)] } }),
];
const ds = buildDataset(def, rows, { spec });
const table = (r: ReturnType<typeof runAnalysis>, id: string) => r.tables.find((t) => t.id === id)!;

test("the highlighter's columns reach the dataset with usable roles", () => {
  assert.equal(ds.byName.get("T")?.role, "complex", "the question itself is the analysis's variable");
  assert.equal(ds.byName.get("T_S1")?.role, "categorical");
  assert.equal(ds.byName.get("T_N")?.role, "numeric");
  assert.equal(ds.byName.get("T_like_N")?.role, "numeric");
  assert.equal(ds.byName.get("T_TEXT")?.role, "text", "the marked words can go to a theme analysis");
  assert.equal(ds.byName.get("T_NOTES")?.role, "text");
  assert.equal(ds.byName.get("T_JSON")?.role, "complex");
  assert.deepEqual(ds.cases.map((c) => c.vars.T_S2), [1, 0, 1, 1, 0, 1, 0, 0, undefined, undefined], "a sentence flag per answer; none for a skip or a stale answer");
  assert.equal(ds.cases[9].vars.T_STALE, 1);
});

test("by sentence: share who marked it, per tag, and net liked minus disliked", () => {
  const r = runAnalysis(D("text_highlight", ["T"]), ds);
  assert.equal(r.error, undefined, r.error?.message);
  assert.equal(r.base.n, 8, "eight answered the current text");
  const s = table(r, "highlight_sentences").rows;
  // S1: respondents 1, 2, 3, 5 liked part of it → 4 of 8
  assert.deepEqual(s[0], { sentence: "Our new oat bar is baked fresh every morning", any: 50, t_0: 50, t_1: 0, net: 50 });
  // S2: liked by 3 and 6 (25%), disliked by 1 and 4 (25%), any = 1, 3, 4, 6 (50%)
  assert.deepEqual(s[1], { sentence: "It has 40% less sugar", any: 50, t_0: 25, t_1: 25, net: 0 });
  // S3: disliked by 6 only
  assert.deepEqual(s[2], { sentence: "Would you try it", any: 12.5, t_0: 0, t_1: 12.5, net: -12.5 });
});

test("by word: the shaded text and the most highlighted words", () => {
  const r = runAnalysis(D("text_highlight", ["T"]), ds);
  const tm = r.chart.textmap!;
  assert.equal(tm.tokens.length, 18); assert.equal(tm.respondents, 8);
  assert.equal(tm.lead + tm.tokens.map((t) => t.t + t.gap).join(""), PASSAGE, "the passage can be re-drawn exactly");
  // "fresh" (word 6): respondents 1, 2, 3 → 37.5%, all liked
  assert.deepEqual(tm.tokens[6], { t: "fresh", gap: " ", pct: 37.5, tags: { like: 37.5, dislike: 0 }, sentence: 0 });
  // "sugar" (word 13): liked by 3 and 6, disliked by 1 and 4 → 50% in all
  assert.deepEqual(tm.tokens[13], { t: "sugar", gap: "! ", pct: 50, tags: { like: 25, dislike: 25 }, sentence: 1 });
  assert.equal(tm.tokens[0].pct, 0);
  assert.deepEqual(tm.tags.map((t) => [t.code, t.valence]), [["like", 1], ["dislike", -1]]);
  const words = table(r, "highlight_words").rows;
  assert.deepEqual(words[0], { word: "less", at: 13, any: 50, t_0: 25, t_1: 25 });
  assert.deepEqual(words[1], { word: "sugar", at: 14, any: 50, t_0: 25, t_1: 25 });
  assert.deepEqual(words[2], { word: "fresh", at: 7, any: 37.5, t_0: 37.5, t_1: 0 });
  assert.ok(words.every((x) => (x.any as number) > 0), "a word nobody marked is not listed");
});

test("the comments come with the words they are about, and the insights name the best and worst sentences", () => {
  const r = runAnalysis(D("text_highlight", ["T"]), ds);
  assert.deepEqual(table(r, "highlight_comments").rows, [{ text: "baked fresh", tag: "Like", comment: "sounds real" }, { text: "40% less sugar", tag: "Dislike", comment: "what does 40% of nothing mean" }]);
  assert.match(r.insights.join(" | "), /Best received: “Our new oat bar is baked fresh every morning” \(net \+50\)/);
  assert.match(r.insights.join(" | "), /Worst received: “Would you try it” \(net -12\.5\)/);
  assert.match(r.insights.join(" | "), /6 of 8 respondents highlighted something; 2 said nothing stands out\. 1\.5 highlights each/);
  assert.ok(r.warnings.some((w) => /1 answer\(s\) were given against an earlier version of the text/.test(w)));
  assert.equal(r.recommendedCharts[0], "text_map");
});

test("a sentence flag crosses with gender in an ordinary crosstab", () => {
  const r = runAnalysis({ ...D("crosstab", []), rows: ["T_S2"], columns: ["G"], measure: "pct_col" } as never, ds);
  assert.equal(r.error, undefined, r.error?.message);
  const hit = r.tables[0].rows.find((x) => x.row === "1" || x.row === "Highlighted")!;
  assert.ok(hit, JSON.stringify(r.tables[0].rows.map((x) => x.row)));
  // men who answered the current text: 1, 2, 3, 4 → S2 marked by 1, 3, 4 = 75%; women 5, 6, 7, 8 → 6 only = 25%
  assert.equal(hit["1"], 75); assert.equal(hit["2"], 25);
});

test("a plain highlighter, with no tags, has no tag columns and no net", () => {
  const plain = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def)), questions: [def.questions[0], { ...JSON.parse(JSON.stringify(def.questions[1])), options: [] }] });
  const rs = [row(1, { t: { h, marks: [{ s: 5, e: 6 }] } }), row(2, { t: { h, marks: [{ s: 6, e: 6 }] } }), row(3, { t: { h, marks: [], none: true } })];
  const r = runAnalysis(D("text_highlight", ["T"]), buildDataset(plain, rs, { spec }));
  assert.equal(r.error, undefined, r.error?.message);
  assert.deepEqual(table(r, "highlight_sentences").columns.map((c) => c.key), ["sentence", "any"]);
  assert.equal(table(r, "highlight_sentences").rows[0].any, 66.7);
  assert.equal(r.chart.textmap!.tokens[6].pct, 66.7);
});

test("refusals: not a highlighter, nobody answered, everybody answered an earlier text", () => {
  assert.equal(runAnalysis(D("text_highlight", ["G"]), ds).error?.code, "not_computable");
  assert.match(runAnalysis(D("text_highlight", ["T"]), buildDataset(def, [row(1, { g: 1 })], { spec })).error!.message, /Nobody in this selection has answered/);
  const edited = defOf("Brand new! " + PASSAGE);
  assert.match(runAnalysis(D("text_highlight", ["T"]), buildDataset(edited, rows, { spec })).error!.message, /All 9 answers were given against an earlier version/);
});

test("marks read from a data file are checked against the passage and the tags", () => {
  const json = JSON.stringify([{ s: 2, e: 3, tag: "like" }, { s: 30, e: 31, tag: "like" }, { s: 4, e: 4, tag: "gone" }, { s: 5, e: 5 }]);
  assert.deepEqual(caseMarks({ Q_JSON: json }, "Q", 18, ["like", "dislike"]), [{ s: 2, e: 3, tag: "like" }]);
  assert.deepEqual(caseMarks({ Q_JSON: json }, "Q", 18, []), [{ s: 5, e: 5 }]);
  assert.deepEqual(caseMarks({ Q_JSON: "not json" }, "Q", 18, []), []);
  assert.deepEqual(caseMarks({}, "Q", 18, []), []);
});
