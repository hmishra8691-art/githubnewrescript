import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { audit, isFailure, requireUser } from "@/lib/guard";
import { checkOidcSettings } from "@/lib/sso/decide";
import { isNewAccountRole } from "@/lib/sso/provisionRules";
import { canRequireSso, sessionsToEndOnRequire } from "@/lib/sso/required";
import { breakGlassCandidates } from "@/lib/sso/requiredServer";
import {
  connectionView, forgetOidcConfigurations, loadConnection, newAccountRoleOf, missingMigration, sealClientSecret, setAttemptCookie, ssoRedirectUri,
  ssoUnavailable, startAttempt, CONNECTION_COLUMNS, type ConnectionRow,
} from "@/lib/sso/server";
import { endSessionsOf } from "@/lib/workspace/memberServer";
import { workspaceAdminScope } from "@/lib/workspaceAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SINGLE SIGN-ON: A WORKSPACE'S PROVIDER (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 2).
 *
 *   GET                              the connection (never its secret), the redirect address to register at the
 *                                    provider, and whether this server can do single sign-on at all
 *   PUT { issuer, clientId, clientSecret? }   save the provider's details; an empty secret keeps the stored one
 *   PUT { mode: "off" | "allowed" | "required" }
 *                                    switch it. "allowed" needs a verified domain and a test that passed with the
 *                                    settings as they are. "required" (passwords off, patch 3) needs those and a
 *                                    break-glass account that would work: an active workspace administrator with
 *                                    two-step sign-in set up (lib/sso/required.ts). Going back is never refused.
 *   PUT { guestsMayUsePassword }     under "required": whether accounts outside the verified domains keep a password
 *   PUT { createAccounts?, newAccountRole? }   whether a first sign-in by someone new creates their account, and
 *                                    the role it starts with on the workspace's projects (patch 4, migration 0130)
 *   POST { action: "test" }          start a test sign-in: answers with the provider's address to open. Nobody is
 *                                    signed in by a test; its result is written to the connection and the log.
 *   ?workspace=<id>                  a platform administrator only
 *
 * WHO. A workspace administrator for their own workspace, a platform administrator for any.
 */

const MIGRATION = { error: "Single sign-on needs migration 0127 applied to this database.", code: "migration_required" };
const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const { row, error } = await loadConnection(scope.workspaceId);
  if (error) return noStore(missingMigration(error) ? MIGRATION : { error }, missingMigration(error) ? 503 : 500);
  return noStore({ workspaceId: scope.workspaceId, connection: connectionView(row, row ? await newAccountRoleOf(row.id) : "viewer"), redirectUri: ssoRedirectUri(), unavailable: ssoUnavailable() });
}

