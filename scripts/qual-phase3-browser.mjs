/**
 * QUALITATIVE, PHASE 3 (Level 5 roadmap Q8–Q12) — browser checks in the sandbox's Qualitative workspace.
 * Studio on :3000.   node scripts/qual-phase3-browser.mjs
 *
 *   Q12  an open transcript has a Delivery signals card with its note; an imported transcript (no word timings)
 *        says nothing can be measured rather than showing numbers
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTab, switchMode } from "./lib/nav.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const TRANSCRIPT = `[00:00:05] Moderator: What made you think about switching provider?
[00:00:12] Anna: Honestly the price went up twice in one year and nobody told me why.
[00:00:31] Moderator: And what did you do then?
[00:00:36] Anna: I called them, waited forty minutes, and then I started looking at other offers.
[00:01:02] Moderator: Ben, how about you?
[00:01:06] Ben: For me it was the app. It kept logging me out, so paying a bill took three tries.`;

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim());
const openQual = async (tab) => { await switchMode(page, "studio").catch(() => {}); await openTab(page, "Qualitative"); await page.waitForSelector('[data-testid="qual-panel"]'); await page.click(`[data-testid="qual-tab-${tab}"]`); };
await page.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "networkidle" });
await page.waitForSelector(".block-badge");

console.log("\nQ12 — delivery signals");
await openQual("transcripts");
await page.fill('[data-testid="qual-import-title"]', "IDI pair: Anna and Ben");
await page.fill('[data-testid="qual-import-text"]', TRANSCRIPT);
await page.click('[data-testid="qual-import-submit"]');
await page.waitForSelector('[data-testid="qual-transcript"]');
await page.click('[data-testid="qual-transcript-open"]');
await page.waitForSelector('[data-testid="qual-delivery"]');
await page.click('[data-testid="qual-delivery-open"]');
await page.waitForSelector('[data-testid="qual-delivery-report"]');
assert.match(await text('[data-testid="qual-delivery-note"]'), /They are not a reading of emotion, confidence or truthfulness/);
assert.match(await text('[data-testid="qual-delivery-measured"]'), /^0 of 3 participant turns measured \(0%\)\. 0 observations\.$/);
assert.match(await text('[data-testid="qual-delivery-caveats"]'), /no word timings, so nothing can be measured/);
assert.equal(await page.locator('[data-testid="qual-delivery-observation"]').count(), 0);
ok("the card states what it is and is not; a transcript without word timings is not measured, and says why");

assert.deepEqual(errors, []);
await browser.close();
console.log(`\n${passed} passed`);
