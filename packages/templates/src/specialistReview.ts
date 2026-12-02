import type { SurveyDefinition } from "@rescript/schema";
import { buildDependencyIndex, objectKey, reviewSurvey, type ReviewFinding } from "@rescript/engine";
import { pretestSurvey, type Pretest, type PretestFinding } from "./pretest.js";
import { coverSurvey, type CoverageReport } from "./coverage.js";

/**
 * SPECIALIST REVIEWERS (Level 5 roadmap A9, Phase 3 — 2026-12-02).
 *
 * One review read by four specialists, each with a rubric of what they check, a score, and the findings behind it:
 *
 *   methodologist        the design: hypotheses measured, screening, sequencing, consistent scales, feasible quotas
 *   respondent advocate  the experience: time per route, ambiguity, leading or double-barreled wording, heavy grids, layout
 *   programmer           the build: logic errors, unreachable questions, structure, unresolved pipes, path coverage
 *   analyst              the data: the analysis plan, duplicate questions, answer lists that cannot be analysed
 *
 * Every criterion is a check the engine already runs (reviewSurvey, the pre-test, path coverage); the reviewers are
 * how they are read, not a second rule set. A criterion with nothing found is listed as passed, so the reader sees
 * what was checked and not only what failed.
 *
 * DISAGREEMENTS are shown, not settled: the advocate wants a question shorter or gone, and the analyst or the
 * methodologist needs it (a hypothesis, a construct, a KPI or a plan item reads it). The questions nothing reads
 * that the advocate would cut are listed apart — every reviewer agrees on those.
 *
 * The scores are rubric arithmetic (25 for a critical finding, 10 for a warning, 3 for a suggestion, from 100), not a
 * model's opinion. A model-read review, when a provider is configured, is reported beside this one, never mixed in.
 */
export type Reviewer = "methodologist" | "respondent" | "programmer" | "analyst";
export const REVIEWERS: { id: Reviewer; name: string; reads: string }[] = [
  { id: "methodologist", name: "Methodologist", reads: "the research design" },
  { id: "respondent", name: "Respondent advocate", reads: "what answering it is like" },
  { id: "programmer", name: "Programmer", reads: "whether it runs as intended" },
  { id: "analyst", name: "Analyst", reads: "whether the data will answer the questions" },
];
export interface Criterion { id: string; label: string; passed: boolean; /** false when the check could not run here (said in its finding) */ checked: boolean; findings: { severity: "critical" | "warning" | "suggestion"; message: string; questionIds: string[] }[] }
export interface ReviewerScore { reviewer: Reviewer; name: string; score: number; criteria: Criterion[] }
export interface Disagreement { questionId: string; code: string; advocate: string; needs: { reviewer: Reviewer; because: string[] } }
export interface SpecialistReview {
  reviewers: ReviewerScore[];
  overall: number;
  disagreements: Disagreement[];
  /** questions the advocate would shorten or cut that nothing reads: all four agree */
  agreedCuts: { questionId: string; code: string; why: string }[];
  /** null when path coverage was not run (a very large survey, or it failed: the programmer's criterion says which) */
  coverageShare: number | null;
  pretest: Pick<Pretest, "paths" | "label">;
  rubric: string;
  generatedAt: string;
}

