import { z } from "zod";
import { Condition } from "./conditions.js";

/**
 * Response Quality & Fraud Detection — the CONFIGURATION half of the model.
 *
 * Everything the researcher can decide lives here, inside the survey
 * definition (`def.quality`), so it versions, autosaves, exports and previews
 * with the survey like every other feature area. The engine that reads it is
 * `@rescript/quality`; the runtime's event collector reads only
 * `quality.telemetry` (what it is allowed to record).
 *
 * Two principles the shape enforces:
 *   - every rule has an id, an enabled flag, a severity, a weight and its own
 *     thresholds, so "Custom" strictness is just a table of these values and
 *     the presets are values too (see `STRICTNESS_PRESETS` in the engine);
 *   - a result is never a verdict. The engine produces two separate scores
 *     (quality 0–100 where 100 is best; fraud risk 0–100 where 100 is worst)
 *     plus a classification derived from configurable bands, and every flag
 *     carries its observed value, benchmark, severity and contribution.
 */

export const Strictness = z.enum(["relaxed", "standard", "strict", "very_strict", "custom"]);
export type Strictness = z.infer<typeof Strictness>;

export const Severity = z.enum(["low", "medium", "high", "critical"]);
export type Severity = z.infer<typeof Severity>;

export const QualityClass = z.enum(["CLEAN", "REVIEW", "SUSPICIOUS", "HIGHLY_SUSPICIOUS", "CRITICAL"]);
export type QualityClass = z.infer<typeof QualityClass>;

/** The categories every built-in rule belongs to — also the dashboard's columns. */
export const QualityCategory = z.enum([
  "timing", "matrix", "consistency", "pattern", "attention", "open_end",
  "interaction", "navigation", "device", "network", "bot", "duplicate", "cluster", "screener", "custom",
]);
export type QualityCategory = z.infer<typeof QualityCategory>;

/**
 * Per-rule settings. `params` are the rule's own thresholds (documented on the
 * rule in the engine's catalogue); `weight` scales its risk contribution and
 * `qualityWeight` its quality penalty. A rule that is not listed here runs
 * with the preset's defaults for the chosen strictness.
 */
/**
 * What a rule's firing is FOR.
 *
 * `classifying` — it counts toward the fraud-risk score and can move the
 * verdict. `informational` — it is shown as evidence and costs quality
 * points, but it never moves the classification on its own. A pasted answer,
 * one shared IP address, agreeing with every item on a satisfaction grid: real
 * observations, poor grounds for calling a person fraudulent.
 */
export const RuleRole = z.enum(["classifying", "informational"]);
export type RuleRole = z.infer<typeof RuleRole>;

export const RuleSetting = z.object({
  enabled: z.boolean().optional(),
  severity: Severity.optional(),
  /** whether the rule may move the classification, or only inform it */
  role: RuleRole.optional(),
  /** multiplier on the rule's fraud-risk points (1 = as designed) */
  weight: z.number().min(0).max(5).optional(),
  /** multiplier on the rule's quality penalty */
  qualityWeight: z.number().min(0).max(5).optional(),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).optional(),
  /** restrict the rule to these question ids (empty = all applicable) */
  questionIds: z.array(z.string()).optional(),
});
export type RuleSetting = z.infer<typeof RuleSetting>;

/**
 * A researcher-authored rule: an ordinary survey Condition (the same tree,
 * parser and evaluator as display logic) evaluated over the response, where
 * the quality metrics are exposed as calculations — `calc.SYSTEM_SPEEDER_SCORE
 * > 60 AND calc.SYSTEM_ATTENTION_FAILED >= 1`. When it holds, the rule adds
 * risk points / a quality penalty and optionally forces a classification floor.
 */
export const CustomQualityRule = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean().default(true),
  when: Condition,
  severity: Severity.default("medium"),
  riskPoints: z.number().min(0).max(100).default(20),
  qualityPenalty: z.number().min(0).max(100).default(10),
  /** at least this classification when the rule fires */
  minClass: QualityClass.optional(),
  explanation: z.string().optional(),
  questionIds: z.array(z.string()).default([]),
});
export type CustomQualityRule = z.infer<typeof CustomQualityRule>;

/** Fraud-risk bands → classification. Upper bounds, inclusive, ascending. */
export const ClassificationBands = z.object({
  review: z.number().min(0).max(100).default(20),
  suspicious: z.number().min(0).max(100).default(40),
  highlySuspicious: z.number().min(0).max(100).default(60),
  critical: z.number().min(0).max(100).default(80),
});
export type ClassificationBands = z.infer<typeof ClassificationBands>;

