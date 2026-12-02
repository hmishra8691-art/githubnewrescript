/**
 * THE CLIENT PORTAL (R7) — browser checks. Studio on :3000.
 *
 * The APIs need a database, so they are answered here by the same functions the routes call: the shelf by
 * `portalShelf`, a review by `checkReview`, the state by `reviewState` and `reviewThread`, over rows kept in this
 * script. What this proves is the two pages and that they agree with those functions.
 *
 *   1  /client lists the reports shared with the person by name, with brand colour, version and review state
 *   2  the report page: a comment is posted and appears; a request for changes needs words; the state changes
 *   3  approving the version changes the state, and /client shows it
 *   4  a viewer of a public link can comment but is not offered Approve; no page errors
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { runAnalysis, portalShelf, checkReview, reviewState, reviewThread, DEFAULT_THEME } from "../packages/analytics/dist/index.js";
import { kds } from "../packages/analytics/dist/analyses/knownFixture.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const TOKEN = "c".repeat(32), LINK = "p".repeat(32);
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const user = { userId: "u1", userCode: "U-0001", name: "Ann Client", email: "ann@client.com", platformRole: "user", isPlatformAdmin: false, sessionId: "s1", unread: 0, policies: { heartbeatSeconds: 600 } };
const shares = [
  { shareId: "s1", token: TOKEN, surveyId: "sv", reportId: "r1", reportName: "Brand health Q3", reportKind: "report", access: "users", permission: "download", allowedUserIds: ["u1"], allowedEmails: [], revokedAt: null, expiresAt: null, version: 3, publishedAt: "2026-11-30T10:00:00Z", from: "Acme tracker 2026", color: "#0b6e4f", logoUrl: null },
  { shareId: "s2", token: "x".repeat(32), surveyId: "sv", reportId: "r2", reportName: "Not mine", reportKind: "report", access: "users", permission: "viewer", allowedUserIds: ["someone-else"], allowedEmails: [], revokedAt: null, expiresAt: null, version: 1, publishedAt: "2026-11-01T10:00:00Z", from: "Acme tracker 2026" },
];
const rows = [];
const pub = (r) => ({ id: r.id, version: r.version, kind: r.kind, body: r.body, blockId: null, parentId: r.parentId ?? null, who: r.authorName, fromTeam: r.fromTeam, resolved: !!r.resolvedAt, at: r.createdAt });
const D = { environment: "LIVE", dataset: "all" };
const results = { sat: runAnalysis({ name: "Satisfaction by gender", kind: "crosstab", dataset: D, variables: ["SAT", "GENDER"], rows: ["SAT"], columns: ["GENDER"], measure: "pct_col" }, kds()) };
const snapshot = { report: { name: "Brand health Q3", title: "Brand health Q3", blocks: [{ id: "b1", type: "table", title: "Satisfaction", analysisId: "sat" }], viewerSegments: [], branding: {} }, theme: DEFAULT_THEME, results, viewerFilters: [], filterResults: null, drill: null, version: 3, publishedAt: "2026-11-30T10:00:00Z", mode: "snapshot", dataset: { responses: 12 }, permission: "download" };

const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addCookies([{ name: "rescript_session", value: "fake", url: STUDIO }]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const json = (r, body, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
await page.route("**/api/auth/me", (r) => json(r, user));
await page.route("**/api/auth/heartbeat**", (r) => json(r, { ok: true }));
await page.route("**/api/notifications**", (r) => json(r, { items: [], unread: 0 }));
await page.route("**/api/client-portal", (r) => {
  const shelf = portalShelf(shares, { userId: user.userId, email: user.email }, rows);
  return json(r, { name: user.name, count: shelf.count, waiting: shelf.waiting, reviewsAvailable: true, groups: shelf.groups.map((g) => ({ from: g.from, logoUrl: g.logoUrl, color: g.color, reports: g.entries.map((e) => ({ name: e.share.reportName, kind: e.share.reportKind, href: `/share/${e.share.token}`, version: e.share.version, publishedAt: e.share.publishedAt, canDownload: e.share.permission === "download", status: e.state.status, sentence: e.state.sentence, openComments: e.state.openComments })) })) });
});
for (const [token, access] of [[TOKEN, "users"], [LINK, "link"]]) {
  await page.route(`**/api/share/${token}`, (r) => json(r, snapshot));
  await page.route(`**/api/share/${token}/reviews`, async (r) => {
    if (r.request().method() === "GET") return json(r, { signedIn: true, canComment: true, canDecide: access === "users", version: 3, state: reviewState(rows, 3), thread: reviewThread(rows, 3).map((t) => ({ ...pub(t), mine: true, replies: t.replies.map(pub) })) });
    const checked = checkReview(JSON.parse(r.request().postData() ?? "{}"), { mayDecide: access === "users", fromTeam: false });
    if (!checked.ok) return json(r, { error: checked.error }, 400);
    const row = { id: `v${rows.length + 1}`, reportId: "r1", version: 3, kind: checked.kind, body: checked.body, authorId: "u1", authorEmail: user.email, authorName: user.name, fromTeam: false, createdAt: new Date(Date.now() + rows.length).toISOString() };
    rows.push(row);
    return json(r, { review: pub(row), state: reviewState(rows, 3) }, 201);
  });
}

