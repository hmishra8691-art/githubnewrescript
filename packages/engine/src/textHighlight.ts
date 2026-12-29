import type { Question } from "@rescript/schema";

/**
 * TEXT HIGHLIGHTER (December 2026 audit, P0) — the one answer shape, read by the respondent's screen, the
 * validator, the data file, the quality rules and the analysis alike.
 *
 * The researcher gives a passage (a concept, a claim, ad copy). The respondent marks the words or sentences that
 * stand out, optionally with a tag (like / dislike / unclear, or the researcher's own) and a comment. One type
 * covers what other tools sell as five (highlighter, tagging, annotation, clickable text, sentiment selection):
 * they differ in three settings — the unit, the tags, whether a comment is asked for — not in what is stored.
 *
 * THE ANSWER:   { h: <hash of the passage>, marks: [{ s, e, tag?, note? }], none? }
 *
 * `none: true` is the respondent saying "nothing stands out". It is what separates somebody who read the passage
 * and marked nothing from somebody who skipped the question: the first is in the base of every percentage, the
 * second is not. An answer with no marks and no `none` is no answer.
 *
 * `s` and `e` are WORD positions in the passage, first and last, counted by `passageTokens` — never character
 * offsets and never pixels, so a mark means the same words on every screen. `h` is the hash of the passage the
 * respondent saw: if the passage is edited after fieldwork began, answers given against the earlier text are
 * recognised and left out of the word-level results, instead of silently shifting onto different words.
 */

export interface PassageToken { i: number; text: string; /** the text between this word and the next (spaces, punctuation), kept so the passage can be re-drawn exactly */ gap: string; sentence: number }
export interface Passage { tokens: PassageToken[]; /** text before the first word */ lead: string; sentences: { index: number; from: number; to: number; text: string }[]; hash: string }
export interface HighlightMark { s: number; e: number; tag?: string; note?: string }
export interface HighlightAnswer { h: string; marks: HighlightMark[]; /** the respondent said nothing stands out — an answer, and what puts them in the base with no marks */ none?: boolean }
export interface HighlightTag { code: string; label: string; /** +1 liked, −1 disliked, 0 neither — what "net" is computed from */ valence: number; color: string }

export const MAX_HIGHLIGHT_MARKS = 200;
export const MAX_PASSAGE_WORDS = 1500;
export const MAX_NOTE_LENGTH = 500;
export const MAX_HIGHLIGHT_SENTENCES = 60;

const stripMarkup = (s: string) => s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6])>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** FNV-1a, 32 bit, as 8 hex characters — enough to tell one passage from an edited one */
export function passageHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** the passage as plain text: markup removed, line ends kept, runs of spaces collapsed */
export function passageText(q: Pick<Question, "settings">): string {
  const raw = (q.settings as { passage?: unknown }).passage;
  return typeof raw === "string" ? stripMarkup(raw).replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim() : "";
}

/* a full stop needs a space after it (so "3.5" and "e.g." inside a line do not split); the wide stops of CJK text end a sentence by themselves */
const SENTENCE_END = /[.!?…]["'”’)\]]*\s|[。！？]|\n/;
/* a word: a run of letters, digits and marks, with inner apostrophes and hyphens; each CJK / Thai character is its own word where no segmenter is available */
const WORD = /[\p{L}\p{N}\p{M}]+(?:['’\-][\p{L}\p{N}\p{M}]+)*/gu;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

function wordSpans(text: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string; index: number; isWordLike?: boolean }> } }).Segmenter;
  for (const m of text.matchAll(WORD)) {
    const from = m.index!, word = m[0];
    if (!UNSPACED.test(word)) { out.push({ from, to: from + word.length }); continue; }
    /* a run without spaces between words: the platform's segmenter where there is one, else one character each */
    if (Seg) { for (const s of new Seg(undefined, { granularity: "word" }).segment(word)) if (s.isWordLike !== false && s.segment.trim()) out.push({ from: from + s.index, to: from + s.index + s.segment.length }); }
    else for (let k = 0; k < word.length; k++) out.push({ from: from + k, to: from + k + 1 });
  }
  return out;
}

