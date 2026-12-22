/**
 * SINGLE SIGN-ON REQUIRED: THE E-MAIL-FIRST SIGN-IN PAGE AND STEP 4 OF THE SETUP PAGE (2026-12-14, patch 3) — in a
 * real browser.
 *
 *   STUDIO_URL=http://localhost:3000 node scripts/sso-required-page-test.mjs
 *
 * WHAT IS REAL AND WHAT IS NOT. The Studio and its pages are real. The API answers are written here and served to
 * the pages by the browser (`page.route`), and so is the identity provider. This shows that the pages ask the
 * right things and show the answers. It does NOT show that the server refuses a password where single sign-on is
 * required: that rule is lib/sso/required.test.ts (the decision) and the sign-in route, which has not been run
 * against a database here.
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
const account = (o) => ({ userId: "u-1", name: "Sarah Lee", email: "admin@acme.example", status: "active", workspaceAdmin: true, breakGlass: false, hasTwoStep: false, ...o });
const withUsable = (a) => ({ ...a, usable: a.breakGlass && a.workspaceAdmin && a.status === "active" && a.hasTwoStep });
const state = {
  connection: { protocol: "oidc", mode: "allowed", issuer: "https://acme.okta.example", clientId: "0oa", hasSecret: true, secretSetAt: "2026-12-14T09:05:00Z", testedAt: "2026-12-14T09:10:00Z", testedWithCurrentSettings: true, guestsMayUsePassword: true, createAccounts: false, newAccountRole: "viewer" },
  accounts: [account({ you: true }), account({ userId: "u-2", name: "Tom Reed", email: "tom@acme.example", hasTwoStep: true })],
  /* the sign-in page: what the server says about addresses in acme.example */
  sso: { sso: true, required: false },
  login: null,
};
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
await page.route("**/api/security/sso/domains**", (r) => r.fulfill({ json: { workspaceId: "ws-1", domains: [{ id: "d-1", domain: "acme.example", status: "verified", record: { name: "_reslens-verify.acme.example", type: "TXT", value: "reslens-verify=x" }, verifiedAt: "2026-12-14T09:00:00Z", lastCheckedAt: "2026-12-14T09:00:00Z", graceDaysLeft: null, lastError: null }] } }));
await page.route("**/api/security/sso/connection**", async (r) => {
  const req = r.request(); const method = req.method();
  if (method === "GET") return r.fulfill({ json: { workspaceId: "ws-1", connection: state.connection, redirectUri: "https://studio.example.test/api/auth/sso/callback", unavailable: null } });
  const body = req.postDataJSON();
  calls.push(`connection ${method} ${JSON.stringify(body)}`);
  if (body.mode === "required" && !state.accounts.map(withUsable).some((a) => a.usable)) return r.fulfill({ status: 409, json: { error: "Choose at least one break-glass account first.", code: "not_ready" } });
  if (body.mode) state.connection = { ...state.connection, mode: body.mode };
  if (typeof body.guestsMayUsePassword === "boolean") state.connection = { ...state.connection, guestsMayUsePassword: body.guestsMayUsePassword };
  if (typeof body.createAccounts === "boolean") state.connection = { ...state.connection, createAccounts: body.createAccounts };
  if (body.newAccountRole) state.connection = { ...state.connection, newAccountRole: body.newAccountRole };
  return r.fulfill({ json: { ok: true, connection: state.connection } });
});
await page.route("**/api/security/sso/break-glass**", async (r) => {
  const req = r.request();
  if (req.method() === "GET") { const rows = state.accounts.map(withUsable); return r.fulfill({ json: { accounts: rows, usable: rows.filter((a) => a.usable).length } }); }
  const body = req.postDataJSON();
  calls.push(`break-glass PUT ${JSON.stringify(body)}`);
  const target = state.accounts.find((a) => a.userId === body.userId);
  if (!body.breakGlass && state.connection.mode === "required" && state.accounts.map(withUsable).filter((a) => a.usable && a.userId !== body.userId).length === 0) {
    return r.fulfill({ status: 409, json: { error: "This is the last break-glass account that would work. Add another, or switch single sign-on back to \"allowed\", before removing it.", code: "last_break_glass" } });
  }
  target.breakGlass = body.breakGlass;
  return r.fulfill({ json: { ok: true, warning: body.breakGlass && !target.hasTwoStep ? `${target.name} has not set up two-step sign-in yet, so this account would not work in an emergency.` : undefined } });
});
await page.route("**/api/auth/sso/start", (r) => {
  const body = r.request().postDataJSON();
  calls.push(`start ${JSON.stringify(body)}`);
  if (!String(body.email).endsWith("@acme.example")) return r.fulfill({ json: { sso: false } });
  return r.fulfill({ json: body.probe ? { ...state.sso } : { ...state.sso, url: "https://login.example.test/sso" } });
});
await page.route("**/api/auth/login", (r) => {
  const body = r.request().postDataJSON();
  calls.push(`login ${JSON.stringify({ identifier: body.identifier, hasPassword: !!body.password })}`);
  return r.fulfill(state.login ?? { status: 401, json: { error: "That User ID or email address and password do not match." } });
});
await page.route("https://login.example.test/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>Provider sign-in</title><h1 id='idp'>Acme sign-in</h1>" }));