const PENALTY = { critical: 25, warning: 10, suggestion: 3 } as const;
const CRITERIA: Record<Reviewer, { id: string; label: string; review?: ReviewFinding["category"][]; pretest?: string[] }[]> = {
  methodologist: [
    { id: "hypotheses", label: "Every hypothesis and construct is measured", review: ["hypothesis"] },
    { id: "screening", label: "The right people are screened in", review: ["screening"] },
    { id: "sequencing", label: "The order does not bias later answers", review: ["sequencing"] },
    { id: "scales", label: "Scales are consistent where they are compared", review: ["scales"] },
    { id: "quotas", label: "Quotas can fill", review: ["quota"] },
  ],
  respondent: [
    { id: "time", label: "A typical route fits the time a respondent will give", pretest: ["long_path"], review: ["length"] },
    { id: "clear", label: "Nothing is ambiguous", pretest: ["vague_frequency", "no_time_frame", "undefined_abbreviation", "double_negative"] },
    { id: "neutral", label: "No question leads or asks two things at once", review: ["wording"] },
    { id: "effort", label: "No run of heavy grids or long questions", pretest: ["grids_in_a_row", "long_grid", "many_open_ends", "long_text"] },
    { id: "layout", label: "It works on a phone and in each language", review: ["ux", "localization"] },
  ],
  programmer: [
    { id: "logic", label: "No logic errors", review: ["logic"] },
    { id: "reach", label: "Every question can be reached", review: ["reachability"] },
    { id: "structure", label: "The structure is sound", review: ["structure"] },
    { id: "pipes", label: "Every pipe resolves", pretest: ["unresolved_pipe"] },
    { id: "coverage", label: "Simulated respondents cover every path" },
  ],
  analyst: [
    { id: "plan", label: "The analysis plan can run on this questionnaire", review: ["analysis"] },
    { id: "duplicates", label: "No question asks the same thing twice", review: ["duplicates"] },
    { id: "options", label: "Answer lists are complete and do not overlap", review: ["options"] },
  ],
};
/* the advocate findings that ask for a question to be cut or cut down — rewording one conflicts with nobody */
const CUT_RULES = new Set(["long_grid", "length"]);

export interface SpecialistOptions { respondents?: number; seed?: number; maxMinutes?: number; now?: Date; /** above this many questions, path coverage is left out (default 120) */ largeAt?: number }

