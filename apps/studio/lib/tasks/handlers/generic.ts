/**
 * THE FALLBACK PLANNER AND ITS STEPS (K1, 2026-10-25) — used when no specialised planner (K2 generation, K3
 * translation, K4 assessment) claims a non-trivial request. It subsumes the old staged build for whatever is left:
 * the request is cut into batches by the deterministic estimate (questions to write, questions to rework), each batch
 * is one small model call that sees only the persisted summary, its own range and the codes already built (never
 * the whole brief again), and a deterministic check closes the plan.
 *
 *   copilot.generate   write questions [from..to] with fixed codes Q<from>..Q<to> (ids stable across batches)
 *   copilot.rework     apply the request to the listed questions only (explanations, rewording, per-question edits)
 *   copilot.turn       one bounded call for a request that cannot be batched (a multi-deliverable remainder)
 *   copilot.check      deterministic: the draft has the requested count, every code is unique, the actions applied
 *   copilot.part       one part of a research study (2026-12-31): the framework, the hypotheses, the sampling plan,
 *                      the questionnaire, its logic, the analysis plan — one call each, in the order they depend on
 *                      each other, each seeing what the parts before it wrote, each checked for what it must leave
 *   copilot.coverage   deterministic: every hypothesis measured by a question, every hypothesis with a planned test,
 *                      every construct measured, every planned analysis reading variables that exist; what is missing
 *                      is given to one repair call (two rounds at most) and checked again before the task says done
 *
 * Every step validates its own actions on the draft before it returns `completed`; a cut-off answer is split in two;
 * an answer in words is retried once with a targeted instruction.
 */
import { applySurveyActions, coerceSurveyActions, estimateTaskSize, listBlocks, researchTraceability, type SurveyAction } from "@rescript/engine";
import type { SurveyDefinition } from "@rescript/schema";
import { neutralizeUntrusted } from "@rescript/ai";
import { COPILOT_REPLY_SCHEMA } from "../../copilot/replySchema.ts";
import { registerStepHandler, registerTaskPlanner } from "../registry.ts";
import { registerFakeResponder } from "../fakeResponders.ts";
import { resultForFailure } from "../failures.ts";
import { summaryFromMessage as summaryOf } from "../engine.ts";
import type { StepContext, StepResult, TaskPlanner, TaskStepSpec } from "../types.ts";

const BATCH_GENERATE = 10;
const BATCH_REWORK = 10;

type Def = SurveyDefinition;
const questionsOf = (d: unknown): Def["questions"] => (d && typeof d === "object" && Array.isArray((d as Def).questions) ? (d as Def).questions : []);

/** the spec line every batch prompt carries (and the fake provider's stand-in reads) */
export const SPEC_TAG = "BATCH_SPEC:";
const specLine = (o: Record<string, unknown>) => `${SPEC_TAG} ${JSON.stringify(o)}`;

export const genericPlanner: TaskPlanner = {
  id: "copilot.generic",
  matches: () => 0.05,
  async plan({ message, survey, summary }) {
    const qs = questionsOf(survey);
    const e = estimateTaskSize({ message, survey: survey as { questions?: unknown[] } });
    const goal = summary?.goal ? summary : summaryOf(message, e.deliverables, e.language);
    const steps: TaskStepSpec[] = [];
    const completion: string[] = [];
    if (e.kind === "generate" || e.kind === "brief") {
      const total = Math.max(1, e.units);
      const start = qs.length + 1;
      /*
       * ONE AFTER ANOTHER (2026-11-07). The batches used to run side by side, each on the survey as it was before
       * any of them — so batch 2 could not see the blocks batch 1 had just made, put its questions in "Core
       * Constructs", and every one was refused ("there is no block") until its attempts ran out. Each batch now
       * depends on the one before, so its draft has every block and code written so far.
       */
      let prev: string | null = null;
      for (let i = 0; i < total; i += BATCH_GENERATE) {
        const from = start + i, to = start + Math.min(total, i + BATCH_GENERATE) - 1;
        const id = `gen_${from}_${to}`;
        steps.push({ id, kind: "copilot.generate", title: `Write questions ${from}–${to}`, dependsOn: prev ? [prev] : [], input: { from, to, units: to - from + 1, range: { from, to }, total: start + total - 1 }, modelTier: "standard", estimate: { inputTokens: 3000, outputTokens: (to - from + 1) * 200, usd: 0 } });
        prev = id;
      }
      completion.push(`questions>=${qs.length + total}`, "unique_codes");
    } else if (e.kind === "per_question" || e.kind === "rework_all" || e.kind === "translate") {
      const scope = e.range ? qs.slice(e.range.from - 1, e.range.to) : qs;
      for (let i = 0; i < scope.length; i += BATCH_REWORK) {
        const batch = scope.slice(i, i + BATCH_REWORK);
        const from = (e.range?.from ?? 1) + i, to = from + batch.length - 1;
        steps.push({ id: `rework_${from}_${to}`, kind: "copilot.rework", title: `Questions ${from}–${to}: ${goal.goal.slice(0, 60)}`, dependsOn: [], input: { codes: batch.map((q) => q.code), units: batch.length, range: { from, to } }, parallelGroup: "batches", modelTier: "standard" });
      }
      completion.push("unique_codes");
    }
    if (e.kind === "research") {
      /* one step per part, each depending on the one before: the hypotheses read the framework, the questions read both, the analysis plan reads the questions */
      const named = e.reasons.map((r) => /^a research study in parts: (.+)$/.exec(r)?.[1]).find(Boolean)?.split(", ") ?? [];
      const parts = STUDY_ORDER.filter((p) => named.includes(p));
      const brief = neutralizeUntrusted(message, { maxChars: 3000 });
      let prev: string | null = null;
      for (const p of parts) {
        steps.push({ id: `part_${p}`, kind: "copilot.part", title: STUDY_PARTS[p].title, dependsOn: prev ? [prev] : [], input: { part: p, brief, units: 1 }, modelTier: p === "survey" ? "standard" : "strong", estimate: { inputTokens: 4000, outputTokens: p === "survey" ? 6000 : 1500, usd: 0 } });
        prev = `part_${p}`;
      }
      if (parts.length) {
        steps.push({ id: "coverage", kind: "copilot.coverage", title: "Check that every hypothesis is measured and has a planned test", dependsOn: [prev!], input: { parts, brief, round: 0 } });
        return { summary: goal, steps, completion: ["unique_codes"] };
      }
    }
    if (!steps.length) steps.push({ id: "turn", kind: "copilot.turn", title: goal.goal.slice(0, 120) || "Do the request", dependsOn: [], input: {}, modelTier: "strong" });
    steps.push({ id: "check", kind: "copilot.check", title: "Check the result", dependsOn: steps.map((s) => s.id), input: { minQuestions: e.kind === "generate" || e.kind === "brief" ? qs.length + Math.max(1, e.units) : 0 } });
    return { summary: goal, steps, completion };
  },
};

