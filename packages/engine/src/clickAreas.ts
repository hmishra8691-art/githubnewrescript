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

export interface ClickArea { code: string; label: string; x: number; y: number; w: number; h: number; /** the oval inside the box; absent = the box */ shape?: "ellipse" }
/**
 * A click. Beside where it fell: `t` seconds from the image first being shown to the click (the browser's clock),
 * `tag` what the respondent said the click means when the question offers tags (its options), and `k` set when
 * the point was placed with the keyboard — the keyboard's marker starts at the centre of the image, so a point
 * there is not the mark of a script.
 */
export interface ClickPoint { x: number; y: number; t?: number; tag?: string; k?: 1 }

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
    out.push({ code, label: String(a?.label ?? "").trim() || code, x: cx, y: cy, w: clamp(Math.min(w, 100 - cx)), h: clamp(Math.min(h, 100 - cy)), ...(a?.shape === "ellipse" ? { shape: "ellipse" as const } : {}) });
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
    if (!(Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 100 && y >= 0 && y <= 100)) continue;
    const t = num(p?.t);
    const tag = p?.tag == null || p.tag === "" ? undefined : String(p.tag);
    out.push({ x, y, ...(Number.isFinite(t) && t >= 0 && t < 86400 ? { t: Math.round(t * 10) / 10 } : {}), ...(tag ? { tag } : {}), ...(p?.k ? { k: 1 as const } : {}) });
  }
  return out;
}

/** the area a point falls in — the smallest containing one — or null */
/** is the point inside the area — its box, or for an ellipse the oval that fills the box */
export function inArea(a: ClickArea, p: { x: number; y: number }): boolean {
  if (p.x < a.x || p.x > a.x + a.w || p.y < a.y || p.y > a.y + a.h) return false;
  if (a.shape !== "ellipse") return true;
  const dx = (p.x - (a.x + a.w / 2)) / (a.w / 2), dy = (p.y - (a.y + a.h / 2)) / (a.h / 2);
  return dx * dx + dy * dy <= 1 + 1e-9;
}
const areaSize = (a: ClickArea) => a.w * a.h * (a.shape === "ellipse" ? Math.PI / 4 : 1);

export function areaOfPoint(areas: readonly ClickArea[], p: ClickPoint): ClickArea | null {
  let best: ClickArea | null = null;
  for (const a of areas) {
    if (!inArea(a, p)) continue;
    if (!best || areaSize(a) < areaSize(best)) best = a;
  }
  return best;
}

/** the tags a click can carry — the question's options; none means a plain click */
export function clickTagsOf(q: Pick<Question, "options">): { code: string; label: string }[] {
  return (q.options ?? []).slice(0, 8).map((o) => ({ code: String(o.code), label: String(o.label ?? "").replace(/<[^>]+>/g, "").trim() || String(o.code) }));
}

/** the area that counts as the right first click (a first-click test), when the question names one that exists */
export function clickTargetOf(q: Pick<Question, "settings">): ClickArea | null {
  const code = (q.settings as { clickTarget?: unknown }).clickTarget;
  return typeof code === "string" && code ? clickAreasOf(q).find((a) => a.code === code) ?? null : null;
}

/**
 * What one answer writes beyond its coordinates: the time and tag of each click, the time to the first click, a
 * count per tag, and — when a target area is named — whether the FIRST click fell in it (`VAR_HIT`).
 */
export function clickDetailColumns(q: Pick<Question, "settings" | "options">, varName: string, value: unknown): Record<string, number | string> {
  const pts = clickPointsOf(value);
  if (!pts.length) return {};
  const out: Record<string, number | string> = {};
  const tags = clickTagsOf(q);
  pts.forEach((p, i) => {
    if (p.t != null) out[`${varName}_${i + 1}_T`] = p.t;
    if (tags.length && p.tag && tags.some((t) => t.code === p.tag)) out[`${varName}_${i + 1}_TAG`] = p.tag;
  });
  if (pts[0].t != null) out[`${varName}_FIRST_T`] = pts[0].t;
  for (const t of tags) out[`${varName}_TAG_${t.code}_N`] = pts.filter((p) => p.tag === t.code).length;
  const target = clickTargetOf(q);
  if (target) out[`${varName}_HIT`] = areaOfPoint(clickAreasOf(q), pts[0])?.code === target.code ? 1 : 0;
  return out;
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
    if (r?.d != null) continue; // a dial sample, not a reaction (dialRating.ts)
    if (!Number.isFinite(t) || t < 0 || t > end) continue;
    out.push({ t, code: r?.code == null || r.code === "" ? "1" : String(r.code) });
  }
  return out.sort((a, b) => a.t - b.t);
}

/* ------------------------------------------------------------ marks drawn on an image */

export interface ImagePin { x: number; y: number; comment?: string }
export interface ImageMarks { pins: ImagePin[]; strokes: { x: number; y: number }[][] }

/**
 * The marks of one Draw-on-Image answer — the stored object, or its JSON text from a data file. Pins off the image
 * are dropped; a stroke keeps its points that are on it and is dropped when fewer than two remain.
 */
