import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type Condition } from "@rescript/schema";
import { createResponseState, evaluateCondition, resolvePipingText, validateQuestion, parseLogicExpression, formatCondition, lintPipingTokens } from "./index.js";

/*
 * ONE CELL OF A QUOTA (2026-12-08), a system value inside an inline expression, and a condition rule on a grid.
 *
 * A quota imported from a group is one quota with a cell per member. A branch on "this member is full" and a pipe of
 * "this member's count" read the quota's TOTAL, because neither a condition's quota source nor a quota pipe could
 * name a cell. They can now: `rowCode` on the source, `quota.<quota>.<cell>.count` in a pipe.
 */
const survey = () => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Cells", version: "1.0" },
  questions: [
    { id: "q1", code: "S1", variableName: "REGION", type: "single_select", text: "Region", options: [{ code: 1, label: "North" }, { code: 2, label: "South" }] },
    { id: "q2", code: "G1", variableName: "GRID", type: "matrix_single", text: "Rate", options: [{ code: 1, label: "Low" }, { code: 2, label: "High" }], rows: [{ code: "a", label: "A" }, { code: "b", label: "B" }, { code: "c", label: "C" }],
      validation: [{ kind: "condition", message: "Row A must be High.", check: { type: "rule", source: { kind: "question", ref: "q2", rowCode: "a" }, operator: "notSelected", value: 2 } }] },
  ],
  quotas: [{ id: "QG", name: "Region", mode: "hard", cells: [
    { id: "QG_n", label: "North", when: { type: "rule", source: { kind: "question", ref: "q1" }, operator: "selected", value: 1 }, limit: 10, limitType: "count" },
    { id: "QG_s", label: "South", when: { type: "rule", source: { kind: "question", ref: "q1" }, operator: "selected", value: 2 }, limit: 20, limitType: "count" },
  ], onFull: { kind: "terminate" }, countStatus: ["complete"] }],
  flow: [{ type: "block", id: "b1", title: "S", children: [{ type: "page", id: "p1", questionIds: ["q1", "q2"] }] }, { type: "end", id: "e", status: "complete" }],
});
const rule = (rowCode: string | undefined, operator: string, value: number): Condition => ({ type: "rule", source: { kind: "quota", ref: "QG", ...(rowCode ? { rowCode } : {}) }, operator, value } as unknown as Condition);

test("a condition on a quota cell reads that cell; without a cell it reads the quota's total, as before", () => {
  const def = survey(), state = createResponseState(def);
  const counts = { QG: { QG_n: 10, QG_s: 4 } };
  assert.equal(evaluateCondition(rule("QG_n", "gte", 10), { def, state, quotaCounts: counts }), true, "North is full");
  assert.equal(evaluateCondition(rule("QG_s", "gte", 20), { def, state, quotaCounts: counts }), false, "South stands at 4 of 20");
  assert.equal(evaluateCondition(rule(undefined, "gte", 14), { def, state, quotaCounts: counts }), true, "the whole quota: 14");
  assert.equal(evaluateCondition(rule("QG_s", "lt", 20), { def, state, quotaCounts: { QG: { QG_n: 3 } } }), true, "a cell nobody has counted into stands at 0");
  assert.equal(evaluateCondition(rule("QG_s", "lt", 20), { def, state }), true, "and so does a quota with no counts at all");
});

test("the cell survives the expression editor: it prints as quota.<quota>.<cell> and parses back", () => {
  const def = survey();
  const text = formatCondition(def, rule("QG_s", "gte", 20));
  assert.match(text, /quota\.QG\.QG_s/);
  const back = parseLogicExpression(def, text);
  assert.deepEqual(back.errors, []);
  assert.deepEqual((back.condition as unknown as { source: unknown }).source, { kind: "quota", ref: "QG", rowCode: "QG_s" });
  const whole = parseLogicExpression(def, "quota.QG >= 14");
  assert.deepEqual((whole.condition as unknown as { source: unknown }).source, { kind: "quota", ref: "QG" });
});

test("a pipe of one cell's numbers, and a system value inside an inline expression", () => {
  const def = survey(), state = createResponseState(def);
  const ctx = { def, state, quotaCounts: { QG: { QG_n: 10, QG_s: 4 } } };
  assert.equal(resolvePipingText("{{quota.QG.count}}/{{quota.QG.QG_s.count}}/{{quota.QG.QG_s.limit}}/{{quota.QG.QG_s.remaining}}/{{quota.Region.QG_n.status}}", ctx), "14/4/20/16/full");
  assert.equal(resolvePipingText("{{expr: 20 - {{quota.QG.QG_s.count}}}}", ctx), "16", "it read as 20 before: the calc engine does not know a quota");
  assert.equal(resolvePipingText("{{expr: {{quota.QG.count}} * 2}}", ctx), "28");
  assert.deepEqual(lintPipingTokens(def, "{{quota.QG.QG_s.count}}"), []);
  assert.equal(lintPipingTokens(def, "{{quota.QG.nope.count}}").length, 1, "a cell that does not exist is still reported");
});

test("a condition rule on a grid is one verdict, not one per row", () => {
  const def = survey(), state = createResponseState(def);
  const grid = def.questions[1];
  const bad = { a: 1, b: 2, c: 2 };
  state.answers[grid.id] = bad as never;
  const errs = validateQuestion(def, grid, bad, { def, state });
  assert.deepEqual(errs.map((e) => e.message), ["Row A must be High."]);
  const good = { a: 2, b: 1, c: 1 };
  state.answers[grid.id] = good as never;
  assert.deepEqual(validateQuestion(def, grid, good, { def, state }), []);
});
