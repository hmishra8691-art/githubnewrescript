import type { QualSegment, SegmentWord } from "./types.js";

/**
 * DELIVERY SIGNALS (Level 5 roadmap Q12, Phase 3 — 2026-12-02): pace, pauses and hesitation, reported as
 * observations. NO EMOTION AND NO TRUTHFULNESS CLAIMS.
 *
 * A transcript with word timings (qual/wordTimings.ts) records when each word was said. From that, and nothing
 * else, this measures HOW a turn was delivered:
 *
 *   pace          words per minute across the turn's timed words
 *   pauses        silences inside the turn (a gap between two words of 0.7 s or more), and the longest
 *   start         the silence between the other speaker finishing and this turn starting
 *   fillers       "um", "uh" and their like (a short list per language), and immediate repeats ("I, I")
 *
 * and compares each participant turn WITH THAT PARTICIPANT'S OWN OTHER TURNS, never with other people: a slow
 * speaker is not "hesitant", a turn much slower than their usual is worth a second look. An observation is a
 * sentence of measurements: "Slower than this participant's usual pace: 92 words a minute against 148".
 *
 * WHAT IT DOES NOT DO. It does not say what a pause means. A silence can be thought, a bad connection, a child in
 * the room, an interpreter, or the transcription missing a word. Nothing here names a feeling (nervous, upset,
 * confident) or judges honesty, and `DELIVERY_FORBIDDEN` is checked against every sentence this writes so that it
 * cannot. The researcher reads the turn and decides.
 *
 * WHAT IT WILL NOT MEASURE. A turn whose word timings are stale (the text was corrected and could not be
 * re-timed), a turn with fewer than 8 timed words (pace), interpolated words (marked approximate; they are skipped
 * for pauses), and a participant with fewer than 5 measured turns (no "usual" to compare with). Each is counted
 * and said. Pure.
 */
export const DELIVERY_NOTE = "These describe how something was said: speed, silences and filler words, each compared with the same participant's other turns. They are not a reading of emotion, confidence or truthfulness. A pause can be thought, a poor connection, an interpreter or a transcription gap.";
/** words that claim a feeling or a judgement of honesty: no sentence from this module may contain one */
export const DELIVERY_FORBIDDEN = /\b(?:nervous|anxious|anxiety|stress(?:ed)?|upset|angry|afraid|fear|uncomfortable|discomfort|emotion(?:al)?|confident|confidence|unsure|uncertain|doubt|lying|lie[ds]?|deceptive|deception|honest|dishonest|truth(?:ful)?|evasive|defensive|reluctan(?:t|ce)|embarrass(?:ed)?|guilt(?:y)?|sincere)\b/i;

const FILLERS: Record<string, readonly string[]> = {
  en: ["um", "uh", "er", "erm", "uhm", "umm", "hmm", "mm", "mhm", "ah"],
  es: ["eh", "em", "este", "pues", "mmm"],
  fr: ["euh", "heu", "ben", "bah", "hum"],
  de: ["äh", "ähm", "öh", "hm", "hmm"],
  pt: ["hã", "hum", "é", "ahn"],
  it: ["ehm", "eh", "mmm", "cioè"],
  nl: ["eh", "ehm", "uhm", "hm"],
  hi: ["अं", "उम्म", "हम्म", "um", "uh", "hmm"],
};
export const deliveryLanguages = (): string[] => Object.keys(FILLERS);

export const PAUSE_MIN = 0.7, LONG_PAUSE = 2.0, LATE_START = 2.5, MIN_WORDS = 8, MIN_TURNS = 5;

