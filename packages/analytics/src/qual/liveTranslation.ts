import type { QualSegment, QualState } from "./types.js";
import { themeFrequency, type QualFrequencyTable } from "./analysis.js";
import { redactText, type RedactOptions } from "./redact.js";
import { hashText, numbersIn } from "./evidence.js";

/**
 * LIVE TRANSLATION (Level 5 roadmap Q11, Phase 3 — 2026-12-02): captions for observers in their own language, and
 * analysis across languages.
 *
 * CAPTIONS. An observer watching a live interview in a language they do not read chooses theirs. Each turn of the
 * live transcript is then shown with a translation under it. This module decides WHAT is sent and WHAT is shown;
 * the translating itself is the Studio's existing translation route (cache first, the project's provider, metered):
 *
 *   captionQueue    the turns not yet translated into that language, oldest first, within a batch size. Text is
 *                   REDACTED before it leaves (e-mails, phone numbers, the project's names list), because a
 *                   participant's words go to a translation provider. A turn in the observer's language is not sent.
 *   checkCaption    a translation is shown only if it is one: not empty, not many times longer than what was said,
 *                   and carrying the same numbers. A caption that fails is not shown as if it were fine: the
 *                   original stays and the line says the translation needs checking.
 *   captionLines    the turns with their captions and a state each (translated / waiting / same language / check)
 *
 * The ORIGINAL IS ALWAYS SHOWN. A caption is a reading aid for an observer, never the record: coding, quotes and
 * reports use the participant's own words.
 *
 * ACROSS LANGUAGES. Coding is done on each transcript in its own language, so a theme already spans languages.
 * `themesByLanguage` sets the themes beside each language's sources; `glossQueue` lists the quotes that are not in
 * the reader's language so they can be given a gloss, kept beside the quote and labelled as a translation.
 * Pure.
 */
export interface LiveTurn { id: string; speaker: string; text: string; at?: number | string | null; language?: string | null }
export type CaptionState = "translated" | "waiting" | "same_language" | "check";
export interface CaptionLine { id: string; speaker: string; at?: number | string | null; original: string; caption: string | null; state: CaptionState; note?: string }
export interface CaptionItem { key: string; text: string; kind: string }

const lang2 = (l: string | null | undefined) => (l ?? "").trim().toLowerCase().slice(0, 2);
export const sameLanguage = (a: string | null | undefined, b: string | null | undefined) => !!lang2(a) && lang2(a) === lang2(b);
/** the key a caption is kept under: the turn, its words and the language. An edited turn gets a new key. */
export const captionKey = (turn: Pick<LiveTurn, "id" | "text">, target: string) => `${lang2(target)}:${turn.id}:${hashText(turn.text)}`;

export interface CaptionOptions { target: string; source?: string | null; redact?: RedactOptions; maxItems?: number; maxChars?: number }

export function captionQueue(turns: readonly LiveTurn[], have: Readonly<Record<string, string>>, opts: CaptionOptions): { items: CaptionItem[]; remaining: number; redacted: number } {
  const maxItems = Math.max(1, Math.min(50, opts.maxItems ?? 20)), maxChars = Math.max(200, Math.min(20_000, opts.maxChars ?? 6_000));
  const items: CaptionItem[] = [];
  let chars = 0, remaining = 0, redacted = 0;
  for (const t of turns) {
    const text = t.text.trim();
    if (!text || sameLanguage(t.language ?? opts.source, opts.target)) continue;
    const key = captionKey(t, opts.target);
    if (key in have) continue;
    if (items.length >= maxItems || chars + text.length > maxChars) { remaining++; continue; }
    const r = redactText(text.slice(0, 4000), opts.redact ?? {});
    if (r.text !== text) redacted++;
    items.push({ key, text: r.text, kind: "interview transcript turn" });
    chars += text.length;
  }
  return { items, remaining, redacted };
}

/** is this a usable translation of that turn? The reason is said when it is not. */
export function checkCaption(original: string, translated: string | null | undefined): { ok: true; text: string } | { ok: false; why: string } {
  const text = (translated ?? "").replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, why: "no translation came back" };
  const o = original.replace(/\s+/g, " ").trim();
  if (text.length > Math.max(80, o.length * 4)) return { ok: false, why: "the translation is far longer than what was said" };
  const want = numbersIn(o).map((n) => n.replace(/[.,]/g, "")).sort(), got = numbersIn(text).map((n) => n.replace(/[.,]/g, "")).sort();
  /* digits must carry over; a number written out in words on one side only is not checked */
  if (want.some((n) => /^\d+$/.test(n) && !got.includes(n)) || got.some((n) => /^\d+$/.test(n) && !want.includes(n))) return { ok: false, why: "the numbers in the translation differ from what was said" };
  return { ok: true, text };
}

export function captionLines(turns: readonly LiveTurn[], have: Readonly<Record<string, string>>, opts: Pick<CaptionOptions, "target" | "source" | "redact">): CaptionLine[] {
  return turns.filter((t) => t.text.trim()).map((t) => {
    const base = { id: t.id, speaker: t.speaker, at: t.at ?? null, original: t.text };
    if (sameLanguage(t.language ?? opts.source, opts.target)) return { ...base, caption: null, state: "same_language" as const };
    const key = captionKey(t, opts.target);
    if (!(key in have)) return { ...base, caption: null, state: "waiting" as const };
    /* the caption was made from the redacted text; it is checked against the same */
    const c = checkCaption(redactText(t.text.trim().slice(0, 4000), opts.redact ?? {}).text, have[key]);
    return c.ok ? { ...base, caption: c.text, state: "translated" as const } : { ...base, caption: null, state: "check" as const, note: c.why };
  });
}

export const CAPTION_NOTE = "Captions are machine translations to help you follow along. The record is what the participant said, in their own words; coding and quotes use that.";

/* ------------------------------------------------------------ across languages */

export interface LanguageThemes { table: QualFrequencyTable; languages: string[]; note: string }
/** the theme table with one column per source language. Null when the coded sources are in one language (or none is known). */
export function themesByLanguage(state: QualState, segments: readonly QualSegment[], languageOf: (sourceId: string) => string | null | undefined): LanguageThemes | null {
  const table = themeFrequency(state, segments, { level: "theme", groupOf: (s) => lang2(languageOf(s.sourceId)) || undefined });
  const languages = table.groups.filter(Boolean);
  if (languages.length < 2) return null;
  return { table, languages, note: "Each column is the sources in one language. Coding was done on each transcript in its own language, so a difference between columns can be a difference between the people, the moderators or the wording of the guide in each language, and not only between markets." };
}

export interface GlossQuote { excerptId: string; quote: string; language: string | null }
/** the quotes that need a gloss for a reader of `target`: those in another language and not glossed yet */
export function glossQueue(quotes: readonly GlossQuote[], have: Readonly<Record<string, string>>, opts: CaptionOptions): { items: CaptionItem[]; remaining: number } {
  const q = captionQueue(quotes.map((x) => ({ id: x.excerptId, speaker: "", text: x.quote, language: x.language })), have, opts);
  return { items: q.items.map((i) => ({ ...i, kind: "interview quote" })), remaining: q.remaining };
}
/** the gloss to show under a quote, or null (same language, not translated yet, or a translation that failed its check) */
export function glossOf(quote: GlossQuote, have: Readonly<Record<string, string>>, target: string): string | null {
  if (sameLanguage(quote.language, target)) return null;
  const c = checkCaption(quote.quote, have[captionKey({ id: quote.excerptId, text: quote.quote }, target)]);
  return c.ok ? c.text : null;
}