/** block titles and ids a definition has (case-insensitive), as the action engine resolves them */
function blockTitles(draft: unknown): Set<string> {
  const out = new Set<string>();
  for (const b of listBlocks(((draft as { flow?: unknown[] })?.flow) ?? [])) { if (b.title) out.add(String(b.title).trim().toLowerCase()); if (b.id) out.add(String(b.id).toLowerCase()); }
  return out;
}

/**
 * A question placed in a block the survey does not have yet gets that block made first, at the point it is first
 * named — instead of the question being refused. Deterministic on the draft the step sees, so the task's replay in
 * plan order makes exactly the same block once.
 */
export function withMissingBlocks(actions: SurveyAction[], draft: unknown): SurveyAction[] {
  const known = blockTitles(draft);
  const out: SurveyAction[] = [];
  for (const a of actions) {
    if (a.op === "create_block") known.add(a.title.trim().toLowerCase());
    const block = a.op === "create_question" ? a.block?.trim() : undefined;
    if (block && !known.has(block.toLowerCase()) && !/^(?:block|section)\s*\d+$/i.test(block)) {
      out.push({ op: "create_block", title: block });
      known.add(block.toLowerCase());
    }
    out.push(a);
  }
  return out;
}

/** the actions of a model reply, refused ones dropped, checked on the draft */
function actionsChecked(value: unknown, draft: unknown): { actions: SurveyAction[]; errors: string[]; rejected: number; created: Set<string> } {
  const raw = value && typeof value === "object" ? (value as { actions?: unknown }).actions : null;
  const coerced = coerceSurveyActions(raw);
  const rejected = coerced.rejected;
  const actions = withMissingBlocks(coerced.actions, draft);
  if (!actions.length) return { actions, errors: [], rejected: rejected.length, created: new Set() };
  const applied = applySurveyActions(draft as Def, actions);
  const okIdx = new Set(applied.results.filter((r) => r.ok).map((r) => r.index));
  /* what the actions really made: the codes in the result that were not in the draft (a renamed code still counts as made) */
  const before = new Set(questionsOf(draft).map((q) => q.code));
  const created = new Set(applied.def.questions.map((q) => q.code).filter((c) => !before.has(c)));
  return { actions: actions.filter((_, i) => okIdx.has(i)), errors: applied.results.filter((r) => !r.ok).map((r) => `${r.description}: ${r.error ?? "refused"}`), rejected: rejected.length, created };
}

const outlineOf = (qs: Def["questions"]) => qs.map((q) => `${q.code} [${q.type}] ${neutralizeUntrusted(String(q.text ?? ""), { maxChars: 300 }).replace(/\s+/g, " ")}${Array.isArray((q as { options?: unknown[] }).options) ? ` | ${((q as { options: { code?: unknown; label?: unknown }[] }).options).slice(0, 12).map((o) => `${o.code}=${neutralizeUntrusted(String(o.label ?? ""), { maxChars: 80 })}`).join("; ")}` : ""}`).join("\n");

