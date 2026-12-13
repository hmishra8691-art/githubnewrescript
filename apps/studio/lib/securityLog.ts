import { AUDIT_EVENTS, SECURITY_EVENT_LIST, auditCategory, isAuditEvent, type AuditCategory } from "@rescript/access";

/**
 * THE WORKSPACE SECURITY LOG (2026-12-13) — everything about it that can be decided without a database.
 *
 * The route (`app/api/security/audit/route.ts`) imports `server-only` things and cannot be unit-tested, so who may
 * read which workspace, what a query asks for, and what the exported file looks like are decided here and tested in
 * `securityLog.test.ts`.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ------------------------------------------------------------ who reads what */

export interface LogReader {
  customerId: string | null;
  isPlatformAdmin: boolean;
  /** `profiles.workspace_admin` (migration 0126) */
  isWorkspaceAdmin: boolean;
}

export type LogScope =
  /** one workspace's rows */
  | { ok: true; kind: "workspace"; workspaceId: string; via: "platform_admin" | "workspace_admin" }
  /** rows that name no workspace (a failed sign-in for an unknown account, a platform-wide act) */
  | { ok: true; kind: "unassigned"; via: "platform_admin" }
  | { ok: false; status: 400 | 403; error: string; code: string };

/**
 * Which rows this person may be shown.
 *
 * A workspace administrator reads their own workspace and cannot name another: asking for one is refused rather
 * than quietly answered with their own, so a mistaken link never looks like someone else's log. A platform
 * administrator reads the workspace they name, their own by default, and the rows that belong to no workspace.
 * Everyone else is refused, including a project owner: the project's own activity is on the project's Activity tab.
 */
export function logScopeFor(reader: LogReader, requested: string | null): LogScope {
  const want = (requested ?? "").trim();
  if (!reader.isPlatformAdmin && !reader.isWorkspaceAdmin) {
    return { ok: false, status: 403, code: "not_workspace_admin", error: "The security log is read by a workspace administrator. Ask the platform's administrator to make you one." };
  }
  if (reader.isPlatformAdmin) {
    if (want === "none") return { ok: true, kind: "unassigned", via: "platform_admin" };
    if (want) {
      if (!UUID.test(want)) return { ok: false, status: 400, code: "bad_workspace", error: "workspace is a workspace id, or \"none\" for rows that belong to no workspace." };
      return { ok: true, kind: "workspace", workspaceId: want.toLowerCase(), via: "platform_admin" };
    }
    if (reader.customerId) return { ok: true, kind: "workspace", workspaceId: reader.customerId, via: "platform_admin" };
    return { ok: true, kind: "unassigned", via: "platform_admin" };
  }
  if (!reader.customerId) {
    return { ok: false, status: 403, code: "no_workspace", error: "Your account belongs to no workspace, so there is no security log to show." };
  }
  if (want && want.toLowerCase() !== reader.customerId.toLowerCase()) {
    return { ok: false, status: 403, code: "other_workspace", error: "You can read the security log of your own workspace only." };
  }
  return { ok: true, kind: "workspace", workspaceId: reader.customerId, via: "workspace_admin" };
}

/* ------------------------------------------------------------ what is asked for */

export const LOG_PAGE_DEFAULT = 100;
export const LOG_PAGE_MAX = 500;
/** an export is one file, so it has a ceiling; the response says when it was reached */
export const LOG_EXPORT_MAX = 10_000;

export const LOG_CATEGORIES: readonly AuditCategory[] = ["identity", "session", "access", "editing", "survey", "data", "collaboration"];

export interface LogQuery {
  /** "security" (the default): only the events a security review reads; "all": everything recorded */
  view: "security" | "all";
  category: AuditCategory | null;
  action: string | null;
  /** an account id */
  actor: string | null;
  /** a project id */
  project: string | null;
  from: string | null;
  to: string | null;
  /** rows older than this row id (the cursor of the page before) */
  before: number | null;
  limit: number;
  format: "json" | "csv";
}

export type LogQueryResult = { ok: true; query: LogQuery } | { ok: false; error: string };

