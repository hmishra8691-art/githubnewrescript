import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { rateLimitByAddress, tooMany } from "@/lib/rateLimit";
import { RATE_BUCKETS } from "@/lib/rateLimitRules";
import { INVITE_MIGRATION, openInvitation } from "@/lib/workspace/inviteServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * WHAT IS THIS INVITATION? (2026-12-14; migration 0129)
 *
 *   GET ?token=<from the mailed link>  ->  { workspace, email, asAdmin, expiresAt, hasAccount }
 *                                      ->  404 for anything that is not an open invitation
 *
 * NO SESSION, BY DESIGN: it is asked by the invited person before they have an account, or before they have
 * signed in. The token is the credential: 32 random bytes, mailed to one address, stored only as a hash. Without
 * it this answers nothing about any workspace; with it, it says what the e-mail already said (which workspace,
 * which address) plus whether that address has an account, so the page can offer "sign in" or "create account".
 * It changes nothing: accepting is /api/workspace/join (signed in) or sign-up (the database trigger).
 */
export async function GET(req: NextRequest) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const headers = { "cache-control": "no-store" };
  /* patch 6: thirty look-ups in five minutes from one network address. Each wrong guess at a token is one. */
  const rate = await rateLimitByAddress(req, RATE_BUCKETS.inviteLookup);
  if (!rate.allowed) return tooMany(rate.retryAfterSeconds);
  const inv = await openInvitation(token);
  if (inv === "migration") return NextResponse.json(INVITE_MIGRATION, { status: 503, headers });
  if (!inv) return NextResponse.json({ error: "This invitation is no longer valid: it has expired, was withdrawn or has already been used. Ask for a new one.", code: "invalid" }, { status: 404, headers });
  const account = await platformDb().from("profiles").select("id, status").eq("email", inv.email).maybeSingle();
  /* an account that never confirmed its address (0133) cannot sign in: the invited person creates theirs, which replaces it */
  return NextResponse.json({ workspace: inv.workspaceName, email: inv.email, asAdmin: inv.makeAdmin, expiresAt: inv.expiresAt, hasAccount: !!account.data && account.data.status !== "pending" }, { headers });
}