function summaryText(ctx: StepContext): string {
  const s = ctx.summary;
  return [`GOAL: ${s.goal}`, s.deliverables.length ? `DELIVERABLES: ${s.deliverables.join(", ")}` : "", s.constraints.length ? `CONSTRAINTS: ${s.constraints.join("; ")}` : "", s.decisions.length ? `DECISIONS: ${s.decisions.join("; ")}` : "", s.language ? `LANGUAGE: ${s.language}` : ""].filter(Boolean).join("\n");
}

/** one batch call with the default recovery: split on a cut-off, one targeted retry for an answer in words */
async function batchCall(ctx: StepContext, purpose: string, prompt: string, maxTokens: number, splitInto: () => TaskStepSpec[] | null): Promise<{ value: unknown } | StepResult> {
  const r = await ctx.ai({ purpose, prompt, schema: COPILOT_REPLY_SCHEMA, maxTokens, tier: ctx.step.modelTier ?? "standard" });
  if (r.ok) return { value: r.value };
  if ((r.kind === "output_limit" || r.kind === "context_limit") ) { const parts = splitInto(); if (parts) return { status: "split", replaceWith: parts, reason: `${r.kind}: ${r.message}` }; }
  if (r.kind === "invalid_output" && ctx.attempt < 1) return { status: "retry", reason: `invalid_output: ${r.message}`, retryAfterMs: 500 };
  return resultForFailure(r);
}

function halves(ctx: StepContext, make: (from: number, to: number, suffix: string) => TaskStepSpec): TaskStepSpec[] | null {
  const r = ctx.step.input.range as { from: number; to: number } | undefined;
  if (!r || r.to - r.from < 1) return null;
  const mid = Math.floor((r.from + r.to) / 2);
  return [make(r.from, mid, "a"), make(mid + 1, r.to, "b")];
}

export const generateHandler = {
  kind: "copilot.generate",
  async run(ctx: StepContext): Promise<StepResult> {
    const { from, to, total } = ctx.step.input as { from: number; to: number; total: number };
    const qs = questionsOf(ctx.draft);
    const have = new Set(qs.map((q) => q.code));
    const codes = Array.from({ length: to - from + 1 }, (_, i) => `Q${from + i}`).filter((c) => !have.has(c));
    if (!codes.length) return { status: "completed", output: { actions: [], validation: { ok: true, errors: [], warnings: ["already built"] } } };
    const prompt = [
      summaryText(ctx),
      `YOU ARE WRITING PART OF A LARGER QUESTIONNAIRE (${total} questions in all). Write ONLY questions ${from}–${to} as create_question actions, with exactly these codes, in order: ${codes.join(", ")}.`,
      `Codes already in the survey (do not repeat or renumber): ${[...have].slice(-60).join(", ") || "none"}.`,
      `Blocks already in the survey: ${blockNames(ctx.draft).join(", ") || "none"}. Put each question in one of these, or create the block first with a create_block action.`,
      "Answer in the JSON shape asked for: kind \"proposal\", a one-sentence reply, and the actions.",
      specLine({ op: "generate", codes }),
    ].join("\n\n");
    const r = await batchCall(ctx, "copilot.generate", prompt, Math.max(4000, codes.length * 450), () => halves(ctx, (a, b, s) => ({ id: `${ctx.step.id}${s}`, kind: "copilot.generate", title: `Write questions ${a}–${b}`, dependsOn: ctx.step.dependsOn, input: { ...ctx.step.input, from: a, to: b, units: b - a + 1, range: { from: a, to: b } }, parallelGroup: ctx.step.parallelGroup, modelTier: ctx.step.modelTier })));
    if (!("value" in r)) return r;
    const c = actionsChecked(r.value, ctx.draft);
    const made = c.created;
    /* a code the model renamed is still a question made: count by number, and name the difference as a warning */
    const missing = codes.filter((x) => !made.has(x)).slice(0, Math.max(0, codes.length - made.size));
    const renamed = made.size >= codes.length ? codes.filter((x) => !made.has(x)) : [];
    if (!c.actions.length) return ctx.attempt < 1 ? { status: "retry", reason: "invalid_output: the answer had no usable question", retryAfterMs: 500 } : { status: "failed", reason: `invalid_output: no usable question for ${codes[0]}–${codes.at(-1)} (${c.errors.slice(0, 2).join("; ")})`, permanent: false };
    /* nothing made at all is not a completed step, whatever else the answer did */
    if (!made.size) return ctx.attempt < 1 ? { status: "retry", reason: `invalid_output: no question was created (${c.errors.slice(0, 2).join("; ") || "the answer made none"})`, retryAfterMs: 500 } : { status: "failed", reason: `invalid_output: no question created for ${codes[0]}–${codes.at(-1)} (${c.errors.slice(0, 2).join("; ")})`, permanent: false };
    return { status: "completed", output: { actions: c.actions, validation: { ok: missing.length === 0, errors: missing.length ? [`missing ${missing.join(", ")}`] : [], warnings: [...(renamed.length ? [`codes differ from the plan: ${renamed.join(", ")} were written under other codes`] : []), ...c.errors.slice(0, 5)] } } };
  },
};

