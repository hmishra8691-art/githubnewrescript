import type { Question, SurveyDefinition } from "@rescript/schema";
import {
  AUTONOMY_LEVELS, STUDY_METHODOLOGIES, applySurveyActions, decideStep, interviewLength, reviewSurvey, toolByName, surveyOpRisk,
  type Autonomy, type MethodInputs, type Methodology, type StudyStage, type SurveyAction, type ToolRisk,
} from "@rescript/engine";
import { registerBuiltinDesignGenerators } from "@rescript/designs";
import { pretestSurvey } from "./pretest.js";
import { coverSurvey } from "./coverage.js";

registerBuiltinDesignGenerators();

/**
 * METHOD AGENTS (Level 5 roadmap A12, Phase 3 — 2026-12-02).
 *
 * Seven project types, each carried from the objective to the deliverable as ONE plan a person can read and approve:
 * conjoint, MaxDiff, concept test, brand tracker, pricing, segmentation, NPS drivers.
 *
 * The parts already existed — the methodology registry builds each method's block, the design calculators size it,
 * the analysis plan runs it, the study run (A11) tracks it. What was missing is the agent that puts them in order for
 * a project type and CHECKS its own work before offering it:
 *
 *   design        the research design: objective, methodology, the sample the method needs and why
 *   programming   the method's block (the registry's own build), demographics for the banner if the survey has none,
 *                 the method's analysis plan (HB for a choice exercise, drivers for NPS, factor then cluster for a
 *                 segmentation), then the framework's crosstabs
 *   testing       the engine's review, the pre-test and path coverage, run here on the survey the plan would produce
 *   soft launch … reporting: the tools each stage calls, each with whether it would run or ask at the autonomy level
 *                 chosen (publishing and spending always ask)
 *
 * WHAT IT DOES NOT DO. It never invents the study's content: a required input that was not given (the attributes, the
 * concepts, the brands) is asked for, and nothing is built from the registry's example values. It writes nothing: the
 * result is a plan and the survey it would produce. Quota targets need population figures, so quotas are a question to
 * the researcher, not a guess. The wording of each question is the registry's standard wording; a model, when
 * configured, may reword it afterwards under the usual review.
 */
export type ProjectType = "conjoint" | "maxdiff" | "concept_test" | "brand_tracker" | "pricing" | "segmentation" | "nps_drivers";
export const PROJECT_TYPES: { id: ProjectType; name: string; methodology: string; report: string[]; aliases: RegExp }[] = [
  { id: "conjoint", name: "Conjoint (choice-based)", methodology: "conjoint_pricing", report: ["Attribute importance", "Part-worth utilities by level", "Willingness to pay by feature", "Share-of-preference scenarios", "Segments with different preferences"], aliases: /\bconjoint\b|\bcbc\b|\btrade[- ]?offs?\b/i },
  { id: "maxdiff", name: "MaxDiff", methodology: "maxdiff", report: ["Item scores, best to worst", "Share of preference by item", "Reach of the best combinations (TURF)", "Scores by segment"], aliases: /\bmax[- ]?diff\b|\bbest[- ]worst\b/i },
  { id: "concept_test", name: "Concept test", methodology: "sequential_monadic", report: ["Purchase intent by concept (top-2 box)", "Concept comparison with significance", "Diagnostics: uniqueness, relevance, believability", "Likes and dislikes, coded", "The winning concept and why"], aliases: /\bconcept (?:test|screen)|\bmonadic\b/i },
  { id: "brand_tracker", name: "Brand tracker", methodology: "brand_tracking", report: ["The funnel: awareness to preference, by brand", "Conversion between stages", "Wave-on-wave change, with significance", "Brand by key segment"], aliases: /\bbrand (?:track|health|funnel)|\btracker\b/i },
  { id: "pricing", name: "Pricing", methodology: "van_westendorp", report: ["The acceptable price range", "Optimal and indifference price points", "Demand and revenue by price", "Price sensitivity by segment"], aliases: /\bpric(?:e|ing)\b|\bvan ?westendorp\b|\bgabor\b|\bwilling(?:ness)? to pay\b/i },
  { id: "segmentation", name: "Segmentation", methodology: "segmentation", report: ["The dimensions behind the battery (factors)", "The segments: size and profile", "What defines each segment", "A typing tool: the questions that assign a respondent"], aliases: /\bsegment(?:s|ation)?\b|\bpersonas?\b|\bclusters?\b/i },
  { id: "nps_drivers", name: "NPS drivers", methodology: "nps_cx", report: ["NPS and its distribution", "Key drivers of recommendation", "Importance against performance: where to act", "Verbatim themes behind the score", "NPS by segment"], aliases: /\bnps\b|\bnet promoter\b|\bdrivers? of (?:satisfaction|recommend|loyalty)/i },
];

