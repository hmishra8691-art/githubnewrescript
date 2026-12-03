import type { Condition, SurveyDefinition } from "@rescript/schema";
import { conditionSummary, explainVisibility, flattenVariables, formatTrace, traceCondition, type LoopContext, type QuotaCounts, type ListFillCounts } from "@rescript/engine";
import { simulateRespondent } from "./simulate.js";

/**
 * THE DEBUGGER (Level 5 roadmap P10, Phase 3 — 2026-12-03): one respondent's walk through the survey, step by
 * step, with the reason for everything.
 *
 * The pieces existed apart: a walk that says which pages were visited, an inspector for one live page, a trace
 * that shows how one condition came out. A programmer chasing "why did this respondent never see Q14" had to hold
 * them together by hand. This runs the walk through the real engine (the same `simulateRespondent` the test suite
 * and the production-like test use) and records, for every page:
 *
 *   questions    each question on the page: shown or not, what decided it, the condition with the value at every
 *                step when a condition did, the text as the respondent read it, the answer and where it came from
 *                (given by the tester, the engine's default, or already set by a punch or a fill)
 *   changes      every exported variable, calculation and embedded field whose value changed on this page
 *   leaving      where the respondent went next and why: a skip rule that fired (which one, on which question),
 *                a quota that filled, the end reached
 *   passed over  the pages between this one and the next that were not shown, each with the reason: the branch
 *                it sits in was not taken (with that condition's trace), or every question on it was hidden
 *
 * and for the walk as a whole: how it ended, and for any question NOT shown, the first reason why
 * (`whyNotShown`).
 *
 *   breakpoints  a question, a page, or a variable reaching a value: the walk stops there
 *   watches      variables whose value is carried on every step
 *
 * The walk is seeded, so the same input gives the same steps: "step back" is the previous step of the same run,
 * and a run can be repeated after an edit to see what the edit changed (`compareRuns`). Pure; nothing is stored.
 */
export interface DebugInput {
  answers: Record<string, unknown>;
  embedded?: Record<string, string>;
  seed?: number;
  quotaCounts?: QuotaCounts;
  listFillCounts?: ListFillCounts;
  breakpoints?: Breakpoint[];
  watch?: string[];
  maxPages?: number;
}
export type Breakpoint = { kind: "question"; id: string } | { kind: "page"; id: string } | { kind: "variable"; name: string; equals?: string | number | boolean };
type Scalar = string | number | boolean | null;

export interface DebugQuestion {
  id: string; code: string;
  shown: boolean;
  /** what decided it: "shown", "display_logic", "hidden_setting", "list_fill" … */
  decidedBy: string;
  reason: string;
  /** the question's condition in words, and how it came out with the value at every step (only when it has one) */
  condition?: string;
  trace?: string;
  text?: string;
  answer?: unknown;
  /** set = given by the tester; default = the engine's default answer; kept = already there (a punch, a fill, a default value) */
  answerFrom?: "set" | "default" | "kept";
}
export interface DebugChange { name: string; kind: "variable" | "calculation" | "embedded"; from: Scalar | undefined; to: Scalar | undefined }
export interface DebugSkipped { pageId: string; title: string; reason: string; trace?: string }
export interface DebugStep {
  index: number;
  pageId: string; title: string;
  loop: { code: string; label: string; index: number } | null;
  questions: DebugQuestion[];
  changes: DebugChange[];
  watch: Record<string, Scalar | undefined>;
  leaving: { to: string | null; why: string; skips: { questionCode: string; rule: string }[] };
  /** pages between this step and the next that were not shown */
  passedOver: DebugSkipped[];
  /** a breakpoint that stopped the walk on this step */
  stoppedAt?: string;
}
export interface DebugRun {
  steps: DebugStep[];
  ended: { status: string | null; why: string };
  /** the walk stopped at a breakpoint before the end */
  paused: boolean;
  blocked: { pageId: string; messages: string[] } | null;
  scriptErrors: string[];
  shown: string[];
  /** answers given for questions the walk never asked */
  unusedAnswers: string[];
}

type Node = { type?: string; id?: string; title?: string; label?: string; questionIds?: string[]; when?: Condition; visibleIf?: Condition; children?: Node[]; branches?: Node[]; otherwise?: Node[] };
/** a condition a page sits under; `negate` = the page is reached only when it does NOT hold (an earlier branch arm) */
type Under = { label: string; when: Condition; negate?: boolean };
const scalar = (v: unknown): Scalar | undefined => (v === undefined ? undefined : v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : JSON.stringify(v));
const base = (pageId: string) => pageId.split("@")[0]!;