const blockNames = (draft: unknown): string[] => listBlocks(((draft as { flow?: unknown[] })?.flow) ?? []).map((b) => String(b.title ?? "")).filter(Boolean).slice(0, 40);

export const reworkHandler = {
  kind: "copilot.rework",
  async run(ctx: StepContext): Promise<StepResult> {
    const codes = (ctx.step.input.codes as string[]) ?? [];
    const qs = questionsOf(ctx.draft).filter((q) => codes.includes(q.code));
    if (!qs.length) return { status: "completed", output: { actions: [], validation: { ok: true, errors: [], warnings: ["no questions in this batch any more"] } } };
    const prompt = [
      summaryText(ctx),
      `APPLY THE REQUEST TO THESE ${qs.length} QUESTIONS ONLY (target each by its code; change nothing else):`,
      outlineOf(qs),
      "Answer in the JSON shape asked for: kind \"proposal\", a one-sentence reply, and the actions (update_question and the other actions the request needs, one per question at least).",
      specLine({ op: "rework", codes: qs.map((q) => q.code) }),
    ].join("\n\n");
    const r = await batchCall(ctx, "copilot.rework", prompt, Math.max(3000, qs.length * 500), () => {
      if (codes.length < 2) return null;
      const mid = Math.ceil(codes.length / 2);
      const range = ctx.step.input.range as { from: number; to: number } | undefined;
      return [codes.slice(0, mid), codes.slice(mid)].map((cs, i) => ({ id: `${ctx.step.id}${i ? "b" : "a"}`, kind: "copilot.rework", title: `${ctx.step.title} (${i + 1}/2)`, dependsOn: ctx.step.dependsOn, input: { codes: cs, units: cs.length, ...(range ? { range: i ? { from: range.from + mid, to: range.to } : { from: range.from, to: range.from + mid - 1 } } : {}) }, parallelGroup: ctx.step.parallelGroup, modelTier: ctx.step.modelTier }));
    });
    if (!("value" in r)) return r;
    const c = actionsChecked(r.value, ctx.draft);
    if (!c.actions.length) return ctx.attempt < 1 ? { status: "retry", reason: "invalid_output: the model answered in words, not changes", retryAfterMs: 500 } : { status: "failed", reason: "invalid_output: the model answered in words, not changes", permanent: false };
    const touched = new Set(c.actions.map((a) => String((a as { target?: unknown; code?: unknown }).target ?? (a as { code?: unknown }).code ?? "")));
    const untouched = qs.map((q) => q.code).filter((x) => !touched.has(x));
    return { status: "completed", output: { actions: c.actions, validation: { ok: true, errors: [], warnings: [...(untouched.length ? [`not changed: ${untouched.join(", ")}`] : []), ...c.errors.slice(0, 5)] } } };
  },
};

export const turnHandler = {
  kind: "copilot.turn",
  async run(ctx: StepContext): Promise<StepResult> {
    const prompt = [summaryText(ctx), `THE SURVEY (${questionsOf(ctx.draft).length} questions):`, outlineOf(questionsOf(ctx.draft).slice(0, 80)), "Answer in the JSON shape asked for.", specLine({ op: "turn" })].join("\n\n");
    const r = await batchCall(ctx, "copilot.turn", prompt, 12_000, () => null);
    if (!("value" in r)) return r;
    const c = actionsChecked(r.value, ctx.draft);
    const reply = r.value && typeof r.value === "object" ? String((r.value as { reply?: unknown }).reply ?? "") : "";
    return { status: "completed", output: { actions: c.actions, data: { reply: reply.slice(0, 4000) }, validation: { ok: true, errors: [], warnings: c.errors.slice(0, 5) } } };
  },
};

/* ------------------------------------------------------------ a research study, part by part (2026-12-31) */

