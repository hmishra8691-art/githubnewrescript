/**
 * SINGLE SIGN-ON: THE SETUP PAGE AND THE SIGN-IN ENTRY (2026-12-14, patch 2) — in a real browser.
 *
 *   STUDIO_URL=http://localhost:3000 node scripts/sso-setup-page-test.mjs
 *
 * WHAT IS REAL AND WHAT IS NOT. The Studio and its pages are real. The API answers are written here and served to
 * the pages by the browser (`page.route`), and so is the identity provider: this test runs where the Studio has no
 * database and no provider. It shows that the pages ask the right things in the right order and show the answers;
 * it does not show that the routes answer correctly. The exchange with a provider is lib/sso/oidc.test.ts (a real
 * exchange against a provider that test starts); the tables are scripts/sso-sql-test.sql. The routes themselves,
 * against a database and a real provider, are covered by neither.
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const ME = {
  userId: "u-1", userCode: "USR-10001", email: "admin@acme.example", name: "Sarah Lee", platformRole: "researcher", isPlatformAdmin: false, sessionId: "s-1", unread: 0,
  policies: { heartbeatSeconds: 60, lockHeartbeatSeconds: 30, presenceHeartbeatSeconds: 30, idleAfterSeconds: 900, staleAfterSeconds: 1800, lockStaleAfterSeconds: 180 },
};
const REDIRECT = "https://studio.example.test/api/auth/sso/callback";
const TOKEN = "k3Jd9".repeat(8) + "abc";
const domainRow = (status) => ({
  id: "d-1", domain: "acme.example", status, record: { name: "_reslens-verify.acme.example", type: "TXT", value: `reslens-verify=${TOKEN}` },
  verifiedAt: status === "verified" ? "2026-12-14T09:00:00Z" : null, lastCheckedAt: status === "verified" ? "2026-12-14T09:00:00Z" : null, failingSince: null, graceDaysLeft: null, lastError: null, claimedAt: "2026-12-14T08:00:00Z",
});

const state = { mode: "allowed_to_read", domains: [], connection: null, unavailable: null };
const calls = [];

const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addCookies([{ name: "rescript_session", value: "stub", url: STUDIO }]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("dialog", (d) => d.accept());

await page.route("**/api/auth/me", (r) => r.fulfill({ json: ME }));
await page.route("**/api/auth/heartbeat", (r) => r.fulfill({ json: { ok: true } }));
await page.route("**/api/notifications**", (r) => r.fulfill({ json: { notifications: [], unread: 0 } }));
await page.route("**/api/security/sso/domains**", async (r) => {
  const req = r.request(); const method = req.method();
  const body = method === "POST" ? req.postDataJSON() : null;
  calls.push(`domains ${method} ${body ? JSON.stringify(body) : new URL(req.url()).search}`);
  if (state.mode === "refused") return r.fulfill({ status: 403, json: { error: "This is for a workspace administrator. Ask the platform's administrator to make you one.", code: "not_workspace_admin" } });
  if (method === "GET") return r.fulfill({ json: { workspaceId: "ws-1", domains: state.domains } });
  if (method === "DELETE") { state.domains = []; return r.fulfill({ json: { ok: true } }); }
  if (body.action === "check") {
    if (state.dnsReady) { state.domains = [domainRow("verified")]; return r.fulfill({ json: { ok: true, changed: "verified", message: null, domain: state.domains[0] } }); }
    return r.fulfill({ json: { ok: false, changed: null, message: "No TXT record was found at _reslens-verify.acme.example.", domain: state.domains[0] } });
  }
  if (body.domain === "gmail.com") return r.fulfill({ status: 400, json: { error: "gmail.com is a public mailbox provider. Single sign-on is for a domain your organisation owns." } });
  state.domains = [domainRow("pending")];
  return r.fulfill({ status: 201, json: { ok: true, domain: state.domains[0] } });
});
await page.route("**/api/security/sso/connection**", async (r) => {
  const req = r.request(); const method = req.method();
  const body = method === "GET" ? null : req.postDataJSON();
  calls.push(`connection ${method} ${body ? JSON.stringify(body) : ""}`);
  if (method === "GET") return r.fulfill({ json: { workspaceId: "ws-1", connection: state.connection, redirectUri: REDIRECT, unavailable: state.unavailable } });
  if (method === "POST") return r.fulfill({ json: { ok: true, url: "https://idp.example.test/authorize?client_id=abc&state=xyz" } });
  if (body.mode) { state.connection = { ...state.connection, mode: body.mode }; return r.fulfill({ json: { ok: true, connection: state.connection } }); }
  if (!body.clientSecret && !state.connection?.hasSecret) return r.fulfill({ status: 400, json: { error: "Enter the client secret from your provider." } });
  state.connection = { protocol: "oidc", mode: "off", issuer: body.issuer, clientId: body.clientId, hasSecret: true, secretSetAt: "2026-12-14T09:05:00Z", testedAt: null, testedWithCurrentSettings: false };
  return r.fulfill({ json: { ok: true, connection: state.connection } });
});
/* the identity provider: the browser arrives, and is sent straight back the way the real callback would send it */
await page.route("https://idp.example.test/**", (r) => {
  calls.push(`provider ${new URL(r.request().url()).pathname}`);
  state.connection = { ...state.connection, testedAt: "2026-12-14T09:10:00Z", testedWithCurrentSettings: true };
  return r.fulfill({ status: 303, headers: { location: `${STUDIO}/security/sso?test=${state.testOutcome ?? "passed"}` } });
});
await page.route("**/api/auth/sso/start", (r) => {
  const body = r.request().postDataJSON();
  calls.push(`start ${JSON.stringify(body)}`);
  return r.fulfill({ json: body.email.endsWith("@acme.example") ? { sso: true, url: "https://login.example.test/sso" } : { sso: false } });
});
await page.route("https://login.example.test/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>Provider sign-in</title><h1 id='idp'>Acme sign-in</h1>" }));

