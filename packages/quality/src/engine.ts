import type { QualityConfig, QualityClass, Severity, Strictness, SurveyDefinition } from "@rescript/schema";
import { QualityConfig as QualityConfigSchema, TELEMETRY_CATEGORIES } from "@rescript/schema";
import { conditionFires } from "@rescript/engine";
import type {
  Benchmarks, FlagDraft, HistoryRecord, PeerRecord, QualityAssessment, QualityInput, ResponseRecord, ResponseTelemetry,
  RuleContext, SystemVars,
} from "./types.js";
import { RULE_BY_ID, RULES } from "./catalogue.js";
import { fnv1a } from "./metrics.js";
import { computeBenchmarks, pageSeconds, questionSeconds, totalBenchmark, totalSeconds } from "./benchmarks.js";
import { timingRules } from "./rules/timing.js";
import { matrixRules, matrixSignature } from "./rules/matrix.js";
import { interactiveRules } from "./rules/interactive.js";
import { patternRules } from "./rules/pattern.js";
import { attentionRules, attentionResult, consistencyRules, stateFor } from "./rules/attention.js";
import { logicRules } from "./rules/logic.js";
import { openEndRules, openEndHash, openEnds } from "./rules/openEnd.js";
import { behaviourRules, navigationFingerprint } from "./rules/behaviour.js";
import { similarityRules, clusterSurvey } from "./similarity.js";
import { applyArrivalOrder } from "./arrival.js";
import { categoryScores, classify, CLASS_ORDER, finalizeFlags, qualityScore, reasons, recommendation, riskScore, verdictOf } from "./score.js";
import { isMatrix } from "./survey.js";

/**
 * The engine: one response in, one assessment out.
 *
 *   resolve config (strictness preset + overrides)
 *     → benchmarks from peers (or the definition's estimate)
 *     → built-in rules, by category, each returning explained drafts
 *     → similarity vs peers (duplicates, clusters)
 *     → SYSTEM_* variables (also what custom rules test against)
 *     → custom rules (ordinary Conditions over calc.SYSTEM_*)
 *     → points, scores, classification, reasons
 *
 * Pure: no I/O. The runtime save route and the Studio recompute both call
 * `assess()`; `assessSurvey()` runs it for every response of a survey with
 * final cluster ids.
 */

export function resolveConfig(def: SurveyDefinition): QualityConfig {
  return QualityConfigSchema.parse(def.quality ?? {});
}

function presetLevel(s: Strictness): Exclude<Strictness, "custom"> {
  return s === "custom" ? "standard" : s;
}

/** JSON with every object's keys sorted, so the same settings always serialise the same way. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/**
 * A short, stable fingerprint of the resolved quality settings.
 *
 * Written onto every assessment (`configHash`) and computed again from the
 * settings now saved, so three things can be compared without guesswork: what
 * the editor shows, what the database holds, and what the engine actually ran
 * with. Two configs with the same values give the same hash whatever the key
 * order; any change to a rule, threshold, band, telemetry switch or custom
 * rule changes it. `profile` is informational and deliberately excluded —
 * applying a profile then editing nothing else must not read as a change.
 */
export function configFingerprint(config: QualityConfig): string {
  const { profile: _profile, ...rest } = config;
  void _profile;
  return fnv1a(canonical(rest));
}

/**
 * The rules that would run under these settings, before telemetry
 * availability is known: the preset for the strictness, with per-rule
 * overrides applied. What the runtime and Studio log as "enabled checks".
 */
export function enabledRuleIds(config: QualityConfig): string[] {
  const level = presetLevel(config.strictness);
  return RULES.filter((r) => config.rules[r.id]?.enabled ?? r.enabledIn[level]).map((r) => r.id);
}

