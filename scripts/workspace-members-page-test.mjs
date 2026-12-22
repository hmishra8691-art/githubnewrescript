/**
 * WORKSPACE MEMBERS AND INVITATIONS: THE PAGES (2026-12-14, migration 0129) — in a real browser.
 *
 *   STUDIO_URL=http://localhost:3000 node scripts/workspace-members-page-test.mjs
 *
 * WHAT IS REAL AND WHAT IS NOT. The Studio and its pages are real. The API answers are written here and served to
 * the pages by the browser (`page.route`). This shows that the pages ask the right things and show the answers.
 * It does NOT show that sign-up refuses to join a workspace by name, or that an invitation moves an account:
 * those are the database's, and are proved in scripts/workspace-invite-sql-test.sql. The routes between the two
 * have not been run against a database here.
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const TOKEN = "tok_" + "a1B2c3D4".repeat(5);

const ME = {
  userId: "u-1", userCode: "USR-10001", email: "admin@acme.example", name: "Sarah Lee", platformRole: "researcher", isPlatformAdmin: false, sessionId: "s-1", unread: 0,
  policies: { heartbeatSeconds: 60, lockHeartbeatSeconds: 30, presenceHeartbeatSeconds: 30, idleAfterSeconds: 900, staleAfterSeconds: 1800, lockStaleAfterSeconds: 180 },
};
const state = {
  signedInAs: ME, refused: false, mailFails: false,
  members: [
    { userId: "u-1", name: "Sarah Lee", email: "admin@acme.example", userCode: "USR-10001", status: "active", workspaceAdmin: true, platformAdmin: false, joinedAt: "2026-10-01T09:00:00Z", you: true, canManage: false },
    { userId: "u-2", name: "Tom Reed", email: "tom@acme.example", userCode: "USR-10002", status: "disabled", workspaceAdmin: false, workspaceRole: "viewer", platformAdmin: false, joinedAt: "2026-11-02T09:00:00Z", you: false, canManage: true },
    { userId: "u-3", name: "Priya Shah", email: "priya@acme.example", userCode: "USR-10003", status: "active", workspaceAdmin: true, workspaceRole: null, platformAdmin: false, joinedAt: "2026-11-05T09:00:00Z", you: false, canManage: true },
    { userId: "u-4", name: "Root Admin", email: "root@platform.example", userCode: "USR-10000", status: "active", workspaceAdmin: true, workspaceRole: null, platformAdmin: true, joinedAt: "2026-09-01T09:00:00Z", you: false, canManage: false },
  ],
  invitations: [],
  invite: { workspace: "Acme Research", email: "nina@acme.example", asAdmin: false, expiresAt: "2026-12-21T09:00:00Z", hasAccount: false },
  inviteValid: true, join: { status: 200, json: { ok: true, outcome: "joined", message: "You have joined Acme Research." } },
};
const calls = [];

const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addCookies([{ name: "rescript_session", value: "stub", url: STUDIO }]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("dialog", (d) => d.accept());

await page.route("**/api/auth/me", (r) => (state.signedInAs ? r.fulfill({ json: state.signedInAs }) : r.fulfill({ status: 401, json: { error: "Not signed in." } })));
await page.route("**/api/auth/heartbeat", (r) => r.fulfill({ json: { ok: true } }));
await page.route("**/api/notifications**", (r) => r.fulfill({ json: { notifications: [], unread: 0 } }));
await page.route("**/api/workspace/members**", async (r) => {
  const req = r.request(); const method = req.method();
  if (state.refused) return r.fulfill({ status: 403, json: { error: "This is for a workspace administrator. Ask the platform's administrator to make you one.", code: "not_workspace_admin" } });
  if (method === "GET") return r.fulfill({ json: { workspace: { id: "ws-1", name: "Acme Research" }, members: state.members, invitations: state.invitations, invitationsUnavailable: null, canSendLinks: true } });
  if (method === "PATCH") {
    const body = req.postDataJSON(); calls.push(`PATCH ${JSON.stringify(body)}`);
    const m = state.members.find((x) => x.userId === body.userId);
    if (body.action === "remove" && m.userId === "u-3") return r.fulfill({ status: 409, json: { error: "Priya Shah owns 2 projects in this workspace. Transfer them to someone else first; otherwise they would be left without an owner.", code: "owns_projects" } });
    if (body.action === "set_role") { m.workspaceRole = body.role === "baseline" ? null : body.role; return r.fulfill({ json: { ok: true, message: `${m.name}'s role on the workspace's projects is now: ${body.role}.` } }); }
    if (body.action === "set_admin") { m.workspaceAdmin = body.value; return r.fulfill({ json: { ok: true, message: body.value ? `${m.name} is now a workspace administrator.` : `${m.name} is no longer a workspace administrator.` } }); }
    if (body.action === "deactivate") { m.status = "disabled"; return r.fulfill({ json: { ok: true, message: `${m.name}'s account is deactivated and 1 session ended. They cannot sign in until it is reactivated.` } }); }
    if (body.action === "reactivate") { m.status = "active"; return r.fulfill({ json: { ok: true, message: `${m.name} can sign in again.` } }); }
    if (body.action === "remove") { state.members = state.members.filter((x) => x.userId !== m.userId); return r.fulfill({ json: { ok: true, message: `${m.name} is no longer in this workspace. Their account still exists, in an empty workspace of its own.` } }); }
  }
  if (method === "DELETE") {
    const id = new URL(req.url()).searchParams.get("id"); calls.push(`DELETE ${id}`);
    state.invitations = state.invitations.map((i) => (i.id === id ? { ...i, status: "revoked" } : i));
    return r.fulfill({ json: { ok: true } });
  }
  const body = req.postDataJSON(); calls.push(`POST ${JSON.stringify(body)}`);
  if (body.email === "tom@acme.example") return r.fulfill({ status: 409, json: { error: "That person is already a member of this workspace.", code: "already_member" } });
  if (state.mailFails) return r.fulfill({ status: 502, json: { error: "The invitation e-mail could not be sent (not configured), so no invitation was created. Check the mail settings and try again.", code: "mail_failed" } });
  const replaced = state.invitations.some((i) => i.email === body.email && i.status === "open");
  state.invitations = [{ id: `00000000-0000-4000-8000-00000000000${state.invitations.length + 1}`, email: body.email, makeAdmin: body.makeAdmin === true, invitedBy: "Sarah Lee", createdAt: "2026-12-14T09:00:00Z", expiresAt: "2026-12-21T09:00:00Z", status: "open" },
    ...state.invitations.map((i) => (i.email === body.email && i.status === "open" ? { ...i, status: "revoked" } : i))];
  return r.fulfill({ status: 201, json: { ok: true, email: body.email, expiresAt: "2026-12-21T09:00:00Z", replaced } });
});
await page.route("**/api/auth/workspace-invite**", (r) => {
  const t = new URL(r.request().url()).searchParams.get("token"); calls.push(`invite-lookup ${t === TOKEN ? "the token" : t}`);
  return state.inviteValid && t === TOKEN ? r.fulfill({ json: state.invite }) : r.fulfill({ status: 404, json: { error: "This invitation is no longer valid: it has expired, was withdrawn or has already been used. Ask for a new one.", code: "invalid" } });
});
await page.route("**/api/workspace/join", (r) => { calls.push(`join ${JSON.stringify(r.request().postDataJSON())}`); return r.fulfill(state.join); });
await page.route("**/api/auth/signup", (r) => {
  const body = r.request().postDataJSON(); calls.push(`signup ${JSON.stringify({ email: body.email, organization: body.organization, workspaceInvite: body.workspaceInvite ?? null })}`);
  return r.fulfill({ json: { ok: true, user: { userId: "u-9", userCode: "USR-10009", name: body.name, email: body.email, organization: null }, invitationsClaimed: 0, workspaceJoined: body.workspaceInvite ? "Acme Research" : null, signedIn: true } });
});
await page.route("**/api/auth/sso/start", (r) => r.fulfill({ json: { sso: false } }));