/** every page in flow order, each with the conditions it sits under (branch arms, conditional blocks), outermost first */
function pagePlan(def: SurveyDefinition): { id: string; title: string; questionIds: string[]; under: Under[] }[] {
  const out: ReturnType<typeof pagePlan> = [];
  const walk = (ns: Node[] | undefined, under: Under[]) => {
    for (const n of ns ?? []) {
      const here = n.visibleIf ? [...under, { label: `${n.type ?? "element"} “${n.title ?? n.id ?? ""}”`, when: n.visibleIf }] : under;
      if (n.type === "page" && n.id) out.push({ id: n.id, title: n.title ?? "", questionIds: n.questionIds ?? [], under: here });
      /* a branch takes the first arm that holds: an arm is reached when it holds and no earlier one did */
      const earlier: Under[] = [];
      for (const arm of n.branches ?? []) {
        const name = `branch “${arm.label ?? arm.id ?? ""}”`;
        walk(arm.children, [...here, ...earlier, ...(arm.when ? [{ label: name, when: arm.when }] : [])]);
        if (arm.when) earlier.push({ label: `${name}, which comes first`, when: arm.when, negate: true });
      }
      if (n.type !== "branch") walk(n.children, here);
      walk(n.otherwise, [...here, ...earlier]);
    }
  };
  walk(def.flow as unknown as Node[], []);
  return out;
}

