import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, cond } from "@rescript/schema";
import { debugRun, whyNotShown, compareRuns, simulateRespondent } from "./index.js";

/** The debugger (P10): the same small survey the test-case suite uses, plus a branch and a question with its own condition. */
function survey(extra: Record<string, unknown> = {}) {
  return SurveyDefinition.parse({
    meta: { id: "s1", code: "S1", title: "Screener", version: "1.0" },
    questions: [
      { id: "q_age", code: "Q1", variableName: "AGE", type: "numeric", text: "How old are you?", required: true,
        skipLogic: [{ id: "sk_young", when: cond.rule("q_age", "lt", 18), target: { kind: "terminate", status: "screened" } }] },
      { id: "q_use", code: "Q2", variableName: "USE", type: "single_select", text: "Do you use it?", required: true,
        options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }] },
      { id: "q_often", code: "Q3", variableName: "OFTEN", type: "single_select", text: "How often?",
        options: [{ code: 1, label: "Daily" }, { code: 2, label: "Weekly" }] },
      { id: "q_spend", code: "Q4", variableName: "SPEND", type: "numeric", text: "Monthly spend?" },
      { id: "q_heavy", code: "Q4a", variableName: "HEAVY", type: "open_text", text: "Why so much?", displayLogic: cond.rule("q_spend", "gt", 100) },
      { id: "q_why", code: "Q5", variableName: "WHY", type: "open_text", text: "You said {{Q2}} — why?" },
      { id: "q_old", code: "Q6", variableName: "OLD", type: "open_text", text: "Seniors only" },
      { id: "q_rest", code: "Q7", variableName: "REST", type: "open_text", text: "Everyone else" },
    ],
    calculations: [{ id: "c_annual", targetVariable: "ANNUAL", expression: "SPEND * 12", trigger: "on_page_submit" }],
    flow: [
      { type: "page", id: "p_screen", questionIds: ["q_age", "q_use"] },
      { type: "block", id: "b_usage", title: "Usage", visibleIf: cond.rule("q_use", "eq", 1),
        children: [{ type: "page", id: "p_often", questionIds: ["q_often"] }, { type: "page", id: "p_spend", questionIds: ["q_spend", "q_heavy"] }] },
      { type: "page", id: "p_why", questionIds: ["q_why"] },
      { type: "branch", id: "br_age", branches: [{ id: "arm_old", label: "65 and over", when: cond.rule("q_age", "gte", 65), children: [{ type: "page", id: "p_old", questionIds: ["q_old"] }] }],
        otherwise: [{ type: "page", id: "p_rest", questionIds: ["q_rest"] }] },
      { type: "end", id: "e_done", status: "complete" },
    ],
    ...extra,
  });
}
const USER = { q_age: 34, q_use: 1, q_often: 1, q_spend: 25, q_why: "habit", q_rest: "x" };

test("a walk is recorded page by page, and matches the engine's own walk", () => {
  const def = survey();
  const run = debugRun(def, { answers: USER, seed: 7 });
  const sim = simulateRespondent(def, { answers: USER, seed: 7 });
  assert.deepEqual(run.steps.map((s) => s.pageId), sim.pages.map((p) => p.pageId));
  assert.deepEqual(run.steps.map((s) => s.pageId), ["p_screen", "p_often", "p_spend", "p_why", "p_rest"]);
  assert.equal(run.ended.status, "complete");
  assert.equal(run.paused, false);
});

test("each question says whether it was shown, why, and where its answer came from", () => {
  const run = debugRun(survey(), { answers: USER, seed: 7 });
  const spend = run.steps[2]!;
  const q4 = spend.questions.find((q) => q.code === "Q4")!, q4a = spend.questions.find((q) => q.code === "Q4a")!;
  assert.equal(q4.shown, true); assert.equal(q4.answer, 25); assert.equal(q4.answerFrom, "set");
  assert.equal(q4a.shown, false);
  assert.match(q4a.condition ?? "", /100/);
  assert.match(q4a.trace ?? "", /25/, "the trace carries the value the condition saw");
  const often = debugRun(survey(), { answers: { ...USER, q_often: undefined }, seed: 7 }).steps[1]!.questions[0]!;
  assert.equal(often.answerFrom, "default");
});

test("a calculation that changes is listed on the step where the new value is first seen", () => {
  const run = debugRun(survey(), { answers: USER, seed: 7, watch: ["ANNUAL", "AGE"] });
  const at = run.steps.find((s) => s.changes.some((c) => c.name === "ANNUAL" && c.to === 300))!;
  assert.equal(at.pageId, "p_why", "the calculation runs when the spend page is submitted, so the next page is the first to see it");
  assert.equal(at.changes.find((c) => c.name === "ANNUAL")!.kind, "calculation");
  assert.equal(run.steps[1]!.watch.AGE, 34);
  assert.equal(run.steps[4]!.watch.ANNUAL, 300);
});

