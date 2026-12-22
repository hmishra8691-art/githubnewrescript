import "server-only";
import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { ipHashOf } from "@/lib/authServer";
import { platformDb } from "@/lib/db";
import { tooManyMessage, verdictFrom, type RateBucket, type RateVerdict } from "./rateLimitRules";

/** RATE LIMITS, AGAINST THE DATABASE (2026-12-22; migration 0132). The numbers and the fail-open rule are in `rateLimitRules.ts`. */

async function hit(b: RateBucket, keyHash: string | null): Promise<RateVerdict> {
  /* a caller that cannot be told apart from every other is not counted: one shared counter would let anyone exhaust it for everyone */
  if (!keyHash) return { allowed: true };
  try {
    const { data, error } = await platformDb().rpc("rescript_rate_hit", { p_bucket: b.bucket, p_key_hash: keyHash, p_window_seconds: b.windowSeconds, p_limit: b.limit });
    if (error && !/rescript_rate_hit|schema cache|does not exist/i.test(error.message)) console.error("[rescript:rate] the limit could not be checked; the request was allowed", { bucket: b.bucket, error: error.message });
    return verdictFrom(Array.isArray(data) ? data[0] : data, error);
  } catch (e) {
    console.error("[rescript:rate] the limit could not be checked; the request was allowed", { bucket: b.bucket, error: (e as Error).message });
    return { allowed: true };
  }
}

/** One request from this network address against a bucket. */
export const rateLimitByAddress = (req: NextRequest, b: RateBucket): Promise<RateVerdict> => hit(b, ipHashOf(req));
/** One request by this account against a bucket. The id is hashed like an address: the table holds no identifiers. */
export const rateLimitByUser = (userId: string, b: RateBucket): Promise<RateVerdict> => hit(b, createHash("sha256").update(`user:${userId}`).digest("hex").slice(0, 24));

export function tooMany(retryAfterSeconds: number): NextResponse {
  return NextResponse.json({ error: tooManyMessage(retryAfterSeconds), code: "rate_limited" }, { status: 429, headers: { "retry-after": String(retryAfterSeconds), "cache-control": "no-store" } });
}
