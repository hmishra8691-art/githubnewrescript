import type { SurveyDefinition, TextFrame, TextFrameCode } from "@rescript/schema";
import type { Case, Dataset, VariableMeta } from "./dataset.js";
import { textColumn } from "./dataset.js";
import { sentimentOf, tokenize as contentTokens } from "./analyses/business.js";

/**
 * OPEN TEXT TO NUMBERS (Level 5 roadmap M9, Phase 3 — 2026-12-03; the rule: schema analysisPlan.ts TextFrame).
 *
 * What existed: an open-ended answer became a number only by going through the qualitative workspace (added as a
 * source, coded by a person or a model, then exposed as columns), or as a one-off keyword count inside a Text
 * analysis that no table could use. For the everyday cases — a code frame of words, a list of brands, a number
 * typed as text — that is a long road, and each new response had to walk it again.
 *
 * A text frame is a RULE on the analysis plan. Its variables are computed from the answers whenever a dataset is
 * built, so they exist for every table, test and model, a response is coded the moment it is in the data, and
 * nothing is stored that could go stale:
 *
 *   codes      <NAME>_<CODE>  1 / 0 per code      <NAME>_NET_<NET>  1 / 0 per net      <NAME>_UNCODED  1 / 0
 *              <NAME>_CODES   the codes as one multiple-choice variable
 *   list       <NAME>_<ITEM>  1 / 0 mentioned      <NAME>_FIRST  the item named first      <NAME>_N  how many
 *              <NAME>_UNCODED 1 / 0 named nothing on the list
 *   number     <NAME>_NUM     the number           (no number found, or outside the range: missing)
 *   sentiment  <NAME>_SENT    −1 / 0 / 1
 *
 * THE BASE is the respondents who wrote something: no text is missing, never 0.
 *
 * HOW A WORD MATCHES. Text is lower-cased, accents and punctuation removed. A term that is one word matches a WHOLE
 * word ("art" does not match "smart"); "cost*" matches any word starting with cost; a phrase matches its words in
 * order. A code with `unlessNegated` is not given when the matched word follows not / no / never / n't within three
 * words. A list item also matches a near-miss spelling (one edit for a name of 5 to 8 letters, two for longer; never
 * for shorter names), unless the frame turns that off.
 *
 * Every frame comes with a REPORT: how many wrote something, how many were coded, the uncoded answers to read, the
 * words most common among them (candidates for the frame), and for a number what could not be read. `checkFrame`
 * scores a code frame against answers a person has coded: precision and recall per code.
 *
 * These are rules, not understanding: a code frame finds the words it was given. It does not read sarcasm, a
 * misspelt keyword (outside a list), or an idea expressed in other words. The report's uncoded list is how that
 * shows. Pure functions; nothing is written back.
 */
export interface TextFrameReport {
  id: string; variable: string; name: string; kind: TextFrame["kind"];
  /** respondents with text */
  answered: number;
  /** of those: given at least one code / item / a number / a non-neutral sentiment */
  coded: number;
  uncoded: number;
  /** per output: how many got 1 (or, for a number, summary values) */
  counts: { name: string; label: string; n: number }[];
  /** up to 25 answers nothing matched, most common first */
  uncodedSample: { text: string; n: number }[];
  /** the words most common among the uncoded answers */
  candidates: { word: string; n: number }[];
  /** number frames: answers read as a range, answers outside min–max, answers with several numbers */
  ranges?: number; outOfRange?: number; several?: number;
  /** list frames: how many matches were near-miss spellings, with examples */
  fuzzyMatches?: { written: string; item: string; n: number }[];
  problems: string[];
  variables: string[];
}

/* ------------------------------------------------------------ reading text */

