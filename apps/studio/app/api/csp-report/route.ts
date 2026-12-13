import { NextResponse, type NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * WHERE THE BROWSER REPORTS A CONTENT-SECURITY-POLICY VIOLATION (security plan P0 item 5, 2026-12-12).
 *
 * The Studio's full policy is sent as Report-Only first (lib/securityHeaders.ts). A report-only policy that reports
 * to nobody teaches nothing, so each violation becomes one `[rescript:csp]` log line: the directive, what was
 * blocked and on which page — enough to say what the policy still has to allow before it is enforced.
 *
 * Public on purpose: a browser sends the report without credentials, and often for a page with no session (the
 * login screen). It stores nothing, answers nothing, reads at most 8 KB, keeps only four short fields, and logs at
 * most 20 lines a minute per server process, so it cannot be used to fill the log.
 */
const MAX_BYTES = 8 * 1024;
const PER_MINUTE = 20;
let windowStart = 0, inWindow = 0;

const short = (v: unknown, n: number) => String(v ?? "").replace(/[\r\n\t]+/g, " ").slice(0, n);
/** an address without its query or fragment: a page URL can carry a token */
const bare = (v: unknown) => short(String(v ?? "").split(/[?#]/)[0], 200);

export async function POST(req: NextRequest) {
  const done = new NextResponse(null, { status: 204 });
  let text = "";
  try { text = (await req.text()).slice(0, MAX_BYTES); } catch { return done; }
  let body: any;
  try { body = JSON.parse(text); } catch { return done; }
  const r = body?.["csp-report"] ?? (Array.isArray(body) ? body[0]?.body : body) ?? {};
  const directive = short(r["effective-directive"] ?? r["violated-directive"] ?? r.effectiveDirective, 60);
  if (!directive) return done;
  const now = Date.now();
  if (now - windowStart > 60_000) { windowStart = now; inWindow = 0; }
  if (++inWindow > PER_MINUTE) return done;
  console.warn(`[rescript:csp] ${directive} blocked ${bare(r["blocked-uri"] ?? r.blockedURL) || "(inline)"} on ${bare(r["document-uri"] ?? r.documentURL)} (${short(r.disposition ?? "report", 10)})`);
  return done;
}
