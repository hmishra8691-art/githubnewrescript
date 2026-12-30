import type { AnalysisMethod, AnalysisPlan, PlannedCrosstab, PlannedTest, SurveyDefinition } from "@rescript/schema";
import { buildAnalysisFramework, inferQuestionAnalysis, measurementOf } from "@rescript/engine";
import type { AnalysisDefinition, AnalysisKind, DatasetSpec } from "./types.js";

/**
 * THE PLAN BECOMES THE ANALYSES.
 *
 * The analysis framework is written in the definition before fieldwork
 * (`research.analysisPlan`, `question.analysis`). This is the one place
 * that turns it into the `AnalysisDefinition`s this package runs — so what
 * was planned is what is executed, every planned item names the hypothesis
 * it serves, and the Analytics workspace can create the whole set in one
 * step once responses exist. Nothing here reads data: it is a translation,
 * checked by the same `runAnalysis` every hand-built analysis goes through.
 * The plan's derived variables and segments are not analyses of their own:
 * `withPlannedVariables` (plannedVariables.ts) computes them as columns of the
 * run's dataset, so the crosstabs and tests here that name them run on them.
 */

export interface PlannedAnalysis {
  definition: AnalysisDefinition;
  /** where it came from: a planned crosstab or test by id, or a question's primary analysis */
  source: { kind: "crosstab" | "test"; id: string } | { kind: "primary"; questionId: string };
  priority: number;
  hypotheses: string[];
  reason?: string;
}

const METHOD_KIND: Record<AnalysisMethod, AnalysisKind> = {
  frequencies: "descriptive", mean: "descriptive", median: "descriptive", top_box: "topbox", nps: "nps", crosstab: "crosstab",
  chi_square: "test", t_test: "test", anova: "test", manova: "manova", mann_whitney: "test", kruskal_wallis: "test",
  correlation: "correlation", regression: "regression", logistic_regression: "regression", factor: "factor", reliability: "reliability", cluster: "cluster",
  conjoint_utilities: "conjoint", maxdiff_scores: "maxdiff", turf: "turf", driver_analysis: "regression", text_themes: "text",
  ranking_scores: "ranking", allocation_shares: "allocation", pricing: "pricing", brand_funnel: "brand", sequential_monadic: "sequential_monadic", iat_dscore: "iat", shelf_share: "shelf", kano: "kano",
  hb: "hb", latent_class: "lca", sem: "sem",
  /* December 2026: the task types — the analysis kind has the method's own name; its variables are the task questions */
  tree_test: "tree_test", prototype_test: "prototype_test", site_task: "site_task", journey_map: "journey_map",
};

/**
 * THE OPTIONS A PLANNED TEST MAY CARRY INTO ITS ANALYSIS (2026-10-22) — per
 * method, so a key the method does not read never reaches its runner. An item
 * planned before this existed has no options and is translated exactly as before.
 */
const PLAN_OPTION_KEYS: Partial<Record<AnalysisMethod, readonly string[]>> = {
  hb: ["chains", "burnIn", "draws", "thin", "seed", "priorVariance", "priorDf", "includeHoldouts", "scenario"],
  /* covariates are carried so the readiness rule can refuse them in words (the estimator has no covariate model) */
  latent_class: ["minClasses", "maxClasses", "starts", "seed", "classes", "maxIter", "covariates", "distal", "covariateMethod", "bootstrap"],
  sem: ["syntax", "scaling", "hypothesisPaths"],
  regression: ["bootstrap", "seed"],
  reliability: ["omega"],
  sequential_monadic: ["order", "blocks"],
  iat_dscore: ["variable", "excluded"],
  shelf_share: ["time", "examined", "pick2"],
  kano: ["importance"],
  pricing: ["method", "prices", "acceptCodes", "vwCurves", "nmsCheap", "nmsExpensive", "calibration", "ladder"],
};
export function plannedOptions(t: Pick<PlannedTest, "method" | "options">): Record<string, unknown> {
  const keys = PLAN_OPTION_KEYS[t.method];
  if (!keys || !t.options) return {};
  return Object.fromEntries(keys.filter((k) => t.options![k] !== undefined && t.options![k] !== null).map((k) => [k, t.options![k]]));
}
const TEST_NAME: Partial<Record<AnalysisMethod, string>> = { chi_square: "chi_square", t_test: "t_independent", anova: "anova_one_way", mann_whitney: "mann_whitney", kruskal_wallis: "kruskal_wallis" };
const words = (m: string) => m.replace(/_/g, " ");

