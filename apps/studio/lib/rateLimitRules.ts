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

export type RateVerdict = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** What the database answered, as a verdict. Anything that is not a clear "over the limit" is allowed. */
export function verdictFrom(row: unknown, error: unknown): RateVerdict {
  if (error || !row || typeof row !== "object") return { allowed: true };
  const r = row as { allowed?: unknown; retry_after_seconds?: unknown };
  if (r.allowed !== false) return { allowed: true };
  const wait = Number(r.retry_after_seconds);
  return { allowed: false, retryAfterSeconds: Number.isFinite(wait) && wait > 0 ? Math.min(Math.ceil(wait), 3600) : 60 };
}

export const tooManyMessage = (retryAfterSeconds: number): string =>
  `Too many requests from this network just now. Try again in ${retryAfterSeconds < 90 ? `${retryAfterSeconds} seconds` : `${Math.ceil(retryAfterSeconds / 60)} minutes`}.`;
