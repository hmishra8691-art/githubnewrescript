import type { QualExcerpt, QualSegment, QualState } from "./types.js";
import { codesOfTheme, negativeCases } from "./analysis.js";
import { liveEvidence, hashText } from "./evidence.js";
import { tokenize } from "../analyses/business.js";

/**
 * THE LIVE SYNTHESIS BOARD (Level 5 roadmap Q8, Phase 3 — 2026-12-02): themes, counter-evidence and open questions,
 * updating after each interview.
 *
 * The workspace already codes each new source, summarises a theme and writes study insights. What a team in
 * fieldwork lacks is the running picture between interviews: what is established, what one person said once, what
 * is contested, what the guide asked that nobody has spoken to yet, and whether the last interview taught anything
 * new. This computes that picture from the coding AS IT STANDS, so it changes the moment an interview is coded.
 *
 *   themes            each with how many interviews raise it, when it first and last appeared, and its STANDING:
 *                       established     raised in at least 3 interviews, or in at least half of them (2 or more)
 *                       emerging        raised in 2
 *                       single source   raised in one interview only
 *                       contested       its counter-evidence comes from at least half as many interviews as its support
 *                       not reviewed    suggested by the model and not yet looked at by a person (shown as such whatever
 *                                       its counts: a machine's draft is not a finding)
 *   counter-evidence  the excerpts marked as negative cases or coded to a contradicting code, with who said them
 *   open questions    objectives no theme speaks to; single-source themes to confirm or drop; contested themes;
 *                     unreviewed themes and codes; sources not yet coded; codes that belong to no theme
 *   after each        one step per interview in order: the codes and themes it added. "No new code in the last N
 *   interview         interviews" is reported as a count, and called a sign of saturation, not proof of it
 *
 * NOTHING HERE IS WRITTEN BY A MODEL and no count is of people in a population: these are counts of interviews in
 * a purposive sample (`BOARD_NOTE`). Objectives are matched to themes by shared words, and the board says so.
 * Pure: it runs in the browser on the workspace the researcher already has, so it is as live as the coding.
 */
export const BOARD_NOTE = "Counts are of the interviews and sources coded so far, in a purposive sample: they show where the evidence is thick or thin, not how common something is among customers. Frequency is not importance.";

export interface BoardSource { id: string; title: string; at?: string | null; kind?: "transcript" | "response" }
export type Standing = "established" | "emerging" | "single_source" | "contested" | "not_reviewed";
export interface BoardQuote { excerptId: string; quote: string; source: string; speaker?: string }
export interface BoardTheme {
  themeId: string; name: string; standing: Standing; reviewed: boolean;
  sources: number; of: number; excerpts: number; speakers: number;
  firstSeen: { step: number; source: string } | null; lastSeen: { step: number; source: string } | null;
  /** raised in the most recent coded interview; and first raised there */
  inLatest: boolean; newInLatest: boolean;
  counter: { excerpts: number; sources: number; quotes: BoardQuote[] };
  quotes: BoardQuote[];
  sentence: string;
}
export interface BoardStep { step: number; sourceId: string; title: string; at: string | null; excerpts: number; newCodes: string[]; newThemes: string[]; themesRaised: number; counterEvidence: number }
export type OpenKind = "objective_uncovered" | "single_source" | "contested" | "not_reviewed" | "source_uncoded" | "codes_without_theme";
export interface OpenQuestion { kind: OpenKind; text: string; ref?: string }
export interface SynthesisBoard {
  interviews: number; coded: number;
  themes: BoardTheme[]; steps: BoardStep[];
  saturation: { quietFor: number; lastNewAt: number | null; sentence: string };
  sinceLast: { source: string; newThemes: string[]; strengthened: string[]; newCounter: string[]; sentence: string } | null;
  openQuestions: OpenQuestion[];
  /** changes when anything on the board would: for "changed since you last looked" */
  fingerprint: string;
  note: string;
}