/**
 * A plan name as the dataset knows it (audit ANALYTICS-05). The plan is written by people and models who say "Q6" as
 * readily as "SAT"; the dataset's columns are variable names only. A question CODE becomes its variable name here,
 * unless a variable of that exact name exists (then the name wins); anything else is passed through unchanged, so a
 * name that is neither is caught by the plan review rather than run as "not in this survey's dictionary".
 */
export function planVariableName(def: SurveyDefinition | undefined, name: string): string {
  if (!def || !name) return name;
  if (def.questions.some((q) => q.variableName === name)) return name;
  const byCode = def.questions.find((q) => String(q.code) === name);
  return byCode?.variableName || name;
}

/** One planned crosstab as a crosstab analysis. */
export function crosstabDefinition(x: PlannedCrosstab, dataset: DatasetSpec, def?: SurveyDefinition): AnalysisDefinition {
  const label = (v: string) => def?.questions.find((q) => q.variableName === v || q.code === v)?.code ?? v;
  const rows = x.rows.map((v) => planVariableName(def, v)), columns = x.columns.map((v) => planVariableName(def, v));
  return {
    name: x.reason ?? `${x.rows.map(label).join(", ")} by ${x.columns.map(label).join(", ")}`,
    kind: "crosstab", dataset, variables: [...rows, ...columns], rows, columns,
    measure: x.measure ?? "pct_col",
    options: { layout: x.columns.length > 1 ? "banner" : "separate", significance: true, planned: x.id, ...(x.hypotheses.length ? { hypotheses: x.hypotheses } : {}) },
    ...(x.reason ? { notes: x.reason } : {}),
  };
}

/** One planned test as the analysis that runs it — variables in the order each runner expects. */
export function testDefinition(planned: PlannedTest, dataset: DatasetSpec, def?: SurveyDefinition): AnalysisDefinition {
  const r = (v: string | undefined) => (v ? planVariableName(def, v) : v);
  const t: PlannedTest = { ...planned, variables: planned.variables.map((v) => planVariableName(def, v)), ...(planned.outcome ? { outcome: r(planned.outcome) } : {}), ...(planned.groupBy ? { groupBy: r(planned.groupBy) } : {}), ...(planned.moderator ? { moderator: r(planned.moderator) } : {}), ...(planned.mediator ? { mediator: r(planned.mediator) } : {}) };
  const kind = METHOD_KIND[t.method];
  /* the method's own settings first, the plan's bookkeeping last (a setting can never overwrite `planned`) */
  const base = { dataset, options: { ...plannedOptions(t), planned: t.id, ...(t.hypotheses.length ? { hypotheses: t.hypotheses } : {}) } as Record<string, unknown>, ...(t.reason ? { notes: t.reason } : {}) };
  const name = t.reason ?? `${words(t.method)}${planned.outcome ? ` — ${planned.outcome}` : ""}`;
  switch (kind) {
    case "test": {
      // the runner reads [measured, grouping]: the outcome first, then the group or the second variable
      // a test planned by sentence (Phase 4) lists the outcome in `variables` too: the same variable once, never "SAT across GENDER and SAT"
      const variables = [...new Set([t.outcome, t.groupBy ?? t.variables[0], ...(t.groupBy ? t.variables : t.variables.slice(1))].filter((v): v is string => !!v))];
      return { ...base, name, kind, variables, options: { ...base.options, test: TEST_NAME[t.method] ?? "auto" } };
    }
    case "regression": {
      if (t.mediator && t.variables.length) return { ...base, name, kind, variables: [t.outcome!, t.variables[0], t.mediator], options: { ...base.options, model: "mediation" } };
      const xs = [...t.variables, ...(t.moderator ? [t.moderator] : [])];
      return { ...base, name, kind, variables: [t.outcome!, ...xs], options: { ...base.options, model: t.method === "logistic_regression" ? "logistic" : "linear", ...(t.moderator && xs.length >= 2 ? { moderation: true, interactions: [[xs[0], t.moderator]] } : {}) } };
    }
    case "correlation": return { ...base, name, kind, variables: [...(t.outcome ? [t.outcome] : []), ...t.variables], options: { ...base.options, method: "pearson" } };
    /* MANOVA: the outcomes are its variables, the plan's grouping variable its `by` */
    case "manova": return { ...base, name, kind, variables: [...new Set([...(t.outcome ? [t.outcome] : []), ...t.variables])].filter((v) => v !== t.groupBy), options: { ...base.options, ...(t.groupBy ? { by: t.groupBy } : {}) } };
    case "topbox": return { ...base, name, kind, variables: [...(t.outcome ? [t.outcome] : []), ...t.variables], options: { ...base.options, primaryBox: 2 } };
    /* advanced models: HB reads the one exercise question; latent class its indicators; SEM its syntax (the variables are what the syntax observes, for the trace) */
    case "hb": return { ...base, name, kind, variables: [...new Set([...(t.outcome ? [t.outcome] : []), ...t.variables])] };
    case "lca": return { ...base, name, kind, variables: [...new Set(t.variables)] };
    case "sem": return { ...base, name, kind, variables: [...new Set([...(t.outcome ? [t.outcome] : []), ...t.variables])] };
    case "maxdiff": case "conjoint": case "nps": case "turf": case "text": case "ranking": case "allocation": case "pricing": case "brand": case "reliability": case "factor": case "cluster": case "descriptive": case "crosstab":
    default:
      return { ...base, name, kind, variables: [...(t.outcome ? [t.outcome] : []), ...t.variables, ...(t.groupBy ? [t.groupBy] : [])] };
  }
}