/** A compact, loggable description of a survey's quality settings. */
export interface QualityConfigSummary {
  enabled: boolean;
  strictness: Strictness;
  profile: string | null;
  bands: QualityConfig["bands"];
  /** built-in rules that run (preset + overrides), and how many carry overrides */
  rulesOn: number;
  rulesTotal: number;
  rulesCustomised: number;
  /** custom IF/THEN rules, enabled ones only */
  customRules: number;
  /** telemetry categories switched off */
  telemetryOff: string[];
  maxPeers: number;
  /** how signals combine into a verdict — see EvidenceConfig */
  evidence: QualityConfig["evidence"];
  /** built-in rules the researcher moved between informational and classifying */
  rolesChanged: number;
  configHash: string;
}

export function summarizeConfig(def: SurveyDefinition): QualityConfigSummary {
  const config = resolveConfig(def);
  return {
    enabled: config.enabled,
    strictness: config.strictness,
    profile: config.profile ?? null,
    bands: config.bands,
    rulesOn: enabledRuleIds(config).length,
    rulesTotal: RULES.length,
    rulesCustomised: Object.values(config.rules).filter((s) => s && Object.keys(s).length > 0).length,
    customRules: config.customRules.filter((r) => r.enabled).length,
    telemetryOff: TELEMETRY_CATEGORIES.filter((k) => (config.telemetry as Record<string, unknown>)[k] === false),
    maxPeers: config.maxPeers,
    evidence: config.evidence,
    rolesChanged: Object.entries(config.rules).filter(([id, s]) => s?.role && s.role !== (RULES.find((r) => r.id === id)?.role ?? "classifying")).length,
    configHash: configFingerprint(config),
  };
}

/** the categories added in S5b — present only when the collector lists them in `measured` */
const MEASURED_CATEGORIES: readonly string[] = TELEMETRY_CATEGORIES.filter((k) => !["timing", "focus", "clipboard", "navigation", "interaction", "device", "network"].includes(k));

export function makeContext(input: QualityInput, config: QualityConfig, bench: Benchmarks): RuleContext {
  const level = presetLevel(config.strictness);
  const telemetry = input.response.telemetry ?? null;
  const disabled = new Set<string>(telemetry?.disabled ?? []);
  for (const k of TELEMETRY_CATEGORIES) if ((config.telemetry as Record<string, unknown>)[k] === false) disabled.add(k);
  if (!telemetry) for (const k of TELEMETRY_CATEGORIES) if (k !== "network") disabled.add(k);
  // S5b categories count only when the collector says it measured them (older telemetry, or no IntersectionObserver)
  if (telemetry) for (const k of MEASURED_CATEGORIES) if (!telemetry.measured?.includes(k)) disabled.add(k);
  return {
    def: input.def, config, strictness: config.strictness,
    response: input.response, telemetry, peers: input.peers, history: input.history ?? [], bench,
    now: input.now ?? Date.now(),
    param<T = number>(ruleId: string, key: string): T {
      const override = config.rules[ruleId]?.params?.[key];
      if (override !== undefined) return override as unknown as T;
      const def = RULE_BY_ID[ruleId]?.params.find((p) => p.key === key);
      return (def?.defaults[level] ?? 0) as unknown as T;
    },
    severity(ruleId: string): Severity {
      return config.rules[ruleId]?.severity ?? RULE_BY_ID[ruleId]?.defaultSeverity ?? "medium";
    },
    enabled(ruleId: string): boolean {
      const rule = RULE_BY_ID[ruleId];
      if (!rule) return false;
      const setting = config.rules[ruleId];
      const on = setting?.enabled ?? rule.enabledIn[level];
      if (!on) return false;
      // a rule that needs telemetry the survey does not record is skipped, never failed
      for (const need of rule.needs ?? []) {
        if (need === "peers") continue;
        if (disabled.has(need)) return false;
      }
      return true;
    },
    applies(ruleId: string, questionId: string): boolean {
      const ids = config.rules[ruleId]?.questionIds;
      return !ids?.length || ids.includes(questionId);
    },
    disabledTelemetry: disabled,
  };
}

