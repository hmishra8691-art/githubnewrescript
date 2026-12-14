/**
 * WORKSPACE INVITATIONS — the rules, without a database (2026-12-14; migration 0129).
 *
 * Since 0129 an invitation is the only way an account enters an existing workspace. Typing the organisation's
 * name at sign-up used to do it, for anyone.
 */

/** How long a mailed link works. Short, because the link is the whole proof. */
export const INVITE_DAYS = 7;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function checkInviteEmail(raw: unknown): { ok: true; email: string } | { ok: false; error: string } {
  const email = String(raw ?? "").trim().toLowerCase();
  if (!email) return { ok: false, error: "Enter the e-mail address of the person to invite." };
  if (email.length > 320 || !EMAIL.test(email)) return { ok: false, error: "That is not an e-mail address." };
  return { ok: true, email };
}

export interface InvitationFacts { accepted_at: string | null; revoked_at: string | null; expires_at: string }
export type InvitationStatus = "open" | "accepted" | "revoked" | "expired";

export function invitationStatus(i: InvitationFacts, now = Date.now()): InvitationStatus {
  if (i.accepted_at) return "accepted";
  if (i.revoked_at) return "revoked";
  return Date.parse(i.expires_at) > now ? "open" : "expired";
}

export const expiryFrom = (now = Date.now()): string => new Date(now + INVITE_DAYS * 86_400_000).toISOString();

/** What the database's accept function answered (0129), as it is said to the person. */
export type JoinOutcome = "joined" | "already_member" | "invalid" | "wrong_email" | "owns_projects";
export const isJoinOutcome = (v: unknown): v is JoinOutcome => v === "joined" || v === "already_member" || v === "invalid" || v === "wrong_email" || v === "owns_projects";

export function joinMessage(outcome: JoinOutcome, workspace: string | null): { ok: boolean; status: number; message: string } {
  const ws = workspace || "the workspace";
  switch (outcome) {
    case "joined": return { ok: true, status: 200, message: `You have joined ${ws}.` };
    case "already_member": return { ok: true, status: 200, message: `You are already a member of ${ws}.` };
    case "wrong_email": return { ok: false, status: 403, message: "This invitation was sent to a different e-mail address. Sign in with the account for that address, or ask for an invitation to this one." };
    case "owns_projects": return { ok: false, status: 409, message: `Your account owns projects in the workspace it is in now. They belong to that workspace and would be left without their owner, so the account was not moved. Transfer or delete those projects first, or ask the platform's administrator for help, then use this link again.` };
    default: return { ok: false, status: 410, message: "This invitation is no longer valid: it has expired, was withdrawn or has already been used. Ask for a new one." };
  }
}

/**
 * Whether a new invitation may be sent. `member`: the address already belongs to an account in this workspace.
 * An address with an account in ANOTHER workspace may be invited: accepting moves the account (if that strands
 * nothing), and the page says so before they accept.
 */
export function canInvite(f: { memberOfThisWorkspace: boolean }): { ok: true } | { ok: false; error: string } {
  return f.memberOfThisWorkspace ? { ok: false, error: "That person is already a member of this workspace." } : { ok: true };
}
