/**
 * ACCOUNTS CREATED BY SINGLE SIGN-ON — the rules, without a database (2026-12-22; patch 4, migration 0130).
 *
 * What a new account starts with is the workspace's choice, and the default is deliberately small: a viewer. The
 * provider decides who may come in; it must not thereby decide who may edit every study.
 */

export const NEW_ACCOUNT_ROLES = ["none", "viewer", "reviewer", "editor", "baseline"] as const;
export type NewAccountRole = (typeof NEW_ACCOUNT_ROLES)[number];
export const isNewAccountRole = (v: unknown): v is NewAccountRole => (NEW_ACCOUNT_ROLES as readonly unknown[]).includes(v);

export const NEW_ACCOUNT_ROLE_LABEL: Record<NewAccountRole, string> = {
  none: "No access until a project is shared with them",
  viewer: "Viewer: can open the workspace's projects, cannot change them",
  reviewer: "Reviewer: can open and comment",
  editor: "Editor: can change the workspace's projects",
  baseline: "The same as every other member (the workspace's baseline role)",
};

/** What is written to `profiles.workspace_role` for a new account: null means "the workspace's baseline". */
export function workspaceRoleFor(choice: unknown): "none" | "viewer" | "reviewer" | "editor" | null {
  if (!isNewAccountRole(choice)) return "viewer";
  return choice === "baseline" ? null : choice;
}

/**
 * The name a new account is given. The provider's, when it sends one; otherwise the part of the address before
 * the @, tidied, so nobody is greeted as "undefined". Never longer than a name field holds.
 */
export function displayNameFor(name: string | null | undefined, email: string): string {
  const given = (name ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim();
  if (given) return given.slice(0, 120);
  const local = email.split("@")[0] ?? "";
  const words = local.replace(/[._+-]+/g, " ").replace(/\d+$/, "").trim().split(/\s+/).filter(Boolean);
  return (words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") || local || "New member").slice(0, 120);
}