/** The SYSTEM_* record, before scores are known. */
function systemVars(ctx: RuleContext, t: ResponseTelemetry | null, bench: Benchmarks): SystemVars {
  const r = ctx.response;
  const total = totalSeconds(t, r.startedAt, r.completedAt);
  const tb = totalBenchmark(bench);
  const ps = pageSeconds(t);
  const qs = questionSeconds(t);
  const matrixTime: Record<string, number> = {};
  const matrixSig: Record<string, string> = {};
  for (const q of ctx.def.questions) {
    if (!isMatrix(q)) continue;
    if (qs[q.id] !== undefined) matrixTime[q.id] = Math.round(qs[q.id] * 10) / 10;
    const sig = matrixSignature(q, r.answers[q.id]);
    if (sig) matrixSig[q.id] = sig;
  }
  const oeHashes: Record<string, string> = {};
  for (const e of openEnds(ctx.def.questions, r.answers)) { const h = openEndHash(e.text); if (h) oeHashes[e.key] = h; }
  let passed = 0, failed = 0;
  for (const q of ctx.def.questions) {
    if (!q.attentionCheck) continue;
    const res = attentionResult(q, r.answers);
    if (res) { if (res.passed) passed++; else failed++; }
  }
  const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 10) / 10]));
  const d = t?.device;
  return {
    SYSTEM_RESPONSE_ID: r.sessionId,
    SYSTEM_SESSION_ID: r.sessionId,
    SYSTEM_START_TIMESTAMP: r.startedAt,
    SYSTEM_END_TIMESTAMP: r.completedAt,
    SYSTEM_TOTAL_DURATION: total === null ? null : Math.round(total),
    SYSTEM_MEDIAN_DURATION: tb.seconds ? Math.round(tb.seconds) : null,
    SYSTEM_DURATION_RATIO: total !== null && tb.seconds ? Math.round((total / tb.seconds) * 100) / 100 : null,
    SYSTEM_TAB_SWITCH_COUNT: t && !ctx.disabledTelemetry.has("focus") ? t.focus.blurs : null,
    SYSTEM_TOTAL_OUT_OF_FOCUS_TIME: t && !ctx.disabledTelemetry.has("focus") ? Math.round(t.focus.totalOutOfFocusMs / 1000) : null,
    SYSTEM_COPY_COUNT: t && !ctx.disabledTelemetry.has("clipboard") ? t.clipboard.copies : null,
    SYSTEM_PASTE_COUNT: t && !ctx.disabledTelemetry.has("clipboard") ? t.clipboard.pastes : null,
    SYSTEM_PASTE_CHARS: t && !ctx.disabledTelemetry.has("clipboard") ? t.clipboard.pasteChars : null,
    SYSTEM_PAGE_TIME: round(ps),
    SYSTEM_QUESTION_TIME: round(qs),
    SYSTEM_MATRIX_TIME: matrixTime,
    SYSTEM_BACK_COUNT: t && !ctx.disabledTelemetry.has("navigation") ? t.navigation.back : null,
    SYSTEM_RELOAD_COUNT: t && !ctx.disabledTelemetry.has("navigation") ? t.navigation.reloads : null,
    SYSTEM_NAV_FINGERPRINT: ctx.disabledTelemetry.has("navigation") ? null : navigationFingerprint(t),
    SYSTEM_DEVICE_TYPE: d?.type ?? null,
    SYSTEM_BROWSER: d?.browser ?? null,
    SYSTEM_OS: d?.os ?? null,
    SYSTEM_SCREEN_SIZE: d?.screen ?? null,
    SYSTEM_TIMEZONE: d?.timezone ?? null,
    SYSTEM_LOCALE: d?.locale ?? null,
    SYSTEM_DEVICE_HASH: r.deviceHash ?? null,
    SYSTEM_IP_HASH: r.ipHash ?? null,
    SYSTEM_NETWORK_RISK: typeof (r.calculated as any)?.SYSTEM_NETWORK_RISK === "number" ? (r.calculated as any).SYSTEM_NETWORK_RISK : null,
    SYSTEM_MATRIX_SIGNATURE: matrixSig,
    SYSTEM_OPENEND_HASHES: oeHashes,
    SYSTEM_ANSWER_SIGNATURE: null,
    SYSTEM_ATTENTION_FAILED: failed,
    SYSTEM_ATTENTION_PASSED: passed,
    SYSTEM_SPEEDER_SCORE: 0, SYSTEM_STRAIGHTLINE_SCORE: 0, SYSTEM_ATTENTION_SCORE: 0, SYSTEM_CONSISTENCY_SCORE: 0,
    SYSTEM_OPENEND_SCORE: 0, SYSTEM_NAVIGATION_SCORE: 0, SYSTEM_BOT_SCORE: 0, SYSTEM_DUPLICATE_SCORE: 0,
    SYSTEM_PATTERN_SCORE: 0, SYSTEM_CLUSTER_SCORE: 0, SYSTEM_DEVICE_SCORE: 0, SYSTEM_INTERACTION_SCORE: 0, SYSTEM_SCREENER_SCORE: 0,
    SYSTEM_QUALITY_SCORE: 100, SYSTEM_FRAUD_RISK_SCORE: 0, SYSTEM_QUALITY_STATUS: "CLEAN",
    SYSTEM_SIMILARITY_SCORE: null, SYSTEM_SIMILAR_RESPONDENT_IDS: [], SYSTEM_CLUSTER_ID: null, SYSTEM_CLUSTER_RISK_SCORE: null,
    SYSTEM_FLAG_COUNT: 0, SYSTEM_HIGH_SEVERITY_FLAGS: 0,
  };
}

