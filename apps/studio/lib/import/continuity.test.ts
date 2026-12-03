import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { continuityAnswer, earlierWave, readDefinition, readFixes } from "./continuity.ts";

/* I7 — from an uploaded earlier wave to the report and the fixed survey. */
const def = (codes: number[]) => SurveyDefinition.parse({
  meta: { id: "t", code: "T", title: "Tracker", version: "1", schemaVersion: 1, status: "draft" },
  questions: [
    { id: "q1", code: "Q1", variableName: "SAT", type: "single_select", text: "How satisfied are you?", options: ["Very dissatisfied", "Dissatisfied", "Satisfied", "Very satisfied"].map((label, i) => ({ code: codes[i], label })) },
    { id: "q2", code: "Q2", variableName: "AGE", type: "numeric", text: "How old are you?" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q1", "q2"] }, { type: "end", id: "e", status: "complete" }],
});
const csv = (text: string) => new TextEncoder().encode(text);

test("a data file is read as the earlier wave, and a file that is neither data nor a questionnaire says so", async () => {
  const w = await earlierWave(csv("respid,SAT,AGE,weight\n1,4,33,1\n2,1,51,1\n3,3,40,1\n"), "wave1.csv");
  assert.ok(!("error" in w));
  assert.deepEqual(w.book.variables.map((v) => v.name), ["SAT", "AGE"]);
  assert.match(w.read, /a data file with 2 variables over 3 rows, without a codebook/);
  const bad = await earlierWave(new Uint8Array([0, 1, 2, 3, 4, 5, 250, 251]), "thing.bin");
  assert.ok("error" in bad);
});

test("the report, then the fix applied and the report run again; a fix the comparison did not propose is refused", async () => {
  const earlier = { book: { source: "questionnaire" as const, variables: [{ name: "SAT", label: "How satisfied are you?", text: "How satisfied are you?", responseType: "single_select", values: [["1", "Very dissatisfied"], ["2", "Dissatisfied"], ["3", "Satisfied"], ["4", "Very satisfied"]] as [string, string][] }] }, read: "w1" };
  const now = def([4, 3, 2, 1]);
  const first = continuityAnswer(earlier, now);
  assert.equal(first.report.summary.breaks, 1);
  assert.equal(first.report.fixes.length, 1);
  assert.equal(first.applied, undefined);
  const fixed = continuityAnswer(earlier, now, first.report.fixes);
  assert.equal(fixed.report.summary.breaks, 0);
  assert.deepEqual(fixed.applied!.definition.questions[0]!.options!.map((o) => o.code), [1, 2, 3, 4]);
  assert.equal(fixed.applied!.applied.length, 1);
  const forged = continuityAnswer(earlier, now, [{ type: "rename_variable", from: "AGE", to: "HACKED" }]);
  assert.equal(forged.applied!.applied.length, 0);
  assert.match(forged.applied!.refused[0]!.reason, /not one of the fixes/);
  assert.ok(forged.applied!.definition.questions.some((q) => q.variableName === "AGE"));
});

test("what is sent is checked before it is used", () => {
  assert.ok("error" in readDefinition(null));
  assert.ok("error" in readDefinition("{"));
  assert.ok("error" in readDefinition(JSON.stringify({ meta: 1 })));
  assert.ok(!("error" in readDefinition(JSON.stringify(def([1, 2, 3, 4])))));
  assert.ok("error" in readFixes("[{\"type\":\"drop_table\"}]"));
  assert.ok("error" in readFixes("{}"));
  assert.deepEqual(readFixes("[{\"type\":\"rename_variable\",\"from\":\"A\",\"to\":\"B\"}]"), [{ type: "rename_variable", from: "A", to: "B" }]);
});
