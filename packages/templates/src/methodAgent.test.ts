import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { STUDY_METHODOLOGIES, applySurveyActions, sampleInputsFor } from "@rescript/engine";
import { methodProject, projectTypeFor, PROJECT_TYPES } from "./methodAgent.js";

/* A12 (2026-12-02): seven project types planned end to end, checked on the survey the plan would produce. */
const empty = () => SurveyDefinition.parse({ meta: { id: "m", code: "M", title: "M", version: "1" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });
const inputsFor = (id: string) => sampleInputsFor(STUDY_METHODOLOGIES.find((m) => m.id === PROJECT_TYPES.find((p) => p.id === id)!.methodology)!);

test("a required input that was not given is asked for; nothing is built from example values", () => {
  for (const p of PROJECT_TYPES) {
    const r = methodProject(empty(), p.id, {});
    assert.equal(r.ready, false, p.id);
    assert.ok(r.needs.length >= 2 && r.needs.some((n) => n.key === "objective"), `${p.id}: ${r.needs.map((n) => n.key)}`);
    assert.equal(r.actions.length, 0);
    assert.equal(r.result, null);
    assert.ok(r.steps.every((s) => s.status === "needs_input"));
  }
});

test("each of the seven types builds: the design, the method's block, demographics, the method's analysis; the actions apply as given", () => {
  const wantTest: Record<string, string[]> = { conjoint: ["hb", "conjoint_utilities"], maxdiff: ["maxdiff_scores"], concept_test: ["sequential_monadic"], pricing: ["pricing"], segmentation: ["factor", "cluster"], nps_drivers: ["nps", "driver_analysis"], brand_tracker: ["brand_funnel"] };
  for (const p of PROJECT_TYPES) {
    const r = methodProject(empty(), p.id, { objective: "Find the option to take forward", inputs: inputsFor(p.id) });
    assert.equal(r.ready, true, `${p.id}: ${JSON.stringify(r.checks.filter((c) => !c.passed))}`);
    assert.ok(r.result && r.result.questions.length >= 3, p.id);
    assert.equal(r.result!.research?.objective, "Find the option to take forward");
    assert.equal(r.result!.research?.sampleSize, r.sample.completes);
    const methods = (r.result!.research?.analysisPlan?.tests ?? []).map((t) => t.method);
    for (const m of wantTest[p.id]) assert.ok(methods.includes(m as never), `${p.id}: ${m} not in ${methods}`);
    assert.ok(r.result!.questions.some((q) => q.code === "D_AGE") && r.result!.questions.some((q) => q.code === "D_GENDER"), `${p.id}: demographics`);
    /* what "approve the build" applies is exactly what was checked */
    const again = applySurveyActions(empty(), r.actions);
    assert.deepEqual(again.errors, [], p.id);
    assert.equal(again.def.questions.length, r.result!.questions.length);
    assert.ok(r.checks.find((c) => c.label === "Every step of the build applies")!.passed);
    assert.ok(r.minutes && r.minutes.typical > 0);
    assert.ok(r.report.length >= 4);
  }
});

test("publishing, ordering sample and exporting data ask at every autonomy level; quota targets are a question, never a guess", () => {
  for (const autonomy of ["ask_everything", "checkpoints", "run_to_fieldwork", "run_until_spend_or_publish"] as const) {
    const r = methodProject(empty(), "concept_test", { objective: "Pick a concept", inputs: inputsFor("concept_test"), autonomy });
    for (const tool of ["deployment.deploy_version", "recruitment.order", "data.export"]) assert.equal(r.steps.find((s) => s.tool === tool)!.decision.action, "ask", `${autonomy} ${tool}`);
    const quota = r.steps.find((s) => s.title === "Quota targets")!;
    assert.equal(quota.status, "needs_input");
    assert.ok(!(r.result!.quotas ?? []).length, "no quota is invented");
  }
  const free = methodProject(empty(), "concept_test", { objective: "Pick a concept", inputs: inputsFor("concept_test"), autonomy: "run_until_spend_or_publish" });
  const asked = methodProject(empty(), "concept_test", { objective: "Pick a concept", inputs: inputsFor("concept_test"), autonomy: "ask_everything" });
  assert.ok(free.steps.filter((s) => s.decision.action === "ask").length < asked.steps.filter((s) => s.decision.action === "ask").length);
});

test("the sample is the method's, per cell where it says so; a smaller one given is kept and said to be short; demographics are not added twice", () => {
  const three = methodProject(empty(), "concept_test", { objective: "o", inputs: { concepts: ["A", "B", "C"] } });
  const m = STUDY_METHODOLOGIES.find((x) => x.id === "sequential_monadic")!;
  assert.equal(three.sample.completes, m.sample.min * (m.sample.perCell ? 3 : 1));
  const small = methodProject(empty(), "pricing", { objective: "o", inputs: { product: "the kettle", sample: 50 } });
  assert.equal(small.sample.completes, 50);
  assert.match(small.sample.why, /fewer than the method needs/);
  const second = methodProject(small.result!, "nps_drivers", { inputs: { product: "the kettle" } });
  assert.equal(second.ready, true, "the objective already recorded is used");
  assert.equal(second.result!.questions.filter((q) => q.code === "D_AGE").length, 1);
  assert.ok(!second.steps.some((s) => s.title === "Add demographics for the banner"));
  const demand = methodProject(empty(), "pricing", { objective: "o", inputs: { product: "the kettle", prices: [5, 10, 15] }, pricing: "demand" });
  assert.equal(demand.methodology.id, "gabor_granger");
});

test("projectTypeFor reads the type from the words; the named method wins over the word pricing", () => {
  assert.equal(projectTypeFor("plan a conjoint project on pricing and features"), "conjoint");
  assert.equal(projectTypeFor("a MaxDiff project"), "maxdiff");
  assert.equal(projectTypeFor("pricing project"), "pricing");
  assert.equal(projectTypeFor("NPS drivers project"), "nps_drivers");
  assert.equal(projectTypeFor("brand tracker project"), "brand_tracker");
  assert.equal(projectTypeFor("a survey about cats"), null);
});