export interface TurnDelivery {
  segmentId: string; sourceId: string; speaker: string; role: "moderator" | "participant" | "unknown";
  at: number | null;
  /** timed words used, and the seconds they span */
  words: number; seconds: number;
  wpm: number | null;
  /** silence before the turn, after the other speaker; null when unknown; 0 when the turns overlap */
  latency: number | null; overlapped: boolean;
  pauses: { at: number; seconds: number }[]; longestPause: number;
  fillers: number; repeats: number;
  measured: boolean; why?: string;
}
export interface SpeakerBaseline { speaker: string; role: TurnDelivery["role"]; turns: number; measured: number; wpm: number | null; latency: number | null; hesitationPer100: number | null; enough: boolean }
export type DeliveryKind = "slower" | "faster" | "long_pause" | "late_start" | "more_fillers";
export interface DeliveryObservation { segmentId: string; sourceId: string; speaker: string; at: number | null; kind: DeliveryKind; text: string; numbers: number[] }
export interface DeliveryReport {
  turns: TurnDelivery[]; speakers: SpeakerBaseline[]; observations: DeliveryObservation[];
  measured: { turns: number; of: number; share: number };
  language: string; fillersCounted: boolean;
  caveats: string[]; note: string;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const tokenAt = (text: string, w: SegmentWord) => text.slice(w.c0, w.c1).toLowerCase().normalize("NFC").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export interface DeliveryOptions { language?: string | null }

export function deliverySignals(segments: readonly QualSegment[], opts: DeliveryOptions = {}): DeliveryReport {
  const lang = (opts.language ?? "en").toLowerCase().slice(0, 2);
  const fillerSet = FILLERS[lang] ? new Set(FILLERS[lang]) : null;
  const ordered = [...segments].sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.index - b.index);
  const turns: TurnDelivery[] = [];
  let prev: QualSegment | null = null;
  for (const s of ordered) {
    const role: TurnDelivery["role"] = s.role ?? "unknown";
    const base: TurnDelivery = { segmentId: s.id, sourceId: s.sourceId, speaker: s.speaker ?? "Speaker", role, at: typeof s.start === "number" ? s.start : null, words: 0, seconds: 0, wpm: null, latency: null, overlapped: false, pauses: [], longestPause: 0, fillers: 0, repeats: 0, measured: false };
    const sameSource = prev && prev.sourceId === s.sourceId;
    if (sameSource && prev!.speaker !== s.speaker && typeof prev!.end === "number" && typeof s.start === "number") { const gap = s.start - prev!.end; base.latency = r1(Math.max(0, gap)); base.overlapped = gap < -0.2; }
    prev = s;
    if (s.wordsStale) { turns.push({ ...base, why: "its text was corrected and its word timings could not be kept" }); continue; }
    const all = (s.words ?? []).filter((w) => Number.isFinite(w.s) && Number.isFinite(w.e) && w.e >= w.s);
    if (!all.length) { turns.push({ ...base, why: "it has no word timings" }); continue; }
    const exact = all.filter((w) => w.a !== 1);
    /* fillers and immediate repeats are read from the words themselves */
    const toks = all.map((w) => tokenAt(s.text, w));
    if (fillerSet) base.fillers = toks.filter((t) => fillerSet.has(t)).length;
    for (let i = 1; i < toks.length; i++) if (toks[i] && toks[i] === toks[i - 1] && toks[i].length <= 6 && !(fillerSet?.has(toks[i]))) base.repeats++;
    /* pauses: only between two words whose timings came from the recording, not interpolated ones */
    for (let i = 1; i < all.length; i++) { const a = all[i - 1], b = all[i]; if (a.a === 1 || b.a === 1) continue; const gap = b.s - a.e; if (gap >= PAUSE_MIN) base.pauses.push({ at: r1(a.e), seconds: r1(gap) }); }
    base.longestPause = base.pauses.reduce((m, p) => Math.max(m, p.seconds), 0);
    base.words = exact.length;
    if (exact.length >= 2) base.seconds = r1(exact[exact.length - 1].e - exact[0].s);
    if (exact.length >= MIN_WORDS && base.seconds >= 2) { base.wpm = Math.round((exact.length / base.seconds) * 60); base.measured = true; }
    else base.why = `it has ${exact.length} timed word${exact.length === 1 ? "" : "s"}, under the ${MIN_WORDS} needed for pace`;
    turns.push(base);
  }

  const bySpeaker = new Map<string, TurnDelivery[]>();
  for (const t of turns) { const k = `${t.sourceId}\u0000${t.speaker}`; bySpeaker.set(k, [...(bySpeaker.get(k) ?? []), t]); }
  const speakers: SpeakerBaseline[] = [];
  const baselineOf = new Map<string, SpeakerBaseline>();
  for (const [k, ts] of bySpeaker) {
    const m = ts.filter((t) => t.measured);
    const hes = m.filter((t) => t.words >= MIN_WORDS).map((t) => ((t.fillers + t.repeats) / t.words) * 100);
    const lat = ts.filter((t) => t.latency !== null && !t.overlapped).map((t) => t.latency!);
    const b: SpeakerBaseline = { speaker: ts[0].speaker, role: ts[0].role, turns: ts.length, measured: m.length, wpm: m.length ? Math.round(median(m.map((t) => t.wpm!))!) : null, latency: lat.length >= 3 ? r1(median(lat)!) : null, hesitationPer100: hes.length ? r1(median(hes)!) : null, enough: m.length >= MIN_TURNS };
    speakers.push(b); baselineOf.set(k, b);
  }

