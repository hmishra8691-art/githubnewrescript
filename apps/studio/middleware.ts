import { NextResponse, type NextRequest } from "next/server";
import { originVerdict, studioSecurityHeaders } from "./lib/securityHeaders";
import { bodyVerdict, readBodyLimits, tooLargeBody } from "@rescript/storage/bodyLimit";

/**
 * PAGE ROUTING FOR SIGNED-OUT VISITORS.
 *
 * This is a redirect, NOT a security boundary, and the distinction is the
 * whole reason for this comment.
 *
 * All it does is check whether a session cookie is PRESENT, so somebody who
 * is not signed in lands on the login screen instead of an empty dashboard
 * that fails every request. It does not and cannot validate the session:
 * middleware runs at the edge with no database, so "is this session still
 * active, and whose is it?" is unanswerable here.
 *
 * Authorization happens in `lib/guard.ts`, in the route handlers, against the
 * database, on every single request. The requirement is explicit that the
 * backend must refuse an unauthorized action even if the frontend is
 * manipulated (§17, §23, §40) — so forging this cookie gets a visitor a
 * rendered page shell and a 401 from every endpoint that page calls, which is
 * exactly right.
 *
 * The runtime app (respondent-facing survey links) is a different Next.js
 * application and is deliberately untouched: a respondent must never be asked
 * to sign in to answer a survey.
 */

/*
 * `/platform` (§45) is NOT public (2026-11-10): it is for platform administrators only, in every environment. A
 * visitor without a session cookie is sent to the login here; the page itself (app/platform/page.tsx) and
 * /api/platform check the session and the platform_admin role on the server.
 */
/*
 * `/d` is the qualitative media download link, and it is public for the same
 * reason `/reset` is: the person holding it is not a Rescript user and has no
 * account to sign in with — they are a researcher who was emailed a link.
 * Bouncing it to a login would make the feature deliver nothing. The route
 * carries its own credential (a 32-byte token, stored only as a hash, dead
 * after 48 hours) and refuses everything else with a 410.
 */
/* `/docs` (and its screenshots under `/docs-media`), `/robots.txt` and `/sitemap.xml` are the public developer documentation (Phase 7; Developer Docs 2026-11-09): read by people who are not users yet and by search engines; they read no data. */
/* `/book` is an interview invitee's booking page (Q6, 0107): the token in its address is the credential, checked by /api/book/[token]. */
/* `/join` is a workspace invitation's page (0129): the token in its address is checked by /api/auth/workspace-invite; accepting needs a session. */
/* `/verify` confirms a new account's e-mail address (0133): its token is checked by /api/auth/verify. */
const PUBLIC_PATHS = ["/login", "/signup", "/forgot", "/reset", "/verify", "/sandbox", "/share", "/book", "/join", "/d", "/docs", "/docs-media", "/robots.txt", "/sitemap.xml"];

/*
 * THE BROWSER SECURITY HEADERS AND THE ORIGIN CHECK (security plan P0 items 5 and 6, 2026-12-12) are decided in
 * lib/securityHeaders.ts and applied here, to every response this function returns — pages, redirects and the API.
 * The origin check is the one thing this file does to the API: a state-changing request that names another site as
 * its origin is answered 403 in JSON before any handler runs. It is a second lock beside the SameSite cookie, not
 * the authorization (that is still lib/guard.ts, against the database, on every request).
 */
function secured(req: NextRequest, res: NextResponse): NextResponse {
  const https = req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  for (const [k, v] of Object.entries(studioSecurityHeaders(process.env, { pathname: req.nextUrl.pathname, https }))) res.headers.set(k, v);
  return res;
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const verdict = originVerdict(process.env, { method: req.method, pathname, origin: req.headers.get("origin"), host: req.headers.get("x-forwarded-host") ?? req.headers.get("host") });
  if (verdict.reason === "report_only" || !verdict.allowed) console.warn(`[rescript:origin] ${verdict.allowed ? "would refuse" : "refused"} ${req.method} ${pathname} from ${String(verdict.origin).slice(0, 120)}`);
  if (!verdict.allowed) return secured(req, NextResponse.json({ error: "This request did not come from the Studio.", code: "cross_origin" }, { status: 403 }));

  /* a ceiling on the request body (audit 2026-12-30, gap 13): decided from the declared length, before any handler */
  if (pathname.startsWith("/api/")) {
    const size = bodyVerdict(readBodyLimits(process.env, "STUDIO"), { method: req.method, pathname, contentLength: req.headers.get("content-length") });
    if (!size.allowed) { const r = tooLargeBody(size); console.warn(`[rescript:body] refused ${req.method} ${pathname}: ${size.declaredBytes} bytes declared, ${size.limitBytes} allowed`); return secured(req, NextResponse.json(r.body, { status: r.status })); }
  }

  // never interfere with the API beyond that: those routes answer 401 in JSON, which is
  // what a client can actually act on. A redirect would turn every expired
  // request into an HTML login page arriving where JSON was expected.
  if (pathname.startsWith("/api/")) return secured(req, NextResponse.next());

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const hasCookie = !!req.cookies.get("rescript_session")?.value;

  if (!hasCookie && !isPublic) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
    return secured(req, NextResponse.redirect(url));
  }

  /*
   * THE REDIRECT THAT USED TO LIVE HERE IS GONE. It was half of P0-3 and all
   * of P0-4.
   *
   * It sent any cookie-holder away from `/login` to `/`, on the reasonable-
   * sounding grounds that a signed-in user does not need a sign-in form. But
   * this file cannot tell a signed-in user from someone holding a cookie for
   * a session that ended hours ago — it runs at the edge, with no database —
   * and for that second person it was a trap:
   *
   *     /  →  page loads  →  /api/auth/me 401  →  /login  →  HERE  →  /  →  …
   *
   * an infinite loop, and no way to reach the login form by typing the URL
   * either. Two changes retire it. The API now DELETES the cookie whenever it
   * finds the session dead (`failAndSignOut` in lib/guard.ts), so a stale
   * cookie stops existing the first time anything is asked of it; and the
   * "you are already signed in" bounce moved to the login page itself, which
   * is a server component and can actually check.
   *
   * The rule this leaves behind: middleware may redirect on the ABSENCE of a
   * cookie, never on its presence. Absence is a fact it can verify.
   */

  return secured(req, NextResponse.next());
}

export const config = {
  // everything except Next's own assets and the favicon
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