/** the passage cut into words and sentences — the same cut everywhere, which is what makes a stored position mean something */
export function passageTokens(q: Pick<Question, "settings">): Passage {
  const text = passageText(q);
  const spans = wordSpans(text).slice(0, MAX_PASSAGE_WORDS);
  const tokens: PassageToken[] = [];
  let sentence = 0;
  spans.forEach((sp, i) => {
    const next = spans[i + 1];
    const gap = text.slice(sp.to, next ? next.from : text.length);
    tokens.push({ i, text: text.slice(sp.from, sp.to), gap, sentence });
    if (next && SENTENCE_END.test(gap)) sentence++;
  });
  const sentences: Passage["sentences"] = [];
  for (const t of tokens) {
    const s = sentences[t.sentence];
    if (!s) sentences[t.sentence] = { index: t.sentence, from: t.i, to: t.i, text: "" };
    else s.to = t.i;
  }
  for (const s of sentences) s.text = tokens.slice(s.from, s.to + 1).map((t, k, a) => t.text + (k < a.length - 1 ? t.gap : "")).join("").replace(/\s+/g, " ").trim();
  return { tokens, lead: spans.length ? text.slice(0, spans[0].from) : text, sentences, hash: passageHash(text) };
}

const DEFAULT_COLORS = ["#16a34a", "#dc2626", "#d97706", "#2563eb", "#7c3aed", "#0891b2", "#be185d", "#4d7c0f"];

/** the question's tags (its options); none means a plain highlight with no tag */
export function highlightTagsOf(q: Pick<Question, "options">): HighlightTag[] {
  return (q.options ?? []).slice(0, 8).map((o, i) => {
    const meta = (o.meta ?? {}) as { valence?: unknown; color?: unknown };
    const v = Number(meta.valence);
    return { code: String(o.code), label: String(o.label ?? "").replace(/<[^>]+>/g, "").trim() || String(o.code), valence: v > 0 ? 1 : v < 0 ? -1 : 0, color: typeof meta.color === "string" && /^#[0-9a-f]{6}$/i.test(meta.color) ? meta.color : DEFAULT_COLORS[i % DEFAULT_COLORS.length] };
  });
}

export type HighlightUnit = "word" | "sentence";
export const highlightUnitOf = (q: Pick<Question, "settings">): HighlightUnit => ((q.settings as { highlightUnit?: unknown }).highlightUnit === "sentence" ? "sentence" : "word");
export type HighlightNotes = "off" | "optional" | "required";
/** the label of the "nothing stands out" choice; "" = the choice is not offered */
export const highlightNoneLabelOf = (q: Pick<Question, "settings">): string => { const v = (q.settings as { highlightNone?: unknown }).highlightNone; return v === false ? "" : typeof v === "string" && v.trim() ? v.trim() : "Nothing stands out"; };
export const highlightNotesOf = (q: Pick<Question, "settings">): HighlightNotes => { const v = (q.settings as { highlightNotes?: unknown }).highlightNotes; return v === "optional" || v === "required" ? v : "off"; };

/**
 * The marks of a stored answer that are real: inside the passage, tagged with a tag the question has (when it has
 * tags), in reading order, not overlapping (a later mark gives way to an earlier one), notes cut to length.
 * `stale` = the answer was given against a different passage; its marks are returned empty, never re-mapped.
 */
export function highlightMarksOf(q: Pick<Question, "settings" | "options">, value: unknown, passage: Passage = passageTokens(q)): { marks: HighlightMark[]; stale: boolean; answered: boolean } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { marks: [], stale: false, answered: false };
  const v = value as { h?: unknown; marks?: unknown; none?: unknown };
  if (!Array.isArray(v.marks)) return { marks: [], stale: false, answered: false };
  if (!v.marks.length && v.none !== true) return { marks: [], stale: false, answered: false };
  if (typeof v.h === "string" && v.h !== passage.hash) return { marks: [], stale: true, answered: true };
  const tags = highlightTagsOf(q), n = passage.tokens.length;
  const ok: HighlightMark[] = [];
  for (const m of v.marks as Record<string, unknown>[]) {
    const s = Number(m?.s), e = Number(m?.e);
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e < s || e >= n) continue;
    const tag = m?.tag == null || m.tag === "" ? undefined : String(m.tag);
    if (tags.length ? !tags.some((t) => t.code === tag) : tag !== undefined) continue;
    const note = typeof m?.note === "string" && m.note.trim() ? m.note.trim().slice(0, MAX_NOTE_LENGTH) : undefined;
    ok.push({ s, e, ...(tag ? { tag } : {}), ...(note ? { note } : {}) });
  }
  ok.sort((a, b) => a.s - b.s || a.e - b.e);
  const out: HighlightMark[] = [];
  for (const m of ok) { if (out.length && m.s <= out[out.length - 1].e) continue; out.push(m); if (out.length >= MAX_HIGHLIGHT_MARKS) break; }
  /* marks that were all unusable leave nothing to count: not an answer, unless "nothing stands out" was said */
  return { marks: out, stale: false, answered: out.length > 0 || v.none === true };
}

