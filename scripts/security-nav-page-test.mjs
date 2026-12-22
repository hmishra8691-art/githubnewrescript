/**
 * THE SECURITY SECTION'S NAVIGATION AND OVERVIEW (2026-12-22) — in a real browser.
 *
 *   STUDIO_URL=http://localhost:3000 node scripts/security-nav-page-test.mjs [--shots <folder>]
 *
 * WHAT IS REAL AND WHAT IS NOT. The Studio, its four Security pages, their styles and the navigation are real.
 * The API answers are written here and served by the browser (`page.route`). This shows that the cards appear on
 * every page, mark the page you are on, carry the state the server sent, lead where they say, and lay out on a
 * desktop, a tablet and a phone. It does NOT show that the overview's numbers are right: `/api/security/overview`
 * has not been run against a database here; what it is turned into is lib/securityOverview.test.ts.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "./lib/playwright.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const shotsAt = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
if (shotsAt) mkdirSync(shotsAt, { recursive: true });
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const ME = {
  userId: "u-1", userCode: "USR-10001", email: "admin@acme.example", name: "Sarah Lee", platformRole: "researcher", isPlatformAdmin: false, sessionId: "s-1", unread: 0,
  policies: { heartbeatSeconds: 60, lockHeartbeatSeconds: 30, presenceHeartbeatSeconds: 30, idleAfterSeconds: 900, staleAfterSeconds: 1800, lockStaleAfterSeconds: 180 },
};
const RULES = { idleMinutes: 15, releaseMinutes: 30, maxHours: 12, oneSessionAtATime: true, twoStep: "admins", lockoutAfter: 8, lockoutMinutes: 15, baselineRole: "editor" };
const ADMIN = {
  admin: true, rules: RULES,
  workspace: {
    id: "ws-1", name: "Acme Research",
    sso: { mode: "required", configured: true, testedWithCurrentSettings: true, verifiedDomains: 1, pendingDomains: 0, failingDomains: 0, createAccounts: false },
    members: { total: 5, admins: 1, deactivated: 1, openInvitations: 2 }, breakGlass: { usable: 0 }, attention7d: 3,
  },
};
const PLATFORM_RULES = { idleMinutes: 15, releaseMinutes: 30, maxHours: 12, twoStep: "admins", lockoutAfter: 8, lockoutMinutes: 15, baselineRole: "editor" };
const state = { overview: ADMIN, overviewStatus: 200, rules: { ...PLATFORM_RULES } };
const calls = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: Number(process.env.SHOT_SCALE ?? 1) });
await ctx.addCookies([{ name: "rescript_session", value: "stub", url: STUDIO }]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.route("**/api/auth/me", (r) => r.fulfill({ json: ME }));
await page.route("**/api/auth/heartbeat", (r) => r.fulfill({ json: { ok: true } }));
await page.route("**/api/notifications**", (r) => r.fulfill({ json: { notifications: [], unread: 0 } }));
await page.route("**/api/security/overview**", (r) => (state.overviewStatus === 200 ? r.fulfill({ json: state.overview }) : r.fulfill({ status: state.overviewStatus, json: { error: "unavailable" } })));
/* the workspace's rules: the stub refuses what is looser than the platform's, as the server does */
await page.route("**/api/security/rules**", (r) => {
  const req = r.request();
  const view = { workspaceId: "ws-1", rules: state.rules, platform: PLATFORM_RULES, minimums: { idleMinutes: 2, releaseMinutes: 5, maxHours: 1, lockoutAfter: 3, lockoutMinutes: 1 }, baselineChoices: ["none", "editor", "programmer", "reviewer", "viewer", "test_user", "deployment_manager"] };
  if (req.method() === "GET") return r.fulfill({ json: view });
  const sent = req.postDataJSON().rules; calls.push(`rules PUT ${JSON.stringify(sent)}`);
  if (Number(sent.maxHours) > PLATFORM_RULES.maxHours) return r.fulfill({ status: 400, json: { error: "x", code: "rules_refused", problems: [{ field: "maxHours", error: "The platform ends every session after 12 hours. A workspace can make that shorter, not longer." }] } });
  const before = state.rules;
  state.rules = { ...before, maxHours: Number(sent.maxHours), twoStep: sent.twoStep, lockoutAfter: Number(sent.lockoutAfter), baselineRole: sent.baselineRole === "none" ? null : sent.baselineRole };
  state.overview = { ...state.overview, rules: { ...state.overview.rules, maxHours: state.rules.maxHours, twoStep: state.rules.twoStep, lockoutAfter: state.rules.lockoutAfter } };
  const changes = [before.maxHours !== state.rules.maxHours ? `longest session ${state.rules.maxHours} hours (was ${before.maxHours})` : null, before.twoStep !== state.rules.twoStep ? "two-step sign-in required for everyone (was administrators only)" : null].filter(Boolean);
  return r.fulfill({ json: changes.length ? { ok: true, rules: state.rules, platform: PLATFORM_RULES, changes } : { ok: true, unchanged: true, rules: state.rules, platform: PLATFORM_RULES } });
});
page.on("dialog", (d) => { calls.push(`dialog ${d.message().split("\n")[0]}`); void d.accept(); });
await page.route("**/api/sessions**", (r) => r.fulfill({ json: { userId: "u-1", userCode: "USR-10001", currentSessionId: "s-1", policy: { idleAfterSeconds: 900, staleAfterSeconds: 1800, absoluteLifetimeSeconds: 43200, singleSession: true },
  sessions: [{ sessionId: "s-1", current: true, status: "active", hint: "s-1", device: "Chrome on macOS", loginAt: "2026-12-22T08:00:00Z", lastActivity: "2026-12-22T09:00:00Z", endedAt: null, endedReason: null, revocable: false }] } }));
