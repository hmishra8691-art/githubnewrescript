import { z } from "zod";

/**
 * THE ANALYSIS FRAMEWORK, WRITTEN BEFORE A SINGLE RESPONSE EXISTS.
 *
 * A questionnaire is an instrument for an analysis, so what each question
 * is FOR — its role in the design, how it is measured, what it will be
 * tabulated against, which hypothesis it serves — belongs with the question,
 * and the tables and tests the study will run belong with the research
 * design. Both are planned here, in the definition, so that:
 *
 *   - the copilot and the engine can check the plan against the survey
 *     (an unmeasured construct, a test on the wrong measurement level, a
 *     crosstab against a deleted question) before fieldwork;
 *   - deleting or retyping a question can say what analysis it breaks;
 *   - after fieldwork the plan runs as it was written — every entry here is
 *     convertible into an `@rescript/analytics` AnalysisDefinition.
 *
 * Every field is optional. A survey without a plan is exactly the survey it
 * was before this existed; nothing here changes how a respondent is asked.
 */

export const ANALYSIS_ROLES = ["dependent", "independent", "mediator", "moderator", "control", "segmentation", "screening", "descriptive"] as const;
export type AnalysisRole = (typeof ANALYSIS_ROLES)[number];

/** the level a question measures at — inferred from its type unless the researcher overrides it */
export const MEASUREMENT_LEVELS = ["nominal", "ordinal", "interval", "ratio", "multi", "text", "rank", "allocation", "choice", "date"] as const;
export type MeasurementLevel = (typeof MEASUREMENT_LEVELS)[number];

/** what can be run — each one maps to an `@rescript/analytics` analysis kind */
export const ANALYSIS_METHODS = [
  "frequencies", "mean", "median", "top_box", "nps", "crosstab",
  "chi_square", "t_test", "anova", "manova", "mann_whitney", "kruskal_wallis",
  "correlation", "regression", "logistic_regression", "factor", "reliability", "cluster",
  "conjoint_utilities", "maxdiff_scores", "turf", "driver_analysis", "text_themes",
  "ranking_scores", "allocation_shares", "pricing", "brand_funnel",
  /* advanced models from the plan (2026-10-22): hierarchical Bayes for a CBC / MaxDiff exercise, latent class segmentation, SEM / CFA */
  "hb", "latent_class", "sem",
  /* S5c: research-method analyses */
  "iat_dscore", "shelf_share", "kano",
  "sequential_monadic",
  /* December 2026: the task question types — each is analysed by its own analysis of the same name */
  "tree_test", "prototype_test", "site_task", "journey_map",
] as const;
export type AnalysisMethod = (typeof ANALYSIS_METHODS)[number];

/**
 * THE SETTINGS A PLANNED TEST CARRIES BEYOND ITS VARIABLES (2026-10-22) — each
 * method reads only its own keys (`planBridge.testDefinition` passes a
 * whitelist per method), so a key another method uses is ignored, never run.
 *   hb            chains, burnIn, draws, thin, seed, priorVariance, priorDf
 *   latent_class  minClasses, maxClasses, starts, seed, classes, covariates (refused: not estimated)
 *   sem           syntax (lavaan-style), scaling ("marker" | "unit_variance"), hypothesisPaths {H2: "TRUST ~ PRICE"}
 *   regression    bootstrap (draws for the indirect effect of a mediation, 200–10,000), seed
 *   reliability   omega (McDonald's ω from a one-factor CFA beside α)
 *   pricing       method ("gabor_granger"), prices (one per purchase-intent question, ascending), acceptCodes
 * Absent = the method's defaults, exactly as before this field existed.
 */
export const PlannedTestOptions = z.record(z.string(), z.unknown());
export type PlannedTestOptions = z.infer<typeof PlannedTestOptions>;

/** `question.analysis` — what this question is for */
export const QuestionAnalysis = z.object({
  role: z.enum(ANALYSIS_ROLES).optional(),
  /** override of the inferred level */
  measurement: z.enum(MEASUREMENT_LEVELS).optional(),
  /** how it is reported on its own: distribution, mean, top-2-box… */
  primary: z.array(z.enum(ANALYSIS_METHODS)).default([]),
  /** variables (names or codes) it is tabulated against */
  crosstabBy: z.array(z.string()).default([]),
  /** modelling it takes part in */
  modeling: z.array(z.enum(ANALYSIS_METHODS)).default([]),
  /** variables it is expected to relate to (an independent's dependent, and back) */
  relatedTo: z.array(z.string()).default([]),
  /** hypothesis labels — "H1", "H2" — the research design's hypotheses by position */
  hypotheses: z.array(z.string()).default([]),
  /** the research construct it measures, by name */
  construct: z.string().optional(),
  notes: z.string().optional(),
});
export type QuestionAnalysis = z.infer<typeof QuestionAnalysis>;