/** Run the researcher's custom rules: ordinary Conditions over answers + calc.SYSTEM_*. */
function customRules(ctx: RuleContext, sys: SystemVars): { drafts: FlagDraft[]; floor?: QualityClass } {
  const drafts: FlagDraft[] = [];
  let floor: QualityClass | undefined;
  const calculated: Record<string, unknown> = { ...(ctx.response.calculated ?? {}) };
  for (const [k, v] of Object.entries(sys)) if (typeof v === "number" || typeof v === "string" || v === null) calculated[k] = v;
  const state = stateFor(ctx.def, ctx.response.answers, ctx.response.embedded, calculated);
  const ectx = { def: ctx.def, state, loop: null, quotaCounts: {} };
  for (const rule of ctx.config.customRules) {
    if (!rule.enabled) continue;
    let fired = false;
    // conditionFires: a rule whose condition is still empty flags nobody (it used to flag every respondent)
    try { fired = conditionFires(rule.when, ectx); } catch { fired = false; }
    if (!fired) continue;
    drafts.push({
      ruleId: `custom.${rule.id}`,
      title: rule.name,
      observed: describeCondition(rule.when, calculated, ctx),
      explanation: rule.explanation || `Custom rule “${rule.name}” matched.`,
      questionIds: rule.questionIds,
      severity: rule.severity,
      intensity: 1,
    });
    if (rule.minClass && (!floor || CLASS_ORDER[rule.minClass] > CLASS_ORDER[floor])) floor = rule.minClass;
  }
  return { drafts, floor };
}

function describeCondition(c: any, calculated: Record<string, unknown>, ctx: RuleContext): string {
  const parts: string[] = [];
  const walk = (n: any) => {
    if (!n) return;
    if (n.type === "rule") {
      const ref = n.source?.ref;
      const val = n.source?.kind === "calculation" ? calculated[ref] : ctx.response.answers[ctx.def.questions.find((q) => q.code === ref || q.id === ref || q.variableName === ref)?.id ?? ref];
      parts.push(`${ref} = ${val === undefined ? "—" : JSON.stringify(val)}`);
      return;
    }
    for (const ch of n.children ?? []) walk(ch);
  };
  walk(c);
  return parts.slice(0, 6).join(", ");
}

/** Points from custom rules are the rule's own, not the catalogue's. */
function applyCustomPoints(flags: ReturnType<typeof finalizeFlags>, config: QualityConfig) {
  for (const f of flags) {
    if (!f.ruleId.startsWith("custom.")) continue;
    const rule = config.customRules.find((r) => `custom.${r.id}` === f.ruleId);
    if (!rule) continue;
    f.riskPoints = Math.round(rule.riskPoints);
    f.qualityPenalty = Math.round(rule.qualityPenalty);
    f.category = "custom";
  }
}

