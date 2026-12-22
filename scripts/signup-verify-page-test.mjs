/**
 * CONFIRMING AN E-MAIL ADDRESS AT SIGN-UP (2026-12-22, migration 0133) — the pages, in a real browser.
 *
 *   STUDIO_URL=http://localhost:3000 node scripts/signup-verify-page-test.mjs
 *
 * WHAT IS REAL AND WHAT IS NOT. The Studio and its pages are real. The API answers are written here and served by
 * the browser (`page.route`). This shows what the sign-up, confirmation and sign-in pages do with each answer. It
 * does NOT show that an unconfirmed account cannot sign in or that a link confirms one: those are the database's
 * (scripts/workspace-invite-sql-test.sql, section 8) and the routes', which have not been run against a database
 * or a mail provider here.
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const TOKEN = "vfy_" + "Zx9Qw3Lm".repeat(5);
const state = { signup: null, verify: null, login: null };
const calls = [];

const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.route("**/api/auth/me", (r) => r.fulfill({ status: 401, json: { error: "Not signed in." } }));
await page.route("**/api/auth/sso/start", (r) => r.fulfill({ json: { sso: false } }));
await page.route("**/api/auth/signup", (r) => { const b = r.request().postDataJSON(); calls.push(`signup ${b.email}`); return r.fulfill(state.signup); });
await page.route("**/api/auth/verify", (r) => { const b = r.request().postDataJSON(); calls.push(`verify ${JSON.stringify({ ...b, password: b.password ? "<sent>" : undefined })}`); return r.fulfill(b.action === "resend" ? { json: { ok: true, message: "If that account is waiting to be confirmed, a new link is on its way. Check your inbox, including spam." } } : state.verify); });
await page.route("**/api/auth/login", (r) => { calls.push("login"); return r.fulfill(state.login); });

