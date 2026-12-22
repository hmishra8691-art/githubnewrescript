import { NextRequest, NextResponse } from "next/server";
import { workspaceInvitationEmail } from "@rescript/mail";
import { platformDb } from "@/lib/db";
import { audit, isFailure, requireUser } from "@/lib/guard";
import { sendMail } from "@/lib/mail";
import { usableBreakGlass } from "@/lib/sso/required";
import { breakGlassCandidates } from "@/lib/sso/requiredServer";
import { loadConnection } from "@/lib/sso/server";
import { canInvite, checkInviteEmail, expiryFrom, invitationStatus } from "@/lib/workspace/invite";
import { canChangeMember, isMemberRole, removalMessage, roleFromStored, storedRole, type MemberChange } from "@/lib/workspace/memberRules";
import { INVITE_MIGRATION, inviteBaseUrl, inviteMissing, newInviteToken } from "@/lib/workspace/inviteServer";
import { workspaceAdminScope } from "@/lib/workspaceAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * A WORKSPACE'S MEMBERS AND ITS INVITATIONS (2026-12-14; migration 0129).
 *
 * Since 0129 an invitation sent from here is the only way an account enters an existing workspace.
 *
 *   GET                              the workspace, its members, and its invitations (open ones first)
 *   POST { email, makeAdmin? }       invite an address: a link is mailed to it, valid for seven days. Inviting an
 *                                    address that already has an open invitation sends a NEW link and the old
 *                                    one stops working.
 *   DELETE ?id=<invitation>          withdraw an open invitation
 *   PATCH { userId, action, ... }    change a member (patch 5; lib/workspace/memberRules.ts decides who may):
 *                                      set_role   { role: baseline | none | viewer | reviewer | editor }   (0130)
 *                                      set_admin  { value: true | false }
 *                                      deactivate / reactivate      the account cannot sign in / can again
 *                                      remove                       out of the workspace, in one database
 *                                                                   transaction (0131); the account is not deleted
 *                                    The member is looked up INSIDE the caller's workspace, so an id from any
 *                                    other workspace is simply not found. A role takes effect on the member's
 *                                    next request: project access is read from the database every time.
 *   ?workspace=<id>                  a platform administrator only
 *
 * WHO. A workspace administrator for their own workspace, a platform administrator for any.
 *
 * The token is never stored and never returned: it exists in the mailed link only. If the e-mail could not be
 * sent the invitation is withdrawn again and the caller is told, so nobody waits for a link that is not coming.
 */

const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const db = platformDb();
  const [ws, members, roles, invites] = await Promise.all([
    db.from("customers").select("id, name").eq("id", scope.workspaceId).maybeSingle(),
    db.from("profiles").select("id, full_name, email, user_code, status, workspace_admin, role, created_at").eq("customer_id", scope.workspaceId).order("created_at"),
    /* 0130, read on its own so the list still loads on a database without it */
    db.from("profiles").select("id, workspace_role").eq("customer_id", scope.workspaceId),
    db.from("workspace_invitations").select("id, email, make_admin, invited_by, created_at, expires_at, accepted_at, revoked_at").eq("customer_id", scope.workspaceId).order("created_at", { ascending: false }).limit(200),
  ]);
  if (members.error) return noStore({ error: members.error.message }, 500);
  const roleOf = new Map((roles.data ?? []).map((r) => [String(r.id), (r.workspace_role as string | null) ?? null]));
  const names = new Map((members.data ?? []).map((m) => [String(m.id), String(m.full_name ?? m.email ?? "")]));
  return noStore({
    workspace: { id: scope.workspaceId, name: String(ws.data?.name ?? "") },
    members: (members.data ?? []).map((m) => ({
      userId: String(m.id), name: String(m.full_name ?? ""), email: (m.email as string | null) ?? null, userCode: (m.user_code as string | null) ?? null,
      status: String(m.status ?? ""), workspaceAdmin: m.workspace_admin === true, workspaceRole: roleOf.get(String(m.id)) ?? null, platformAdmin: m.role === "platform_admin", joinedAt: m.created_at, you: m.id === user.userId,
      /* whether this caller may change this member at all (never themselves; a platform administrator only by another). The server decides each change again. */
      canManage: m.id !== user.userId && (m.role !== "platform_admin" || user.isPlatformAdmin),
    })),
    /* a database without 0129 still lists its members; it just cannot invite yet */
    invitationsUnavailable: invites.error ? (inviteMissing(invites.error.message) ? INVITE_MIGRATION.error : invites.error.message) : null,
    invitations: (invites.data ?? []).map((i) => ({
      id: String(i.id), email: String(i.email), makeAdmin: i.make_admin === true, invitedBy: i.invited_by ? names.get(String(i.invited_by)) ?? null : null,
      createdAt: i.created_at, expiresAt: i.expires_at, status: invitationStatus(i as never),
    })),
    canSendLinks: inviteBaseUrl() !== null,
  });
}

