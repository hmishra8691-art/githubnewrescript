/**
 * F5 — WAS THIS OPEN END WRITTEN BY A PERSON TYPING IT? (Level 5 roadmap, 2026-12-02; the part that needs no model)
 *
 * The rules each see one thing: a paste (openend.pasted), polished generic prose (openend.ai_like), the same text as
 * another respondent (openend.duplicate). None of them saw how the text arrived against how long it is, and none
 * put the signs together. This reads one answer's text with the telemetry of its question and gives a PROBABILITY
 * that it was not typed by a person, with every sign that moved it — those against as well as those for.
 *
 *   no input           the text is there but almost none of it was typed or pasted: set by a script, or filled by
 *                      something the collector cannot see (autofill, dictation, some phone keyboards — so on a touch
 *                      device it counts far less)
 *   impossible speed   key gaps under 50 ms on average over 30 keys or more (the fastest recorded typists sustain
 *                      about 55 ms), or more than 25 characters a second over the typing span
 *   machine rhythm     key gaps that hardly vary (a coefficient of variation under 0.2; people's run near 0.5–1)
 *   pasted             most of the text arrived by paste (people paste too — from notes, from another answer)
 *   style              polished, connector-heavy generic prose (metrics.polishedTextScore)
 *   same as others     the same or nearly the same text as another respondent's answer to the question
 *   human typing       against: typed key by key, with an uneven rhythm, pauses and corrections
 *
 * HOW THE NUMBER IS MADE. Each sign carries a likelihood ratio — how much more often it is seen when a machine wrote
 * the text than when a person did — and the ratios multiply the prior odds (naive Bayes; the signs are treated as
 * independent, which they are not quite). THE RATIOS ARE STATED ASSUMPTIONS, NOT FITTED: there are recorded automated
 * sessions (fixtures/recorded) but no recordings of people, so how often a person shows each sign — and so the
 * false-alarm rate — is not measured. The number is evidence for a reviewer, never a verdict: the rule that reports
 * it is informational and never removes a response by itself.
 */
import type { DeviceInfo, QuestionTiming } from "./types.js";
import { polishedTextScore, textSimilarity, words, normalizeText } from "./metrics.js";

export interface MachineSign {
  /** a stable name for the sign */
  sign: "no_input" | "impossible_speed" | "machine_rhythm" | "pasted" | "style" | "same_as_others" | "human_typing";
  /** what was seen, in words */
  observed: string;
  /** the likelihood ratio it carries (above 1 for a machine, below 1 for a person) */
  ratio: number;
}

export interface MachineVerdict {
  /** probability the text was not typed by a person, under the stated ratios and prior */
  probability: number;
  prior: number;
  signs: MachineSign[];
  /** what could not be judged, and why (no telemetry, too short, the collector did not measure the keyboard) */
  notJudged: string[];
}

export interface MachineInput {
  text: string;
  /** the question's telemetry; absent when none was recorded */
  timing?: QuestionTiming;
  /** whether the collector measured the keyboard and the clipboard for this response */
  keyboardMeasured: boolean;
  clipboardMeasured: boolean;
  device?: Pick<DeviceInfo, "type" | "touch"> | null;
  /** other respondents' answers to the same question */
  peers?: readonly string[];
  /** prior probability of a machine-written answer (default 0.05) */
  prior?: number;
}

/** the ratios, in one place — the assumptions the probability rests on (see the note above) */
export const MACHINE_RATIOS = {
  noInputDesktop: 50, noInputTouch: 4,
  meanGapUnder15ms: 1000, meanGapUnder30ms: 100, meanGapUnder50ms: 20, over25CharsPerSecond: 30,
  rhythmCvUnder005: 60, rhythmCvUnder01: 20, rhythmCvUnder02: 4,
  pasted: 6,
  styleStrong: 3, styleSome: 1.8,
  identicalToOther: 15, nearlyIdenticalToOther: 8,
  humanTyping: 0.25,
} as const;

/** the shortest text worth judging: under it, every sign is too weak to read */
export const MACHINE_MIN_CHARS = 20;

