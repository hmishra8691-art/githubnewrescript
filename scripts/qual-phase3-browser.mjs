/**
 * QUALITATIVE, PHASE 3 (Level 5 roadmap Q8–Q12) — browser checks in the sandbox's Qualitative workspace.
 * Studio on :3000.   node scripts/qual-phase3-browser.mjs
 *
 *   Q8   the Board tab: themes by standing as interviews are coded, open questions, what each interview added,
 *        and what changed since the last look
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

console.log("\nQ8 — the live synthesis board");
const code = async (reply, onlySource) => {
  await openQual("coding");
  if (onlySource) await page.check(`[data-testid="qual-ai"] label.chip:has-text("${onlySource}") input`);
  await page.evaluate((r) => { window.__rescriptQualFake = [r]; }, reply);
  const [res] = await Promise.all([page.waitForResponse((r) => r.url().includes("/api/surveys/sandbox/qual/coding")), page.click('[data-testid="qual-ai-code"]')]);
  assert.equal(res.status(), 200, JSON.stringify(await res.json()));
  await page.waitForSelector('[data-testid="qual-ai-report"]');
};
await code({ themes: [{ name: "Money" }, { name: "The app" }], codes: [{ name: "Price rise", definition: "the price went up", theme: "Money" }, { name: "App logs out", definition: "the app signs the user out", theme: "The app" }],
  excerpts: [{ segment: "S2", code: "Price rise", quote: "the price went up twice in one year" }, { segment: "S6", code: "App logs out", quote: "It kept logging me out" }] });
await page.click('[data-testid="qual-tab-board"]');
await page.waitForSelector('[data-testid="qual-board-theme"]');
assert.match(await text('[data-testid="qual-board-note"]'), /Frequency is not importance/);
assert.match(await text('[data-testid="qual-board-summary"]'), /^1 of 1 source coded\. 1 interview coded: too few to say/);
assert.deepEqual(await page.$$eval('[data-testid="qual-board-theme"]', (es) => es.map((e) => `${e.dataset.name}:${e.dataset.standing}`).sort()), ["Money:not_reviewed", "The app:not_reviewed"]);
assert.equal(await page.locator('[data-testid="qual-board-question"][data-kind="not_reviewed"]').count(), 2);
assert.equal(await page.locator('[data-testid="qual-board-changes"]').count(), 0, "nothing to compare with on the first look");
ok("one interview coded by the model: both themes shown as not reviewed, each an open question; too few interviews to speak of saturation");

await page.click('[data-testid="qual-tab-coding"]');
await page.click('[data-testid="qual-theme"][data-name="Money"] button:has-text("Accept")');
await page.click('[data-testid="qual-tab-board"]');
await page.waitForSelector('[data-testid="qual-board-theme"][data-name="Money"][data-standing="single_source"]');
await page.waitForSelector('[data-testid="qual-board-changes"]');
assert.match(await text('[data-testid="qual-board-changes"]'), /Money: not reviewed → one interview only\./);
assert.match(await text('[data-testid="qual-board-question"][data-kind="single_source"]'), /“Money” rests on one interview \(IDI pair: Anna and Ben\)\. Probe it in the next, or let it go\./);
ok("a reviewed theme heard in one interview is “one interview only”, and the last change to the board is listed");

await page.click('[data-testid="qual-tab-transcripts"]');
await page.fill('[data-testid="qual-import-title"]', "IDI: Chidi");
await page.fill('[data-testid="qual-import-text"]', `[00:00:04] Moderator: What made you think about switching provider?
[00:00:10] Chidi: The price doubled and the bill is never the same twice.
[00:00:25] Chidi: The app is fine for me, I never had trouble with it.`);
await page.click('[data-testid="qual-import-submit"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="qual-transcript"]').length === 2);
await code({ themes: [{ name: "Money" }], codes: [{ name: "Price rise", definition: "the price went up", theme: "Money" }], excerpts: [{ segment: "S2", code: "Price rise", quote: "The price doubled" }] }, "IDI: Chidi");
await page.click('[data-testid="qual-tab-board"]');
await page.waitForSelector('[data-testid="qual-board-theme"][data-name="Money"][data-standing="established"]');
assert.match(await text('[data-testid="qual-board-theme"][data-name="Money"]'), /Raised in 2 of 2 interviews, first in IDI pair: Anna and Ben and most recently in IDI: Chidi\./);
assert.match(await text('[data-testid="qual-board-latest"]'), /^Latest: IDI: Chidi added more evidence for Money\.$/);
await page.waitForFunction(() => /1 interview more coded/.test(document.querySelector('[data-testid="qual-board-changes"]')?.textContent ?? ""));
const changes = await text('[data-testid="qual-board-changes"]');
assert.match(changes, /1 interview more coded\./);
assert.match(changes, /Money: one interview only → established\./);
assert.deepEqual(await page.$$eval('[data-testid="qual-board-step"]', (rs) => rs.map((r) => r.children[1].textContent + " | " + r.children[3].textContent)), ["IDI pair: Anna and Ben | Price rise, App logs out", "IDI: Chidi | none"]);
ok("the second interview is coded and the board moves with it: Money is established (2 of 2), the step table shows it added no new code");

assert.deepEqual(errors, []);
await browser.close();
console.log(`\n${passed} passed`);