const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** every word of an answer, in order (accents folded; apostrophes kept inside a word: don't) */
export function words(text: string): string[] {
  return fold(text).replace(/[’`]/g, "'").replace(/[^a-z0-9'\s]/g, " ").split(/\s+/).map((t) => t.replace(/^'+|'+$/g, "")).filter(Boolean);
}
const NEGATORS = new Set(["not", "no", "never", "without", "nor", "isnt", "wasnt", "dont", "doesnt", "didnt", "cant", "wont", "arent", "werent", "hardly"]);
const isNegator = (w: string) => NEGATORS.has(w.replace(/'/g, "")) || w.endsWith("n't");

type Term = { parts: { w: string; prefix: boolean }[] };
const parseTerm = (t: string): Term | null => { const ws = fold(t).replace(/[’`]/g, "'").replace(/[^a-z0-9'*\s]/g, " ").split(/\s+/).filter(Boolean); if (!ws.length) return null; return { parts: ws.map((w) => ({ w: w.replace(/\*+$/, ""), prefix: w.endsWith("*") })).filter((p) => p.w) }; };
/** every position at which a term starts in the words */
function findTerm(ws: string[], term: Term): number[] {
  const out: number[] = [], k = term.parts.length;
  if (!k) return out;
  for (let i = 0; i + k <= ws.length; i++) { let ok = true; for (let j = 0; j < k && ok; j++) { const p = term.parts[j]!, w = ws[i + j]!; ok = p.prefix ? w.startsWith(p.w) : w === p.w; } if (ok) out.push(i); }
  return out;
}
const negatedAt = (ws: string[], i: number) => { for (let j = Math.max(0, i - 3); j < i; j++) if (isNegator(ws[j]!)) return true; return false; };

/** the codes of a frame an answer gets */
export function codeAnswer(text: string, codes: readonly TextFrameCode[]): string[] {
  const ws = words(text);
  const out: string[] = [];
  for (const c of codes) {
    const blocked = (c.not ?? []).some((t) => { const p = parseTerm(t); return p ? findTerm(ws, p).length > 0 : false; });
    if (blocked) continue;
    let hit = false;
    for (const t of c.any) { const p = parseTerm(t); if (!p) continue; const at = findTerm(ws, p); if (c.unlessNegated ? at.some((i) => !negatedAt(ws, i)) : at.length > 0) { hit = true; break; } }
    if (hit) out.push(c.code);
  }
  return out;
}

/** Damerau–Levenshtein distance, stopping once it exceeds `max` */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v; rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length]![b.length]!;
}
const slack = (len: number) => (len >= 9 ? 2 : len >= 5 ? 1 : 0);

export interface ListMatch { code: string; at: number; fuzzy: boolean; written: string }
/** the items of a list an answer names, each at its first position */
export function findItems(text: string, items: readonly { code: string; label: string; aliases?: string[] }[], fuzzy = true): ListMatch[] {
  const ws = words(text);
  const found = new Map<string, ListMatch>();
  const take = (m: ListMatch) => { const cur = found.get(m.code); if (!cur || m.at < cur.at || (m.at === cur.at && cur.fuzzy && !m.fuzzy)) found.set(m.code, m); };
  for (const it of items) for (const name of [it.label, ...(it.aliases ?? [])]) {
    const nw = words(name); if (!nw.length) continue;
    const joined = nw.join("");
    for (let i = 0; i + nw.length <= ws.length; i++) if (nw.every((w, j) => ws[i + j] === w)) take({ code: it.code, at: i, fuzzy: false, written: nw.join(" ") });
    /* written as one word ("coca cola" → "cocacola") or the other way round */
    if (nw.length > 1) ws.forEach((w, i) => { if (w === joined) take({ code: it.code, at: i, fuzzy: false, written: w }); });
    if (!fuzzy) continue;
    const max = slack(joined.length); if (!max) continue;
    for (let n = 1; n <= Math.min(3, nw.length + 1); n++) for (let i = 0; i + n <= ws.length; i++) {
      const cand = ws.slice(i, i + n).join("");
      if (cand === joined || Math.abs(cand.length - joined.length) > max || cand[0] !== joined[0]) continue;
      if (editDistance(cand, joined, max) <= max) take({ code: it.code, at: i, fuzzy: true, written: ws.slice(i, i + n).join(" ") });
    }
  }
  /* a near-miss that is another item's exact name is that other item, not this one */
  const exactWords = new Set([...found.values()].filter((m) => !m.fuzzy).map((m) => m.written));
  return [...found.values()].filter((m) => !m.fuzzy || !exactWords.has(m.written)).sort((a, b) => a.at - b.at);
}

/* ------------------------------------------------------------ numbers */

const UNITS: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const MULT: Record<string, number> = { hundred: 100, thousand: 1000, million: 1e6 };
const NONE = new Set(["none", "never", "nothing", "nil", "zero", "nope"]);
const FIXED: Record<string, number> = { once: 1, twice: 2, thrice: 3, dozen: 12, couple: 2, pair: 2, single: 1 };

export interface ReadNumber { value: number | null; range?: [number, number]; several?: boolean; from?: string }
/**
 * The number in an answer. Digits ("1,200", "5.50", "5k"; "5m" is left alone: metres, minutes or millions), number words ("twenty five", "a hundred and twenty"),
 * "once / twice / a couple / a dozen / half a dozen", and "none / never" as 0 when asked. A range ("2-3", "2 to 3",
 * "between 2 and 3", "3 or 4") is read as a range. With several unrelated numbers the first is taken and `several`
 * is set. Vague amounts ("a few", "lots", "some") are not numbers.
 */
export function readNumber(text: string, opts: { range?: "mid" | "low" | "high"; noneIsZero?: boolean } = {}): ReadNumber {
  const raw = fold(text).replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/[£$€¥₹%]/g, " ").replace(/(\d)\s*-\s*(\d)/g, "$1 to $2").replace(/(\d)k\b/g, "$1 thousand");
  const ws = raw.replace(/[^a-z0-9.\s]/g, " ").split(/\s+/).map((w) => w.replace(/^\.+|\.+$/g, "")).filter(Boolean);
  type Tok = { v: number; i: number; j: number };
  const nums: Tok[] = [];
  for (let i = 0; i < ws.length;) {
    const w = ws[i]!;
    if (/^\d+(\.\d+)?$/.test(w)) {
      let v = Number(w), j = i + 1;
      if (ws[j] && MULT[ws[j]!]) { v *= MULT[ws[j]!]!; j++; }
      nums.push({ v, i, j }); i = j; continue;
    }
    if (w === "half" && ws[i + 1] === "a" && ws[i + 2] === "dozen") { nums.push({ v: 6, i, j: i + 3 }); i += 3; continue; }
    if (w in FIXED) { nums.push({ v: FIXED[w]!, i, j: i + 1 }); i++; continue; }
    if (w in UNITS || w in TENS || ((w === "a" || w === "an") && ws[i + 1] && (ws[i + 1] === "hundred" || ws[i + 1] === "thousand" || ws[i + 1] === "million"))) {
      /* a spelled-out number: [tens] [unit] [hundred] [and] … [thousand] … */
      let total = 0, cur = 0, j = i, any = false;
      for (; j < ws.length; j++) {
        const x = ws[j]!;
        if (x in UNITS) { cur += UNITS[x]!; any = true; }
        else if (x in TENS) { cur += TENS[x]!; any = true; }
        else if ((x === "a" || x === "an") && !any && ws[j + 1] && ws[j + 1]! in MULT) { cur = 1; any = true; }
        else if (x === "hundred" && any) cur *= 100;
        else if ((x === "thousand" || x === "million") && any) { total += cur * MULT[x]!; cur = 0; }
        else if (x === "and" && any && ws[j + 1] && (ws[j + 1]! in UNITS || ws[j + 1]! in TENS)) continue;
        else break;
      }
      if (any) { nums.push({ v: total + cur, i, j }); i = j; continue; }
    }
    i++;
  }
  if (!nums.length) {
    if (opts.noneIsZero !== false && ws.some((w) => NONE.has(w))) return { value: 0, from: "none" };
    return { value: null };
  }
  const pick = (lo: number, hi: number) => (opts.range === "low" ? lo : opts.range === "high" ? hi : (lo + hi) / 2);
  /* a range: the first two numbers joined by to / or / and (after "between") / until */
  if (nums.length >= 2) {
    const a = nums[0]!, b = nums[1]!;
    const between = ws.slice(a.j, b.i);
    const joiner = between.length === 1 && (between[0] === "to" || between[0] === "or" || between[0] === "until" || between[0] === "through" || (between[0] === "and" && ws.slice(0, a.i).includes("between")));
    if (joiner && b.v >= a.v) return { value: pick(a.v, b.v), range: [a.v, b.v], ...(nums.length > 2 ? { several: true } : {}) };
    return { value: a.v, several: true };
  }
  return { value: nums[0]!.v };
}

/* ------------------------------------------------------------ frames → variables */

const cat01 = (yes: string, no: string) => [{ code: "0", label: no }, { code: "1", label: yes }];
const stem = (f: TextFrame) => f.name ?? f.variable;

/** what a frame cannot be computed as, before any data is read */
export function frameProblems(f: TextFrame, known: (name: string) => VariableMeta | undefined): string[] {
  const out: string[] = [];
  const v = known(f.variable);
  if (!v) out.push(`${f.variable} is not a variable of this survey.`);
  else if (v.role !== "text") out.push(`${v.label} (${f.variable}) is not an open-ended text question.`);
  if (f.kind === "codes") {
    if (!f.codes?.length) out.push("The frame has no codes.");
    const dup = (f.codes ?? []).map((c) => c.code.toUpperCase()).filter((c, i, a) => a.indexOf(c) !== i);
    if (dup.length) out.push(`Code ${[...new Set(dup)].join(", ")} is declared more than once.`);
    for (const c of f.codes ?? []) { if (!c.any.length) out.push(`Code ${c.code} has no words to look for.`); if (c.net && !(f.nets ?? []).some((n) => n.code === c.net)) out.push(`Code ${c.code} names the net ${c.net}, which the frame does not declare.`); }
    for (const c of f.codes ?? []) if (["CODES", "UNCODED"].includes(c.code.toUpperCase()) || /^NET_/i.test(c.code)) out.push(`“${c.code}” cannot be a code: the frame uses that name itself.`);
  }
  if (f.kind === "list") {
    if (!f.items?.length) out.push("The list has no items.");
    const dup = (f.items ?? []).map((c) => c.code.toUpperCase()).filter((c, i, a) => a.indexOf(c) !== i);
    if (dup.length) out.push(`Item ${[...new Set(dup)].join(", ")} is declared more than once.`);
    for (const c of f.items ?? []) if (["FIRST", "N", "UNCODED"].includes(c.code.toUpperCase())) out.push(`“${c.code}” cannot be an item's code: the frame uses that name itself.`);
  }
  if (f.kind === "number" && f.min != null && f.max != null && f.min > f.max) out.push("The lowest accepted number is above the highest.");
  return out;
}

interface Column { name: string; values: (number | string | string[] | null)[]; meta: Omit<VariableMeta, "name"> }
export function computeFrame(ds: Dataset, f: TextFrame): { columns: Column[]; report: TextFrameReport } {
  const name = stem(f);
  const src = ds.byName.get(f.variable);
  const problems = frameProblems(f, (n) => ds.byName.get(n));
  const report: TextFrameReport = { id: f.id, variable: f.variable, name, kind: f.kind, answered: 0, coded: 0, uncoded: 0, counts: [], uncodedSample: [], candidates: [], problems, variables: [] };
  if (problems.length || !src) return { columns: [], report };
  const texts = textColumn(ds, f.variable).map((t) => (t && t.trim() ? t.trim() : null));
  const base = { derived: true, hidden: false, ...(src.questionId ? { questionId: src.questionId } : {}), ...(src.questionCode ? { questionCode: src.questionCode } : {}), ...(src.sectionId ? { sectionId: src.sectionId } : {}) };
  const qlabel = src.label;
  const columns: Column[] = [];
  const flag = (suffix: string, label: string, values: (number | null)[], yes = "Mentioned", no = "Not mentioned") => { columns.push({ name: `${name}_${suffix}`, values, meta: { ...base, label: `${qlabel}: ${label}`, itemLabel: label, role: "categorical", categories: cat01(yes, no) } }); report.counts.push({ name: `${name}_${suffix}`, label, n: values.filter((v) => v === 1).length }); };
  const uncodedTexts = new Map<string, { text: string; n: number }>();
  const noteUncoded = (t: string) => { const k = words(t).join(" "); const cur = uncodedTexts.get(k); if (cur) cur.n++; else uncodedTexts.set(k, { text: t.length > 200 ? `${t.slice(0, 197)}…` : t, n: 1 }); };
  report.answered = texts.filter(Boolean).length;

  if (f.kind === "codes") {
    const codes = f.codes!, per = texts.map((t) => (t ? codeAnswer(t, codes) : null));
    for (const c of codes) flag(c.code, c.label, per.map((p) => (p ? (p.includes(c.code) ? 1 : 0) : null)));
    for (const n of f.nets ?? []) { const members = codes.filter((c) => c.net === n.code).map((c) => c.code); flag(`NET_${n.code}`, `${n.label} (net)`, per.map((p) => (p ? (p.some((c) => members.includes(c)) ? 1 : 0) : null))); }
    flag("UNCODED", "No code", per.map((p) => (p ? (p.length ? 0 : 1) : null)), "No code", "Coded");
    columns.push({ name: `${name}_CODES`, values: per.map((p) => (p ? p : null)), meta: { ...base, label: `${qlabel}: codes`, role: "multi", categories: codes.map((c) => ({ code: c.code, label: c.label })) } });
    per.forEach((p, i) => { if (p && !p.length) noteUncoded(texts[i]!); });
    report.coded = per.filter((p) => p && p.length).length;
  } else if (f.kind === "list") {
    const items = f.items!, per = texts.map((t) => (t ? findItems(t, items, f.fuzzy !== false) : null));
    for (const it of items) flag(it.code, it.label, per.map((p) => (p ? (p.some((m) => m.code === it.code) ? 1 : 0) : null)));
    flag("UNCODED", "Nothing on the list", per.map((p) => (p ? (p.length ? 0 : 1) : null)), "Nothing on the list", "Named an item");
    columns.push({ name: `${name}_FIRST`, values: per.map((p) => (p && p.length ? p[0]!.code : null)), meta: { ...base, label: `${qlabel}: named first`, role: "categorical", categories: items.map((c) => ({ code: c.code, label: c.label })) } });
    columns.push({ name: `${name}_N`, values: per.map((p) => (p ? p.length : null)), meta: { ...base, label: `${qlabel}: number of items named`, role: "numeric" } });
    const fz = new Map<string, { written: string; item: string; n: number }>();
    per.forEach((p, i) => { if (!p) return; if (!p.length) noteUncoded(texts[i]!); for (const m of p) if (m.fuzzy) { const k = `${m.written}|${m.code}`; const cur = fz.get(k); if (cur) cur.n++; else fz.set(k, { written: m.written, item: items.find((x) => x.code === m.code)!.label, n: 1 }); } });
    report.fuzzyMatches = [...fz.values()].sort((a, b) => b.n - a.n).slice(0, 40);
    report.coded = per.filter((p) => p && p.length).length;
  } else if (f.kind === "number") {
    let ranges = 0, out = 0, several = 0;
    const vals = texts.map((t) => {
      if (!t) return null;
      const r = readNumber(t, { range: f.range, noneIsZero: f.noneIsZero });
      if (r.value == null) { noteUncoded(t); return null; }
      if ((f.min != null && r.value < f.min) || (f.max != null && r.value > f.max)) { out++; noteUncoded(t); return null; }
      if (r.range) ranges++; if (r.several) several++;
      return r.value;
    });
    columns.push({ name: `${name}_NUM`, values: vals, meta: { ...base, label: `${qlabel}: number`, role: "numeric" } });
    const got = vals.filter((v): v is number => v != null);
    report.coded = got.length; report.ranges = ranges; report.outOfRange = out; report.several = several;
    if (got.length) { const s = [...got].sort((a, b) => a - b); report.counts.push({ name: `${name}_NUM`, label: `mean ${(got.reduce((a, b) => a + b, 0) / got.length).toFixed(2)}, median ${s[Math.floor((s.length - 1) / 2)]}, ${s[0]} to ${s[s.length - 1]}`, n: got.length }); }
  } else {
    const vals = texts.map((t) => (t ? Math.sign(sentimentOf(contentTokens(t))) : null));
    columns.push({ name: `${name}_SENT`, values: vals, meta: { ...base, label: `${qlabel}: sentiment`, role: "scale", categories: [{ code: "-1", label: "Negative" }, { code: "0", label: "Neutral" }, { code: "1", label: "Positive" }] } });
    for (const [v, l] of [[-1, "Negative"], [0, "Neutral"], [1, "Positive"]] as const) report.counts.push({ name: `${name}_SENT`, label: l, n: vals.filter((x) => x === v).length });
    report.coded = vals.filter((v) => v != null && v !== 0).length;
    texts.forEach((t, i) => { if (t && vals[i] === 0) noteUncoded(t); });
  }
  report.uncoded = report.answered - report.coded;
  const un = [...uncodedTexts.values()].sort((a, b) => b.n - a.n);
  report.uncodedSample = un.slice(0, 25);
  const freq = new Map<string, number>();
  for (const u of un) for (const w of new Set(contentTokens(u.text))) freq.set(w, (freq.get(w) ?? 0) + u.n);
  report.candidates = [...freq].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([word, n]) => ({ word, n }));
  report.variables = columns.map((c) => c.name);
  return { columns, report };
}

