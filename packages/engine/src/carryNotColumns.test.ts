/**
 * CARRY-FORWARD FROM A GRID, 2026-12-10: "the rows NOT answered with this column" (`notColumns`), a source grid whose
 * own rows are carried, and the publish check on a scale that is another grid's answered rows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type Condition } from "@rescript/schema";
import { createResponseState, effectiveQuestion, evaluateCondition, lintQuestionLogic } from "./index.js";

const opts = (...ls: string[]) => ls.map((l, i) => ({ code: i + 1, label: l }));
function survey() {
  return SurveyDefinition.parse({
    meta: { id: "s", code: "S", title: "T" },
    questions: [
      { id: "seen", code: "SEEN", variableName: "SEEN", type: "multi_select", text: "Visited", options: opts("North", "South", "East", "West") },
      { id: "rate", code: "RATE", variableName: "RATE", type: "matrix_single", text: "Rate", options: opts("Poor", "Fair", "Good"), carryForward: { sourceQuestionId: "seen", filter: "selected", into: "rows" } },
      { id: "again", code: "AGAIN", variableName: "AGAIN", type: "matrix_single", text: "Why not good?", options: opts("Price", "Service"), carryForward: { sourceQuestionId: "rate", filter: "displayed", into: "rows", notColumns: [3] } },
      { id: "pick", code: "PICK", variableName: "PICK", type: "single_select", text: "Which of the poor ones is worst?", options: [{ code: 99, label: "None" }], carryForward: { sourceQuestionId: "rate", filter: "answered_rows", into: "options", columns: [1], keepOwn: true } },
      { id: "last", code: "LAST", variableName: "LAST", type: "open_text", text: "Why West?", displayLogic: { type: "rule", source: { kind: "question", ref: "pick" }, operator: "selected", value: 4 } as Condition },
    ],
    flow: [{ type: "page", id: "p1", questionIds: ["seen"] }, { type: "page", id: "p2", questionIds: ["rate"] }, { type: "page", id: "p3", questionIds: ["again", "pick", "last"] }],
  });
}

test("notColumns: the rows shown that were not answered with the column — an unanswered row counts as not answered", () => {
  const def = survey(); const state = createResponseState(def, { seed: 1 });
  const rows = (id: string) => effectiveQuestion(def.questions.find((q) => q.id === id)!, { def, state }).rows.map((r) => String(r.code));
  state.answers.seen = [1, 2, 4];
  assert.deepEqual(rows("rate"), ["1", "2", "4"]);
  state.answers.rate = { 1: 1, 2: 3 };
  assert.deepEqual(rows("again"), ["1", "4"], "South was answered Good; West was shown and left empty");
  state.answers.rate = { 1: 3, 2: 3, 4: 3 };
  assert.deepEqual(rows("again"), []);
});

test("a grid whose rows are carried is still a grid of rows to the question that carries on from it", () => {
  const def = survey(); const state = createResponseState(def, { seed: 1 });
  state.answers.seen = [2, 4]; state.answers.rate = { 2: 1, 4: 1 };
  const pick = effectiveQuestion(def.questions.find((q) => q.id === "pick")!, { def, state });
  assert.deepEqual(pick.options.map((o) => [String(o.code), o.label]), [["2", "South"], ["4", "West"], ["99", "None"]], "the rows answered Poor, under their own codes and labels — not the scale points");
  state.answers.pick = 4;
  assert.equal(evaluateCondition(def.questions.find((q) => q.id === "last")!.displayLogic, { def, state }), true);
});

test("the publish check accepts a code that arrives through a grid's answered rows, themselves carried", () => {
  const def = survey(); const last = () => def.questions.find((q) => q.id === "last")!;
  const errors = () => lintQuestionLogic(def, last()).filter((i) => i.level === "error").map((i) => i.message);
  assert.deepEqual(errors().filter((m) => /has no option coded/.test(m)), [], "PICK = 4 is West, carried from SEEN through RATE's rows");
  (last().displayLogic as { value: unknown }).value = 7;
  assert.ok(errors().some((m) => /PICK has no option coded “7”/.test(m)), "a code nobody can carry is still an error");
});