/** What the runtime may record. Everything is derived metadata — never clipboard contents. */
export const TelemetryConfig = z.object({
  timing: z.boolean().default(true),
  focus: z.boolean().default(true),
  clipboard: z.boolean().default(true),
  navigation: z.boolean().default(true),
  interaction: z.boolean().default(true),
  device: z.boolean().default(true),
  /** hash the respondent's IP (salted) — never the raw address */
  network: z.boolean().default(true),
  /**
   * S5b (TE-04): per-question viewport visibility (ms at least half on screen, first-seen time — an
   * IntersectionObserver) and the deepest scroll per page visit (% of the page height). Times and percentages only.
   */
  visibility: z.boolean().default(true),
  /**
   * S5b (TE-02): the successive VALUES of closed answers (codes, numbers, grid cells; the latest 20 per question,
   * with times relative to the start). Typed text keeps its length only, never the text. Needs `timing`.
   */
  answerHistory: z.boolean().default(true),
  /**
   * S5b (TE-06): idle periods in the page — no input, pointer, key or scroll for `idleSeconds` — as page, start
   * (relative) and duration. Durations only.
   */
  idle: z.boolean().default(true),
  /** the gap, in seconds, that counts as idle */
  idleSeconds: z.number().int().min(10).max(3600).default(60),
  /** a gentle "Are you still there?" through the survey's native popup when an idle period begins — off by default */
  idlePrompt: z.boolean().default(false),
  /** the prompt's own words (absent: the built-in text in the respondent's language) */
  idlePromptText: z.string().max(300).optional(),
  /** text shown in the runtime footer, e.g. "This survey records response timing to protect data quality." */
  disclosure: z.string().optional(),
});
export type TelemetryConfig = z.infer<typeof TelemetryConfig>;
/**
 * The telemetry CATEGORIES — the on/off switches of `TelemetryConfig` (its other fields are settings). A category
 * that is off is listed in the telemetry's `disabled`, so a zero reads as "not measured".
 */
export const TELEMETRY_CATEGORIES = ["timing", "focus", "clipboard", "navigation", "interaction", "device", "network", "visibility", "answerHistory", "idle"] as const;
export type TelemetryCategory = (typeof TELEMETRY_CATEGORIES)[number];

export const PrivacyConfig = z.object({
  /** days to keep raw telemetry after completion; 0 = keep (scores are kept regardless) */
  telemetryRetentionDays: z.number().int().min(0).default(0),
  /** link quality history across studies for the same external respondent id */
  longitudinal: z.boolean().default(false),
});
export type PrivacyConfig = z.infer<typeof PrivacyConfig>;

/**
 * HOW SIGNALS COMBINE INTO A VERDICT — the settings that decide whether a
 * respondent who merely answered quickly from an office network reads as
 * "fast" or as "fraud".
 *
 * `combination`: `correlated` treats signals within one category as views of
 * the same fact (five ways of saying "fast" is one fact, not five), taking
 * the strongest plus a fraction of the rest, and only then combining
 * categories as independent evidence. `independent` is the old noisy-OR
 * over every flag — every signal counted in full.
 *
 * `minPeers`: below this many completes the timing benchmark is the
 * definition's reading-time estimate, which assumes every word is read; a
 * flag against an estimate carries `estimateConfidence` and its points are
 * scaled by it.
 *
 * `minPopulation`: share-of-completes rules (one IP's share, one device's
 * share) are informational until this many completes exist — "7 of 7 from
 * one IP" is a test session, not a farm.
 *
 * `flagged`: what it takes to be FLAGGED rather than merely REVIEW.
 * `strong_or_two_categories` requires at least one strong classifying flag
 * (high-point, confident) or moderate classifying flags in at least
 * `flaggedMinCategories` distinct categories, on top of the risk band.
 * `bands_only` trusts the risk score alone.
 */
export const EvidenceConfig = z.object({
  combination: z.enum(["correlated", "independent"]).default("correlated"),
  minPeers: z.number().int().min(8).max(500).default(30),
  estimateConfidence: z.number().min(0.1).max(1).default(0.6),
  minPopulation: z.number().int().min(5).max(2000).default(30),
  flagged: z.enum(["strong_or_two_categories", "bands_only"]).default("strong_or_two_categories"),
  flaggedMinCategories: z.number().int().min(1).max(5).default(2),
});
export type EvidenceConfig = z.infer<typeof EvidenceConfig>;