export interface TextVariables { dataset: Dataset; reports: TextFrameReport[]; warnings: string[] }
/** the dataset with every text frame's variables added. A frame whose names clash with a survey variable is not computed, and said. */
export function withTextVariables(def: SurveyDefinition, ds: Dataset, frames: readonly TextFrame[] = def.research?.analysisPlan?.textFrames ?? []): TextVariables {
  if (!frames.length) return { dataset: ds, reports: [], warnings: [] };
  const cases: Case[] = ds.cases.map((c) => ({ ...c, vars: { ...c.vars } }));
  const out: Dataset = { ...ds, cases, variables: [...ds.variables], byName: new Map(ds.byName) };
  const reports: TextFrameReport[] = [], warnings: string[] = [];
  for (const f of frames) {
    const { columns, report } = computeFrame(out, f);
    const clash = columns.filter((c) => out.byName.has(c.name) && !out.byName.get(c.name)!.derived).map((c) => c.name);
    if (clash.length) { report.problems.push(`Not computed: the survey already has ${clash.join(", ")}. Give the frame another name.`); report.variables = []; }
    if (report.problems.length) { warnings.push(`Text frame “${f.id}” (${f.variable}): ${report.problems.join(" ")}`); reports.push(report); continue; }
    for (const c of columns) {
      if (out.byName.has(c.name)) continue; // already added by an earlier pass over the same dataset
      cases.forEach((cs, i) => { cs.vars[c.name] = c.values[i]; });
      const meta: VariableMeta = { name: c.name, ...c.meta };
      out.variables.push(meta); out.byName.set(c.name, meta);
    }
    reports.push(report);
  }
  return { dataset: out, reports, warnings };
}

