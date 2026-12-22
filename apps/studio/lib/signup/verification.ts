/**
 * PROVING AN E-MAIL ADDRESS AT SIGN-UP — the rules, without a database (2026-12-22; migration 0133).
 *
 * Until now an account was usable the moment the sign-up form was sent, in anyone's name. Now, where mail is
 * really delivered, a new account is created 'pending' and cannot sign in until a link mailed to its address is
 * opened.
 */

/** How long a mailed link works. */
export const VERIFY_HOURS = 24;
/** How many links one account may be sent in a quarter of an hour. */
export const VERIFY_RESENDS = 3;
export const VERIFY_RESEND_WINDOW_MINUTES = 15;

/**
 * Is the address proved before the account can be used?
 *
 * Only where a verification e-mail would actually reach its addressee: mail configured, on production. Anywhere
 * else (a developer's machine, staging, an installation with no mail provider) mail is redirected to one inbox or
 * not sent at all, and asking for a link nobody can receive would make sign-up impossible. There the account is
 * active at once, as it always was; the server's log says so on every such sign-up.
 */
export function verificationRequired(mail: { configured: boolean; tier: string }): boolean {
  return mail.configured && mail.tier === "production";
}

export type VerifyOutcome = "verified" | "already" | "invalid";
export const isVerifyOutcome = (v: unknown): v is VerifyOutcome => v === "verified" || v === "already" || v === "invalid";

export function verifyMessage(outcome: VerifyOutcome): { ok: boolean; status: number; message: string } {
  switch (outcome) {
    case "verified": return { ok: true, status: 200, message: "Your e-mail address is confirmed. You can sign in now." };
    case "already": return { ok: true, status: 200, message: "This address was already confirmed. You can sign in." };
    default: return { ok: false, status: 410, message: "This link is no longer valid: it has expired or has already been used. Sign in with your password and ask for a new one." };
  }
}

/**
 * Shown under EVERY failed sign-in with an e-mail address, never only for an account that is waiting: the server
 * answers a waiting account exactly as it answers a wrong password, so that signing in cannot be used to find out
 * whether a sign-up made a new account.
 */
export const UNVERIFIED_HINT = "Just created your account? Confirm your e-mail address before signing in: open the message we sent, and look in spam if it is not there.";
/** Said whatever happened when a new link is asked for, so the answer says nothing about which accounts exist. */
export const RESEND_ANSWER = "If that account is waiting to be confirmed, a new link is on its way. Check your inbox, including spam.";

/**
 * How long an unconfirmed account holds its address against ANOTHER uninvited sign-up. Without this, anyone could
 * sign up with a person's address over and over: each time the earlier account is replaced (killing the link the
 * real person was about to open) and another e-mail lands in their inbox. With it, that is once per ten minutes.
 * An invitation or single sign-on is proof of the address and is not held back.
 */
export const PENDING_HOLD_MINUTES = 10;
export function pendingGivesWay(createdAt: string | null, now = Date.now()): boolean {
  const t = createdAt ? Date.parse(createdAt) : Number.NaN;
  return !Number.isFinite(t) || now - t >= PENDING_HOLD_MINUTES * 60_000;
}

/** May another link be sent? `recent`: links created for the account inside the window. */
export function mayResend(recent: number): boolean {
  return recent < VERIFY_RESENDS;
}

/* ------------------------------------------------------------ 2026-12-22, second part: four loose ends */

/**
 * A PROJECT INVITATION AS PROOF. An invitation to one project is mailed to one address with a token. Presenting
 * that token while signing up with THAT address proves the address exactly as a confirmation link would, so the
 * person is not asked twice. It must be open (not used, withdrawn or out of time) and for the same address: the
 * token alone, with a different address typed, proves nothing about the address typed.
 */
export function projectInviteProves(inv: { email: string | null; accepted_at: string | null; revoked_at: string | null; expires_at: string | null } | null | undefined, email: string, now = Date.now()): boolean {
  if (!inv || !inv.email || inv.accepted_at || inv.revoked_at) return false;
  if (inv.expires_at && !(Date.parse(inv.expires_at) > now)) return false;
  return inv.email.trim().toLowerCase() === email.trim().toLowerCase();
}

/**
 * ONE ANSWER FOR EVERY SIGN-UP, where the address is confirmed by e-mail. "An account with that address already
 * exists" told anyone who asked whether a person is registered. Now a sign-up for an address that already has an
 * account is answered exactly like a new one, and the difference is said in the only place it is safe to say it:
 * the address's own inbox (a new account gets its link; an existing one gets a note that someone tried).
 */
export function signupAnswer(email: string): { ok: true; verify: "sent"; email: string; message: string } {
  return { ok: true, verify: "sent", email, message: `We sent a message to ${email}. Open it to confirm your address, then sign in.` };
}
/** At most one "someone tried to sign up with your address" note per address per ten minutes. */
export function existingNoticeKey(email: string, now = Date.now()): string {
  return `signup-existing:${email.trim().toLowerCase()}:${Math.floor(now / (PENDING_HOLD_MINUTES * 60_000))}`;
}

/** How long an account that never confirmed its address is kept before the nightly job removes it. */
export const UNVERIFIED_KEEP_DAYS = 7;
export const unverifiedCutoff = (now = Date.now()): string => new Date(now - UNVERIFIED_KEEP_DAYS * 86_400_000).toISOString();