export function machineAnswer(input: MachineInput): MachineVerdict {
  const prior = Math.min(0.5, Math.max(0.001, input.prior ?? 0.05));
  const text = input.text.trim();
  const len = text.length;
  const signs: MachineSign[] = [];
  const notJudged: string[] = [];
  const R = MACHINE_RATIOS;
  const t = input.timing;
  if (len < MACHINE_MIN_CHARS) return { probability: prior, prior, signs, notJudged: [`the answer is under ${MACHINE_MIN_CHARS} characters`] };

  if (!t) notJudged.push("no telemetry was recorded for this question");
  else if (!input.keyboardMeasured) notJudged.push("the collector did not measure the keyboard for this response");
  else {
    const typed = t.typedChars ?? 0;
    const pasted = input.clipboardMeasured ? t.pasteChars ?? 0 : 0;
    const touch = !!input.device?.touch || input.device?.type === "mobile" || input.device?.type === "tablet";
    /* no input: the text is there, its characters were neither typed nor pasted */
    if (typed + pasted < 0.1 * len) {
      signs.push({ sign: "no_input", observed: `${len} characters arrived with ${typed} typed and ${pasted} pasted${touch ? " (on a touch device, where some keyboards are not seen key by key)" : ""}`, ratio: touch ? R.noInputTouch : R.noInputDesktop });
    }
    if (input.clipboardMeasured && len >= MACHINE_MIN_CHARS && pasted / len >= 0.85) {
      signs.push({ sign: "pasted", observed: `${pasted} of ${len} characters pasted`, ratio: R.pasted });
    }
    const ty = t.typing;
    if (ty && ty.keys >= 30 && ty.gaps >= 20) {
      /* speed: the gaps themselves, and the characters over the time between the first and last change */
      const span = t.firstChangeAt != null && t.lastChangeAt != null ? (t.lastChangeAt - t.firstChangeAt) / 1000 : null;
      const cps = span && span > 0 ? typed / span : null;
      /* the fastest recorded typists sustain about 55 ms a key; a fast typist is near 100 */
      if (ty.meanMs < 50) signs.push({ sign: "impossible_speed", observed: `keys ${Math.round(ty.meanMs * 10) / 10} ms apart on average over ${ty.keys} keys (the fastest typists recorded sustain about 55 ms; a fast typist about 100)`, ratio: ty.meanMs < 15 ? R.meanGapUnder15ms : ty.meanMs < 30 ? R.meanGapUnder30ms : R.meanGapUnder50ms });
      else if (cps != null && cps > 25) signs.push({ sign: "impossible_speed", observed: `${Math.round(cps)} characters a second over ${Math.round(span! * 10) / 10} s`, ratio: R.over25CharsPerSecond });
      /* rhythm: how much the gaps vary */
      const cv = ty.meanMs > 0 ? ty.sdMs / ty.meanMs : null;
      if (cv != null) {
        const r = cv < 0.05 ? R.rhythmCvUnder005 : cv < 0.1 ? R.rhythmCvUnder01 : cv < 0.2 ? R.rhythmCvUnder02 : null;
        if (r) signs.push({ sign: "machine_rhythm", observed: `key gaps vary by ${Math.round(cv * 100)}% of their mean (${Math.round(ty.meanMs)} ± ${Math.round(ty.sdMs * 10) / 10} ms); a person's vary by about half or more`, ratio: r });
        /* against: typed key by key at a person's pace, unevenly, with pauses and corrections */
        else if (cv >= 0.4 && ty.meanMs >= 80 && ty.pauses >= 1 && ty.corrections >= 1 && typed >= 0.8 * len) {
          signs.push({ sign: "human_typing", observed: `typed key by key, gaps ${Math.round(ty.meanMs)} ± ${Math.round(ty.sdMs)} ms, ${ty.pauses} pause${ty.pauses === 1 ? "" : "s"}, ${ty.corrections} correction${ty.corrections === 1 ? "" : "s"}`, ratio: R.humanTyping });
        }
      }
    }
  }

  /* style */
  const polish = polishedTextScore(text);
  if (polish >= 0.8) signs.push({ sign: "style", observed: `polished generic prose (score ${polish.toFixed(2)})`, ratio: R.styleStrong });
  else if (polish >= 0.6) signs.push({ sign: "style", observed: `somewhat polished generic prose (score ${polish.toFixed(2)})`, ratio: R.styleSome });

  /* the same as other respondents */
  if (input.peers?.length && words(text).length >= 8) {
    const mine = normalizeText(text);
    let identical = 0, near = 0, best = 0;
    for (const p of input.peers) {
      if (!p || words(p).length < 8) continue;
      if (normalizeText(p) === mine) { identical++; continue; }
      const s = textSimilarity(text, p);
      if (s >= 0.9) { near++; best = Math.max(best, s); }
    }
    if (identical) signs.push({ sign: "same_as_others", observed: `identical to ${identical} other respondent${identical === 1 ? "" : "s"}' answer${identical === 1 ? "" : "s"}`, ratio: R.identicalToOther });
    else if (near) signs.push({ sign: "same_as_others", observed: `${Math.round(best * 100)}% similar to ${near} other respondent${near === 1 ? "" : "s"}' answer${near === 1 ? "" : "s"}`, ratio: R.nearlyIdenticalToOther });
  } else if (!input.peers) notJudged.push("no other respondents' answers to compare with");

  /* naive Bayes on the odds; each kind of sign appears at most once (one speed, one rhythm, one style …) */
  let odds = prior / (1 - prior);
  for (const s of signs) odds *= s.ratio;
  const probability = odds / (1 + odds);
  return { probability: Math.round(probability * 1000) / 1000, prior, signs, notJudged };
}

/** one line for a flag or a review card: the probability, then the signs that moved it */
export function machineSummary(label: string, v: MachineVerdict): string {
  const pct = (p: number) => `${Math.round(p * 100)}%`;
  const why = v.signs.map((s) => `${s.observed}${s.ratio < 1 ? " (against)" : ""}`).join("; ");
  return `${label}: ${pct(v.probability)} likely not typed by a person${why ? ` — ${why}` : ""}`;
}
