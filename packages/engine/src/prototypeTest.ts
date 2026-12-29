import type { Question } from "@rescript/schema";
import { passageHash } from "./textHighlight.js";

/**
 * PROTOTYPE TEST (December 2026 audit, P3) — can people get through a design before it is built?
 *
 * The researcher gives SCREENS (pictures of the design) and, on each, the LINKS that work: a rectangle and the
 * screen it leads to. The respondent is given a task and clicks through as they would the real thing. A click on
 * a link moves to its screen; a click anywhere else is a MISCLICK and is kept, with where it fell. The task ends
 * when a GOAL screen is reached (or, with no goal set, when the respondent says they are done), or when they give up.
 *
 *   settings.screens      [{ code, name, imageUrl, links: [{ x, y, w, h, to }] }]   positions in % of the picture
 *   settings.protoStart   the screen the task starts on (default: the first)
 *   settings.protoGoals   the screens that complete the task
 *   settings.protoGiveUp  the wording of the give-up choice; false = not offered
 *
 * THE ANSWER:  { h, path: [screen codes, the start first], clicks: [{ s, x, y, to? }], done?, gaveUp?, t }
 *
 * `h` is the hash of the prototype answered — screens, links, start and goals — so answers against an earlier
 * version are recognised and set aside.
 */
export interface ProtoLink { x: number; y: number; w: number; h: number; to: string }
export interface ProtoScreen { code: string; name: string; imageUrl: string; links: ProtoLink[] }
export interface Prototype { screens: ProtoScreen[]; byCode: Map<string, ProtoScreen>; start: string | null; goals: string[]; hash: string }
export interface ProtoClick { s: string; x: number; y: number; to?: string }
export interface ProtoAnswer { h: string; path: string[]; clicks: ProtoClick[]; done?: boolean; gaveUp?: boolean; t?: number }
export type ProtoOutcome = "direct_success" | "indirect_success" | "ended" | "gave_up";

export const MAX_PROTO_SCREENS = 40, MAX_PROTO_LINKS = 20, MAX_PROTO_CLICKS = 300, MAX_PROTO_PATH = 200;
export const PROTO_OUTCOME_LABELS: Record<ProtoOutcome, string> = { direct_success: "Direct success", indirect_success: "Indirect success", ended: "Stopped elsewhere", gave_up: "Gave up" };

const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);
const pct = (v: number) => Math.min(100, Math.max(0, Math.round(v * 10) / 10));

/** the prototype, cleaned: screens with a code, links inside the picture that lead to a screen that exists */
export function prototypeOf(q: Pick<Question, "settings">): Prototype {
  const s = q.settings as { screens?: unknown; protoStart?: unknown; protoGoals?: unknown };
  const raw = Array.isArray(s.screens) ? (s.screens as Record<string, unknown>[]) : [];
  const screens: ProtoScreen[] = [];
  for (const r of raw) {
    const code = String(r?.code ?? "").trim();
    if (!/^[A-Za-z0-9_]{1,24}$/.test(code) || screens.some((x) => x.code === code)) continue;
    screens.push({ code, name: String(r?.name ?? "").trim() || code, imageUrl: typeof r?.imageUrl === "string" ? r.imageUrl : "", links: [] });
    if (screens.length >= MAX_PROTO_SCREENS) break;
  }
  const byCode = new Map(screens.map((x) => [x.code, x]));
  for (const r of raw) {
    const sc = byCode.get(String(r?.code ?? "").trim());
    if (!sc || sc.links.length || !Array.isArray(r.links)) continue;
    for (const l of r.links as Record<string, unknown>[]) {
      const x = num(l?.x), y = num(l?.y), w = num(l?.w), h = num(l?.h), to = String(l?.to ?? "");
      if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || !byCode.has(to) || to === sc.code) continue;
      const cx = pct(x), cy = pct(y);
      sc.links.push({ x: cx, y: cy, w: pct(Math.min(w, 100 - cx)), h: pct(Math.min(h, 100 - cy)), to });
      if (sc.links.length >= MAX_PROTO_LINKS) break;
    }
  }
  const start = byCode.has(String(s.protoStart ?? "")) ? String(s.protoStart) : screens[0]?.code ?? null;
  const goals = Array.isArray(s.protoGoals) ? [...new Set(s.protoGoals.map(String))].filter((c) => byCode.has(c) && c !== start) : [];
  const hash = passageHash(JSON.stringify([screens.map((x) => [x.code, x.links.map((l) => [l.x, l.y, l.w, l.h, l.to])]), start, goals]));
  return { screens, byCode, start, goals, hash };
}

