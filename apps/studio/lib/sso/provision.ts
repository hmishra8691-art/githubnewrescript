import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { platformDb } from "@/lib/db";
import { removePendingAccount } from "@/lib/signup/verificationServer";
import { displayNameFor, workspaceRoleFor } from "./provisionRules";

/**
 * AN ACCOUNT CREATED ON FIRST SIGN-IN (2026-12-22; docs/SSO-DESIGN-2026-12-14.md, patch 4; migration 0130).
 *
 * Called only after `decideSsoSignIn` answered "create": the workspace's own provider signed the answer, the
 * address is in a domain the workspace has proved, nobody has that address, and the workspace creates accounts.
 *
 * HOW THE ACCOUNT LANDS IN THE WORKSPACE. Through the one door there is (0129): the sign-up trigger joins an
 * existing workspace only for an open invitation addressed to that e-mail. So this writes one, valid for five
 * minutes, and names it in the new account's metadata. If a person had ALREADY invited that address, their
 * invitation is the one used, and the account is what they invited (a member on the baseline, or an
 * administrator): a person's decision outranks the connection's default. No password is set: the account signs in
 * through the provider, and can ask for a password by e-mail where the workspace still allows passwords.
 *
 * WHAT CAN GO WRONG, AND WHAT IS LEFT BEHIND. If the account does not end up in this workspace (the database
 * has no 0129, or the invitation was withdrawn in the same instant), it is removed again: an account in a
 * workspace of its own would be refused by single sign-on ever after as "belongs to a different workspace".
 * Nothing else is undone, because nothing else was done.
 */

export type Provisioned =
  | { ok: true; userId: string; role: string | null; invited: boolean; asAdmin: boolean }
  /** `raced`: somebody created the account between the decision and now; the caller decides again from fresh facts */
  | { ok: false; raced: boolean; why: string };

export async function createSsoAccount(args: { workspaceId: string; email: string; name: string | null; newAccountRole: string | null; connectionId: string }): Promise<Provisioned> {
  const db = platformDb();
  const email = args.email.toLowerCase();

  /* a person's open invitation for this address, if there is one; otherwise one of our own, five minutes long */
  const open = await db.from("workspace_invitations").select("id, token_hash, make_admin, expires_at").eq("customer_id", args.workspaceId).eq("email", email).is("accepted_at", null).is("revoked_at", null).maybeSingle();
  if (open.error) return { ok: false, raced: false, why: `invitations could not be read: ${open.error.message}` };
  const invited = !!open.data && Date.parse(String(open.data.expires_at)) > Date.now();
  let hash = invited ? String(open.data!.token_hash) : "";
  let ownInvitation: string | null = null;
  if (!invited) {
    /* an expired one still holds the "one open invitation per address" slot: close it */
    if (open.data) await db.from("workspace_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", open.data.id);
    hash = createHash("sha256").update(randomBytes(32)).digest("hex");
    const ins = await db.from("workspace_invitations").insert({ customer_id: args.workspaceId, email, token_hash: hash, make_admin: false, expires_at: new Date(Date.now() + 5 * 60_000).toISOString() }).select("id").maybeSingle();
    if (ins.error || !ins.data) return { ok: false, raced: /duplicate key/i.test(ins.error?.message ?? ""), why: `the way in could not be prepared: ${ins.error?.message ?? "no row"}` };
    ownInvitation = String(ins.data.id);
  }
  const withdrawOwn = async () => { if (ownInvitation) await db.from("workspace_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", ownInvitation).is("accepted_at", null); };

  /* an unconfirmed sign-up with this address (0133) gives way: it never signed in and owns nothing */
  await removePendingAccount(email);
  const created = await db.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { full_name: displayNameFor(args.name, email), workspace_invite: hash, created_by: "sso", sso_connection: args.connectionId },
  });
  if (created.error || !created.data.user) {
    await withdrawOwn();
    const msg = created.error?.message ?? "no user returned";
    return { ok: false, raced: /already been registered|already exists|duplicate/i.test(msg), why: msg };
  }
  const userId = created.data.user.id;

  const profile = await db.from("profiles").select("id, customer_id, workspace_admin").eq("id", userId).maybeSingle();
  if (!profile.data || profile.data.customer_id !== args.workspaceId) {
    await withdrawOwn();
    const removed = await db.auth.admin.deleteUser(userId);
    console.error("[rescript:sso] a new account did not land in its workspace and was removed again", { removed: !removed.error, error: removed.error?.message });
    return { ok: false, raced: false, why: "the new account did not land in the workspace (is migration 0129 applied?)" };
  }

  /* invited by a person: the baseline, as they intended. Created by the directory alone: the connection's choice. */
  const role = invited ? null : workspaceRoleFor(args.newAccountRole);
  if (role !== null) {
    const set = await db.from("profiles").update({ workspace_role: role, updated_at: new Date().toISOString() }).eq("id", userId);
    if (set.error) {
      /* without the role the account would hold the baseline (an editor, usually): more than was chosen. Not that. */
      await db.auth.admin.deleteUser(userId);
      return { ok: false, raced: false, why: `the new account's role could not be set (is migration 0130 applied?): ${set.error.message}` };
    }
  }
  return { ok: true, userId, role, invited, asAdmin: profile.data.workspace_admin === true };
}