  const observations: DeliveryObservation[] = [];
  const who = "this participant's";
  for (const t of turns) {
    if (t.role === "moderator") continue;
    const b = baselineOf.get(`${t.sourceId}\u0000${t.speaker}`)!;
    const add = (kind: DeliveryKind, text: string, numbers: number[]) => observations.push({ segmentId: t.segmentId, sourceId: t.sourceId, speaker: t.speaker, at: t.at, kind, text, numbers });
    if (t.measured && b.enough && b.wpm) {
      if (t.wpm! <= b.wpm * 0.7) add("slower", `Slower than ${who} usual pace: ${t.wpm} words a minute against ${b.wpm}.`, [t.wpm!, b.wpm]);
      else if (t.wpm! >= b.wpm * 1.35) add("faster", `Faster than ${who} usual pace: ${t.wpm} words a minute against ${b.wpm}.`, [t.wpm!, b.wpm]);
    }
    if (t.longestPause >= LONG_PAUSE) { const p = t.pauses.find((x) => x.seconds === t.longestPause)!; add("long_pause", `A ${t.longestPause} second silence inside the turn, at ${mmss(p.at)}${t.pauses.length > 1 ? ` (${t.pauses.length} pauses of ${PAUSE_MIN} seconds or more in all)` : ""}.`, t.pauses.length > 1 ? [t.longestPause, t.pauses.length] : [t.longestPause]); }
    if (t.latency !== null && !t.overlapped && t.latency >= Math.max(LATE_START, (b.latency ?? 0) * 2.5)) add("late_start", `${t.latency} seconds of silence before the turn began${b.latency !== null ? `; ${who} usual is ${b.latency}` : ""}.`, b.latency !== null ? [t.latency, b.latency] : [t.latency]);
    const count = t.fillers + t.repeats;
    if (t.measured && b.enough && b.hesitationPer100 !== null && count >= 3) {
      const rate = r1((count / t.words) * 100);
      if (rate >= Math.max(8, b.hesitationPer100 * 2)) add("more_fillers", `More filler words and repeats than ${who} usual: ${count} in ${t.words} words (${rate} per 100 against ${b.hesitationPer100}).`, [count, t.words, rate, b.hesitationPer100]);
    }
  }
  /* a sentence that names a feeling or judges honesty is a defect: it is never returned */
  const safe = observations.filter((o) => !DELIVERY_FORBIDDEN.test(o.text));

  const participantTurns = turns.filter((t) => t.role !== "moderator");
  const measured = participantTurns.filter((t) => t.measured).length;
  const caveats: string[] = [];
  const stale = participantTurns.filter((t) => /corrected/.test(t.why ?? "")).length, untimed = participantTurns.filter((t) => /no word timings/.test(t.why ?? "")).length;
  if (!participantTurns.length) caveats.push("No participant turns were found. Set who the moderator is in the speaker map.");
  if (untimed === participantTurns.length && participantTurns.length) caveats.push("This transcript has no word timings, so nothing can be measured. Timings come from transcribing a recording here; an imported transcript does not have them.");
  else if (untimed) caveats.push(`${untimed} turn${untimed === 1 ? " has" : "s have"} no word timings and ${untimed === 1 ? "was" : "were"} not measured.`);
  if (stale) caveats.push(`${stale} turn${stale === 1 ? " was" : "s were"} corrected after transcription and could not be measured.`);
  const thin = speakers.filter((s) => s.role !== "moderator" && !s.enough && s.turns > 0);
  if (thin.length) caveats.push(`${thin.map((s) => s.speaker).slice(0, 4).join(", ")}${thin.length > 4 ? " and others" : ""}: fewer than ${MIN_TURNS} measured turns, so pace and fillers are not compared with a usual. Long silences are still reported.`);
  if (!fillerSet) caveats.push(`Filler words are not counted for “${lang}”: there is no list for that language. Pace and silences are still measured.`);
  if (turns.some((t) => t.overlapped)) caveats.push("Some turns overlap the one before; the silence before those is not measured.");
  return { turns, speakers, observations: safe, measured: { turns: measured, of: participantTurns.length, share: participantTurns.length ? Math.round((measured / participantTurns.length) * 100) : 0 }, language: lang, fillersCounted: !!fillerSet, caveats, note: DELIVERY_NOTE };
}