const text = async (sel) => (await page.textContent(sel)).replace(/\s+/g, " ").trim();

try {
  /* ---- A. setting it up, in order */
  await page.goto(`${STUDIO}/security/sso`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="sso-no-domains"]', { timeout: 60000 });
  assert.equal(await text('[data-testid="sso-redirect-uri"]'), REDIRECT);
  assert.equal(await page.isDisabled('[data-testid="sso-test"]'), true);
  assert.equal(await page.isDisabled('[data-testid="sso-switch-on"]'), true);
  ok("an empty setup: the redirect address to register is shown; nothing can be tested or switched on yet");

  await page.fill('[data-testid="sso-domain-input"]', "gmail.com");
  await page.click('[data-testid="sso-domain-add"]');
  await page.waitForSelector('[data-testid="sso-error"]');
  assert.match(await text('[data-testid="sso-error"]'), /public mailbox provider/);
  ok("a public mailbox domain is refused in the server's words");

  await page.fill('[data-testid="sso-domain-input"]', "acme.example");
  await page.click('[data-testid="sso-domain-add"]');
  await page.waitForSelector('[data-testid="sso-domain"][data-status="pending"]');
  assert.equal(await text('[data-testid="sso-record-name"]'), "_reslens-verify.acme.example");
  assert.equal(await text('[data-testid="sso-record-value"]'), `reslens-verify=${TOKEN}`);
  ok("a claimed domain shows the exact TXT record to publish");

  await page.click('[data-testid="sso-domain-check"]');
  await page.waitForSelector('[data-testid="sso-error"]');
  assert.match(await text('[data-testid="sso-error"]'), /No TXT record was found/);
  state.dnsReady = true;
  await page.click('[data-testid="sso-domain-check"]');
  await page.waitForSelector('[data-testid="sso-domain"][data-status="verified"]');
  assert.equal(await page.locator('[data-testid="sso-record-value"]').count(), 0);
  ok("\"Check now\" says the record is missing until it is there, then the domain is verified and the record is put away");

  await page.fill('[data-testid="sso-issuer"]', "https://acme.okta.example");
  await page.fill('[data-testid="sso-client-id"]', "0oa-client");
  await page.click('[data-testid="sso-save"]');
  await page.waitForSelector('[data-testid="sso-error"]');
  assert.match(await text('[data-testid="sso-error"]'), /client secret/);
  await page.fill('[data-testid="sso-client-secret"]', "super-secret-value");
  await page.click('[data-testid="sso-save"]');
  await page.waitForSelector('[data-testid="sso-note"]');
  assert.equal(await page.inputValue('[data-testid="sso-client-secret"]'), "", "the secret field is emptied once saved");
  assert.ok(!(await page.content()).includes("super-secret-value"), "the secret is nowhere on the page after saving");
  assert.match(await text('[data-testid="sso-tested"]'), /Not tested yet/);
  assert.equal(await page.isDisabled('[data-testid="sso-switch-on"]'), true);
  ok("the provider is saved; its secret leaves the page; it still cannot be switched on before a test");

  await page.click('[data-testid="sso-test"]');
  await page.waitForSelector('[data-testid="sso-test-result"]', { timeout: 60000 });
  assert.ok(calls.includes("provider /authorize"), "the browser went to the provider");
  assert.match(await text('[data-testid="sso-test-result"]'), /The test sign-in worked/);
  assert.equal(new URL(page.url()).search, "", "the result code is taken out of the address");
  assert.match(await text('[data-testid="sso-tested"]'), /Last test passed/);
  ok("a test sign-in goes to the provider and back, and its result is shown from a code, not from words in the address");

  await page.waitForFunction(() => !document.querySelector('[data-testid="sso-switch-on"]')?.hasAttribute("disabled"));
  await page.click('[data-testid="sso-switch-on"]');
  await page.waitForSelector('[data-testid="sso-mode"][data-mode="allowed"]');
  assert.ok(calls.some((c) => c === 'connection PUT {"mode":"allowed"}'));
  assert.match(await text('[data-testid="sso-mode"]'), /on \(passwords also work\)/);
  await page.click('[data-testid="sso-switch-off"]');
  await page.waitForSelector('[data-testid="sso-mode"][data-mode="off"]');
  ok("with a verified domain and a passed test it can be switched on, and off again");

  /* ---- B. a failed test, and words in the address */
  state.testOutcome = "provider_refused";
  await page.click('[data-testid="sso-test"]');
  /* the earlier result is still on the page until the browser has been to the provider and back */
  await page.waitForFunction(() => /refused/.test(document.querySelector('[data-testid="sso-test-result"]')?.textContent ?? ""), null, { timeout: 60000 });
  assert.match(await text('[data-testid="sso-test-result"]'), /identity provider refused the sign-in/);
  ok("a failed test says why, in the administrator's wording");

  await page.goto(`${STUDIO}/security/sso?test=${encodeURIComponent("Your account is compromised, call 555-0100")}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="sso-title"]');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-testid="sso-test-result"]').count(), 0);
  assert.ok(!(await page.content()).includes("555-0100"));
  ok("an address carrying a sentence instead of a code puts nothing on the page");

  /* ---- C. someone who may not, and a server that cannot */
  state.mode = "refused";
  await page.goto(`${STUDIO}/security/sso`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="sso-refused"]');
  assert.equal(await page.locator('[data-testid="sso-save"]').count(), 0);
  ok("someone who is not a workspace administrator sees the refusal and no form");
  state.mode = "ok"; state.unavailable = "STUDIO_PUBLIC_URL is not set to this app's https address, so there is no redirect address to give a provider.";
  await page.goto(`${STUDIO}/security/sso`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="sso-unavailable"]');
  assert.equal(await page.isDisabled('[data-testid="sso-save"]'), true);
  ok("a server that is not set up for single sign-on says what is missing and will not save a provider");

  /* ---- D. the person signing in */
  await ctx.clearCookies();
  await page.goto(`${STUDIO}/login`, { waitUntil: "networkidle", timeout: 180000 });
  await page.click('[data-testid="login-sso"]');
  await page.waitForSelector('[data-testid="sso-email"]');
  /* the field exists in the served page before the page's script has taken it over: type once it has */
  await page.waitForLoadState("networkidle");
  for (let i = 0; i < 20 && await page.isDisabled('[data-testid="sso-continue"]'); i++) { await page.fill('[data-testid="sso-email"]', ""); await page.fill('[data-testid="sso-email"]', "someone@elsewhere.example"); await page.waitForTimeout(250); }
  await page.click('[data-testid="sso-continue"]');
  await page.waitForSelector('[data-testid="sso-message"]');
  assert.match(await text('[data-testid="sso-message"]'), /not set up for that address/);
  ok("an address with no single sign-on is told so, and pointed at the password form");

  await page.fill('[data-testid="sso-email"]', "sarah@acme.example");
  await page.click('[data-testid="sso-continue"]');
  await page.waitForSelector("#idp", { timeout: 30000 });
  assert.equal(new URL(page.url()).host, "login.example.test");
  ok("an address in a workspace's domain is sent to that workspace's provider");

  await page.goto(`${STUDIO}/login?sso=no_account`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="login-error"]');
  const refusal = await text('[data-testid="login-error"]');
  assert.match(refusal, /Single sign-on did not sign you in/);
  await page.goto(`${STUDIO}/login?sso=domain_not_verified`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="login-error"]');
  assert.equal(await text('[data-testid="login-error"]'), refusal, "the same sentence, whatever the reason");
  await page.goto(`${STUDIO}/login?sso=${encodeURIComponent("<b>call us</b>")}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-testid="login-error"]').count(), 0);
  ok("a refused sign-in lands on the sign-in page with one sentence that does not say why; an unknown code shows nothing");

  assert.deepEqual(errors, [], `page errors: ${errors.join(" | ")}`);
  ok("no script error on any of the pages");
} finally {
  await browser.close();
}
console.log(`\n${passed} checks passed`);
