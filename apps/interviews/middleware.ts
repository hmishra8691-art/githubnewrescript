import { NextResponse, type NextRequest } from "next/server";
import { bodyVerdict, readBodyLimits, tooLargeBody } from "@rescript/storage/bodyLimit";

/**
 * A CEILING ON THE REQUEST BODY (platform audit 2026-12-30, gap 13) — the one thing this middleware does, and only
 * for the API. Decided from the length the request declares, before any handler reads it. The numbers and what it
 * cannot stop are in `@rescript/storage/bodyLimit` (INTERVIEWS_MAX_BODY_MB, INTERVIEWS_MAX_FILE_BODY_MB).
 */
export function middleware(req: NextRequest) {
  const size = bodyVerdict(readBodyLimits(process.env, "INTERVIEWS"), { method: req.method, pathname: req.nextUrl.pathname, contentLength: req.headers.get("content-length") });
  if (!size.allowed) {
    const r = tooLargeBody(size);
    console.warn(`[rescript:body] refused ${req.method} ${req.nextUrl.pathname}: ${size.declaredBytes} bytes declared, ${size.limitBytes} allowed`);
    return NextResponse.json(r.body, { status: r.status });
  }
  return NextResponse.next();
}

export const config = { matcher: ["/api/:path*"] };
