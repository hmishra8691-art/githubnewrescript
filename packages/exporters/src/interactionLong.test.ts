import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { passageTokens, parseTree, prototypeOf } from "@rescript/engine";
import { interactionRows, interactionLongCSV, INTERACTION_LONG_COLUMNS } from "./interactionLong.js";

const def = SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  questions: [
    { id: "h", code: "H", variableName: "H", type: "hotspot", text: "Click", settings: { maxSelections: 3, areas: [{ code: "cta", label: "Buy button", x: 60, y: 70, w: 30, h: 15 }] }, options: [{ code: "like", label: "Like" }] },
    { id: "v", code: "V", variableName: "V", type: "media_timeline", text: "React", options: [{ code: "like", label: "Like" }] },
    { id: "t", code: "T", variableName: "T", type: "text_highlight", text: "Mark", settings: { passage: "Our new oat bar is baked fresh." }, options: [{ code: "like", label: "Like" }] },
    { id: "a", code: "A", variableName: "A", type: "annotation", text: "Draw", settings: { areas: [{ code: "top", label: "Top", x: 0, y: 0, w: 100, h: 50 }] } },
    { id: "c", code: "C", variableName: "C", type: "matrix_single", variant: "card.sortable", text: "Sort", rows: [{ code: "a", label: "Apples" }, { code: "k", label: "Kale" }], options: [{ code: 1, label: "Fruit" }, { code: 2, label: "Veg" }] },
    { id: "g", code: "G", variableName: "G", type: "matrix_single", variant: "matrix.single", text: "Grid", rows: [{ code: "a", label: "A" }], options: [{ code: 1, label: "Yes" }] },
  ],
  flow: [{ type: "page", id: "p", questionIds: ["h", "v", "t", "a", "c", "g"] }, { type: "end", id: "e", status: "complete" }],
});
const h = passageTokens(def.questions[2]).hash;
const state = (i: number, answers: Record<string, unknown>) => ({ sessionId: `s${i}`, respondentId: `R${i}`, answers } as never);
const states = [
  state(1, { h: [{ x: 70, y: 75, t: 2.4, tag: "like" }, { x: 10, y: 10 }], v: [{ t: 12, code: "like" }], t: { h, marks: [{ s: 2, e: 3, tag: "like", note: "=SUM(1)" }] },
    a: { pins: [{ x: 20, y: 20, comment: "busy" }], strokes: [[{ x: 10, y: 80 }, { x: 20, y: 90 }, { x: 30, y: 95 }]] }, c: { a: 1, k: 2 }, g: { a: 1 } }),
  state(2, { c: { a: 1 } }),
];

test("one row per thing done, in one layout, with what each kind needs and nothing else", () => {
  const rows = interactionRows(def, states);
  assert.deepEqual(rows.map((r) => `${r.RESP_ID}/${r.QUESTION}/${r.KIND}/${r.SEQ}`), ["R1/H/click/1", "R1/H/click/2", "R1/V/reaction/1", "R1/T/highlight/1", "R1/A/pin/1", "R1/A/stroke/1", "R1/C/placement/1", "R1/C/placement/2", "R2/C/placement/1"]);
  assert.deepEqual({ ...rows[0] }, { RESP_ID: "R1", SESSION_ID: "s1", QUESTION: "H", KIND: "click", SEQ: 1, X: 70, Y: 75, SECONDS: 2.4, CODE: "like", LABEL: "Like", AREA: "Buy button", START: "", END: "", TEXT: "", COMMENT: "" });
  assert.equal(rows[1].AREA, "outside"); assert.equal(rows[1].SECONDS, "", "a click with no recorded time has none");
  assert.deepEqual([rows[2].SECONDS, rows[2].CODE, rows[2].LABEL], [12, "like", "Like"]);
  assert.deepEqual([rows[3].START, rows[3].END, rows[3].TEXT, rows[3].COMMENT], [3, 4, "oat bar", "=SUM(1)"], "word positions count from 1");
  assert.deepEqual([rows[4].X, rows[4].AREA, rows[4].COMMENT], [20, "Top", "busy"]);
  assert.deepEqual([rows[5].X, rows[5].Y, rows[5].AREA, rows[5].TEXT], [10, 80, "outside", "3 points"]);
  assert.deepEqual([rows[6].TEXT, rows[6].CODE, rows[6].LABEL], ["Apples", "1", "Fruit"]);
  assert.ok(!rows.some((r) => r.QUESTION === "G"), "an ordinary grid is not an interaction");
});

