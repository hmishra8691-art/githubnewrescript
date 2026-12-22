import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { emailVerificationEmail } from "@rescript/mail";
import { ipHashOf } from "@/lib/authServer";
import { platformDb } from "@/lib/db";
import { sendMail } from "@/lib/mail";
import { mayResend, pendingGivesWay, VERIFY_HOURS, VERIFY_RESEND_WINDOW_MINUTES } from "./verification";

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