export interface ProjectStep {
  stage: StudyStage;
  title: string;
  /** what does it: survey actions for approval, a registry tool, a check run here, or a person */
  kind: "actions" | "tool" | "check" | "person";
  tool?: string;
  risk: ToolRisk;
  actions?: SurveyAction[];
  /** at the autonomy level given: runs, or asks — and why */
  decision: { action: "auto" | "ask"; because: string };
  status: "ready" | "done" | "needs_input" | "later";
  why: string;
}
export interface ProjectCheck { label: string; passed: boolean; detail: string }
export interface MethodProject {
  type: ProjectType;
  name: string;
  methodology: { id: string; name: string; fit: string; tradeoffs: string[]; caution?: string };
  ready: boolean;
  /** what only the researcher can say; with any of these open, nothing is built */
  needs: { key: string; ask: string; example?: string }[];
  sample: { completes: number; why: string };
  minutes: { typical: number; longest: number; stated: string } | null;
  steps: ProjectStep[];
  /** every draft action of the plan, in order — what "approve the build" applies */
  actions: SurveyAction[];
  /** the survey the plan would produce (nothing is saved), and what the checks saw on it */
  result: SurveyDefinition | null;
  checks: ProjectCheck[];
  report: string[];
  autonomy: Autonomy;
  notes: string[];
}
export interface ProjectOptions { objective?: string; inputs?: MethodInputs; autonomy?: Autonomy; /** pricing: "range" (Van Westendorp, default) or "demand" (Gabor–Granger) */ pricing?: "range" | "demand" }

const ALL: Methodology[] = STUDY_METHODOLOGIES;
export function projectTypeFor(text: string): ProjectType | null {
  const hits = PROJECT_TYPES.filter((p) => p.aliases.test(text));
  /* "pricing" is also a word in a conjoint brief: the named method wins over the general word */
  return (hits.find((p) => p.id !== "pricing") ?? hits[0])?.id ?? null;
}

const filled = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : typeof v === "number" ? Number.isFinite(v) : typeof v === "string" ? v.trim().length > 0 : v != null);
const hasDemographics = (def: SurveyDefinition) => def.questions.some((q) => /\b(?:age|gender|sex)\b/i.test(`${q.code} ${q.variableName} ${String(q.text ?? "")}`) || (q as { analysis?: { role?: string } }).analysis?.role === "segmentation");

/** the method's analysis, read off the questions the build produced */
function methodPlan(type: ProjectType, before: SurveyDefinition, after: SurveyDefinition): SurveyAction[] {
  const old = new Set(before.questions.map((q) => q.id));
  const fresh = after.questions.filter((q) => !old.has(q.id));
  const has = (method: string) => (after.research?.analysisPlan?.tests ?? []).some((t) => t.method === method);
  const out: Record<string, unknown>[] = [];
  const first = (pred: (q: Question) => boolean) => fresh.find(pred);
  if (type === "conjoint") {
    const cj = first((q) => /conjoint|cbc/.test(q.type));
    if (cj && !has("hb")) out.push({ op: "add_analysis_test", method: "hb", variables: [cj.variableName], priority: 1, reason: "individual-level utilities for the choice exercise: importance, willingness to pay and the simulator read them" });
    if (cj && !has("conjoint_utilities")) out.push({ op: "add_analysis_test", method: "conjoint_utilities", variables: [cj.variableName], priority: 1, reason: "aggregate part-worths and attribute importance" });
  }
  if (type === "maxdiff") {
    const md = first((q) => /maxdiff/.test(q.type));
    if (md && !has("maxdiff_scores")) out.push({ op: "add_analysis_test", method: "maxdiff_scores", variables: [md.variableName], priority: 1, reason: "item scores from the best and worst choices" });
    if (md && !has("hb")) out.push({ op: "add_analysis_test", method: "hb", variables: [md.variableName], priority: 2, reason: "individual-level scores, for segments and TURF" });
  }
  if (type === "segmentation") {
    const grid = first((q) => /^matrix/.test(q.type));
    if (grid && !has("factor")) out.push({ op: "add_analysis_test", method: "factor", variables: [grid.variableName], priority: 1, reason: "the dimensions behind the battery, before clustering on them" });
    if (grid && !has("cluster")) out.push({ op: "add_analysis_test", method: "cluster", variables: [grid.variableName], priority: 1, reason: "the segments" });
  }
  if (type === "nps_drivers") {
    const nps = first((q) => q.type === "nps");
    const grid = first((q) => /^matrix/.test(q.type));
    if (nps && !has("nps")) out.push({ op: "add_analysis_test", method: "nps", outcome: nps.variableName, variables: [nps.variableName], priority: 1, reason: "the score and its distribution" });
    if (nps && grid && !has("driver_analysis")) out.push({ op: "add_analysis_test", method: "driver_analysis", outcome: nps.variableName, variables: [grid.variableName], priority: 1, reason: "which attributes move the likelihood to recommend" });
  }
  return out as unknown as SurveyAction[];
}