test("the CSV has the header, a line per row, and guards a cell that a spreadsheet would run as a formula", () => {
  const csv = interactionLongCSV(def, states);
  const lines = csv.trimEnd().split("\n");
  assert.equal(lines[0], INTERACTION_LONG_COLUMNS.join(","));
  assert.equal(lines.length, 10);
  assert.ok(!/,=SUM\(1\)/.test(csv), "a comment starting with = was written as a formula");
  assert.match(csv, /SUM\(1\)/);
  assert.equal(interactionLongCSV(def, []).trimEnd(), INTERACTION_LONG_COLUMNS.join(","));
  assert.ok(interactionLongCSV(def, [], { bom: true }).startsWith("\uFEFF"));
});

test("a dial trace and a tree test are in the file too: a row per recorded moment, per item opened, and for the answer", () => {
  const d2 = SurveyDefinition.parse({
    meta: { id: "s", code: "S", title: "S", version: "1.0" },
    questions: [
      { id: "v", code: "V", variableName: "V", type: "media_timeline", text: "Dial", settings: { timelineMode: "dial" } },
      { id: "t", code: "T", variableName: "T", type: "tree_test", text: "Where?", settings: { tree: "Shop\n  Shoes\nHelp\n  Returns", treeTargets: ["2.1"] } },
    ],
    flow: [{ type: "page", id: "p", questionIds: ["v", "t"] }, { type: "end", id: "e", status: "complete" }],
  });
  const th = parseTree("Shop\n  Shoes\nHelp\n  Returns").hash;
  const rows = interactionRows(d2, [
    state(1, { v: [{ t: 0, d: 50 }, { t: 1, d: 64 }, { t: 0, d: 20, v: 1 }], t: { h: th, path: ["1", "2", "2.1"], chosen: "2.1", t: 7.2 } }),
    state(2, { t: { h: th, path: ["1"], chosen: null, gaveUp: true, t: 3 } }),
    state(3, { t: { h: "0badc0de", path: ["1"], chosen: "1.1" } }),
  ]);
  assert.deepEqual(rows.map((r) => `${r.RESP_ID}/${r.QUESTION}/${r.KIND}/${r.SEQ}/${r.SECONDS}/${r.CODE}/${r.LABEL}/${r.TEXT}`), [
    "R1/V/dial/1/0/50//", "R1/V/dial/2/1/64//", "R1/V/dial/3/0/20//clip 2",
    "R1/T/tree_open/1//1/Shop/", "R1/T/tree_open/2//2/Help/", "R1/T/tree_open/3//2.1/Help > Returns/", "R1/T/tree_answer/4/7.2/2.1/Help > Returns/indirect_success",
    "R2/T/tree_open/1//1/Shop/", "R2/T/tree_answer/2/3///gave_up",
  ], "an answer against an earlier tree writes nothing");
});

test("a prototype test is in the file: a row per click with where it was and where it led, then how it ended", () => {
  const d3 = SurveyDefinition.parse({
    meta: { id: "s", code: "S", title: "S", version: "1.0" },
    questions: [{ id: "p", code: "P", variableName: "P", type: "prototype_test", text: "Order", settings: { protoGoals: ["b"], screens: [
      { code: "a", name: "Home", imageUrl: "https://cdn.test/a.png", links: [{ x: 10, y: 10, w: 20, h: 10, to: "b" }] }, { code: "b", name: "Paid", imageUrl: "https://cdn.test/b.png", links: [] }] } }],
    flow: [{ type: "page", id: "pg", questionIds: ["p"] }, { type: "end", id: "e", status: "complete" }],
  });
  const ph = prototypeOf(d3.questions[0]).hash;
  const rows = interactionRows(d3, [
    state(1, { p: { h: ph, path: ["a", "b"], clicks: [{ s: "a", x: 80.04, y: 70 }, { s: "a", x: 15, y: 12, to: "b" }], done: true, t: 6.4 } }),
    state(2, { p: { h: ph, path: ["a"], clicks: [], gaveUp: true, t: 2 } }),
    state(3, { p: { h: "0badc0de", path: ["a"], clicks: [], done: true } }),
    state(4, { p: { h: ph, path: ["a"], clicks: [{ s: "a", x: 1, y: 1 }] } }),
  ]);
  assert.deepEqual(rows.map((r) => `${r.RESP_ID}/${r.KIND}/${r.SEQ}/${r.X ?? ""},${r.Y ?? ""}/${r.SECONDS ?? ""}/${r.CODE}/${r.LABEL}/${r.TEXT}`), [
    "R1/proto_click/1/80,70//a//misclick", "R1/proto_click/2/15,12//a/Paid/", "R1/proto_end/3/,/6.4/b/Paid/indirect_success",
    "R2/proto_end/1/,/2/a/Home/gave_up",
  ], "an answer against an earlier prototype, and an attempt never finished, write nothing");
});
