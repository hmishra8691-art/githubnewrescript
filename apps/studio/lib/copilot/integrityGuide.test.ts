import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { integrityBlock, integrityIntent } from "./integrityGuide.ts";

test("a request about a grid's labels or a question's type is recognised; ordinary requests are not", () => {
  for (const s of ["Numeric Matrix is displaying Column 1 as a Single Select Grid", "the grid shows Option 1, Option 2 instead of my column labels", "why are the matrix column labels wrong?", "audit the question types in this survey", "check that every question type is correct", "Q7 grid is rendered as single select", "मैट्रिक्स में कॉलम लेबल गलत दिख रहे हैं"]) assert.equal(integrityIntent(s), true, s);
  for (const s of ["Add a 5-point satisfaction grid for the three brands", "Translate the survey to Hindi", "Add a screener on age", "Make Q3 required"]) assert.equal(integrityIntent(s), false, s);
});

const q = (over: Record<string, unknown>) => ({ id: "g", code: "Q7", variableName: "Q7", type: "composite", variant: "matrix.numeric", text: "How many?", options: [], rows: [{ code: "r1", label: "Harbour Blend", flags: [], validation: [], required: false }], columns: [], validation: [], required: false, skipLogic: [], settings: { readOnly: false, hidden: false }, ...over });
const def = (over: Record<string, unknown>) => SurveyDefinition.parse({ meta: { id: "m", code: "M", title: "M", version: "1" }, questions: [q(over)], flow: [{ type: "page", id: "p", questionIds: ["g"] }] });

test("the block names the question, its type, what was expected, what was found and the correction", () => {
  const b = integrityBlock(def({ columns: [
    { id: "c1", label: "Old scale", responseType: "single", variableStem: "Q7", options: [{ code: 1, label: "Poor" }, { code: 2, label: "Good" }], validation: [], readOnly: false },
    { id: "c2", label: "Cups per week", responseType: "numeric", variableStem: "Q7_C2", options: [], validation: [], readOnly: false }] }));
  assert.match(b, /1 questions read: 1 error, 0 warning/);
  assert.match(b, /ERROR Q7 \(Numeric Matrix \(composite\)\) \[column-type\]: Q7 is a Numeric Matrix, but its column “Old scale” is a single column/);
  assert.match(b, /Expected: numeric columns\. Found: column “Old scale” is single\. Correction: Make the column numeric/);
  assert.match(b, /do not say a grid "now renders correctly"/);
});

test("a survey in good order says so, and invents nothing", () => {
  const b = integrityBlock(def({ columns: [{ id: "c1", label: "Cups per week", responseType: "numeric", variableStem: "Q7_C1", options: [], validation: [], readOnly: false }] }));
  assert.match(b, /nothing found: every question's type, variant, columns and labels agree/);
  assert.doesNotMatch(b, /ERROR|WARNING/);
});
