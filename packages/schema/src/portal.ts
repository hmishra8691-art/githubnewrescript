import { z } from "zod";

/**
 * THE RESPONDENT PORTAL, PER SURVEY (Respondent Intelligence Engine, phase 1, 2026-11-20).
 *
 * Optional and absent on every survey made before it: a survey without `portal` (or with `enabled: false`) behaves
 * exactly as it always has, and its links are untouched. With it, the people on the respondent list who have a
 * portal account see this survey after signing in, and the researcher decides here what they may see and change.
 *
 * Everything here is a PERMISSION the researcher grants; the default of each is the careful one (see nothing extra,
 * change nothing). The decisions themselves are `@rescript/engine` portalPolicy.ts — one function per question
 * ("may this answer be edited now?"), used by the portal and by the Studio's preview of it.
 */
export const PortalEditing = z.object({
  /**
   * none            answers are final at submission
   * until_deadline  editable until `deadline`
   * window          editable for `windowHours` after each submission
   * until_locked    editable until the researcher locks the respondent's assessment (or all of them)
   */
  mode: z.enum(["none", "until_deadline", "window", "until_locked"]).default("none"),
  deadline: z.string().datetime().optional(),
  windowHours: z.number().positive().max(24 * 365).optional(),
  /** question ids that can never be edited (a screener, a consent) */
  lockedQuestions: z.array(z.string()).max(2000).default([]),
  /** section / block / page ids whose questions can never be edited */
  lockedSections: z.array(z.string()).max(500).default([]),
  /** when present, ONLY these questions can be edited */
  onlyQuestions: z.array(z.string()).max(2000).optional(),
  /** the researcher locked every respondent's answers at this moment (until_locked) */
  lockedAt: z.string().datetime().optional(),
});
export type PortalEditing = z.infer<typeof PortalEditing>;

/* ------------------------------------------------------------------ the scorecard (phase 2) */

/**
 * WHERE ONE SCORE COMES FROM. A scorecard does not score anything a second time: a knowledge test is marked by the
 * assessment engine and a scale is usually a calculated variable already; a dimension POINTS at one of them.
 *
 *   test_total   the paper's marks                      (def.assessment)
 *   test_topic   the marks of one topic of the paper
 *   variable     a calculated variable, by its code     (the validated scales in the template library make these)
 *   items        answers added up or averaged here, for a scale with no calculated variable of its own
 */
export const ScoreItem = z.object({
  question: z.string().min(1).max(200),
  /** a grid's row, when the item is one row of a grid */
  row: z.union([z.string(), z.number()]).optional(),
  /** a reverse-keyed item: counted as (lowest + highest − answer) */
  reverse: z.boolean().default(false),
});
export const ScoreSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("test_total") }),
  z.object({ kind: z.literal("test_topic"), topic: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("variable"), name: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("items"), method: z.enum(["sum", "mean"]).default("sum"), items: z.array(ScoreItem).min(1).max(400) }),
]);
export type ScoreSource = z.infer<typeof ScoreSource>;

/** a named range of a score: everything above the previous band's `upTo`, up to and including this one's */
export const ScoreBand = z.object({
  upTo: z.number(),
  label: z.string().min(1).max(80),
  /** what the range means, in the respondent's words — never a diagnosis */
  note: z.string().max(600).optional(),
});
export type ScoreBand = z.infer<typeof ScoreBand>;

export const ScoreDimension = z.object({
  id: z.string().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/),
  label: z.string().min(1).max(120),
  description: z.string().max(600).optional(),
  source: ScoreSource,
  /** the lowest and highest possible score; worked out for a test and for items, needed for a variable to draw a bar */
  min: z.number().optional(),
  max: z.number().optional(),
  /** false for a score where less is better (stress, errors): comparisons are worded the other way round */
  higherIsBetter: z.boolean().default(true),
  bands: z.array(ScoreBand).max(12).default([]),
  /** phase 3: a change over time smaller than this is worded "about the same" (absent: any change counts) */
  minChange: z.number().positive().optional(),
});
export type ScoreDimension = z.infer<typeof ScoreDimension>;

export const PortalScorecard = z.object({
  dimensions: z.array(ScoreDimension).max(40).default([]),
  /** one headline figure: the average position (0–100) across the dimensions that could be scored */
  overall: z.object({ label: z.string().min(1).max(120).default("Overall") }).optional(),
});
export type PortalScorecard = z.infer<typeof PortalScorecard>;

/**
 * COMPARISON WITH OTHER PEOPLE. A respondent only ever sees a figure about a GROUP, and only when the group has at
 * least `minCohort` people: 10 is the floor and cannot be lowered (decision of 2026-11-20).
 */
export const BENCHMARK_FLOOR = 10;
export const BenchmarkGroup = z.object({
  id: z.string().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/),
  label: z.string().min(1).max(120),
  /** what splits people into groups: a single-choice question (by id) or a field of the respondent list */
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("question"), ref: z.string().min(1).max(200) }),
    z.object({ kind: z.literal("embedded"), ref: z.string().min(1).max(200) }),
  ]),
});
export type BenchmarkGroup = z.infer<typeof BenchmarkGroup>;
export const PortalBenchmark = z.object({
  enabled: z.boolean().default(false),
  minCohort: z.number().int().min(BENCHMARK_FLOOR).max(100000).default(BENCHMARK_FLOOR),
  groups: z.array(BenchmarkGroup).max(6).default([]),
});
export type PortalBenchmark = z.infer<typeof PortalBenchmark>;

