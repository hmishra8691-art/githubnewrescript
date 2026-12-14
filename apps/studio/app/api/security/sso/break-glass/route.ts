import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { audit, isFailure, requireUser } from "@/lib/guard";
import { canRemoveBreakGlass, usableBreakGlass } from "@/lib/sso/required";
import { breakGlassCandidates } from "@/lib/sso/requiredServer";
import { loadConnection } from "@/lib/sso/server";
import { workspaceAdminScope } from "@/lib/workspaceAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SINGLE SIGN-ON: BREAK-GLASS ACCOUNTS (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 3; migration 0128).
 *
 * The accounts that keep a password (always with two-step sign-in) when the workspace requires single sign-on, so
 * that somebody can still get in, and switch it back, on the day the identity provider cannot be reached.
 *
 *   GET                              the workspace's administrators, who among them is a break-glass account, and
 *                                    whether each would actually work (active, administrator, two-step set up)
 *   PUT { userId, breakGlass }       make one, or remove one. Only a workspace administrator of this workspace can
 *                                    be made one. The last one that would work cannot be removed while single
 *                                    sign-on is required.
 *   ?workspace=<id>                  a platform administrator only
 *
 * WHO. A workspace administrator for their own workspace, a platform administrator for any.
 */

const MIGRATION = { error: "Break-glass accounts need migration 0128 applied to this database.", code: "migration_required" };
const noStore = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const cands = await breakGlassCandidates(scope.workspaceId);
  if (cands.error) return noStore(cands.migration ? MIGRATION : { error: cands.error }, cands.migration ? 503 : 500);
  return noStore({
    accounts: cands.rows.map((c) => ({ ...c, usable: usableBreakGlass(c), you: c.userId === user.userId })),
    usable: cands.rows.filter(usableBreakGlass).length,
  });
}

export async function PUT(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return noStore({ error: scope.error, code: scope.code }, scope.status);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const userId = typeof body?.userId === "string" ? body.userId : "";
  if (!userId || typeof body?.breakGlass !== "boolean") return noStore({ error: "Send { userId, breakGlass: true | false }." }, 400);
  const on = body.breakGlass;

  const cands = await breakGlassCandidates(scope.workspaceId);
  if (cands.error) return noStore(cands.migration ? MIGRATION : { error: cands.error }, cands.migration ? 503 : 500);
  /* the list holds only this workspace's accounts, so an id from anywhere else is simply not found */
  const target = cands.rows.find((c) => c.userId === userId);
  if (!target) return noStore({ error: "That account is not a workspace administrator of this workspace. Only a workspace administrator can be a break-glass account." }, 404);
  if (target.breakGlass === on) return noStore({ ok: true, unchanged: true });
  if (on) {
    if (!target.workspaceAdmin) return noStore({ error: `${target.name} is not a workspace administrator.` }, 409);
    if (target.status !== "active") return noStore({ error: `${target.name}'s account is disabled.` }, 409);
  } else {
    const { row } = await loadConnection(scope.workspaceId);
    const may = canRemoveBreakGlass(row?.mode ?? null, cands.rows, userId);
    if (!may.ok) return noStore({ error: may.error, code: "last_break_glass" }, 409);
  }
  const { error } = await platformDb().from("profiles").update({ sso_break_glass: on, updated_at: new Date().toISOString() }).eq("id", userId).eq("customer_id", scope.workspaceId);
  if (error) return noStore({ error: error.message }, 500);
  await audit({ req, action: "sso.break_glass_changed", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "profile", entityId: userId, detail: { breakGlass: on, targetName: target.name } });
  return noStore({
    ok: true,
    /* said at once, so nobody believes they are covered when they are not */
    warning: on && !target.hasTwoStep ? `${target.name} has not set up two-step sign-in yet, so this account would not work in an emergency. It is set up the next time they sign in with their password: sign out, then sign in with the password rather than single sign-on.` : undefined,
  });
}