/** the give-up choice's wording; "" = not offered */
export const protoGiveUpLabelOf = (q: Pick<Question, "settings">): string => { const v = (q.settings as { protoGiveUp?: unknown }).protoGiveUp; return v === false ? "" : typeof v === "string" && v.trim() ? v.trim() : "I can't do this"; };

/** which link of the screen a click at (x, y) is on — the smallest one containing the point — or null: a misclick */
export function protoLinkAt(screen: ProtoScreen, x: number, y: number): ProtoLink | null {
  let best: ProtoLink | null = null;
  for (const l of screen.links) {
    if (x < l.x || x > l.x + l.w || y < l.y || y > l.y + l.h) continue;
    if (!best || l.w * l.h < best.w * best.h) best = l;
  }
  return best;
}

/** the fewest screens from the start to any goal, counting both ends (2 = one click away); null when no goal can be reached */
export function protoShortest(p: Prototype): number | null {
  if (!p.start || !p.goals.length) return null;
  const goal = new Set(p.goals), seen = new Set([p.start]);
  let frontier = [p.start];
  for (let steps = 1; frontier.length; steps++) {
    const next: string[] = [];
    for (const c of frontier) {
      if (goal.has(c)) return steps;
      for (const l of p.byCode.get(c)!.links) if (!seen.has(l.to)) { seen.add(l.to); next.push(l.to); }
    }
    frontier = next;
  }
  return null;
}

export interface ProtoResult {
  answered: boolean; stale: boolean; outcome: ProtoOutcome | null;
  success: boolean; direct: boolean; path: string[]; last: string | null;
  screens: number; clicks: number; misclicks: number; seconds: number | null;
  /** the first click on the start screen: the screen it led to, or "" for a misclick; null when there was none */
  first: string | null;
  /** every click, in order: the screen it was on, where on the picture (%), and the screen it led to (none = a misclick) */
  trail: ProtoClick[];
}

/** what one stored answer amounts to */
export function protoResult(q: Pick<Question, "settings">, value: unknown, p: Prototype = prototypeOf(q)): ProtoResult {
  const none: ProtoResult = { answered: false, stale: false, outcome: null, success: false, direct: false, path: [], last: null, screens: 0, clicks: 0, misclicks: 0, seconds: null, first: null, trail: [] };
  let raw: unknown = value;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { return none; } }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return none;
  const a = raw as Partial<ProtoAnswer>;
  const ended = a.done === true || a.gaveUp === true;
  if (!ended) return none;
  if (a.h !== p.hash) return { ...none, answered: true, stale: true };
  const path = (Array.isArray(a.path) ? a.path.map(String) : []).filter((c) => p.byCode.has(c)).slice(0, MAX_PROTO_PATH);
  const clicks = (Array.isArray(a.clicks) ? a.clicks : []).filter((c) => c && p.byCode.has(String(c.s)) && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.y))).slice(0, MAX_PROTO_CLICKS);
  const last = path[path.length - 1] ?? p.start;
  const t = Number(a.t);
  const seconds = Number.isFinite(t) && t >= 0 ? Math.round(t * 10) / 10 : null;
  const misclicks = clicks.filter((c) => !c.to).length;
  const firstClick = clicks.find((c) => String(c.s) === p.start);
  const first = firstClick ? (firstClick.to && p.byCode.has(String(firstClick.to)) ? String(firstClick.to) : "") : null;
  const trail: ProtoClick[] = clicks.map((c) => ({ s: String(c.s), x: Math.round(Number(c.x) * 10) / 10, y: Math.round(Number(c.y) * 10) / 10, ...(c.to && p.byCode.has(String(c.to)) ? { to: String(c.to) } : {}) }));
  const base = { answered: true, stale: false, path, last, screens: path.length, clicks: clicks.length, misclicks, seconds, first, trail };
  if (a.gaveUp === true) return { ...base, outcome: "gave_up", success: false, direct: false };
  const success = !!last && p.goals.includes(last);
  if (!success) return { ...base, outcome: "ended", success: false, direct: false };
  const shortest = protoShortest(p);
  const direct = shortest != null && path.length === shortest && misclicks === 0;
  return { ...base, outcome: direct ? "direct_success" : "indirect_success", success: true, direct };
}

