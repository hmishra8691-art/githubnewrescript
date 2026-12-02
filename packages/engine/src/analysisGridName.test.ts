import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { applySurveyActions } from "./surveyActions.js";

/* live eval 2026-12-02: a staged build named a grid's rows "SAT_FOOD" in its analysis plan and needed a repair pass */
const def = SurveyDefinition.parse({
  meta: { id: "g", code: "G", title: "Grid names" },
  questions: [
    { id: "sat", code: "Q5", variableName: "SAT_ATTRS", type: "matrix_single", text: "Rate", rows: [{ code: "r1", label: "Food quality" }, { code: "r2", label: "Service" }], options: [{ code: "1", label: "Poor" }, { code: "2", label: "Good" }] },
    { id: "o", code: "Q6", variableName: "SAT_OVERALL", type: "single_select", text: "Overall", options: [{ code: "1", label: "Poor" }, { code: "2", label: "Good" }] },
  ],
  flow: [{ type: "page", id: "p", questionIds: ["sat", "o"] }, { type: "end", id: "e", status: "complete" }],
});

test("a made-up row name is refused with the grid to name instead; naming the grid is accepted", () => {
  const bad = applySurveyActions(def, [{ op: "add_analysis_test", method: "regression", outcome: "SAT_OVERALL", variables: ["SAT_FOOD"] } as never]);
  assert.equal(bad.errors.length, 1);
  assert.match(bad.errors[0], /names “SAT_FOOD”, which is not a question in this survey — for a grid's rows name the grid itself \(SAT_ATTRS: Food quality, Service\)/);
  const good = applySurveyActions(def, [{ op: "add_analysis_test", method: "regression", outcome: "SAT_OVERALL", variables: ["SAT_ATTRS"] } as never]);
  assert.deepEqual(good.errors, []);
});

test("a survey without grids keeps the short refusal", () => {
  const plain = SurveyDefinition.parse({ ...def, questions: [def.questions[1]], flow: [{ type: "page", id: "p", questionIds: ["o"] }, { type: "end", id: "e", status: "complete" }] });
  const r = applySurveyActions(plain, [{ op: "add_analysis_test", method: "regression", outcome: "SAT_OVERALL", variables: ["NOPE"] } as never]);
  assert.match(r.errors[0], /names “NOPE”, which is not a question in this survey$/);
});