/** the words of a mark, as they stand in the passage */
export function markText(passage: Passage, m: Pick<HighlightMark, "s" | "e">): string {
  return passage.tokens.slice(m.s, m.e + 1).map((t, k, a) => t.text + (k < a.length - 1 ? t.gap : "")).join("").replace(/\s+/g, " ").trim();
}

/**
 * Per-word state → marks. The respondent's screen keeps which tag each word carries ("" = highlighted, no tag;
 * undefined = not highlighted); neighbouring words with the same tag in the same sentence are one mark. A note
 * follows the mark that still starts where it started.
 */
export function marksFromWords(passage: Passage, tagOf: ReadonlyArray<string | undefined>, notes: Readonly<Record<number, string>> = {}): HighlightMark[] {
  const out: HighlightMark[] = [];
  let cur: HighlightMark | null = null;
  for (const t of passage.tokens) {
    const tag = tagOf[t.i];
    if (tag === undefined) { cur = null; continue; }
    if (cur && (cur.tag ?? "") === tag && passage.tokens[cur.e].sentence === t.sentence && cur.e === t.i - 1) { cur.e = t.i; continue; }
    cur = { s: t.i, e: t.i, ...(tag ? { tag } : {}) };
    out.push(cur);
  }
  for (const m of out) { const note = notes[m.s]; if (typeof note === "string" && note.trim()) m.note = note.trim().slice(0, MAX_NOTE_LENGTH); }
  return out.slice(0, MAX_HIGHLIGHT_MARKS);
}

/** marks → per-word state, the inverse, for re-drawing a stored answer */
export function wordsFromMarks(passage: Passage, marks: readonly HighlightMark[]): (string | undefined)[] {
  const out: (string | undefined)[] = new Array(passage.tokens.length).fill(undefined);
  for (const m of marks) for (let i = m.s; i <= m.e && i < out.length; i++) out[i] = m.tag ?? "";
  return out;
}

/** the columns one answer writes to the data file */
export function highlightColumns(q: Pick<Question, "settings" | "options">, varName: string, value: unknown): Record<string, number | string> {
  const passage = passageTokens(q);
  const { marks, stale, answered } = highlightMarksOf(q, value, passage);
  if (!answered) return {};
  const out: Record<string, number | string> = {};
  out[`${varName}_N`] = marks.length;
  out[`${varName}_WORDS`] = marks.reduce((t, m) => t + (m.e - m.s + 1), 0);
  out[`${varName}_TEXT`] = marks.map((m) => markText(passage, m)).join(" | ");
  out[`${varName}_NOTES`] = marks.filter((m) => m.note).map((m) => `${markText(passage, m)}: ${m.note}`).join(" | ");
  out[`${varName}_JSON`] = marks.length ? JSON.stringify(marks) : "";
  out[`${varName}_STALE`] = stale ? 1 : 0;
  for (const t of highlightTagsOf(q)) out[`${varName}_${t.code}_N`] = marks.filter((m) => m.tag === t.code).length;
  if (!stale) for (const s of passage.sentences.slice(0, MAX_HIGHLIGHT_SENTENCES)) out[`${varName}_S${s.index + 1}`] = marks.some((m) => m.s <= s.to && m.e >= s.from) ? 1 : 0;
  return out;
}

/** what is wrong with the question as set up, in words for the person programming it */
export function lintHighlighter(q: Pick<Question, "settings" | "options" | "code">): string[] {
  const out: string[] = [];
  const p = passageTokens(q);
  if (!p.tokens.length) out.push(`${q.code}: a text highlighter needs the passage to highlight`);
  const raw = passageText(q);
  if (wordSpans(raw).length > MAX_PASSAGE_WORDS) out.push(`${q.code}: only the first ${MAX_PASSAGE_WORDS} words of the passage can be highlighted`);
  if ((q.options ?? []).length > 8) out.push(`${q.code}: only the first 8 tags are used`);
  const codes = (q.options ?? []).map((o) => String(o.code));
  if (codes.some((c) => !/^[A-Za-z0-9_]{1,24}$/.test(c))) out.push(`${q.code}: a tag's code is letters, digits or _ — it becomes part of a variable name`);
  return out;
}
