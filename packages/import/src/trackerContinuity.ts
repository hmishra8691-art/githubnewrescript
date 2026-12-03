import type { SurveyDefinition, VariableDef } from "@rescript/schema";
import { buildVariableDictionary, recodeOptionCode, renameVariable } from "@rescript/engine";
import type { LegacyTable } from "./dataMigration.js";

/**
 * TRACKER CONTINUITY (Level 5 roadmap I7, Phase 3 — 2026-12-03).
 *
 * A tracker is only a tracker while this wave can be set beside the last one. When its questionnaire is moved from
 * another platform, the import can be faithful question by question and still break the trend: a variable comes
 * across under another name, "Agree" is now code 2 where it was 4, a scale gained a point, a brand left the list.
 * This compares the imported survey with THE EARLIER WAVE, variable by variable, and says which trends continue.
 *
 *   waveBookOfDefinition / waveBookOfTable   the earlier wave as a list of variables: from its questionnaire, or
 *                                            from its data file (header, labels, value labels, the codes it holds)
 *   continuityReport                         each earlier variable matched to this survey's, with a verdict:
 *                                              continuous   nothing that changes the numbers
 *                                              review       comparable, but something changed that can move them
 *                                                           (wording, a label, an answer added or dropped, order)
 *                                              break        not comparable as it stands (a code means something
 *                                                           else, the scale is a different length, a different
 *                                                           kind of question, or it is gone)
 *                                            the fixes that are mechanical, and the crosswalk (earlier variable and
 *                                            code → this survey's) for stacking the waves
 *   applyContinuityFixes                     the mechanical fixes applied through the engine's own rename and
 *                                            recode (which repoint logic, quotas and translations); a fix the
 *                                            engine refuses is reported, never forced
 *
 * NOTHING IS GUESSED. Variables are matched by name, by name ignoring case and punctuation, or by an identical label
 * when exactly one fits; anything else is listed as not matched. Wording is compared by words in order; the
 * thresholds are stated in `CONTINUITY_RULES`. A data file's labels are often shortened question text, so wording
 * against a data file is never called a break, only something to check. Pure.
 */
export const CONTINUITY_RULES = {
  /** wording at or above this share of words in common, in order, is a rewording to review; below it, a different question */
  rewordedAbove: 0.6,
  /** an answer label at or above this is the same answer reworded */
  sameAnswerAbove: 0.8,
} as const;

export interface WaveVariable {
  name: string; label: string;
  /** the full question text, when the earlier wave is a questionnaire */
  text?: string;
  /** single, multi, numeric … as this platform names it; absent for a data file */
  responseType?: string;
  /** code and label, in the order shown */
  values: [string, string][];
  /** distinct codes found in the earlier data, when it had 50 or fewer */
  observed?: string[];
}
export interface WaveBook { source: "questionnaire" | "data_file"; variables: WaveVariable[] }

export type ContinuityVerdict = "continuous" | "review" | "break";
export type DifferenceKind = "renamed" | "codes_moved" | "code_meaning" | "answer_reworded" | "answer_added" | "answer_removed" | "scale_length" | "order" | "order_reversed" | "wording" | "wording_check" | "type" | "orphan_code";
export interface ContinuityDifference { kind: DifferenceKind; verdict: ContinuityVerdict; sentence: string; fixable: boolean }
export type ContinuityFix =
  | { type: "rename_variable"; from: string; to: string }
  | { type: "recode_options"; questionId: string; questionCode: string; codes: { label: string; from: string; to: string }[] };
