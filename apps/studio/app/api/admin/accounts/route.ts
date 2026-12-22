import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { sessionStatus, type SessionRecord } from "@rescript/access";
import { audit, isFailure, requireAdmin } from "@/lib/guard";
import { canChangeMember, canResetTwoStep } from "@/lib/workspace/memberRules";
import { memberContextFor } from "@/lib/workspace/memberServer";

export const dynamic = "force-dynamic";

const PLATFORM_ROLES = ["platform_admin", "programmer", "researcher", "client", "viewer"] as const;

/**
 * ADMIN — ACCOUNTS (§9).
 *
 * List, disable, re-enable, unlock, and change a platform role.
 *
 * Two deliberate refusals, both learned from how these screens go wrong:
 *
 *   * an admin cannot disable or demote THEMSELVES. One mis-click would
 *     otherwise leave an installation with nobody who can administer it, and
 *     the recovery is a database console.
 *   * the LAST remaining platform admin cannot be demoted or disabled either,
 *     for the same reason. The check counts the others rather than trusting
 *     that someone else exists.
 *
 * Disabling an account ends its sessions immediately: an account that is
 * "disabled" but still working until its token expires is not disabled.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (isFailure(admin)) return admin.response;

  const url = new URL(req.url);
  const search = url.searchParams.get("q")?.trim().toLowerCase() ?? "";

  const db = platformDb();
  let q = db
    .from("profiles")
    .select("id, user_code, email, full_name, organization, job_title, role, status, created_at, last_login_at, locked_until, customer_id")
    .order("created_at", { ascending: false })
    .limit(500);
  if (search) q = q.or(`email.ilike.%${search}%,full_name.ilike.%${search}%,user_code.ilike.%${search}%`);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const ids = (data ?? []).map((p) => p.id);
  const live = new Map<string, { id: string; created_at: string; last_seen_at: string; device_label: string }>();
  if (ids.length) {
    const { data: sessions } = await db
      .from("user_sessions")
      .select("id, user_id, created_at, last_seen_at, device_label")
      .in("user_id", ids).eq("status", "active");
    for (const s of sessions ?? []) live.set(s.user_id, s);
  }

  const workspaceIds = [...new Set((data ?? []).map((p) => p.customer_id).filter(Boolean))] as string[];
  const workspaces = new Map<string, string>();
  if (workspaceIds.length) {
    const { data: cs } = await db.from("customers").select("id, name").in("id", workspaceIds);
    for (const c of cs ?? []) workspaces.set(c.id, c.name);
  }

  /* workspace administrators (0126). Read on its own, so the accounts list still answers on a database the
     migration has not reached: there the column is missing and the switch is reported as unavailable. */
  const wsAdmins = new Set<string>();
  const wsRead = await db.from("profiles").select("id").eq("workspace_admin", true).limit(2000);
  const workspaceAdminAvailable = !wsRead.error;
  for (const r of wsRead.data ?? []) wsAdmins.add(r.id);

  const otherAdmins = (data ?? []).filter((p) => p.role === "platform_admin" && p.status === "active" && p.id !== admin.userId).length;

  return NextResponse.json({
    accounts: (data ?? []).map((p) => {
      const s = live.get(p.id);
      const record: SessionRecord | null = s
        ? { sessionId: s.id, userId: p.id, status: "active", createdAt: s.created_at, lastSeenAt: s.last_seen_at, expiresAt: null }
        : null;
      const isSelf = p.id === admin.userId;
      const isLastAdmin = p.role === "platform_admin" && p.status === "active" && otherAdmins === 0;
      return {
        userId: p.id,
        workspaceAdmin: wsAdmins.has(p.id),
        userCode: p.user_code,
        name: p.full_name,
        email: p.email,
        organization: p.organization ?? (p.customer_id ? workspaces.get(p.customer_id) : null) ?? null,
        jobTitle: p.job_title,
        platformRole: p.role,
        accountStatus: p.status,
        createdAt: p.created_at,
        lastLogin: p.last_login_at,
        lockedUntil: p.locked_until,
        /*
         * Whether the lockout is IN FORCE, decided here rather than by
         * comparing a timestamp in the browser — the same reason session
         * status is computed server-side. A client clock that is a few
         * minutes out would otherwise offer or hide "Unlock" wrongly.
         */
        locked: !!p.locked_until && Date.parse(p.locked_until) > Date.now(),
        session: record
          ? { sessionId: record.sessionId, status: sessionStatus(record, admin.policies.session), since: s!.created_at, lastActivity: s!.last_seen_at, device: s!.device_label }
          : null,
        isSelf,
        /** said in the payload so the UI can disable the control and explain why */
        immutableReason: isSelf
          ? "You cannot change your own account here."
          : isLastAdmin
            ? "This is the only platform administrator — promote someone else first."
            : null,
      };
    }),
    platformRoles: PLATFORM_ROLES,
    workspaceAdminAvailable,
  }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin(req);
  if (isFailure(admin)) return admin.response;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }
  const userId = String(body?.userId ?? "");
  const action = String(body?.action ?? "");
  if (!userId || !action) return NextResponse.json({ error: "Name a user and an action." }, { status: 400 });

  const db = platformDb();
  const { data: person } = await db
    .from("profiles").select("id, full_name, user_code, role, status, customer_id").eq("id", userId).maybeSingle();
  if (!person) return NextResponse.json({ error: "Unknown account." }, { status: 404 });

  const selfHarm = userId === admin.userId && (action === "disable" || (action === "set_role" && body?.role !== "platform_admin"));
  if (selfHarm) {
    return NextResponse.json(
      { error: "You cannot disable or demote your own administrator account. Ask another administrator." },
      { status: 409 },
    );
  }

  if (person.role === "platform_admin" && (action === "disable" || (action === "set_role" && body?.role !== "platform_admin"))) {
    const { count } = await db
      .from("profiles").select("id", { count: "exact", head: true })
      .eq("role", "platform_admin").eq("status", "active").neq("id", userId);
    if (!count) {
      return NextResponse.json(
        { error: "This is the only platform administrator. Promote someone else before changing this account." },
        { status: 409 },
      );
    }
  }

  /*
   * A WORKSPACE'S LAST ADMINISTRATOR, AND ITS LAST WAY IN (single sign-on patch 6). The Workspace members page
   * has refused these since patch 5; this page could still do them. The same rules are asked here
   * (lib/workspace/memberRules.ts): the only active administrator of a workspace is not disabled or demoted, and
   * where a workspace requires single sign-on, the one break-glass account that would work is not disabled,
   * demoted or stripped of its two-step sign-in. Only those two refusals are taken from the rules: everything
   * else about this page (who may act on whom) stays as it was.
   */
  const reducing = action === "disable" || action === "reset_mfa" || (action === "set_workspace_admin" && body?.value !== true);
  if (reducing && person.customer_id) {
    const flag = await db.from("profiles").select("workspace_admin").eq("id", userId).maybeSingle();
    const isWsAdmin = !flag.error && flag.data?.workspace_admin === true;
    const { ctx, targetIsUsableBreakGlass } = await memberContextFor(person.customer_id, userId);
    const target = { userId, name: String(person.full_name ?? "This account"), status: String(person.status ?? ""), platformAdmin: person.role === "platform_admin", workspaceAdmin: isWsAdmin, usableBreakGlass: targetIsUsableBreakGlass };
    const verdict = action === "reset_mfa"
      ? canResetTwoStep(target, ctx)
      : canChangeMember({ userId: admin.userId, isPlatformAdmin: true }, target, action === "disable" ? { action: "deactivate" } : { action: "set_admin", value: false }, ctx);
    if (!verdict.ok && (verdict.code === "last_admin" || verdict.code === "last_break_glass")) {
      await audit({ req, action: "workspace.member_change_refused", userId: admin.userId, sessionId: admin.sessionId, customerId: person.customer_id, entity: "profile", entityId: userId,
        detail: { targetName: person.full_name, targetUserCode: person.user_code, attempted: action, reason: verdict.code, via: "administration" } });
      return NextResponse.json({ error: verdict.error, code: verdict.code }, { status: 409 });
    }
  }

  const reason = String(body?.reason ?? "").slice(0, 300) || null;

  switch (action) {
    case "disable": {
      await db.from("profiles").update({ status: "disabled", updated_at: new Date().toISOString() }).eq("id", userId);
      // a disabled account that keeps working until its token expires is not
      // disabled — end every live session now
      const { data: sessions } = await db.from("user_sessions").select("id").eq("user_id", userId).eq("status", "active");
      for (const s of sessions ?? []) {
        await db.rpc("rescript_end_session", { p_session: s.id, p_reason: "revoked", p_by: admin.userId });
      }
      await audit({ req,
        action: "account.disabled", userId: admin.userId, sessionId: admin.sessionId, customerId: person.customer_id,
        detail: { targetName: person.full_name, targetUserCode: person.user_code, sessionsEnded: sessions?.length ?? 0, reason },
      });
      return NextResponse.json({
        ok: true, sessionsEnded: sessions?.length ?? 0,
        message: `${person.full_name}'s account is disabled${sessions?.length ? ` and ${sessions.length} session${sessions.length === 1 ? "" : "s"} ended` : ""}.`,
      });
    }
    case "enable": {
      await db.from("profiles").update({ status: "active", locked_until: null, updated_at: new Date().toISOString() }).eq("id", userId);
      await audit({ req,
        action: "account.enabled", userId: admin.userId, sessionId: admin.sessionId, customerId: person.customer_id,
        detail: { targetName: person.full_name, targetUserCode: person.user_code, reason },
      });
      return NextResponse.json({ ok: true, message: `${person.full_name} can sign in again.` });
    }
    case "unlock": {
      // clear the lockout AND the failures behind it, or the next attempt
      // re-locks against a window that has not moved yet
      await db.from("profiles").update({ locked_until: null, updated_at: new Date().toISOString() }).eq("id", userId);
      await db.from("login_attempts").delete().eq("user_id", userId).eq("success", false);
      await audit({ req,
        action: "account.unlocked", userId: admin.userId, sessionId: admin.sessionId, customerId: person.customer_id,
        detail: { targetName: person.full_name, targetUserCode: person.user_code, reason },
      });
      return NextResponse.json({ ok: true, message: `${person.full_name}'s sign-in lockout has been cleared.` });
    }
    case "reset_mfa": {
      /* P1-07: a person who lost their phone and their recovery codes. Removing the factor means the next sign-in
         sets a new one up (when it is required) — it never turns the requirement off. */
      const { error: mfaErr } = await db.from("user_mfa").delete().eq("user_id", userId);
      if (mfaErr && !/user_mfa|does not exist|schema cache/i.test(mfaErr.message)) return NextResponse.json({ error: mfaErr.message }, { status: 500 });
      await audit({ req,
        action: "user.mfa_disabled", userId: admin.userId, sessionId: admin.sessionId, customerId: person.customer_id,
        detail: { targetName: person.full_name, targetUserCode: person.user_code, by: "administrator", reason },
      });
      return NextResponse.json({ ok: true, message: `${person.full_name}'s two-step sign-in was reset; they will set it up again at their next sign-in.` });
    }
    case "set_role": {
      const role = String(body?.role ?? "");
      if (!(PLATFORM_ROLES as readonly string[]).includes(role)) {
        return NextResponse.json({ error: `Choose one of: ${PLATFORM_ROLES.join(", ")}.` }, { status: 400 });
      }
      await db.from("profiles").update({ role, updated_at: new Date().toISOString() }).eq("id", userId);
      await audit({ req,
        action: "account.role_changed", userId: admin.userId, sessionId: admin.sessionId, customerId: person.customer_id,
        detail: { targetName: person.full_name, targetUserCode: person.user_code, role, from: person.role, reason },
      });
      return NextResponse.json({ ok: true, role, message: `${person.full_name} is now ${role.replace("_", " ")}.` });
    }
    case "set_workspace_admin": {
      /* 0126: may read their own workspace's security log. Grants nothing on projects and nothing platform-wide. */
      const on = body?.value === true;
      if (on && !person.customer_id) {
        return NextResponse.json({ error: `${person.full_name} belongs to no workspace, so there is no workspace to administer.` }, { status: 409 });
      }
      /* someone who stops administering a workspace also stops being one of its break-glass accounts (0128) */
      const { error: wsErr } = await db.from("profiles").update({ workspace_admin: on, updated_at: new Date().toISOString() }).eq("id", userId);
      if (!wsErr && !on) await db.from("profiles").update({ sso_break_glass: false }).eq("id", userId);
      if (wsErr) {
        const missing = /workspace_admin|schema cache|does not exist/i.test(wsErr.message);
        return NextResponse.json(
          { error: missing ? "Workspace administrators need migration 0126 applied to this database." : wsErr.message, code: missing ? "migration_required" : undefined },
          { status: missing ? 503 : 500 },
        );
      }
      await audit({ req,
        action: on ? "account.workspace_admin_granted" : "account.workspace_admin_revoked",
        userId: admin.userId, sessionId: admin.sessionId, customerId: person.customer_id,
        detail: { targetName: person.full_name, targetUserCode: person.user_code, reason },
      });
      return NextResponse.json({
        ok: true, workspaceAdmin: on,
        message: on ? `${person.full_name} can now administer their workspace: its members, its security log and its single sign-on.` : `${person.full_name} is no longer a workspace administrator.`,
      });
    }
    default:
      return NextResponse.json({ error: `Unknown action "${action}".` }, { status: 400 });
  }
}
