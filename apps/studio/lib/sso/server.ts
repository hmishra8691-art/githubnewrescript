import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { envelopeStatus, guardedFetch, openEnvelope, sealEnvelope } from "@rescript/ai";
import { platformDb } from "@/lib/db";
import { beginOidc, forgetOidcConfigurations, type OidcAttempt, type OidcOptions, type OidcSettings } from "./oidc";
import { settingsHash } from "./decide";
import { isNewAccountRole, type NewAccountRole } from "./provisionRules";

/**
 * SINGLE SIGN-ON, SERVER SIDE (2026-12-14; patch 2): reading a workspace's connection, keeping its secret sealed,
 * and carrying one sign-in attempt across the trip to the provider and back.
 *
 * The attempt (state, nonce, PKCE verifier, which connection, and what it is for) travels in a cookie the browser
 * cannot read, sealed with the server's key, valid for ten minutes and sent only to the callback. Nothing about an
 * attempt is stored in the database.
 */

export const SSO_COOKIE = "rescript_sso";
const ATTEMPT_MS = 10 * 60_000;
const CALLBACK_PATH = "/api/auth/sso/callback";

export interface ConnectionRow {
  id: string; customer_id: string; protocol: "oidc" | "saml"; mode: "off" | "allowed" | "required";
  oidc_issuer: string | null; oidc_client_id: string | null; oidc_client_secret_sealed: string | null; oidc_secret_set_at: string | null;
  create_accounts: boolean; guests_may_use_password: boolean;

  tested_at: string | null; tested_settings_hash: string | null; updated_at: string;
}
export const CONNECTION_COLUMNS = "id, customer_id, protocol, mode, oidc_issuer, oidc_client_id, oidc_client_secret_sealed, oidc_secret_set_at, create_accounts, guests_may_use_password, tested_at, tested_settings_hash, updated_at";

export const missingMigration = (m: string) => /sso_connections|sso_domains|sso_identities|schema cache|does not exist/i.test(m);

