/**
 * SINGLE SIGN-ON: THE SENTENCES (2026-12-14). No imports, so the sign-in and setup pages can use them in the browser.
 *
 * A redirect back from the provider carries a short code in the address, never the sentence: an address that could
 * put arbitrary words on an administrator's screen would be a way to lie to them.
 */

export type SsoRefusal =
  | "sso_off" | "no_email" | "email_unverified" | "domain_not_verified" | "no_account" | "other_workspace" | "disabled" | "identity_conflict";

export type SsoOutcomeCode =
  | SsoRefusal
  | "passed" | "attempt_expired" | "not_configured" | "wrong_person"
  | "provider_unreachable" | "provider_misconfigured" | "provider_refused" | "answer_rejected" | "no_identity" | "session_failed"
  /* patch 4: the provider's answer was good and the person is new, but their account could not be made */
  | "account_not_created";

const ADMIN: Record<SsoOutcomeCode, string> = {
  passed: "The test sign-in worked: the provider answered, the answer was verified, and the address is one this workspace would sign in.",
  sso_off: "Single sign-on is switched off for this workspace.",
  no_email: "The provider's answer carried no e-mail address. Add the email claim (Okta, Google) or make sure the sign-in name is an address (Entra).",
  email_unverified: "The provider says this e-mail address is not verified.",
  domain_not_verified: "The address the provider sent is not in a domain this workspace has verified. Verify the domain first.",
  no_account: "The provider's answer is valid, but nobody in this workspace has that e-mail address yet. Invite them, or switch on \"Create accounts on first sign-in\".",
  other_workspace: "The account with that address belongs to a different workspace.",
  disabled: "That account is disabled in ResLens.",
  identity_conflict: "The account with that address is already tied to a different person at this provider.",
  attempt_expired: "The sign-in took longer than ten minutes, or was started in another browser. Start it again.",
  not_configured: "Single sign-on is not fully set up on this server (the public address or the secret key is missing).",
  wrong_person: "The provider signed in a different person from the administrator who started the test. Sign out of the provider and try again.",
  provider_unreachable: "The identity provider could not be reached. Check the issuer address; if it is right, the provider may be down.",
  provider_misconfigured: "The issuer address does not describe an OpenID Connect provider, or describes a different one. Copy the issuer exactly as your provider shows it.",
  provider_refused: "The identity provider refused the sign-in. The usual causes are a wrong client ID or secret, a redirect address that does not match, or a user who is not assigned to the application.",
  answer_rejected: "The identity provider's answer could not be verified, so nobody was signed in.",
  no_identity: "The identity provider's answer did not say who signed in.",
  session_failed: "The provider's answer was accepted, but the ResLens session could not be created. Try again.",
  account_not_created: "The provider's answer was accepted and the person is new, but their ResLens account could not be created. The security log has the reason.",
};

const KNOWN = new Set(Object.keys(ADMIN));
export function isSsoOutcomeCode(v: unknown): v is SsoOutcomeCode {
  return typeof v === "string" && KNOWN.has(v);
}

/** For the administrator running a test, and for the security log: the precise reason. */
export function adminMessage(code: SsoOutcomeCode): string {
  return ADMIN[code];
}

/**
 * For the person signing in. One sentence for every reason that would tell a stranger which addresses or
 * workspaces exist; the precise reason is in the workspace's security log.
 */
export function personMessage(code: SsoOutcomeCode): string {
  if (code === "disabled") return "This account has been disabled. Please contact your administrator.";
  if (code === "attempt_expired") return "That sign-in took too long or was started in another browser. Please start again.";
  if (code === "provider_unreachable") return "Your organisation's sign-in service could not be reached. Try again in a moment.";
  if (code === "session_failed") return "Sign-in failed. Please try again.";
  if (code === "account_not_created") return "Your organisation's sign-in worked, but your ResLens account could not be set up. Please tell your workspace administrator.";
  return "Single sign-on did not sign you in. Ask your workspace administrator to check that you have a ResLens account and that your address is covered.";
}

export function refusalMessage(reason: SsoRefusal, audience: "person" | "administrator"): string {
  return audience === "administrator" ? adminMessage(reason) : personMessage(reason);
}