const text = async (sel) => (await page.textContent(sel)).replace(/\s+/g, " ").trim();
const hydrated = (testid) => page.waitForFunction((id) => { const el = document.querySelector(`[data-testid="${id}"]`); return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps")); }, testid, { timeout: 60000 });
const fillSignup = async (email) => {
  await page.goto(`${STUDIO}/signup`, { waitUntil: "networkidle", timeout: 180000 });
  await hydrated("signup-name");
  await page.fill('[data-testid="signup-name"]', "Nina Newhire");
  await page.fill('[data-testid="signup-email"]', email);
  await page.fill('[data-testid="signup-password"]', "a-long-enough-password-1");
  await page.fill('[data-testid="signup-confirm"]', "a-long-enough-password-1");
  await page.locator('form button[type="submit"]').click();
};

try {
  /* ---- A. sign-up, where the address is confirmed first */
  state.signup = { json: { ok: true, verify: "sent", email: "nina@acme.example", message: "We sent a message to nina@acme.example. Open it to confirm your address, then sign in." } };
  await fillSignup("nina@acme.example");
  await page.waitForSelector('[data-testid="signup-verify"]');
  assert.equal(await page.getAttribute('[data-testid="signup-verify"]', "data-sent"), "sent");
  assert.match(await text('[data-testid="signup-verify"]'), /We sent a message to nina@acme\.example/);
  assert.equal(await text("h1"), "Check your e-mail");
  assert.equal(await page.locator('[data-testid="signup-usercode"]').count(), 0, "no account details before the address is confirmed");
  assert.equal(await page.locator('[data-testid="signup-continue"]').count(), 0, "nothing to continue to: there is no session");
  assert.equal(await page.getAttribute('[data-testid="signup-to-login"]', "href"), "/login");
  assert.equal((await ctx.cookies()).some((c) => c.name === "rescript_session"), false);
  ok("after sign-up the page says to check the e-mail, shows no account details, and offers no way in but sign-in");

  state.signup = { json: { ok: true, verify: "not_sent", email: "nina@acme.example", message: "Your account was created, but the confirmation e-mail could not be sent just now. Sign in with your password to have it sent again." } };
  await fillSignup("nina@acme.example");
  await page.waitForSelector('[data-testid="signup-verify"][data-sent="not_sent"]');
  assert.equal(await text("h1"), "Almost there");
  assert.match(await text('[data-testid="signup-verify"]'), /could not be sent just now/);
  ok("when the e-mail could not be sent the page says so and says how to have it sent again");

  /* an address that already has an account, or one waiting to be confirmed: the server answers as for a new one */
  state.signup = { json: { ok: true, verify: "sent", email: "taken@acme.example", message: "We sent a message to taken@acme.example. Open it to confirm your address, then sign in." } };
  await fillSignup("taken@acme.example");
  await page.waitForSelector('[data-testid="signup-verify"][data-sent="sent"]');
  assert.equal(await text("h1"), "Check your e-mail");
  assert.equal(await page.locator(".auth-field.bad").count(), 0, "no field is marked");
  assert.doesNotMatch(await page.locator(".auth-card").innerText(), /already exists|already have|registered/i);
  ok("a sign-up for an address that already has an account ends on the same screen, with nothing that says so");

  state.signup = { json: { ok: true, user: { userId: "u-9", userCode: "USR-10009", name: "Nina Newhire", email: "nina@acme.example", organization: null }, invitationsClaimed: 0, workspaceJoined: null, signedIn: true } };
  await fillSignup("nina@acme.example");
  await page.waitForSelector('[data-testid="signup-usercode"]');
  assert.equal(await page.locator('[data-testid="signup-verify"]').count(), 0);
  ok("where the address is not asked to be confirmed (an invitation, or no mail), sign-up ends as it always did");

  /* ---- B. the link */
  const before = calls.length;
  state.verify = { json: { ok: true, outcome: "verified", message: "Your e-mail address is confirmed. You can sign in now." } };
  await page.goto(`${STUDIO}/verify?token=${TOKEN}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="verify-confirm"]');
  assert.equal(new URL(page.url()).pathname, "/verify", "the page opens without a session");
  await page.waitForTimeout(600);
  assert.equal(calls.slice(before).filter((c) => c.startsWith("verify")).length, 0, "opening the page confirms nothing: a mail scanner following the link uses nothing up");
  await page.click('[data-testid="verify-confirm"]');
  await page.waitForSelector('[data-testid="verify-done"]');
  assert.ok(calls.includes(`verify ${JSON.stringify({ token: TOKEN })}`));
  assert.equal(await text('[data-testid="verify-done"]'), "Your e-mail address is confirmed. You can sign in now.");
  assert.equal(new URL(page.url()).search, "", "the token is taken out of the address");
  assert.equal(await page.getAttribute('[data-testid="verify-sign-in"]', "href"), "/login");
  assert.equal(await page.locator('[data-testid="verify-confirm"]').count(), 0);
  assert.equal((await ctx.cookies()).some((c) => c.name === "rescript_session"), false, "confirming signs nobody in");
  ok("the link's page confirms only when its button is pressed, then points to sign-in, and signs nobody in");

  state.verify = { status: 410, json: { ok: false, error: "This link is no longer valid: it has expired or has already been used. Sign in with your password and ask for a new one.", code: "invalid" } };
  await page.goto(`${STUDIO}/verify?token=${TOKEN}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.click('[data-testid="verify-confirm"]');
  await page.waitForSelector('[data-testid="verify-error"]');
  assert.match(await text('[data-testid="verify-error"]'), /no longer valid/);
  assert.equal(await page.locator('[data-testid="verify-done"]').count(), 0);
  await page.goto(`${STUDIO}/verify?token=short`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="verify-error"]');
  assert.match(await text('[data-testid="verify-error"]'), /incomplete/);
  assert.equal(await page.locator('[data-testid="verify-confirm"]').count(), 0);
  ok("a used or expired link says so; a broken one offers nothing to press");

  /* ---- C. signing in before confirming: the server answers as for a wrong password, and the page offers the link under every refusal */
  state.login = { status: 401, json: { error: "That User ID or email address and password do not match." } };
  await page.goto(`${STUDIO}/login`, { waitUntil: "networkidle", timeout: 180000 });
  await hydrated("login-identifier");
  await page.fill('[data-testid="login-identifier"]', "nina@acme.example");
  await page.fill('[data-testid="login-password"]', "a-long-enough-password-1");
  await page.click('[data-testid="login-submit"]');
  await page.waitForSelector('[data-testid="login-unverified"]');
  assert.match(await text('[data-testid="login-error"]'), /do not match/);
  assert.match(await text('[data-testid="login-unverified"]'), /Just created your account\? Confirm your e-mail address before signing in/);
  await page.click('[data-testid="login-resend"]');
  await page.waitForFunction(() => /a new link is on its way/.test(document.querySelector('[data-testid="login-unverified"]')?.textContent ?? ""));
  assert.ok(calls.includes(`verify ${JSON.stringify({ action: "resend", identifier: "nina@acme.example", password: "<sent>" })}`), "the password goes with the request");
  assert.equal(await page.locator('[data-testid="login-resend"]').count(), 0, "one press, one request");
  ok("a refused sign-in with an e-mail address offers to send the confirmation link again, with the password just typed, whatever the reason was");

  await page.fill('[data-testid="login-identifier"]', "USR-10001");
  await page.fill('[data-testid="login-password"]', "wrong");
  await page.click('[data-testid="login-submit"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="login-unverified"]'));
  assert.match(await text('[data-testid="login-error"]'), /do not match/);
  state.login = { status: 401, json: { error: "Enter the 6-digit code from your authenticator app.", code: "mfa_required", mfa: "challenge" } };
  await page.fill('[data-testid="login-identifier"]', "nina@acme.example");
  await page.fill('[data-testid="login-password"]', "a-long-enough-password-1");
  await page.click('[data-testid="login-submit"]');
  await page.waitForSelector('[data-testid="login-mfa-code"]');
  assert.equal(await page.locator('[data-testid="login-unverified"]').count(), 0);
  ok("it is not offered for a User ID, nor when the server is asking for a two-step code");

  assert.deepEqual(errors, [], `page errors: ${errors.join(" | ")}`);
  ok("no page errors");
  console.log(`\n${passed} checks passed`);
} catch (e) {
  console.error(`\nFAILED after ${passed} checks: ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
