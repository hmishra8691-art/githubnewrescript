import { test } from "node:test";
import assert from "node:assert/strict";
import { originVerdict, studioSecurityHeaders, studioCspDirectives, studioCspMode, originCheckMode } from "./securityHeaders.ts";

const ENV = { NEXT_PUBLIC_RUNTIME_URL: "https://r.example.com", NEXT_PUBLIC_INTERVIEWS_URL: "https://i.example.com/", SUPABASE_URL: "https://abc.supabase.co", R2_ACCOUNT_ID: "acct", STUDIO_PUBLIC_URL: "https://studio.example.com" };
const page = (env: Record<string, string | undefined>, pathname = "/studio/x", https = true) => studioSecurityHeaders(env, { pathname, https });

test("every response carries the plain headers; HSTS only over https", () => {
  const h = page(ENV);
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.equal(h["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.equal(h["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");
  assert.equal(h["X-Frame-Options"], "SAMEORIGIN");
  assert.equal(page(ENV, "/login", false)["Strict-Transport-Security"], undefined);
});

test("camera, microphone, location and screen capture stay with the Studio and the apps it frames", () => {
  const p = page(ENV)["Permissions-Policy"];
  assert.match(p, /camera=\(self "https:\/\/r\.example\.com" "https:\/\/i\.example\.com"\)/);
  assert.match(p, /microphone=\(self "https:\/\/r\.example\.com"/);
  assert.match(p, /display-capture=\(self /);
  assert.match(p, /payment=\(\), usb=\(\)/);
  /* nothing configured: the respondent app's local address, as the Studio itself assumes */
  assert.match(page({})["Permissions-Policy"], /camera=\(self "http:\/\/localhost:3001"\)/);
});

test("by default the safe part is enforced and the full policy only reports", () => {
  assert.equal(studioCspMode({}), "report");
  const h = page(ENV);
  assert.equal(h["Content-Security-Policy"], "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
  const ro = h["Content-Security-Policy-Report-Only"];
  assert.match(ro, /^default-src 'self'; /);
  assert.match(ro, /connect-src 'self' https:\/\/abc\.supabase\.co wss:\/\/abc\.supabase\.co https:\/\/acct\.r2\.cloudflarestorage\.com https:\/\/r\.example\.com https:\/\/i\.example\.com/);
  assert.match(ro, /frame-src 'self' blob: https:\/\/r\.example\.com https:\/\/i\.example\.com/);
  assert.match(ro, /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com/);
  assert.match(ro, /report-uri \/api\/csp-report$/);
  assert.doesNotMatch(ro, /frame-ancestors/, "not honoured in a report-only policy");
});

test("enforce sends the whole policy as the one header; off sends none and keeps the rest", () => {
  const e = page({ ...ENV, STUDIO_CSP: "enforce" });
  assert.match(e["Content-Security-Policy"], /^default-src 'self'; .*frame-ancestors 'self'; report-uri \/api\/csp-report$/);
  assert.equal(e["Content-Security-Policy-Report-Only"], undefined);
  const off = page({ ...ENV, STUDIO_CSP: "off" });
  assert.equal(off["Content-Security-Policy"], undefined);
  assert.equal(off["X-Content-Type-Options"], "nosniff");
  assert.equal(studioCspMode({ STUDIO_CSP: "nonsense" }), "report");
});

test("a shared report and a booking page may be framed by a client's site; nothing else may", () => {
  for (const p of ["/share/abc", "/book/tok", "/share"]) {
    const h = page(ENV, p);
    assert.equal(h["X-Frame-Options"], undefined, p);
    assert.doesNotMatch(h["Content-Security-Policy"], /frame-ancestors/, p);
  }
  for (const p of ["/", "/login", "/studio/1", "/sharer", "/api/surveys"]) assert.equal(page(ENV, p)["X-Frame-Options"], "SAMEORIGIN", p);
  assert.doesNotMatch(page({ ...ENV, STUDIO_CSP: "enforce" }, "/share/abc")["Content-Security-Policy"], /frame-ancestors/);
});

test("an operator's extra origins are added where a page loads and connects; a bare word is not an origin", () => {
  const d = studioCspDirectives({ ...ENV, STUDIO_CSP_EXTRA: "https://cdn.example.net javascript:alert(1) data:x" }, { frameAncestors: true, report: false }).join("; ");
  assert.match(d, /connect-src [^;]*https:\/\/cdn\.example\.net/);
  assert.match(d, /frame-src [^;]*https:\/\/cdn\.example\.net/);
  assert.doesNotMatch(d, /javascript|alert/);
  assert.doesNotMatch(d, /report-uri/);
});

const req = (o: Partial<{ method: string; pathname: string; origin: string | null; host: string | null }>) => ({ method: "POST", pathname: "/api/surveys/1/draft", origin: null, host: "studio.example.com", ...o });

test("a state-changing API request from another site is refused; the Studio's own is not", () => {
  assert.equal(originCheckMode({}), "enforce");
  assert.deepEqual(originVerdict(ENV, req({ origin: "https://evil.example.org" })), { allowed: false, reason: "cross_origin", origin: "https://evil.example.org" });
  assert.equal(originVerdict(ENV, req({ origin: "https://studio.example.com" })).reason, "same_host");
  /* a preview deployment on another host name: the host the request was sent to is what counts */
  assert.equal(originVerdict({}, req({ origin: "https://pr-12.vercel.app", host: "pr-12.vercel.app" })).reason, "same_host");
  assert.equal(originVerdict({}, req({ origin: "http://localhost:3000", host: "localhost:3000" })).allowed, true);
  /* behind a proxy that rewrites Host, the configured public address still passes */
  assert.equal(originVerdict(ENV, req({ origin: "https://studio.example.com", host: "internal:3000" })).reason, "configured");
  /* a look-alike host, another port, another scheme's default port, and a sandboxed frame's "null" */
  for (const origin of ["https://studio.example.com.evil.org", "https://studio.example.com:8443", "https://xstudio.example.com", "null"])
    assert.equal(originVerdict(ENV, req({ origin })).allowed, false, origin);
  assert.equal(originVerdict(ENV, req({ origin: "null" })).origin, "null");
  for (const method of ["PUT", "PATCH", "DELETE", "post"]) assert.equal(originVerdict(ENV, req({ method, origin: "https://evil.example.org" })).allowed, false, method);
});

test("what the check leaves alone: reads, pages, and callers that are not a browser on another site", () => {
  assert.equal(originVerdict(ENV, req({ method: "GET", origin: "https://evil.example.org" })).reason, "safe_method");
  assert.equal(originVerdict(ENV, req({ method: "HEAD", origin: "https://evil.example.org" })).allowed, true);
  assert.equal(originVerdict(ENV, req({ pathname: "/login", origin: "https://evil.example.org" })).reason, "not_api");
  /* a server, a script, a vendor's webhook, the public API with its bearer key: no Origin header */
  assert.equal(originVerdict(ENV, req({ origin: null })).reason, "no_origin");
  assert.equal(originVerdict(ENV, req({ origin: "  " })).reason, "no_origin");
});

test("the sign-in handoff accepts its listed origins, on its own route only", () => {
  const env = { ...ENV, AUTH_HANDOFF_ORIGINS: "https://i.example.com, https://other.example.com" };
  assert.equal(originVerdict(env, req({ pathname: "/api/auth/handoff", origin: "https://i.example.com" })).reason, "handoff");
  assert.equal(originVerdict(env, req({ pathname: "/api/surveys/1/draft", origin: "https://i.example.com" })).allowed, false);
  assert.equal(originVerdict(ENV, req({ pathname: "/api/auth/handoff", origin: "https://i.example.com" })).allowed, false, "not listed, not allowed");
});

test("report mode lets the request through and says so; off does nothing", () => {
  assert.deepEqual(originVerdict({ ...ENV, STUDIO_ORIGIN_CHECK: "report" }, req({ origin: "https://evil.example.org" })), { allowed: true, reason: "report_only", origin: "https://evil.example.org" });
  assert.equal(originVerdict({ ...ENV, STUDIO_ORIGIN_CHECK: "off" }, req({ origin: "https://evil.example.org" })).reason, "off");
});