export function debugRun(def: SurveyDefinition, input: DebugInput): DebugRun {
  const plan = pagePlan(def);
  const planIndex = new Map(plan.map((p, i) => [p.id, i]));
  const codeOf = new Map(def.questions.map((q) => [q.id, q.code]));
  const qById = new Map(def.questions.map((q) => [q.id, q]));
  const steps: DebugStep[] = [];
  const shown = new Set<string>();
  let prevVars: Record<string, unknown> = {}, prevCalc: Record<string, unknown> = {}, prevEmb: Record<string, unknown> = {};
  let first = true;
  const diff = (kind: DebugChange["kind"], before: Record<string, unknown>, after: Record<string, unknown>): DebugChange[] => {
    const out: DebugChange[] = [];
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const a = scalar(before[k]), b = scalar(after[k]);
      if (a !== b && !(isBlank(a) && isBlank(b))) out.push({ name: k, kind, from: a, to: b });
    }
    return out;
  };
  const isBlank = (v: Scalar | undefined) => v === undefined || v === null || v === "";
  const watchNames = input.watch ?? [];

  const sim = simulateRespondent(def, {
    answers: input.answers, seed: input.seed ?? 1, embedded: input.embedded ?? {}, quotaCounts: input.quotaCounts ?? {}, listFillCounts: input.listFillCounts ?? {}, maxPages: input.maxPages ?? 400,
    observe: {
      page: ({ step, visible, state, given }) => {
        const loop = (step.loop ?? null) as LoopContext | null;
        const ctx = { def, state, loop, quotaCounts: input.quotaCounts ?? {} };
        const vis = new Map(explainVisibility(def, step, state, input.quotaCounts ?? {}).map((v) => [v.questionId, v]));
        const visibleIds = new Set(visible.map((q) => q.id));
        const questions: DebugQuestion[] = step.questionIds.map((qid) => {
          const q = qById.get(qid);
          const v = vis.get(qid);
          const isShown = visibleIds.has(qid);
          const out: DebugQuestion = { id: qid, code: q?.code ?? qid, shown: isShown, decidedBy: v?.decidedBy ?? (isShown ? "shown" : "unknown"), reason: v?.reason ?? (isShown ? "Shown." : "Not shown.") };
          if (q?.displayLogic) { out.condition = conditionSummary(def, q.displayLogic as Condition); out.trace = formatTrace(traceCondition(q.displayLogic as Condition, ctx)); }
          if (isShown && q) {
            shown.add(qid);
            const key = loop ? Object.keys(state.answers).find((k) => k === qid || k.startsWith(`${qid}@`) || k.startsWith(`${qid}__`)) ?? qid : qid;
            out.answer = state.answers[key] ?? state.answers[qid];
            if (given[qid]) out.answerFrom = given[qid];
          }
          return out;
        });
        const vars = flattenVariables(def, state) as Record<string, unknown>;
        const calc = { ...(state.calculated as Record<string, unknown>) }, emb = { ...(state.embedded as Record<string, unknown>) };
        /* the first page's "changes" would be every variable coming into being: only what has a value is listed */
        /* a calculation or an embedded field is also in the exported variables: it is listed once, as what it is */
        const changes = [...diff("variable", first ? {} : prevVars, vars).filter((c) => !(c.name in calc) && !(c.name in emb)), ...diff("calculation", first ? {} : prevCalc, calc), ...diff("embedded", first ? {} : prevEmb, emb)];
        prevVars = vars; prevCalc = calc; prevEmb = emb; first = false;
        const all: Record<string, unknown> = { ...emb, ...calc, ...vars };
        const watch = Object.fromEntries(watchNames.map((n) => [n, scalar(all[n])]));
        const s: DebugStep = { index: steps.length, pageId: step.pageId, title: step.title ?? "", loop: loop ? { code: String(loop.code), label: String(loop.label), index: Number(loop.index) } : null, questions, changes, watch, leaving: { to: null, why: "", skips: [] }, passedOver: [] };
        steps.push(s);
        for (const b of input.breakpoints ?? []) {
          const hit = b.kind === "question" ? visibleIds.has(b.id) : b.kind === "page" ? base(step.pageId) === b.id : b.equals === undefined ? changes.some((c) => c.name === b.name) : String(all[b.name] ?? "") === String(b.equals);
          if (hit) { s.stoppedAt = b.kind === "question" ? `${codeOf.get(b.id) ?? b.id} is shown` : b.kind === "page" ? `page ${b.id} is reached` : b.equals === undefined ? `${b.name} changed` : `${b.name} is ${String(b.equals)}`; return true; }
        }
        return false;
      },
      advanced: ({ fromPageId, nav, state }) => {
        const s = steps[steps.length - 1];
        if (!s || s.pageId !== fromPageId) return;
        const next = nav.done ? null : (nav.steps[nav.stepIndex] as { kind: string; pageId?: string } | undefined);
        const to = next?.kind === "page" && next.pageId ? next.pageId : null;
        const skips = (nav.triggeredSkips ?? []).map((t) => { const q = qById.get(t.questionId); const r = (q?.skipLogic ?? []).find((x) => (x as { id?: string }).id === t.ruleId) as { when?: Condition; target?: { kind?: string; ref?: string; questionId?: string } } | undefined; const tgt = r?.target; const where = tgt?.kind === "end" || tgt?.kind === "terminate" ? "the end" : codeOf.get(tgt?.ref ?? tgt?.questionId ?? "") ?? "another question"; return { questionCode: q?.code ?? t.questionId, rule: `when ${r?.when ? conditionSummary(def, r.when) : "its condition holds"}, go to ${where}` }; });
        const why = skips.length ? `A skip rule on ${skips.map((x) => x.questionCode).join(", ")} fired.` : nav.quotaFull?.length ? `A quota is full (${nav.quotaFull.join(", ")}).` : nav.done ? `The interview ended: ${nav.endStatus ?? "complete"}.` : "The next page in the flow.";
        s.leaving = { to, why, skips };
        /* the pages between here and there that were not shown, each with the first thing that kept it out */
        const from = planIndex.get(base(fromPageId));
        const until = to ? planIndex.get(base(to)) : plan.length;
        if (from !== undefined && until !== undefined && until > from + 1) {
          const ctx = { def, state, loop: null, quotaCounts: input.quotaCounts ?? {} };
          for (const p of plan.slice(from + 1, until).slice(0, 60)) {
            const failed = p.under.map((u) => ({ u, t: traceCondition(u.when, ctx) })).find((x) => (x.u.negate ? x.t.result : !x.t.result));
            const title = p.title || p.questionIds.map((id) => codeOf.get(id) ?? id).join(", ") || p.id;
            if (skips.length) s.passedOver.push({ pageId: p.id, title, reason: `Jumped over by the skip rule on ${skips[0]!.questionCode}.` });
            else if (failed) s.passedOver.push({ pageId: p.id, title, reason: failed.u.negate ? `The respondent went into ${failed.u.label}, because its condition held: ${conditionSummary(def, failed.u.when)}.` : `It sits in ${failed.u.label}, whose condition did not hold: ${conditionSummary(def, failed.u.when)}.`, trace: formatTrace(failed.t) });
            else if (nav.done) s.passedOver.push({ pageId: p.id, title, reason: "The interview ended before it." });
            else s.passedOver.push({ pageId: p.id, title, reason: "None of its questions was shown to this respondent (each one's own condition, or nothing to list)." });
          }
        }
      },
    },
  });
  const last = steps[steps.length - 1];
  const paused = !!last?.stoppedAt;
  const status = paused ? null : (sim.endStatus ?? null);
  const blocked = sim.blocked ? { pageId: sim.blocked.pageId, messages: sim.blocked.errors.map((e) => e.message) } : null;
  const why = paused ? `Stopped at a breakpoint: ${last!.stoppedAt}.` : blocked ? `Stopped on ${blocked.pageId}: an answer was refused (${blocked.messages[0] ?? "validation"}).` : last?.leaving.why || (status ? `The interview ended: ${status}.` : "The walk did not reach an end.");
  const asked = new Set(steps.flatMap((s) => s.questions.filter((q) => q.shown).map((q) => q.id)));
  return {
    steps, ended: { status, why }, paused, blocked,
    scriptErrors: sim.scriptErrors.flatMap((e) => e.errors.map((x) => `${e.pageId}: ${x.message}`)),
    shown: [...shown],
    unusedAnswers: Object.keys(input.answers).filter((id) => qById.has(id) && !asked.has(id)).map((id) => codeOf.get(id) ?? id),
  };
}

