#!/usr/bin/env node
/**
 * The Studio's security headers and origin check, on the wire and in a browser (security plan P0 items 5 and 6).
 *
 *   Studio dev server on :3000 (no database needed), then: node scripts/security-headers-browser-test.mjs
 *
 * What it shows: the headers are on pages and API answers; a state-changing request from another site is refused and
 * the Studio's own is not; the ENFORCED part of the policy blocks nothing on the pages opened; what the REPORT-ONLY
 * policy would block is printed (that list is what has to be dealt with before STUDIO_CSP=enforce).
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";

const BASE = process.env.STUDIO_URL ?? "http://localhost:3000";
let n = 0;
const ok = (what) => console.log(`ok ${++n} - ${what}`);
const head = async (path, init = {}) => { const r = await fetch(BASE + path, { redirect: "manual", ...init }); return { status: r.status, h: r.headers, body: await r.text() }; };

/* ---- headers */
const login = await head("/login");
assert.equal(login.status, 200);
assert.equal(login.h.get("x-content-type-options"), "nosniff");
assert.equal(login.h.get("referrer-policy"), "strict-origin-when-cross-origin");
assert.equal(login.h.get("x-frame-options"), "SAMEORIGIN");
assert.match(login.h.get("content-security-policy") ?? "", /^object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'$/);
assert.match(login.h.get("content-security-policy-report-only") ?? "", /default-src 'self';.*report-uri \/api\/csp-report$/);
assert.match(login.h.get("permissions-policy") ?? "", /camera=\(self /);
assert.equal(login.h.get("strict-transport-security"), null, "plain http: no HSTS");
ok("the login page carries the headers (and no HSTS over plain http)");

const https = await head("/login", { headers: { "x-forwarded-proto": "https" } });
assert.equal(https.h.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
ok("behind https it also sends HSTS");

const api = await head("/api/health");
assert.equal(api.status, 200, `the health route answers (${api.status}): a 500 here means a route no longer builds`);
assert.equal(api.h.get("x-content-type-options"), "nosniff");
assert.ok(api.h.get("content-security-policy"));
ok("API answers carry them too");

const redirect = await head("/");
assert.ok([307, 308, 302].includes(redirect.status), `a visitor without a session is redirected (${redirect.status})`);
assert.equal(redirect.h.get("x-frame-options"), "SAMEORIGIN");
ok("so does the redirect to the login page");

const share = await head("/share/not-a-real-token");
assert.equal(share.h.get("x-frame-options"), null);
assert.doesNotMatch(share.h.get("content-security-policy") ?? "", /frame-ancestors/);
ok("a shared report may be framed by another site");

/* ---- the origin check */
const post = (path, origin, method = "POST") => head(path, { method, headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify({ email: "nobody@example.com", password: "x" }) });
const evil = await post("/api/auth/login", "https://evil.example.org");
assert.equal(evil.status, 403);
assert.equal(JSON.parse(evil.body).code, "cross_origin");
assert.equal(evil.h.get("x-content-type-options"), "nosniff");
ok("a POST from another site is refused with 403 before the handler");
for (const m of ["PUT", "PATCH", "DELETE"]) assert.equal((await post("/api/surveys/x/draft", "https://evil.example.org", m)).status, 403, m);
ok("so are PUT, PATCH and DELETE");
assert.equal((await post("/api/auth/login", "null")).status, 403);
ok("and a sandboxed frame's \"null\" origin");
const own = await post("/api/auth/login", BASE);
assert.notEqual(own.status, 403, `the Studio's own origin reaches the handler (${own.status})`);
const none = await post("/api/auth/login", null);
assert.notEqual(none.status, 403, `a caller with no Origin header reaches the handler (${none.status})`);
ok(`the Studio's own page (${own.status}) and a caller with no Origin header (${none.status}) reach the handler`);
const get = await head("/api/health", { headers: { origin: "https://evil.example.org" } });
assert.notEqual(get.status, 403);
ok("a read from another site is not touched by the check");

/* ---- the report endpoint */
const rep = await head("/api/csp-report", { method: "POST", headers: { "content-type": "application/csp-report", origin: BASE }, body: JSON.stringify({ "csp-report": { "effective-directive": "img-src", "blocked-uri": "https://x.example/a.png?token=secret", "document-uri": `${BASE}/login?next=/secret` } }) });
assert.equal(rep.status, 204);
assert.equal((await head("/api/csp-report", { method: "POST", headers: { origin: BASE }, body: "not json" })).status, 204);
ok("the report endpoint answers 204 to a report and to nonsense");

/* ---- in a browser: nothing the enforced policy blocks; what the full policy would */
const browser = await chromium.launch();
const page = await browser.newPage();
const enforced = [], wouldBlock = new Map();
page.on("console", (m) => {
  const t = m.text();
  if (!/Content Security Policy|Content-Security-Policy/i.test(t)) return;
  if (/\[Report Only\]|report-only/i.test(t)) { const d = /directive[^"']*["']([a-z-]+)/i.exec(t)?.[1] ?? "?"; const k = `${d}: ${(/(?:load|connect to|frame|execute|apply)[^']*'([^']+)'/i.exec(t)?.[1] ?? t.slice(0, 80)).split(/[?#]/)[0].slice(0, 90)}`; wouldBlock.set(k, (wouldBlock.get(k) ?? 0) + 1); }
  else enforced.push(t.slice(0, 200));
});
const pages = ["/login", "/signup", "/forgot", "/reset?token=x", "/docs"];
for (const p of pages) { await page.goto(BASE + p, { waitUntil: "networkidle", timeout: 120_000 }).catch((e) => enforced.push(`could not open ${p}: ${String(e).slice(0, 80)}`)); await page.waitForTimeout(600); }
assert.deepEqual(enforced, [], "the enforced part of the policy blocked something");
ok(`${pages.length} pages opened; the enforced policy blocked nothing`);

await page.goto(BASE + "/login", { waitUntil: "networkidle" });
const status = await page.evaluate(async () => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "nobody@example.com", password: "wrong-password-1" }) })).status);
assert.notEqual(status, 403);
ok(`a sign-in attempt from the page itself reaches the handler (${status})`);

console.log(`\nWhat the report-only policy would block on these pages (${wouldBlock.size} kinds):`);
for (const [k, c] of [...wouldBlock].sort((a, b) => b[1] - a[1])) console.log(`  ${c}×  ${k}`);
await browser.close();
console.log(`\n${n} checks passed`);
