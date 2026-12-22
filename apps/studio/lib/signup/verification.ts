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

/** Said at sign-in to someone whose password was right and whose address is not yet proved. */
export const UNVERIFIED_MESSAGE = "Confirm your e-mail address first: open the link we sent when you created the account. It can be sent again from here.";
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