console.log("\n1 — the shelf");
await page.goto(`${STUDIO}/client`);
await page.waitForSelector('[data-testid="client-portal-report"]');
assert.equal(await page.locator('[data-testid="client-portal-report"]').count(), 1, "only the report shared with this person");
assert.match(await page.textContent('[data-testid="client-portal-summary"]'), /1 report, 1 waiting for a decision/);
const rowText = await page.textContent('[data-testid="client-portal-report"]');
assert.match(rowText, /Brand health Q3/);
assert.match(rowText, /Waiting for your review/);
assert.match(await page.getAttribute('[data-testid="client-portal-group"]', "style"), /border-top: 4px solid rgb\(11, 110, 79\)/);
ok("one report (the other is not addressed to this person), with its colour, version 3, waiting for review");

console.log("\n2 — comment and request changes");
await page.click('[data-testid="client-portal-report"] a.btn');
await page.waitForSelector('[data-testid="ax-share-reviews"]');
assert.equal(await page.getAttribute('[data-testid="ax-review-status"]', "data-status"), "not_reviewed");
assert.equal(await page.isDisabled('[data-testid="ax-review-changes"]'), true, "a request for changes needs words");
await page.fill('[data-testid="ax-review-text"]', "What is the base on slide 2?");
await page.click('[data-testid="ax-review-comment"]');
await page.waitForFunction(() => document.querySelector('[data-testid="ax-review-status"]')?.getAttribute("data-status") === "in_review");
assert.match(await page.textContent('[data-testid="ax-review-thread"]'), /Ann Client.*What is the base on slide 2\?/s);
await page.fill('[data-testid="ax-review-text"]', "Slide 4 uses the wrong base.");
await page.click('[data-testid="ax-review-changes"]');
await page.waitForFunction(() => document.querySelector('[data-testid="ax-review-status"]')?.getAttribute("data-status") === "changes_requested");
assert.match(await page.textContent('[data-testid="ax-review-sentence"]'), /Changes requested on version 3 by Ann Client\./);
ok("a comment appears in the thread; a request for changes is recorded with its reason");

console.log("\n3 — approve");
await page.click('[data-testid="ax-review-approve"]');
await page.waitForFunction(() => document.querySelector('[data-testid="ax-review-status"]')?.getAttribute("data-status") === "approved");
assert.match(await page.textContent('[data-testid="ax-review-sentence"]'), /Version 3 approved by Ann Client\./);
await page.goto(`${STUDIO}/client`);
await page.waitForSelector('[data-testid="client-portal-report"][data-status="approved"]');
assert.match(await page.textContent('[data-testid="client-portal-summary"]'), /1 report, 0 waiting/);
ok("the latest decision wins: approved, and the shelf says so");

console.log("\n4 — a public link, and page errors");
await page.goto(`${STUDIO}/share/${LINK}`);
await page.waitForSelector('[data-testid="ax-share-reviews"]');
assert.ok(await page.$('[data-testid="ax-review-comment"]'));
assert.equal(await page.$('[data-testid="ax-review-approve"]'), null, "Approve is not offered on a public link");
assert.deepEqual(errors, []);
ok("a public link's viewer can comment but is not offered Approve; no page errors");

await browser.close();
console.log(`\n${passed} passed`);