export const PlannedCrosstab = z.object({
  id: z.string(),
  /** variables down the side */
  rows: z.array(z.string()).min(1),
  /** variables across the top (a banner when several) */
  columns: z.array(z.string()).min(1),
  measure: z.enum(["pct_col", "pct_row", "count", "mean"]).optional(),
  /** 1 = answers a hypothesis or the objective directly; 2 = profiling; 3 = exploratory */
  priority: z.number().int().min(1).max(3).default(2),
  /**
   * How much the plan leans on it (audit P-7): "essential" answers a hypothesis or what the design demands,
   * "recommended" profiles the outcome, "exploratory" is worth a look but not worth a place in every report.
   * Absent = derived from the priority and the hypotheses it serves.
   */
  tier: z.enum(["essential", "recommended", "exploratory"]).optional(),
  hypotheses: z.array(z.string()).default([]),
  reason: z.string().optional(),
});
export type PlannedCrosstab = z.infer<typeof PlannedCrosstab>;

export const PlannedTest = z.object({
  id: z.string(),
  method: z.enum(ANALYSIS_METHODS),
  /** the outcome (dependent) variable, where the method has one */
  outcome: z.string().optional(),
  /** the other variables — predictors, the grouping variable, the items of a scale */
  variables: z.array(z.string()).default([]),
  /** a grouping variable for comparisons (t-test, ANOVA) */
  groupBy: z.string().optional(),
  /** a moderator whose interaction the model includes */
  moderator: z.string().optional(),
  /** a mediator the model routes through */
  mediator: z.string().optional(),
  priority: z.number().int().min(1).max(3).default(2),
  /**
   * How much the plan leans on it (audit P-7): "essential" answers a hypothesis or what the design demands,
   * "recommended" profiles the outcome, "exploratory" is worth a look but not worth a place in every report.
   * Absent = derived from the priority and the hypotheses it serves.
   */
  tier: z.enum(["essential", "recommended", "exploratory"]).optional(),
  hypotheses: z.array(z.string()).default([]),
  reason: z.string().optional(),
  /** method settings (see PlannedTestOptions) — absent on every item planned before 2026-10-22 */
  options: PlannedTestOptions.optional(),
});
export type PlannedTest = z.infer<typeof PlannedTest>;

export const PlannedDerived = z.object({
  name: z.string(),
  kind: z.enum(["mean_score", "sum_score", "top_box", "bottom_box", "recode", "count", "flag", "index"]),
  /** the variables it is built from */
  from: z.array(z.string()).min(1),
  /** a calc expression, where the kind is not enough */
  expression: z.string().optional(),
  reason: z.string().optional(),
});
export type PlannedDerived = z.infer<typeof PlannedDerived>;

export const PlannedSegment = z.object({
  name: z.string(),
  /** the variables that define the segments */
  by: z.array(z.string()).min(1),
  reason: z.string().optional(),
});
export type PlannedSegment = z.infer<typeof PlannedSegment>;

/** how the planned tests are corrected for running many of them */
export const MULTIPLE_COMPARISONS = ["none", "bonferroni", "holm", "bh"] as const;
export type MultipleComparisons = (typeof MULTIPLE_COMPARISONS)[number];
/** how missing answers are handled */
export const MISSING_DATA = ["listwise", "pairwise", "impute_none"] as const;
export type MissingDataPolicy = (typeof MISSING_DATA)[number];

/**
 * THE PLAN'S WEIGHTING (Intelligent Mode IM9, 2026-11-06): rim targets — each variable's category shares, keyed by
 * the option code — and the cap on the weights. Every analysis the plan runs is weighted by it; `basis` says where
 * the targets come from ("the 2021 census"). The words of `qualityStandards.weighting` stay the description.
 */
export const PlanWeighting = z.object({
  rim: z.array(z.object({ variable: z.string(), targets: z.record(z.number().nonnegative()) })).min(1).max(8),
  cap: z.tuple([z.number().positive(), z.number().positive()]).optional(),
  basis: z.string().max(200).optional(),
});
export type PlanWeighting = z.infer<typeof PlanWeighting>;

/**
 * OPEN TEXT TO NUMBERS (Level 5 roadmap M9, Phase 3 — 2026-12-03): how one open-ended question becomes variables.
 * A frame is a rule, not a result: the variables are computed from the answers every time a dataset is built
 * (analytics textToNumbers.ts), so a new response is coded the moment it arrives and nothing stored can go stale.
 *
 *   codes      a code frame of words and phrases ("price" = price, cost*, "too expensive"); a code may sit in a net
 *   list       a list of names to find, with their spellings (unaided brand awareness): mentions, first mention, count
 *   number     the number in an answer typed as text ("about 3 or 4", "twenty-five", "£5.50")
 *   sentiment  negative / neutral / positive, by the engine's word lists
 */
