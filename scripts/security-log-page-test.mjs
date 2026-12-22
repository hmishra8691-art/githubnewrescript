/**
 * THE WORKSPACE SECURITY LOG PAGE (2026-12-13) — /security/audit in a real browser.
 *
 *   STUDIO_URL=http://localhost:3000 node scripts/security-log-page-test.mjs
 *
 * WHAT IS REAL AND WHAT IS NOT. The Studio and the page are real. The API answers are written here and served to
 * the page by the browser (`page.route`), because this test has to run where the Studio has no database to sign in
 * to. So it shows that the page asks the right questions and shows the answers correctly; it does not show that
 * the route answers correctly. The database half is scripts/audit-log-sql-test.sql; the rules between are
 * apps/studio/lib/securityLog.test.ts. The route itself, against a database, is not covered by any of the three.
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const ME = {
  userId: "u-1", userCode: "USR-10001", email: "admin@example.test", name: "Sarah Lee", platformRole: "researcher",
  isPlatformAdmin: false, customerId: "ws-1", sessionId: "s-1", unread: 0,
  policies: { heartbeatSeconds: 60, lockHeartbeatSeconds: 30, presenceHeartbeatSeconds: 30, idleAfterSeconds: 900, staleAfterSeconds: 1800, lockStaleAfterSeconds: 180 },
};
const ev = (id, action, text, extra = {}) => ({
  id, at: `2026-12-13T10:${String(id % 60).padStart(2, "0")}:00.000Z`, action, text, category: "identity", severity: "normal",
  actorName: "Sarah Lee", actorCode: "USR-10001", actorId: "u-1", projectCode: null, projectTitle: null, projectId: null,
  sessionId: null, device: null, country: null, ipHash: null, seq: id, hash: "ab", ...extra,
});
const PAGE_1 = [
  ev(9, "user.login_failed", "A failed sign-in attempt for USR-10002", { severity: "attention", actorName: null, actorCode: null }),
  ev(8, "responses.exported", "Sarah Lee exported response data as CSV", { category: "data", projectCode: "ST-1", projectTitle: "Brand tracker <b>x</b>" }),
  ev(7, "user.logged_in", "Sarah Lee signed in", { device: "Chrome on macOS", country: "IN" }),
];
const PAGE_2 = [ev(6, "project.deleted", "Sarah Lee deleted a project", { category: "access", severity: "attention", projectTitle: "(deleted project)" })];

const asked = [];
let mode = "allowed";

const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addCookies([{ name: "rescript_session", value: "stub", url: STUDIO }]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.route("**/api/auth/me", (r) => r.fulfill({ json: ME }));
await page.route("**/api/auth/heartbeat", (r) => r.fulfill({ json: { ok: true } }));
await page.route("**/api/notifications**", (r) => r.fulfill({ json: { notifications: [], unread: 0 } }));
/* the Security section's navigation (2026-12-22): the cards replace the plain links, and are offered by the same rule */
await page.route("**/api/security/overview**", (r) => r.fulfill({ json: {
  admin: mode === "allowed",
  workspace: mode === "allowed" ? { id: "ws-1", name: "Acme Research", sso: null, members: { total: 3, admins: 2, deactivated: 0, openInvitations: 0 }, breakGlass: { usable: 0 }, attention7d: 0 } : null,
  rules: { idleMinutes: 15, releaseMinutes: 30, maxHours: 12, oneSessionAtATime: true, twoStep: "admins", lockoutAfter: 8, lockoutMinutes: 15, baselineRole: "editor" },
} }));
await page.route("**/api/security/audit**", (r) => {
  const u = new URL(r.request().url());
  asked.push(u.search);
  if (mode === "refused") return r.fulfill({ status: 403, json: { error: "The security log is read by a workspace administrator. Ask the platform's administrator to make you one.", code: "not_workspace_admin" } });
  if (mode === "migration") return r.fulfill({ status: 503, json: { error: "The security log needs migration 0126 applied to this database.", code: "migration_required" } });
  if (u.searchParams.get("verify") === "1") {
    return r.fulfill({ json: { ok: true, text: "3 rows checked (positions 7–9): each matches its seal and follows the one before.", check: {} } });
  }
  const before = u.searchParams.get("before");
  const scope = { workspaceId: "ws-1", workspaceName: "Acme Research", via: "workspace_admin" };
  if (before) return r.fulfill({ json: { scope, events: PAGE_2, nextBefore: null } });
  const cat = u.searchParams.get("category");
  const events = cat ? PAGE_1.filter((e) => e.category === cat) : PAGE_1;
  return r.fulfill({ json: { scope, events, nextBefore: cat ? null : 7 } });
});

