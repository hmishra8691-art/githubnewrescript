"use client";
import React from "react";
import {
  passageTokens, highlightTagsOf, highlightUnitOf, highlightNotesOf, highlightNoneLabelOf, highlightMarksOf,
  marksFromWords, wordsFromMarks, markText, MAX_NOTE_LENGTH, type HighlightAnswer,
} from "@rescript/engine";
import type { QRProps } from "../QuestionRenderer";
import { registerVariantRenderer } from "./registry";

/**
 * TEXT HIGHLIGHTER — the respondent's screen (engine textHighlight.ts holds the answer and its rules).
 *
 * The passage is drawn word by word, each word a control. With tags, the respondent first chooses what a mark
 * means (Like / Dislike / …) and then taps words; without tags a tap simply highlights. Tapping a marked word
 * with the same tag chosen removes the mark; with another tag chosen it re-tags it. In sentence mode a tap takes
 * the whole sentence.
 *
 * HOW IT IS OPERATED
 *   · touch and mouse: a tap toggles one word (or sentence). With a mouse, pressing on a word and dragging across
 *     others marks the run. Dragging is NOT offered on touch, where a drag scrolls the page.
 *   · keyboard: every word is reachable with Tab and toggled with Enter or Space; ← → move between words.
 *   · each word says its state ("oat, highlighted, Like") to a screen reader, and the count is announced.
 *
 * What is stored is word positions, so the same answer is the same words on a phone and on a wide screen.
 */
