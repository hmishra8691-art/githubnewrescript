import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { specialistReview, REVIEWERS } from "./specialistReview.js";

/* A9 (2026-12-02): four reviewers over the engine's own checks, with scores, criteria and disagreements. */
const scale = [1, 2, 3, 4, 5].map((c) => ({ code: String(c), label: `Point ${c}` }));
const rows = Array.from({ length: 16 }, (_, i) => ({ code: `r${i}`, label: `Statement ${i}` }));
const build = (research?: unknown, extraQs: Record<string, unknown>[] = [], pages: string[][] = []) => SurveyDefinition.parse({
  meta: { id: "sr", code: "SR", title: "Specialists", version: "1" },
  questions: [
    { id: "q_sat", code: "Q1", variableName: "SAT", type: "matrix_single", text: "How satisfied are you with each of these?", rows, options: scale, required: true },
    { id: "q_age", code: "Q2", variableName: "AGE", type: "single_select", text: "Your age group", options: [{ code: "1", label: "18 to 34" }, { code: "2", label: "35 or older" }], required: true },
    { id: "q_extra", code: "Q3", variableName: "EXTRA", type: "matrix_single", text: "And how do you rate each of these?", rows, options: scale, required: true },
    ...extraQs,
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q_sat"] }, { type: "page", id: "p2", questionIds: ["q_age"] }, { type: "page", id: "p3", questionIds: ["q_extra"] }, ...pages.map((ids, i) => ({ type: "page", id: `px${i}`, questionIds: ids })), { type: "end", id: "e", status: "complete" }],
  ...(research ? { research } : {}),
});
const research = {
  hypotheses: ["Satisfaction differs by age"],
  constructs: [{ name: "Satisfaction", role: "dependent", questionIds: ["q_sat"] }, { name: "Age", role: "independent", questionIds: ["q_age"] }],
  analysis: [], assumptions: [], sources: [],
  analysisPlan: { crosstabs: [{ id: "xt_1", rows: ["SAT"], columns: ["AGE"], priority: 1, hypotheses: ["H1"], reason: "SAT by AGE" }], tests: [], derived: [], segments: [] },
};

test("four reviewers, each with a rubric of criteria, a score by the stated arithmetic, and passed criteria listed too", () => {
  const r = specialistReview(build(research));
  assert.deepEqual(r.reviewers.map((x) => x.reviewer), REVIEWERS.map((x) => x.id));
  for (const x of r.reviewers) {
    assert.ok(x.criteria.length >= 3);
    const lost = x.criteria.filter((c) => c.checked).flatMap((c) => c.findings).reduce((s, f) => s + ({ critical: 25, warning: 10, suggestion: 3 } as const)[f.severity], 0);
    assert.equal(x.score, Math.max(0, 100 - lost), x.reviewer);
    assert.ok(x.criteria.some((c) => c.passed), `${x.reviewer} lists what passed`);
  }
  assert.equal(r.overall, Math.round(r.reviewers.reduce((s, x) => s + x.score, 0) / 4));
  const effort = r.reviewers.find((x) => x.reviewer === "respondent")!.criteria.find((c) => c.id === "effort")!;
  assert.equal(effort.findings.filter((f) => /grid of 16 rows/.test(f.message)).length, 2, "both long grids are the advocate's");
  assert.match(r.rubric, /not opinion/);
  assert.ok(r.coverageShare !== null && r.coverageShare > 0);
});

test("a disagreement: the advocate would cut down a grid the hypothesis and the plan read; one nothing reads is an agreed cut", () => {
  const r = specialistReview(build(research));
  const sat = r.disagreements.filter((d) => d.questionId === "q_sat");
  assert.deepEqual(sat.map((d) => d.needs.reviewer).sort(), ["analyst", "methodologist"]);
  assert.ok(sat.find((d) => d.needs.reviewer === "analyst")!.needs.because.length > 0);
  assert.ok(!r.disagreements.some((d) => d.questionId === "q_extra"));
  assert.deepEqual(r.agreedCuts.map((c) => c.questionId), ["q_extra"]);
  assert.match(r.agreedCuts[0].why, /Nothing in the survey reads it/);
  /* without the research design, nothing reads the satisfaction grid either: no disagreement, two agreed cuts */
  const bare = specialistReview(build());
  assert.equal(bare.disagreements.length, 0);
  assert.deepEqual(bare.agreedCuts.map((c) => c.questionId).sort(), ["q_extra", "q_sat"]);
});

test("a very large survey: path coverage is said not to have run, and is not scored", () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, code: `M${i}`, variableName: `M${i}`, type: "single_select", text: `Question ${i}`, options: scale, required: true }));
  const r = specialistReview(build(research, many, many.map((q) => [q.id as string])), { largeAt: 5 });
  const cov = r.reviewers.find((x) => x.reviewer === "programmer")!.criteria.find((c) => c.id === "coverage")!;
  assert.equal(cov.checked, false);
  assert.match(cov.findings[0].message, /not run in this review/);
  assert.equal(r.coverageShare, null);
});
