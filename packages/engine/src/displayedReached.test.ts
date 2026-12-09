import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type Condition } from "@rescript/schema";
import { advance, createResponseState, evaluateCondition, setAnswer, start } from "./index.js";

/*
 * "WAS IT DISPLAYED" KNOWS WHERE THE RESPONDENT HAS BEEN (2026-12-09).
 *
 * Q2 sits inside a branch and has no display logic of its own. A respondent who never enters the branch was never
 * shown Q2 — but the operator read only Q2's display logic, found none, and said "displayed". The flow walk now
 * records the questions it puts on a page the respondent lands on, and the operator reads that.
 */
const opts = (...ls: string[]) => ls.map((l, i) => ({ code: i + 1, label: l }));
const survey = () => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Displayed", version: "1.0" },
  questions: [
    { id: "q1", code: "Q1", variableName: "Q1", type: "single_select", text: "Enter the branch?", options: opts("Yes", "No") },
    { id: "q2", code: "Q2", variableName: "Q2", type: "single_select", text: "Inside the branch", options: opts("A", "B", "C") },
    { id: "q2b", code: "Q2B", variableName: "Q2B", type: "open_text", text: "Shown once Q2 is A", displayLogic: { type: "rule", source: { kind: "question", ref: "q2" }, operator: "selected", value: 1 } },
    { id: "q3", code: "Q3", variableName: "Q3", type: "open_text", text: "After the branch" },
  ],
  flow: [
    { type: "block", id: "b1", title: "One", children: [{ type: "page", id: "p1", questionIds: ["q1"] }] },
    { type: "branch", id: "br", branches: [{ id: "yes", label: "Yes", when: { type: "rule", source: { kind: "question", ref: "q1" }, operator: "selected", value: 1 }, children: [{ type: "page", id: "p2", questionIds: ["q2", "q2b"] }] }], otherwise: [] },
    { type: "block", id: "b3", title: "Three", children: [{ type: "page", id: "p3", questionIds: ["q3"] }] },
    { type: "end", id: "e", status: "complete" },
  ],
});
const displayed = (ref: string, value?: number): Condition => ({ type: "rule", source: { kind: "question", ref }, operator: "displayed", ...(value !== undefined ? { value } : {}) } as unknown as Condition);
const not = (ref: string): Condition => ({ type: "rule", source: { kind: "question", ref }, operator: "notDisplayed" } as unknown as Condition);

test("a question in a branch never entered was not displayed", () => {
  const def = survey(), state = createResponseState(def);
  start(def, state, {});
  assert.equal(evaluateCondition(displayed("q1"), { def, state }), true, "the page the respondent is on");
  assert.equal(evaluateCondition(displayed("q2"), { def, state }), false, "not reached yet");
  setAnswer(def, state, "q1", 2, null);
  advance(def, state, {});
  assert.equal(def.questions.find((q) => q.id === "q3") && state.stepIndex >= 0, true);
  assert.equal(evaluateCondition(displayed("q2"), { def, state }), false, "the branch was not entered: Q2 was never on a page");
  assert.equal(evaluateCondition(not("q2"), { def, state }), true);
  assert.equal(evaluateCondition(displayed("q2", 2), { def, state }), false, "and none of its options was displayed");
  assert.equal(evaluateCondition(displayed("q1"), { def, state }), true, "a page already left stays displayed");
});

test("a question in a branch that was entered was displayed; one an answer on that page brought into view too", () => {
  const def = survey(), state = createResponseState(def);
  start(def, state, {});
  setAnswer(def, state, "q1", 1, null);
  advance(def, state, {});
  assert.equal(evaluateCondition(displayed("q2"), { def, state }), true, "on Q2's page");
  assert.equal(evaluateCondition(displayed("q2", 3), { def, state }), true, "option C was on the screen though not chosen");
  assert.equal(evaluateCondition(displayed("q2b"), { def, state }), false, "Q2B's own display logic has not let it through yet");
  setAnswer(def, state, "q2", 1, null);
  advance(def, state, {});
  assert.equal(evaluateCondition(displayed("q2"), { def, state }), true);
  assert.equal(evaluateCondition(displayed("q2b"), { def, state }), true, "it came into view when Q2 was answered A, on a page since left");
});

test("after a resume the pages-seen trail stands in for the record; a state with no record keeps the old reading", () => {
  const def = survey();
  /* a resumed session: answers restored, the trail restored from the saved navigation, no in-memory record */
  const resumed = createResponseState(def);
  resumed.answers.q1 = 1 as never; resumed.answers.q2 = 2 as never;
  resumed.meta = { __seen: ["p1", "p2"], __visited: ["p1", "p2"] };
  assert.equal(evaluateCondition(displayed("q2"), { def, state: resumed }), true, "p2 is on the trail");
  const skipped = createResponseState(def);
  skipped.answers.q1 = 2 as never;
  skipped.meta = { __seen: ["p1"], __visited: ["p1"] };
  assert.equal(evaluateCondition(displayed("q2"), { def, state: skipped }), false, "p2 is not");
  /* no record of any kind: a calculation over stored answers, a unit test — display logic alone, as before */
  const bare = createResponseState(def);
  assert.equal(evaluateCondition(displayed("q2"), { def, state: bare }), true);
});