/** the columns one answer writes (variables.ts declares the same ones) */
export function protoColumns(q: Pick<Question, "settings">, varName: string, value: unknown): Record<string, number | string> {
  const p = prototypeOf(q);
  const r = protoResult(q, value, p);
  if (!r.answered) return {};
  if (r.stale) return { [`${varName}_STALE`]: 1 };
  const name = (c: string | null) => (c ? p.byCode.get(c)?.name ?? c : "");
  const hasGoals = p.goals.length > 0;
  return {
    [`${varName}_STALE`]: 0,
    [`${varName}_OUTCOME`]: hasGoals ? r.outcome! : r.outcome === "gave_up" ? "gave_up" : "ended",
    ...(hasGoals ? { [`${varName}_SUCCESS`]: r.success ? 1 : 0, [`${varName}_DIRECT`]: r.direct ? 1 : 0 } : {}),
    [`${varName}_LAST`]: name(r.last),
    [`${varName}_FIRST`]: r.first == null ? "" : r.first === "" ? "(misclick)" : name(r.first),
    [`${varName}_SCREENS`]: r.screens,
    [`${varName}_CLICKS`]: r.clicks,
    [`${varName}_MISCLICKS`]: r.misclicks,
    [`${varName}_SECONDS`]: r.seconds ?? "",
    [`${varName}_PATH`]: r.path.join(" "),
    /* misclicks by screen, "S1:2 S3:1" — where the design failed to respond to a click */
    [`${varName}_MISSES`]: [...r.trail.filter((c) => !c.to).reduce((m, c) => m.set(c.s, (m.get(c.s) ?? 0) + 1), new Map<string, number>())].map(([c, n]) => `${c}:${n}`).join(" "),
  };
}

/** what is wrong with the prototype as set up */
export function lintPrototype(q: Pick<Question, "settings" | "code">): string[] {
  const p = prototypeOf(q);
  const s = q.settings as { screens?: unknown; protoGoals?: unknown };
  const out: string[] = [];
  if (p.screens.length < 2) { out.push(`${q.code}: a prototype needs at least two screens`); return out; }
  const noPicture = p.screens.filter((x) => !x.imageUrl).map((x) => x.name);
  if (noPicture.length) out.push(`${q.code}: ${noPicture.join(", ")} ${noPicture.length === 1 ? "has" : "have"} no picture`);
  /* links the cleaning dropped: to a screen that does not exist, or to the screen itself */
  const raw = Array.isArray(s.screens) ? (s.screens as { code?: unknown; links?: unknown[] }[]) : [];
  const dropped = raw.reduce((t, r) => t + (Array.isArray(r?.links) ? r.links.length : 0), 0) - p.screens.reduce((t, x) => t + x.links.length, 0);
  if (dropped > 0) out.push(`${q.code}: ${dropped} link${dropped === 1 ? "" : "s"} ${dropped === 1 ? "leads" : "lead"} nowhere (to a screen that is not there, or to its own screen) and ${dropped === 1 ? "is" : "are"} ignored`);
  if (!p.goals.length) out.push(`${q.code}: no goal screen is marked — the respondent will say when they are done, and there is no success rate`);
  else if (protoShortest(p) == null) out.push(`${q.code}: no goal screen can be reached from the start — no respondent can complete the task`);
  const reach = new Set<string>(p.start ? [p.start] : []);
  for (let grew = true; grew;) { grew = false; for (const c of [...reach]) for (const l of p.byCode.get(c)!.links) if (!reach.has(l.to)) { reach.add(l.to); grew = true; } }
  const orphan = p.screens.filter((x) => !reach.has(x.code)).map((x) => x.name);
  if (orphan.length) out.push(`${q.code}: ${orphan.join(", ")} cannot be reached from the start screen`);
  return out;
}

/* ============================================================ website task */