/**
 * Everything the plan says to run, as analyses — the planned crosstabs and
 * tests, and (when asked) each question's primary analysis. Ordered by
 * priority, hypothesis-linked first, so "create the planned analyses" lands
 * the important ones at the top of the rail.
 */
export function plannedAnalyses(def: SurveyDefinition, dataset: DatasetSpec, opts: { primaries?: boolean; plan?: AnalysisPlan } = {}): PlannedAnalysis[] {
  const plan = opts.plan ?? def.research?.analysisPlan ?? buildAnalysisFramework(def);
  const out: PlannedAnalysis[] = [];
  for (const x of plan.crosstabs) out.push({ definition: crosstabDefinition(x, dataset, def), source: { kind: "crosstab", id: x.id }, priority: x.priority, hypotheses: x.hypotheses, ...(x.reason ? { reason: x.reason } : {}) });
  for (const t of plan.tests) out.push({ definition: testDefinition(t, dataset, def), source: { kind: "test", id: t.id }, priority: t.priority, hypotheses: t.hypotheses, ...(t.reason ? { reason: t.reason } : {}) });
  if (opts.primaries) {
    for (const q of def.questions) {
      if (["html", "custom_component", "media_timeline"].includes(q.type)) continue;
      const a = inferQuestionAnalysis(def, q);
      if (a.role === "screening") continue;
      const m = a.primary[0];
      if (!m) continue;
      const kind = METHOD_KIND[m];
      if (kind === "crosstab") continue;
      out.push({ definition: { name: `${q.code} — ${words(m)}`, kind, dataset, variables: [q.variableName], options: { planned: `primary:${q.id}`, ...(kind === "topbox" ? { primaryBox: 2 } : {}), ...(kind === "descriptive" && measurementOf(q) !== "nominal" ? { statistics: ["mean", "median"] } : {}) } }, source: { kind: "primary", questionId: q.id }, priority: a.role === "dependent" ? 1 : 2, hypotheses: a.hypotheses });
    }
  }
  /* IM9: the plan's weighting runs with every planned analysis — a definition that already carries its own keeps it */
  if (plan.weightingScheme) for (const p of out) if (!p.definition.weighting) p.definition.weighting = { rim: plan.weightingScheme.rim.map((r) => ({ variable: planVariableName(def, r.variable), targets: r.targets })), ...(plan.weightingScheme.cap ? { cap: plan.weightingScheme.cap } : {}) };
  return out.sort((a, b) => (b.hypotheses.length ? 1 : 0) - (a.hypotheses.length ? 1 : 0) || a.priority - b.priority);
}
