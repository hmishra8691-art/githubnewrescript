import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { audit, isFailure, requireUser } from "@/lib/guard";
import { rateLimitByUser, tooMany } from "@/lib/rateLimit";
import { RATE_BUCKETS } from "@/lib/rateLimitRules";
import { isJoinOutcome, joinMessage } from "@/lib/workspace/invite";
import { hashInviteToken, INVITE_MIGRATION, inviteMissing } from "@/lib/workspace/inviteServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * ACCEPT A WORKSPACE INVITATION WITH AN EXISTING ACCOUNT (2026-12-14; migration 0129).
 *
 *   POST { token }  ->  { ok, outcome, message }
 *
 * The signed-in account is moved into the inviting workspace by the database, in one transaction
 * (`rescript_accept_workspace_invitation`), which refuses when the invitation is for another address, is no
 * longer open, or when the account owns projects in the workspace it would leave. Nothing is decided here.
 *
 * WHO. Any signed-in account, for itself only: the account moved is the session's, never one named in the body.
 */
export async function POST(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  /* patch 6: ten attempts in five minutes per account. A signed-in account trying tokens is still trying tokens. */
  const rate = await rateLimitByUser(user.userId, RATE_BUCKETS.inviteJoin);
  if (!rate.allowed) return tooMany(rate.retryAfterSeconds);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (token.length < 20 || token.length > 200) return NextResponse.json({ ok: false, outcome: "invalid", error: joinMessage("invalid", null).message }, { status: 410 });

  const { data, error } = await platformDb().rpc("rescript_accept_workspace_invitation", { p_user: user.userId, p_token_hash: hashInviteToken(token) });
  if (error) {
    if (inviteMissing(error.message)) return NextResponse.json(INVITE_MIGRATION, { status: 503 });
    console.error("[rescript:workspace] an invitation could not be accepted", { error: error.message });
    return NextResponse.json({ error: "The invitation could not be accepted just now. Try again." }, { status: 500 });
  }
  const row = (Array.isArray(data) ? data[0] : data) as { outcome?: string; customer_id?: string | null; workspace_name?: string | null } | null;
  const outcome = isJoinOutcome(row?.outcome) ? row!.outcome as never : "invalid";
  const said = joinMessage(outcome, row?.workspace_name ?? null);
  /* the joining itself is written to the log by the database, in the same transaction; a refusal is written here */
  if (!said.ok && outcome !== "invalid") {
    await audit({ req, action: "workspace.join_refused", userId: user.userId, sessionId: user.sessionId, customerId: row?.customer_id ?? null, detail: { reason: outcome } });
  }
  return NextResponse.json({ ok: said.ok, outcome, message: said.message, error: said.ok ? undefined : said.message }, { status: said.status });
}