export function assess(input: QualityInput): QualityAssessment {
  const config = resolveConfig(input.def);
  const now = new Date(input.now ?? Date.now()).toISOString();
  const bench = computeBenchmarks(input.def, input.peers, config.evidence.minPeers);
  const ctx = makeContext(input, config, bench);
  const t = ctx.telemetry;
  const sys = systemVars(ctx, t, bench);

  const drafts: FlagDraft[] = [];
  if (config.enabled) {
    drafts.push(...timingRules(ctx));
    drafts.push(...matrixRules(ctx));
    drafts.push(...interactiveRules(ctx));
    drafts.push(...patternRules(ctx));
    drafts.push(...attentionRules(ctx));
    drafts.push(...consistencyRules(ctx));
    drafts.push(...logicRules(ctx));
    drafts.push(...openEndRules(ctx));
    drafts.push(...behaviourRules(ctx));
  }
  const sim = config.enabled ? similarityRules(ctx, sys) : { flags: [], cluster: { clusterId: null, similarityScore: 0, similarSessionIds: [], clusterRisk: 0, size: 1, sharedSignals: [] }, similarityScore: 0, similarIds: [], answerSignature: null };
  drafts.push(...sim.flags);
  /* CLEAN-09: the earlier of a matching pair is the original — it keeps the evidence, the later copy carries the exclusion */
  if (config.enabled) drafts.splice(0, drafts.length, ...applyArrivalOrder(drafts, ctx.response, input.peers));
  sys.SYSTEM_ANSWER_SIGNATURE = sim.answerSignature;
  sys.SYSTEM_SIMILARITY_SCORE = sim.similarityScore;
  sys.SYSTEM_SIMILAR_RESPONDENT_IDS = sim.cluster.similarSessionIds;
  sys.SYSTEM_CLUSTER_ID = sim.cluster.clusterId;
  sys.SYSTEM_CLUSTER_RISK_SCORE = sim.cluster.clusterId ? sim.cluster.clusterRisk : null;

  // provisional scores so custom rules can test calc.SYSTEM_*_SCORE
  let flags = finalizeFlags(drafts, config, now);
  fillScores(sys, flags, config);
  const custom = config.enabled ? customRules(ctx, sys) : { drafts: [] as FlagDraft[] };
  if (custom.drafts.length) {
    flags = finalizeFlags([...drafts, ...custom.drafts], config, now);
    applyCustomPoints(flags, config);
    fillScores(sys, flags, config, custom.floor);
  }

  const cats = categoryScores(flags, config);
  const cls = sys.SYSTEM_QUALITY_STATUS;
  const { verdict, evidence } = verdictOf(flags, sys.SYSTEM_FRAUD_RISK_SCORE, config, custom.drafts.length ? (custom as { floor?: QualityClass }).floor : undefined);
  const notMeasured = [...ctx.disabledTelemetry];
  return {
    version: 1,
    computedAt: now,
    strictness: config.strictness,
    enabled: config.enabled,
    configHash: configFingerprint(config),
    qualityScore: sys.SYSTEM_QUALITY_SCORE,
    riskScore: sys.SYSTEM_FRAUD_RISK_SCORE,
    classification: cls,
    categories: cats,
    flags,
    system: sys,
    cluster: sim.cluster,
    reasons: reasons(flags),
    verdict,
    evidence,
    recommendation: recommendation(cls, sys.SYSTEM_QUALITY_SCORE, verdict),
    notMeasured,
    benchmarks: { peers: bench.peers, medianDurationSec: bench.medianDurationSec },
  };
}

