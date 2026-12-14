import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { platformDb } from "@/lib/db";
import { invitationStatus } from "./invite";

/** WORKSPACE INVITATIONS, AGAINST THE DATABASE (2026-12-14; migration 0129). The rules are in `invite.ts`. */

export const inviteMissing = (m: string) => /workspace_invitations|rescript_accept_workspace_invitation|schema cache|does not exist/i.test(m);
export const INVITE_MIGRATION = { error: "Workspace invitations need migration 0129 applied to this database.", code: "migration_required" };

/** 32 bytes from a CSPRNG, base64url. Only its SHA-256 is stored: for the week it lives, the token is the invitation. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}
export const hashInviteToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The public address invitations link to, or null: without it a link in an e-mail cannot be built. */
export function inviteBaseUrl(): string | null {
  const v = (process.env.STUDIO_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(v) ? v : null;
}

/** An open invitation by its token, with the inviting workspace's name. Null for anything else: unknown, used, withdrawn, out of time. */
export async function openInvitation(token: string): Promise<{ id: string; customerId: string; email: string; workspaceName: string; makeAdmin: boolean; expiresAt: string } | null | "migration"> {
  if (token.length < 20 || token.length > 200) return null;
  const db = platformDb();
  const { data, error } = await db.from("workspace_invitations").select("id, customer_id, email, make_admin, expires_at, accepted_at, revoked_at").eq("token_hash", hashInviteToken(token)).maybeSingle();
  if (error) return inviteMissing(error.message) ? "migration" : null;
  if (!data || invitationStatus(data as never) !== "open") return null;
  const ws = await db.from("customers").select("name").eq("id", data.customer_id).maybeSingle();
  return { id: String(data.id), customerId: String(data.customer_id), email: String(data.email), workspaceName: String(ws.data?.name ?? ""), makeAdmin: data.make_admin === true, expiresAt: String(data.expires_at) };
}
