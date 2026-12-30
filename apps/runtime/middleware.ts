import { NextResponse, type NextRequest } from "next/server";
import { bodyVerdict, readBodyLimits, tooLargeBody } from "@rescript/storage/bodyLimit";
import { buildRuntimeCsp } from "./lib/csp";

/*
 * Respondent pages carry the runtime's Content-Security-Policy (S0b — `lib/csp.ts` says what it blocks and why).
 * Built once, from the environment the server booted with; RUNTIME_CSP=off|report|enforce (default enforce).
 */
const CSP = buildRuntimeCsp(process.env);

export function middleware(req: NextRequest) {
  /* a ceiling on the request body (audit 2026-12-30, gap 13): decided from the declared length, before any handler */
  if (req.nextUrl.pathname.startsWith("/api/")) {
    const size = bodyVerdict(readBodyLimits(process.env, "RUNTIME"), { method: req.method, pathname: req.nextUrl.pathname, contentLength: req.headers.get("content-length") });
    if (!size.allowed) { const r = tooLargeBody(size); console.warn(`[rescript:body] refused ${req.method} ${req.nextUrl.pathname}: ${size.declaredBytes} bytes declared, ${size.limitBytes} allowed`); return NextResponse.json(r.body, { status: r.status }); }
  }
  const res = NextResponse.next();
  if (CSP.enforce) res.headers.set("Content-Security-Policy", CSP.enforce);
  if (CSP.reportOnly) res.headers.set("Content-Security-Policy-Report-Only", CSP.reportOnly);
  return res;
}

/* every page and route except Next's static assets (a CSP on a script file does nothing) */
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