export function TextHighlighter(p: QRProps) {
  const passage = React.useMemo(() => passageTokens(p.q), [p.q.settings.passage]); // eslint-disable-line react-hooks/exhaustive-deps
  const tags = highlightTagsOf(p.q);
  const unit = highlightUnitOf(p.q);
  const notesMode = highlightNotesOf(p.q);
  const noneLabel = highlightNoneLabelOf(p.q);
  const ro = !!p.q.settings.readOnly;
  const stored = highlightMarksOf(p.q, p.value, passage);
  const words = wordsFromMarks(passage, stored.marks);
  const isNone = !!(p.value && typeof p.value === "object" && (p.value as { none?: unknown }).none === true) && stored.marks.length === 0;
  const [tag, setTag] = React.useState<string>(tags[0]?.code ?? "");
  const active = tags.length ? (tags.some((t) => t.code === tag) ? tag : tags[0].code) : "";
  const noteOf = Object.fromEntries(stored.marks.filter((m) => m.note).map((m) => [m.s, m.note!])) as Record<number, string>;
  const drag = React.useRef<{ from: number; on: boolean } | null>(null);
  const refs = React.useRef<(HTMLSpanElement | null)[]>([]);

  const emit = (next: (string | undefined)[], notes: Record<number, string> = noteOf) => {
    const marks = marksFromWords(passage, next, notes);
    p.onChange(marks.length ? ({ h: passage.hash, marks } satisfies HighlightAnswer) : undefined);
  };
  const span = (i: number): [number, number] => {
    if (unit === "word") return [i, i];
    const s = passage.sentences[passage.tokens[i].sentence];
    return [s.from, s.to];
  };
  /** mark or unmark the unit at word i: same tag again removes it, another tag re-tags it */
  const toggle = (i: number, force?: boolean) => {
    if (ro) return;
    const [a, b] = span(i);
    const on = force ?? !(words[i] !== undefined && words[i] === active);
    const next = [...words];
    for (let k = a; k <= b; k++) next[k] = on ? active : undefined;
    emit(next);
    return on;
  };
  const setNote = (start: number, text: string) => emit(words, { ...noteOf, [start]: text.slice(0, MAX_NOTE_LENGTH) });
  const colorOf = (code: string | undefined) => (code === undefined ? undefined : tags.find((t) => t.code === code)?.color ?? "var(--rs-primary)");
  const labelOf = (code: string | undefined) => (code === undefined ? "" : tags.find((t) => t.code === code)?.label ?? "highlighted");

  if (!passage.tokens.length) return <div className="rs-geo-note" data-testid="rs-hl-empty">There is no text to highlight.</div>;

  return (
    <div className="rs-hl" data-testid="rs-hl" data-unit={unit}>
      {tags.length > 0 && (
        <div className="rs-hl-tags" role="radiogroup" aria-label="What your highlight means">
          {tags.map((t) => (
            <button key={t.code} type="button" role="radio" aria-checked={t.code === active} disabled={ro}
              className={`rs-hl-tag ${t.code === active ? "on" : ""}`} data-testid={`rs-hl-tag-${t.code}`}
              style={{ ["--rs-hl-c" as string]: t.color }} onClick={() => setTag(t.code)}>
              <span className="rs-hl-swatch" aria-hidden="true" />{t.label}
            </button>
          ))}
        </div>
      )}
      <p className={`rs-hl-text ${isNone ? "is-none" : ""}`} data-testid="rs-hl-text" dir="auto"
        onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}>
        {passage.lead}
        {passage.tokens.map((t) => {
          const mine = words[t.i];
          const marked = mine !== undefined;
          return (
            <React.Fragment key={t.i}>
              <span
                ref={(el) => { refs.current[t.i] = el; }}
                role="button" tabIndex={ro ? -1 : 0} aria-pressed={marked}
                aria-label={marked ? `${t.text}, highlighted${tags.length ? `, ${labelOf(mine)}` : ""}` : t.text}
                className={`rs-hl-w ${marked ? "on" : ""}`} data-testid="rs-hl-word" data-i={t.i} data-tag={mine ?? undefined}
                style={marked ? { ["--rs-hl-c" as string]: colorOf(mine) } : undefined}
                onPointerDown={(e) => {
                  if (ro) return;
                  /* a mouse press starts a run; a finger only taps, so the page can still be scrolled by dragging */
                  if (e.pointerType === "mouse" && e.button === 0) { e.preventDefault(); const on = toggle(t.i); drag.current = { from: t.i, on: !!on }; }
                }}
                onPointerEnter={() => { const d = drag.current; if (d && d.from !== t.i && !ro) toggle(t.i, d.on); }}
                onClick={(e) => {
                  /* the mouse already acted on press; touch, pen and assistive clicks act here */
                  if ((e.nativeEvent as PointerEvent).pointerType === "mouse") return;
                  toggle(t.i);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(t.i); }
                  else if (e.key === "ArrowRight") { e.preventDefault(); refs.current[Math.min(passage.tokens.length - 1, t.i + 1)]?.focus(); }
                  else if (e.key === "ArrowLeft") { e.preventDefault(); refs.current[Math.max(0, t.i - 1)]?.focus(); }
                }}>
                {t.text}
              </span>
              {t.gap}
            </React.Fragment>
          );
        })}
      </p>
      <div className="rs-hl-foot">
        <span className="rs-geo-note" role="status" aria-live="polite" data-testid="rs-hl-count">
          {isNone ? "" : stored.marks.length ? `${stored.marks.length} highlight${stored.marks.length === 1 ? "" : "s"}` : unit === "sentence" ? "Tap a sentence to highlight it." : "Tap a word to highlight it."}
        </span>
        {stored.marks.length > 0 && !ro && <button type="button" className="rs-btn-mini" data-testid="rs-hl-clear" onClick={() => p.onChange(undefined)}>Clear all</button>}
      </div>
      {notesMode !== "off" && stored.marks.length > 0 && (
        <ul className="rs-hl-notes" data-testid="rs-hl-notes">
          {stored.marks.map((m) => (
            <li key={m.s}>
              <span className="rs-hl-quote" style={{ ["--rs-hl-c" as string]: colorOf(m.tag ?? "") }}>“{markText(passage, m)}”{m.tag ? ` · ${labelOf(m.tag)}` : ""}</span>
              <input className="rs-input" type="text" value={m.note ?? ""} maxLength={MAX_NOTE_LENGTH} disabled={ro} data-testid="rs-hl-note"
                aria-label={`Your comment on “${markText(passage, m)}”`}
                placeholder={notesMode === "required" ? "Why? (required)" : "Why? (optional)"}
                onChange={(e) => setNote(m.s, e.target.value)} />
            </li>
          ))}
        </ul>
      )}
      {noneLabel && (
        <label className="rs-hl-none">
          <input type="checkbox" checked={isNone} disabled={ro} data-testid="rs-hl-none"
            onChange={(e) => p.onChange(e.target.checked ? ({ h: passage.hash, marks: [], none: true } satisfies HighlightAnswer) : undefined)} />
          <span>{noneLabel}</span>
        </label>
      )}
    </div>
  );
}

registerVariantRenderer("texthighlight", TextHighlighter);
registerVariantRenderer("base:text_highlight", TextHighlighter);
