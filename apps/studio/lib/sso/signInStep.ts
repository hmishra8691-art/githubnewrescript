/**
 * THE SIGN-IN PAGE, E-MAIL FIRST (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 3).
 *
 * The page asks the server one thing about the address typed (does its organisation use single sign-on, and has it
 * switched passwords off) and from that decides what to show. Nothing here is the rule: the server refuses a
 * password where single sign-on is required whatever this page showed.
 */

/** What the server said about an address; null while it has not been asked, or for a User ID. */
export interface SsoProbe { email: string; sso: boolean; required: boolean }

export const looksLikeEmail = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/** The probe that applies to what is in the box now: one made for a different address says nothing. */
export function probeFor(identifier: string, probe: SsoProbe | null): SsoProbe | null {
  return probe && probe.email === identifier.trim().toLowerCase() ? probe : null;
}

export interface SignInView {
  showPassword: boolean;
  /** what the main button does */
  primary: "password" | "sso";
  /** a second button, "Continue with single sign-on", beside the password */
  offerSso: boolean;
  /** "Use a password instead": for break-glass accounts and accounts outside the organisation's domain */
  offerPasswordInstead: boolean;
}

export function signInView(identifier: string, probe: SsoProbe | null, passwordInstead: boolean): SignInView {
  const p = probeFor(identifier, probe);
  if (!p?.sso) return { showPassword: true, primary: "password", offerSso: false, offerPasswordInstead: false };
  if (!p.required) return { showPassword: true, primary: "password", offerSso: true, offerPasswordInstead: false };
  return passwordInstead
    ? { showPassword: true, primary: "password", offerSso: true, offerPasswordInstead: false }
    : { showPassword: false, primary: "sso", offerSso: false, offerPasswordInstead: true };
}

/**
 * What pressing the main button (or Enter) does.
 *   "ask"       the address has not been asked about and no password was typed: ask first, then decide again
 *   "sso"       go to the organisation's sign-in page
 *   "password"  send the password
 * A typed password is sent without asking first: for nearly everyone that is the whole sign-in, and where it is
 * not allowed the server says so and the page switches over.
 */
export function submitStep(identifier: string, password: string, probe: SsoProbe | null, passwordInstead: boolean): "ask" | "sso" | "password" {
  const view = signInView(identifier, probe, passwordInstead);
  if (view.primary === "sso") return "sso";
  if (password) return "password";
  if (!looksLikeEmail(identifier)) return "password";
  const p = probeFor(identifier, probe);
  if (!p) return "ask";
  return p.sso ? "sso" : "password";
}
