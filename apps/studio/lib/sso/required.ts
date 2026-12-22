import { domainOfEmail } from "./domains.ts";

/**
 * SINGLE SIGN-ON REQUIRED (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 3): what "passwords off" means, account
 * by account, and what has to be true before a workspace may switch to it.
 *
 *   state     password sign-in                         password reset by e-mail
 *   off       yes                                      yes
 *   allowed   yes                                      yes
 *   required  no, except break-glass accounts          no, except break-glass accounts
 *             (and guests, if the workspace lets them)
 *
 * The rule is about the ACCOUNT'S OWN workspace: an account is held to single sign-on only by the workspace it
 * belongs to. Another workspace verifying the same domain later cannot switch this account's password off.
 */

export interface PasswordFacts {
  /** the single sign-on state of the account's own workspace; null when it has no connection */
  mode: "off" | "allowed" | "required" | null;
  email: string | null;
  /** domains the account's workspace has verified */
  verifiedDomains: readonly string[];
  /** `profiles.sso_break_glass` */
  breakGlass: boolean;
  /** the workspace's choice for accounts outside its domains */
  guestsMayUsePassword: boolean;
}

export type PasswordRule =
  /**
   * `breakGlass`: this sign-in is the emergency route, to be marked in the log.
   * `twoStep`: the account is a break-glass account, so its password sign-in always asks for ResLens's own two-step
   * sign-in, in every state. That is also how such an account SETS two-step sign-in UP: the first password
   * sign-in after being chosen walks through it, before the workspace can require single sign-on.
   */
  | { allowed: true; breakGlass: boolean; guest: boolean; twoStep: boolean }
  | { allowed: false; reason: "sso_required" | "guest_refused" };

export function passwordRule(f: PasswordFacts): PasswordRule {
  if (f.mode !== "required") return { allowed: true, breakGlass: false, guest: false, twoStep: f.breakGlass };
  if (f.breakGlass) return { allowed: true, breakGlass: true, guest: false, twoStep: true };
  const domain = domainOfEmail(f.email);
  const covered = !!domain && f.verifiedDomains.includes(domain);
  if (covered) return { allowed: false, reason: "sso_required" };
  /* an account the workspace's provider cannot sign in: an outside consultant with their own address */
  return f.guestsMayUsePassword ? { allowed: true, breakGlass: false, guest: true, twoStep: false } : { allowed: false, reason: "guest_refused" };
}

/** What the person is told when a password is refused. Said before the password is looked at. */
export function passwordRefusalMessage(reason: "sso_required" | "guest_refused"): string {
  return reason === "sso_required"
    ? "Your organisation signs in to ResLens through single sign-on. Use \"Sign in with single sign-on\"."
    : "Your organisation only allows sign-in through its own single sign-on, and this account is not part of it. Ask the workspace's administrator.";
}

/* ------------------------------------------------------------ before the switch */

export interface BreakGlassCandidate {
  userId: string;
  name: string;
  status: string;
  workspaceAdmin: boolean;
  breakGlass: boolean;
  /** ResLens's own two-step sign-in is set up for the account */
  hasTwoStep: boolean;
}

/** A break-glass account that would actually work in an emergency. */
export function usableBreakGlass(c: BreakGlassCandidate): boolean {
  return c.breakGlass && c.workspaceAdmin && c.status === "active" && c.hasTwoStep;
}

/**
 * Whether a workspace may make single sign-on the only way in. Each refusal names the one thing to do next.
 * The order is the order an administrator meets them on the page.
 */
export function canRequireSso(f: { verifiedDomains: number; testedWithCurrentSettings: boolean; candidates: readonly BreakGlassCandidate[] }): { ok: true } | { ok: false; error: string } {
  if (f.verifiedDomains < 1) return { ok: false, error: "Verify at least one e-mail domain first." };
  if (!f.testedWithCurrentSettings) return { ok: false, error: "Run a test sign-in first. It has to pass with the settings as they are now." };
  const chosen = f.candidates.filter((c) => c.breakGlass);
  if (!chosen.length) return { ok: false, error: "Choose at least one break-glass account first: a workspace administrator who keeps a password, for the day your identity provider cannot be reached." };
  if (!chosen.some(usableBreakGlass)) {
    const c = chosen[0];
    const why = c.status !== "active" ? "is disabled" : !c.workspaceAdmin ? "is not a workspace administrator" : "has not set up two-step sign-in";
    return { ok: false, error: `No break-glass account would work in an emergency: ${c.name || "the chosen account"} ${why}. A break-glass account must be an active workspace administrator with two-step sign-in set up.` };
  }
  return { ok: true };
}

/**
 * Whether a break-glass account may be taken off the list. The last usable one cannot be, while the workspace
 * requires single sign-on: that would leave nobody able to get in when the provider is down.
 */
export function canRemoveBreakGlass(mode: "off" | "allowed" | "required" | null, candidates: readonly BreakGlassCandidate[], userId: string): { ok: true } | { ok: false; error: string } {
  if (mode !== "required") return { ok: true };
  const left = candidates.filter((c) => c.userId !== userId && usableBreakGlass(c));
  return left.length ? { ok: true } : { ok: false, error: "This is the last break-glass account that would work. Add another, or switch single sign-on back to \"allowed\", before removing it." };
}

/* ------------------------------------------------------------ at the moment of the switch */

/**
 * Whose sessions end when a workspace switches to "required" (patch 6). Everyone the rule now holds to single
 * sign-on: active members with an address in a verified domain who are not break-glass accounts. Their next
 * sign-in goes through the provider, which is what the switch means. Left signed in: the administrator making the
 * switch (ending their session would lose the page they are on, and they have just proved who they are),
 * break-glass accounts, and members outside the domains, whose sign-in the switch does not change.
 */
export function sessionsToEndOnRequire(members: readonly { userId: string; email: string | null; status: string; breakGlass: boolean }[], verifiedDomains: readonly string[], actorId: string): string[] {
  return members
    .filter((m) => m.userId !== actorId && m.status === "active" && !m.breakGlass)
    .filter((m) => { const d = domainOfEmail(m.email); return !!d && verifiedDomains.includes(d); })
    .map((m) => m.userId);
}
