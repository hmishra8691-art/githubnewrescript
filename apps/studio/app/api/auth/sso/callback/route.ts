import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { deviceOf, ipHashOf, loadPolicies, sessionIdFrom, setSessionCookie } from "@/lib/authServer";
import { audit, isFailure, userForSession } from "@/lib/guard";
import { decideSsoSignIn, safeReturnPath, type SsoFacts } from "@/lib/sso/decide";
import { completeOidc } from "@/lib/sso/oidc";
import { createSsoAccount } from "@/lib/sso/provision";
import type { SsoOutcomeCode } from "@/lib/sso/messages";
import { clearAttemptCookie, currentSettingsHash, loadConnectionById, newAccountRoleOf, oidcOptions, oidcSettingsOf, readAttempt, ssoBaseUrl, ssoRedirectUri, type ConnectionRow, type SsoAttempt } from "@/lib/sso/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SINGLE SIGN-ON: THE PROVIDER'S ANSWER (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 2).
 *
 *   GET ?code=&state=   the browser, sent back by the workspace's identity provider
 *
 * NO SESSION, BY DESIGN: this is the request that creates one. What authenticates it is the pair the route checks
 * before anything else: the sealed attempt cookie this browser was given when it left (ten minutes, unreadable and
 * unforgeable without the server's key) and the provider's signed answer, verified against that attempt's own
 * one-time values. Without both, nobody is signed in and nothing is written but a refusal in the security log.
 *
 * It always ends in a redirect, carrying a short code and never a sentence:
 *   a test sign-in  -> /security/sso?test=<code>     (the administrator who started it must still be signed in)
 *   a sign-in       -> where the person was going, or /login?sso=<code> when it was refused
 *
 * A FIRST SIGN-IN BY SOMEONE NEW (patch 4). When the workspace creates accounts, a person its provider vouches
 * for, in a domain it has proved, with no ResLens account, gets one here (lib/sso/provision.ts), with the role
 * the workspace chose for new accounts, and is signed in. A test sign-in never creates anything.
 */

function to(req: NextRequest, path: string): NextResponse {
  /* the app's own public address when it is set; otherwise the address this request arrived at, so that a server
     which is not set up for single sign-on still answers with a redirect to its sign-in page and not an error */
  const res = NextResponse.redirect(new URL(path, ssoBaseUrl() ?? req.nextUrl.origin), { status: 303 });
  res.headers.set("cache-control", "no-store");
  clearAttemptCookie(res);
  return res;
}

async function factsFor(c: ConnectionRow, identity: SsoFacts["identity"]): Promise<SsoFacts> {
  const db = platformDb();
  const [{ data: domains }, { data: link }] = await Promise.all([
    db.from("sso_domains").select("domain").eq("customer_id", c.customer_id).eq("status", "verified"),
    db.from("sso_identities").select("user_id").eq("connection_id", c.id).eq("subject", identity.subject).maybeSingle(),
  ]);
  let linked: SsoFacts["linked"] = null;
  if (link?.user_id) {
    const { data: p } = await db.from("profiles").select("id, customer_id, status").eq("id", link.user_id).maybeSingle();
    if (p) linked = { userId: p.id, workspaceId: p.customer_id ?? null, status: p.status };
  }
  let byEmail: SsoFacts["byEmail"] = null;
  if (identity.email) {
    const { data: p } = await db.from("profiles").select("id, customer_id, status").eq("email", identity.email).maybeSingle();
    /* an account that never confirmed its address (0133) is not "the account with this address": the provider's
       word for the address outranks an unproved claim to it. It is removed before a new one is made (provision.ts). */
    if (p && p.status !== "pending") {
      const { data: theirs } = await db.from("sso_identities").select("subject").eq("connection_id", c.id).eq("user_id", p.id).maybeSingle();
      byEmail = { userId: p.id, workspaceId: p.customer_id ?? null, status: p.status, linkedSubject: theirs?.subject ?? null };
    }
  }
  return { connection: { id: c.id, workspaceId: c.customer_id, mode: c.mode, createAccounts: c.create_accounts === true }, verifiedDomains: (domains ?? []).map((d) => d.domain), identity, linked, byEmail };
}

export async function GET(req: NextRequest) {
  const attempt = readAttempt(req);
  if (!attempt) return to(req, "/login?sso=attempt_expired");
  const connection = await loadConnectionById(attempt.connectionId);
  const settings = connection ? oidcSettingsOf(connection) : null;
  const redirectUri = ssoRedirectUri();
  if (!connection || !settings || !redirectUri) return to(req, attempt.purpose === "test" ? "/security/sso?test=not_configured" : "/login?sso=not_configured");

  /* the address the provider sent the browser to is rebuilt from the app's own public address: behind a proxy the
     request's own URL may name an internal host, and the exchange must present exactly the registered redirect */
  const returned = new URL(`${redirectUri}${req.nextUrl.search}`);
  const result = await completeOidc(settings, returned, attempt, oidcOptions);
  return attempt.purpose === "test" ? finishTest(req, attempt, connection, result) : finishLogin(req, attempt, connection, result);
}

type Completed = Awaited<ReturnType<typeof completeOidc>>;

async function finishTest(req: NextRequest, attempt: SsoAttempt, c: ConnectionRow, result: Completed): Promise<NextResponse> {
  /* a test belongs to the administrator who started it, in the browser they started it in */
  const admin = await userForSession(sessionIdFrom(req));
  if (isFailure(admin) || admin.userId !== attempt.userId) return to(req, "/login?sso=attempt_expired");
  const log = (action: "sso.test_passed" | "sso.test_failed", detail: Record<string, unknown>) =>
    audit({ req, action, userId: admin.userId, sessionId: admin.sessionId, customerId: c.customer_id, entity: "sso_connection", entityId: c.id, detail });

  if (!result.ok) {
    await log("sso.test_failed", { code: result.code, why: result.detail.slice(0, 200) });
    return to(req, `/security/sso?test=${result.code}`);
  }
  const decision = decideSsoSignIn(await factsFor(c, result.identity), "test");
  /* an address with no account passes where the workspace creates accounts; the test itself creates none */
  if (!decision.ok) {
    await log("sso.test_failed", { code: decision.reason, email: result.identity.email });
    return to(req, `/security/sso?test=${decision.reason}`);
  }
  const { error } = await platformDb().from("sso_connections").update({ tested_at: new Date().toISOString(), tested_settings_hash: currentSettingsHash(c) }).eq("id", c.id);
  if (error) return to(req, "/security/sso?test=session_failed");
  await log("sso.test_passed", { email: result.identity.email });
  return to(req, "/security/sso?test=passed");
}

async function finishLogin(req: NextRequest, attempt: SsoAttempt, c: ConnectionRow, result: Completed): Promise<NextResponse> {
  const ipHash = ipHashOf(req);
  const refuse = async (code: SsoOutcomeCode, detail: Record<string, unknown>) => {
    await audit({ req, action: "sso.login_refused", userId: null, ipHash, customerId: c.customer_id, entity: "sso_connection", entityId: c.id, detail: { code, ...detail } });
    return to(req, `/login?sso=${code}`);
  };
  if (!result.ok) return refuse(result.code, { why: result.detail.slice(0, 200) });

  let decision = decideSsoSignIn(await factsFor(c, result.identity), "login");
  if (!decision.ok) return refuse(decision.reason, { identifier: result.identity.email });

  const db = platformDb();
  const now = new Date().toISOString();
  let createdAs: { role: string | null; invited: boolean; asAdmin: boolean } | null = null;
  let userId: string;
  if (decision.create) {
    const made = await createSsoAccount({ workspaceId: c.customer_id, email: result.identity.email!, name: result.identity.name ?? null, newAccountRole: await newAccountRoleOf(c.id), connectionId: c.id });
    if (made.ok) {
      userId = made.userId;
      createdAs = { role: made.role, invited: made.invited, asAdmin: made.asAdmin };
      await audit({ req, action: "sso.account_created", userId: made.userId, ipHash, customerId: c.customer_id, entity: "profile", entityId: made.userId,
        detail: { email: result.identity.email, role: made.role ?? "baseline", invited: made.invited, asAdmin: made.asAdmin } });
    } else if (made.raced) {
      /* two first sign-ins at once: the other one made the account. Decide again from what is there now. */
      decision = decideSsoSignIn(await factsFor(c, result.identity), "login");
      if (!decision.ok) return refuse(decision.reason, { identifier: result.identity.email });
      if (decision.create) return refuse("session_failed", { identifier: result.identity.email, why: made.why.slice(0, 200) });
      userId = decision.userId;
    } else {
      console.error("[rescript:sso] an account could not be created on first sign-in", { connectionId: c.id, why: made.why.slice(0, 300) });
      return refuse("account_not_created", { identifier: result.identity.email, why: made.why.slice(0, 200) });
    }
  } else {
    userId = decision.userId;
  }
  if (decision.link) {
    const { error } = await db.from("sso_identities").insert({ connection_id: c.id, user_id: userId, subject: result.identity.subject, email: result.identity.email });
    /* two first sign-ins at once, or the account was tied to someone else a moment ago */
    if (error && !/duplicate key/i.test(error.message)) return refuse("session_failed", { why: error.message.slice(0, 200) });
    if (error) {
      const { data: now2 } = await db.from("sso_identities").select("user_id").eq("connection_id", c.id).eq("subject", result.identity.subject).maybeSingle();
      if (now2?.user_id !== userId) return refuse("identity_conflict", { identifier: result.identity.email });
    }
  } else {
    await db.from("sso_identities").update({ last_seen_at: now, email: result.identity.email }).eq("connection_id", c.id).eq("subject", result.identity.subject);
  }

  const { data: account } = await db.from("profiles").select("id, customer_id, locked_until").eq("id", userId).maybeSingle();
  if (!account) return refuse("no_account", { identifier: result.identity.email });
  const policies = await loadPolicies(account.customer_id ?? null);
  const device = deviceOf(req);
  /*
   * The same session a password sign-in creates, through the same function. One difference: an existing session is
   * always replaced. The password form can ask "sign in here and end the other session?"; this request is a
   * redirect from the provider and has nobody to ask, and refusing would leave the person with no way in.
   */
  const { data: rows, error: loginErr } = await db.rpc("rescript_login", {
    p_user: account.id,
    p_stale_seconds: policies.session.staleAfterSeconds,
    p_absolute_seconds: policies.session.absoluteLifetimeSeconds,
    p_lifetime_seconds: policies.session.absoluteLifetimeSeconds,
    p_force: true,
    p_user_agent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
    p_ip_hash: ipHash,
    p_device_label: device,
  });
  const session = (Array.isArray(rows) ? rows[0] : rows) as { outcome: string; session_id: string | null } | null;
  if (loginErr || !session?.session_id) {
    console.error("[rescript:sso] session could not be created", { error: loginErr?.message, outcome: session?.outcome });
    return refuse("session_failed", { why: (loginErr?.message ?? `outcome ${session?.outcome}`).slice(0, 200) });
  }
  if (account.locked_until) await db.from("profiles").update({ locked_until: null, updated_at: now }).eq("id", account.id);
  await audit({
    req, action: session.outcome === "taken_over" ? "session.taken_over" : "user.logged_in",
    userId: account.id, sessionId: session.session_id, ipHash, customerId: account.customer_id,
    detail: { device, via: "sso", ...(decision.link ? { firstSso: true } : {}), ...(createdAs ? { newAccount: true } : {}) },
  });
  await db.rpc("rescript_claim_invitations", { p_user: account.id });

  const res = to(req, safeReturnPath(attempt.returnTo));
  setSessionCookie(res, session.session_id, policies.session.absoluteLifetimeSeconds);
  return res;
}
