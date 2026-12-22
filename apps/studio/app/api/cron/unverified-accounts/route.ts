import "server-only";
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { platformDb } from "@/lib/db";
import { unverifiedCutoff, UNVERIFIED_KEEP_DAYS } from "@/lib/signup/verification";
import { removeStaleUnverified } from "@/lib/signup/verificationServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * THE NIGHTLY CLEAN-UP OF ACCOUNTS THAT NEVER CONFIRMED THEIR ADDRESS (2026-12-22; migration 0133).
 *
 * A sign-up that is never confirmed leaves an account nobody can use. It is already removed when its address is
 * used again; this removes the ones whose address never comes back, seven days after they were made. Such an
 * account never signed in (a pending account cannot) and owns nothing; each is checked again for exactly that
 * before it is removed. Its empty workspace is left in place.
 *
 * One line in the security log per run that removed anything, with the count and no addresses.
 * Bounded: ROWS a run; the rest is the next night's.
 */
const ROWS = 100;

function authorised(req: Request): boolean {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return false;
  const header = req.headers.get("authorization") ?? "";
  const offered = header.startsWith("Bearer ") ? header.slice(7) : header;
  const a = Buffer.from(offered), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

// the bearer token is checked in each handler's FIRST statement (the auth-guard audit's rule for a scheduler route)
export async function GET(req: Request) { if (!authorised(req)) return NextResponse.json({ error: "not authorised" }, { status: 401 }); return run(); }
export async function POST(req: Request) { if (!authorised(req)) return NextResponse.json({ error: "not authorised" }, { status: 401 }); return run(); }

async function run(): Promise<NextResponse> {
  const out = await removeStaleUnverified(unverifiedCutoff(), ROWS);
  if (out.error) return NextResponse.json({ error: out.error }, { status: 500 });
  if (out.removed > 0) {
    /* written directly: there is no person and no request behind this, and no workspace it belongs to */
    const { error } = await platformDb().from("audit_logs").insert({ action: "user.unverified_removed", entity: "user", detail: { removed: out.removed, kept: out.kept, olderThanDays: UNVERIFIED_KEEP_DAYS } });
    if (error) console.error("[rescript:audit] NOT RECORDED", { action: "user.unverified_removed", error: error.message });
  }
  return NextResponse.json({ ok: true, ...out, olderThanDays: UNVERIFIED_KEEP_DAYS });
}