/* ------------------------------------------------------------ checking a frame against a person's coding */

export interface FrameCheck { code: string; label: string; truePositive: number; falsePositive: number; falseNegative: number; precision: number | null; recall: number | null; misses: string[]; wrong: string[] }
/** a code frame scored against answers a person coded: per code, how often the rule is right when it fires, and how much of the person's coding it finds */
export function checkFrame(codes: readonly TextFrameCode[], labelled: readonly { text: string; codes: string[] }[]): { n: number; perCode: FrameCheck[]; exact: number } {
  const per = new Map<string, FrameCheck>(codes.map((c) => [c.code, { code: c.code, label: c.label, truePositive: 0, falsePositive: 0, falseNegative: 0, precision: null, recall: null, misses: [], wrong: [] }]));
  let exact = 0;
  for (const row of labelled) {
    const got = new Set(codeAnswer(row.text, codes)), want = new Set(row.codes.filter((c) => per.has(c)));
    if (got.size === want.size && [...got].every((c) => want.has(c))) exact++;
    for (const c of per.values()) {
      const g = got.has(c.code), w = want.has(c.code);
      if (g && w) c.truePositive++; else if (g) { c.falsePositive++; if (c.wrong.length < 5) c.wrong.push(row.text); } else if (w) { c.falseNegative++; if (c.misses.length < 5) c.misses.push(row.text); }
    }
  }
  for (const c of per.values()) { c.precision = c.truePositive + c.falsePositive ? c.truePositive / (c.truePositive + c.falsePositive) : null; c.recall = c.truePositive + c.falseNegative ? c.truePositive / (c.truePositive + c.falseNegative) : null; }
  return { n: labelled.length, perCode: [...per.values()], exact };
}

/**
 * The variables the plan's text frames make, as metadata only (for a variable picker, before any data is read).
 * They are the same names, labels, roles and code frames `withTextVariables` adds, because they come from the same
 * function run on a dataset with no cases. A frame with a problem contributes nothing.
 */
export function textVariableMetadata(def: SurveyDefinition, variables: readonly VariableMeta[], frames: readonly TextFrame[] = def.research?.analysisPlan?.textFrames ?? []): VariableMeta[] {
  if (!frames.length) return [];
  const byName = new Map(variables.map((v) => [v.name, v]));
  const empty = { def, variables: [...variables], byName, cases: [], total: 0, weighted: false, spec: { environment: "LIVE", dataset: "all" } } as unknown as Dataset;
  const out: VariableMeta[] = [];
  for (const f of frames) for (const c of computeFrame(empty, f).columns) if (!byName.has(c.name) && !out.some((v) => v.name === c.name)) out.push({ name: c.name, ...c.meta });
  return out;
}
