import { QualStudy } from "@rescript/schema";
import type { Case, Dataset, VariableMeta } from "../dataset.js";
import type { CodedVariables } from "../codedVariables.js";
import type { QualSegment, QualState } from "./types.js";
import { codesOfTheme } from "./analysis.js";
import { liveEvidence } from "./evidence.js";
import { independentT } from "../stats/tests.js";

/**
 * QUANT TO QUAL (Level 5 roadmap Q9, Phase 3 — 2026-12-02): pick who to interview from the survey's results, draft
 * the guide for them, invite them, and join what they say back to their survey answers.
 *
 * The four steps, and what each one is and is not:
 *
 *   proposeSegments     groups worth interviewing, FOUND IN THE DATA and each with its numbers: the low scorers on
 *                       an outcome; the high scorers (as the contrast); the profile group that scores lowest, when
 *                       that difference holds up in a test; and people whose two answers pull apart (satisfied but
 *                       would not recommend). A group under `minN` is not proposed. These are candidates for a
 *                       researcher to choose from; nothing is chosen for them.
 *   segmentMembers      the survey cases in a segment, and which of them agreed to be contacted again. Without a
 *                       question that asked that permission NOBODY is invitable, and the result says so: a survey
 *                       answer is not consent to an interview.
 *   draftSegmentGuide   a first interview guide for the segment, built from the outcome and the survey's own
 *                       questions. Fixed wording, no model, marked as a draft: the researcher edits it.
 *   themesToCases       once interviews are coded: for each interviewed person linked to a survey case, one 0/1
 *                       column per theme (and QUAL_INTERVIEWED), so a table can set what people said beside what
 *                       they answered. A case not interviewed is missing, never 0.
 *
 * Inviting is the scheduling route's job (personal booking links by email); this hands it respondent ids.
 * Pure: the caller loads the dataset and the links.
 */
export interface SegmentRule { variable: string; label: string; op: "in" | "lte" | "gte"; values: (string | number)[]; words: string }
export type SegmentKind = "low" | "high" | "lowest_group" | "mixed_signals";
export interface ProposedSegment { id: string; kind: SegmentKind; label: string; rules: SegmentRule[]; n: number; share: number; why: string; numbers: number[] }
export interface SegmentProposal { outcome: { name: string; label: string; scale: [number, number]; n: number; mean: number } | null; segments: ProposedSegment[]; notes: string[] }

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const r1 = (x: number) => Math.round(x * 10) / 10;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const valueOf = (c: Case, name: string) => c.vars[name];
const OUTCOME_WORDS = /satisf|recommend|likely|overall|rating|rate\b|happy|nps|loyal|trust|intent|purchase/i;

/** the variables that can be the outcome: an NPS question or an ordered scale, in the order a researcher would look */
export function outcomeCandidates(ds: Dataset): VariableMeta[] {
  const ok = ds.variables.filter((v) => !v.hidden && !v.derived && !v.name.startsWith("_") && (v.nps || v.role === "scale"));
  return [...ok].sort((a, b) => Number(!!b.nps) - Number(!!a.nps) || Number(OUTCOME_WORDS.test(b.label)) - Number(OUTCOME_WORDS.test(a.label)));
}

function scaleOf(ds: Dataset, v: VariableMeta): [number, number] | null {
  if (v.nps) return [0, 10];
  const codes = (v.categories ?? []).map((c) => Number(c.code)).filter(Number.isFinite);
  if (codes.length >= 3) return [Math.min(...codes), Math.max(...codes)];
  const xs = ds.cases.map((c) => num(valueOf(c, v.name))).filter((x): x is number => x !== null);
  return xs.length ? [Math.min(...xs), Math.max(...xs)] : null;
}
/** the low and high bands of a scale: detractors and promoters on 0–10, the bottom two and top two boxes otherwise (one box on a scale under 5 points) */
function bands(v: VariableMeta, [lo, hi]: [number, number]): { low: number; high: number } {
  if (v.nps || (lo === 0 && hi === 10)) return { low: 6, high: 9 };
  const width = hi - lo + 1;
  const k = width >= 5 ? 1 : 0;
  return { low: lo + k, high: hi - k };
}
const matches = (c: Case, r: SegmentRule): boolean => {
  const raw = valueOf(c, r.variable);
  if (r.op === "in") return raw !== null && raw !== undefined && r.values.map(String).includes(String(raw));
  const x = num(raw);
  return x !== null && (r.op === "lte" ? x <= Number(r.values[0]) : x >= Number(r.values[0]));
};
export const segmentCases = (ds: Dataset, seg: Pick<ProposedSegment, "rules">): Case[] => ds.cases.filter((c) => seg.rules.every((r) => matches(c, r)));

