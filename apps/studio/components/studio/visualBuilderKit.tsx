"use client";
import React from "react";
import type { StepInput, VisualQuestion, VisualStep } from "@rescript/engine";
import { emptyPrefs, parsePrefs, prefsKey, type VisualPrefs } from "@/lib/visual/prefs";

/**
 * SHARED BY THE TWO VISUAL BUILDERS (quotas and list fills), 2026-12-23:
 *   usePointerDrag   drag with a mouse, a pen or a finger
 *   StepPicker       "what about this question's answer?": options, a range, or text
 *   useVisualPrefs   what this browser remembers (lib/visual/prefs.ts)
 */

/* ------------------------------------------------------------ dragging */

/**
 * Drag by pointer events, so the same code serves a mouse and a finger. (The browser's own drag-and-drop does not
 * start from a touch on most phones and tablets, which is why it is not used.)
 *
 * A drag starts once the pointer has moved a little, so a tap or a click on the same element still works. With a
 * finger it starts only from the grip (`.drag-grip`, which has `touch-action: none`), so the rest of the card can
 * still be used to scroll the page. While dragging, the element under the pointer that matches `accepts(payload)`
 * gets the class `over` (or `over-after` in its lower half when `halves` is set); letting go there calls `onDrop`.
 * Escape, or letting go anywhere else, cancels.
 */