/** why one question was not shown on this walk: the first thing that kept it out, in a sentence */
export function whyNotShown(def: SurveyDefinition, run: DebugRun, questionId: string): { shown: boolean; sentence: string; trace?: string; step?: number } {
  const q = def.questions.find((x) => x.id === questionId);
  if (!q) return { shown: false, sentence: "That question is not in the survey." };
  for (const s of run.steps) {
    const hit = s.questions.find((x) => x.id === questionId);
    if (hit?.shown) return { shown: true, sentence: `${q.code} was shown on step ${s.index + 1}.`, step: s.index };
    if (hit) return { shown: false, sentence: `${q.code} was on a page the respondent reached (step ${s.index + 1}) and was not shown: ${hit.reason}`, ...(hit.trace ? { trace: hit.trace } : {}), step: s.index };
  }
  const page = pagePlan(def).find((p) => p.questionIds.includes(questionId));
  if (!page) return { shown: false, sentence: `${q.code} is not on any page, so nobody is asked it.` };
  for (const s of run.steps) {
    const over = s.passedOver.find((p) => p.pageId === page.id);
    if (over) return { shown: false, sentence: `${q.code}'s page was passed over after step ${s.index + 1}. ${over.reason}`, ...(over.trace ? { trace: over.trace } : {}), step: s.index };
  }
  if (run.paused) return { shown: false, sentence: `The walk stopped at a breakpoint before reaching ${q.code}'s page.` };
  if (run.blocked) return { shown: false, sentence: `The walk stopped on ${run.blocked.pageId} before reaching ${q.code}'s page.` };
  return { shown: false, sentence: `${q.code}'s page was not reached: ${run.ended.why}` };
}

/** two runs of the same input (before and after an edit): the first step where they part, and what differs at the end */
export function compareRuns(before: DebugRun, after: DebugRun): { same: boolean; partsAt: number | null; sentence: string } {
  const key = (s: DebugStep) => `${s.pageId}|${s.questions.filter((q) => q.shown).map((q) => q.id).join(",")}`;
  const n = Math.min(before.steps.length, after.steps.length);
  let i = 0;
  while (i < n && key(before.steps[i]!) === key(after.steps[i]!)) i++;
  const samePath = i === before.steps.length && i === after.steps.length;
  if (samePath && before.ended.status === after.ended.status) return { same: true, partsAt: null, sentence: `Both runs take the same ${n} step${n === 1 ? "" : "s"} and end ${after.ended.status ?? "at the same place"}.` };
  if (samePath) return { same: false, partsAt: null, sentence: `Both runs take the same steps, and end differently: ${before.ended.status ?? "unfinished"} before, ${after.ended.status ?? "unfinished"} now.` };
  const b = before.steps[i], a = after.steps[i];
  return { same: false, partsAt: i, sentence: `The runs part at step ${i + 1}: ${b ? `${b.pageId} (${b.questions.filter((q) => q.shown).map((q) => q.code).join(", ") || "nothing shown"})` : "the end"} before, ${a ? `${a.pageId} (${a.questions.filter((q) => q.shown).map((q) => q.code).join(", ") || "nothing shown"})` : "the end"} now.` };
}