export interface ProposeOptions { outcome?: string; minN?: number; second?: string }

export function proposeSegments(ds: Dataset, opts: ProposeOptions = {}): SegmentProposal {
  const minN = Math.max(3, opts.minN ?? 8);
  const notes: string[] = [];
  const cands = outcomeCandidates(ds);
  const v = opts.outcome ? ds.byName.get(opts.outcome) : cands[0];
  if (!v) return { outcome: null, segments: [], notes: ["This survey has no rating or recommendation question to pick a group by. Choose who to interview from a profile question instead."] };
  const scale = scaleOf(ds, v);
  const answered = ds.cases.map((c) => ({ c, x: num(valueOf(c, v.name)) })).filter((r): r is { c: Case; x: number } => r.x !== null);
  if (!scale || answered.length < minN) return { outcome: null, segments: [], notes: [`“${v.label}” has ${answered.length} answer${answered.length === 1 ? "" : "s"}: too few to pick a group from.`] };
  const total = answered.length, m = r1(mean(answered.map((r) => r.x)));
  const b = bands(v, scale);
  const share = (n: number) => Math.round((n / total) * 100);
  const segments: ProposedSegment[] = [];
  const add = (s: Omit<ProposedSegment, "share">) => { if (s.n >= minN) segments.push({ ...s, share: share(s.n) }); else notes.push(`${s.label}: ${s.n} people, under the ${minN} needed to recruit from.`); };

  const lowRule: SegmentRule = { variable: v.name, label: v.label, op: "lte", values: [b.low], words: `${v.label} is ${b.low} or lower` };
  const highRule: SegmentRule = { variable: v.name, label: v.label, op: "gte", values: [b.high], words: `${v.label} is ${b.high} or higher` };
  const nLow = answered.filter((r) => r.x <= b.low).length, nHigh = answered.filter((r) => r.x >= b.high).length;
  add({ id: `low:${v.name}`, kind: "low", label: `Low on ${v.label}`, rules: [lowRule], n: nLow, why: `${nLow} of ${total} (${share(nLow)}%) answered ${b.low} or lower on a ${scale[0]} to ${scale[1]} scale; the average is ${m}. They can say what is going wrong.`, numbers: [nLow, total, share(nLow), b.low, scale[0], scale[1], m] });
  add({ id: `high:${v.name}`, kind: "high", label: `High on ${v.label}`, rules: [highRule], n: nHigh, why: `${nHigh} of ${total} (${share(nHigh)}%) answered ${b.high} or higher. Interview a few as the contrast: what is working for them that is not for the others.`, numbers: [nHigh, total, share(nHigh), b.high] });

  /* the profile group that scores lowest, when the gap holds up */
  let best: { g: VariableMeta; code: string; label: string; n: number; mean: number; rest: number; p: number } | null = null;
  for (const g of ds.variables) {
    if (g.name === v.name || g.hidden || g.derived || g.name.startsWith("_") || g.role !== "categorical" || !g.categories || g.categories.length < 2 || g.categories.length > 8) continue;
    for (const cat of g.categories) {
      const inside = answered.filter((r) => String(valueOf(r.c, g.name)) === String(cat.code)).map((r) => r.x);
      const rest = answered.filter((r) => { const x = valueOf(r.c, g.name); return x !== null && x !== undefined && String(x) !== String(cat.code); }).map((r) => r.x);
      if (inside.length < minN || rest.length < minN) continue;
      const mi = mean(inside), mr = mean(rest);
      if (mi >= mr) continue;
      const p = independentT(inside, rest).p;
      if (p === null || p >= 0.05) continue;
      if (!best || mr - mi > best.rest - best.mean) best = { g, code: String(cat.code), label: cat.label, n: inside.length, mean: mi, rest: mr, p };
    }
  }
  if (best) {
    const pv = best.p < 0.001 ? "p < 0.001" : `p = ${best.p.toFixed(3)}`;
    add({ id: `group:${best.g.name}:${best.code}`, kind: "lowest_group", label: `${best.g.label}: ${best.label}`, rules: [{ variable: best.g.name, label: best.g.label, op: "in", values: [best.code], words: `${best.g.label} is ${best.label}` }], n: best.n,
      why: `${best.label} average ${r1(best.mean)} on ${v.label} against ${r1(best.rest)} for everyone else (Welch's t, ${pv}; n = ${best.n}). The largest gap among the profile questions.`, numbers: [r1(best.mean), r1(best.rest), best.n] });
  } else notes.push("No profile group scores lower than the rest by more than chance would give, so none is proposed.");

  /* two answers that pull apart: high on the outcome, low on a second rating (or the reverse) */
  const second = opts.second ? ds.byName.get(opts.second) : cands.find((c) => c.name !== v.name);
  const s2 = second ? scaleOf(ds, second) : null;
  if (second && s2) {
    const b2 = bands(second, s2);
    const n = ds.cases.filter((c) => { const x = num(valueOf(c, v.name)), y = num(valueOf(c, second.name)); return x !== null && y !== null && x >= b.high && y <= b2.low; }).length;
    add({ id: `mixed:${v.name}:${second.name}`, kind: "mixed_signals", label: `High on ${v.label}, low on ${second.label}`, rules: [highRule, { variable: second.name, label: second.label, op: "lte", values: [b2.low], words: `${second.label} is ${b2.low} or lower` }], n,
      why: `${n} people answered ${b.high} or higher on ${v.label} and ${b2.low} or lower on ${second.label}. The two answers pull apart, and the survey cannot say why.`, numbers: [n, b.high, b2.low] });
  }
  return { outcome: { name: v.name, label: v.label, scale, n: total, mean: m }, segments, notes };
}

