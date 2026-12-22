import { NextRequest, NextResponse } from "next/server";
import { parseIdentifier } from "@rescript/access";
import { findAccount, verifyPassword } from "@/lib/authServer";
import { platformDb } from "@/lib/db";
import { audit } from "@/lib/guard";
import { rateLimitByAddress, tooMany } from "@/lib/rateLimit";
import { RATE_BUCKETS } from "@/lib/rateLimitRules";
import { isVerifyOutcome, RESEND_ANSWER, verifyMessage } from "@/lib/signup/verification";
import { hashVerifyToken, sendVerification, verificationMissing } from "@/lib/signup/verificationServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * PROVING A NEW ACCOUNT'S E-MAIL ADDRESS (2026-12-22; migration 0133).
 *
 *   POST { token }                         the link was opened: the account becomes usable. It does NOT sign
 *                                          anyone in: whoever opens the link proves the mailbox, and then signs
 *                                          in with the password only they know.
 *   POST { action: "resend", identifier, password }
 *                                          send the link again. The password is required, and the answer is the
 *                                          same sentence whatever happened.
 *
 * NO SESSION, BY DESIGN: both are asked by someone who cannot sign in yet. What guards them:
 *   - the token is 32 random bytes, mailed to one address, stored only as a hash, good for 24 hours, and the
 *     database gives one answer for every link that is not good;
 *   - a new link is sent only to an account that is waiting AND whose password was just given correctly, so this
 *     cannot be used to mail a stranger, and at most three times in a quarter of an hour per account;
 *   - twenty requests in five minutes per network address (0132).
 * A disabled account is never made active by a link.
 */
const headers = { "cache-control": "no-store" };

export async function POST(req: NextRequest) {
  const rate = await rateLimitByAddress(req, RATE_BUCKETS.verify);
  if (!rate.allowed) return tooMany(rate.retryAfterSeconds);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  if (body?.action === "resend") {
    const same = NextResponse.json({ ok: true, message: RESEND_ANSWER }, { headers });
    const identifier = parseIdentifier(String(body.identifier ?? "").trim());
    const password = String(body.password ?? "");
    if (identifier.kind === "unknown" || !password) return same;
    const account = await findAccount(identifier);
    if (!account?.email || account.status !== "pending") return same;
    /* the password, so that only the person who made the account can have mail sent to its address */
    if (!(await verifyPassword(account.email, password))) return same;
    const sent = await sendVerification({ id: account.id, email: account.email, name: account.full_name ?? null }, req);
    await audit({ req, action: "user.verification_sent", userId: account.id, customerId: account.customer_id, detail: { mailed: sent.sent, ...(sent.sent ? {} : { reason: sent.reason }), at: "resend" } });
    return same;
  }

  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (token.length < 20 || token.length > 200) return NextResponse.json({ ok: false, error: verifyMessage("invalid").message, code: "invalid" }, { status: 410, headers });
  const { data, error } = await platformDb().rpc("rescript_verify_email", { p_token_hash: hashVerifyToken(token) });
  if (error) {
    if (verificationMissing(error.message)) return NextResponse.json({ error: "Confirming an address needs migration 0133 applied to this database.", code: "migration_required" }, { status: 503, headers });
    console.error("[rescript:auth] an address could not be confirmed", { error: error.message });
    return NextResponse.json({ error: "That did not go through. Try the link again in a moment." }, { status: 500, headers });
  }
  const row = (Array.isArray(data) ? data[0] : data) as { outcome?: string } | null;
  const outcome = isVerifyOutcome(row?.outcome) ? row!.outcome as "verified" | "already" | "invalid" : "invalid";
  const said = verifyMessage(outcome);
  /* the confirmation itself is written to the security log by the database, in the same transaction */
  return NextResponse.json(said.ok ? { ok: true, outcome, message: said.message } : { ok: false, error: said.message, code: outcome }, { status: said.status, headers });
}