try {
  /* ---- A. an administrator of the workspace */
  await page.goto(`${STUDIO}/security/audit`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="seclog-row"]', { timeout: 60000 });
  assert.match(await page.textContent('[data-testid="seclog-title"]'), /Security log — Acme Research/);
  ok("the page names the workspace it shows");

  assert.ok(asked[0].includes("view=security"), `first question: ${asked[0]}`);
  ok("it opens on the security events, not on everything recorded");

  const rows = page.locator('[data-testid="seclog-row"]');
  assert.equal(await rows.count(), 3);
  assert.equal(await rows.nth(0).getAttribute("data-action"), "user.login_failed");
  assert.equal(await rows.nth(0).locator(".chip.warn").count(), 1);
  assert.equal(await rows.nth(2).locator(".chip.warn").count(), 0);
  ok("three rows, newest first; the refused sign-in is marked for review and the ordinary sign-in is not");

  assert.equal((await rows.nth(2).locator('[data-testid="seclog-from"]').textContent()).replace(/\s+/g, " ").trim(), "Chrome on macOSIN");
  assert.equal((await rows.nth(0).locator('[data-testid="seclog-from"]').textContent()).trim(), "—");
  ok("a row that recorded where it came from shows the device and the reported country; one that did not shows a dash");

  assert.match(await rows.nth(1).textContent(), /Brand tracker <b>x<\/b>/);
  assert.equal(await rows.nth(1).locator("b").count(), 0);
  ok("a project title is shown as text, never as markup");

  await page.click('[data-testid="seclog-more"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="seclog-row"]').length === 4);
  assert.ok(asked.some((s) => s.includes("before=7")));
  assert.equal(await page.locator('[data-testid="seclog-more"]').count(), 0);
  ok("\"Show older\" asks for the rows before the last one shown, adds them, and goes when there are no more");

  await page.selectOption('[data-testid="seclog-category"]', "data");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="seclog-row"]').length === 1);
  assert.ok(asked.at(-1).includes("category=data") && !asked.at(-1).includes("before="));
  ok("choosing a kind asks again from the top with that kind");

  await page.fill('[data-testid="seclog-from"]', "2026-12-01");
  await page.waitForFunction(() => true);
  await page.waitForTimeout(400);
  const href = await page.getAttribute('[data-testid="seclog-export"]', "href");
  assert.ok(href.includes("format=csv") && href.includes("category=data") && href.includes("from=2026-12-01") && href.includes("view=security"), href);
  ok("the export link carries the same filters as the table");

  await page.selectOption('[data-testid="seclog-view"]', "all");
  await page.waitForTimeout(400);
  assert.ok(asked.at(-1).includes("view=all"));
  ok("\"Everything recorded\" asks for every event");

  await page.click('[data-testid="seclog-verify"]');
  await page.waitForSelector('[data-testid="seclog-check"]');
  assert.match(await page.textContent('[data-testid="seclog-check"]'), /3 rows checked/);
  assert.ok(asked.some((s) => s.includes("verify=1")));
  ok("\"Check the log\" asks the server to verify the chain and shows its sentence");

  /* ---- B. someone who may not read it */
  mode = "refused";
  await page.goto(`${STUDIO}/security/audit`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="seclog-refused"]');
  assert.match(await page.textContent('[data-testid="seclog-refused"]'), /workspace administrator/);
  assert.equal(await page.locator('[data-testid="seclog-table"]').count(), 0);
  assert.equal(await page.locator('[data-testid="seclog-export"]').count(), 0);
  ok("a refusal is shown in the server's words, with no table and no export link");

  await page.goto(`${STUDIO}/security`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="security-nav"][data-ready="yes"]', { state: "attached" });
  assert.equal(await page.locator('[data-testid="security-log-link"]').count(), 0);
  ok("the Security page offers no link to someone the server refuses");

  /* ---- C. a database the migration has not reached */
  mode = "migration";
  await page.goto(`${STUDIO}/security/audit`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="seclog-refused"]');
  assert.match(await page.textContent('[data-testid="seclog-refused"]'), /migration 0126/);
  ok("without migration 0126 the page says so instead of showing an empty log");

  /* ---- D. the link, for someone who may */
  mode = "allowed";
  await page.goto(`${STUDIO}/security`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="security-log-link"]', { timeout: 30000 });
  assert.equal(await page.getAttribute('[data-testid="security-log-link"]', "href"), "/security/audit");
  ok("the Security page links to the log for someone the server will show it to");

  assert.deepEqual(errors, [], `page errors: ${errors.join(" | ")}`);
  ok("no script error on either page");
} finally {
  await browser.close();
}
console.log(`\n${passed} checks passed`);