/* ------------------------------------------------------------ who can be invited */

const RECONTACT = /re-?contact|contact (?:you|me) (?:again|about|for)|follow[- ]?up|future research|take part in (?:an )?interview|willing to (?:be interviewed|talk|take part)|further research/i;
const YES = /^(?:yes|y|agree|i agree|ok|sure|willing)\b/i;
/** the question that asked permission to be contacted again, and the answers that mean yes */
export function recontactVariable(ds: Dataset): { name: string; label: string; yes: string[] } | null {
  for (const v of ds.variables) {
    if (v.hidden || !v.categories?.length || !RECONTACT.test(v.label)) continue;
    const yes = v.categories.filter((c) => YES.test(c.label.trim())).map((c) => String(c.code));
    if (yes.length) return { name: v.name, label: v.label, yes };
  }
  return null;
}
export interface SegmentMembers { cases: string[]; invitable: string[]; consent: { name: string; label: string } | null; sentence: string }
export function segmentMembers(ds: Dataset, seg: Pick<ProposedSegment, "rules" | "label">, opts: { recontact?: string } = {}): SegmentMembers {
  const cases = segmentCases(ds, seg);
  const named = opts.recontact ? ds.byName.get(opts.recontact) : null;
  const rc = named?.categories?.length ? { name: named.name, label: named.label, yes: named.categories.filter((c) => YES.test(c.label.trim())).map((c) => String(c.code)) } : recontactVariable(ds);
  if (!rc || !rc.yes.length) return { cases: cases.map((c) => c.id), invitable: [], consent: null, sentence: `${cases.length} people are in this group, and none can be invited: the survey has no question asking permission to be contacted again. Add one, or recruit this profile another way.` };
  const invitable = cases.filter((c) => rc.yes.includes(String(valueOf(c, rc.name)))).map((c) => c.id);
  return { cases: cases.map((c) => c.id), invitable, consent: { name: rc.name, label: rc.label }, sentence: `${invitable.length} of the ${cases.length} people in this group said yes to “${rc.label}” and can be invited.` };
}

/* ------------------------------------------------------------ the guide */