export function specialistReview(def: SurveyDefinition, opts: SpecialistOptions = {}): SpecialistReview {
  const review = reviewSurvey(def);
  /* a very large survey: fewer simulated respondents, and path coverage left to its own request (it takes minutes there) */
  const large = def.questions.length > (opts.largeAt ?? 120);
  const pre = pretestSurvey(def, { respondents: opts.respondents ?? (large ? 15 : 40), seed: opts.seed, maxMinutes: opts.maxMinutes });
  let cov: CoverageReport | null = null;
  let covNote = "";
  if (large) covNote = `Path coverage was not run in this review: the survey has ${def.questions.length} questions, and coverage over that many takes minutes. Ask “test every path” to run it on its own.`;
  else { try { cov = coverSurvey(def, { seed: opts.seed ?? 20261202 }); } catch (e) { covNote = `Path coverage could not run: ${(e as Error).message}`; } }
  const code = (id: string) => def.questions.find((q) => q.id === id)?.code ?? id;

  const reviewers: ReviewerScore[] = REVIEWERS.map(({ id, name }) => {
    const criteria: Criterion[] = CRITERIA[id].map((c) => {
      const findings: Criterion["findings"] = [];
      for (const f of review.findings) {
        if (!c.review?.includes(f.category)) continue;
        /* a question hidden on purpose (a variable the survey sets) "can never be shown" by design: noted, not counted as broken */
        const onPurpose = f.category === "reachability" && f.questionIds.length > 0 && f.questionIds.every((id) => (def.questions.find((q) => q.id === id)?.settings as { hidden?: boolean } | undefined)?.hidden);
        findings.push({ severity: onPurpose ? "suggestion" : f.severity, message: onPurpose ? `${f.message} (Hidden on purpose, as a variable the survey sets, this is expected.)` : f.message, questionIds: f.questionIds });
      }
      for (const f of pre.findings) if (c.pretest?.includes(f.rule)) findings.push({ severity: f.severity, message: f.message, questionIds: f.questionIds });
      if (c.id === "coverage") {
        if (!cov) return { id: c.id, label: c.label, passed: false, checked: false, findings: [{ severity: "suggestion" as const, message: covNote, questionIds: [] }] };
        else if (cov.share < 100) findings.push({ severity: cov.share < 90 ? "warning" : "suggestion", message: `${cov.met.length} of ${cov.goals.length} logic goals were met by simulated respondents (${cov.share}%). ${cov.unmet.slice(0, 3).map((u) => `${u.goal.label}: ${u.why}`).join(" ")}`, questionIds: cov.unmet.flatMap((u) => u.goal.refs).filter((r) => def.questions.some((q) => q.id === r)).slice(0, 10) });
        if (cov) for (const p of cov.quotaProblems) findings.push({ severity: "warning", message: p, questionIds: [] });
      }
      return { id: c.id, label: c.label, passed: !findings.some((f) => f.severity !== "suggestion"), checked: true, findings };
    });
    const lost = criteria.filter((c) => c.checked).flatMap((c) => c.findings).reduce((s, f) => s + PENALTY[f.severity], 0);
    return { reviewer: id, name, score: Math.max(0, 100 - lost), criteria };
  });

  /* disagreements: the advocate's question-level burden findings against what reads each question */
  const ix = buildDependencyIndex(def);
  const advocate = new Map<string, PretestFinding[]>();
  for (const f of pre.findings) if (f.questionIds.length === 1 && CUT_RULES.has(f.rule)) (advocate.get(f.questionIds[0]) ?? advocate.set(f.questionIds[0], []).get(f.questionIds[0])!).push(f);
  /* a route too long: every asked question is a candidate to cut, and the advocate says so */
  const longPath = pre.findings.find((f) => f.rule === "long_path");
  if (longPath) for (const q of def.questions) {
    if (/^(html|hidden|calculated|embedded_data|descriptive|text_block|page_timer|content)/.test(q.type) || (q.settings as { hidden?: boolean } | undefined)?.hidden) continue;
    if (!advocate.has(q.id)) advocate.set(q.id, [{ ...longPath, questionIds: [q.id], message: "The routes are too long; every question is a candidate to cut." }]);
  }
  for (const f of review.findings) if (f.category === "length" && f.questionIds.length === 1) (advocate.get(f.questionIds[0]) ?? advocate.set(f.questionIds[0], []).get(f.questionIds[0])!).push({ kind: "burden", rule: "length", severity: f.severity === "suggestion" ? "suggestion" : "warning", questionIds: f.questionIds, message: f.message, respondents: 0 });
  const disagreements: Disagreement[] = [];
  const agreedCuts: SpecialistReview["agreedCuts"] = [];
  for (const [qid, fs] of advocate) {
    const users = ix.usedBy(objectKey("question", qid));
    const research = users.filter((e) => e.kind === "hypothesis" || e.kind === "construct" || e.kind === "kpi");
    const analysis = users.filter((e) => e.kind === "analysis");
    const logic = users.filter((e) => !["hypothesis", "construct", "kpi", "analysis", "translation", "placement"].includes(e.kind));
    const advice = fs.map((f) => f.message).join(" ");
    const onlyLongPath = fs.every((f) => f.rule === "long_path");
    if (onlyLongPath && (research.length || analysis.length || logic.length)) continue; /* kept for a reason; not every question in a long survey is a disagreement */
    if (research.length) disagreements.push({ questionId: qid, code: code(qid), advocate: advice, needs: { reviewer: "methodologist", because: [...new Set(research.map((e) => e.label))].slice(0, 4) } });
    if (analysis.length) disagreements.push({ questionId: qid, code: code(qid), advocate: advice, needs: { reviewer: "analyst", because: [...new Set(analysis.map((e) => e.label))].slice(0, 4) } });
    if (!research.length && !analysis.length && logic.length) disagreements.push({ questionId: qid, code: code(qid), advocate: advice, needs: { reviewer: "programmer", because: [...new Set(logic.map((e) => e.label))].slice(0, 4) } });
    if (!users.some((e) => e.kind !== "translation" && e.kind !== "placement")) agreedCuts.push({ questionId: qid, code: code(qid), why: `${advice} Nothing in the survey reads it: no logic, hypothesis, construct, KPI or plan item.` });
  }

  const overall = Math.round(reviewers.reduce((s, r) => s + r.score, 0) / reviewers.length);
  return {
    reviewers, overall, disagreements, agreedCuts,
    coverageShare: cov ? cov.share : null,
    pretest: { paths: pre.paths, label: pre.label },
    rubric: "Each reviewer starts at 100 and loses 25 per critical finding, 10 per warning and 3 per suggestion in their own criteria. The criteria are the engine's checks; the scores are arithmetic, not opinion.",
    generatedAt: (opts.now ?? new Date()).toISOString(),
  };
}
