import { createHash } from "node:crypto";
import { deviceLabelFrom } from "@rescript/access";

/**
 * WRITING AN AUDIT ROW, and where it came from (2026-12-13; security log, second part).
 *
 * Two things the first export from production showed were missing, both decided here so they can be tested without
 * a database:
 *
 * 1. A FAILED WRITE WAS SILENT. `audit()` awaited the insert and never looked at its answer. The database client
 *    does not throw on a refused insert, it returns `{ error }`, so a row the database turned away left no trace
 *    anywhere, not even in the server's own output. `writeAuditRow` reads the answer, tries once more, and says
 *    what happened.
 * 2. NO ROW SAID WHERE THE REQUEST CAME FROM in words a reviewer can read. `sourceOf` gives the browser and
 *    operating system and the country the hosting platform reports. Never the address itself: that stays a salted
 *    hash, as before.
 */

export interface AuditWriteResult {
  ok: boolean;
  attempts: number;
  error?: string;
}

type InsertAnswer = { error: { message: string } | null } | void;

/**
 * Insert one row; on a refusal or a thrown error wait briefly and try exactly once more.
 *
 * Once more and not five times: the caller is a request a person is waiting on, and the usual cause of a second
 * failure (the database is unreachable) is not cured by a third try. It never throws.
 */
export async function writeAuditRow(
  insert: () => PromiseLike<InsertAnswer>,
  opts: { retryAfterMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<AuditWriteResult> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last = "unknown error";
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const answer = await insert();
      const err = answer && typeof answer === "object" ? answer.error : null;
      if (!err) return { ok: true, attempts: attempt };
      last = err.message || "the database refused the row";
    } catch (e) {
      last = (e as Error)?.message || String(e);
    }
    if (attempt === 1) await sleep(opts.retryAfterMs ?? 150);
  }
  return { ok: false, attempts: 2, error: last };
}

/** The one line the server writes when a row could not be recorded. A fixed tag, so a log alert can match it. */
export const AUDIT_FAILURE_TAG = "[rescript:audit] NOT RECORDED";

/* ------------------------------------------------------------ where a request came from */

export interface RequestSource {
  /** "Chrome on macOS" */
  device: string;
  /** ISO 3166-1 alpha-2, as the hosting platform reports it; absent when it reports none */
  country?: string;
}

type HeaderReader = { headers: { get(name: string): string | null } };

/**
 * The browser and operating system, and the country.
 *
 * The country is read from the header the hosting platform sets on every request (`x-vercel-ip-country`). It is
 * the platform's guess from the address, good to the country and wrong for a VPN; it is recorded as "reported
 * country", and absent rather than invented when the header is missing or is not two letters.
 */
export function sourceOf(req: HeaderReader): RequestSource {
  const device = deviceLabelFrom(req.headers.get("user-agent"));
  const raw = (req.headers.get("x-vercel-ip-country") ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(raw) && raw !== "XX" ? { device, country: raw } : { device };
}

/** The salted hash of the caller's address (the same one sign-in has always stored), or null when there is none. */
export function addressHashOf(req: HeaderReader, salt: string): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  const ip = (fwd ? fwd.split(",")[0] : req.headers.get("x-real-ip"))?.trim();
  if (!ip) return null;
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 24);
}

/**
 * The source as the log shows it, from a stored row's detail. New rows carry `detail.source`; sign-in rows written
 * before this carry only `detail.device`.
 */
export function sourceFromDetail(detail: Record<string, unknown> | null | undefined): { device: string | null; country: string | null } {
  const src = detail && typeof detail.source === "object" && detail.source ? (detail.source as Record<string, unknown>) : null;
  const device = typeof src?.device === "string" ? src.device : typeof detail?.device === "string" ? (detail.device as string) : null;
  const country = typeof src?.country === "string" && /^[A-Z]{2}$/.test(src.country) ? src.country : null;
  return { device: device || null, country };
}

/**
 * Whether a view of a shared report (or a refusal) is written to the audit log.
 *
 * Every view is already counted on the share itself. The audit log gets the FIRST one from a viewer in a day, so a
 * reviewer sees "this link was opened by someone new" without a row for every page refresh. `sameViewerToday` is
 * the number of such events from this viewer in the last 24 hours, the current one included.
 */
export function shareEventIsAudited(sameViewerToday: number | null | undefined): boolean {
  return sameViewerToday === null || sameViewerToday === undefined || sameViewerToday <= 1;
}