const STANDING_WORDS: Record<Standing, string> = { established: "Established", emerging: "Emerging", single_source: "One interview only", contested: "Contested", not_reviewed: "Not reviewed" };
export const standingLabel = (s: Standing) => STANDING_WORDS[s];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (s: string, n = 180) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export interface BoardOptions { objectives?: string[]; /** objectives a current, evidence-checked insights record already judged: these replace the word match */ judged?: { objective: string; status: "answered" | "partial" | "not_enough_evidence" }[] }

export function synthesisBoard(state: QualState, segments: readonly QualSegment[], sources: readonly BoardSource[], opts: BoardOptions = {}): SynthesisBoard {
  /* interviews in the order they happened: by date where there is one, else as listed */
  const ordered = sources.map((s, i) => ({ s, i })).sort((a, b) => (a.s.at && b.s.at ? a.s.at.localeCompare(b.s.at) : 0) || a.i - b.i).map((x) => x.s);
  const titleOf = new Map(ordered.map((s) => [s.id, s.title]));
  const live = liveEvidence(state, segments).filter((e) => titleOf.has(e.sourceId));
  const bySource = new Map<string, QualExcerpt[]>();
  for (const e of live) bySource.set(e.sourceId, [...(bySource.get(e.sourceId) ?? []), e]);
  const codedSources = ordered.filter((s) => bySource.has(s.id));
  const stepOf = new Map(codedSources.map((s, i) => [s.id, i + 1]));
  const total = codedSources.length;
  const latest = codedSources[total - 1] ?? null;

  const themeOfCode = new Map<string, string>();
  const tops = state.codebook.themes.filter((t) => t.status !== "rejected" && !t.parentId);
  for (const t of tops) for (const c of codesOfTheme(state, t.id)) themeOfCode.set(c.id, t.id);
  const quote = (e: QualExcerpt): BoardQuote => ({ excerptId: e.id, quote: clip(e.quote), source: titleOf.get(e.sourceId) ?? "", ...(e.speaker ? { speaker: e.speaker } : {}) });

  const themes: BoardTheme[] = tops.map((t) => {
    const codes = new Set(codesOfTheme(state, t.id).map((c) => c.id));
    const against = negativeCases(state, t.id).filter((e) => titleOf.has(e.sourceId));
    const againstIds = new Set(against.map((e) => e.id));
    const mine = live.filter((e) => codes.has(e.codeId) && !againstIds.has(e.id));
    const srcs = [...new Set(mine.map((e) => e.sourceId))].sort((a, b) => (stepOf.get(a) ?? 0) - (stepOf.get(b) ?? 0));
    const counterSources = new Set(against.map((e) => e.sourceId)).size;
    const reviewed = t.status === "human_reviewed";
    const n = srcs.length;
    const standing: Standing = !reviewed ? "not_reviewed"
      : n > 0 && counterSources * 2 >= n ? "contested"
      : n >= 3 || (n >= 2 && n * 2 >= total) ? "established"
      : n === 2 ? "emerging" : "single_source";
    const first = srcs[0], last = srcs[n - 1];
    const firstSeen = first ? { step: stepOf.get(first)!, source: titleOf.get(first)! } : null;
    const lastSeen = last ? { step: stepOf.get(last)!, source: titleOf.get(last)! } : null;
    /* one quote per interview before a second from the same */
    const seen = new Set<string>();
    const picked = [...mine.filter((e) => { if (seen.has(e.sourceId)) return false; seen.add(e.sourceId); return true; }), ...mine].filter((e, i, a) => a.indexOf(e) === i).slice(0, 3).map(quote);
    const sentence = n === 0 ? `No interview coded so far raises “${t.name}”.`
      : `Raised in ${n} of ${plural(total, "interview")}${firstSeen && lastSeen && firstSeen.step !== lastSeen.step ? `, first in ${firstSeen.source} and most recently in ${lastSeen.source}` : firstSeen ? `, in ${firstSeen.source}` : ""}.${against.length ? ` ${plural(against.length, "excerpt")} from ${plural(counterSources, "interview")} run${against.length === 1 ? "s" : ""} against it.` : ""}${reviewed ? "" : " Suggested by the model and not yet reviewed."}`;
    return {
      themeId: t.id, name: t.name, standing, reviewed, sources: n, of: total, excerpts: mine.length, speakers: new Set(mine.map((e) => `${e.sourceId}|${e.speaker ?? ""}`)).size,
      firstSeen, lastSeen, inLatest: !!latest && srcs.includes(latest.id), newInLatest: !!latest && n > 0 && first === latest.id && total > 1,
      counter: { excerpts: against.length, sources: counterSources, quotes: against.slice(0, 3).map(quote) }, quotes: picked, sentence,
    };
  });
  const rank: Record<Standing, number> = { contested: 0, established: 1, emerging: 2, single_source: 3, not_reviewed: 4 };
  themes.sort((a, b) => rank[a.standing] - rank[b.standing] || b.sources - a.sources || a.name.localeCompare(b.name));

  /* after each interview: what it added */
  const seenCodes = new Set<string>(), seenThemes = new Set<string>();
  const nameOfCode = new Map(state.codebook.codes.map((c) => [c.id, c.name])), nameOfTheme = new Map(tops.map((t) => [t.id, t.name]));
  const steps: BoardStep[] = codedSources.map((s, i) => {
    const ex = bySource.get(s.id) ?? [];
    const codes = [...new Set(ex.map((e) => e.codeId))], themesHere = [...new Set(codes.map((c) => themeOfCode.get(c)).filter((x): x is string => !!x))];
    const newCodes = codes.filter((c) => !seenCodes.has(c)), newThemes = themesHere.filter((t) => !seenThemes.has(t));
    newCodes.forEach((c) => seenCodes.add(c)); newThemes.forEach((t) => seenThemes.add(t));
    return { step: i + 1, sourceId: s.id, title: s.title, at: s.at ?? null, excerpts: ex.length, newCodes: newCodes.map((c) => nameOfCode.get(c) ?? c), newThemes: newThemes.map((t) => nameOfTheme.get(t) ?? t), themesRaised: themesHere.length, counterEvidence: ex.filter((e) => e.negativeCase).length };
  });
  let quietFor = 0;
  for (let i = steps.length - 1; i >= 0 && steps[i].newCodes.length === 0; i--) quietFor++;
  const lastNewAt = steps.length - quietFor || null;
  const saturation = {
    quietFor, lastNewAt,
    sentence: total === 0 ? "No interview has been coded yet."
      : total < 3 ? `${plural(total, "interview")} coded: too few to say whether new ones are still adding codes.`
      : quietFor === 0 ? `The latest interview added ${plural(steps[total - 1].newCodes.length, "new code")}: new things are still being said.`
      : `No new code in the last ${plural(quietFor, "interview")} (the last was added in interview ${lastNewAt}). A sign of saturation for this group and this guide, not proof of it.`,
  };

  const last = steps[total - 1];
  const sinceLast = !last ? null : (() => {
    const strengthened = themes.filter((t) => t.inLatest && !t.newInLatest && t.sources > 1).map((t) => t.name);
    const newCounter = themes.filter((t) => t.counter.quotes.some((q) => q.source === last.title)).map((t) => t.name);
    const bits = [last.newThemes.length ? `${plural(last.newThemes.length, "new theme")} (${last.newThemes.join(", ")})` : null, strengthened.length ? `more evidence for ${strengthened.join(", ")}` : null, newCounter.length ? `counter-evidence on ${newCounter.join(", ")}` : null].filter(Boolean);
    return { source: last.title, newThemes: last.newThemes, strengthened, newCounter, sentence: bits.length ? `${last.title} added ${bits.join("; ")}.` : `${last.title} added nothing new to the themes.` };
  })();

  const openQuestions: OpenQuestion[] = [];
  /* objectives: an evidence-checked judgement when there is one, else shared words with a theme and its codes */
  const themeWords = tops.map((t) => new Set(tokenize(`${t.name} ${t.description ?? ""} ${codesOfTheme(state, t.id).map((c) => `${c.name} ${c.definition}`).join(" ")}`)));
  for (const o of (opts.objectives ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 20)) {
    const judged = opts.judged?.find((j) => j.objective === o);
    if (judged) { if (judged.status !== "answered") openQuestions.push({ kind: "objective_uncovered", ref: o, text: judged.status === "partial" ? `Only one source speaks to “${clip(o, 140)}”.` : `Not enough evidence yet on “${clip(o, 140)}”.` }); continue; }
    const words = tokenize(o);
    const hit = words.length > 0 && themeWords.some((tw, i) => themes.find((t) => t.themeId === tops[i].id)!.sources > 0 && words.filter((w) => tw.has(w)).length >= Math.min(2, words.length));
    if (!hit) openQuestions.push({ kind: "objective_uncovered", ref: o, text: `No theme yet shares words with the objective “${clip(o, 140)}”. Either nobody has spoken to it, or it is coded under different words.` });
  }
  for (const t of themes) {
    if (t.standing === "contested") openQuestions.push({ kind: "contested", ref: t.themeId, text: `“${t.name}” is contested: ${plural(t.sources, "interview")} for, ${plural(t.counter.sources, "interview")} with evidence against. What separates them?` });
    else if (t.standing === "single_source") openQuestions.push({ kind: "single_source", ref: t.themeId, text: `“${t.name}” rests on one interview (${t.firstSeen?.source ?? "none"}). Probe it in the next, or let it go.` });
    else if (t.standing === "not_reviewed") openQuestions.push({ kind: "not_reviewed", ref: t.themeId, text: `“${t.name}” was suggested by the model and has not been reviewed.` });
  }
  const uncoded = ordered.filter((s) => !bySource.has(s.id));
  if (uncoded.length) openQuestions.push({ kind: "source_uncoded", text: `${plural(uncoded.length, "source")} not coded yet (${uncoded.slice(0, 4).map((s) => s.title).join(", ")}${uncoded.length > 4 ? ", …" : ""}): the board does not include ${uncoded.length === 1 ? "it" : "them"}.` });
  const loose = state.codebook.codes.filter((c) => c.status !== "rejected" && !themeOfCode.has(c.id) && live.some((e) => e.codeId === c.id));
  if (loose.length) openQuestions.push({ kind: "codes_without_theme", text: `${plural(loose.length, "code")} in use belong${loose.length === 1 ? "s" : ""} to no theme (${loose.slice(0, 4).map((c) => c.name).join(", ")}${loose.length > 4 ? ", …" : ""}).` });

  const fingerprint = hashText(JSON.stringify([themes.map((t) => [t.themeId, t.standing, t.sources, t.excerpts, t.counter.excerpts]), steps.map((s) => [s.sourceId, s.excerpts]), openQuestions.map((q) => [q.kind, q.ref ?? q.text])]));
  return { interviews: ordered.length, coded: total, themes, steps, saturation, sinceLast, openQuestions, fingerprint, note: BOARD_NOTE };
}