const DEMOGRAPHICS: SurveyAction[] = [
  { op: "create_block", title: "About you" },
  { op: "create_question", block: "About you", newPage: true, type: "single_select", code: "D_AGE", text: "Which age group are you in?", required: true, options: ["18 to 24", "25 to 34", "35 to 44", "45 to 54", "55 to 64", "65 or older"] },
  { op: "create_question", block: "About you", newPage: false, type: "single_select", code: "D_GENDER", text: "How do you describe your gender?", required: true, options: ["Woman", "Man", "In another way", "Prefer not to say"] },
] as unknown as SurveyAction[];

export function methodProject(def: SurveyDefinition, type: ProjectType, opts: ProjectOptions = {}): MethodProject {
  const spec = PROJECT_TYPES.find((p) => p.id === type);
  if (!spec) throw new Error(`Unknown project type “${String(type)}”. One of: ${PROJECT_TYPES.map((p) => p.id).join(", ")}.`);
  const methodId = type === "pricing" && opts.pricing === "demand" ? "gabor_granger" : spec.methodology;
  const m = ALL.find((x) => x.id === methodId);
  if (!m) throw new Error(`The methodology “${methodId}” is not in the registry.`);
  const inputs = opts.inputs ?? {};
  const autonomy = opts.autonomy ?? "checkpoints";
  const run = { autonomy, stage: "design" as StudyStage };
  const decide = (stage: StudyStage, risk: ToolRisk, tool?: string) => decideStep({ ...run, stage }, { risk, tool, stage });
  const notes: string[] = [];

  /* what only the researcher can say */
  const needs: MethodProject["needs"] = m.inputs.filter((i) => i.required && !filled((inputs as Record<string, unknown>)[i.key])).map((i) => ({ key: i.key, ask: i.label, ...(i.example ? { example: i.example } : {}) }));
  if (!opts.objective?.trim() && !def.research?.objective?.trim()) needs.push({ key: "objective", ask: "What should this study find out?", example: `Which ${type === "concept_test" ? "concept" : type === "pricing" ? "price" : "option"} should we take forward, and why` });

  /* the sample the method needs */
  const cells = m.sample.perCell ? Math.max(1, (inputs.concepts?.length ?? 0) || 1) : 1;
  const wanted = typeof inputs.sample === "number" && inputs.sample > 0 ? Math.round(inputs.sample) : null;
  const need = m.sample.min * cells;
  const completes = wanted ?? need;
  const sampleWhy = wanted
    ? `${wanted} completes, as given. The method needs ${need}${m.sample.perCell ? ` (${m.sample.min} per cell × ${cells})` : ""}: ${m.sample.note}.${wanted < need ? " That is fewer than the method needs; the results will be less stable than the note describes." : ""}`
    : `${need} completes${m.sample.perCell ? ` (${m.sample.min} per cell × ${cells})` : ""}: ${m.sample.note}.`;

  const base: Pick<MethodProject, "type" | "name" | "methodology" | "report" | "autonomy" | "sample"> = {
    type, name: spec.name, autonomy, report: spec.report, sample: { completes, why: sampleWhy },
    methodology: { id: m.id, name: m.name, fit: m.fit, tradeoffs: m.tradeoffs, ...(m.caution ? { caution: m.caution } : {}) },
  };
  if (needs.length) {
    return { ...base, ready: false, needs, minutes: null, steps: needs.map((n) => ({ stage: "design" as StudyStage, title: n.ask, kind: "person" as const, risk: "read" as ToolRisk, decision: { action: "ask" as const, because: "Only you can say this; nothing is built from example values." }, status: "needs_input" as const, why: n.example ? `For example: ${n.example}` : "Required by the method." })), actions: [], result: null, checks: [], notes: ["Nothing was built: the method's required inputs are missing, and the plan never fills them with examples."] };
  }

  /* ---- design ---- */
  const objective = opts.objective?.trim() || def.research!.objective!.trim();
  const research: SurveyAction = { op: "set_research", objective, methodology: m.name, sampleSize: completes } as SurveyAction;
  /* ---- programming: the registry's build, on a copy, step by step so the plan can read what each produced ---- */
  const build = m.build(inputs);
  const errors: string[] = [];
  const apply = (d: SurveyDefinition, acts: SurveyAction[], what: string): SurveyDefinition => {
    if (!acts.length) return d;
    const r = applySurveyActions(d, acts);
    for (const e of r.errors) errors.push(`${what}: ${e}`);
    return r.errors.length ? d : r.def;
  };
  let cur = apply(def, [research], "The research design");
  const afterBuild = apply(cur, build, "The method's block");
  const built = afterBuild !== cur;
  cur = afterBuild;
  const demo = hasDemographics(cur) ? [] : DEMOGRAPHICS;
  cur = apply(cur, demo, "Demographics");
  const plan = built ? methodPlan(type, def, cur) : [];
  cur = apply(cur, plan, "The method's analysis");
  const framework = [{ op: "propose_analysis_plan", merge: true }] as unknown as SurveyAction[];
  cur = apply(cur, framework, "The framework's crosstabs");
  const actions = [research, ...build, ...demo, ...plan, ...framework];

  /* ---- testing: checked here, on the survey the plan would produce ---- */
  const checks: ProjectCheck[] = [];
  checks.push({ label: "Every step of the build applies", passed: errors.length === 0, detail: errors.length ? errors.slice(0, 4).join(" ") : `${actions.length} action(s) applied on a copy; ${cur.questions.length - def.questions.length} question(s) added.` });
  const critical = reviewSurvey(cur).findings.filter((f) => f.severity === "critical");
  checks.push({ label: "No critical finding in the engine's review", passed: critical.length === 0, detail: critical.length ? critical.slice(0, 3).map((f) => f.message).join(" ") : "None." });
  let minutes: MethodProject["minutes"] = null;
  try {
    const calc = interviewLength(cur);
    if (!calc.ok) throw new Error(calc.reason);
    const len = calc.value;
    minutes = { typical: len.typicalMinutes, longest: len.longestMinutes, stated: m.loi };
    const cap = typeof inputs.minutes === "number" && inputs.minutes > 0 ? inputs.minutes : 20;
    checks.push({ label: `The interview fits ${cap} minutes`, passed: len.typicalMinutes <= cap, detail: `About ${len.typicalMinutes} minutes for a typical respondent, ${len.longestMinutes} for one who sees everything (planning rates, not timings). The method alone is ${m.loi}.` });
  } catch (e) { checks.push({ label: "The interview length can be estimated", passed: false, detail: (e as Error).message }); }
  try {
    const pre = pretestSurvey(cur, { respondents: 30 });
    const warn = pre.findings.filter((f) => f.severity === "warning");
    checks.push({ label: "The pre-test raises no warning", passed: warn.length === 0, detail: warn.length ? warn.slice(0, 3).map((f) => f.message).join(" ") : `${pre.paths.respondents} simulated respondents; nothing ambiguous, heavy or leading by the rules.` });
  } catch (e) { checks.push({ label: "The pre-test runs", passed: false, detail: (e as Error).message }); }
  try {
    const cov = coverSurvey(cur, { seed: 20261202 });
    checks.push({ label: "Simulated respondents cover the paths", passed: cov.share >= 95, detail: `${cov.met.length} of ${cov.goals.length} logic goals met (${cov.share}%).${cov.unmet.length ? ` Not met: ${cov.unmet.slice(0, 2).map((u) => u.goal.label).join("; ")}.` : ""}` });
  } catch (e) { checks.push({ label: "Path coverage runs", passed: false, detail: (e as Error).message }); }
  const planTests = cur.research?.analysisPlan?.tests ?? [];
  checks.push({ label: "The method's analysis is in the plan", passed: planTests.length > 0, detail: planTests.length ? planTests.map((t) => t.method.replace(/_/g, " ")).join(", ") : "No test in the plan." });

  /* ---- the steps, stage by stage ---- */
  const steps: ProjectStep[] = [];
  const draft = (stage: StudyStage, title: string, acts: SurveyAction[], why: string) => {
    if (!acts.length) return;
    const risk = acts.map((a) => surveyOpRisk(a.op)).includes("destructive_draft") ? "destructive_draft" : "draft";
    steps.push({ stage, title, kind: "actions", risk, actions: acts, decision: decide(stage, risk), status: "ready", why });
  };
  const tool = (stage: StudyStage, title: string, name: string, why: string, status: ProjectStep["status"] = "later") => {
    const t = toolByName(name);
    const risk: ToolRisk = t?.risk ?? "read";
    steps.push({ stage, title, kind: "tool", tool: name, risk, decision: decide(stage, risk, name), status, why: t ? why : `${why} (The tool ${name} is not in the registry here.)` });
  };
  const check = (stage: StudyStage, c: ProjectCheck) => steps.push({ stage, title: c.label, kind: "check", risk: "read", decision: decide(stage, "read"), status: "done", why: `${c.passed ? "Passed" : "NOT passed"}: ${c.detail}` });

  draft("design", "Record the research design", [research], `The objective, ${m.name}, and ${completes} completes. ${sampleWhy}`);
  steps.push({ stage: "design", kind: "person", title: "Quota targets", risk: "read", decision: { action: "ask", because: "Targets need population figures only you have; none are assumed." }, status: "needs_input", why: "Give the share of each age group and gender (or other cells) the sample should match. Without targets the survey fields with no quotas." });
  draft("programming", `Build the ${m.name} block`, build, m.fit);
  draft("programming", "Add demographics for the banner", demo, "The survey has no age or gender question; tables and quotas need them.");
  draft("programming", "Put the method's analysis in the plan", plan, m.analysis.join("; "));
  draft("programming", "Add the framework's crosstabs", framework, "Every outcome by the demographics, from the analysis framework.");
  for (const c of checks) check("testing", c);
  tool("soft_launch", "Save the draft as a version", "deployment.save_version", "What a deployment can serve.");
  tool("soft_launch", "Put the version on the live link", "deployment.deploy_version", "Publishing to respondents.");
  tool("soft_launch", "Plan the sample across vendors", "recruitment.plan", `Feasibility and cost for ${completes} completes; no order is placed.`);
  tool("soft_launch", "Order the sample", "recruitment.order", "Spends money with a vendor.");
  steps.push({ stage: "fieldwork", kind: "person", title: "Watch fieldwork", risk: "read", decision: decide("fieldwork", "read"), status: "later", why: `Until ${completes} completes: pace, quota fill, drop-off by page, the quality flags.` });
  tool("cleaning", "Re-assess every response with the quality rules", "quality.recompute", "After fieldwork closes.");
  tool("cleaning", "Decide the flagged responses", "quality.review", "Keep, remove or review later, each with a reason.");
  tool("analysis", "Run the plan", "analytics.plan_apply", `${planTests.length} test(s) and the crosstabs.`);
  if (planTests.some((t) => t.method === "hb" || t.method === "latent_class" || t.method === "sem")) tool("analysis", "Start the model run", "analytics.model_start", "The hierarchical Bayes / latent class estimation, as a chunked job.");
  steps.push({ stage: "reporting", kind: "person", title: "The report", risk: "draft", decision: decide("reporting", "draft"), status: "later", why: `Sections: ${spec.report.join("; ")}.` });
  tool("reporting", "Export the data", "data.export", "Sends data outside the platform.");

  if (m.caution) notes.push(m.caution);
  if (m.workflow) notes.push(`${m.workflow.label}: ${m.workflow.note}`);
  notes.push(`At “${AUTONOMY_LEVELS.find((a) => a.id === autonomy)!.name}”: ${steps.filter((s) => s.decision.action === "ask").length} of ${steps.length} steps wait for you. Publishing, spending and sending data outside always do.`);
  return { ...base, ready: errors.length === 0, needs: [], minutes, steps, actions, result: errors.length === 0 ? cur : null, checks, notes };
}