/**
 * RESULTS OVER TIME (phase 3). A person's history is every completed attempt of this survey, and — when surveys of
 * one workspace carry the same series `id` — the attempts of those surveys too (a yearly survey programmed anew
 * each year). Scores are compared across time only when they were scored the same way (engine history.ts).
 */
export const PortalSeries = z.object({
  id: z.string().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/),
  label: z.string().min(1).max(120),
  /** what this survey is called within the series: "2026", "Spring term", "Week 6" */
  period: z.string().max(60).optional(),
  /** the assessment is meant to be repeated: the portal shows when the next one is due */
  repeatEveryDays: z.number().int().min(1).max(1830).optional(),
});
export type PortalSeries = z.infer<typeof PortalSeries>;

/**
 * A DIARY OR MISSION PLAN (Level 5 roadmap Q10, 2026-12-02): a study that runs over several days, with what is asked
 * on each. One entry a day; each entry is one completion of this survey, started from the portal, which passes the
 * day and its tasks in (`DIARY_DAY`, `DIARY_TASKS`) so the survey can show that day's questions. Which day an entry
 * counts for is decided by WHEN it was completed, never by what the link said.
 *
 *   days          how long the diary runs, from each participant's own first day
 *   timezone      the IANA zone a "day" is counted in (the study's, not each phone's)
 *   dayStartsAt   the hour a diary day begins (4 = an entry at 1 am still belongs to the evening before)
 *   graceHours    how long after a day ends its entry may still be made up; it then counts as late
 *   tasks         what to do, on which days, and what it needs: words, a photo, a video
 */
export const PortalDiaryTask = z.object({
  id: z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/),
  title: z.string().min(1).max(120),
  prompt: z.string().max(600).optional(),
  days: z.union([z.literal("every"), z.array(z.number().int().min(1).max(90)).min(1).max(90)]).default("every"),
  needs: z.array(z.enum(["text", "photo", "video"])).max(3).default(["text"]),
});
export type PortalDiaryTask = z.infer<typeof PortalDiaryTask>;
export const PortalDiary = z.object({
  days: z.number().int().min(1).max(90),
  timezone: z.string().min(1).max(60).default("UTC"),
  dayStartsAt: z.number().int().min(0).max(23).default(0),
  graceHours: z.number().int().min(0).max(48).default(12),
  tasks: z.array(PortalDiaryTask).min(1).max(30),
});
export type PortalDiary = z.infer<typeof PortalDiary>;

export const PortalSettings = z.object({
  enabled: z.boolean().default(false),
  /**
   * persistent   one account for the person, across the surveys they are invited to
   * assessment   an account made for this survey alone, which ends with it
   */
  identity: z.enum(["persistent", "assessment"]).default("persistent"),
  /** what the respondent sees after signing in */
  show: z.object({
    /** their own submitted answers */
    answers: z.boolean().default(false),
    /** the questionnaire of earlier attempts */
    history: z.boolean().default(false),
    /** their own scores (the scorecard below) */
    scores: z.boolean().default(false),
    /** the named range each score falls in */
    bands: z.boolean().default(true),
    /** how their scores compare with everyone's and with their own group's */
    comparison: z.boolean().default(false),
    /** phase 3: how their scores have changed across attempts and across the surveys of a series */
    trends: z.boolean().default(false),
    /** phase 5: a few plain sentences about their results, written by fixed rules from their own scores */
    insights: z.boolean().default(false),
    /** …a range their next result would fall in if the recent pattern continued (needs four like results) */
    projection: z.boolean().default(false),
    /** …and the same sentences re-worded by the AI provider. Only the figures are sent — never a name or an answer. */
    aiSummary: z.boolean().default(false),
    /** phase 6: the points, level and badges the survey awards (its gamification), and their streak of on-time completions */
    rewards: z.boolean().default(false),
  }).default({}),
  /** phase 6: respondents may write to the organiser about this assessment, and read the replies */
  messages: z.boolean().default(false),
  series: PortalSeries.optional(),
  /** Q10: a multi-day diary or mission plan; absent for an ordinary assessment */
  diary: PortalDiary.optional(),
  /** phase 2: what is scored, and how it is compared. Absent = this survey shows no scores in the portal. */
  scorecard: PortalScorecard.optional(),
  benchmark: PortalBenchmark.default({}),
  editing: PortalEditing.default({}),
  /** null / absent = the survey's own rule (one attempt, or unlimited with allowRetake) */
  maxAttempts: z.number().int().min(1).max(1000).optional(),
  /** the portal template this survey presents as (phase 4); absent = the standard portal */
  template: z.string().max(60).optional(),
});
export type PortalSettings = z.infer<typeof PortalSettings>;