/** A date or a date-time, as an ISO instant. A bare date as `to` means the END of that day. */
function instant(v: string, endOfDay: boolean): string | null {
  const s = v.trim();
  if (!s) return null;
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const ms = Date.parse(bare ? `${s}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z` : s);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * Reads the query string. Anything it does not understand is an error, not a silent default: a reviewer who typed
 * `category=acess` and got every category back would trust a filter that was never applied.
 */
export function parseLogQuery(p: URLSearchParams): LogQueryResult {
  const view = p.get("view") ?? "security";
  if (view !== "security" && view !== "all") return { ok: false, error: "view is \"security\" or \"all\"." };

  const category = p.get("category");
  if (category && !(LOG_CATEGORIES as readonly string[]).includes(category)) {
    return { ok: false, error: `category is one of: ${LOG_CATEGORIES.join(", ")}.` };
  }
  const action = p.get("action");
  if (action && !isAuditEvent(action)) return { ok: false, error: `"${action.slice(0, 60)}" is not an event this platform records.` };

  const actor = p.get("actor");
  if (actor && !UUID.test(actor)) return { ok: false, error: "actor is an account id." };
  const project = p.get("project");
  if (project && !UUID.test(project)) return { ok: false, error: "project is a project id." };

  const fromRaw = p.get("from"), toRaw = p.get("to");
  const from = fromRaw ? instant(fromRaw, false) : null;
  const to = toRaw ? instant(toRaw, true) : null;
  if (fromRaw && !from) return { ok: false, error: "from is a date (2026-12-01) or a date and time." };
  if (toRaw && !to) return { ok: false, error: "to is a date (2026-12-31) or a date and time." };
  if (from && to && from > to) return { ok: false, error: "from is after to." };

  const beforeRaw = p.get("before");
  const before = beforeRaw ? Number(beforeRaw) : null;
  if (beforeRaw && !(Number.isSafeInteger(before) && (before as number) > 0)) return { ok: false, error: "before is a row id from an earlier page." };

  const format = p.get("format") ?? "json";
  if (format !== "json" && format !== "csv") return { ok: false, error: "format is \"json\" or \"csv\"." };

  const limitRaw = p.get("limit");
  const n = limitRaw ? Number(limitRaw) : LOG_PAGE_DEFAULT;
  if (!Number.isFinite(n)) return { ok: false, error: "limit is a number." };
  const limit = Math.min(Math.max(Math.floor(n), 1), LOG_PAGE_MAX);

  return {
    ok: true,
    query: {
      view, category: (category as AuditCategory | null) || null, action: action || null, actor: actor || null,
      project: project || null, from, to, before, limit, format,
    },
  };
}

/**
 * The events a query selects, or null for "no restriction by event".
 *
 * The vocabulary is a closed list, so a view or a category becomes a list of event names the database can filter
 * on. A row whose action is not in the vocabulary (written by an older build) appears under "all" with no category
 * chosen, and nowhere else.
 */
export function actionsFor(q: Pick<LogQuery, "view" | "category" | "action">): string[] | null {
  if (q.action) {
    const inView = q.view === "all" || (SECURITY_EVENT_LIST as readonly string[]).includes(q.action);
    const inCategory = !q.category || auditCategory(q.action) === q.category;
    return inView && inCategory ? [q.action] : [];
  }
  if (q.view === "all" && !q.category) return null;
  const pool: readonly string[] = q.view === "security" ? SECURITY_EVENT_LIST : AUDIT_EVENTS;
  return pool.filter((a) => !q.category || auditCategory(a) === q.category);
}

/** The filters as they are written into the `audit.exported` row: what was asked for, in the caller's words. */
export function filtersForRecord(q: LogQuery): Record<string, string> {
  const out: Record<string, string> = { view: q.view };
  if (q.category) out.category = q.category;
  if (q.action) out.action = q.action;
  if (q.actor) out.actor = q.actor;
  if (q.project) out.project = q.project;
  if (q.from) out.from = q.from;
  if (q.to) out.to = q.to;
  return out;
}

/* ------------------------------------------------------------ the exported file */

export interface LogEvent {
  id: number;
  at: string;
  action: string;
  text: string;
  category: string;
  severity: string;
  actorName: string | null;
  actorCode: string | null;
  actorId: string | null;
  projectCode: string | null;
  projectTitle: string | null;
  projectId: string | null;
  sessionId: string | null;
  /** "Chrome on macOS": the browser and system the request came from, when the row recorded one */
  device: string | null;
  /** the country the hosting platform reported for the request (two letters), when the row recorded one */
  country: string | null;
  ipHash: string | null;
  seq: number | null;
  hash: string | null;
}

/**
 * One CSV cell. Quoted when it must be, and a cell a spreadsheet would run as a formula (it starts with = + - @, a
 * tab or a carriage return) is given a leading apostrophe: names and project titles in this file were typed by
 * users, and the person opening it is an administrator.
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const LOG_CSV_HEADER = [
  "id", "time_utc", "event", "description", "category", "attention", "actor_name", "actor_user_id", "actor_account_id",
  "project_code", "project_title", "project_id", "session_id", "device", "reported_country", "ip_hash", "chain_position", "row_hash",
] as const;

/** The whole file: a header and one line per event, CRLF line ends, a UTF-8 byte-order mark so Excel reads names right. */
export function logCsv(events: readonly LogEvent[]): string {
  const lines = [LOG_CSV_HEADER.join(",")];
  for (const e of events) {
    lines.push([
      e.id, e.at, e.action, e.text, e.category, e.severity === "attention" ? "yes" : "", e.actorName, e.actorCode, e.actorId,
      e.projectCode, e.projectTitle, e.projectId, e.sessionId, e.device, e.country, e.ipHash, e.seq, e.hash,
    ].map(csvCell).join(","));
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** `security-log-2026-12-13.csv` */
export function logFileName(now: Date): string {
  return `security-log-${now.toISOString().slice(0, 10)}.csv`;
}

/* ------------------------------------------------------------ the chain check, in words */

export interface ChainCheck {
  checked: number;
  firstSeq: number | null;
  lastSeq: number | null;
  unsealed: number;
  brokenAt: number | null;
  reason: string | null;
}

/** What `rescript_audit_verify` found, as one sentence that claims no more than the check can show. */
export function describeChainCheck(c: ChainCheck): { ok: boolean; text: string } {
  if (c.brokenAt !== null) {
    return { ok: false, text: `The log does not add up at position ${c.brokenAt}: ${c.reason ?? "the row does not match its seal"}. ${c.checked} row${c.checked === 1 ? "" : "s"} before it were checked and matched.` };
  }
  if (c.unsealed > 0) {
    return { ok: false, text: `${c.unsealed} row${c.unsealed === 1 ? " has" : "s have"} no seal, so ${c.unsealed === 1 ? "it" : "they"} could not be checked. ${c.checked} sealed row${c.checked === 1 ? "" : "s"} matched.` };
  }
  if (c.checked === 0) return { ok: true, text: "There are no rows to check yet." };
  return {
    ok: true,
    text: `${c.checked} row${c.checked === 1 ? "" : "s"} checked (positions ${c.firstSeq}–${c.lastSeq}): each matches its seal and follows the one before. This finds a changed row and a row removed from the middle; it cannot find rows removed from the very end.`,
  };
}
