import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { ALWAYS_EXPLICIT, AUTONOMY_LEVELS, STUDY_STAGES, approve, checkpoint, compareRuns, createStudyRun, decideStep, readStudyRun, requestStep, resumePoint, setAutonomy, stageGate, type Autonomy, type StudyFacts } from "./studyRun.js";
import type { ToolRisk } from "./toolRegistry.js";

/* A11 (2026-12-02): the study run — stages, checkpoints, four autonomy levels, spend and publish always asked. */
const T = (h: number) => new Date(Date.UTC(2026, 11, 2, h));
const def = SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Study", version: "1" },
  questions: [{ id: "q1", code: "Q1", variableName: "SAT", type: "single_select", text: "How satisfied are you?", options: [{ code: "1", label: "Very" }, { code: "2", label: "Not" }], required: true }],
  flow: [{ type: "page", id: "p1", questionIds: ["q1"] }, { type: "end", id: "e", status: "complete" }],
  research: { objective: "Understand satisfaction", hypotheses: ["Satisfaction is high"], constructs: [], analysis: [], assumptions: [], sources: [], sampleSize: 100, analysisPlan: { crosstabs: [{ id: "x1", rows: ["SAT"], columns: ["SAT"], priority: 1, hypotheses: ["H1"], reason: "SAT" }], tests: [], derived: [], segments: [] } },
});
const ALL: StudyFacts = { live: true, completes: 120, softLaunchTarget: 20, coverageShare: 100, pretestWarnings: 0, awaitingReview: 0, analysesRun: 3, deliverables: 1 };

test("spending, publishing, deleting data for good and sending data outside ask at every autonomy level; reading never asks", () => {
  for (const a of AUTONOMY_LEVELS) for (const stage of STUDY_STAGES) {
    for (const risk of ALWAYS_EXPLICIT) assert.equal(decideStep({ autonomy: a.id, stage }, { risk }).action, "ask", `${a.id} ${stage} ${risk}`);
    assert.equal(decideStep({ autonomy: a.id, stage }, { risk: "read" }).action, "auto");
  }
});

test("the four levels, step by step", () => {
  const at = (autonomy: Autonomy, stage: (typeof STUDY_STAGES)[number], risk: ToolRisk) => decideStep({ autonomy, stage }, { risk }).action;
  assert.equal(at("ask_everything", "design", "draft"), "ask");
  assert.equal(at("checkpoints", "design", "draft"), "auto");
  assert.equal(at("checkpoints", "cleaning", "data"), "ask");
  assert.equal(at("run_to_fieldwork", "programming", "destructive_draft"), "auto");
  assert.equal(at("run_to_fieldwork", "cleaning", "data"), "ask");
  assert.equal(at("run_until_spend_or_publish", "cleaning", "data"), "auto");
  assert.match(decideStep({ autonomy: "run_until_spend_or_publish", stage: "fieldwork" }, { risk: "spend", tool: "recruitment.order" }).because, /always waits for your explicit approval/);
});

test("a gate with a fact nobody supplied does not pass; one with everything passes", () => {
  for (const stage of STUDY_STAGES) {
    assert.ok(stageGate(stage, def, ALL).every((c) => c.passed), `${stage}: ${JSON.stringify(stageGate(stage, def, ALL))}`);
    if (stage !== "design" && stage !== "programming") assert.ok(stageGate(stage, def, {}).some((c) => !c.passed && /Not known here/.test(c.detail)), stage);
  }
  const bare = SurveyDefinition.parse({ ...def, research: undefined });
  assert.ok(!stageGate("design", bare, ALL).every((c) => c.passed), "no objective, no hypotheses, no plan");
  assert.ok(!stageGate("fieldwork", bare, ALL).every((c) => c.passed), "no planned sample size: fieldwork needs a person");
});

