/**
 * WHO MAY ADMINISTER WHICH WORKSPACE — the decision, without a database (lib/workspaceAdmin.ts reads the flag).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WorkspaceScope =
  | { ok: true; workspaceId: string; via: "platform_admin" | "workspace_admin" }
  | { ok: false; status: 400 | 403 | 500 | 503; error: string; code: string };

/** The decision, without the database: testable. */
export function workspaceScopeFor(who: { customerId: string | null; isPlatformAdmin: boolean; isWorkspaceAdmin: boolean }, requested: string | null): WorkspaceScope {
  const want = (requested ?? "").trim().toLowerCase();
  if (who.isPlatformAdmin) {
    if (want) {
      if (!UUID.test(want)) return { ok: false, status: 400, code: "bad_workspace", error: "workspace is a workspace id." };
      return { ok: true, workspaceId: want, via: "platform_admin" };
    }
    if (who.customerId) return { ok: true, workspaceId: who.customerId, via: "platform_admin" };
    return { ok: false, status: 400, code: "no_workspace", error: "Name the workspace: your own account belongs to none." };
  }
  if (!who.isWorkspaceAdmin) return { ok: false, status: 403, code: "not_workspace_admin", error: "This is for a workspace administrator. Ask the platform's administrator to make you one." };
  if (!who.customerId) return { ok: false, status: 403, code: "no_workspace", error: "Your account belongs to no workspace." };
  if (want && want !== who.customerId.toLowerCase()) return { ok: false, status: 403, code: "other_workspace", error: "You can administer your own workspace only." };
  return { ok: true, workspaceId: who.customerId, via: "workspace_admin" };
}
