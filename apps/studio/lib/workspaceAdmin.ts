import { platformDb } from "@/lib/db";
import type { AuthedUser } from "@/lib/guard";

/**
 * WHO MAY ADMINISTER A WORKSPACE (2026-12-14).
 *
 * A workspace administrator (`profiles.workspace_admin`, migration 0126) for their own workspace; a platform
 * administrator for any, their own by default. The security log decided this for itself; single sign-on needs the
 * same answer, so it lives here once.
 *
 * The flag is read on its own, never in the session lookup, so sign-in keeps working on a database the migration
 * has not reached: there this answers "migration_required".
 */

import { workspaceScopeFor, type WorkspaceScope } from "./workspaceScope";
export type { WorkspaceScope };

export async function workspaceAdminScope(user: AuthedUser, requested: string | null): Promise<WorkspaceScope> {
  const flag = await platformDb().from("profiles").select("workspace_admin").eq("id", user.userId).maybeSingle();
  if (flag.error) {
    const missing = /workspace_admin|schema cache|does not exist/i.test(flag.error.message);
    return missing
      ? { ok: false, status: 503, code: "migration_required", error: "Workspace administration needs migration 0126 applied to this database." }
      : { ok: false, status: 500, code: "unavailable", error: flag.error.message };
  }
  return workspaceScopeFor({ customerId: user.customerId, isPlatformAdmin: user.isPlatformAdmin, isWorkspaceAdmin: flag.data?.workspace_admin === true }, requested);
}
