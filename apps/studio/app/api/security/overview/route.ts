import { NextRequest, NextResponse } from "next/server";
import { auditSeverity, SECURITY_EVENT_LIST } from "@rescript/access";
import { platformDb } from "@/lib/db";
import { isFailure, requireUser } from "@/lib/guard";
import type { SecurityOverview } from "@/lib/securityOverview";
import { usableBreakGlass } from "@/lib/sso/required";
import { breakGlassCandidates } from "@/lib/sso/requiredServer";
import { connectionView, loadConnection } from "@/lib/sso/server";
import { workspaceAdminScope } from "@/lib/workspaceAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * THE SECURITY SECTION AT A GLANCE (2026-12-22).
 *
 *   GET  ->  what the Security pages' navigation cards and the overview show (lib/securityOverview.ts)
 *
 * WHO. Anyone signed in gets the sign-in rules that apply to their own account. The workspace's state (single
 * sign-on, members, break-glass, what the log has flagged) is given only to someone who administers that
 * workspace: a workspace administrator for their own, a platform administrator for theirs or `?workspace=<id>`.
 * Everyone else gets `workspace: null` and nothing about it, not even its name.
 *
 * Counts and states only. No names, addresses, secrets or log lines: those stay on the pages that already guard
 * them. Each part is read on its own and comes back null if it cannot be read (a migration not yet applied), so
 * one missing table does not blank the whole section.
 */
const ATTENTION = SECURITY_EVENT_LIST.filter((e) => auditSeverity(e) === "attention");

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const p = user.policies;
  const rules: SecurityOverview["rules"] = {
    idleMinutes: Math.round(p.session.idleAfterSeconds / 60), releaseMinutes: Math.round(p.session.staleAfterSeconds / 60),
    maxHours: Math.round(p.session.absoluteLifetimeSeconds / 3600), oneSessionAtATime: !p.session.allowForceTakeover,
    twoStep: p.mfa.require, lockoutAfter: p.throttle.maxAttemptsPerAccount, lockoutMinutes: Math.round(p.throttle.lockoutSeconds / 60),
    baselineRole: p.workspace.defaultRole ?? null,
  };
  const headers = { "cache-control": "no-store" };
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return NextResponse.json({ admin: false, workspace: null, rules } satisfies SecurityOverview, { headers });

  const db = platformDb();
  const id = scope.workspaceId;
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [ws, members, invites, conn, domains, glass, flagged] = await Promise.all([
    db.from("customers").select("name").eq("id", id).maybeSingle(),
    db.from("profiles").select("status, workspace_admin").eq("customer_id", id),
    db.from("workspace_invitations").select("id", { count: "exact", head: true }).eq("customer_id", id).is("accepted_at", null).is("revoked_at", null).gt("expires_at", new Date().toISOString()),
    loadConnection(id),
    db.from("sso_domains").select("status, failing_since").eq("customer_id", id),
    breakGlassCandidates(id),
    db.from("audit_logs").select("id", { count: "exact", head: true }).eq("customer_id", id).gte("created_at", since).in("action", ATTENTION as unknown as string[]),
  ]);
  const view = conn.error ? null : connectionView(conn.row);
  const doms = domains.error ? null : (domains.data ?? []);
  const rows = members.error ? null : (members.data ?? []);
  const body: SecurityOverview = {
    admin: true, rules,
    workspace: {
      id, name: String(ws.data?.name ?? ""),
      sso: conn.error || !doms ? null : {
        mode: view?.mode ?? "off", configured: !!view?.hasSecret && !!view.issuer, testedWithCurrentSettings: view?.testedWithCurrentSettings === true,
        verifiedDomains: doms.filter((d) => d.status === "verified").length, pendingDomains: doms.filter((d) => d.status === "pending").length,
        failingDomains: doms.filter((d) => d.status === "verified" && d.failing_since).length, createAccounts: view?.createAccounts === true,
      },
      members: !rows ? null : {
        total: rows.length, admins: rows.filter((m) => m.workspace_admin === true && m.status === "active").length,
        deactivated: rows.filter((m) => m.status !== "active").length, openInvitations: invites.error ? 0 : invites.count ?? 0,
      },
      breakGlass: glass.error ? null : { usable: glass.rows.filter(usableBreakGlass).length },
      attention7d: flagged.error ? null : flagged.count ?? 0,
    },
  };
  return NextResponse.json(body, { headers });
}