/** what changed between two boards, for "since you last looked" */
export function boardChanges(before: Pick<SynthesisBoard, "themes" | "coded" | "openQuestions"> | null, now: SynthesisBoard): string[] {
  if (!before) return [];
  const out: string[] = [];
  if (now.coded !== before.coded) out.push(`${plural(Math.abs(now.coded - before.coded), "interview")} ${now.coded > before.coded ? "more" : "fewer"} coded.`);
  const was = new Map(before.themes.map((t) => [t.themeId, t]));
  for (const t of now.themes) {
    const p = was.get(t.themeId);
    if (!p) out.push(`New theme: ${t.name}.`);
    else if (p.standing !== t.standing) out.push(`${t.name}: ${standingLabel(p.standing).toLowerCase()} → ${standingLabel(t.standing).toLowerCase()}.`);
    else if (t.counter.excerpts > p.counter.excerpts) out.push(`${t.name}: more counter-evidence.`);
  }
  for (const p of before.themes) if (!now.themes.some((t) => t.themeId === p.themeId)) out.push(`${p.name} is no longer a theme.`);
  const closed = before.openQuestions.filter((q) => !now.openQuestions.some((x) => x.kind === q.kind && (x.ref ?? x.text) === (q.ref ?? q.text))).length;
  if (closed) out.push(`${plural(closed, "open question")} closed.`);
  return out;
}
