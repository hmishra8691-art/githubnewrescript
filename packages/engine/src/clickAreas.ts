import type { Question } from "@rescript/schema";

/**
 * AREAS OF INTEREST on a click question (Image Hotspot) — December 2026 audit, P0.
 *
 * A click question stored where each respondent clicked (x, y as percentages of the image) and nothing could read
 * it: analytics classed the question "complex" and skipped it. An AREA is a named rectangle the researcher draws on
 * the image (`settings.areas`, the same percentage units the clicks are stored in, so both survive any screen
 * size). Areas turn free clicks into ordinary variables:
 *
 *   VAR_A_<code>   1 when the respondent clicked inside the area, else 0
 *   VAR_FIRST      the area of the FIRST click ("outside" when it fell in none)
 *
 * which crosstabs, significance tests, filters and quotas already understand. Areas are a reading of the data, not
 * part of it: they can be drawn, moved or renamed after fieldwork and every result recomputes from the stored
 * clicks.
 *
 * Where areas overlap, a click belongs to the SMALLEST one containing it — a logo inside a header is the logo.
 */

export interface ClickArea { code: string; label: string; x: number; y: number; w: number; h: number }
export interface ClickPoint { x: number; y: number }

export const OUTSIDE_AREA = "outside";
export const MAX_CLICK_AREAS = 30;

const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));

/** the question's usable areas: a code, a size, inside the image; a duplicate code keeps the first */
export function clickAreasOf(q: Pick<Question, "settings">): ClickArea[] {
  const raw = (q.settings as { areas?: unknown }).areas;
  if (!Array.isArray(raw)) return [];
  const out: ClickArea[] = [];
  for (const a of raw as Record<string, unknown>[]) {
    const code = String(a?.code ?? "").trim();
    const x = num(a?.x), y = num(a?.y), w = num(a?.w), h = num(a?.h);
    if (!/^[A-Za-z0-9_]{1,24}$/.test(code) || code.toLowerCase() === OUTSIDE_AREA) continue;
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
    if (out.some((o) => o.code === code)) continue;
    const cx = clamp(x), cy = clamp(y);
    out.push({ code, label: String(a?.label ?? "").trim() || code, x: cx, y: cy, w: clamp(Math.min(w, 100 - cx)), h: clamp(Math.min(h, 100 - cy)) });
    if (out.length >= MAX_CLICK_AREAS) break;
  }
  return out.filter((a) => a.w > 0 && a.h > 0);
}

/** the clicks of one stored answer that are real points on the image; anything else is dropped, never guessed */
export function clickPointsOf(value: unknown): ClickPoint[] {
  if (!Array.isArray(value)) return [];
  const out: ClickPoint[] = [];
  for (const p of value as Record<string, unknown>[]) {
    const x = num(p?.x), y = num(p?.y);
    if (Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 100 && y >= 0 && y <= 100) out.push({ x, y });
  }
  return out;
}

/** the area a point falls in — the smallest containing one — or null */
export function areaOfPoint(areas: readonly ClickArea[], p: ClickPoint): ClickArea | null {
  let best: ClickArea | null = null;
  for (const a of areas) {
    if (p.x < a.x || p.x > a.x + a.w || p.y < a.y || p.y > a.y + a.h) continue;
    if (!best || a.w * a.h < best.w * best.h) best = a;
  }
  return best;
}

/** the derived columns of one answer: a 0/1 per area and the first click's area; {} when there are no areas or no clicks */
export function clickAreaColumns(varName: string, areas: readonly ClickArea[], value: unknown): Record<string, number | string> {
  const pts = clickPointsOf(value);
  if (!areas.length || !pts.length) return {};
  const out: Record<string, number | string> = {};
  for (const a of areas) out[`${varName}_A_${a.code}`] = 0;
  pts.forEach((p, i) => {
    const a = areaOfPoint(areas, p);
    if (a) out[`${varName}_A_${a.code}`] = 1;
    if (i === 0) out[`${varName}_FIRST`] = a ? a.code : OUTSIDE_AREA;
  });
  return out;
}

/** a density grid of clicks: `size` × `size` cells over the image, row 0 at the top */
export function clickGrid(points: readonly ClickPoint[], size = 20): number[][] {
  const n = Math.max(2, Math.min(50, Math.round(size)));
  const grid = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const p of points) {
    const c = Math.min(n - 1, Math.floor((p.x / 100) * n)), r = Math.min(n - 1, Math.floor((p.y / 100) * n));
    grid[r][c]++;
  }
  return grid;
}

/** what is wrong with a question's areas, in words for the person drawing them */
export function lintClickAreas(q: Pick<Question, "settings" | "code">): string[] {
  const raw = (q.settings as { areas?: unknown }).areas;
  if (!Array.isArray(raw) || !raw.length) return [];
  const out: string[] = [];
  const ok = clickAreasOf(q);
  if (ok.length < raw.length) out.push(`${q.code}: ${raw.length - ok.length} area(s) are ignored — each needs a code of letters, digits or _ (not "outside"), used once, and a drawn rectangle`);
  if (raw.length > MAX_CLICK_AREAS) out.push(`${q.code}: only the first ${MAX_CLICK_AREAS} areas are used`);
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
    const a = ok[i], b = ok[j];
    if (a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h) out.push(`${q.code}: “${a.label}” and “${b.label}” are the same rectangle — clicks there count for “${a.label}” only`);
  }
  return out;
}

/* ------------------------------------------------------------ reactions on a video timeline */

export interface TimelineReaction { t: number; code: string }

/**
 * The reactions of one Video Hotspot / Annotation answer — the stored list, or its JSON text from a data file —
 * as `{ t: seconds, code }`, in time order. A reaction with no usable time is dropped; with a known `duration`,
 * so is one beyond the end of the video (plus a second of grace for the player's last tick).
 */
export function timelineReactionsOf(value: unknown, duration?: number | null): TimelineReaction[] {
  let raw: unknown = value;
  if (typeof raw === "string") { if (!raw.trim()) return []; try { raw = JSON.parse(raw); } catch { return []; } }
  if (!Array.isArray(raw)) return [];
  const end = typeof duration === "number" && duration > 0 ? duration + 1 : Infinity;
  const out: TimelineReaction[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const t = num(r?.t);
    if (!Number.isFinite(t) || t < 0 || t > end) continue;
    out.push({ t, code: r?.code == null || r.code === "" ? "1" : String(r.code) });
  }
  return out.sort((a, b) => a.t - b.t);
}