const text = async (sel) => (await page.textContent(sel)).replace(/\s+/g, " ").trim();
const hydrated = (testid) => page.waitForFunction((id) => { const el = document.querySelector(`[data-testid="${id}"]`); return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps")); }, testid, { timeout: 60000 });

try {
  /* ---- A. the members page */
  await page.goto(`${STUDIO}/security/members`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="members-list"]', { timeout: 60000 });
  assert.match(await text('[data-testid="members-title"]'), /Acme Research/);
  assert.equal(await page.locator('[data-testid="members-row"]').count(), 4);
  const rows = await page.locator('[data-testid="members-row"]').allInnerTexts();
  assert.match(rows[0], /Sarah Lee \(you\)[\s\S]*USR-10001[\s\S]*Workspace administrator[\s\S]*Active/);
  assert.match(rows[1], /Tom Reed[\s\S]*Member[\s\S]*Deactivated/);
  assert.match(rows[0], /Workspace baseline/);
  assert.match(await text('[data-testid="members-review"]'), /Look down this list once/);
  assert.equal(await page.isDisabled('[data-testid="members-invite"]'), true);
  ok("the workspace's members are listed with their role and whether the account is active; the reader is asked to review the list");

  await page.fill('[data-testid="members-email"]', "tom@acme.example");
  await page.click('[data-testid="members-invite"]');
  await page.waitForSelector('[data-testid="members-error"]');
  assert.match(await text('[data-testid="members-error"]'), /already a member/);
  ok("inviting someone who is already a member is refused in the server's words");

  state.mailFails = true;
  await page.fill('[data-testid="members-email"]', "nina@acme.example");
  await page.click('[data-testid="members-invite"]');
  await page.waitForFunction(() => /could not be sent/.test(document.querySelector('[data-testid="members-error"]')?.textContent ?? ""));
  assert.equal(await page.locator('[data-testid="members-open-row"]').count(), 0);
  state.mailFails = false;
  ok("when the e-mail cannot be sent the page says so and shows no waiting invitation");

  await page.click('[data-testid="members-invite"]');
  await page.waitForSelector('[data-testid="members-open-row"]');
  assert.ok(calls.includes('POST {"email":"nina@acme.example","makeAdmin":false}'));
  assert.match(await text('[data-testid="members-note"]'), /An invitation was sent to nina@acme\.example\. The link works until/);
  assert.equal(await page.inputValue('[data-testid="members-email"]'), "");
  assert.ok(!(await page.content()).includes("tok_"), "no token is ever on this page");
  ok("an invitation is sent, appears as waiting, and says until when its link works");

  await page.click('[data-testid="members-resend"]');
  await page.waitForFunction(() => /earlier link no longer works/.test(document.querySelector('[data-testid="members-note"]')?.textContent ?? ""));
  assert.equal(await page.locator('[data-testid="members-open-row"]').count(), 1);
  ok("sending again replaces the link: one waiting invitation, and the earlier link is said to be dead");

  await page.fill('[data-testid="members-email"]', "lead@acme.example");
  await page.check('[data-testid="members-make-admin"]');
  await page.click('[data-testid="members-invite"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="members-open-row"]').length === 2);
  assert.ok(calls.includes('POST {"email":"lead@acme.example","makeAdmin":true}'));
  assert.match((await page.locator('[data-testid="members-open-row"]').allInnerTexts())[0], /lead@acme\.example\s*administrator/);
  ok("someone can be invited as a workspace administrator, and the waiting row says so");

  await page.locator('[data-testid="members-open-row"]', { hasText: "lead@" }).locator('[data-testid="members-withdraw"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="members-open-row"]').length === 1);
  assert.ok(calls.some((c) => c.startsWith("DELETE 00000000-")));
  assert.match(await text('[data-testid="members-past"]'), /lead@acme\.example[\s\S]*Withdrawn/);
  ok("a waiting invitation can be withdrawn, after a confirmation, and moves to the earlier ones");

  /* ---- A2. managing members (patch 5) */
  const row = (name) => page.locator('[data-testid="members-row"]', { hasText: name });
  assert.equal(await row("Sarah Lee").locator("button").count(), 0, "no controls on your own row");
  assert.equal(await row("Sarah Lee").locator('[data-testid="members-role-select"]').count(), 0);
  assert.equal(await row("Root Admin").locator("button").count(), 0, "nor on a platform administrator's, for a workspace administrator");
  assert.match(await row("Root Admin").innerText(), /Managed by the platform/);
  ok("an administrator has no controls on their own row or on a platform administrator's");

  assert.equal(await row("Tom Reed").locator('[data-testid="members-role-select"]').inputValue(), "viewer");
  await row("Tom Reed").locator('[data-testid="members-role-select"]').selectOption("editor");
  await page.waitForFunction(() => /role on the workspace's projects is now: editor/.test(document.querySelector('[data-testid="members-note"]')?.textContent ?? ""));
  assert.ok(calls.includes('PATCH {"userId":"u-2","action":"set_role","role":"editor"}'));
  assert.equal(await row("Tom Reed").locator('[data-testid="members-role-select"]').inputValue(), "editor");
  assert.equal(await row("Tom Reed").locator('[data-testid="members-role-select"] option').count(), 5);
  ok("a member's role on the workspace's projects is changed from a list of five, and the page shows what the server stored");

  await row("Tom Reed").locator('[data-testid="members-reactivate"]').click();
  await page.waitForFunction(() => /can sign in again/.test(document.querySelector('[data-testid="members-note"]')?.textContent ?? ""));
  await row("Tom Reed").locator('[data-testid="members-admin-toggle"]').click();
  await page.waitForFunction(() => /is now a workspace administrator/.test(document.querySelector('[data-testid="members-note"]')?.textContent ?? ""));
  assert.match(await row("Tom Reed").innerText(), /Workspace administrator/);
  await row("Tom Reed").locator('[data-testid="members-admin-toggle"]').click();
  await page.waitForFunction(() => /no longer a workspace administrator/.test(document.querySelector('[data-testid="members-note"]')?.textContent ?? ""));
  await row("Tom Reed").locator('[data-testid="members-deactivate"]').click();
  await page.waitForFunction(() => /is deactivated and 1 session ended/.test(document.querySelector('[data-testid="members-note"]')?.textContent ?? ""));
  assert.match(await row("Tom Reed").innerText(), /Deactivated/);
  assert.deepEqual(calls.filter((c) => c.startsWith("PATCH") && !c.includes("set_role")).map((c) => JSON.parse(c.slice(6)).action + (JSON.parse(c.slice(6)).value ?? "")), ["reactivate", "set_admintrue", "set_adminfalse", "deactivate"]);
  ok("a member can be reactivated, made and unmade an administrator, and deactivated; each says what happened");

  await row("Priya Shah").locator('[data-testid="members-remove"]').click();
  await page.waitForSelector('[data-testid="members-error"]');
  assert.match(await text('[data-testid="members-error"]'), /owns 2 projects in this workspace\. Transfer them/);
  assert.equal(await row("Priya Shah").count(), 1, "still listed");
  ok("removing someone who owns projects is refused in the server's words, and they stay on the list");

  await row("Tom Reed").locator('[data-testid="members-remove"]').click();
  await page.waitForFunction(() => /is no longer in this workspace/.test(document.querySelector('[data-testid="members-note"]')?.textContent ?? ""));
  assert.equal(await row("Tom Reed").count(), 0);
  assert.ok(calls.includes('PATCH {"userId":"u-2","action":"remove"}'));
  ok("a member is removed after a confirmation, leaves the list, and the page says their account still exists");

  state.refused = true;
  await page.goto(`${STUDIO}/security/members`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="members-refused"]');
  assert.equal(await page.locator('[data-testid="members-invite"]').count(), 0);
  state.refused = false;
  ok("someone who is not a workspace administrator sees the refusal and no list");

  /* ---- B. the invited person, with no account */
  state.signedInAs = null;
  await ctx.clearCookies();
  await page.goto(`${STUDIO}/join?token=${TOKEN}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="join-create"]', { timeout: 60000 });
  assert.equal(new URL(page.url()).pathname, "/join", "the page opens without a session");
  assert.match(await text('[data-testid="join-what"]'), /join Acme Research's workspace\. The invitation is for nina@acme\.example/);
  await page.click('[data-testid="join-create"]');
  await page.waitForSelector('[data-testid="signup-join"]', { timeout: 60000 });
  assert.equal(await page.inputValue('[data-testid="signup-email"]'), "nina@acme.example");
  assert.equal(await page.getAttribute('[data-testid="signup-email"]', "readonly") !== null, true);
  assert.equal(await page.isVisible('[data-testid="signup-organization"]'), false);
  ok("the link opens without signing in, names the workspace and the address, and leads to a sign-up form with that address fixed and no organisation to type");

  await hydrated("signup-name");
  await page.fill('[data-testid="signup-name"]', "Nina Newhire");
  await page.fill('[data-testid="signup-password"]', "a-long-enough-password-1");
  await page.fill('[data-testid="signup-confirm"]', "a-long-enough-password-1");
  await page.locator('form button[type="submit"]').click();
  await page.waitForSelector('[data-testid="signup-joined"]');
  assert.ok(calls.includes(`signup ${JSON.stringify({ email: "nina@acme.example", organization: "", workspaceInvite: TOKEN })}`), calls.filter((c) => c.startsWith("signup")).join());
  assert.match(await text('[data-testid="signup-joined"]'), /You have joined Acme Research's workspace/);
  ok("signing up sends the invitation's token and no organisation, and says which workspace was joined");

  /* ---- C. sign-up without an invitation, and with a dead one */
  await page.goto(`${STUDIO}/signup`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="signup-organization"]');
  assert.match(await text('[data-testid="signup-organization-note"]'), /names a new workspace of your own.*ask its administrator to invite you/);
  assert.equal(await page.locator('[data-testid="signup-join"]').count(), 0);
  ok("ordinary sign-up says the organisation names a NEW workspace, and how to join an existing one");

  state.inviteValid = false;
  await page.goto(`${STUDIO}/signup?join=${TOKEN}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="signup-join-problem"]');
  assert.match(await text('[data-testid="signup-join-problem"]'), /no longer valid.*workspace of its own/);
  assert.equal(await page.getAttribute('[data-testid="signup-email"]', "readonly"), null);
  await page.goto(`${STUDIO}/join?token=${TOKEN}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="join-problem"]');
  assert.equal(await page.locator('[data-testid="join-create"]').count(), 0);
  await page.goto(`${STUDIO}/join?token=short`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="join-problem"]');
  assert.match(await text('[data-testid="join-problem"]'), /incomplete/);
  state.inviteValid = true;
  ok("a used, withdrawn or expired link says so on both pages and offers nothing to accept");

  /* ---- D. the invited person, with an account */
  state.invite = { ...state.invite, hasAccount: true };
  await page.goto(`${STUDIO}/join?token=${TOKEN}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="join-sign-in"]');
  assert.equal(await page.getAttribute('[data-testid="join-sign-in"]', "href"), `/login?next=${encodeURIComponent(`/join?token=${TOKEN}`)}`);
  ok("an address that already has an account is asked to sign in, and comes back to the invitation");

  await ctx.addCookies([{ name: "rescript_session", value: "stub", url: STUDIO }]);
  state.signedInAs = { ...ME, email: "someone.else@acme.example" };
  await page.goto(`${STUDIO}/join?token=${TOKEN}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="join-other-account"]');
  assert.equal(await page.locator('[data-testid="join-accept"]').count(), 0);
  ok("signed in as a different address: told which, and given nothing to accept");

  state.signedInAs = { ...ME, email: "Nina@Acme.example" };
  state.join = { status: 409, json: { ok: false, outcome: "owns_projects", error: "Your account owns projects in the workspace it is in now. They belong to that workspace and would be left without their owner, so the account was not moved." } };
  await page.goto(`${STUDIO}/join?token=${TOKEN}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForSelector('[data-testid="join-accept"]');
  assert.match(await text('[data-testid="join-moves"]'), /moves your account into Acme Research's workspace/);
  await page.click('[data-testid="join-accept"]');
  await page.waitForSelector('[data-testid="join-error"]');
  assert.match(await text('[data-testid="join-error"]'), /was not moved/);
  assert.ok(calls.includes(`join ${JSON.stringify({ token: TOKEN })}`));
  ok("signed in as the invited address: told what moving means before accepting; a refusal is shown as the server said it");

  state.join = { status: 200, json: { ok: true, outcome: "joined", message: "You have joined Acme Research." } };
  await page.click('[data-testid="join-accept"]');
  await page.waitForSelector('[data-testid="join-done"]');
  assert.equal(await text('[data-testid="join-done"]'), "You have joined Acme Research.");
  assert.equal(await page.locator('[data-testid="join-accept"]').count(), 0);
  ok("accepting joins, and the page then offers only the way on");

  assert.deepEqual(errors, [], "no page errors");
  ok("no page errors");
  console.log(`\n${passed} checks passed`);
} catch (e) {
  console.error(`\nFAILED after ${passed} checks: ${e.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
