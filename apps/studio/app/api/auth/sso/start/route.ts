import { NextRequest, NextResponse } from "next/server";
import { platformDb } from "@/lib/db";
import { safeReturnPath } from "@/lib/sso/decide";
import { rateLimitByAddress } from "@/lib/rateLimit";
import { RATE_BUCKETS } from "@/lib/rateLimitRules";
import { domainOfEmail } from "@/lib/sso/domains";
import { loadConnection, setAttemptCookie, ssoUnavailable, startAttempt } from "@/lib/sso/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SINGLE SIGN-ON: WHERE DOES THIS ADDRESS SIGN IN? (2026-12-14; docs/SSO-DESIGN-2026-12-14.md, patch 2)
 *
 *   POST { email, next? }  ->  { sso: true, url, required }
 *                                                   the address's domain is verified for a workspace with single
 *                                                   sign-on switched on: open `url` (the workspace's provider).
 *                                                   `required`: that workspace has switched passwords off.
 *   POST { email, probe: true }  ->  { sso: true, required }   the same question without starting anything: no
 *                                                   request to the provider, no attempt. The sign-in page asks
 *                                                   it to decide whether to show a password box (patch 3).
 *                          ->  { sso: false }       anything else: no such domain, not verified, switched off, a
 *                                                   provider that cannot be reached, a server not set up for it
 *
 * NO SESSION, BY DESIGN: this is asked by someone who is not signed in yet. It reads only which workspace has
 * proved a domain and whether its single sign-on is on, and it answers the same `{ sso: false }` for every reason
 * there is no single sign-on, so it does not say which organisations are customers. It signs nobody in: that is
 * the callback's job, after the provider has answered.
 */
const NO = () => NextResponse.json({ sso: false }, { headers: { "cache-control": "no-store" } });

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const domain = domainOfEmail(body?.email);
  if (!domain || ssoUnavailable()) return NO();
  /*
   * Patch 6: sixty of these in five minutes from one network address, then the same `{ sso: false }` as for any
   * address with no single sign-on. Not a 429: the sign-in page treats "no" as "show the password form", which is
   * the right thing for a person to see, and a script learns nothing from being told it was limited.
   */
  if (!(await rateLimitByAddress(req, RATE_BUCKETS.ssoStart)).allowed) return NO();
  try {
    const { data: owner } = await platformDb().from("sso_domains").select("customer_id").eq("domain", domain).eq("status", "verified").maybeSingle();
    if (!owner?.customer_id) return NO();
    const { row } = await loadConnection(owner.customer_id);
    if (!row || row.mode === "off" || row.protocol !== "oidc") return NO();
    const required = row.mode === "required";
    if (body?.probe === true) return NextResponse.json({ sso: true, required }, { headers: { "cache-control": "no-store" } });
    const started = await startAttempt(row, { purpose: "login", returnTo: safeReturnPath(body?.next) });
    if (!started.ok) {
      console.error("[rescript:sso] a sign-in could not be started", { connectionId: row.id, code: started.code, detail: started.detail.slice(0, 200) });
      return NO();
    }
    const res = NextResponse.json({ sso: true, url: started.url, required }, { headers: { "cache-control": "no-store" } });
    setAttemptCookie(res, started.cookie);
    return res;
  } catch (e) {
    console.error("[rescript:sso] start failed", { error: (e as Error).message });
    return NO();
  }
}
