/**
 * A CEILING ON THE SIZE OF A REQUEST BODY (platform audit 2026-12-30, gap 13).
 *
 * Nothing capped what a client could send: a route that reads `req.json()` reads all of it into memory first. A
 * host may impose its own ceiling; this one is the application's, so it holds wherever the apps run. It is
 * decided in each app's middleware, before any handler, from the Content-Length the request declares.
 *
 *   <APP>_MAX_BODY_MB        ordinary requests (default 10)
 *   <APP>_MAX_FILE_BODY_MB   routes that receive files — imports, uploads, media, recordings (default 200)
 *   either set to 0 or "off" removes that ceiling
 *
 * WHAT IT DOES NOT STOP: a request that declares no length (chunked transfer) is let through, because middleware
 * cannot count a body without consuming it; and a client that lies about its length is the server's and the
 * host's to cut off. No imports: the edge middleware uses this module.
 */
export interface BodyLimits { ordinaryBytes: number | null; fileBytes: number | null }
type Env = Record<string, string | undefined>;

const MB = 1024 * 1024;
function mb(raw: string | undefined, fallback: number): number | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "off" || v === "0") return null;
  const n = Number(v);
  return v !== "" && Number.isFinite(n) && n > 0 ? Math.round(n * MB) : fallback * MB;
}
/** `prefix` is STUDIO, RUNTIME or INTERVIEWS */
export const readBodyLimits = (env: Env, prefix: string): BodyLimits => ({
  ordinaryBytes: mb(env[`${prefix}_MAX_BODY_MB`], 10),
  fileBytes: mb(env[`${prefix}_MAX_FILE_BODY_MB`], 200),
});

/** routes that receive a file or a recording, by a segment of their path */
const FILE_ROUTE = /\/(import|import-data|upload|uploads|media|qual|transcribe|dictate|documents|brand-guide|report-themes|recordings|localization)(\/|$)/;
export const isFileRoute = (pathname: string): boolean => FILE_ROUTE.test(pathname);

export type BodyVerdict = { allowed: true } | { allowed: false; limitBytes: number; declaredBytes: number };

export function bodyVerdict(limits: BodyLimits, req: { method: string; pathname: string; contentLength: string | null }): BodyVerdict {
  if (!/^(POST|PUT|PATCH|DELETE)$/i.test(req.method)) return { allowed: true };
  const declared = req.contentLength == null || req.contentLength.trim() === "" ? NaN : Number(req.contentLength);
  if (!Number.isFinite(declared) || declared < 0) return { allowed: true };
  const limit = isFileRoute(req.pathname) ? limits.fileBytes : limits.ordinaryBytes;
  if (limit == null || declared <= limit) return { allowed: true };
  return { allowed: false, limitBytes: limit, declaredBytes: declared };
}

/** the 413 every app answers with */
export function tooLargeBody(v: { limitBytes: number }): { status: 413; body: { error: string; code: "body_too_large"; limitBytes: number } } {
  return { status: 413, body: { error: `This request is larger than the ${Math.round(v.limitBytes / MB)} MB this address accepts.`, code: "body_too_large", limitBytes: v.limitBytes } };
}