const text = async (sel) => (await page.textContent(sel)).replace(/\s+/g, " ").trim();
const rowOf = (name) => page.locator('[data-testid="sso-glass-row"]', { hasText: name });
/* the sign-in page, ready to type in: the fields exist in the served page before the page's script has taken them over */
const openLogin = async () => {
  await page.goto(`${STUDIO}/login`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="login-identifier"]');
  await page.waitForFunction(() => { const el = document.querySelector('[data-testid="login-identifier"]'); return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps")); }, null, { timeout: 60000 });
};
const typeAddress = async (v) => { await page.fill('[data-testid="login-identifier"]', v); await page.locator('[data-testid="login-identifier"]').blur(); };

try {
  /* ---- A. step 4 of the setup page */
  await page.goto(`${STUDIO}/security/sso`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="sso-glass"]', { timeout: 60000 });
  assert.equal(await page.locator('[data-testid="sso-glass-row"]').count(), 2);
  assert.equal(await page.isDisabled('[data-testid="sso-require"]'), true);
  ok("with no break-glass account, single sign-on cannot be made the only way in");

  await rowOf("Sarah Lee").locator('[data-testid="sso-glass-toggle"]').click();
  await page.waitForSelector('[data-testid="sso-note"]');
  assert.match(await text('[data-testid="sso-note"]'), /has not set up two-step sign-in yet/);
  assert.match(await rowOf("Sarah Lee").innerText(), /would not work: two-step sign-in is not set up/);
  assert.match(await rowOf("Sarah Lee").innerText(), /set up the next time this account signs in with its password/);
  assert.equal(await page.isDisabled('[data-testid="sso-require"]'), true);
  ok("a break-glass account without two-step sign-in is shown as one that would not work, with how to fix it; the switch stays off");

  await rowOf("Tom Reed").locator('[data-testid="sso-glass-toggle"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="sso-require"]')?.hasAttribute("disabled"));
  assert.equal(await rowOf("Tom Reed").getAttribute("data-usable"), "yes");
  await page.click('[data-testid="sso-require"]');
  await page.waitForSelector('[data-testid="sso-mode"][data-mode="required"]');
  assert.ok(calls.includes('connection PUT {"mode":"required"}'));
  assert.match(await text('[data-testid="sso-mode"]'), /required \(passwords off\)/);
  assert.match(await text('[data-testid="sso-note"]'), /break-glass accounts keep theirs/);
  ok("with a break-glass account that would work, single sign-on can be required, after a confirmation");

  await rowOf("Tom Reed").locator('[data-testid="sso-glass-toggle"]').click();
  await page.waitForSelector('[data-testid="sso-error"]');
  assert.match(await text('[data-testid="sso-error"]'), /last break-glass account that would work/);
  assert.equal(await rowOf("Tom Reed").getAttribute("data-usable"), "yes");
  ok("the last break-glass account that would work cannot be removed while single sign-on is required");

  assert.equal(await page.isChecked('[data-testid="sso-guests"]'), true);
  await page.click('[data-testid="sso-guests"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="sso-guests"]')?.checked);
  assert.ok(calls.includes('connection PUT {"guestsMayUsePassword":false}'));
  ok("whether accounts outside the organisation's domains keep a password is a choice on the page");

  await page.click('[data-testid="sso-unrequire"]');
  await page.waitForSelector('[data-testid="sso-mode"][data-mode="allowed"]');
  assert.ok(calls.includes('connection PUT {"mode":"allowed"}'));
  ok("passwords can be allowed again in one step");

  /* ---- A2. people who are new (patch 4) */
  assert.equal(await page.isChecked('[data-testid="sso-create-accounts"]'), false);
  assert.match(await text('[data-testid="sso-create-off"]'), /only people who already have a ResLens account/);
  assert.equal(await page.locator('[data-testid="sso-new-account-role"]').count(), 0);
  await page.click('[data-testid="sso-create-accounts"]');
  await page.waitForSelector('[data-testid="sso-new-account-role"]');
  assert.ok(calls.includes('connection PUT {"createAccounts":true}'));
  assert.equal(await page.inputValue('[data-testid="sso-new-account-role"]'), "viewer", "a new account starts as a viewer unless the workspace says otherwise");
  await page.selectOption('[data-testid="sso-new-account-role"]', "none");
  await page.waitForFunction(() => document.querySelector('[data-testid="sso-new-account-role"]')?.value === "none");
  assert.ok(calls.includes('connection PUT {"newAccountRole":"none"}'));
  assert.equal(await page.locator('[data-testid="sso-new-account-role"] option').count(), 5);
  ok("creating accounts on first sign-in is a switch on the page; a new account starts as a viewer, and the workspace can choose otherwise");

  /* ---- B. the sign-in page: single sign-on allowed */
  await ctx.clearCookies();
  await openLogin();
  assert.equal(await page.isVisible('[data-testid="login-password"]'), true);
  assert.equal(await page.locator('[data-testid="login-sso-continue"]').count(), 0);
  await typeAddress("USR-10001");
  await page.waitForTimeout(300);
  assert.ok(!calls.some((c) => c.startsWith("start ")), "a User ID is not asked about");
  await page.fill('[data-testid="login-password"]', "a-password");
  await page.click('[data-testid="login-submit"]');
  await page.waitForSelector('[data-testid="login-error"]');
  assert.ok(calls.includes('login {"identifier":"USR-10001","hasPassword":true}'));
  ok("a User ID and a password sign in as before: nothing is asked about single sign-on");

  await openLogin();
  await typeAddress("someone@elsewhere.example");
  await page.waitForFunction(() => true); await page.waitForTimeout(400);
  assert.equal(await page.locator('[data-testid="login-sso-continue"]').count(), 0);
  assert.equal(await page.isVisible('[data-testid="login-password"]'), true);
  ok("an address with no single sign-on leaves the password form as it was");

  await typeAddress("sarah@acme.example");
  await page.waitForSelector('[data-testid="login-sso-continue"]');
  assert.ok(calls.includes('start {"email":"sarah@acme.example","probe":true}'), "the page asks without starting a sign-in");
  assert.equal(await page.isVisible('[data-testid="login-password"]'), true);
  assert.equal(await text('[data-testid="login-submit"]'), "Sign in");
  ok("an address whose organisation allows single sign-on gets a \"Continue with single sign-on\" button beside the password");

  await page.press('[data-testid="login-identifier"]', "Enter");
  await page.waitForSelector("#idp", { timeout: 30000 });
  assert.equal(new URL(page.url()).host, "login.example.test");
  assert.ok(!calls.some((c) => c.startsWith("login ") && c.includes("sarah@")), "no password sign-in was attempted");
  ok("the address and Enter, with no password, goes to the organisation's sign-in page");

  await openLogin();
  await page.fill('[data-testid="login-identifier"]', "tom@acme.example");
  await page.fill('[data-testid="login-password"]', "a-password");
  await page.click('[data-testid="login-submit"]');
  await page.waitForSelector('[data-testid="login-error"]');
  assert.ok(calls.includes('login {"identifier":"tom@acme.example","hasPassword":true}'));
  ok("where passwords still work, a typed password is sent");

  /* ---- C. the sign-in page: single sign-on required */
  state.sso = { sso: true, required: true };
  await openLogin();
  await typeAddress("sarah@acme.example");
  await page.waitForSelector('[data-testid="login-sso-required"]');
  assert.equal(await page.isVisible('[data-testid="login-password"]'), false);
  assert.match(await text('[data-testid="login-sso-required"]'), /acme\.example signs in to ResLens through its own single sign-on/);
  assert.equal(await text('[data-testid="login-submit"]'), "Continue with single sign-on");
  ok("an address whose organisation requires single sign-on sees no password box, and says why");

  await page.click('[data-testid="login-password-instead"]');
  await page.waitForFunction(() => { const el = document.querySelector('[data-testid="login-password"]'); return !!el && el.offsetParent !== null; });
  assert.equal(await text('[data-testid="login-submit"]'), "Sign in");
  state.login = { status: 401, json: { error: "Enter the 6-digit code from your authenticator app.", code: "mfa_required", mfa: "challenge" } };
  await page.fill('[data-testid="login-password"]', "the-break-glass-password");
  await page.click('[data-testid="login-submit"]');
  await page.waitForSelector('[data-testid="login-mfa-code"]');
  ok("a break-glass account can ask for the password box, and is then asked for its two-step code");

  await openLogin();
  await typeAddress("sarah@acme.example");
  await page.waitForSelector('[data-testid="login-sso-required"]');
  await page.click('[data-testid="login-submit"]');
  await page.waitForSelector("#idp", { timeout: 30000 });
  ok("the main button goes to the organisation's sign-in page");

  /* a password typed (or filled in by the browser) before the page has asked: the server's refusal switches the page over */
  const before = calls.length;
  state.login = { status: 403, json: { error: "Your organisation signs in to ResLens through single sign-on. Use \"Sign in with single sign-on\".", code: "sso_required" } };
  await page.route("**/api/auth/sso/start", (r) => { const b = r.request().postDataJSON(); calls.push(`start ${JSON.stringify(b)}`); return b.probe ? r.abort() : r.fulfill({ json: { sso: true, required: true, url: "https://login.example.test/sso" } }); });
  await openLogin();
  await page.fill('[data-testid="login-identifier"]', "sarah@acme.example");
  await page.fill('[data-testid="login-password"]', "an-old-password");
  await page.click('[data-testid="login-submit"]');
  await page.waitForSelector('[data-testid="login-sso-required"]');
  assert.match(await text('[data-testid="login-error"]'), /signs in to ResLens through single sign-on/);
  assert.equal(await page.isVisible('[data-testid="login-password"]'), false);
  assert.equal(await page.inputValue('[data-testid="login-password"]'), "", "the refused password is cleared from the page");
  assert.ok(calls.slice(before).includes('login {"identifier":"sarah@acme.example","hasPassword":true}'));
  ok("a password sent where single sign-on is required: the server's refusal is shown and the page switches to single sign-on");

  assert.deepEqual(errors, [], "no page errors");
  ok("no page errors");
  console.log(`\n${passed} checks passed`);
} catch (e) {
  console.error(`\nFAILED after ${passed} checks: ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