export async function POST(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const checked = checkInviteEmail(body?.email);
  if (!checked.ok) return noStore({ error: checked.error }, 400);
  const makeAdmin = body?.makeAdmin === true;
  const base = inviteBaseUrl();
  if (!base) return noStore({ error: "Invitations cannot be sent from this server yet: STUDIO_PUBLIC_URL is not set, so there is no address to put in the link.", code: "not_configured" }, 503);

  const db = platformDb();
  const existing = await db.from("profiles").select("id, customer_id").eq("email", checked.email).maybeSingle();
  const may = canInvite({ memberOfThisWorkspace: existing.data?.customer_id === scope.workspaceId });
  if (!may.ok) return noStore({ error: may.error, code: "already_member" }, 409);
  const ws = await db.from("customers").select("name").eq("id", scope.workspaceId).maybeSingle();
  if (!ws.data) return noStore({ error: "That workspace does not exist." }, 404);

  /* one open invitation per address: an earlier one is withdrawn, so its link stops working when the new one is sent */
  const now = new Date().toISOString();
  const closed = await db.from("workspace_invitations").update({ revoked_at: now }).eq("customer_id", scope.workspaceId).eq("email", checked.email).is("accepted_at", null).is("revoked_at", null).select("id");
  if (closed.error) return noStore(inviteMissing(closed.error.message) ? INVITE_MIGRATION : { error: closed.error.message }, inviteMissing(closed.error.message) ? 503 : 500);
  const { token, hash } = newInviteToken();
  const expiresAt = expiryFrom();
  const ins = await db.from("workspace_invitations").insert({ customer_id: scope.workspaceId, email: checked.email, make_admin: makeAdmin, token_hash: hash, invited_by: user.userId, expires_at: expiresAt }).select("id").maybeSingle();
  if (ins.error || !ins.data) return noStore({ error: ins.error?.message ?? "The invitation could not be saved." }, 500);

  const mail = workspaceInvitationEmail({ inviterName: user.fullName || "A colleague", workspaceName: String(ws.data.name ?? "a"), url: `${base}/join?token=${encodeURIComponent(token)}`, expiresAt, asAdmin: makeAdmin });
  const sent = await sendMail({ to: checked.email, subject: mail.subject, text: mail.text, html: mail.html, kind: "workspace_invitation", userId: user.userId });
  if (!sent.sent) {
    /* nobody should wait for a link that is not coming: the invitation is withdrawn, and the reason is said */
    await db.from("workspace_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", ins.data.id);
    console.error("[rescript:workspace] invitation e-mail not sent", { reason: sent.reason, detail: "detail" in sent ? sent.detail : undefined });
    return noStore({ error: `The invitation e-mail could not be sent (${String(sent.reason).replace(/_/g, " ")}), so no invitation was created. Check the mail settings and try again.`, code: "mail_failed" }, 502);
  }
  await audit({ req, action: "workspace.member_invited", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "workspace_invitation", entityId: String(ins.data.id),
    detail: { email: checked.email, asAdmin: makeAdmin, replaced: (closed.data ?? []).length > 0, hasAccount: !!existing.data } });
  return noStore({ ok: true, id: ins.data.id, email: checked.email, expiresAt, replaced: (closed.data ?? []).length > 0 }, 201);
}