export interface DropInfo { el: HTMLElement; after: boolean }
export function usePointerDrag<T>(o: { accepts: (payload: T) => string; onDrop: (payload: T, drop: DropInfo) => void; halves?: (payload: T) => boolean; root?: React.RefObject<HTMLElement | null> }) {
  const live = React.useRef(o);
  live.current = o;
  const [dragging, setDragging] = React.useState<T | null>(null);
  const stop = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => stop.current?.(), []);

  const begin = (payload: T, label: string) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const from = e.target as HTMLElement;
    const grip = from.closest(".drag-grip");
    if (e.pointerType !== "mouse" && !grip) return;
    if (!grip && from.closest("button, input, select, textarea, a, label, summary")) return;
    const x0 = e.clientX, y0 = e.clientY, id = e.pointerId;
    let ghost: HTMLDivElement | null = null, over: HTMLElement | null = null, after = false, active = false;
    const clear = () => { over?.classList.remove("over", "over-after"); over = null; };
    const find = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y) as HTMLElement | null;
      const el = hit?.closest<HTMLElement>(live.current.accepts(payload)) ?? null;
      const root = live.current.root?.current;
      return el && (!root || root.contains(el)) ? el : null;
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (!active) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        active = true;
        ghost = document.createElement("div");
        ghost.className = "drag-ghost"; ghost.textContent = label;
        document.body.appendChild(ghost);
        document.body.classList.add("dragging-now");
        setDragging(payload);
      }
      ev.preventDefault();
      ghost!.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 12}px)`;
      /* near the top or bottom edge, scroll, so a long list can be dragged across */
      const edge = 56, vh = window.innerHeight;
      const dy = ev.clientY < edge ? -14 : ev.clientY > vh - edge ? 14 : 0;
      if (dy) { const sc = scrollerOf(from); if (sc) sc.scrollTop += dy; else window.scrollBy(0, dy); }
      const el = find(ev.clientX, ev.clientY);
      const half = !!el && !!live.current.halves?.(payload) && ev.clientY > el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
      if (el !== over || half !== after) { clear(); over = el; after = half; el?.classList.add(half ? "over-after" : "over"); }
    };
    const finish = (drop: boolean) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", cancel); window.removeEventListener("keydown", key);
      stop.current = null;
      const target = over, wasAfter = after;
      clear(); ghost?.remove(); document.body.classList.remove("dragging-now");
      if (active) {
        setDragging(null);
        /* the click that follows a mouse drag must not press whatever is under the pointer */
        const eat = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
        window.addEventListener("click", eat, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
        if (drop && target) live.current.onDrop(payload, { el: target, after: wasAfter });
      }
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === id) finish(true); };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === id) finish(false); };
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") finish(false); };
    window.addEventListener("pointermove", move, { passive: false }); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", cancel); window.addEventListener("keydown", key);
    stop.current = () => finish(false);
  };
  return { dragging, handle: (payload: T, label: string) => ({ onPointerDown: begin(payload, label) }) };
}
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p && p !== document.body; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 4 && !p.classList.contains("qv-qlist")) return p;
  }
  return null;
}
export const Grip = ({ label }: { label: string }) => <span className="drag-grip" role="img" aria-label={label} title={label}>⋮⋮</span>;

/* ------------------------------------------------------------ what this browser remembers */

export function useVisualPrefs(scope: "quota" | "listfill", surveyId: string) {
  const key = prefsKey(scope, surveyId);
  const [prefs, setPrefs] = React.useState<VisualPrefs>(emptyPrefs);
  const [loaded, setLoaded] = React.useState(false);
  React.useEffect(() => {
    let raw: string | null = null;
    try { raw = window.localStorage.getItem(key); } catch { /* storage switched off: nothing is remembered, everything still works */ }
    setPrefs(parsePrefs(raw)); setLoaded(true);
  }, [key]);
  const change = React.useCallback((f: (p: VisualPrefs) => VisualPrefs) => setPrefs((p) => {
    const next = f(p);
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* as above */ }
    return next;
  }), [key]);
  return { prefs, change, loaded };
}

/* ------------------------------------------------------------ the picker */

type Mode = "any" | "none" | "all";
interface Row { min: string; max: string; op: "contains" | "eq"; value: string }
const blank = (): Row => ({ min: "", max: "", op: "contains", value: "" });

/**
 * Asks what should be said about one question's answer and hands back one input per cell (or exactly one, with
 * `single`). It validates nothing itself: the engine does, and its refusal is shown by the caller.
 */
export function StepPicker({ question, title, single, current, taken, applyLabel, note, onApply, onCancel }: {
  question: VisualQuestion; title: string;
  /** one sentence only (changing a step, or an item's "only when") rather than one or more new cells */
  single: boolean;
  current?: VisualStep; taken?: Set<string>;
  applyLabel: (n: number) => string;
  note?: string;
  onApply: (inputs: StepInput[]) => void; onCancel: () => void;
}) {
  const choice = question.kind === "single" || question.kind === "multi";
  const [ticked, setTicked] = React.useState<string[]>(() => current?.codes.length ? current.codes : single ? [] : question.options.map((o) => o.code).filter((c) => !taken?.has(c)));
  const [mode, setMode] = React.useState<Mode>(current?.mode ?? "any");
  const [combine, setCombine] = React.useState(single);
  const [rows, setRows] = React.useState<Row[]>(() => [{ ...blank(), ...(current?.range ? { min: current.range.min ?? "", max: current.range.max ?? "" } : {}), ...(current?.text ? { op: current.text.op, value: current.text.value } : {}) }]);
  const setRow = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  let inputs: StepInput[];
  if (choice) {
    const order = question.options.map((o) => o.code).filter((c) => ticked.includes(c));
    const one = combine || single || mode !== "any";
    inputs = !order.length ? [] : one ? [mode === "any" ? order : { codes: order, mode }] : order.map((c) => [c]);
  } else if (question.kind === "text") {
    inputs = rows.filter((r) => r.value.trim()).map((r) => ({ text: { op: r.op, value: r.value } }));
  } else {
    inputs = rows.filter((r) => r.min.trim() || r.max.trim()).map((r) => ({ range: { ...(r.min.trim() ? { min: r.min.trim() } : {}), ...(r.max.trim() ? { max: r.max.trim() } : {}) } }));
  }
  const inputType = question.kind === "date" ? "date" : "number";

  return (
    <div className="qv-picker" data-testid="qv-picker" role="group" aria-label={title}>
      <div className="qv-picker-title"><strong>{title}</strong><span className="muted">{question.text}</span></div>

      {choice && (
        <>
          <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <label className="qv-radio">counts when the answer
              <select className="select" style={{ width: 190 }} data-testid="qv-mode" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                <option value="any">is one of the ticked options</option>
                <option value="none">is none of the ticked options</option>
                {question.kind === "multi" && <option value="all">includes all the ticked options</option>}
              </select>
            </label>
            <button className="btn small" data-testid="qv-all" onClick={() => setTicked(question.options.map((o) => o.code))}>All</button>
            <button className="btn small" data-testid="qv-none" onClick={() => setTicked([])}>None</button>
          </div>
          <div className="qv-picker-opts">
            {question.options.map((o) => (
              <label key={o.code} className={`chip qs-chip-check ${ticked.includes(o.code) ? "on" : ""}`}>
                <input type="checkbox" data-testid={`qv-opt-${o.code}`} checked={ticked.includes(o.code)}
                  onChange={(e) => setTicked((x) => (e.target.checked ? [...x, o.code] : x.filter((c) => c !== o.code)))} /> {o.label}
                {taken?.has(o.code) && <em className="muted"> (already here)</em>}
              </label>
            ))}
          </div>
          {!single && mode === "any" && (
            <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
              <label className="qv-radio"><input type="radio" name={`qv-how-${question.id}`} data-testid="qv-each" checked={!combine} onChange={() => setCombine(false)} /> a cell for each option</label>
              <label className="qv-radio"><input type="radio" name={`qv-how-${question.id}`} data-testid="qv-combine" checked={combine} onChange={() => setCombine(true)} /> one cell for all ticked options</label>
            </div>
          )}
          {mode === "none" && <div className="muted qv-hint" data-testid="qv-hint-none">Also true for someone who was never asked {question.code}: an answer that is not there is not one of these.</div>}
          {question.kind === "multi" && mode === "any" && !combine && !single && ticked.length > 1 && <div className="muted qv-hint">Respondents can choose several of these, so one person can count in more than one cell.</div>}
        </>
      )}

      {!choice && (
        <div className="qv-rows">
          {rows.map((r, i) => (
            <div key={i} className="row qv-range" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }} data-testid="qv-row">
              {question.kind === "text" ? (
                <>
                  <select className="select" style={{ width: 130 }} aria-label="How to compare" data-testid="qv-text-op" value={r.op} onChange={(e) => setRow(i, { op: e.target.value as Row["op"] })}>
                    <option value="contains">contains</option><option value="eq">is exactly</option>
                  </select>
                  <input className="input" style={{ width: 220 }} aria-label="Text" placeholder="text" data-testid="qv-text" value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} />
                </>
              ) : (
                <>
                  <label className="qv-radio">from <input className="input" style={{ width: question.kind === "date" ? 150 : 96 }} type={inputType} inputMode={question.kind === "number" ? "decimal" : undefined} data-testid="qv-min" value={r.min} onChange={(e) => setRow(i, { min: e.target.value })} /></label>
                  <label className="qv-radio">to <input className="input" style={{ width: question.kind === "date" ? 150 : 96 }} type={inputType} inputMode={question.kind === "number" ? "decimal" : undefined} data-testid="qv-max" value={r.max} onChange={(e) => setRow(i, { max: e.target.value })} /></label>
                </>
              )}
              {rows.length > 1 && <button className="btn small danger" aria-label="Remove this line" onClick={() => setRows((x) => x.filter((_, k) => k !== i))}>×</button>}
            </div>
          ))}
          {question.kind !== "text" && <div className="muted qv-hint">Both ends are included. Leave one end empty for “or more” / “or less”.</div>}
          {!single && <button className="btn small" data-testid="qv-add-row" onClick={() => setRows((x) => [...x, blank()])}>+ another {question.kind === "text" ? "text" : "range"} (another cell)</button>}
        </div>
      )}

      {note && <div className="muted qv-hint">{note}</div>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn small primary" data-testid="qv-apply" disabled={!inputs.length} onClick={() => onApply(inputs)}>{applyLabel(inputs.length)}</button>
        <button className="btn small" data-testid="qv-cancel" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