export async function PUT(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return noStore({ error: "Send the request as JSON." }, 400);
  const unavailable = ssoUnavailable();
  if (unavailable) return noStore({ error: `Single sign-on cannot be set up on this server yet. ${unavailable}`, code: "not_configured" }, 503);

  const db = platformDb();
  const { row: existing, error: loadErr } = await loadConnection(scope.workspaceId);
  if (loadErr) return noStore(missingMigration(loadErr) ? MIGRATION : { error: loadErr }, missingMigration(loadErr) ? 503 : 500);

  /* ---- the switch */
  if (body.mode !== undefined) {
    const mode = String(body.mode);
    if (mode !== "off" && mode !== "allowed" && mode !== "required") return noStore({ error: "mode is \"off\", \"allowed\" or \"required\"." }, 400);
    if (!existing) return noStore({ error: "Enter the provider's details first." }, 409);
    if (mode !== "off") {
      const view = connectionView(existing)!;
      const { count } = await db.from("sso_domains").select("id", { count: "exact", head: true }).eq("customer_id", scope.workspaceId).eq("status", "verified");
      if (mode === "allowed") {
        if (!view.testedWithCurrentSettings) return noStore({ error: "Run a test sign-in first. It has to pass with the settings as they are now." }, 409);
        if (!count) return noStore({ error: "Verify at least one e-mail domain first: single sign-on only signs in addresses in a verified domain." }, 409);
      } else {
        /* passwords off: refused unless somebody could still get in on the day the provider cannot be reached */
        const cands = await breakGlassCandidates(scope.workspaceId);
        if (cands.error) return noStore(cands.migration ? { error: "Requiring single sign-on needs migration 0128 applied to this database.", code: "migration_required" } : { error: cands.error }, cands.migration ? 503 : 500);
        const may = canRequireSso({ verifiedDomains: count ?? 0, testedWithCurrentSettings: view.testedWithCurrentSettings, candidates: cands.rows });
        if (!may.ok) return noStore({ error: may.error, code: "not_ready" }, 409);
      }
    }
    const { data, error } = await db.from("sso_connections").update({ mode, updated_by: user.userId }).eq("id", existing.id).select(CONNECTION_COLUMNS).maybeSingle();
    if (error) return noStore({ error: error.message }, 500);
    /*
     * Patch 6: "required" takes effect now, not when each person's session happens to run out. Everyone the
     * switch holds to single sign-on is signed out (lib/sso/required.ts says who, and who is spared).
     */
    let sessionsEnded = 0;
    if (mode === "required" && existing.mode !== "required") {
      const [members, flags, domains] = await Promise.all([
        db.from("profiles").select("id, email, status").eq("customer_id", scope.workspaceId),
        db.from("profiles").select("id, sso_break_glass").eq("customer_id", scope.workspaceId),
        db.from("sso_domains").select("domain").eq("customer_id", scope.workspaceId).eq("status", "verified"),
      ]);
      const glass = new Set((flags.data ?? []).filter((f) => f.sso_break_glass === true).map((f) => String(f.id)));
      const ids = sessionsToEndOnRequire((members.data ?? []).map((m) => ({ userId: String(m.id), email: (m.email as string | null) ?? null, status: String(m.status ?? ""), breakGlass: glass.has(String(m.id)) })), (domains.data ?? []).map((d) => String(d.domain)), user.userId);
      for (const id of ids) sessionsEnded += await endSessionsOf(id, user.userId);
    }
    if (existing.mode !== mode) {
      await audit({ req, action: "sso.mode_changed", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "sso_connection", entityId: existing.id, detail: { from: existing.mode, to: mode, ...(mode === "required" ? { sessionsEnded } : {}) } });
    }
    return noStore({ ok: true, connection: connectionView(data as unknown as ConnectionRow, await newAccountRoleOf(existing.id)) });
  }

  /* ---- people who are new: whether their first sign-in creates an account, and what it starts with (patch 4) */
  if (body.createAccounts !== undefined || body.newAccountRole !== undefined) {
    if (body.createAccounts !== undefined && typeof body.createAccounts !== "boolean") return noStore({ error: "createAccounts is true or false." }, 400);
    if (body.newAccountRole !== undefined && !isNewAccountRole(body.newAccountRole)) return noStore({ error: "newAccountRole is none, viewer, reviewer, editor or baseline." }, 400);
    if (!existing) return noStore({ error: "Enter the provider's details first." }, 409);
    const before = { create: existing.create_accounts === true, role: await newAccountRoleOf(existing.id) };
    const patch: Record<string, unknown> = { updated_by: user.userId };
    if (typeof body.createAccounts === "boolean") patch.create_accounts = body.createAccounts;
    if (body.newAccountRole !== undefined) patch.new_account_role = body.newAccountRole;
    const { data, error } = await db.from("sso_connections").update(patch).eq("id", existing.id).select(CONNECTION_COLUMNS).maybeSingle();
    if (error) {
      const missing = /new_account_role|schema cache/i.test(error.message);
      return noStore(missing ? { error: "Choosing what a new account starts with needs migration 0130 applied to this database.", code: "migration_required" } : { error: error.message }, missing ? 503 : 500);
    }
    const saved = data as unknown as ConnectionRow;
    const after = { create: saved.create_accounts === true, role: await newAccountRoleOf(saved.id) };
    if (before.create !== after.create || before.role !== after.role) {
      await audit({ req, action: "sso.provisioning_changed", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "sso_connection", entityId: existing.id, detail: { createAccounts: after.create, newAccountRole: after.role, was: before } });
    }
    return noStore({ ok: true, connection: connectionView(saved, after.role) });
  }

  /* ---- accounts outside the organisation's domains, when single sign-on is required */
  if (body.guestsMayUsePassword !== undefined) {
    if (typeof body.guestsMayUsePassword !== "boolean") return noStore({ error: "guestsMayUsePassword is true or false." }, 400);
    if (!existing) return noStore({ error: "Enter the provider's details first." }, 409);
    const allowed = body.guestsMayUsePassword;
    const { data, error } = await db.from("sso_connections").update({ guests_may_use_password: allowed, updated_by: user.userId }).eq("id", existing.id).select(CONNECTION_COLUMNS).maybeSingle();
    if (error) return noStore({ error: error.message }, 500);
    if ((existing.guests_may_use_password !== false) !== allowed) {
      await audit({ req, action: "sso.guests_changed", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "sso_connection", entityId: existing.id, detail: { allowed } });
    }
    return noStore({ ok: true, connection: connectionView(data as unknown as ConnectionRow, await newAccountRoleOf(existing.id)) });
  }

  /* ---- the provider's details */
  const checked = checkOidcSettings({ issuer: body.issuer, clientId: body.clientId, clientSecret: body.clientSecret }, !!existing?.oidc_client_secret_sealed);
  if (!checked.ok) return noStore({ error: checked.error }, 400);
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { protocol: "oidc", oidc_issuer: checked.issuer, oidc_client_id: checked.clientId, updated_by: user.userId };
  if (checked.clientSecret !== undefined) {
    patch.oidc_client_secret_sealed = sealClientSecret(checked.clientSecret, scope.workspaceId);
    patch.oidc_secret_set_at = now;
  }
  const changed = !existing || existing.oidc_issuer !== checked.issuer || existing.oidc_client_id !== checked.clientId || checked.clientSecret !== undefined;
  /* changed details have not been tested: a connection that was on goes back to off until a test passes again */
  if (changed && existing && existing.mode !== "off") patch.mode = "off";
  const write = existing
    ? db.from("sso_connections").update(patch).eq("id", existing.id)
    : db.from("sso_connections").insert({ ...patch, customer_id: scope.workspaceId, created_by: user.userId });
  const { data, error } = await write.select(CONNECTION_COLUMNS).maybeSingle();
  if (error) return noStore(missingMigration(error.message) ? MIGRATION : { error: error.message }, missingMigration(error.message) ? 503 : 500);
  forgetOidcConfigurations();
  const saved = data as unknown as ConnectionRow;
  if (changed) {
    await audit({
      req, action: "sso.connection_saved", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "sso_connection", entityId: saved.id,
      /* the issuer and client id are not secret; the secret is never written anywhere but sealed in its column */
      detail: { protocol: "oidc", issuer: checked.issuer, clientId: checked.clientId, secretChanged: checked.clientSecret !== undefined, ...(patch.mode === "off" ? { switchedOff: true } : {}) },
    });
  }
  return noStore({ ok: true, connection: connectionView(saved, await newAccountRoleOf(saved.id)), switchedOff: patch.mode === "off" });
}

export async function POST(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (body?.action !== "test") return noStore({ error: "action is \"test\"." }, 400);
  const unavailable = ssoUnavailable();
  if (unavailable) return noStore({ error: `Single sign-on cannot be tested on this server yet. ${unavailable}`, code: "not_configured" }, 503);
  const { row, error } = await loadConnection(scope.workspaceId);
  if (error) return noStore(missingMigration(error) ? MIGRATION : { error }, missingMigration(error) ? 503 : 500);
  if (!row) return noStore({ error: "Enter the provider's details first." }, 409);

  const started = await startAttempt(row, { purpose: "test", userId: user.userId, returnTo: "/security/sso" });
  if (!started.ok) {
    await audit({ req, action: "sso.test_failed", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "sso_connection", entityId: row.id, detail: { code: started.code, at: "start", why: started.detail.slice(0, 200) } });
    return noStore({ error: started.message, code: started.code }, 502);
  }
  const res = noStore({ ok: true, url: started.url });
  setAttemptCookie(res, started.cookie);
  return res;
}
