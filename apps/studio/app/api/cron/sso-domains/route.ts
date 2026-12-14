import "server-only";
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { platformDb } from "@/lib/db";
import { applyDomainCheck, DOMAIN_COLUMNS, type DomainRow } from "@/lib/sso/domainService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * SINGLE SIGN-ON: THE DAILY CHECK OF CLAIMED DOMAINS (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 1).
 *
 * A verified domain is trusted only while its DNS record stands. Once a day each pending and verified claim is
 * looked up again, the longest-unchecked first: a pending one whose record has appeared becomes verified, a
 * verified one whose record is gone starts its seven days of grace and lapses when they run out. A lapsed claim is
 * not looked up again by this job; its administrator presses "Check now".
 *
 * Bounded: ROWS a run inside BUDGET_MS; the rest is tomorrow's (or the next run's, if the schedule is tightened).
 */
const ROWS = 200;
const BUDGET_MS = 45_000;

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
  const started = Date.now();
  const { data, error } = await platformDb().from("sso_domains").select(DOMAIN_COLUMNS)
    .in("status", ["pending", "verified"]).order("last_checked_at", { ascending: true, nullsFirst: true }).limit(ROWS);
  if (error) {
    if (/sso_domains|schema cache|does not exist/i.test(error.message)) return NextResponse.json({ ok: true, skipped: "migration 0127 not applied" });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const out = { found: (data ?? []).length, checked: 0, verified: 0, lost: 0, recovered: 0, left: 0 };
  for (const row of (data ?? []) as unknown as DomainRow[]) {
    if (Date.now() - started > BUDGET_MS) { out.left++; continue; }
    const r = await applyDomainCheck(row, { userId: null });
    out.checked++;
    if (r.changed) out[r.changed]++;
  }
  console.info("[rescript:sso] domain check", JSON.stringify({ ...out, ms: Date.now() - started }));
  return NextResponse.json({ ok: true, ...out });
}