await page.route("**/api/account/api-keys**", (r) => r.fulfill({ json: { keys: [] } }));
await page.route("**/api/security/audit**", (r) => r.fulfill({ json: { scope: { workspaceId: "ws-1", workspaceName: "Acme Research", via: "workspace_admin" }, events: [], total: 0, limit: 50, offset: 0, categories: [], chain: null, retentionDays: 365 } }));
await page.route("**/api/workspace/members**", (r) => r.fulfill({ json: { workspace: { id: "ws-1", name: "Acme Research" }, members: [], invitations: [], invitationsUnavailable: null, canSendLinks: true } }));
await page.route("**/api/security/sso/domains**", (r) => r.fulfill({ json: { workspaceId: "ws-1", domains: [] } }));
await page.route("**/api/security/sso/connection**", (r) => r.fulfill({ json: { workspaceId: "ws-1", connection: null, redirectUri: "https://studio.example.test/api/auth/sso/callback", unavailable: null } }));
await page.route("**/api/security/sso/break-glass**", (r) => r.fulfill({ json: { accounts: [], usable: 0 } }));

const text = async (sel) => (await page.textContent(sel)).replace(/\s+/g, " ").trim();
const cards = () => page.locator('[data-testid="security-nav"] a.sec-card');
const open = async (path) => { await page.goto(`${STUDIO}${path}`, { waitUntil: "networkidle", timeout: 180000 }); await page.waitForSelector('[data-testid="security-nav"][data-ready="yes"]', { timeout: 60000, state: "attached" }); };
const shot = async (name) => { if (shotsAt) await page.screenshot({ path: `${shotsAt}/${name}.png`, fullPage: false }); };
/** how many cards share the first card's row */
const perRow = () => page.evaluate(() => { const c = [...document.querySelectorAll(".sec-nav .sec-card")]; const top = c[0].getBoundingClientRect().top; return c.filter((x) => Math.abs(x.getBoundingClientRect().top - top) < 2).length; });

