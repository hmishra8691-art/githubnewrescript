import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { advance, start } from "./flow.js";
import { createResponseState } from "./state.js";
import { evaluateCondition } from "./evaluate.js";

const def = SurveyDefinition.parse({
  meta: { id: "m", code: "M", title: "Multi base", version: "1" },
  questions: [
    { id: "a", code: "A", variableName: "A", type: "single_select", text: "A", options: [{ code: 1, label: "x" }, { code: 2, label: "y" }] },
    { id: "m", code: "M", variableName: "M", type: "multi_select", text: "Which?", required: false, options: [{ code: 1, label: "x" }, { code: 2, label: "y" }] },
    { id: "n", code: "N", variableName: "N", type: "multi_select", text: "Hidden unless A is y", required: false, options: [{ code: 1, label: "x" }], displayLogic: { type: "rule", source: { kind: "question", ref: "A" }, operator: "eq", value: 2 } },
    { id: "d", code: "D", variableName: "D", type: "multi_dropdown", text: "Dropdown", required: false, options: [{ code: 1, label: "x" }] },
    { id: "i1", code: "I1", variableName: "I1", type: "image_select", text: "One image", required: false, options: [{ code: 1, label: "x" }] },
    { id: "i2", code: "I2", variableName: "I2", type: "image_select", text: "Several images", required: false, settings: { maxSelections: 3 }, options: [{ code: 1, label: "x" }, { code: 2, label: "y" }] },
    { id: "g", code: "G", variableName: "G", type: "matrix_multi", text: "Grid", required: false, rows: [{ code: "r1", label: "Row" }], options: [{ code: 1, label: "x" }] },
    { id: "t", code: "T", variableName: "T", type: "open_text", text: "Why?", required: false },
    { id: "late", code: "L", variableName: "L", type: "multi_select", text: "In a branch", required: false, options: [{ code: 1, label: "x" }] },
    { id: "z", code: "Z", variableName: "Z", type: "open_text", text: "End", required: false },
  ],
  flow: [
    { type: "page", id: "p1", questionIds: ["a"] },
    { type: "page", id: "p2", questionIds: ["m", "n", "d", "i1", "i2", "g", "t"] },
    { type: "branch", id: "b", branches: [{ id: "arm", label: "A is y", when: { type: "rule", source: { kind: "question", ref: "A" }, operator: "eq", value: 2 }, children: [{ type: "page", id: "p3", questionIds: ["late"] }] }] },
    { type: "page", id: "p4", questionIds: ["z"] },
  ],
});

function run(a: number, ticked?: number[]) {
  const st = createResponseState(def, { sessionId: "s", seed: 1 });
  start(def, st);
  st.answers.a = a;
  advance(def, st);
  if (ticked) st.answers.m = ticked;
  let r = advance(def, st);
  for (let k = 0; k < 6 && !r.done; k++) r = advance(def, st);
  return st;
}

test("a multi-select shown and left empty is recorded as an empty list; one never shown is not", () => {
  const st = run(1);
  assert.deepEqual(st.answers.m, [], "shown, nothing ticked");
  assert.deepEqual(st.answers.d, [], "a multi-select dropdown too");
  assert.deepEqual(st.answers.i2, [], "and an image select that allows several");
  assert.equal("n" in st.answers, false, "hidden by its display logic: never shown");
  assert.equal("late" in st.answers, false, "in a branch the respondent did not enter");
  assert.equal("i1" in st.answers, false, "an image select with one answer is not a list");
  assert.equal("g" in st.answers, false, "a grid is not touched");
  assert.equal("t" in st.answers, false, "nor an open end");
});

test("the questions that were shown on the other path are recorded there", () => {
  const st = run(2);
  assert.deepEqual(st.answers.n, []);
  assert.deepEqual(st.answers.late, []);
});

test("an answer that was given is left alone", () => {
  assert.deepEqual(run(1, [2]).answers.m, [2]);
});

test("an empty list is still no answer to the logic", () => {
  const st = run(1);
  const ctx = { def, state: st };
  const rule = (operator: string, value?: unknown) => ({ type: "rule" as const, source: { kind: "question" as const, ref: "M" }, operator, ...(value !== undefined ? { value } : {}) }) as never;
  assert.equal(evaluateCondition(rule("answered"), ctx), false);
  assert.equal(evaluateCondition(rule("unanswered"), ctx), true);
  assert.equal(evaluateCondition(rule("selected", 1), ctx), false);
  assert.equal(evaluateCondition(rule("notSelected", 1), ctx), true);
});