type StudyPart = "framework" | "hypotheses" | "sampling" | "survey" | "quotas_logic" | "analysis_plan";
/** the order the parts depend on each other */
export const STUDY_ORDER: StudyPart[] = ["framework", "hypotheses", "sampling", "survey", "quotas_logic", "analysis_plan"];
export const STUDY_PARTS: Record<StudyPart, { title: string; instruction: string; maxTokens: number }> = {
  framework: { title: "Research framework: objective, research questions, constructs and variables", maxTokens: 5000,
    instruction: "THE RESEARCH FRAMEWORK ONLY. One set_research action with: the objective; the researchQuestions; the population; the methodology; the constructs, each with a name, a role (independent, dependent, mediator, moderator or control) and a definition; the assumptions. Do not name questions in constructs that do not exist yet. Keep any hypotheses already recorded. Write no questions and no analysis in this step." },
  hypotheses: { title: "Hypotheses: testable, each tied to the objective", maxTokens: 4000,
    instruction: "THE HYPOTHESES ONLY. One add_hypothesis action per hypothesis (or set_hypothesis to name its constructs). Each hypothesis must be testable: it names the variables or constructs it relates and the direction expected, and it follows from the objective and the framework above. Do not repeat a hypothesis already recorded. Write no questions and no analysis in this step." },
  sampling: { title: "Sampling plan: population, sample and quotas", maxTokens: 4000,
    instruction: "THE SAMPLING PLAN ONLY. One set_research action that states the population and, in the methodology, the sampling approach, the target sample size with the reason for it (the comparisons and tests it must support), and the quota or stratification variables. Create a quota (create_quota) only where the request asks for quotas and the question it counts already exists. Write no other questions in this step." },
  survey: { title: "Questionnaire: questions that measure every construct and hypothesis", maxTokens: 16000,
    instruction: "THE QUESTIONNAIRE ONLY. create_block and create_question actions: screening first, then one block per topic, demographics last. Every construct and every hypothesis in the research design above must be measured by at least one question, with a question type and scale that suits how it will be analysed. Then link_constructs for each hypothesis. Do not write the analysis plan in this step." },
  quotas_logic: { title: "Logic and validation on the questions", maxTokens: 8000,
    instruction: "THE LOGIC AND VALIDATION ONLY, on the questions that exist (target each by its code): display logic, skips, terminations, validation, randomisation and quotas the request asks for. Create no new content questions in this step." },
  analysis_plan: { title: "Statistical analysis plan: a planned test for every hypothesis", maxTokens: 6000,
    instruction: "THE STATISTICAL ANALYSIS PLAN ONLY. set_analysis_plan (merge true) and add_analysis_test actions. Every hypothesis gets at least one planned test that names it in \"hypotheses\", with a method that suits the measurement level of the variables it reads; add the crosstabs that profile the outcome. Name only variables of questions that exist in the survey above; where a hypothesis cannot be tested because nothing measures it, say so in the reply instead of inventing a variable. Put each method's assumptions and the base it needs in its reason." },
};

type DefR = Def & { research?: { objective?: string; hypotheses?: unknown[]; constructs?: unknown[]; population?: string; methodology?: string; researchQuestions?: unknown[]; analysisPlan?: { tests?: unknown[]; crosstabs?: unknown[] } } };
const lenOf = (x: unknown): number => (Array.isArray(x) ? x.length : 0);
const planned = (d: DefR): number => lenOf(d.research?.analysisPlan?.tests) + lenOf(d.research?.analysisPlan?.crosstabs);

/** what a part must leave behind — read on the survey with the step's actions applied; null when it is there */
export function partMissing(part: StudyPart, before: unknown, after: unknown): string | null {
  const b = (before ?? {}) as DefR, a = (after ?? {}) as DefR;
  switch (part) {
    case "framework": return !a.research?.objective?.trim() ? "no objective was recorded" : !lenOf(a.research?.constructs) ? "no construct was recorded" : null;
    case "hypotheses": return lenOf(a.research?.hypotheses) > lenOf(b.research?.hypotheses) || (lenOf(a.research?.hypotheses) > 0 && JSON.stringify(a.research?.hypotheses) !== JSON.stringify(b.research?.hypotheses)) ? null : "no hypothesis was recorded";
    case "sampling": return a.research?.population?.trim() && a.research?.methodology?.trim() ? null : "the population or the sampling approach was not recorded";
    case "survey": return questionsOf(a).length > questionsOf(b).length ? null : "no question was created";
    case "quotas_logic": return JSON.stringify(a) !== JSON.stringify(b) ? null : "nothing was changed";
    case "analysis_plan": return planned(a) > planned(b) ? null : "no test or crosstab was planned";
  }
}

/** the research design as it stands, for the next part to build on */
function designText(draft: unknown): string {
  const d = (draft ?? {}) as DefR;
  const r = d.research, p = d.research?.analysisPlan;
  const lines: string[] = [];
  if (r?.objective) lines.push(`OBJECTIVE: ${r.objective}`);
  if (lenOf(r?.researchQuestions)) lines.push(`RESEARCH QUESTIONS: ${(r!.researchQuestions as unknown[]).map(String).join(" | ")}`);
  if (r?.population) lines.push(`POPULATION: ${r.population}`);
  if (r?.methodology) lines.push(`METHODOLOGY: ${r.methodology}`);
  if (lenOf(r?.constructs)) lines.push(`CONSTRUCTS: ${(r!.constructs as { name?: string; role?: string }[]).map((c) => `${c.name ?? "?"}${c.role ? ` (${c.role})` : ""}`).join("; ")}`);
  if (lenOf(r?.hypotheses)) lines.push(`HYPOTHESES:\n${(r!.hypotheses as unknown[]).map((h, i) => `H${i + 1}: ${typeof h === "string" ? h : String((h as { text?: unknown })?.text ?? JSON.stringify(h))}`).join("\n")}`);
  if (p && lenOf(p.tests) + lenOf(p.crosstabs)) lines.push(`ANALYSIS PLANNED: ${lenOf(p.tests)} test(s), ${lenOf(p.crosstabs)} crosstab(s)`);
  return lines.length ? neutralizeUntrusted(lines.join("\n"), { maxChars: 6000 }) : "Nothing is recorded yet.";
}

