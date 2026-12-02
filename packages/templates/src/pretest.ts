import type { Question, SurveyDefinition } from "@rescript/schema";
import { lintPipingTokens, questionSeconds, reviewSurvey } from "@rescript/engine";
import { runSimulation, type Journey } from "./simulationRun.js";

/**
 * THE COGNITIVE PRE-TEST (Level 5 roadmap A13, Phase 3 — 2026-12-02).
 *
 * Before a survey goes to field, a researcher reads it the way a respondent will: is anything ambiguous, how heavy
 * is it, does any question lead. This runs that read over the paths SIMULATED respondents actually take through the
 * real engine (runSimulation), so the burden is the burden of each route, not of the whole questionnaire, and every
 * finding says how many of the simulated respondents met it.
 *
 *   ambiguity   vague frequency words as answers with no number behind them; a behaviour question with no time
 *               frame; an abbreviation the survey never spells out; a double negative; a pipe left unresolved
 *   burden      minutes per path (median, 90th percentile, longest), grids in a row, grids with many rows, open
 *               answers per path, very long question text
 *   wording     leading and double-barreled questions, from the engine's own review (one rule set, not two)
 *
 * WHAT IT IS NOT. The respondents are simulated: the report is a check of the questionnaire, never data, and is
 * labelled so. The minutes come from planning rates (designCalc), not from anyone's timing. The ambiguity rules
 * read words; they do not understand them — a model reading as a respondent would find more, and is not part of
 * this (it needs a provider; when one is used its reading is reported apart from these rules).
 */
export type PretestKind = "ambiguity" | "burden" | "wording";
export interface PretestFinding {
  kind: PretestKind;
  rule: string;
  severity: "warning" | "suggestion";
  questionIds: string[];
  message: string;
  /** how many of the simulated respondents were shown it (paths for a burden finding) */
  respondents: number;
}
export interface PathBurden { code: string; endStatus: string; minutes: number; questions: number; grids: number; gridRun: number; openEnds: number }
export interface Pretest {
  findings: PretestFinding[];
  paths: { respondents: number; completes: number; medianMinutes: number; p90Minutes: number; longestMinutes: number; longest: PathBurden | null };
  label: string;
  simulatedRespondents: true;
}
export interface PretestOptions { respondents?: number; seed?: number; maxMinutes?: number }

const strip = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const VAGUE = /^(?:very |quite |fairly )?(?:often|regularly|frequently|occasionally|sometimes|rarely|seldom|never|always|usually|a lot|a little|recently|hardly ever|now and then)$/i;
const TIME_FRAME = /\b(?:past|last|previous|next|this|per|a|each|every)\s+(?:\d+\s+|few\s+|two\s+|three\s+|six\s+|twelve\s+)?(?:days?|weeks?|months?|years?|quarters?|times?)\b|\bsince\b|\bin\s+(?:19|20)\d\d\b|\bever\b|\btoday\b|\byesterday\b|\bthese days\b|\bcurrently\b|\bnowadays\b|\bin general\b|\btypically\b|\busually\b|\bon average\b/i;
const BEHAVIOUR = /^(?:how (?:often|many times|frequently|much (?:do|did|have) you (?:spend|pay))|have you (?:ever )?(?:bought|purchased|used|visited|tried|eaten|watched|travel)|did you (?:buy|purchase|use|visit|try)|how many (?:times|days|hours)\b)/i;
const COMMON_ABBR = new Set(["I", "OK", "TV", "US", "USA", "UK", "EU", "ID", "AM", "PM", "FAQ", "PC", "CEO", "HR", "IT", "AI", "GPS", "SMS", "PDF", "URL", "DVD", "CD", "UN", "NHS", "NA", "N/A", "DK", "VS", "ETC", "Q", "A", "ZIP", "SMS", "APP", "NOT", "ONLY", "ALL", "NONE", "MOST", "LEAST", "EACH", "EVERY", "ONE", "NO", "YES", "AND", "OR", "BEFORE", "AFTER", "NEVER", "ALWAYS", "BEST", "WORST", "MAIN", "FIRST", "LAST", "SELECT", "ANY", "DO", "DID", "YOUR", "YOU", "THIS", "THAT", "MORE", "LESS", "WHY", "HOW", "WHAT", "OTHER", "NEW"]);
const ASKED = (q: Question) => !/^(html|hidden|calculated|embedded_data|descriptive|text_block|page_timer|content)/.test(q.type) && !(q.settings as { hidden?: boolean } | undefined)?.hidden;
const isGrid = (q: Question) => /^matrix|grid/.test(q.type);
const isOpen = (q: Question) => /^(long_text|open_text)$/.test(q.type) || (q.type === "open_text" && (q.settings as { multiline?: boolean } | undefined)?.multiline === true);

