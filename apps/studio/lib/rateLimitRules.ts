/**
 * RATE LIMITS FOR REQUESTS MADE BEFORE SIGN-IN — the numbers and the decision (2026-12-22; SSO patch 6).
 *
 * The counting is the database's (`rescript_rate_hit`, migration 0132); this file holds what is counted and what
 * happens when the count cannot be taken.
 *
 * THE LIMITS ARE GENEROUS ON PURPOSE. A whole office signs in from one network address at nine in the morning,
 * and the sign-in page asks about an address each time someone leaves the e-mail box. The limits are there to
 * stop a script walking through thousands of addresses or tokens, not to slow a person down.
 *
 * WHEN THE COUNT CANNOT BE TAKEN (no migration yet, a database error, a caller with no network address) the
 * request is ALLOWED. These are sign-in paths: a limiter that fails shut would lock every customer out because of
 * its own fault, and what it protects is already guarded by other means (a 32-byte token; an answer that says the
 * same thing for every address that has no single sign-on).
 */

export interface RateBucket { bucket: string; windowSeconds: number; limit: number }

export const RATE_BUCKETS = {
  /** "where does this address sign in?": the sign-in page's probe and the start of a sign-in, per network address */
  ssoStart: { bucket: "sso.start", windowSeconds: 300, limit: 60 },
  /** "what is this invitation?", per network address. Each wrong guess at a token is one of these. */
  inviteLookup: { bucket: "invite.lookup", windowSeconds: 300, limit: 30 },
  /** accepting an invitation, per signed-in account */
  inviteJoin: { bucket: "invite.join", windowSeconds: 300, limit: 10 },
  /** creating an account, per network address. An office onboarding a team fits; a script making thousands does not. */
  signup: { bucket: "signup", windowSeconds: 3600, limit: 10 },
  /** opening a confirmation link, or asking for another, per network address */
  verify: { bucket: "signup.verify", windowSeconds: 300, limit: 20 },
} as const satisfies Record<string, RateBucket>;

/**
 * EXPENSIVE WORK BY A SIGNED-IN ACCOUNT (platform audit 2026-12-30, gap 15). The buckets above guard the doors
 * before sign-in; nothing limited what an account could ask for once inside, and the costly routes — a model call,
 * an import, an export, an analysis run — were as open to a script with a session as a save is. These are counted
 * per account in the same table, and checked in one place (`requireUser`), so a new route under one of these
 * paths is covered without anyone remembering to.
 *
 * Generous on purpose, like the rest: a person working fast does not reach them; a loop does. A request that
 * cannot be counted is allowed.
 */
export const EXPENSIVE_BUCKETS = {
  /** anything that calls a language or speech model */
  ai: { bucket: "work.ai", windowSeconds: 300, limit: 120 },
  /** reading a survey, a data file or a document in */
  import: { bucket: "work.import", windowSeconds: 300, limit: 60 },
  /** building a file to download */
  export: { bucket: "work.export", windowSeconds: 300, limit: 60 },
  /** running or changing an analysis */
  analytics: { bucket: "work.analytics", windowSeconds: 300, limit: 300 },
} as const satisfies Record<string, RateBucket>;

const WRITES = /^(POST|PUT|PATCH)$/i;
const AI_PATH = /^\/api\/(ai\/(?!health)|copilot\/(turn|ask|task|tasks|operations|workflow|output)(\/|$)|help\/ask$|designs\/interpret$|account\/ai\/test$)|^\/api\/surveys\/[^/]+\/qual\/(ask|synthesis|session-analysis)$/;
const IMPORT_PATH = /^\/api\/import\/(analyze|continuity|portfolio|quotas|custom-logic)$|^\/api\/localization\/import$|^\/api\/surveys\/[^/]+\/(import-data|data\/import|media\/import)$|^\/api\/import\/sessions\/[^/]+\/intelligent$/;
const EXPORT_PATH = /^\/api\/(surveys\/[^/]+\/(export\/[^/]+|qual\/export)|simulation\/export|localization\/export)$/;
const ANALYTICS_PATH = /^\/api\/surveys\/[^/]+\/analytics(\/|$)/;

/** the bucket a request counts against, or null for the ordinary ones. Exports count whatever the method. */
export function expensiveBucketFor(method: string, pathname: string): RateBucket | null {
  if (EXPORT_PATH.test(pathname)) return EXPENSIVE_BUCKETS.export;
  if (!WRITES.test(method)) return null;
  if (AI_PATH.test(pathname)) return EXPENSIVE_BUCKETS.ai;
  if (IMPORT_PATH.test(pathname)) return EXPENSIVE_BUCKETS.import;
  if (ANALYTICS_PATH.test(pathname)) return EXPENSIVE_BUCKETS.analytics;
  return null;
}

export type RateVerdict = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** What the database answered, as a verdict. Anything that is not a clear "over the limit" is allowed. */
export function verdictFrom(row: unknown, error: unknown): RateVerdict {
  if (error || !row || typeof row !== "object") return { allowed: true };
  const r = row as { allowed?: unknown; retry_after_seconds?: unknown };
  if (r.allowed !== false) return { allowed: true };
  const wait = Number(r.retry_after_seconds);
  return { allowed: false, retryAfterSeconds: Number.isFinite(wait) && wait > 0 ? Math.min(Math.ceil(wait), 3600) : 60 };
}

export const tooManyWorkMessage = (retryAfterSeconds: number): string =>
  `That is more of these requests than one account may make in a few minutes. Try again in ${retryAfterSeconds < 90 ? `${retryAfterSeconds} seconds` : `${Math.ceil(retryAfterSeconds / 60)} minutes`}.`;
export const tooManyMessage = (retryAfterSeconds: number): string =>
  `Too many requests from this network just now. Try again in ${retryAfterSeconds < 90 ? `${retryAfterSeconds} seconds` : `${Math.ceil(retryAfterSeconds / 60)} minutes`}.`;