test("pages that were passed over carry the reason: the block's condition, or the branch arm taken", () => {
  const run = debugRun(survey(), { answers: { ...USER, q_use: 2 }, seed: 7 });
  assert.deepEqual(run.steps.map((s) => s.pageId), ["p_screen", "p_why", "p_rest"]);
  const over = run.steps[0]!.passedOver;
  assert.deepEqual(over.map((p) => p.pageId), ["p_often", "p_spend"]);
  assert.match(over[0]!.reason, /Usage/);
  assert.ok(over[0]!.trace);
  const young = run.steps[1]!.passedOver.find((p) => p.pageId === "p_old")!;
  assert.match(young.reason, /65 and over/);
  const senior = debugRun(survey(), { answers: { ...USER, q_age: 70, q_old: "y" }, seed: 7 });
  assert.equal(senior.steps.at(-1)!.pageId, "p_old");
  assert.match(senior.steps.at(-1)!.passedOver.find((p) => p.pageId === "p_rest")!.reason, /went into branch/);
});

test("a skip rule that ends the interview is named", () => {
  const run = debugRun(survey(), { answers: { ...USER, q_age: 15 }, seed: 7 });
  assert.equal(run.steps.length, 1);
  assert.equal(run.ended.status, "screened");
  assert.equal(run.steps[0]!.leaving.skips[0]!.questionCode, "Q1");
  assert.match(run.steps[0]!.leaving.skips[0]!.rule, /the end/);
  assert.deepEqual(run.unusedAnswers.sort(), ["Q3", "Q4", "Q5", "Q7"]);
});

test("whyNotShown answers for a question hidden on its page, on a passed-over page, and after the end", () => {
  const def = survey();
  const run = debugRun(def, { answers: { ...USER, q_use: 2 }, seed: 7 });
  assert.match(whyNotShown(def, run, "q_often").sentence, /passed over after step 1.*Usage/);
  assert.equal(whyNotShown(def, run, "q_why").shown, true);
  const user = debugRun(def, { answers: USER, seed: 7 });
  const heavy = whyNotShown(def, user, "q_heavy");
  assert.equal(heavy.shown, false); assert.equal(heavy.step, 2); assert.ok(heavy.trace);
  const young = debugRun(def, { answers: { ...USER, q_age: 15 }, seed: 7 });
  assert.match(whyNotShown(def, young, "q_why").sentence, /skip rule on Q1/);
  assert.match(whyNotShown(def, young, "nope").sentence, /not in the survey/);
});

test("breakpoints stop the walk: on a question, on a page, on a variable", () => {
  const def = survey();
  const q = debugRun(def, { answers: USER, seed: 7, breakpoints: [{ kind: "question", id: "q_spend" }] });
  assert.equal(q.paused, true); assert.equal(q.steps.length, 3); assert.equal(q.ended.status, null);
  assert.match(q.ended.why, /Q4 is shown/);
  assert.match(whyNotShown(def, q, "q_why").sentence, /breakpoint/);
  const p = debugRun(def, { answers: USER, seed: 7, breakpoints: [{ kind: "page", id: "p_often" }] });
  assert.equal(p.steps.length, 2);
  const v = debugRun(def, { answers: USER, seed: 7, breakpoints: [{ kind: "variable", name: "ANNUAL", equals: 300 }] });
  assert.equal(v.steps.at(-1)!.pageId, "p_why");
  const never = debugRun(def, { answers: USER, seed: 7, breakpoints: [{ kind: "question", id: "q_old" }] });
  assert.equal(never.paused, false); assert.equal(never.ended.status, "complete");
});

test("a refused answer stops the walk and says so", () => {
  const def = survey();
  const run = debugRun(def, { answers: { ...USER, q_age: "abc" }, seed: 7 });
  if (run.blocked) { assert.equal(run.blocked.pageId, "p_screen"); assert.match(run.ended.why, /refused/); }
  else assert.equal(run.steps[0]!.questions[0]!.answerFrom, "default", "an answer the engine cannot take is replaced, and marked as not the tester's");
});

test("the same input gives the same steps; after an edit, compareRuns names the step where the runs part", () => {
  const def = survey();
  const a = debugRun(def, { answers: USER, seed: 7 }), b = debugRun(def, { answers: USER, seed: 7 });
  assert.deepEqual(a, b);
  assert.equal(compareRuns(a, b).same, true);
  const edited = structuredClone(def);
  edited.questions.find((q) => q.id === "q_heavy")!.displayLogic = cond.rule("q_spend", "gt", 10) as never;
  const c = debugRun(edited, { answers: USER, seed: 7 });
  const cmp = compareRuns(a, c);
  assert.equal(cmp.same, false); assert.equal(cmp.partsAt, 2);
  assert.match(cmp.sentence, /step 3/);
});
