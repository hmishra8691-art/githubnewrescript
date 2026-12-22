import assert from "node:assert/strict";
import { test } from "node:test";
import { canChangeMember, canResetTwoStep, REFUSALS_LOGGED, isMemberRole, MEMBER_ROLES, MEMBER_ROLE_LABEL, removalMessage, roleFromStored, storedRole, type MemberChange, type MemberContext, type MemberTarget } from "./memberRules.ts";

const admin = { userId: "admin", isPlatformAdmin: false };
const platform = { userId: "root", isPlatformAdmin: true };
const member = (o: Partial<MemberTarget> = {}): MemberTarget => ({ userId: "u2", name: "Tom Reed", status: "active", platformAdmin: false, workspaceAdmin: false, usableBreakGlass: false, ...o });
const ctx = (o: Partial<MemberContext> = {}): MemberContext => ({ activeAdmins: 2, ssoMode: "allowed", usableBreakGlass: 0, ...o });
const why = (t: MemberTarget, c: MemberChange, x = ctx(), actor = admin) => { const v = canChangeMember(actor, t, c, x); return v.ok ? "ok" : v.code; };
const ALL: MemberChange[] = [{ action: "set_role", role: "viewer" }, { action: "set_admin", value: true }, { action: "deactivate" }, { action: "remove" }];

test("the roles a member can be given, and how \"the baseline\" is stored", () => {
  assert.deepEqual([...MEMBER_ROLES], ["baseline", "none", "viewer", "reviewer", "editor"]);
  assert.equal(storedRole("baseline"), null);
  assert.equal(storedRole("viewer"), "viewer");
  assert.equal(roleFromStored(null), "baseline");
  assert.equal(roleFromStored("none"), "none");
  assert.equal(roleFromStored("owner"), "baseline", "anything unknown reads as the baseline, never as more");
  for (const bad of ["owner", "platform_admin", "admin", "", null]) assert.equal(isMemberRole(bad), false, String(bad));
  for (const r of MEMBER_ROLES) assert.ok(MEMBER_ROLE_LABEL[r]);
});

test("an administrator can change an ordinary member in every way", () => {
  for (const c of ALL) assert.equal(why(member(), c), "ok", c.action);
  assert.equal(why(member({ status: "disabled" }), { action: "reactivate" }), "ok");
});

test("nobody changes their own membership, not even a platform administrator", () => {
  for (const c of ALL) {
    assert.equal(why(member({ userId: "admin", workspaceAdmin: true }), c), "self", c.action);
    assert.equal(why(member({ userId: "root", platformAdmin: true, workspaceAdmin: true }), c, ctx(), platform), "self", c.action);
  }
});

test("a workspace's administrator has no say over a platform administrator; a platform administrator has", () => {
  for (const c of ALL) assert.equal(why(member({ platformAdmin: true }), c), "platform_admin", c.action);
  assert.equal(why(member({ platformAdmin: true }), { action: "set_role", role: "viewer" }, ctx(), platform), "ok");
});

test("a role that is not one of the five is refused, so nobody is made an owner or a platform administrator this way", () => {
  for (const role of ["owner", "platform_admin", "project_admin", "admin", ""]) assert.equal(why(member(), { action: "set_role", role: role as never }), "bad_role", role);
});

test("the workspace's only administrator cannot be removed, deactivated or demoted", () => {
  const last = member({ workspaceAdmin: true });
  for (const c of [{ action: "remove" }, { action: "deactivate" }, { action: "set_admin", value: false }] as MemberChange[]) {
    assert.equal(why(last, c, ctx({ activeAdmins: 1 })), "last_admin", c.action);
    assert.equal(why(last, c, ctx({ activeAdmins: 1 }), platform), "last_admin", `${c.action}: not by a platform administrator either`);
    assert.equal(why(last, c, ctx({ activeAdmins: 2 })), "ok", c.action);
  }
  assert.equal(why(last, { action: "set_role", role: "none" }, ctx({ activeAdmins: 1 })), "ok", "their project role is another matter");
  assert.equal(why(member({ workspaceAdmin: true, status: "disabled" }), { action: "remove" }, ctx({ activeAdmins: 1 })), "ok", "a deactivated administrator is not the one keeping the workspace administered");
});