/** The three-way verdict a researcher acts on. The five-class scale stays underneath it. */
export const QualityVerdict = z.enum(["PASS", "REVIEW", "FLAGGED"]);
export type QualityVerdict = z.infer<typeof QualityVerdict>;

export const QualityConfig = z.object({
  /*
   * On by default (audit CLEAN-03): a survey whose definition carries no
   * `quality` block — every new survey, every template, every import — is
   * assessed at "standard" strictness. An explicit `enabled: false` is kept.
   * Migration-free: stored definitions that already carry a `quality` object
   * keep exactly what they say.
   */
  enabled: z.boolean().default(true),
  strictness: Strictness.default("standard"),
  evidence: EvidenceConfig.default({}),
  /** a saved profile this config was taken from (informational) */
  profile: z.string().optional(),
  bands: ClassificationBands.default({}),
  /** overrides per built-in rule id */
  rules: z.record(RuleSetting).default({}),
  customRules: z.array(CustomQualityRule).default([]),
  telemetry: TelemetryConfig.default({}),
  /**
   * F7 (2026-12-02): adaptive challenges — a light task (a re-asked question, a word to type, a picture to pick) shown
   * only to a respondent whose session so far gives reason to doubt, at most `maxPerInterview` times. Off unless
   * switched on: an existing survey shows nothing new.
   */
  challenges: z.object({
    enabled: z.boolean().default(false),
    /** the session doubt (0–100) at or above which a challenge is shown */
    threshold: z.number().int().min(10).max(100).default(50),
    maxPerInterview: z.number().int().min(1).max(3).default(2),
    kinds: z.array(z.enum(["reask", "typed", "image"])).min(1).default(["reask", "typed", "image"]),
  }).default({}),
  privacy: PrivacyConfig.default({}),
  /** peers considered for similarity / clustering (newest complete responses) */
  maxPeers: z.number().int().min(50).max(20000).default(3000),
});
export type QualityConfig = z.infer<typeof QualityConfig>;

/**
 * A question marked as an attention check. `expected` is the answer that
 * passes — codes for choice questions, a value (or list) otherwise; `text`
 * checks compare case-insensitively. Instruction-following checks ("select
 * the third option") are the same thing with the instruction in the text.
 */
export const AttentionCheck = z.object({
  kind: z.enum(["explicit", "instruction", "trap", "reverse", "repeat", "knowledge"]).default("explicit"),
  /** passing codes / values; for `trap` these are the codes that FAIL (impossible options) */
  expected: z.array(z.union([z.string(), z.number()])).default([]),
  /** for `repeat`: the earlier question this one must agree with */
  pairedQuestionId: z.string().optional(),
  severity: Severity.default("high"),
  riskPoints: z.number().min(0).max(100).default(25),
  qualityPenalty: z.number().min(0).max(100).default(20),
});
export type AttentionCheck = z.infer<typeof AttentionCheck>;

/**
 * S5b (TE-13): every built-in quality rule id and the threshold keys it takes — what `set_quality_settings` may set,
 * without the engine importing the quality package (which depends on it). `packages/quality` asserts this equals its
 * catalogue (engine.test.ts), so a rule added there and not here fails a test.
 */