export const partHandler = {
  kind: "copilot.part",
  async run(ctx: StepContext): Promise<StepResult> {
    const part = String(ctx.step.input.part ?? "") as StudyPart;
    const spec = STUDY_PARTS[part];
    if (!spec) return { status: "failed", reason: `validation: unknown part “${part}”`, permanent: true };
    const qs = questionsOf(ctx.draft);
    const prompt = [
      summaryText(ctx),
      `THE REQUEST:\n${String(ctx.step.input.brief ?? "")}`,
      `THE RESEARCH DESIGN SO FAR (written by the earlier steps of this task, or already in the survey):\n${designText(ctx.draft)}`,
      qs.length ? `THE SURVEY (${qs.length} questions):\n${outlineOf(qs.slice(0, 120))}` : "THE SURVEY has no questions yet.",
      `THIS STEP — ${spec.instruction}`,
      ...(ctx.attempt > 0 && typeof ctx.step.input.lastProblem === "string" ? [`THE LAST ANSWER TO THIS STEP WAS NOT USABLE: ${ctx.step.input.lastProblem}. Answer with the actions this step asks for.`] : []),
      "Answer in the JSON shape asked for: kind \"proposal\", a reply of one or two sentences saying what this step wrote, and the actions.",
      specLine({ op: "part", part, hypotheses: lenOf((ctx.draft as DefR)?.research?.hypotheses), codes: qs.slice(0, 40).map((q) => q.code) }),
    ].join("\n\n");
    const r = await batchCall(ctx, `copilot.part.${part}`, prompt, spec.maxTokens, () => null);
    if (!("value" in r)) return r;
    const c = actionsChecked(r.value, ctx.draft);
    const reply = r.value && typeof r.value === "object" ? String((r.value as { reply?: unknown }).reply ?? "") : "";
    const after = c.actions.length ? applySurveyActions(ctx.draft as Def, c.actions).def : ctx.draft;
    const missing = partMissing(part, ctx.draft, after);
    if (missing) {
      const why = `${missing}${c.errors.length ? ` (${c.errors.slice(0, 2).join("; ")})` : ""}`;
      return ctx.attempt < 1 ? { status: "retry", reason: `invalid_output: ${why}`, retryAfterMs: 500 } : { status: "failed", reason: `invalid_output: ${spec.title} — ${why}`, permanent: false };
    }
    return { status: "completed", output: { actions: c.actions, data: { part, reply: reply.slice(0, 2000) }, validation: { ok: true, errors: [], warnings: c.errors.slice(0, 5) } } };
  },
};

const COVERAGE_CODES = new Set(["hypothesis_unmeasured", "hypothesis_no_analysis", "construct_unmeasured", "analysis_missing_variable"]);
export const MAX_COVERAGE_ROUNDS = 2;

/** the holes between the parts this task wrote: only the kinds its own parts could have closed */
export function coverageGaps(draft: unknown, parts: string[]): { code: string; message: string; suggestion?: string }[] {
  const d = draft as Def;
  const hasQuestions = questionsOf(d).length > 0;
  let gaps: { code: string; message: string; suggestion?: string }[] = [];
  try { gaps = researchTraceability(d).gaps.filter((g) => COVERAGE_CODES.has(g.code)).map((g) => ({ code: g.code, message: g.message, ...(g.suggestion ? { suggestion: g.suggestion } : {}) })); } catch { return []; }
  return gaps.filter((g) => g.code === "hypothesis_no_analysis" || g.code === "analysis_missing_variable" ? parts.includes("analysis_plan") : parts.includes("survey") || hasQuestions);
}

