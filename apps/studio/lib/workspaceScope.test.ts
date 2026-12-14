import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceScopeFor } from "./workspaceScope.ts";

const A = "cccc0000-0000-4000-8000-00000000000a", B = "cccc0000-0000-4000-8000-00000000000b";

test("a workspace administrator administers their own workspace and no other", () => {
  const me = { customerId: A, isPlatformAdmin: false, isWorkspaceAdmin: true };
  assert.deepEqual(workspaceScopeFor(me, null), { ok: true, workspaceId: A, via: "workspace_admin" });
  assert.deepEqual(workspaceScopeFor(me, A.toUpperCase()), { ok: true, workspaceId: A, via: "workspace_admin" });
  const other = workspaceScopeFor(me, B);
  assert.equal(!other.ok && other.code, "other_workspace");
  const orphan = workspaceScopeFor({ ...me, customerId: null }, null);
  assert.equal(!orphan.ok && orphan.code, "no_workspace");
});

test("everyone else is refused; a platform administrator names the workspace", () => {
  const member = workspaceScopeFor({ customerId: A, isPlatformAdmin: false, isWorkspaceAdmin: false }, null);
  assert.equal(!member.ok && member.status, 403);
  const admin = { customerId: A, isPlatformAdmin: true, isWorkspaceAdmin: false };
  assert.deepEqual(workspaceScopeFor(admin, null), { ok: true, workspaceId: A, via: "platform_admin" });
  assert.deepEqual(workspaceScopeFor(admin, B), { ok: true, workspaceId: B, via: "platform_admin" });
  const bad = workspaceScopeFor(admin, "all");
  assert.equal(!bad.ok && bad.status, 400);
  const none = workspaceScopeFor({ ...admin, customerId: null }, null);
  assert.equal(!none.ok && none.code, "no_workspace", "an administrator with no workspace of their own must name one");
});