const FRAME_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
export const TextFrameCode = z.object({
  code: z.string().regex(FRAME_KEY),
  label: z.string().min(1).max(160),
  /** words and phrases, any of which codes the answer: a word matches a whole word; "cost*" matches by prefix; a phrase matches its words in order */
  any: z.array(z.string().min(1).max(80)).max(80).default([]),
  /** an answer holding any of these is not given this code */
  not: z.array(z.string().min(1).max(80)).max(40).optional(),
  /** do not code when the matched word is negated ("not expensive") */
  unlessNegated: z.boolean().optional(),
  /** the net this code counts towards */
  net: z.string().regex(FRAME_KEY).optional(),
});
export const TextFrameItem = z.object({ code: z.string().regex(FRAME_KEY), label: z.string().min(1).max(160), aliases: z.array(z.string().min(1).max(80)).max(40).optional() });
export const TextFrame = z.object({
  id: z.string().min(1).max(60),
  /** the open-ended variable it reads */
  variable: z.string().min(1).max(80),
  /** the stem of the variables it makes (default: the variable's own name) */
  name: z.string().regex(FRAME_KEY).optional(),
  kind: z.enum(["codes", "list", "number", "sentiment"]),
  codes: z.array(TextFrameCode).max(120).optional(),
  nets: z.array(z.object({ code: z.string().regex(FRAME_KEY), label: z.string().min(1).max(160) })).max(40).optional(),
  items: z.array(TextFrameItem).max(300).optional(),
  /** list: accept a near-miss spelling of a name of five letters or more (default true) */
  fuzzy: z.boolean().optional(),
  /** number: answers outside this range are treated as not a number, and counted */
  min: z.number().optional(),
  max: z.number().optional(),
  /** number: a range ("2 to 3") becomes its midpoint (default), its low end or its high end */
  range: z.enum(["mid", "low", "high"]).optional(),
  /** number: "none", "never", "nothing" count as 0 (default true) */
  noneIsZero: z.boolean().optional(),
  note: z.string().max(400).optional(),
});
export type TextFrame = z.infer<typeof TextFrame>;
export type TextFrameCode = z.infer<typeof TextFrameCode>;

export const AnalysisPlan = z.object({
  /** IM9: the rim weighting every planned analysis runs with — see PlanWeighting */
  weightingScheme: PlanWeighting.optional(),
  crosstabs: z.array(PlannedCrosstab).default([]),
  tests: z.array(PlannedTest).default([]),
  derived: z.array(PlannedDerived).default([]),
  segments: z.array(PlannedSegment).default([]),
  /** M9: open-ended questions turned into variables by rule — see TextFrame */
  textFrames: z.array(TextFrame).optional(),
  /** who last wrote it — the engine's proposal, the copilot, or the researcher by hand */
  source: z.enum(["engine", "copilot", "researcher"]).optional(),
  updatedAt: z.string().optional(),
  /**
   * Run the plan by itself at the milestones of fieldwork (the first readable
   * base, halfway to target, the target, the end of the field window) and
   * keep the findings — on unless the researcher turns it off.
   */
  autoRun: z.boolean().optional(),
  /** draft the findings report by itself when the target is reached or the field closes — on unless turned off */
  autoReport: z.boolean().optional(),
  /*
   * THE STATISTICAL ANALYSIS PLAN's own decisions (audit DOC-03) — what the
   * crosstabs and tests above leave open. All optional and additive: a plan
   * without them is exactly the plan it was; the SAP document prints the
   * defaults it implies (α = 0.05, no correction stated, listwise missing
   * data) and says they are defaults, so a client reads what was decided
   * and what was assumed.
   */
  /** the significance level the tests are read at (default 0.05) */
  alpha: z.number().gt(0).lt(1).optional(),
  /** how the many planned tests are corrected for multiple comparisons */
  multipleComparisons: z.enum(MULTIPLE_COMPARISONS).optional(),
  /** how the sample is weighted for analysis, in words ("rim weights to age × gender × region, capped 0.3–3") */
  weighting: z.string().optional(),
  /** how missing answers are handled in the analyses */
  missingData: z.enum(MISSING_DATA).optional(),
  /** the sample the analyses are powered for, and why */
  sampleSize: z.object({ target: z.number().int().positive(), rationale: z.string().optional() }).optional(),
  /** looks at the data before fieldwork closes, and what is done with them ("topline at 30 completes; no stopping rule") */
  interimAnalyses: z.string().optional(),
  /** the software the analyses are run in ("Rescript analytics engine v…", "SPSS 29") */
  software: z.string().optional(),
  /**
   * LIVE UPDATING OF THE ADVANCED MODELS (2026-10-22). New responses make an
   * executed HB / latent class / SEM result STALE — it is flagged and a re-run
   * is offered, never overwritten silently. "threshold" re-runs it by itself
   * once `newResponses` more completes are in (checked by the fieldwork cron);
   * absent or "manual" = flag and offer only.
   */
  advancedRerun: z.object({ mode: z.enum(["manual", "threshold"]).default("manual"), newResponses: z.number().int().min(1).max(100_000).optional() }).optional(),
});
export type AnalysisPlan = z.infer<typeof AnalysisPlan>;

/** "H1", "H2"… — a hypothesis is named by its position in the research design */
export const hypothesisLabel = (index: number): string => `H${index + 1}`;