export function draftSegmentGuide(seg: ProposedSegment, ctx: { surveyTitle?: string; outcomeLabel: string; related?: string[]; minutes?: number }): QualStudy {
  const minutes = Math.min(90, Math.max(20, ctx.minutes ?? 30));
  const topic = ctx.outcomeLabel.replace(/[?.]+$/, "");
  const who = seg.rules.map((r) => r.words).join(" and ");
  const related = (ctx.related ?? []).map((x) => x.replace(/[?.]+$/, "").trim()).filter(Boolean).slice(0, 4);
  const stance = seg.kind === "high" ? "what is working for them" : seg.kind === "mixed_signals" ? "why their two answers pull apart" : "what lies behind their answer";
  /* the time: 3 minutes to open, 2 to close, the rest shared out exactly */
  const rest = minutes - 5;
  const tWarm = Math.round(rest * 0.15), tChange = Math.round(rest * 0.15), tRelated = related.length ? Math.round(rest * 0.25) : 0, tMain = rest - tWarm - tChange - tRelated;
  let n = 0;
  const q = (text: string, probes: string[] = [], minutesEach?: number) => ({ id: `gq${++n}`, text, probes, conditionalProbes: [], ...(minutesEach ? { minutes: minutesEach } : {}) });
  return QualStudy.parse({
    kind: "interview",
    title: `Follow-up interviews: ${seg.label}`,
    objectives: [
      `Understand ${stance} on “${topic}”, in their own words.`,
      `Find what would have to change for people for whom ${who}.`,
      ...(related.length ? [`Hear how ${related.slice(0, 2).map((r) => `“${r}”`).join(" and ")} figure in it.`] : []),
    ],
    protocol: `A first draft, written from the survey's results for the group “${seg.label}” (${seg.n} people in the survey). ${seg.why} Edit the wording before it is used; do not read the survey score back to the participant.`,
    durationMinutes: minutes,
    groundRules: [],
    screening: seg.rules.map((r) => ({ criterion: `In the survey: ${r.words}`, rule: "include" as const })),
    segments: [{ id: "seg1", name: seg.label, description: who, target: Math.min(12, Math.max(5, Math.round(seg.n / 10))) }],
    consent: { statement: "You are taking part because you answered our survey and agreed to be contacted again. Taking part is voluntary and you can stop at any time.", recordingDisclosure: "With your permission this conversation is recorded so that we can listen again. The recording is used for this research only.", dataUse: "What you say is combined with what others say. Your name is not attached to it in any report." },
    sections: [
      { id: "s1", title: "Opening", kind: "opening", minutes: 3, script: "Thank you for making the time. There are no right or wrong answers; I am interested in your experience.", instructions: ["Confirm consent and recording before the first question."], questions: [], stimuli: [] },
      { id: "s2", title: "Their situation", kind: "warm_up", minutes: tWarm, purpose: "Context before the topic, in their words.", instructions: [], questions: [q("To begin, tell me a little about how you use this.", ["How long has that been?", "What does a typical week look like?"])], stimuli: [] },
      { id: "s3", title: `Their experience: ${topic}`, kind: "main", minutes: tMain, purpose: `What lies behind how they see “${topic}”.`, instructions: ["Do not quote their survey answer. Let them describe it first."],
        questions: [
          q(`Thinking about ${topic.toLowerCase()}: how would you describe it to a friend?`, ["What makes you say that?", "Can you give me an example?"]),
          q("Tell me about the last time that stood out, good or bad.", ["What happened next?", "How did that leave you feeling about it?", "What did you do about it?"]),
          ...(seg.kind === "mixed_signals" ? [q("Some things seem to work for you and others less so. Where is the difference?", ["Which matters more to you, and why?"])] : []),
        ], stimuli: [] },
      ...(related.length ? [{ id: "s4", title: "What feeds into it", kind: "main" as const, minutes: tRelated, purpose: "The parts of the experience the survey asked about.", instructions: [], questions: related.map((r) => q(`How does ${r.toLowerCase()} come into it for you?`, ["How important is that compared with the rest?"])), stimuli: [] }] : []),
      { id: "s5", title: "What would change it", kind: "main", minutes: tChange, purpose: "What would have to be different.", instructions: [], questions: [q(seg.kind === "high" ? "What would make you think less of it?" : "If one thing could be different, what would it be?", ["What would that change for you?", "Have you seen it done better somewhere else?"])], stimuli: [] },
      { id: "s6", title: "Close", kind: "closing", minutes: 2, script: "That is everything I wanted to ask. Is there anything we have not talked about that you think I should know?", instructions: [], questions: [], stimuli: [] },
    ],
  });
}

/* ------------------------------------------------------------ themes back to the cases */

