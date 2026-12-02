/**
 * THE RESEARCH REPOSITORY (R10) — browser checks on /repository. Studio on :3000.
 *
 * The API needs a database, so it is answered here by the real `searchRepo` over documents the real extractors
 * made from a computed report, a story document and a highlight reel. What this proves is the page.
 *
 *   1  a search lists hits from two projects, each with its citation; the method is stated
 *   2  a kind filter narrows; an exact phrase in quotes finds only what says it
 *   3  a word the texts do not use finds nothing and says the search is by words; no page errors
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { runAnalysis, buildRepoIndex, searchRepo, docsFromReport, docsFromStory, docsFromHighlights } from "../packages/analytics/dist/index.js";
import { kds } from "../packages/analytics/dist/analyses/knownFixture.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const P1 = { id: "11111111-1111-4111-8111-111111111111", title: "Brand tracker 2026" }, P2 = { id: "22222222-2222-4222-8222-222222222222", title: "Pricing study" };
const sat = runAnalysis({ name: "Satisfaction by gender", kind: "crosstab", dataset: { environment: "LIVE", dataset: "all" }, variables: ["SAT", "GENDER"], rows: ["SAT"], columns: ["GENDER"], measure: "pct_col" }, kds());
const docs = [
  ...docsFromReport({ project: P1, report: { id: "r1", name: "Q3 readout", version: 3 }, definition: { blocks: [{ id: "b1", type: "chart", title: "How satisfied customers are", analysisId: "sat" }, { id: "b2", type: "text", title: "What to do", markdown: "Raise **prices** only for the premium tier; the rest is price sensitive." }] }, snapshot: { sat } }),
  ...docsFromStory({ project: P2, story: { id: "s1", title: "Pricing story", version: 2 }, doc: { scenes: [{ id: "b", kind: "finding", section: "main", kicker: "Finding 1", title: "Most buyers find the product too expensive", body: "Two in three say the price is the main barrier.", evidence: "significant", visual: { type: "chart", data: { base: 412 } } }] } }),
  ...docsFromHighlights({ project: P2, redact: (t) => t, reels: [{ id: "h1", name: "Price reactions", items: [{ excerptId: "e1", snapshot: { quote: "It is too expensive for what you get.", speaker: "Participant 4", start: 754 } }] }] }),
];
const index = buildRepoIndex(docs);
const user = { userId: "u1", userCode: "U-0001", name: "Ana Lyst", email: "ana@example.com", platformRole: "user", isPlatformAdmin: false, sessionId: "s1", unread: 0, policies: { heartbeatSeconds: 600 } };

const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addCookies([{ name: "rescript_session", value: "fake", url: STUDIO }]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const json = (r, body) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
await page.route("**/api/auth/me", (r) => json(r, user));
await page.route("**/api/auth/heartbeat**", (r) => json(r, { ok: true }));
await page.route("**/api/notifications**", (r) => json(r, { items: [], unread: 0 }));
await page.route("**/api/repository?**", (r) => {
  const sp = new URL(r.request().url()).searchParams;
  const res = searchRepo(index, sp.get("q") ?? "", { kinds: (sp.get("kind") ?? "").split(",").filter(Boolean), projectIds: (sp.get("project") ?? "").split(",").filter(Boolean) });
  return json(r, { ...res, hits: res.hits.map((h) => ({ kind: h.doc.kind, title: h.doc.title, snippet: h.snippet, citation: h.citation, project: h.doc.project, source: h.doc.source, base: h.doc.base ?? null, evidence: h.doc.evidence ?? null, date: null, href: `/studio/${h.doc.project.id}` })), limits: [] });
});
await page.goto(`${STUDIO}/repository`);
await page.waitForSelector('[data-testid="repo-q"]');
const search = async (q) => { await page.fill('[data-testid="repo-q"]', q); await page.click('[data-testid="repo-go"]'); await page.waitForFunction((x) => document.querySelector('[data-testid="repo-results"]') && !document.querySelector('[data-testid="repo-go"]')?.textContent?.includes("Searching"), q); await page.waitForTimeout(150); };

console.log("\n1 — a search across projects");
await search("price");
const cites = await page.$$eval('[data-testid="repo-citation"]', (xs) => xs.map((x) => x.textContent));
assert.ok(cites.length >= 3, String(cites.length));
assert.ok(cites.some((c) => c.startsWith("Brand tracker 2026 · report “Q3 readout” v3 · What to do")));
assert.ok(cites.some((c) => c.startsWith("Pricing study · story “Pricing story” v2 · Finding 1: Most buyers find the product too expensive · n = 412")));
assert.match(await page.textContent('[data-testid="repo-summary"]'), /from 2 projects\. Searched by words \(no meaning-based search/);
ok(`${cites.length} hits from two projects, each cited; the method is stated`);

console.log("\n2 — a filter and an exact phrase");
await page.click('[data-testid="repo-kind-story"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="repo-hit"]').length === 1);
assert.equal(await page.getAttribute('[data-testid="repo-hit"]', "data-kind"), "story");
await search('"too expensive"');
const kinds = await page.$$eval('[data-testid="repo-hit"]', (xs) => xs.map((x) => x.getAttribute("data-kind")).sort());
assert.deepEqual(kinds, ["quote", "story"]);
assert.match(await page.textContent('[data-testid="repo-hit"][data-kind="quote"] [data-testid="repo-citation"]'), /highlight reel “Price reactions” · Participant 4, at 12:34/);
ok("Story filter leaves one hit; “too expensive” in quotes finds the story headline and the quote, cited to speaker and time");

console.log("\n3 — a word the texts do not use");
await search("cost");
assert.equal(await page.locator('[data-testid="repo-hit"]').count(), 0);
assert.match(await page.textContent('[data-testid="repo-note"]'), /matches words, not meaning/);
assert.deepEqual(errors, []);
ok("“cost” finds nothing and the page says the search is by words; no page errors");

await browser.close();
console.log(`\n${passed} passed`);
