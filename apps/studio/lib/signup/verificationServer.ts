import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { accountExistsEmail, emailVerificationEmail } from "@rescript/mail";
import { ipHashOf } from "@/lib/authServer";
import { platformDb } from "@/lib/db";
import { sendMail } from "@/lib/mail";
import { existingNoticeKey, mayResend, pendingGivesWay, VERIFY_HOURS, VERIFY_RESEND_WINDOW_MINUTES } from "./verification";

/** PROVING AN E-MAIL ADDRESS, AGAINST THE DATABASE AND THE MAIL PROVIDER (2026-12-22; migration 0133). */

export const verificationMissing = (m: string) => /email_verifications|rescript_verify_email|schema cache|does not exist/i.test(m);
export const hashVerifyToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Mail a link to a pending account. A new token each time; only its SHA-256 is stored. Returns whether the mail
 * went out, and why not when it did not: the caller decides what to tell whom.
 */
export async function sendVerification(account: { id: string; email: string; name: string | null }, req: NextRequest): Promise<{ sent: true } | { sent: false; reason: string }> {
  const base = (process.env.STUDIO_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) return { sent: false, reason: "no_public_address" };
  const db = platformDb();
  const since = new Date(Date.now() - VERIFY_RESEND_WINDOW_MINUTES * 60_000).toISOString();
  const recent = await db.from("email_verifications").select("id", { count: "exact", head: true }).eq("user_id", account.id).gte("created_at", since);
  if (recent.error) return { sent: false, reason: verificationMissing(recent.error.message) ? "migration_required" : "unavailable" };
  if (!mayResend(recent.count ?? 0)) return { sent: false, reason: "throttled" };

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + VERIFY_HOURS * 3_600_000).toISOString();
  const ins = await db.from("email_verifications").insert({ user_id: account.id, token_hash: hashVerifyToken(token), expires_at: expiresAt, requested_ip_hash: ipHashOf(req) });
  if (ins.error) return { sent: false, reason: "unavailable" };
  const mail = emailVerificationEmail({ name: account.name, url: `${base}/verify?token=${encodeURIComponent(token)}`, expiresInHours: VERIFY_HOURS });
  const out = await sendMail({ to: account.email, subject: mail.subject, text: mail.text, html: mail.html, kind: "email_verification", userId: account.id });
  if (!out.sent) {
    console.error("[rescript:auth] verification e-mail not sent", { reason: out.reason, detail: "detail" in out ? out.detail : undefined });
    return { sent: false, reason: out.reason };
  }
  return { sent: true };
}

/**
 * An account that was never verified does not hold its address. When the same address signs up again, is invited,
 * or arrives by single sign-on, the pending account is removed first: it never signed in (a pending account
 * cannot), so it owns nothing and nobody loses anything. An ACTIVE or DISABLED account is never touched here.
 *
 * `respectHold`: for an UNINVITED sign-up, an account made in the last ten minutes stays ("held"), so a person's
 * address cannot be signed up again and again to kill their link and fill their inbox. An invitation or single
 * sign-on is proof of the address and passes false.
 */
export async function removePendingAccount(email: string, respectHold = false): Promise<"none" | "removed" | "held"> {
  const db = platformDb();
  const { data, error } = await db.from("profiles").select("id, status, created_at").eq("email", email.toLowerCase()).maybeSingle();
  if (error || !data || data.status !== "pending") return "none";
  if (respectHold && !pendingGivesWay((data.created_at as string | null) ?? null)) return "held";
  /* belt and braces: a pending account with a session or a project is not what this function is for */
  const [sessions, owned] = await Promise.all([
    db.from("user_sessions").select("id", { count: "exact", head: true }).eq("user_id", data.id),
    db.from("surveys").select("id", { count: "exact", head: true }).eq("owner_id", data.id),
  ]);
  if ((sessions.count ?? 0) > 0 || (owned.count ?? 0) > 0) return "none";
  const gone = await db.auth.admin.deleteUser(String(data.id));
  if (gone.error) { console.error("[rescript:auth] an unverified account could not be removed", { error: gone.error.message }); return "none"; }
  return "removed";
}

/**
 * An account whose owner has just proved the address another way (a password reset link, redeemed) becomes
 * usable. Only a PENDING account: a disabled one stays disabled. Returns true when it was confirmed here.
 */
export async function confirmPendingAccount(userId: string): Promise<boolean> {
  const db = platformDb();
  const { data, error } = await db.from("profiles").update({ status: "active", updated_at: new Date().toISOString() }).eq("id", userId).eq("status", "pending").select("id");
  if (error || !data?.length) return false;
  await db.from("email_verifications").update({ used_at: new Date().toISOString() }).eq("user_id", userId).is("used_at", null);
  return true;
}

/**
 * Tell the owner of an address that someone tried to sign up with it. Sent to the address itself and to nobody
 * else, at most once per ten minutes (the mail log's own de-duplication). Never throws: the sign-up's answer must
 * not depend on whether this went out.
 */
export async function sendExistingAccountNotice(account: { id: string; email: string; name: string | null }): Promise<boolean> {
  try {
    const base = (process.env.STUDIO_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(base)) return false;
    const mail = accountExistsEmail({ name: account.name, signInUrl: `${base}/login`, resetUrl: `${base}/forgot` });
    const out = await sendMail({ to: account.email, subject: mail.subject, text: mail.text, html: mail.html, kind: "email_verification", userId: account.id, dedupeKey: existingNoticeKey(account.email) });
    return out.sent;
  } catch (e) {
    console.error("[rescript:auth] the existing-account notice could not be sent", { error: (e as Error).message });
    return false;
  }
}

/**
 * The nightly clean-up: accounts that asked to be confirmed more than `before` ago and never were. Each is
 * checked again here (still pending, no session ever, owns no project) and removed through the account service.
 * The empty workspace each was given is left in place: removing a workspace is not something a clean-up job
 * should be able to do. Bounded by `limit`; the rest is tomorrow's.
 */
export async function removeStaleUnverified(before: string, limit: number): Promise<{ found: number; removed: number; kept: number; error: string | null }> {
  const db = platformDb();
  const { data, error } = await db.from("profiles").select("id").eq("status", "pending").lt("created_at", before).order("created_at").limit(limit);
  if (error) return { found: 0, removed: 0, kept: 0, error: error.message };
  let removed = 0, kept = 0;
  for (const p of data ?? []) {
    const id = String(p.id);
    const [fresh, sessions, owned] = await Promise.all([
      db.from("profiles").select("status").eq("id", id).maybeSingle(),
      db.from("user_sessions").select("id", { count: "exact", head: true }).eq("user_id", id),
      db.from("surveys").select("id", { count: "exact", head: true }).eq("owner_id", id),
    ]);
    if (fresh.data?.status !== "pending" || (sessions.count ?? 0) > 0 || (owned.count ?? 0) > 0) { kept++; continue; }
    const gone = await db.auth.admin.deleteUser(id);
    if (gone.error) { kept++; console.error("[rescript:auth] an unverified account could not be removed", { error: gone.error.message }); } else removed++;
  }
  return { found: (data ?? []).length, removed, kept, error: null };
}