export async function DELETE(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const url = new URL(req.url);
  const scope = await workspaceAdminScope(user, url.searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const id = url.searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return noStore({ error: "id is an invitation's id." }, 400);
  /* scoped to this workspace in the statement itself: another workspace's invitation is simply not found */
  const { data, error } = await platformDb().from("workspace_invitations").update({ revoked_at: new Date().toISOString() })
    .eq("id", id).eq("customer_id", scope.workspaceId).is("accepted_at", null).is("revoked_at", null).select("id, email").maybeSingle();
  if (error) return noStore(inviteMissing(error.message) ? INVITE_MIGRATION : { error: error.message }, inviteMissing(error.message) ? 503 : 500);
  if (!data) return noStore({ error: "That invitation is not open: it was already used or withdrawn." }, 404);
  await audit({ req, action: "workspace.invitation_withdrawn", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "workspace_invitation", entityId: id, detail: { email: data.email } });
  return noStore({ ok: true });
}

export async function PATCH(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const userId = typeof body?.userId === "string" ? body.userId : "";
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return noStore({ error: "userId is a member's id." }, 400);
  const action = String(body?.action ?? "");
  let change: MemberChange;
  if (action === "set_role") {
    if (!isMemberRole(body?.role)) return noStore({ error: "role is baseline, none, viewer, reviewer or editor.", code: "bad_role" }, 400);
    change = { action, role: body.role };
  } else if (action === "set_admin") {
    if (typeof body?.value !== "boolean") return noStore({ error: "value is true or false." }, 400);
    change = { action, value: body.value };
  } else if (action === "deactivate" || action === "reactivate" || action === "remove") change = { action };
  else return noStore({ error: "action is set_role, set_admin, deactivate, reactivate or remove." }, 400);

  const db = platformDb();
  /* the workspace is part of the lookup: a member of another workspace does not exist as far as this caller is concerned */
  const { data: person, error: findErr } = await db.from("profiles").select("id, full_name, email, user_code, status, role, workspace_admin").eq("id", userId).eq("customer_id", scope.workspaceId).maybeSingle();
  if (findErr) return noStore({ error: findErr.message }, 500);
  if (!person) return noStore({ error: "That person is not a member of this workspace.", code: "not_member" }, 404);
  const name = String(person.full_name || person.email || "This member");

  /* who administers the workspace, and who could still get in if its identity provider failed */
  const [admins, glass, conn] = await Promise.all([
    db.from("profiles").select("id", { count: "exact", head: true }).eq("customer_id", scope.workspaceId).eq("workspace_admin", true).eq("status", "active"),
    breakGlassCandidates(scope.workspaceId),
    loadConnection(scope.workspaceId),
  ]);
  const usable = glass.rows.filter(usableBreakGlass);
  const verdict = canChangeMember(
    { userId: user.userId, isPlatformAdmin: user.isPlatformAdmin },
    { userId, name, status: String(person.status ?? ""), platformAdmin: person.role === "platform_admin", workspaceAdmin: person.workspace_admin === true, usableBreakGlass: usable.some((c) => c.userId === userId) },
    change,
    { activeAdmins: admins.count ?? 0, ssoMode: conn.row?.mode ?? null, usableBreakGlass: usable.length },
  );
  if (!verdict.ok) return noStore({ error: verdict.error, code: verdict.code }, verdict.code === "self" || verdict.code === "platform_admin" ? 403 : 409);

  const who = { targetName: person.full_name, targetUserCode: person.user_code };
  const base = { req, userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "profile", entityId: userId } as const;
  const now = new Date().toISOString();
  const endSessions = async () => {
    const { data: sessions } = await db.from("user_sessions").select("id").eq("user_id", userId).eq("status", "active");
    for (const s of sessions ?? []) await db.rpc("rescript_end_session", { p_session: s.id, p_reason: "revoked", p_by: user.userId });
    return sessions?.length ?? 0;
  };

  switch (change.action) {
    case "set_role": {
      const before = await db.from("profiles").select("workspace_role").eq("id", userId).maybeSingle();
      if (before.error) return noStore({ error: "A member's own role needs migration 0130 applied to this database.", code: "migration_required" }, 503);
      const from = roleFromStored(before.data?.workspace_role as string | null);
      if (from === change.role) return noStore({ ok: true, unchanged: true, message: `${name} already has that role.` });
      const { error } = await db.from("profiles").update({ workspace_role: storedRole(change.role), updated_at: now }).eq("id", userId).eq("customer_id", scope.workspaceId);
      if (error) return noStore({ error: error.message }, 500);
      await audit({ ...base, action: "workspace.member_role_changed", detail: { ...who, from, to: change.role } });
      return noStore({ ok: true, message: `${name}'s role on the workspace's projects is now: ${change.role === "baseline" ? "the workspace's baseline" : change.role === "none" ? "no access unless shared" : change.role}.` });
    }
    case "set_admin": {
      /* someone who stops administering the workspace also stops being one of its break-glass accounts */
      const patch: Record<string, unknown> = { workspace_admin: change.value, updated_at: now };
      const { error } = await db.from("profiles").update(patch).eq("id", userId).eq("customer_id", scope.workspaceId);
      if (error) return noStore({ error: error.message }, 500);
      if (!change.value) await db.from("profiles").update({ sso_break_glass: false }).eq("id", userId).eq("customer_id", scope.workspaceId);
      await audit({ ...base, action: change.value ? "account.workspace_admin_granted" : "account.workspace_admin_revoked", detail: { ...who, via: "members_page" } });
      return noStore({ ok: true, message: change.value ? `${name} is now a workspace administrator.` : `${name} is no longer a workspace administrator.` });
    }
    case "deactivate": {
      const { error } = await db.from("profiles").update({ status: "disabled", updated_at: now }).eq("id", userId).eq("customer_id", scope.workspaceId);
      if (error) return noStore({ error: error.message }, 500);
      /* an account that keeps working until its session runs out is not deactivated */
      const ended = await endSessions();
      await audit({ ...base, action: "account.disabled", detail: { ...who, sessionsEnded: ended, via: "members_page" } });
      return noStore({ ok: true, message: `${name}'s account is deactivated${ended ? ` and ${ended} session${ended === 1 ? "" : "s"} ended` : ""}. They cannot sign in until it is reactivated.` });
    }
    case "reactivate": {
      const { error } = await db.from("profiles").update({ status: "active", locked_until: null, updated_at: now }).eq("id", userId).eq("customer_id", scope.workspaceId);
      if (error) return noStore({ error: error.message }, 500);
      await audit({ ...base, action: "account.enabled", detail: { ...who, via: "members_page" } });
      return noStore({ ok: true, message: `${name} can sign in again.` });
    }
    case "remove": {
      const { data, error } = await db.rpc("rescript_remove_workspace_member", { p_user: userId, p_workspace: scope.workspaceId, p_by: user.userId });
      if (error) {
        const missing = /rescript_remove_workspace_member|schema cache|does not exist/i.test(error.message);
        return noStore(missing ? { error: "Removing a member needs migration 0131 applied to this database.", code: "migration_required" } : { error: error.message }, missing ? 503 : 500);
      }
      const row = (Array.isArray(data) ? data[0] : data) as { outcome?: string; owned_projects?: number; shares_revoked?: number; sessions_ended?: number } | null;
      const said = removalMessage(String(row?.outcome ?? ""), name, { ownedProjects: row?.owned_projects, sharesRevoked: row?.shares_revoked, sessionsEnded: row?.sessions_ended });
      /* the removal itself is written to the log by the database, in the same transaction */
      return noStore(said.ok ? { ok: true, message: said.message } : { error: said.message, code: row?.outcome ?? "failed" }, said.status);
    }
  }
}
