import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { applySurveyActions, estimateTaskSize, researchTraceability } from "@rescript/engine";
import { genericPlanner, coverageGaps, partMissing, MAX_COVERAGE_ROUNDS, STUDY_ORDER } from "./generic.ts";
import { runTaskInProcess } from "../testing.ts";

/**
 * A RESEARCH STUDY, PART BY PART (2026-12-31). The request that used to be one model call — "develop the framework,
 * the hypotheses and the analysis plan, then design the questionnaire" — is planned as one step per part, run in
 * order on the real task engine (memory store, the stand-in model), checked for coverage, repaired, and ended only
 * when nothing is missing or with the list of what is.
 */
const empty = () => SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "S", version: "1" }, questions: [], flow: [] });
const REQUEST = "Develop a research framework, hypotheses, a sampling plan and a statistical analysis plan for a study of brand loyalty, then design the questionnaire with skip logic";
const stepsOf = async (r: Awaited<ReturnType<typeof runTaskInProcess>>) => (await r.store.load(r.task.id))!.steps;

test("the request is a task, and the plan has one step per part in the order they depend on each other", async () => {
  const d = estimateTaskSize({ message: REQUEST, survey: empty() });
  assert.equal(d.task, true);
  assert.equal(d.kind, "research");
  const p = await genericPlanner.plan({ message: REQUEST, survey: empty() as never, ai: (async () => ({})) as never });
  const parts = p.steps.filter((s) => s.kind === "copilot.part");
  assert.deepEqual(parts.map((s) => s.input.part), ["framework", "hypotheses", "sampling", "survey", "quotas_logic", "analysis_plan"]);
  assert.deepEqual(parts.map((s) => s.input.part), STUDY_ORDER);
  for (let i = 1; i < parts.length; i++) assert.deepEqual(parts[i].dependsOn, [parts[i - 1].id], `${parts[i].id} waits for ${parts[i - 1].id}`);
  const last = p.steps.at(-1)!;
  assert.equal(last.kind, "copilot.coverage");
  assert.deepEqual(last.dependsOn, [parts.at(-1)!.id]);
  for (const s of parts) assert.ok(s.title.length > 10 && !/^part_/.test(s.title), "each step has a readable title");
});

test("only the parts asked for are planned", async () => {
  const p = await genericPlanner.plan({ message: "Create the hypotheses and an analysis plan for this study", survey: empty() as never, ai: (async () => ({})) as never });
  assert.deepEqual(p.steps.map((s) => s.kind === "copilot.part" ? s.input.part : s.kind), ["hypotheses", "analysis_plan", "copilot.coverage"]);
});

test("run to the end: every part is written once, in order, and the study has no gap", async () => {
  const r = await runTaskInProcess({ message: REQUEST, definition: empty() });
  assert.equal(r.task.status, "completed", `${r.task.status}: ${JSON.stringify(r.task.blocked ?? null)}`);
  const steps = await stepsOf(r);
  const live = steps.filter((s) => s.status !== "tombstoned");
  assert.ok(live.every((s) => s.status === "completed"), live.map((s) => `${s.stepId}:${s.status}`).join(" "));
  assert.equal(r.calls, 6, "one model call per part, none for the check");
  const def = r.task.deliverable as unknown as ReturnType<typeof empty> | null;
  const final = (def && (def as { questions?: unknown[] }).questions ? def : null);
  const built = final ?? (() => { let d = empty(); for (const s of live) { const a = (s.output as { actions?: never[] } | null)?.actions ?? []; if (a.length) d = applySurveyActions(d, a).def; } return d; })();
  assert.equal(built.questions.length, 2);
  assert.equal(built.research?.hypotheses.length, 1);
  assert.ok(built.research?.objective);
  assert.match(built.research?.methodology ?? "", /n = 400/);
  assert.equal((built.research as { analysisPlan?: { tests: unknown[] } }).analysisPlan?.tests.length, 1);
  assert.deepEqual(coverageGaps(built, ["survey", "analysis_plan"]), []);
});

test("a hypothesis nothing measures is found, repaired by one extra step, and checked again", async () => {
  const r = await runTaskInProcess({ message: `${REQUEST} [fake: leave a gap]`, definition: empty() });
  assert.equal(r.task.status, "completed", `${r.task.status}: ${JSON.stringify(r.task.blocked ?? null)}`);
  const steps = await stepsOf(r);
  const kinds = steps.filter((s) => s.status === "completed").map((s) => s.kind);
  assert.equal(kinds.filter((k) => k === "copilot.repair_coverage").length, 1, kinds.join(" "));
  assert.equal(kinds.filter((k) => k === "copilot.coverage").length, 1, "the check that passed is the one after the repair");
  assert.equal(kinds.filter((k) => k === "copilot.part").length, 6, "no part was written twice");
  assert.equal(r.calls, 7, "six parts and one repair");
  const fix = steps.find((s) => s.kind === "copilot.repair_coverage")!;
  assert.match(fix.title ?? "", /^Close \d+ gaps?: /);
});

test("a study that cannot be repaired ends saying what is missing, after two rounds, not as done", async () => {
  const r = await runTaskInProcess({ message: `${REQUEST} [fake: never repaired]`, definition: empty() });
  const steps = await stepsOf(r);
  assert.equal(steps.filter((s) => s.kind === "copilot.repair_coverage" && s.status === "completed").length, MAX_COVERAGE_ROUNDS);
  const last = steps.filter((s) => s.kind === "copilot.coverage" && s.status === "completed").at(-1)!;
  const v = (last.output as { validation?: { ok: boolean; errors: string[] } }).validation!;
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /^H2\b/.test(e)), v.errors.join(" | "));
  assert.notEqual(r.task.status, "completed", "a study with a hypothesis nothing measures is not reported as complete");
  assert.equal(steps.filter((s) => s.kind === "copilot.part" && s.status === "completed").length, 6, "the parts already written are kept, not rewritten");
});

test("what each part must leave behind", () => {
  const a = empty();
  assert.equal(partMissing("framework", a, a), "no objective was recorded");
  const f = applySurveyActions(a, [{ op: "set_research", objective: "O", constructs: [{ name: "Trust", role: "independent", definition: "d" }] }] as never).def;
  assert.equal(partMissing("framework", a, f), null);
  assert.equal(partMissing("hypotheses", f, f), "no hypothesis was recorded");
  const h = applySurveyActions(f, [{ op: "add_hypothesis", text: "Trust raises loyalty" }] as never).def;
  assert.equal(partMissing("hypotheses", f, h), null);
  assert.equal(partMissing("survey", h, h), "no question was created");
  assert.equal(partMissing("analysis_plan", h, h), "no test or crosstab was planned");
  assert.equal(partMissing("sampling", h, h), "the population or the sampling approach was not recorded");
  assert.ok(researchTraceability(h).gaps.some((g) => g.code === "hypothesis_unmeasured"));
  assert.deepEqual(coverageGaps(h, ["hypotheses"]), [], "a task that was not asked for a questionnaire does not report its absence");
  assert.ok(coverageGaps(h, ["hypotheses", "survey"]).length > 0);
});