try {
  /* ---- A. the four cards, on the first page */
  await open("/security");
  assert.equal(await cards().count(), 4);
  assert.deepEqual(await cards().evaluateAll((els) => els.map((e) => [e.getAttribute("data-area"), e.getAttribute("href"), e.querySelector(".sec-card-title").textContent])), [
    ["workspace", "/security", "Workspace security"], ["log", "/security/audit", "Security log"], ["members", "/security/members", "Workspace members"], ["sso", "/security/sso", "Single sign-on"],
  ]);
  assert.equal(await page.locator('.sec-nav .sec-card svg').count(), 4, "each card has its icon");
  for (const sub of await page.locator(".sec-card-sub").allInnerTexts()) assert.ok(sub.length > 20, `a real subtitle: ${sub}`);
  assert.equal((await page.content()).includes("Back to sessions"), false);
  assert.equal(await page.locator('a:text-is("Workspace security log")').count(), 0, "the plain text links are gone");
  ok("the Security page shows four cards with an icon, a title and a subtitle each, in place of the plain links");

  assert.deepEqual(await cards().evaluateAll((els) => els.map((e) => e.getAttribute("aria-current"))), ["page", null, null, null]);
  assert.equal(await page.locator(".sec-card.active").count(), 1);
  const colours = await page.evaluate(() => { const a = getComputedStyle(document.querySelector(".sec-card.active")); const b = getComputedStyle(document.querySelector(".sec-card:not(.active)")); return { a: [a.borderTopColor, a.backgroundColor], b: [b.borderTopColor, b.backgroundColor] }; });
  assert.notDeepEqual(colours.a, colours.b, "the active card looks different");
  ok("the card for the page you are on is marked, for the eye and for a screen reader");

  assert.deepEqual(await page.locator('[data-testid="security-nav-status"]').evaluateAll((els) => els.map((e) => [e.textContent.trim(), [...e.classList].find((c) => c.startsWith("tone-"))])), [
    ["3 to review", "tone-error"], ["3 to review", "tone-warn"], ["5 members · 2 invited", "tone-neutral"], ["Required", "tone-ok"],
  ]);
  ok("each card carries the state the server sent: what to review, the log's flags, members and invitations, single sign-on");

  /* ---- B. the overview panels */
  const issues = page.locator('[data-testid="security-issue"]');
  assert.equal(await issues.count(), 3);
  assert.match(await issues.nth(0).innerText(), /no break-glass account would work[\s\S]*Open single sign-on/);
  assert.equal(await issues.nth(0).getAttribute("data-tone"), "error");
  assert.equal(await issues.nth(0).locator("a").getAttribute("href"), "/security/sso");
  assert.match(await issues.nth(1).innerText(), /one administrator[\s\S]*Open members/);
  assert.match(await issues.nth(2).innerText(), /3 events in the security log[\s\S]*Open the log/);
  assert.match(await text('[data-testid="security-issues"] h2'), /Acme Research: what needs attention/);
  ok("what needs attention is listed in words, each with the page that fixes it");

  const rules = await text('[data-testid="security-rules"]');
  assert.match(rules, /Quiet after 15 minutes, released after 30 minutes/);
  assert.match(rules, /Two-step sign-in\s*Required for administrators/);
  assert.match(rules, /locks for 15 minutes after 8 failed attempts/);
  assert.match(await text('[data-testid="rules-who"]'), /stricter than the platform's for your workspace, never looser/);
  assert.match(await text('[data-testid="security-sessions-note"]'), /never locked out: the session is released after 30 minutes/);
  assert.equal(await page.locator('[data-testid="security-rules"] input').count(), 0, "read first; editing is asked for");
  ok("the sign-in rules are shown from the policy's numbers, and an administrator is told what they may change");
  await shot("1-overview-desktop");

  /* ---- B2. an administrator edits the workspace's rules */
  await page.click('[data-testid="rules-edit"]');
  await page.waitForSelector('[data-testid="rules-editor"]');
  assert.match(await text('[data-testid="rules-floor"]'), /stricter than the platform, never looser/);
  assert.equal(await page.inputValue('[data-testid="rules-maxHours"]'), "12");
  assert.match(await text("#rules-maxHours-hint"), /Between 1 and 12 \(the platform's\)/);
  assert.match(await text("#rules-lockoutMinutes-hint"), /At least 15 \(the platform's\)/);
  assert.deepEqual(await page.locator('[data-testid="rules-twoStep"] option').allInnerTexts(), ["Required for administrators", "Required for everyone"], "there is no \"off\"");
  ok("the editor opens with the rules in force and shows the platform's limit beside each field");
  await shot("6-rules-editor");

  await page.fill('[data-testid="rules-maxHours"]', "24");
  await page.click('[data-testid="rules-save"]');
  await page.waitForSelector('[data-testid="rules-maxHours-error"]');
  assert.match(await text('[data-testid="rules-maxHours-error"]'), /ends every session after 12 hours\. A workspace can make that shorter, not longer/);
  assert.match(await text('[data-testid="rules-error"]'), /Nothing was saved/);
  assert.equal(await page.getAttribute('[data-testid="rules-maxHours"]', "aria-invalid"), "true");
  ok("a looser value is refused against its own field, in the server's words, and nothing is saved");

  await page.fill('[data-testid="rules-maxHours"]', "8");
  await page.selectOption('[data-testid="rules-twoStep"]', "everyone");
  await page.click('[data-testid="rules-save"]');
  await page.waitForSelector('[data-testid="rules-note"]');
  assert.ok(calls.includes("dialog Require two-step sign-in for everyone in this workspace?"), "asked before it reaches every member");
  assert.match(await text('[data-testid="rules-note"]'), /Saved: longest session 8 hours \(was 12\); two-step sign-in required for everyone \(was administrators only\)\./);
  assert.equal(await page.locator('[data-testid="rules-maxHours-error"]').count(), 0);
  assert.equal(JSON.parse(calls.filter((c) => c.startsWith("rules PUT")).pop().slice(10)).twoStep, "everyone");
  await page.click('[data-testid="rules-save"]');
  await page.waitForFunction(() => /Nothing changed/.test(document.querySelector('[data-testid="rules-note"]')?.textContent ?? ""));
  await page.click('[data-testid="rules-close"]');
  await page.waitForSelector('[data-testid="rules-who"]');
  const after = await text('[data-testid="security-rules"]');
  assert.match(after, /8 hours, however active/);
  assert.match(after, /Two-step sign-in\s*Required for everyone/);
  ok("a stricter set is saved after a confirmation for two-step, says what changed, and the page then shows the rules now in force");

  /* ---- C. every page has the same navigation, and it leads where it says */
  for (const [area, path, mark] of [["log", "/security/audit", '[data-testid="seclog-title"]'], ["members", "/security/members", '[data-testid="members-title"]'], ["sso", "/security/sso", '[data-testid="sso-title"]']]) {
    await page.locator(`.sec-card[data-area="${area}"]`).click();
    await page.waitForURL(`**${path}`);
    await page.waitForSelector(mark, { timeout: 60000 });
    await page.waitForSelector('[data-testid="security-nav"][data-ready="yes"]');
    assert.equal(await cards().count(), 4, `${path} has the four cards`);
    assert.equal(await page.locator(".sec-card.active").getAttribute("data-area"), area);
    assert.equal(await page.locator('[aria-current="page"]').count(), 1);
    assert.equal((await page.content()).includes("Back to sessions"), false);
  }
  await shot("2-sso-desktop");
  await page.locator('.sec-card[data-area="workspace"]').click();
  await page.waitForURL(/\/security$/);
  await page.waitForSelector('[data-testid="security-overview"]');
  ok("clicking a card opens its page; all four pages carry the same four cards with the right one marked, and the way back");

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.locator('.sec-card[data-area="members"]').focus();
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement).boxShadow);
  assert.ok(ring && ring !== "none", "a focused card shows a focus ring");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/security/members");
  ok("a card can be reached and opened from the keyboard, and shows where the focus is");

  /* ---- D. a healthy workspace, and one whose facts could partly not be read */
  state.overview = { ...ADMIN, workspace: { ...ADMIN.workspace, sso: { ...ADMIN.workspace.sso, mode: "allowed" }, members: { total: 5, admins: 2, deactivated: 0, openInvitations: 0 }, breakGlass: { usable: 1 }, attention7d: 0 } };
  await open("/security");
  assert.deepEqual(await page.locator('[data-testid="security-nav-status"]').allInnerTexts(), ["All clear", "Nothing flagged", "5 members", "On"]);
  assert.match(await text('[data-testid="security-issues-none"]'), /Nothing needs attention right now/);
  assert.equal(await page.locator('[data-testid="security-issue"]').count(), 0);
  ok("a workspace with nothing to review says so, and says what was checked");

  state.overview = { ...ADMIN, workspace: { ...ADMIN.workspace, sso: null, members: null, breakGlass: null, attention7d: null } };
  await open("/security");
  assert.deepEqual(await page.locator('[data-testid="security-nav-status"]').allInnerTexts(), ["All clear", "Open", "Open", "Not set up"]);
  ok("where a part could not be read the card says only that it can be opened, never a made-up number");

  /* ---- E. someone who administers no workspace, and a server that could not answer */
  state.overview = { admin: false, workspace: null, rules: RULES };
  await open("/security");
  assert.equal(await page.isVisible('[data-testid="security-nav"]'), false, "one page and nowhere else to go: no navigation is shown");
  assert.equal(await page.locator('.sec-card[data-area="log"], .sec-card[data-area="members"], .sec-card[data-area="sso"]').count(), 0);
  assert.equal(await page.locator('[data-testid="security-issues"]').count(), 0, "nothing about a workspace");
  assert.match(await text('[data-testid="security-rules"]'), /Quiet after 15 minutes/);
  assert.equal(await page.locator('[data-testid="rules-edit"]').count(), 0, "no way to edit");
  assert.match(await text('[data-testid="rules-who"]'), /set by your workspace's administrator/);
  assert.equal((await page.content()).includes("Acme Research"), false);
  ok("someone who administers no workspace sees their own sign-in rules with no way to edit them, no cards for pages that would refuse them, and nothing about the workspace");
  await shot("3-member-desktop");

  state.overviewStatus = 500;
  await open("/security");
  assert.equal(await page.isVisible('[data-testid="security-nav"]'), false);
  assert.equal(await page.locator('[data-testid="security-overview"]').count(), 0);
  assert.equal(await page.locator('text=Sessions on this account').count(), 1, "the rest of the page still works");
  state.overviewStatus = 200; state.overview = ADMIN;
  ok("if the overview cannot be read the page still works, and claims nothing about the workspace");

  /* ---- F. desktop, tablet, phone */
  await open("/security");
  assert.equal(await perRow(), 4, "four across on a desktop");
  await page.setViewportSize({ width: 820, height: 1100 });
  await page.waitForTimeout(150);
  assert.equal(await perRow(), 2, "two across on a tablet");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scrolling on a tablet");
  await shot("4-overview-tablet");
  await page.setViewportSize({ width: 390, height: 900 });
  await page.waitForTimeout(150);
  assert.equal(await perRow(), 1, "one per row on a phone");
  assert.ok(await page.evaluate(() => [...document.querySelectorAll(".sec-card")].every((c) => c.getBoundingClientRect().right <= window.innerWidth + 1)), "no card runs off a phone's screen");
  await shot("5-overview-phone");
  ok("four cards across on a desktop, two on a tablet, one on a phone, with nothing cut off");

  assert.deepEqual(errors, [], `page errors: ${errors.join(" | ")}`);
  ok("no page errors");
  console.log(`\n${passed} checks passed`);
} catch (e) {
  console.error(`\nFAILED after ${passed} checks: ${e.message}`);
  if (shotsAt) await page.screenshot({ path: `${shotsAt}/failed.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