export const QUALITY_RULE_PARAMS: Readonly<Record<string, readonly string[]>> = {
  "timing.overall_speeding": ["ratio"],
  "timing.page_speeding": ["ratio", "share"],
  "timing.question_speeding": ["minLatencyMs", "share"],
  "timing.matrix_speeding": ["secPerRow"],
  "timing.openend_speeding": ["charsPerSec"],
  "timing.reading_time": ["wordsPerMin", "share"],
  "timing.uniform": ["maxCv", "minPages"],
  "timing.short_dwell": ["minMs", "share"],
  "timing.idle_then_rush": ["idleSec", "rushRatio"],
  "timing.entropy": ["minEntropy"],
  "timing.acceleration": ["ratio"],
  "timing.pattern_match": ["tolerance", "minPages"],
  "matrix.straightline": ["minRows", "sameShare", "gridShare"],
  "matrix.reverse_straightline": [],
  "matrix.diagonal": ["minRows"],
  /* December 2026: checks written for a question type (quality rules/interactive.ts) */
  "ranking.display_order": ["minItems", "minQuestions"], "allocation.lazy": ["minQuestions"],
  "choice.same_position": ["minTasks", "sameShare"], "choice.always_none": ["minTasks"],
  "click.repeated_point": ["tolerance", "minClicks", "minQuestions"], "click.dead_centre": ["tolerance", "minQuestions"],
  "media.rapid_taps": ["burst"], "recording.empty": ["minKb"],
  "highlight.everything": ["share", "minWords"],
  "media.flat_dial": ["minSamples"], "tree.gave_up_unopened": ["minQuestions"],
  "proto.gave_up_unclicked": ["minQuestions"], "site.finished_instantly": ["minSeconds"], "journey.flat": ["minStages"],
  "matrix.alternating": ["minRows"],
  "matrix.long_run": ["minRun"],
  "matrix.flip_flop": ["minRows", "minRate"],
  "matrix.low_variance": ["maxEntropy"],
  "matrix.midpoint": ["share"],
  "matrix.extremes": ["share"],
  "matrix.signature_match": ["minRows"],
  "consistency.impossible_path": [],
  "consistency.attention_pair": ["tolerance"],
  "consistency.frequency_quantity": [],
  "consistency.exclusive_combined": [],
  "consistency.funnel": [],
  "consistency.part_whole": [],
  "consistency.age_years": [],
  "consistency.piping": [],
  "pattern.low_entropy": ["minQuestions", "maxEntropy"],
  "pattern.high_entropy": ["minEntropy"],
  "pattern.nonsubstantive": ["share", "minOffered"],
  "pattern.middle_bias": ["share"],
  "pattern.extreme_bias": ["share"],
  "pattern.acquiescence": ["share", "minItems"],
  "pattern.mechanical": ["minQuestions"],
  "pattern.rare_options": ["peerShare", "count"],
  "attention.failed": [],
  "attention.multiple_failed": ["count"],
  "attention.knowledge_gap": [],
  "openend.too_short": ["minChars", "share"],
  "openend.gibberish": ["score"],
  "openend.repeated": ["score"],
  "openend.generic": ["share"],
  "openend.irrelevant": [],
  "openend.contradiction": [],
  "openend.duplicate": ["similarity", "minWords"],
  "openend.ai_like": ["score"],
  "openend.pasted": ["share"],
  "openend.machine": ["probability", "prior"],
  "openend.probe_ignored": ["count"],
  "openend.probe_echo": ["similarity"],
  "interaction.paste_ratio": ["ratio", "minPastes"],
  "interaction.rapid_paste_submit": ["withinMs"],
  "interaction.answered_unseen": ["minQuestions"],
  "interaction.flip_flop": ["reversals", "questions"],
  "interaction.out_of_focus": ["share"],
  "navigation.cycling": ["backs", "withinSec"],
  "navigation.reloads": ["count"],
  "navigation.fingerprint_match": ["minBacks"],
  "navigation.screener_edits": [],
  "device.duplicate": ["count"],
  "device.same_device_same_network": ["count"],
  "device.webdriver": [],
  "device.locale_timezone": ["expectedTimezonePrefix"],
  "network.duplicate_ip": ["count"],
  "network.ip_density": ["share", "minCount"],
  "network.risk_provider": ["minRisk"],
  "bot.machine_timing": ["maxPageMs"],
  "bot.even_typing": ["minKeys", "maxVariation"],
  "bot.pointer_jump": ["minClicks", "share"],
  "challenge.failed": ["count"],
  "bot.pointer_ruler": ["minClicks", "share"],
  "bot.superhuman_typing": ["minKeys", "maxCharsPerSecond"],
  "bot.no_interaction": ["share"],
  "bot.impossible_sequence": [],
  "duplicate.answers": ["similarity", "minQuestions"],
  "duplicate.multi_signal": ["similarity"],
  "cluster.coordinated": ["minSize", "linkSimilarity"],
  "cluster.burst": ["windowSec", "count"],
  /* admission (0084): evaluated before entry, from the network, the device and this identity's own history */
  "network.datacenter": ["includeVpn"],
  "network.identity_density": ["count"],
  "device.identity_density": ["count"],
  "history.refused_elsewhere": ["rejections", "duplicates"],
  "screener.repeat_attempts": ["count"],
  "screener.inconsistent": [],
  "screener.fast": ["ratio"],
  "history.poor_record": ["count"],
};