/** The app's public address, without which a redirect address cannot be registered at a provider. */
export function ssoBaseUrl(): string | null {
  const v = (process.env.STUDIO_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  return /^https:\/\//.test(v) || (/^http:\/\/localhost(:\d+)?$/.test(v) && process.env.NODE_ENV !== "production") ? v : null;
}
export function ssoRedirectUri(): string | null {
  const b = ssoBaseUrl();
  return b ? `${b}${CALLBACK_PATH}` : null;
}

/** What is missing on this server for single sign-on to work at all, or null. */
export function ssoUnavailable(): string | null {
  if (!ssoBaseUrl()) return "STUDIO_PUBLIC_URL is not set to this app's https address, so there is no redirect address to give a provider.";
  const seal = envelopeStatus();
  if (!seal.ready) return `INTEGRATIONS_SECRET_KEY: ${seal.reason ?? "not set"}. It seals the provider's client secret.`;
  return null;
}

const secretAad = (workspaceId: string) => `sso-client-secret|${workspaceId}`;
export const sealClientSecret = (plain: string, workspaceId: string) => sealEnvelope(plain, secretAad(workspaceId)).sealed;
export const openClientSecret = (sealed: string, workspaceId: string) => openEnvelope(sealed, secretAad(workspaceId));

export async function loadConnection(workspaceId: string): Promise<{ row: ConnectionRow | null; error: string | null }> {
  const { data, error } = await platformDb().from("sso_connections").select(CONNECTION_COLUMNS).eq("customer_id", workspaceId).maybeSingle();
  return { row: (data as unknown as ConnectionRow | null) ?? null, error: error?.message ?? null };
}
export async function loadConnectionById(id: string): Promise<ConnectionRow | null> {
  const { data } = await platformDb().from("sso_connections").select(CONNECTION_COLUMNS).eq("id", id).maybeSingle();
  return (data as unknown as ConnectionRow | null) ?? null;
}

export const currentSettingsHash = (c: ConnectionRow) => settingsHash({ protocol: c.protocol, issuer: c.oidc_issuer, clientId: c.oidc_client_id, secretSetAt: c.oidc_secret_set_at });

/** A connection as the setup page shows it. The secret is never part of it: only whether one is stored, and since when. */
/**
 * What an account created by single sign-on starts with (0130). Read on its own, never with the connection's
 * other columns: on a database the migration has not reached, the connection must still load and sign people in.
 * There the answer is "viewer", which is also what the column defaults to.
 */
export async function newAccountRoleOf(connectionId: string): Promise<NewAccountRole> {
  const { data, error } = await platformDb().from("sso_connections").select("new_account_role").eq("id", connectionId).maybeSingle();
  return !error && isNewAccountRole(data?.new_account_role) ? data.new_account_role : "viewer";
}

export function connectionView(c: ConnectionRow | null, newAccountRole: NewAccountRole = "viewer") {
  if (!c) return null;
  return {
    protocol: c.protocol, mode: c.mode, issuer: c.oidc_issuer, clientId: c.oidc_client_id,
    hasSecret: !!c.oidc_client_secret_sealed, secretSetAt: c.oidc_secret_set_at,
    testedAt: c.tested_at, testedWithCurrentSettings: !!c.tested_at && c.tested_settings_hash === currentSettingsHash(c),
    guestsMayUsePassword: c.guests_may_use_password !== false,
    createAccounts: c.create_accounts === true,
    newAccountRole,
    updatedAt: c.updated_at,
  };
}

export function oidcSettingsOf(c: ConnectionRow): OidcSettings | null {
  if (c.protocol !== "oidc" || !c.oidc_issuer || !c.oidc_client_id || !c.oidc_client_secret_sealed) return null;
  try { return { issuer: c.oidc_issuer, clientId: c.oidc_client_id, clientSecret: openClientSecret(c.oidc_client_secret_sealed, c.customer_id) }; }
  catch { return null; }
}

/**
 * Every request this server makes to a provider (its description, its keys, the token exchange) goes through the
 * guarded fetch: https only, and never to a private or internal address, whatever the provider's own description
 * points at. A workspace administrator chooses the issuer; they must not be able to aim the server at its own network.
 */
export const oidcOptions: OidcOptions = {
  timeoutSeconds: 8,
  fetch: ((input: RequestInfo | URL, init?: RequestInit) => guardedFetch(String(input instanceof Request ? input.url : input), init ?? {}, { allowPrivate: false, maxResponseBytes: 512 * 1024 })) as typeof fetch,
};

export { forgetOidcConfigurations };

/* ------------------------------------------------------------ one attempt, carried in a sealed cookie */

export interface SsoAttempt extends OidcAttempt {
  connectionId: string;
  /** "login": sign the person in. "test": an administrator checking the settings; nobody is signed in. */
  purpose: "login" | "test";
  /** test only: the administrator who started it */
  userId?: string;
  returnTo: string;
  exp: number;
}

export function sealAttempt(a: SsoAttempt): string {
  return sealEnvelope(JSON.stringify(a), "sso-attempt").sealed;
}
export function readAttempt(req: NextRequest, now = Date.now()): SsoAttempt | null {
  const raw = req.cookies.get(SSO_COOKIE)?.value;
  if (!raw) return null;
  try {
    const a = JSON.parse(openEnvelope(raw, "sso-attempt")) as SsoAttempt;
    if (!a || typeof a.state !== "string" || typeof a.nonce !== "string" || typeof a.verifier !== "string" || typeof a.connectionId !== "string") return null;
    if (a.purpose !== "login" && a.purpose !== "test") return null;
    if (!(Number(a.exp) > now)) return null;
    return a;
  } catch { return null; }
}
export function setAttemptCookie(res: NextResponse, sealed: string): void {
  res.cookies.set(SSO_COOKIE, sealed, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth/sso", maxAge: ATTEMPT_MS / 1000 });
}
export function clearAttemptCookie(res: NextResponse): void {
  res.cookies.set(SSO_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth/sso", maxAge: 0 });
}

/** Begin an attempt against a connection: the provider's address to send the browser to, and the cookie to set. */
export async function startAttempt(c: ConnectionRow, what: { purpose: "login" | "test"; userId?: string; returnTo: string }): Promise<{ ok: true; url: string; cookie: string } | { ok: false; code: string; message: string; detail: string }> {
  const redirect = ssoRedirectUri();
  const settings = oidcSettingsOf(c);
  if (!redirect || !settings) return { ok: false, code: "not_configured", message: "Single sign-on is not fully set up.", detail: !redirect ? "no public address" : "the connection has no usable settings" };
  const begun = await beginOidc(settings, redirect, oidcOptions);
  if (!begun.ok) return begun;
  return { ok: true, url: begun.url, cookie: sealAttempt({ ...begun.attempt, connectionId: c.id, purpose: what.purpose, userId: what.userId, returnTo: what.returnTo, exp: Date.now() + ATTEMPT_MS }) };
}