export function imageMarksOf(value: unknown): ImageMarks {
  let raw: unknown = value;
  if (typeof raw === "string") { if (!raw.trim()) return { pins: [], strokes: [] }; try { raw = JSON.parse(raw); } catch { return { pins: [], strokes: [] }; } }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { pins: [], strokes: [] };
  const v = raw as { pins?: unknown; strokes?: unknown };
  const on = (p: unknown): { x: number; y: number } | null => { const x = num((p as { x?: unknown })?.x), y = num((p as { y?: unknown })?.y); return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 100 && y >= 0 && y <= 100 ? { x, y } : null; };
  const pins: ImagePin[] = [];
  for (const p of Array.isArray(v.pins) ? v.pins : []) {
    const pt = on(p); if (!pt) continue;
    const c = (p as { comment?: unknown }).comment;
    pins.push({ ...pt, ...(typeof c === "string" && c.trim() ? { comment: c.trim().slice(0, 1000) } : {}) });
  }
  const strokes: ImageMarks["strokes"] = [];
  for (const s of Array.isArray(v.strokes) ? v.strokes : []) {
    const list = Array.isArray(s) ? s : Array.isArray((s as { points?: unknown })?.points) ? (s as { points: unknown[] }).points : [];
    const pts = list.map(on).filter((p): p is { x: number; y: number } => !!p);
    if (pts.length >= 2) strokes.push(pts);
  }
  return { pins, strokes };
}

/* ------------------------------------------------------------ which questions are interactive */

const SORT_VARIANTS = new Set(["card.sortable", "dragdrop.buckets", "image.categorization", "swipe.tinder", "swipe.rate", "swipe.four_direction", "carousel.judge"]);
/** a question that sorts items into piles: one pile per item, stored as a single-choice grid */
export const isSortQuestion = (q: Pick<Question, "type" | "variant">): boolean => q.type === "matrix_single" && !!q.variant && SORT_VARIANTS.has(q.variant);
/** does the survey have a question whose answer is a list of things done — clicks, reactions, highlights, marks, placements? */
export const hasInteractionQuestions = (def: { questions: readonly Pick<Question, "type" | "variant">[] }): boolean =>
  def.questions.some((q) => q.type === "hotspot" || q.type === "media_timeline" || q.type === "text_highlight" || q.type === "annotation" || q.type === "tree_test" || q.type === "prototype_test" || isSortQuestion(q));

/* ------------------------------------------------------------ marking up a respondent's own picture */

/**
 * DRAW-ON-IMAGE OVER THE RESPONDENT'S OWN UPLOAD (`settings.imageFrom` = the id of an upload question).
 * `ownImageOf` finds the picture in what that respondent has answered: the first uploaded file that is an image.
 * `{ source }` is the upload question when the setting names one — so the screen can say "upload a picture at Q5
 * first" — and `url` the picture, when there is one yet.
 */
export function ownImageOf(def: { questions: readonly Pick<Question, "id" | "code" | "type">[] }, q: Pick<Question, "settings">, answers: Record<string, unknown>): { source: Pick<Question, "id" | "code" | "type"> | null; url: string | null; name: string | null } | null {
  const from = (q.settings as { imageFrom?: unknown }).imageFrom;
  if (typeof from !== "string" || !from) return null;
  const source = def.questions.find((x) => x.id === from || x.code === from) ?? null;
  if (!source) return { source: null, url: null, name: null };
  const value = answers[source.id];
  const files = (Array.isArray(value) ? value : value ? [value] : []) as { url?: unknown; name?: unknown; type?: unknown }[];
  const isImage = (f: { url?: unknown; name?: unknown; type?: unknown }) => (typeof f.type === "string" && f.type.startsWith("image/")) || (typeof f.name === "string" && /\.(png|jpe?g|gif|webp|avif|bmp|heic|heif)$/i.test(f.name)) || (typeof f.url === "string" && /^data:image\//.test(f.url));
  const hit = files.find((f) => f && typeof f.url === "string" && f.url && isImage(f));
  return { source, url: hit ? String(hit.url) : null, name: hit && typeof hit.name === "string" ? hit.name : null };
}

/** what is wrong with the set-up: the question named must be an upload question that comes BEFORE this one */
export function lintOwnImage(def: { questions: readonly Pick<Question, "id" | "code" | "type">[] }, q: Pick<Question, "id" | "code" | "settings">, order: readonly string[]): string[] {
  const from = (q.settings as { imageFrom?: unknown }).imageFrom;
  if (typeof from !== "string" || !from) return [];
  const source = def.questions.find((x) => x.id === from || x.code === from);
  if (!source) return [`${q.code}: the upload question its picture comes from no longer exists — pick another, or set a fixed image`];
  if (source.type !== "upload") return [`${q.code}: ${source.code} is not an upload question, so it has no picture to mark up`];
  const a = order.indexOf(source.id), b = order.indexOf(q.id);
  if (a >= 0 && b >= 0 && a > b) return [`${q.code}: ${source.code} comes after it, so there is no picture yet when the respondent gets here — move ${source.code} earlier`];
  return [];
}
