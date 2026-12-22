import "server-only";
import { platformDb } from "@/lib/db";
import { usableBreakGlass } from "@/lib/sso/required";
import { breakGlassCandidates } from "@/lib/sso/requiredServer";
import { loadConnection } from "@/lib/sso/server";
import type { MemberContext } from "./memberRules";

/**
 * WHAT A WORKSPACE WOULD LOSE (2026-12-22; SSO patch 6): the facts `memberRules.ts` needs about a workspace before
 * a member is changed. Read in one place because two pages change members: Workspace members, and the platform's
 * Administration page, which until this patch could demote or disable a workspace's last administrator.
 */
export async function memberContextFor(workspaceId: string, userId: string): Promise<{ ctx: MemberContext; targetIsUsableBreakGlass: boolean }> {
  const db = platformDb();
  const [admins, glass, conn] = await Promise.all([
    db.from("profiles").select("id", { count: "exact", head: true }).eq("customer_id", workspaceId).eq("workspace_admin", true).eq("status", "active"),
    breakGlassCandidates(workspaceId),
    loadConnection(workspaceId),
  ]);
  const usable = glass.rows.filter(usableBreakGlass);
  return {
    ctx: { activeAdmins: admins.count ?? 0, ssoMode: conn.row?.mode ?? null, usableBreakGlass: usable.length },
    targetIsUsableBreakGlass: usable.some((c) => c.userId === userId),
  };
}

/** End every live session of an account. Returns how many. */
export async function endSessionsOf(userId: string, by: string): Promise<number> {
  const db = platformDb();
  const { data: sessions } = await db.from("user_sessions").select("id").eq("user_id", userId).eq("status", "active");
  for (const s of sessions ?? []) await db.rpc("rescript_end_session", { p_session: s.id, p_reason: "revoked", p_by: by });
  return sessions?.length ?? 0;
}