export interface InterviewLink { sourceId: string; /** the speaker label in that transcript; absent when the whole transcript is one participant */ speaker?: string; caseId: string }
const NAME_SAFE = (s: string) => s.normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").toUpperCase().slice(0, 24) || "THEME";

/**
 * One column per reviewed theme for the interviewed people who are linked to a survey case. Same shape as the coded
 * open-ended answers (`CodedVariables`), so the dataset, tables and exports take it the same way. A theme the model
 * suggested and nobody reviewed gives no column.
 */
export function themesToCases(state: QualState, segments: readonly QualSegment[], links: readonly InterviewLink[]): CodedVariables & { linked: number; themes: number; unlinkedSources: string[] } {
  const live = liveEvidence(state, segments).filter((e) => e.sourceKind === "transcript");
  const themes = state.codebook.themes.filter((t) => t.status === "human_reviewed" && !t.parentId);
  const taken = new Set<string>(["QUAL_INTERVIEWED"]);
  const cols = themes.map((t) => { let name = `QUAL_${NAME_SAFE(t.name)}`; for (let i = 2; taken.has(name); i++) name = `QUAL_${NAME_SAFE(t.name).slice(0, 21)}_${i}`; taken.add(name); return { t, name, codes: new Set(codesOfTheme(state, t.id).map((c) => c.id)) }; });
  const values = new Map<string, Record<string, number>>();
  const linkedSources = new Set<string>();
  for (const l of links) {
    const mine = live.filter((e) => e.sourceId === l.sourceId && (l.speaker === undefined || e.speaker === l.speaker) && !e.negativeCase);
    linkedSources.add(l.sourceId);
    const row = values.get(l.caseId) ?? { QUAL_INTERVIEWED: 1 };
    for (const c of cols) row[c.name] = Math.max(row[c.name] ?? 0, mine.some((e) => c.codes.has(e.codeId)) ? 1 : 0);
    values.set(l.caseId, row);
  }
  const yesNo = [{ code: "0", label: "No" }, { code: "1", label: "Yes" }];
  const variables: VariableMeta[] = values.size ? [
    { name: "QUAL_INTERVIEWED", label: "Interviewed in the follow-up (qualitative)", role: "categorical", categories: yesNo, derived: true, hidden: false },
    ...cols.map((c) => ({ name: c.name, label: `Raised in their interview: ${c.t.name}`, role: "categorical" as const, categories: yesNo, derived: true, hidden: false })),
  ] : [];
  const coded = [...new Set(live.map((e) => e.sourceId))];
  return { variables, values, questions: [], linked: values.size, themes: cols.length, unlinkedSources: coded.filter((s) => !linkedSources.has(s)) };
}

/**
 * Which survey case each voice in a transcript belongs to. A participant is matched to a speaker by label (case
 * ignored); a session with ONE participant and a transcript with ONE participant voice is theirs whole, whatever
 * the label says. Anything else is left unlinked: a guess here would put one person's words on another's answers.
 */
export function participantLinks(sourceId: string, participants: readonly { label: string; caseCode?: string }[], speakers: readonly string[], caseOf: (code: string) => string | undefined): InterviewLink[] {
  const out: InterviewLink[] = [];
  for (const p of participants) {
    const caseId = p.caseCode ? caseOf(p.caseCode) : undefined;
    if (!caseId) continue;
    const speaker = speakers.find((sp) => sp.trim().toLowerCase() === p.label.trim().toLowerCase());
    if (speaker !== undefined) out.push({ sourceId, speaker, caseId });
    else if (participants.length === 1 && speakers.length === 1) out.push({ sourceId, caseId });
  }
  return out;
}

/** two sets of coded columns as one (the open-ended answers' and the interviews') */
export function mergeCodedVariables(a: CodedVariables | null, b: CodedVariables | null): CodedVariables | null {
  if (!a || !a.variables.length) return b && b.variables.length ? b : a;
  if (!b || !b.variables.length) return a;
  const values = new Map<string, Record<string, number>>();
  for (const src of [a.values, b.values]) for (const [k, row] of src) values.set(k, { ...(values.get(k) ?? {}), ...row });
  const names = new Set(a.variables.map((v) => v.name));
  return { variables: [...a.variables, ...b.variables.filter((v) => !names.has(v.name))], values, questions: [...a.questions, ...b.questions] };
}