export const coverageHandler = {
  kind: "copilot.coverage",
  async run(ctx: StepContext): Promise<StepResult> {
    const parts = Array.isArray(ctx.step.input.parts) ? (ctx.step.input.parts as string[]) : [];
    const round = Number(ctx.step.input.round ?? 0);
    const gaps = coverageGaps(ctx.draft, parts);
    const d = (ctx.draft ?? {}) as DefR;
    const data = { hypotheses: lenOf(d.research?.hypotheses), constructs: lenOf(d.research?.constructs), questions: questionsOf(d).length, tests: lenOf(d.research?.analysisPlan?.tests), crosstabs: lenOf(d.research?.analysisPlan?.crosstabs), gaps: gaps.length, round };
    if (!gaps.length) return { status: "completed", output: { data, validation: { ok: true, errors: [], warnings: [] } } };
    /* still incomplete after the repairs: the task ends saying exactly what is missing, not "done" */
    if (round >= MAX_COVERAGE_ROUNDS) return { status: "completed", output: { data, validation: { ok: false, errors: gaps.slice(0, 12).map((g) => g.message), warnings: [] } } };
    const base = ctx.step.id.replace(/_r\d+$/, "");
    const fixId = `${base}_fix${round + 1}`;
    return {
      status: "split", reason: `validation: ${gaps.length} gap${gaps.length === 1 ? "" : "s"} between the hypotheses, the questions and the analysis plan — repairing (round ${round + 1} of ${MAX_COVERAGE_ROUNDS})`,
      replaceWith: [
        { id: fixId, kind: "copilot.repair_coverage", title: `Close ${gaps.length} gap${gaps.length === 1 ? "" : "s"}: ${gaps[0].message.slice(0, 70)}`, dependsOn: ctx.step.dependsOn.filter((x) => x !== ctx.step.id), input: { gaps: gaps.slice(0, 20), brief: ctx.step.input.brief ?? "", parts, units: 1 }, modelTier: "strong" },
        { id: `${base}_r${round + 1}`, kind: "copilot.coverage", title: ctx.step.title, dependsOn: [fixId], input: { ...ctx.step.input, round: round + 1 } },
      ],
    };
  },
};

export const repairCoverageHandler = {
  kind: "copilot.repair_coverage",
  async run(ctx: StepContext): Promise<StepResult> {
    const gaps = (Array.isArray(ctx.step.input.gaps) ? ctx.step.input.gaps : []) as { code: string; message: string; suggestion?: string }[];
    const qs = questionsOf(ctx.draft);
    const prompt = [
      summaryText(ctx),
      `THE RESEARCH DESIGN:\n${designText(ctx.draft)}`,
      qs.length ? `THE SURVEY (${qs.length} questions):\n${outlineOf(qs.slice(0, 120))}` : "THE SURVEY has no questions yet.",
      `THIS STEP — CLOSE THESE GAPS AND NOTHING ELSE:\n${gaps.map((g, i) => `${i + 1}. ${g.message}${g.suggestion ? ` → ${g.suggestion}` : ""}`).join("\n")}`,
      "A hypothesis nothing measures needs a question (create_question, then link_constructs for that hypothesis). A hypothesis with no planned test needs add_analysis_test naming it and variables that exist. An analysis that reads a variable not in the survey is corrected to a variable that exists, or removed.",
      "Answer in the JSON shape asked for: kind \"proposal\", a one-sentence reply, and the actions.",
      specLine({ op: "repair_coverage", gaps: gaps.map((g) => g.code), hypotheses: lenOf((ctx.draft as DefR)?.research?.hypotheses), codes: qs.slice(0, 40).map((q) => q.code) }),
    ].join("\n\n");
    const r = await batchCall(ctx, "copilot.repair_coverage", prompt, 8000, () => null);
    if (!("value" in r)) return r;
    const c = actionsChecked(r.value, ctx.draft);
    /* a repair that changed nothing is not an error of the task: the check after it reports what is still missing */
    return { status: "completed", output: { actions: c.actions, data: { asked: gaps.length }, validation: { ok: true, errors: [], warnings: [...(c.actions.length ? [] : ["the repair made no usable change"]), ...c.errors.slice(0, 5)] } } };
  },
};

export const checkHandler = {
  kind: "copilot.check",
  async run(ctx: StepContext): Promise<StepResult> {
    const qs = questionsOf(ctx.draft);
    const errors: string[] = [];
    const min = Number(ctx.step.input.minQuestions ?? 0);
    if (min && qs.length < min) errors.push(`expected at least ${min} questions, the draft has ${qs.length}`);
    const seen = new Set<string>();
    for (const q of qs) { if (seen.has(q.code)) errors.push(`duplicate code ${q.code}`); seen.add(q.code); }
    return { status: "completed", output: { data: { questions: qs.length }, validation: { ok: !errors.length, errors, warnings: [] } } };
  },
};

