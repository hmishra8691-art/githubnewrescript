import type { Question } from "@rescript/schema";

/**
 * CONTINUOUS DIAL RATING on a video (December 2026 audit, P2) — the third mode of Video Hotspot / Annotation.
 *
 * The respondent moves a 0–100 dial while the clip plays; its position is recorded once per step of video time
 * (settings.dialStepSeconds, default 1 s). A sample sits in the same answer list a reaction does — {t, d, v?} —
 * and is told apart by `d`. One sample per step and clip: watching a moment again replaces what was recorded for
 * it, so the trace is what the respondent last felt about each second, not a pile of passes.
 */
export interface DialSample { t: number; d: number; v: number }

export const DIAL_MIN = 0, DIAL_MAX = 100, DIAL_START = 50;
/** No clip records more samples than this: 2 hours at one per second. */
export const MAX_DIAL_SAMPLES = 7200;

export const isDialQuestion = (q: Pick<Question, "type" | "settings">) =>
  q.type === "media_timeline" && (q.settings as { timelineMode?: string }).timelineMode === "dial";

export function dialStepOf(q: Pick<Question, "settings">): number {
  const s = Number((q.settings as { dialStepSeconds?: number }).dialStepSeconds);
  return Number.isFinite(s) && s >= 0.5 && s <= 10 ? s : 1;
}

const isDial = (m: unknown): m is { t: unknown; d: unknown; v?: unknown } => !!m && typeof m === "object" && (m as { d?: unknown }).d != null;

/** The dial samples of one answer — the stored list, or its JSON text from a data file — in clip and time order. */
export function dialSamplesOf(value: unknown): DialSample[] {
  let raw: unknown = value;
  if (typeof raw === "string") { if (!raw.trim()) return []; try { raw = JSON.parse(raw); } catch { return []; } }
  if (!Array.isArray(raw)) return [];
  const out: DialSample[] = [];
  for (const m of raw) {
    if (!isDial(m)) continue;
    const t = Number(m.t), d = Number(m.d), v = Number(m.v ?? 0);
    if (!Number.isFinite(t) || t < 0 || !Number.isFinite(d)) continue;
    out.push({ t, d: Math.min(DIAL_MAX, Math.max(DIAL_MIN, Math.round(d))), v: Number.isFinite(v) && v > 0 ? Math.floor(v) : 0 });
  }
  return out.sort((a, b) => a.v - b.v || a.t - b.t);
}

/** The entries of an answer list that are NOT dial samples — the taps and option reactions. */
export function withoutDialSamples<T>(value: T[]): T[] { return value.filter((m) => !isDial(m)); }

/**
 * Record the dial's position at `time` of clip `clip`: the sample of that step is replaced, any other entry is
 * kept. Returns the new answer list (same shape the question already stores).
 */
export function recordDial(value: unknown, time: number, position: number, clip: number, step: number): unknown[] {
  const list = Array.isArray(value) ? [...value] : [];
  const slot = Math.round(Math.floor(Math.max(0, time) / step) * step * 10) / 10;
  const d = Math.min(DIAL_MAX, Math.max(DIAL_MIN, Math.round(position)));
  const at = list.findIndex((m) => isDial(m) && Number(m.t) === slot && Number(m.v ?? 0) === clip);
  const sample = { t: slot, d, ...(clip > 0 ? { v: clip } : {}) };
  if (at >= 0) { list[at] = sample; return list; }
  if (list.filter(isDial).length >= MAX_DIAL_SAMPLES) return list;
  list.push(sample);
  return list;
}

export interface DialSummary { n: number; mean: number | null; min: number | null; max: number | null; moves: number; seconds: number }

/** What one respondent's trace amounts to: samples, mean, range, how often the dial changed, and seconds covered. */
export function dialSummary(samples: DialSample[], step = 1): DialSummary {
  if (!samples.length) return { n: 0, mean: null, min: null, max: null, moves: 0, seconds: 0 };
  let sum = 0, min = Infinity, max = -Infinity, moves = 0;
  samples.forEach((s, i) => {
    sum += s.d; if (s.d < min) min = s.d; if (s.d > max) max = s.d;
    if (i > 0 && samples[i - 1].v === s.v && samples[i - 1].d !== s.d) moves++;
  });
  return { n: samples.length, mean: Math.round((sum / samples.length) * 10) / 10, min, max, moves, seconds: Math.round(samples.length * step * 10) / 10 };
}

/** The columns a dial question adds beside the reaction columns (flatten.ts and variables.ts name the same ones). */
export function dialColumns(q: Pick<Question, "settings">, varName: string, value: unknown): Record<string, number | string> {
  const s = dialSummary(dialSamplesOf(value), dialStepOf(q));
  return {
    [`${varName}_DIAL_N`]: s.n,
    [`${varName}_DIAL_MEAN`]: s.mean ?? "",
    [`${varName}_DIAL_MIN`]: s.min ?? "",
    [`${varName}_DIAL_MAX`]: s.max ?? "",
    [`${varName}_DIAL_MOVES`]: s.n ? s.moves : "",
  };
}
