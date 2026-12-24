/**
 * WHERE SOMEONE WAS WORKING (2026-12-27).
 *
 * The Studio kept its current tab in memory only. It read `?tab=` once when it loaded and never wrote it back, so a
 * refresh re-read the address the survey had been opened with, which is Programming → Questions. This file is the
 * one place that says how a place is written and read:
 *
 *   THE ADDRESS is the truth.  `?tab=<tool>` for the tool, `?sub=<view>` for the view inside it (the quota logic
 *                              builder, the data manager, a language tab). Changing the tool drops `sub`, because a
 *                              sub-view belongs to one tool. A refresh, a copied link and Back/Forward all read it.
 *   A COOKIE remembers the LAST place per survey, so opening a survey with no place in its address (from the
 *                              project list, a link in an e-mail) goes straight back to where that person was
 *                              working. A cookie and not local storage because the survey page is rendered on the
 *                              server, which is where the decision "overview or tool" is made.
 *
 * Nothing here is saved with the survey or shared with anyone: it is one person's place, in one browser.
 */

export const PLACE_COOKIE = "rs_place";
/** the address parameters that make up a place */
const PLACE_KEYS = ["tab", "sub", "mode", "split", "qual"] as const;
const SAFE = /^[A-Za-z0-9_:.-]{1,60}$/;

const params = (search: string) => new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
const out = (p: URLSearchParams) => { const s = p.toString(); return s ? `?${s}` : ""; };

/** The address with another tool chosen. The view inside the old tool is dropped. */
export function withTab(search: string, tab: string): string {
  const p = params(search);
  p.set("tab", tab); p.delete("sub"); p.delete("qual"); p.delete("overview");
  return out(p);
}
/** The address with a view inside the current tool; `null` (or the tool's first view) removes it, so the plain address means "the first view". */
export function withParam(search: string, key: string, value: string | null): string {
  const p = params(search);
  if (value === null || value === "") p.delete(key); else p.set(key, value);
  return out(p);
}
/** Read one parameter, accepting only a value the screen knows. Anything else (a stale link, a typo) is the fallback, never an error. */
export function readParam<T extends string>(search: string, key: string, allowed: readonly T[], fallback: T): T {
  const v = params(search).get(key);
  return v !== null && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** The part of an address that is a place, in a fixed order, with anything unsafe left out: `tab=quotas&sub=logic`. */
export function placeOf(search: string): string {
  const p = params(search);
  const keep = new URLSearchParams();
  for (const k of PLACE_KEYS) { const v = p.get(k); if (v && SAFE.test(v)) keep.set(k, v); }
  return keep.get("tab") ? keep.toString() : "";
}

/** How many surveys' places are remembered; the least recently used is forgotten first. */
export const MAX_PLACES = 20;

/** The cookie's value read back: survey id -> place, oldest first. Anything malformed is an empty list. */
export function parsePlaces(cookie: string | null | undefined): [string, string][] {
  if (!cookie) return [];
  let doc: unknown;
  try { doc = JSON.parse(decodeURIComponent(cookie)); } catch { return []; }
  if (!Array.isArray(doc)) return [];
  const seen = new Set<string>();
  const list: [string, string][] = [];
  for (const e of doc) {
    if (!Array.isArray(e) || typeof e[0] !== "string" || typeof e[1] !== "string" || !SAFE.test(e[0]) || seen.has(e[0])) continue;
    const place = placeOf(e[1]);
    if (!place) continue;
    seen.add(e[0]); list.push([e[0], place]);
  }
  return list.slice(-MAX_PLACES);
}
/** The cookie's value with this survey's place set (moved to most recent). */
export function rememberPlace(cookie: string | null | undefined, surveyId: string, search: string): string {
  const place = placeOf(search);
  const list = parsePlaces(cookie).filter(([id]) => id !== surveyId);
  if (place && SAFE.test(surveyId)) list.push([surveyId, place]);
  return encodeURIComponent(JSON.stringify(list.slice(-MAX_PLACES)));
}

export type OpenTarget = { kind: "tool" } | { kind: "overview" } | { kind: "redirect"; to: string };
/**
 * What opening `/studio/<id>` should show.
 *   an address that names a tool (`tab`, `mode`, `split`)   that tool
 *   `?overview=1`                                           the project overview, asked for by name
 *   a bare address                                          straight into the workspace: the place this person
 *                                                           last worked in this survey, or Programming → Questions
 *                                                           the first time. No intermediate screen.
 * The redirect is always to this survey's own page; nothing from the cookie can send anyone anywhere else.
 */
export function openTarget(surveyId: string, searchParams: Record<string, string | string[] | undefined> | undefined, cookie: string | null | undefined): OpenTarget {
  const has = (k: string) => typeof searchParams?.[k] === "string" && searchParams[k] !== "";
  if (has("tab") || has("mode") || has("split")) return { kind: "tool" };
  if (has("overview")) return { kind: "overview" };
  const place = parsePlaces(cookie).find(([id]) => id === surveyId)?.[1] ?? "tab=questions";
  return { kind: "redirect", to: `/studio/${encodeURIComponent(surveyId)}?${place}` };
}