test("where single sign-on is required, the one break-glass account that would work is protected", () => {
  const glass = member({ workspaceAdmin: true, usableBreakGlass: true });
  const required = ctx({ ssoMode: "required", usableBreakGlass: 1 });
  for (const c of [{ action: "remove" }, { action: "deactivate" }, { action: "set_admin", value: false }] as MemberChange[]) {
    assert.equal(why(glass, c, required), "last_break_glass", c.action);
    assert.equal(why(glass, c, ctx({ ssoMode: "required", usableBreakGlass: 2 })), "ok", c.action);
    assert.equal(why(glass, c, ctx({ ssoMode: "allowed", usableBreakGlass: 1 })), "ok", `${c.action}: passwords still work, so nothing is at stake`);
  }
});

test("changes that would change nothing are said to be so", () => {
  assert.equal(why(member(), { action: "reactivate" }), "already");
  assert.equal(why(member({ status: "disabled" }), { action: "deactivate" }), "already");
  assert.equal(why(member({ workspaceAdmin: true }), { action: "set_admin", value: true }), "already");
  assert.equal(why(member(), { action: "set_admin", value: false }), "already");
  assert.equal(why(member({ status: "disabled" }), { action: "set_admin", value: true }), "inactive");
});

test("what the database answered about a removal, in the administrator's words", () => {
  assert.deepEqual(removalMessage("removed", "Tom Reed", { sharesRevoked: 2, sessionsEnded: 1 }), { ok: true, status: 200, message: "Tom Reed is no longer in this workspace (2 shared projects taken back, 1 session ended). Their account still exists, in an empty workspace of its own." });
  assert.equal(removalMessage("removed", "Tom Reed").message, "Tom Reed is no longer in this workspace. Their account still exists, in an empty workspace of its own.");
  assert.match(removalMessage("owns_projects", "Tom Reed", { ownedProjects: 1 }).message, /owns 1 project in this workspace\. Transfer it to someone else first; otherwise it would be left without an owner/);
  assert.match(removalMessage("owns_projects", "Tom Reed", { ownedProjects: 3 }).message, /owns 3 projects.*Transfer them/);
  assert.equal(removalMessage("last_admin", "Tom Reed").status, 409);
  assert.equal(removalMessage("not_member", "Tom Reed").status, 404);
  assert.equal(removalMessage("something_else", "Tom Reed").ok, false);
});

test("two-step sign-in is not reset for the one break-glass account that would work, where single sign-on is required", () => {
  const glass = { name: "Tom Reed", usableBreakGlass: true };
  const v = canResetTwoStep(glass, { ssoMode: "required", usableBreakGlass: 1 });
  assert.equal(v.ok, false);
  assert.match(!v.ok ? v.error : "", /only break-glass account that would work/);
  assert.deepEqual(canResetTwoStep(glass, { ssoMode: "required", usableBreakGlass: 2 }), { ok: true }, "another one would still work");
  assert.deepEqual(canResetTwoStep(glass, { ssoMode: "allowed", usableBreakGlass: 1 }), { ok: true }, "passwords still work");
  assert.deepEqual(canResetTwoStep({ name: "Ann", usableBreakGlass: false }, { ssoMode: "required", usableBreakGlass: 1 }), { ok: true }, "an ordinary member's lost phone is an ordinary reset");
});

test("refusals that are written to the security log, and those that are not", () => {
  for (const code of ["self", "platform_admin", "last_admin", "last_break_glass"]) assert.ok(REFUSALS_LOGGED.has(code), code);
  for (const code of ["already", "inactive", "bad_role"]) assert.ok(!REFUSALS_LOGGED.has(code), `${code} is a slip, not an attempt`);
});