export interface ContinuityItem {
  previous: string; current: string | null; matchedBy: "name" | "name_folded" | "label" | null;
  label: string; verdict: ContinuityVerdict; differences: ContinuityDifference[];
  /** earlier code → this survey's code, where they differ and the answer is the same */
  recode: Record<string, string>;
}
export interface ContinuityReport {
  source: WaveBook["source"];
  items: ContinuityItem[];
  /** this survey's variables the earlier wave did not have */
  added: { name: string; label: string }[];
  fixes: ContinuityFix[];
  summary: { tracked: number; continuous: number; review: number; breaks: number; missing: number; fixable: number; sentence: string };
}

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const plain = (s: string | undefined) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const words = (s: string | undefined) => plain(s).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
const WEIGHT = /^(?:weight|wt|wgt|weights?_?\d*|final_?weight|rim_?weight)$/i;
const SYSTEM = /^(?:id|respid|resp_?id|respondent_?id|response_?id|record|uuid|serial|caseid|start(?:_?(?:date|time))?|end(?:_?(?:date|time))?|date|timestamp|duration\w*|status|ip\w*|user_?agent|progress|finished|lat\w*|long\w*)$/i;
const RESIDUAL = /^(?:don'?t know|dk|not sure|none(?: of (?:these|the above))?|other(?:,? (?:please )?specify)?|prefer not to (?:say|answer)|refused|n\/?a|not applicable)\b/i;

/** words that mark a list of answers as a rating scale and not a list of things */
const SCALE_WORD = /\b(?:agree|disagree|satisf\w*|likely|unlikely|good|poor|excellent|fair|never|always|often|rarely|sometimes|important|unimportant|neither|very|extremely|somewhat|not at all)\b/i;

/** the share of words two texts have in common, in order (2 × longest common subsequence ÷ total words): 1 = the same words */
export function wordSimilarity(a: string | undefined, b: string | undefined): number {
  const x = words(a).slice(0, 300), y = words(b).slice(0, 300);
  if (!x.length && !y.length) return 1;
  if (!x.length || !y.length) return 0;
  let prev = new Array<number>(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const row = new Array<number>(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) row[j] = x[i - 1] === y[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, row[j - 1]!);
    prev = row;
  }
  return (2 * prev[y.length]!) / (x.length + y.length);
}

const tracked = (v: VariableDef) => !!v.questionId && !v.derived && v.responseType !== "system" && v.loopVar === undefined;
const toWave = (v: VariableDef): WaveVariable => ({ name: v.name, label: v.label, ...(v.questionText ? { text: v.questionText } : {}), responseType: v.responseType, values: v.valueCodes.map((c) => [String(c), v.valueLabels[String(c)] ?? ""] as [string, string]) });

export function waveBookOfDefinition(def: SurveyDefinition): WaveBook {
  return { source: "questionnaire", variables: buildVariableDictionary(def).filter(tracked).map(toWave) };
}

export function waveBookOfTable(table: LegacyTable): WaveBook {
  const variables: WaveVariable[] = [];
  table.header.forEach((col, ci) => {
    if (!col || WEIGHT.test(col) || SYSTEM.test(col)) return;
    const seen = new Set<string>();
    for (const r of table.rows) { const v = (r[ci] ?? "").trim(); if (v && v !== ".") { seen.add(v); if (seen.size > 50) break; } }
    variables.push({ name: col, label: table.labels?.[col] ?? "", values: (table.valueLabels?.[col] ?? []).map(([c, l]) => [String(c).trim(), l] as [string, string]), ...(seen.size <= 50 ? { observed: [...seen] } : {}) });
  });
  return { source: "data_file", variables };
}

const WORST: Record<ContinuityVerdict, number> = { continuous: 0, review: 1, break: 2 };

export function continuityReport(previous: WaveBook, def: SurveyDefinition): ContinuityReport {
  const dict = buildVariableDictionary(def).filter(tracked);
  const byName = new Map(dict.map((v) => [v.name, v]));
  const group = (key: (v: VariableDef) => string) => { const m = new Map<string, VariableDef[]>(); for (const v of dict) { const k = key(v); if (k) m.set(k, [...(m.get(k) ?? []), v]); } return m; };
  const byFolded = group((v) => fold(v.name)), byLabel = group((v) => plain(v.label));
  const taken = new Set<string>();
  const items: ContinuityItem[] = [];
  const fixes: ContinuityFix[] = [];
  const names = new Set(dict.map((v) => v.name));

  for (const p of previous.variables) {
    let cur: VariableDef | undefined, how: ContinuityItem["matchedBy"] = null;
    if (byName.has(p.name)) { cur = byName.get(p.name); how = "name"; }
    else if ((byFolded.get(fold(p.name)) ?? []).length === 1) { cur = byFolded.get(fold(p.name))![0]; how = "name_folded"; }
    else if (p.label && (byLabel.get(plain(p.label)) ?? []).length === 1) { cur = byLabel.get(plain(p.label))![0]; how = "label"; }
    if (cur && taken.has(cur.name)) { cur = undefined; how = null; }
    const label = p.label || p.text || p.name;
    if (!cur) {
      items.push({ previous: p.name, current: null, matchedBy: null, label, verdict: "break", recode: {}, differences: [{ kind: "type", verdict: "break", fixable: false, sentence: `${p.name} was in the earlier wave and nothing in this survey matches it by name or label, so its trend stops here.` }] });
      continue;
    }
    taken.add(cur.name);
    const diffs: ContinuityDifference[] = [];
    const add = (kind: DifferenceKind, verdict: ContinuityVerdict, sentence: string, fixable = false) => diffs.push({ kind, verdict, sentence, fixable });
    const recode: Record<string, string> = {};

    if (cur.name !== p.name) {
      /* only a question's own variable can be renamed; an option's or a row's name is built from the question's */
      const own = cur.optionCode === undefined && cur.rowCode === undefined && !names.has(p.name) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(p.name);
      add("renamed", "review", `Called ${p.name} before and ${cur.name} now${how === "label" ? " (matched by its label)" : ""}: files will not stack until the name is the same.`, own);
      if (own) fixes.push({ type: "rename_variable", from: cur.name, to: p.name });
    }
    if (p.responseType && p.responseType !== cur.responseType) add("type", "break", `Was ${p.responseType.replace(/_/g, " ")} and is now ${cur.responseType.replace(/_/g, " ")}: the two are not the same measurement.`);

    /* the answers */
    const now = cur.valueCodes.map((c) => [String(c), cur!.valueLabels[String(c)] ?? ""] as [string, string]);
    if (p.values.length && now.length) {
      const nowByCode = new Map(now), nowByLabel = new Map(now.map(([c, l]) => [plain(l), c]));
      const prevLabels = new Set(p.values.map(([, l]) => plain(l)));
      const moved: { label: string; from: string; to: string }[] = [];
      const matchedNow = new Set<string>();
      for (const [code, lab] of p.values) {
        const same = nowByCode.get(code);
        const elsewhere = nowByLabel.get(plain(lab));
        if (same !== undefined && plain(same) === plain(lab)) { matchedNow.add(code); continue; }
        if (elsewhere !== undefined) { moved.push({ label: lab, from: elsewhere, to: code }); recode[code] = elsewhere; matchedNow.add(elsewhere); continue; }
        if (same !== undefined && !prevLabels.has(plain(same))) {
          matchedNow.add(code);
          const a = words(lab), b = words(same);
          const contained = a.length > 0 && b.length > 0 && (a.every((w) => b.includes(w)) || b.every((w) => a.includes(w)));
          if (contained || wordSimilarity(lab, same) >= CONTINUITY_RULES.sameAnswerAbove) add("answer_reworded", "review", `Code ${code} read “${lab}” and now reads “${same}”.`);
          else add("code_meaning", "break", `Code ${code} meant “${lab}” and now means “${same}”: the same number is a different answer.`);
          continue;
        }
        add("answer_removed", "review", `“${lab}” (code ${code}) was offered before and is not offered now, so its share goes to the other answers.`);
      }
      if (moved.length) {
        const fixable = cur.optionCode === undefined && !!cur.questionId;
        add("codes_moved", "break", `${moved.length === 1 ? "An answer has" : `${moved.length} answers have`} a different code now (${moved.slice(0, 3).map((m) => `“${m.label}” was ${m.to}, is ${m.from}`).join("; ")}${moved.length > 3 ? "…" : ""}): the numbers would be read as other answers.`, fixable);
        if (fixable && !fixes.some((f) => f.type === "recode_options" && f.questionId === cur!.questionId)) fixes.push({ type: "recode_options", questionId: cur.questionId!, questionCode: cur.questionCode ?? cur.name, codes: moved });
      }
      const extra = now.filter(([c, l]) => !matchedNow.has(c) && !prevLabels.has(plain(l)));
      for (const [c, l] of extra) add("answer_added", "review", `“${l}” (code ${c}) is offered now and was not before, so it can take share from the other answers.`);
      /* a rating scale that grew or shrank is a different scale, however the labels read */
      const substantive = (vs: [string, string][]) => vs.filter(([, l]) => !RESIDUAL.test(plain(l))).length;
      const scaleLike = (vs: [string, string][]) => vs.length >= 3 && vs.every(([c]) => /^-?\d+$/.test(c)) && (vs.every(([, l]) => /^\s*-?\d+\s*$/.test(l)) || vs.filter(([, l]) => SCALE_WORD.test(l)).length >= 2);
      if (scaleLike(p.values) && scaleLike(now) && substantive(p.values) !== substantive(now)) add("scale_length", "break", `The scale had ${substantive(p.values)} points and has ${substantive(now)} now: means and top-box shares are not comparable.`);
      /* the order the shared answers are shown in */
      const shared = p.values.map(([, l]) => plain(l)).filter((l) => nowByLabel.has(l));
      const nowOrder = now.map(([, l]) => plain(l)).filter((l) => prevLabels.has(l));
      if (shared.length >= 3 && shared.join("|") !== nowOrder.join("|")) {
        if ([...shared].reverse().join("|") === nowOrder.join("|")) add("order_reversed", "review", "The answers are shown in the opposite order from the earlier wave, which can move ratings towards the first one shown.");
        else add("order", "review", "The answers are shown in a different order from the earlier wave.");
      }
    } else if (p.values.length !== now.length && (p.values.length === 0) !== (now.length === 0) && previous.source === "questionnaire") {
      add("type", "break", p.values.length ? "Had a list of answers before and takes a typed answer now." : "Took a typed answer before and has a list of answers now.");
    }
    if (!p.values.length && p.observed?.length && now.length) {
      const codes = new Set(now.map(([c]) => c));
      const orphans = p.observed.filter((c) => !codes.has(c));
      if (orphans.length) add("orphan_code", "break", `The earlier data holds ${orphans.length === 1 ? "the value" : "values"} ${orphans.slice(0, 6).join(", ")}${orphans.length > 6 ? "…" : ""}, which ${orphans.length === 1 ? "is" : "are"} not a code of this question. Without the earlier wave's value labels it cannot be said which answer ${orphans.length === 1 ? "it was" : "they were"}.`);
    }

    /* the wording */
    if (previous.source === "questionnaire") {
      const sim = wordSimilarity(p.text ?? p.label, cur.questionText ?? cur.label);
      if (plain(p.text ?? p.label) !== plain(cur.questionText ?? cur.label)) {
        if (sim >= CONTINUITY_RULES.rewordedAbove) add("wording", "review", `The question is reworded (${Math.round(sim * 100)}% of the words in common). Was: “${clip(p.text ?? p.label)}” Now: “${clip(cur.questionText ?? cur.label)}”`);
        else add("wording", "break", `The question reads differently (${Math.round(sim * 100)}% of the words in common), so it may not measure the same thing. Was: “${clip(p.text ?? p.label)}” Now: “${clip(cur.questionText ?? cur.label)}”`);
      }
    } else if (p.label) {
      const a = plain(p.label), candidates = [plain(cur.label), plain(cur.questionText)];
      const held = candidates.some((c) => c && (c === a || c.includes(a) || a.includes(c)));
      const sim = Math.max(...candidates.map((c) => wordSimilarity(a, c)));
      if (!held && sim < CONTINUITY_RULES.rewordedAbove) add("wording_check", "review", `The earlier file labels this “${clip(p.label)}” and the survey asks “${clip(cur.questionText ?? cur.label)}”. A data file's label is often shortened, so check that it is the same question.`);
    }

    const verdict = diffs.reduce<ContinuityVerdict>((w, d) => (WORST[d.verdict] > WORST[w] ? d.verdict : w), "continuous");
    items.push({ previous: p.name, current: cur.name, matchedBy: how, label, verdict, differences: diffs, recode });
  }

  const added = dict.filter((v) => !taken.has(v.name)).map((v) => ({ name: v.name, label: v.label }));
  const count = (v: ContinuityVerdict) => items.filter((i) => i.verdict === v && i.current !== null).length;
  const missing = items.filter((i) => i.current === null).length;
  const fixable = items.filter((i) => i.differences.some((d) => d.fixable)).length;
  const breaks = count("break");
  const n = items.length;
  const sentence = n === 0 ? "The earlier wave has no variables to compare."
    : `Of ${n} variable${n === 1 ? "" : "s"} in the earlier wave, ${count("continuous")} continue${count("continuous") === 1 ? "s" : ""} unchanged, ${count("review")} need${count("review") === 1 ? "s" : ""} a look, ${breaks} would break the trend and ${missing} ${missing === 1 ? "is" : "are"} not in this survey.${fixable ? ` ${fixable} can be put right here.` : ""}`;
  return { source: previous.source, items, added, fixes, summary: { tracked: n, continuous: count("continuous"), review: count("review"), breaks, missing, fixable, sentence } };
}

const clip = (s: string | undefined) => { const t = plain(s); return t.length > 160 ? `${t.slice(0, 157)}…` : t; };

export interface FixOutcome { def: SurveyDefinition; applied: string[]; refused: { fix: ContinuityFix; reason: string }[]; needsReview: string[] }

/**
 * Apply the mechanical fixes. A rename goes through `renameVariable` and a code through `recodeOptionCode`, so logic,
 * quotas, pipes and translations follow. Codes are moved in two passes (to a holding code, then to the target) so a
 * swap such as 1↔5 never collides. The input is not mutated.
 */
export function applyContinuityFixes(def: SurveyDefinition, fixes: readonly ContinuityFix[]): FixOutcome {
  let next = def;
  const applied: string[] = [], refused: FixOutcome["refused"] = [], needsReview: string[] = [];
  for (const f of fixes) {
    if (f.type === "rename_variable") {
      const r = renameVariable(next, f.from, f.to);
      if (r.ok) { next = r.def; applied.push(`${f.from} is now ${f.to}.`); }
      else refused.push({ fix: f, reason: r.impact.blockers[0] ?? "the engine refused the rename" });
      continue;
    }
    const q = next.questions.find((x) => x.id === f.questionId);
    if (!q) { refused.push({ fix: f, reason: "the question is no longer in the survey" }); continue; }
    const have = new Set((q.options ?? []).map((o) => String(o.code)));
    const moves = f.codes.filter((c) => have.has(c.from) && c.from !== c.to);
    /* a target code held by an answer that is not itself moving would collide */
    const leaving = new Set(moves.map((m) => m.from));
    const clash = moves.find((m) => have.has(m.to) && !leaving.has(m.to));
    if (!moves.length) { refused.push({ fix: f, reason: "none of these answers is an option of the question (a grid's columns are recoded in the editor)" }); continue; }
    if (clash) { refused.push({ fix: f, reason: `code ${clash.to} is already used by another answer of ${f.questionCode}` }); continue; }
    let trial = next, problem: string | undefined;
    const review: string[] = [];
    /* holding codes of the options' own type: a rule that compares numbers would not carry a word through */
    const numeric = (q.options ?? []).every((o) => /^-?\d+$/.test(String(o.code)));
    const top = numeric ? Math.max(0, ...(q.options ?? []).map((o) => Math.abs(Number(o.code)))) + 900001 : 0;
    const hold = (i: number): string | number => (numeric ? top + i : `zz_hold_${i}`);
    for (const [i, m] of moves.entries()) { const r = recodeOptionCode(trial, f.questionId, m.from, hold(i)); if (r.problem) { problem = r.problem; break; } trial = r.def; }
    if (!problem) for (const [i, m] of moves.entries()) {
      const r = recodeOptionCode(trial, f.questionId, hold(i), /^-?\d+$/.test(m.to) ? Number(m.to) : m.to);
      if (r.problem) { problem = r.problem; break; }
      trial = r.def;
      for (const n of r.needsReview) review.push(`The calculation “${n.label}” names ${f.questionCode} in a typed expression (${n.expression}): check any code written inside it.`);
    }
    if (problem) { refused.push({ fix: f, reason: problem }); continue; }
    next = trial;
    applied.push(`${f.questionCode}: ${moves.map((m) => `“${m.label}” ${m.from} → ${m.to}`).join(", ")}.`);
    needsReview.push(...new Set(review));
  }
  return { def: next, applied, refused, needsReview };
}

/** the crosswalk as rows for a file: earlier variable, this survey's variable, earlier code, this survey's code */
export function continuityCrosswalk(report: ContinuityReport): string[][] {
  const out: string[][] = [["earlier_variable", "current_variable", "verdict", "earlier_code", "current_code"]];
  for (const i of report.items) {
    const codes = Object.entries(i.recode);
    if (!codes.length) out.push([i.previous, i.current ?? "", i.verdict, "", ""]);
    for (const [from, to] of codes) out.push([i.previous, i.current ?? "", i.verdict, from, to]);
  }
  return out;
}
