import { createHash } from "node:crypto";
import { domainOfEmail } from "./domains.ts";

/**
 * SINGLE SIGN-ON: WHO A PROVIDER'S ANSWER MAY SIGN IN (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 2).
 *
 * The exchange (oidc.ts) establishes who the provider says the person is. Whether that person gets a ResLens
 * session is decided here, from facts the route has read: the workspace's connection and verified domains, the
 * account the provider's id is already tied to, and the account with that e-mail address.
 *
 * The rule that keeps one customer out of another's workspace is the domain check: a provider can vouch only for
 * addresses in domains ITS OWN workspace has proved, however valid its signature.
 */

export interface SsoFacts {
  connection: {
    id: string; workspaceId: string; mode: "off" | "allowed" | "required";
    /** patch 4: someone the provider vouches for, in a verified domain, with no ResLens account yet, gets one */
    createAccounts?: boolean;
  };
  /** domains with status "verified" for the connection's workspace */
  verifiedDomains: readonly string[];
  identity: { subject: string; email: string | null; emailVerified: boolean | null; name?: string | null };
  /** the account this provider id was tied to at an earlier sign-in, if any */
  linked: { userId: string; workspaceId: string | null; status: string } | null;
  /** the account with this e-mail address, if any */
  byEmail: { userId: string; workspaceId: string | null; status: string; linkedSubject: string | null } | null;
}

export type { SsoRefusal } from "./messages.ts";
import type { SsoRefusal } from "./messages.ts";

export type SsoDecision =
  | { ok: true; userId: string; /** tie this provider id to the account now (first sign-in) */ link: boolean; create?: undefined }
  /**
   * Nobody has this address yet and the workspace creates accounts on first sign-in (patch 4). Everything that
   * guards an existing account has already been passed: the workspace's own provider signed the answer, and the
   * address is in a domain the workspace has proved. On a test sign-in nothing is created; it only passes.
   */
  | { ok: true; create: true; userId: null; link: true }
  | { ok: false; reason: SsoRefusal };

export function decideSsoSignIn(f: SsoFacts, purpose: "login" | "test" = "login"): SsoDecision {
  /* a test sign-in is how an administrator finds out whether the settings work BEFORE switching it on */
  if (purpose === "login" && f.connection.mode === "off") return { ok: false, reason: "sso_off" };
  if (!f.identity.email) return { ok: false, reason: "no_email" };
  if (f.identity.emailVerified === false) return { ok: false, reason: "email_unverified" };
  const domain = domainOfEmail(f.identity.email);
  if (!domain || !f.verifiedDomains.includes(domain)) return { ok: false, reason: "domain_not_verified" };

  /* known by the provider's own id: the address may have changed since, the person has not */
  if (f.linked) {
    if (f.linked.workspaceId !== f.connection.workspaceId) return { ok: false, reason: "other_workspace" };
    if (f.linked.status !== "active") return { ok: false, reason: "disabled" };
    return { ok: true, userId: f.linked.userId, link: false };
  }
  if (!f.byEmail) return f.connection.createAccounts ? { ok: true, create: true, userId: null, link: true } : { ok: false, reason: "no_account" };
  if (f.byEmail.workspaceId !== f.connection.workspaceId) return { ok: false, reason: "other_workspace" };
  if (f.byEmail.status !== "active") return { ok: false, reason: "disabled" };
  /* the address is taken by an account already tied to someone else at this provider: a recycled address */
  if (f.byEmail.linkedSubject && f.byEmail.linkedSubject !== f.identity.subject) return { ok: false, reason: "identity_conflict" };
  return { ok: true, userId: f.byEmail.userId, link: true };
}

export { refusalMessage } from "./messages.ts";

/* ------------------------------------------------------------ the connection's settings */

export interface OidcSettingsInput { issuer?: unknown; clientId?: unknown; clientSecret?: unknown }

export type SettingsCheck =
  | { ok: true; issuer: string; clientId: string; /** undefined = keep the stored secret */ clientSecret: string | undefined }
  | { ok: false; error: string };

/** The provider's details as typed. The secret may be left empty to keep the one already stored. */
export function checkOidcSettings(input: OidcSettingsInput, hasStoredSecret: boolean): SettingsCheck {
  const issuerRaw = String(input.issuer ?? "").trim().replace(/\/+$/, "");
  const clientId = String(input.clientId ?? "").trim();
  const secret = typeof input.clientSecret === "string" ? input.clientSecret.trim() : "";
  if (!issuerRaw) return { ok: false, error: "Enter the issuer address your provider shows, for example https://acme.okta.com." };
  let url: URL;
  try { url = new URL(issuerRaw); } catch { return { ok: false, error: "The issuer is a web address starting with https://." }; }
  if (url.protocol !== "https:") return { ok: false, error: "The issuer must start with https://." };
  if (url.username || url.password || url.search || url.hash) return { ok: false, error: "The issuer is an address only: no user name, query string or fragment." };
  if (issuerRaw.length > 500) return { ok: false, error: "That issuer address is too long." };
  if (/\/\.well-known\//.test(url.pathname)) return { ok: false, error: "Enter the issuer itself, without the /.well-known/openid-configuration part." };
  if (!clientId) return { ok: false, error: "Enter the client ID from your provider." };
  if (clientId.length > 300) return { ok: false, error: "That client ID is too long." };
  if (!secret && !hasStoredSecret) return { ok: false, error: "Enter the client secret from your provider." };
  if (secret.length > 2000) return { ok: false, error: "That client secret is too long." };
  return { ok: true, issuer: issuerRaw, clientId, clientSecret: secret || undefined };
}

/**
 * A fingerprint of the settings a test sign-in ran with. "Required" needs a test that passed with the settings as
 * they are now, so any change to the provider's details must change this. The secret itself is not in it; the time
 * it was last set is.
 */
export function settingsHash(c: { protocol: string; issuer: string | null; clientId: string | null; secretSetAt: string | null }): string {
  return createHash("sha256").update([c.protocol, c.issuer ?? "", c.clientId ?? "", c.secretSetAt ?? ""].join("\n")).digest("hex").slice(0, 32);
}

/** Where the browser goes after signing in: a path inside this app, or the front page. */
export function safeReturnPath(raw: unknown): string {
  const s = typeof raw === "string" ? raw : "";
  if (!s.startsWith("/") || s.startsWith("//") || s.includes("\\") || /[\r\n]/.test(s) || s.length > 500) return "/";
  if (s.startsWith("/api/") || s.startsWith("/login")) return "/";
  return s;
}