const quantile = (xs: number[], p: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; };
const r1 = (x: number) => Math.round(x * 10) / 10;

export function pretestSurvey(def: SurveyDefinition, opts: PretestOptions = {}): Pretest {
  const n = Math.max(10, Math.min(500, opts.respondents ?? 40));
  const run = runSimulation(def, { count: n, seed: opts.seed ?? 20261202, edgeRate: 0.15, completeShare: 0.8, probeInvalid: false });
  const byId = new Map(def.questions.map((q) => [q.id, q]));
  const seenBy = new Map<string, number>();
  for (const j of run.journeys) for (const id of new Set(j.pages.flatMap((p) => p.shown))) seenBy.set(id, (seenBy.get(id) ?? 0) + 1);
  const findings: PretestFinding[] = [];
  const add = (f: PretestFinding) => findings.push(f);
  const code = (id: string) => byId.get(id)?.code ?? id;
  const shown = def.questions.filter((q) => ASKED(q) && (seenBy.get(q.id) ?? 0) > 0);

  /* ------------------------------------------------------------ ambiguity */
  const allText = def.questions.map((q) => `${strip(q.text)} ${(q.options ?? []).map((o) => strip(o.label)).join(" ")}`).join(" ");
  for (const q of shown) {
    const text = strip(q.text);
    const seen = seenBy.get(q.id) ?? 0;
    const labels = (q.options ?? []).map((o) => strip(o.label));
    const vague = labels.filter((l) => VAGUE.test(l));
    if (vague.length >= 2 && !labels.some((l) => /\d/.test(l))) {
      add({ kind: "ambiguity", rule: "vague_frequency", severity: "warning", questionIds: [q.id], respondents: seen, message: `${q.code}: the answers ${vague.slice(0, 4).map((v) => `“${v}”`).join(", ")} mean different amounts to different people — one person's “often” is weekly, another's daily. Give each a number (“once a week or more”) or ask for a count.` });
    }
    if (BEHAVIOUR.test(text) && !TIME_FRAME.test(text) && !labels.some((l) => TIME_FRAME.test(l))) {
      add({ kind: "ambiguity", rule: "no_time_frame", severity: "warning", questionIds: [q.id], respondents: seen, message: `${q.code} asks about behaviour with no time frame (“${text.slice(0, 80)}${text.length > 80 ? "…" : ""}”). Respondents will each pick their own period; say which (“in the past 3 months”).` });
    }
    const abbr = [...new Set((text.match(/\b[A-Z][A-Z0-9]{1,5}\b/g) ?? []).filter((a) => !COMMON_ABBR.has(a) && !/^Q\d+$/.test(a) && !/^\d/.test(a)))];
    const undefinedAbbr = abbr.filter((a) => !new RegExp(`\\(${a}\\)|${a}\\s*\\(|${a}\\s+(?:means|stands for|is short for)`).test(allText));
    if (undefinedAbbr.length) {
      add({ kind: "ambiguity", rule: "undefined_abbreviation", severity: "suggestion", questionIds: [q.id], respondents: seen, message: `${q.code} uses ${undefinedAbbr.slice(0, 3).join(", ")}, which the survey never spells out. Respondents outside the field may not know ${undefinedAbbr.length === 1 ? "it" : "them"}.` });
    }
    if (/\bnot\b[^.?!]{0,40}\b(?:un\w{3,}|in(?:correct|appropriate|effective)|disagree|never|dis\w{3,})\b|n't\b[^.?!]{0,30}\b(?:un\w{3,}|disagree|never)\b/i.test(text)) {
      add({ kind: "ambiguity", rule: "double_negative", severity: "warning", questionIds: [q.id], respondents: seen, message: `${q.code} reads as a double negative (“${text.slice(0, 90)}${text.length > 90 ? "…" : ""}”). Agreeing and disagreeing become hard to tell apart; state it positively.` });
    }
    /* a pipe that cannot resolve (the engine's own piping lint, so the two never disagree): the respondent would see the token or a blank */
    const pipeProblems = [String(q.text ?? ""), ...(q.options ?? []).map((o) => String(o.label ?? ""))].flatMap((t) => (/\{\{/.test(t) ? lintPipingTokens(def, t, q) : []));
    if (pipeProblems.length) {
      add({ kind: "ambiguity", rule: "unresolved_pipe", severity: "warning", questionIds: [q.id], respondents: seen, message: `${q.code}: ${pipeProblems[0]} A respondent would see the token, or a gap, where the text should be.` });
    }
  }

  /* ------------------------------------------------------------ wording, from the engine's own review */
  const review = reviewSurvey(def);
  for (const f of review.findings) {
    if (f.category !== "wording") continue;
    const ids = f.questionIds.filter((id) => (seenBy.get(id) ?? 0) > 0);
    if (!ids.length) continue;
    const rule = /double.?barrel/i.test(f.message) ? "double_barreled" : /lead/i.test(f.message) ? "leading" : "wording";
    add({ kind: "wording", rule, severity: f.severity === "suggestion" ? "suggestion" : "warning", questionIds: ids, respondents: Math.max(...ids.map((id) => seenBy.get(id) ?? 0)), message: f.message + (f.suggestion ? ` ${f.suggestion}` : "") });
  }

  /* ------------------------------------------------------------ burden, per simulated path */
  const paths: PathBurden[] = run.journeys.map((j: Journey) => {
    let seconds = 0, questions = 0, grids = 0, openEnds = 0, run_ = 0, gridRun = 0;
    for (const p of j.pages) {
      const qs = p.shown.map((id) => byId.get(id)).filter((q): q is Question => !!q && ASKED(q));
      const gridPage = qs.length > 0 && qs.every(isGrid);
      run_ = gridPage ? run_ + 1 : 0; gridRun = Math.max(gridRun, run_);
      for (const q of qs) { questions++; if (isGrid(q)) grids++; if (isOpen(q)) openEnds++; seconds += questionSeconds(q as never)?.seconds ?? 0; }
    }
    return { code: j.code, endStatus: j.endStatus, minutes: r1(seconds / 60), questions, grids, gridRun, openEnds };
  });
  const completes = paths.filter((p) => p.endStatus === "complete");
  const basis = completes.length ? completes : paths;
  const mins = basis.map((p) => p.minutes);
  const median = quantile(mins, 0.5), p90 = quantile(mins, 0.9), longest = Math.max(0, ...mins);
  const maxMinutes = opts.maxMinutes ?? 20;
  if (p90 > maxMinutes) {
    add({ kind: "burden", rule: "long_path", severity: "warning", questionIds: [], respondents: basis.filter((p) => p.minutes > maxMinutes).length, message: `One completing respondent in ten would take more than ${p90} minutes (median ${median}, longest ${longest}), past the ${maxMinutes} minutes at which break-off and straight-lining climb. Shorten the longest routes first.` });
  }
  const runs = basis.filter((p) => p.gridRun >= 3);
  if (runs.length) add({ kind: "burden", rule: "grids_in_a_row", severity: "warning", questionIds: [], respondents: runs.length, message: `${runs.length} of ${basis.length} simulated paths meet ${Math.max(...runs.map((p) => p.gridRun))} grid pages in a row. Break them up with other questions; long runs of grids are where straight-lining starts.` });
  for (const q of shown.filter((x) => isGrid(x) && (x.rows?.length ?? 0) > 12)) {
    add({ kind: "burden", rule: "long_grid", severity: "suggestion", questionIds: [q.id], respondents: seenBy.get(q.id) ?? 0, message: `${q.code} is a grid of ${q.rows!.length} rows. Over about 12 rows attention falls; split it or show a random subset.` });
  }
  const opens = basis.filter((p) => p.openEnds >= 4);
  if (opens.length) add({ kind: "burden", rule: "many_open_ends", severity: "suggestion", questionIds: [], respondents: opens.length, message: `${opens.length} of ${basis.length} simulated paths ask for ${Math.max(...opens.map((p) => p.openEnds))} open answers. Each one costs about 45 seconds and answers get shorter as they go; keep the ones the analysis needs.` });
  for (const q of shown) {
    const w = words(strip(q.text));
    if (w > 45) add({ kind: "burden", rule: "long_text", severity: "suggestion", questionIds: [q.id], respondents: seenBy.get(q.id) ?? 0, message: `${q.code}'s question is ${w} words. Long questions are skimmed; move background into a short intro screen or cut it.` });
  }

  const order = { warning: 0, suggestion: 1 } as const;
  findings.sort((a, b) => order[a.severity] - order[b.severity] || b.respondents - a.respondents);
  const longestPath = basis.length ? basis.reduce((a, b) => (b.minutes > a.minutes ? b : a)) : null;
  void code;
  return {
    findings,
    paths: { respondents: paths.length, completes: completes.length, medianMinutes: median, p90Minutes: p90, longestMinutes: longest, longest: longestPath },
    label: "Pre-test by simulated respondents: a check of the questionnaire, never data. Minutes are planning estimates, not timings.",
    simulatedRespondents: true,
  };
}