test("“run until spend or publish” moves through every stage on its own when each gate passes; the study ends complete", () => {
  let run = createStudyRun("s1", "run_until_spend_or_publish", T(0), "u1");
  for (let i = 0; i < STUDY_STAGES.length; i++) run = checkpoint(run, def, ALL, T(i + 1));
  const r = resumePoint(run);
  assert.equal(r.complete, true);
  assert.equal(run.checkpoints.length, 8);
  assert.ok(run.checkpoints.every((c) => c.decision === "advanced_automatically" && c.passed));
  assert.equal(run.pending.length, 0);
});

test("“ask at each stage” holds after a passed gate until a person approves; the approval is on the checkpoint and the log", () => {
  let run = createStudyRun("s1", "checkpoints", T(0));
  run = checkpoint(run, def, ALL, T(1));
  assert.equal(run.stage, "design");
  assert.equal(run.stages.design.status, "awaiting_approval");
  assert.equal(run.pending.length, 1);
  assert.match(run.pending[0].what, /Design to Programming/);
  run = checkpoint(run, def, ALL, T(2));
  assert.equal(run.pending.length, 1, "asked once, not every time the gate is read");
  run = approve(run, run.pending[0].id, T(3), "u2");
  assert.equal(run.stage, "programming");
  assert.equal(run.checkpoints.find((c) => c.decision === "approved")?.by, "u2");
  assert.ok(run.log.some((e) => e.by === "u2" && /approved/.test(e.what)));
  assert.throws(() => approve(run, "nope", T(4), "u2"), /Nothing is waiting/);
});

test("“run until fieldwork”: design, programming and testing run through; moving into the soft launch waits", () => {
  let run = createStudyRun("s1", "run_to_fieldwork", T(0));
  run = checkpoint(run, def, ALL, T(1));
  run = checkpoint(run, def, ALL, T(2));
  assert.equal(run.stage, "testing");
  run = checkpoint(run, def, ALL, T(3));
  assert.equal(run.stage, "testing");
  assert.equal(run.pending[0]?.kind, "advance_stage");
});

test("a gate that does not pass is recorded and the run stays; a step that must ask waits on the list", () => {
  let run = createStudyRun("s1", "run_until_spend_or_publish", T(0));
  run = checkpoint(run, def, ALL, T(1));
  run = checkpoint(run, def, ALL, T(2));
  run = checkpoint(run, def, { coverageShare: 60, pretestWarnings: 2 }, T(3));
  assert.equal(run.stage, "testing");
  assert.equal(run.checkpoints.at(-1)!.decision, "not_passed");
  const asked = requestStep(run, { tool: "deployment.deploy_version", risk: "publish", what: "Put version 3 on the live link" }, T(4));
  assert.equal(asked.decision.action, "ask");
  assert.equal(asked.run.pending.at(-1)!.tool, "deployment.deploy_version");
  const free = requestStep(run, { tool: "survey.update_question", risk: "draft", what: "Fix Q1's wording" }, T(4));
  assert.equal(free.pendingId, null);
});

test("autonomy changes are logged and cannot lift the explicit approvals; a stored run is read defensively; two runs compare by stage", () => {
  let run = createStudyRun("s1", "ask_everything", T(0));
  run = setAutonomy(run, "run_until_spend_or_publish", T(1), "u1");
  assert.match(run.log.at(-1)!.what, /still wait for an explicit approval/);
  assert.equal(decideStep(run, { risk: "spend" }).action, "ask");
  assert.throws(() => setAutonomy(run, "everything" as Autonomy, T(2)), /Unknown autonomy/);
  assert.throws(() => createStudyRun("s1", "yolo" as Autonomy, T(0)), /Unknown autonomy/);
  assert.deepEqual(readStudyRun(JSON.parse(JSON.stringify(run))), run);
  assert.equal(readStudyRun({ ...run, version: 2 }), null);
  let b = createStudyRun("s2", "run_until_spend_or_publish", T(0));
  b = checkpoint(b, def, ALL, T(5));
  run = checkpoint(run, def, ALL, T(2));
  const cmp = compareRuns(run, b);
  assert.equal(cmp[0].stage, "design");
  assert.equal(cmp[0].b.hours, 5);
  assert.equal(cmp[0].a.tries, 1);
});