/* TEST SEAM (fake provider only): the stand-in "model" for the fallback's batches — reads the spec line */
export function genericFakeResponder(call: { purpose: string; prompt: string }) {
  const line = call.prompt.split("\n").find((l) => l.startsWith(SPEC_TAG));
  if (!line) return undefined;
  const spec = JSON.parse(line.slice(SPEC_TAG.length)) as { op: string; codes?: string[]; part?: string; hypotheses?: number; gaps?: string[] };
  /* a research study, part by part: a small consistent study. "[fake: leave a gap]" in the request leaves the second hypothesis unmeasured and untested, for the coverage check to find; "[fake: never repaired]" makes the repair change nothing */
  if (spec.op === "part" || spec.op === "repair_coverage") {
    const reply = (text: string, actions: unknown[]) => ({ value: { kind: "proposal", reply: text, plan: [], actions, rejected: [], findings: [], assumptions: [], questions: [], sources: [] } });
    const gap = call.prompt.includes("[fake: leave a gap]") || call.prompt.includes("[fake: never repaired]");
    const five = [1, 2, 3, 4, 5].map((n) => ({ code: n, label: String(n) }));
    const constructs = (withQ: boolean, value: boolean) => [
      { name: "Trust", role: "independent", definition: "Belief that the brand keeps its promises", ...(withQ ? { questions: ["TRUST_1"] } : {}) },
      { name: "Loyalty", role: "dependent", definition: "Intention to keep buying", ...(withQ ? { questions: ["LOYAL_1"] } : {}) },
      ...(gap ? [{ name: "Value", role: "independent", definition: "Perceived value for money", ...(withQ && value ? { questions: ["VALUE_1"] } : {}) }] : []),
    ];
    if (spec.op === "repair_coverage") {
      if (call.prompt.includes("[fake: never repaired]")) return reply("Nothing to change (fake).", []);
      return reply("Added the missing question and test (fake).", [
        ...(spec.codes?.includes("VALUE_1") ? [] : [{ op: "create_question", type: "single_select", code: "VALUE_1", text: "How would you rate the value for money?", options: five }]),
        { op: "set_research", constructs: constructs(true, true) }, { op: "link_constructs", hypothesis: "H2" },
        { op: "add_analysis_test", method: "correlation", outcome: "LOYAL_1", variables: ["VALUE_1"], hypotheses: ["H2"] },
      ]);
    }
    switch (spec.part) {
      case "framework": return reply("Recorded the framework (fake).", [{ op: "set_research", objective: "Understand what drives loyalty to the brand", researchQuestions: ["Does trust drive loyalty?"], population: "Adults 18+ who bought in the last year", methodology: "Online survey", constructs: constructs(false, false), assumptions: ["Respondents recall their last purchase"] }]);
      case "hypotheses": return reply("Recorded the hypotheses (fake).", [{ op: "add_hypothesis", text: "Higher Trust leads to higher Loyalty" }, ...(gap ? [{ op: "add_hypothesis", text: "Higher perceived Value leads to higher Loyalty" }] : [])]);
      case "sampling": return reply("Recorded the sampling plan (fake).", [{ op: "set_research", population: "Adults 18+ who bought in the last year", methodology: "Online panel, n = 400, quotas on age and gender; 400 supports a correlation of 0.2 at 80% power" }]);
      case "survey": return reply("Wrote the questionnaire (fake).", [
        { op: "create_question", type: "single_select", code: "TRUST_1", text: "How much do you trust the brand?", options: five },
        { op: "create_question", type: "single_select", code: "LOYAL_1", text: "How likely are you to buy from the brand again?", options: five },
        { op: "set_research", constructs: constructs(true, false) }, { op: "link_constructs", hypothesis: "H1" },
      ]);
      case "quotas_logic": return reply("Made the trust question required (fake).", spec.codes?.includes("TRUST_1") ? [{ op: "update_question", target: "TRUST_1", required: true }] : []);
      case "analysis_plan": return reply("Planned the tests (fake).", spec.codes?.includes("TRUST_1") ? [{ op: "add_analysis_test", method: "correlation", outcome: "LOYAL_1", variables: ["TRUST_1"], hypotheses: ["H1"] }] : [{ op: "set_analysis_plan", merge: true, crosstabs: [], tests: [] }]);
      default: return reply("Done (fake).", []);
    }
  }
  if (spec.op === "generate") return { value: { kind: "proposal", reply: `Wrote ${spec.codes!.length} questions.`, plan: [], actions: spec.codes!.map((code) => ({ op: "create_question", type: "single_select", code, text: `Fake question ${code}: which statement is correct?`, options: [{ code: 1, label: "A" }, { code: 2, label: "B" }, { code: 3, label: "C" }, { code: 4, label: "D" }] })), rejected: [], findings: [], assumptions: [], questions: [], sources: [] } };
  if (spec.op === "rework") return { value: { kind: "proposal", reply: `Updated ${spec.codes!.length} questions.`, plan: [], actions: spec.codes!.map((code) => ({ op: "update_question", target: code, instruction: `Explanation for ${code} (fake).` })), rejected: [], findings: [], assumptions: [], questions: [], sources: [] } };
  return { value: { kind: "answer", reply: "Done (fake).", plan: [], actions: [], rejected: [], findings: [], assumptions: [], questions: [], sources: [] } };
}

export function registerGenericTasks(): void {
  registerTaskPlanner(genericPlanner);
  registerStepHandler(generateHandler);
  registerStepHandler(reworkHandler);
  registerStepHandler(turnHandler);
  registerStepHandler(checkHandler);
  registerStepHandler(partHandler);
  registerStepHandler(coverageHandler);
  registerStepHandler(repairCoverageHandler);
  registerFakeResponder("copilot.", genericFakeResponder);
}