function fillScores(sys: SystemVars, flags: ReturnType<typeof finalizeFlags>, config: QualityConfig, floor?: QualityClass) {
  const cats = categoryScores(flags, config);
  sys.SYSTEM_SPEEDER_SCORE = cats.timing;
  sys.SYSTEM_STRAIGHTLINE_SCORE = cats.matrix;
  sys.SYSTEM_ATTENTION_SCORE = cats.attention;
  sys.SYSTEM_CONSISTENCY_SCORE = cats.consistency;
  sys.SYSTEM_OPENEND_SCORE = cats.open_end;
  sys.SYSTEM_NAVIGATION_SCORE = cats.navigation;
  sys.SYSTEM_BOT_SCORE = cats.bot;
  sys.SYSTEM_DUPLICATE_SCORE = cats.duplicate;
  sys.SYSTEM_PATTERN_SCORE = cats.pattern;
  sys.SYSTEM_CLUSTER_SCORE = cats.cluster;
  sys.SYSTEM_DEVICE_SCORE = Math.max(cats.device, cats.network);
  sys.SYSTEM_INTERACTION_SCORE = cats.interaction;
  sys.SYSTEM_SCREENER_SCORE = cats.screener;
  sys.SYSTEM_FRAUD_RISK_SCORE = riskScore(flags, config);
  sys.SYSTEM_QUALITY_SCORE = qualityScore(flags);
  /* the classification is read through the verdict, so the two never disagree */
  const { verdict } = verdictOf(flags, sys.SYSTEM_FRAUD_RISK_SCORE, config, floor);
  sys.SYSTEM_QUALITY_STATUS = classify(sys.SYSTEM_FRAUD_RISK_SCORE, config, floor, verdict);
  sys.SYSTEM_FLAG_COUNT = flags.length;
  sys.SYSTEM_HIGH_SEVERITY_FLAGS = flags.filter((f) => f.severity === "high" || f.severity === "critical").length;
}

/* ============================================================ survey-wide */

export interface SurveyAssessment {
  bySession: Map<string, QualityAssessment>;
  clusters: Map<string, { clusterId: string; size: number; members: string[] }>;
}

/**
 * Assess every response of a survey against every other, then close the
 * pairwise links into final clusters and stamp SYSTEM_CLUSTER_ID on each
 * member. Used by the Studio's recompute (after settings change) — the live
 * path assesses one response at a time against stored peers.
 */
export function assessSurvey(def: SurveyDefinition, responses: ResponseRecord[], history?: Map<string, HistoryRecord[]>, now?: number): SurveyAssessment {
  const peers: PeerRecord[] = responses.map((r) => ({
    sessionId: r.sessionId, respondentId: r.respondentId, externalId: r.externalId, status: r.status, answers: r.answers,
    startedAt: r.startedAt, completedAt: r.completedAt, ipHash: r.ipHash, deviceHash: r.deviceHash, system: null,
  }));
  // first pass: system vars for every response (signatures, timings) so peers carry them
  const config = resolveConfig(def);
  const bench0 = computeBenchmarks(def, peers, config.evidence.minPeers);
  const bySessionId = new Map(responses.map((x) => [x.sessionId, x]));
  for (const p of peers) {
    const r = bySessionId.get(p.sessionId)!;
    const ctx = makeContext({ def, response: r, peers: [], now }, config, bench0);
    p.system = systemVars(ctx, ctx.telemetry, bench0);
  }
  const bySession = new Map<string, QualityAssessment>();
  for (const r of responses) {
    if (r.status === "in_progress") continue;
    const a = assess({ def, response: r, peers, history: history?.get(r.externalId ?? "") ?? [], now });
    bySession.set(r.sessionId, a);
  }
  // final clusters
  const links = [...bySession.entries()].map(([sessionId, a]) => ({ sessionId, similarIds: a.cluster.similarSessionIds }));
  const clusters = clusterSurvey(links);
  for (const [sid, a] of bySession) {
    const c = clusters.get(sid);
    if (c) {
      a.cluster.clusterId = c.clusterId;
      a.cluster.size = c.size;
      a.cluster.similarSessionIds = c.members.filter((m) => m !== sid);
      a.system.SYSTEM_CLUSTER_ID = c.clusterId;
      a.system.SYSTEM_SIMILAR_RESPONDENT_IDS = a.cluster.similarSessionIds;
    }
  }
  return { bySession, clusters };
}
