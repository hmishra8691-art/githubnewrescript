/**
 * MANAGING A WORKSPACE'S MEMBERS — the rules, without a database (2026-12-22; single sign-on patch 5).
 *
 * Who may do what to whom on the Members page. The server asks this before every change; the page asks it only to
 * decide which buttons to show. Removing a member is carried out by the database, which checks again what only
 * it can see in one transaction (projects they own, whether they are the last administrator).
 */

export const MEMBER_ROLES = ["baseline", "none", "viewer", "reviewer", "editor"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export const isMemberRole = (v: unknown): v is MemberRole => (MEMBER_ROLES as readonly unknown[]).includes(v);
export const MEMBER_ROLE_LABEL: Record<MemberRole, string> = {
  baseline: "Workspace baseline",
  none: "No access unless shared",
  viewer: "Viewer",
  reviewer: "Reviewer",
  editor: "Editor",
};
/** What is stored in `profiles.workspace_role` (0130): null is "the workspace's baseline". */
export const storedRole = (r: MemberRole): string | null => (r === "baseline" ? null : r);
export const roleFromStored = (v: string | null | undefined): MemberRole => (isMemberRole(v) && v !== "baseline" ? v : "baseline");

export type MemberChange =
  | { action: "set_role"; role: MemberRole }
  | { action: "set_admin"; value: boolean }
  | { action: "deactivate" } | { action: "reactivate" } | { action: "remove" };

export interface MemberActor { userId: string; isPlatformAdmin: boolean }
export interface MemberTarget {
  userId: string; name: string; status: string;
  platformAdmin: boolean; workspaceAdmin: boolean;
  /** a break-glass account that would work today (0128): active, administrator, two-step set up */
  usableBreakGlass: boolean;
}
export interface MemberContext {
  /** active workspace administrators of this workspace, the target included */
  activeAdmins: number;
  ssoMode: "off" | "allowed" | "required" | null;
  /** break-glass accounts that would work, the target included */
  usableBreakGlass: number;
}

export type MemberVerdict = { ok: true } | { ok: false; code: string; error: string };
const no = (code: string, error: string): MemberVerdict => ({ ok: false, code, error });

/** Does this change take an administrator away from the workspace? */
const takesAdminAway = (c: MemberChange) => c.action === "remove" || c.action === "deactivate" || (c.action === "set_admin" && c.value === false);

export function canChangeMember(actor: MemberActor, t: MemberTarget, c: MemberChange, ctx: MemberContext): MemberVerdict {
  /* nobody edits their own standing: it is how an administrator locks themselves out, or quietly keeps what a colleague meant to take away */
  if (actor.userId === t.userId) return no("self", "You cannot change your own membership here. Ask another administrator of the workspace.");
  /* a workspace's administrator has no say over the platform's */
  if (t.platformAdmin && !actor.isPlatformAdmin) return no("platform_admin", `${t.name} is a platform administrator. Only a platform administrator can change their membership.`);

  if (c.action === "set_role" && !isMemberRole(c.role)) return no("bad_role", "role is baseline, none, viewer, reviewer or editor.");
  if (c.action === "reactivate" && t.status === "active") return no("already", `${t.name}'s account is already active.`);
  if (c.action === "deactivate" && t.status !== "active") return no("already", `${t.name}'s account is already deactivated.`);
  if (c.action === "set_admin" && c.value === true && t.status !== "active") return no("inactive", `${t.name}'s account is deactivated. Reactivate it first.`);
  if (c.action === "set_admin" && c.value === t.workspaceAdmin) return no("already", c.value ? `${t.name} is already a workspace administrator.` : `${t.name} is not a workspace administrator.`);

  if (takesAdminAway(c) && t.workspaceAdmin && t.status === "active") {
    if (ctx.activeAdmins <= 1) return no("last_admin", `${t.name} is the workspace's only administrator. Make someone else an administrator first.`);
    /* single sign-on is the only way in, and this is the one account that could still get in without it */
    if (ctx.ssoMode === "required" && t.usableBreakGlass && ctx.usableBreakGlass <= 1) {
      return no("last_break_glass", `${t.name} is the only break-glass account that would work, and the workspace requires single sign-on. Choose another break-glass account, or allow passwords again, first.`);
    }
  }
  return { ok: true };
}

/**
 * Resetting someone's two-step sign-in (a lost phone). For a break-glass account that removes the very thing that
 * makes it usable, so where single sign-on is required and it is the only one that would work, it is refused:
 * the workspace would be one provider outage away from nobody being able to sign in. (Patch 6.)
 */
export function canResetTwoStep(t: Pick<MemberTarget, "name" | "usableBreakGlass">, ctx: Pick<MemberContext, "ssoMode" | "usableBreakGlass">): MemberVerdict {
  if (ctx.ssoMode === "required" && t.usableBreakGlass && ctx.usableBreakGlass <= 1) {
    return no("last_break_glass", `${t.name} is the only break-glass account that would work, and their workspace requires single sign-on. Resetting their two-step sign-in would leave nobody able to get in if the identity provider failed. Choose another break-glass account, or allow passwords again, first.`);
  }
  return { ok: true };
}

/** The refusals worth a line in the security log: someone reaching for more than they may, or for the workspace's last way in. */
export const REFUSALS_LOGGED = new Set(["self", "platform_admin", "last_admin", "last_break_glass"]);

/** What the database's removal answered (0131), as it is said to the administrator. */
export function removalMessage(outcome: string, name: string, n: { ownedProjects?: number; sharesRevoked?: number; sessionsEnded?: number } = {}): { ok: boolean; status: number; message: string } {
  switch (outcome) {
    case "removed": {
      const extra = [n.sharesRevoked ? `${n.sharesRevoked} shared project${n.sharesRevoked === 1 ? "" : "s"} taken back` : "", n.sessionsEnded ? `${n.sessionsEnded} session${n.sessionsEnded === 1 ? "" : "s"} ended` : ""].filter(Boolean).join(", ");
      return { ok: true, status: 200, message: `${name} is no longer in this workspace${extra ? ` (${extra})` : ""}. Their account still exists, in an empty workspace of its own.` };
    }
    case "owns_projects": return { ok: false, status: 409, message: `${name} owns ${n.ownedProjects ?? "some"} project${n.ownedProjects === 1 ? "" : "s"} in this workspace. Transfer ${n.ownedProjects === 1 ? "it" : "them"} to someone else first; otherwise ${n.ownedProjects === 1 ? "it" : "they"} would be left without an owner.` };
    case "last_admin": return { ok: false, status: 409, message: `${name} is the workspace's only administrator. Make someone else an administrator first.` };
    case "not_member": return { ok: false, status: 404, message: `${name} is not a member of this workspace.` };
    default: return { ok: false, status: 500, message: "The member could not be removed." };
  }
}