/**
 * WEBSITE TASK (December 2026 audit, P3: "live-site navigation testing") — a task on a real, live website.
 *
 * WHAT THIS CAN AND CANNOT KNOW. A survey page cannot see what a respondent does on another website: the browser
 * keeps one site's pages closed to another's scripts, and most sites refuse to be shown inside a frame at all. So
 * the site opens in its own tab, and what is recorded is what this page can honestly observe or ask:
 *
 *   opened    how many times the site was opened from the question
 *   away      seconds the survey tab was in the background after the site was opened (≈ time on the task)
 *   outcome   what the respondent then says: "done" or "gave_up"
 *   url       the address they ended on, pasted in — asked only when settings.siteAskUrl; checked against
 *             settings.siteSuccess (a piece of the address that means the task was completed)
 *
 * THE ANSWER:  { opened, away, outcome, url?, t }
 *
 * Success here is SELF-REPORTED unless the pasted address confirms it; the data file says which.
 */
export interface SiteAnswer { opened: number; away: number; outcome: "done" | "gave_up"; url?: string; t?: number }
export const siteUrlOf = (q: Pick<Question, "settings">): string => { const u = String((q.settings as { siteUrl?: unknown }).siteUrl ?? "").trim(); return /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : ""; };
export const siteAsksUrl = (q: Pick<Question, "settings">): boolean => (q.settings as { siteAskUrl?: boolean }).siteAskUrl === true;
export const siteSuccessOf = (q: Pick<Question, "settings">): string => String((q.settings as { siteSuccess?: unknown }).siteSuccess ?? "").trim();
export const siteGiveUpLabelOf = (q: Pick<Question, "settings">): string => { const v = (q.settings as { protoGiveUp?: unknown }).protoGiveUp; return v === false ? "" : typeof v === "string" && v.trim() ? v.trim() : "I couldn't do it"; };

export function siteAnswerOf(value: unknown): SiteAnswer | null {
  let raw: unknown = value;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { return null; } }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  if (a.outcome !== "done" && a.outcome !== "gave_up") return null;
  const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : 0; };
  const url = typeof a.url === "string" && a.url.trim() ? a.url.trim().slice(0, 500) : undefined;
  return { opened: Math.floor(n(a.opened)), away: Math.round(n(a.away) * 10) / 10, outcome: a.outcome, ...(url ? { url } : {}), ...(a.t != null ? { t: Math.round(n(a.t) * 10) / 10 } : {}) };
}

/** does the pasted address show the task was completed: the success text is in it, case ignored; null = cannot be told */
export function siteUrlConfirms(q: Pick<Question, "settings">, a: SiteAnswer | null): boolean | null {
  const want = siteSuccessOf(q).toLowerCase();
  if (!want || !a?.url) return null;
  return a.url.toLowerCase().includes(want);
}

export function siteProblems(q: Pick<Question, "settings" | "required">, value: unknown): string[] {
  const a = siteAnswerOf(value);
  if (!a) return q.required ? [siteGiveUpLabelOf(q) ? `Please try the task, then say whether you finished it — or choose “${siteGiveUpLabelOf(q)}”.` : "Please try the task, then say whether you finished it."] : [];
  if (a.outcome === "done" && a.opened < 1) return ["Please open the website and try the task before saying you finished it."];
  if (a.outcome === "done" && siteAsksUrl(q) && !a.url) return ["Please paste the address of the page you ended on."];
  return [];
}

export function siteColumns(q: Pick<Question, "settings">, varName: string, value: unknown): Record<string, number | string> {
  const a = siteAnswerOf(value);
  if (!a) return {};
  const ok = siteUrlConfirms(q, a);
  return {
    [`${varName}_OUTCOME`]: a.outcome,
    [`${varName}_DONE`]: a.outcome === "done" ? 1 : 0,
    [`${varName}_OPENED`]: a.opened,
    [`${varName}_AWAY_SECONDS`]: a.away,
    [`${varName}_SECONDS`]: a.t ?? "",
    ...(siteAsksUrl(q) ? { [`${varName}_URL`]: a.url ?? "", ...(siteSuccessOf(q) ? { [`${varName}_URL_OK`]: ok == null ? "" : ok ? 1 : 0 } : {}) } : {}),
  };
}

export function lintSiteTask(q: Pick<Question, "settings" | "code">): string[] {
  const out: string[] = [];
  const given = String((q.settings as { siteUrl?: unknown }).siteUrl ?? "").trim();
  if (!given) out.push(`${q.code}: give the address of the website the task is on`);
  else if (!siteUrlOf(q)) out.push(`${q.code}: the website's address must start with https://`);
  if (siteSuccessOf(q) && !siteAsksUrl(q)) out.push(`${q.code}: a success address is set but the respondent is not asked where they ended — turn that on, or the success address is never checked`);
  return out;
}
