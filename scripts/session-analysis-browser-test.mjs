/**
 * THE ANALYSIS OF ONE SESSION — in the Studio, in a real browser (2026-12-10).
 *
 *   STUDIO_URL=http://localhost:3000 node scripts/session-analysis-browser-test.mjs
 *
 * Needs the Studio on :3000 with AI_API_URL=fake: and no database (the sandbox). A transcript is imported in
 * Qualitative → Transcripts, and its analysis is written in Qualitative → Session analysis. The stand-in model
 * cannot analyse, so the test supplies what a model might write (`window.__rescriptSessionAnalysisReply`, honoured by
 * the sandbox against the fake provider only) — including statements the transcript does not carry — and checks
 * what the page shows: what is kept, what is held back and why, each statement's turns, the quotes, the download.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "./lib/playwright.mjs";
import { openTab, switchMode } from "./lib/nav.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const SLOW = 240_000;
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const TRANSCRIPT = `[00:00:04] Moderator: Welcome. What do you think of the new pack?
[00:00:12] Anna: I like the colours, but it is harder to open than the old one.
[00:00:20] Ben: It is easier to recycle, and that matters to me.
[00:00:31] Moderator: Would you pay more for it?
[00:00:36] Anna: No, not a penny more. The price is already too high.
[00:00:44] Chloe: I would pay a little more if it kept the food fresh for longer.
[00:00:52] Ben: I agree with Chloe, freshness is the main thing.`;
const c = (text, ...evidence) => ({ text, evidence });
const REPLY = {
  summary: { mainPoints: [c("The new pack's colours and recyclability were liked; opening it and its price were not.", 2, 3, 5)], conflicts: [c("Willingness to pay more divided the group: one refused, two would for freshness.", 5, 6, 7)], unexpected: [] },
  participants: [
    { speaker: "Anna", sentiment: "mixed", opinions: [c("Likes the colours.", 2), c("Thinks freshness is the main thing.", 7)], experiences: [], concerns: [c("Finds the pack harder to open and the price too high.", 2, 5)], quotes: [{ turn: 5, quote: "not a penny more" }, { turn: 5, quote: "I would never buy it again" }] },
    { speaker: "Ben", sentiment: "positive", opinions: [c("Values that it is easier to recycle.", 3), c("Puts freshness first.", 7)], experiences: [], concerns: [], quotes: [{ turn: 3, quote: "It is easier to recycle, and that matters to me." }] },
    { speaker: "Chloe", sentiment: "positive", opinions: [c("Would pay a little more for longer freshness.", 6)], experiences: [], concerns: [], quotes: [] },
  ],
  themes: [
    { name: "Freshness is worth paying for", kind: "unmet_need", sentiment: "positive", agreement: "agree", points: [c("Keeping food fresh for longer would justify a higher price.", 6, 7)], quotes: [{ turn: 7, quote: "freshness is the main thing" }] },
    { name: "Hard to open", kind: "pain_point", sentiment: "negative", agreement: "agree", points: [c("The new pack is harder to open than the old one.", 2)], quotes: [] },
    { name: "Brand love", kind: "positive", sentiment: "positive", agreement: "agree", points: [c("Everyone loves the brand.")], quotes: [] },
  ],
  findings: [c("Freshness, not design, is what would justify a price rise.", 6, 7), c("Three participants said the pack is harder to open.", 2), c("The opening mechanism is a problem for at least one buyer.", 2)],
  conclusions: [c("The pack's benefits are valued more than its look.", 3, 6, 7), c("The moderator asked about price.", 4)],
  recommendations: [{ text: "Test a freshness claim before any price change.", findings: [1] }, { text: "Relaunch the brand.", findings: [2] }, { text: "Fix the opening mechanism.", findings: [3] }],
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
const openQual = async (tab) => { await switchMode(page, "studio").catch(() => {}); await openTab(page, "Qualitative"); await page.waitForSelector('[data-testid="qual-panel"]', { timeout: SLOW }); await page.click(`[data-testid="qual-tab-${tab}"]`); };
try {
  for (let i = 0; i < 4; i++) { try { await page.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "domcontentloaded", timeout: SLOW }); await page.waitForSelector(".block-badge", { timeout: 90_000 }); break; } catch (e) { if (i === 3) throw e; } }
  await openQual("transcripts");
  await page.waitForSelector('[data-testid="qual-import"]', { timeout: SLOW });
  await page.fill('[data-testid="qual-import-title"]', "Pack test group");
  await page.fill('[data-testid="qual-import-text"]', TRANSCRIPT);
  await page.click('[data-testid="qual-import-submit"]');
  await page.waitForSelector('[data-testid="qual-transcript"]', { timeout: SLOW });
  ok("a transcript of seven turns (a moderator and three participants) is in the workspace");

  await page.click('[data-testid="qual-tab-analysis"]');
  await page.waitForSelector('[data-testid="session-analysis"][data-state="none"]', { timeout: SLOW });
  assert.match(await page.textContent('[data-testid="sa-none"]'), /no analysis yet/);
  await page.evaluate((r) => { window.__rescriptSessionAnalysisReply = r; }, REPLY);
  await page.click('[data-testid="sa-write"]');
  await page.waitForSelector('[data-testid="session-analysis"][data-state="ready"]', { timeout: SLOW });
  ok("“Write the analysis” → the analysis is on the page");

  const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.querySelector("span")?.textContent ?? e.textContent));
  /* participant by participant */
  assert.deepEqual(await page.$$eval('[data-testid="sa-participant"]', (els) => els.map((e) => e.getAttribute("data-speaker"))), ["Anna", "Ben", "Chloe"]);
  const anna = page.locator('[data-testid="sa-participant"][data-speaker="Anna"]');
  assert.deepEqual(await anna.locator('[data-testid="sa-opinion"] > span:first-child').allTextContents(), ["Likes the colours."], "a statement resting on Ben's turn is not Anna's opinion");
  assert.deepEqual(await anna.locator('[data-testid="sa-quote"]').allTextContents().then((q) => q.map((x) => x.replace(/\s+/g, " "))), ["“not a penny more.”Anna · 0:36"], "a quote that is not in the turn is not shown");
  assert.match(await anna.textContent(), /2 turns · \d+ words · \d+(\.\d)?% of what participants said/);
  ok("participant by participant: each person's opinions and concerns from their own turns, their words quoted exactly with the time, and how much they spoke");

  /* the original beside the interpretation */
  const chip = anna.locator('[data-testid="sa-concern"] [data-testid="sa-evidence"]').nth(1);
  assert.equal((await chip.textContent()).trim(), "Anna · 0:36");
  await chip.click();
  assert.match(await anna.locator('[data-testid="sa-turn"]').textContent(), /Anna\s*0:36 — No, not a penny more\. The price is already too high\./);
  ok("pressing a name and time beside a statement shows what was said, word for word");

  /* themes */
  assert.deepEqual(await page.$$eval('[data-testid="sa-theme"]', (els) => els.map((e) => `${e.querySelector("b").textContent}|${e.getAttribute("data-speakers")}`)), ["Freshness is worth paying for|Ben,Chloe", "Hard to open|Anna"]);
  assert.match(await page.locator('[data-testid="sa-theme"]').nth(0).textContent(), /2 of 3: Ben, Chloe/);
  assert.match(await page.locator('[data-testid="sa-theme"]').nth(1).textContent(), /One person only/, "one voice is not shown as agreement");
  ok("themes: who is in a theme is counted from its evidence (2 of 3); a theme from one person says so; a theme with nothing behind it is not shown");

  /* summary, findings, conclusions, recommendations */
  assert.equal((await texts('[data-testid="sa-point"]')).length, 1); assert.equal((await texts('[data-testid="sa-conflict"]')).length, 1);
  assert.deepEqual(await texts('[data-testid="sa-finding"]'), ["Freshness, not design, is what would justify a price rise.", "The opening mechanism is a problem for at least one buyer."]);
  assert.deepEqual(await texts('[data-testid="sa-conclusion"]'), ["The pack's benefits are valued more than its look."]);
  assert.deepEqual(await texts('[data-testid="sa-recommendation"]'), ["Test a freshness claim before any price change.", "Fix the opening mechanism."]);
  assert.match(await page.locator('[data-testid="sa-recommendation"]').nth(1).textContent(), /from finding 2/);
  ok("summary, findings, conclusions and recommendations: only those the transcript carries; a recommendation names the finding it rests on");

  /* what was held back, and why */
  assert.match(await page.textContent('[data-testid="sa-meta"]'), /7 statements were not kept/);
  await page.click('[data-testid="sa-held"] summary');
  const held = (await page.locator('[data-testid="sa-held-item"]').allTextContents()).join("\n");
  for (const want of [/Everyone loves the brand\..*cites no turn of the transcript/, /Thinks freshness is the main thing\..*about Anna but cites only other people's turns/, /I would never buy it again.*these words are not in turn 5/, /Brand love.*none of its points could be tied to the transcript/, /Three participants said.*says Three people but its evidence is from 1/, /The moderator asked about price\..*rests only on the moderator's words/, /Relaunch the brand\..*rests on no finding that was kept/]) assert.match(held, want);
  ok("the statements the model wrote that the transcript does not carry are listed with the reason each was not kept");

  /* the download */
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="sa-download"]')]);
  const md = readFileSync(await dl.path(), "utf8");
  assert.match(md, /^# Pack test group — session analysis/);
  assert.match(md, /## Key findings\n\n1\. Freshness, not design, is what would justify a price rise\. \(Chloe 0:44; Ben 0:52\)/);
  assert.match(md, /> “freshness is the main thing\.” — Ben, 0:52/);
  assert.ok(!/Brand love|Relaunch|never buy it again/.test(md), "nothing held back is in the document");
  ok("the downloaded document carries every statement with who said it and when, and nothing that was held back");
  /* a researcher edits the analysis */
  assert.equal(await page.locator('[data-testid="sa-edit"]').count(), 0, "nothing is editable until Edit is pressed");
  await page.click('[data-testid="sa-edit-mode"]');
  await page.waitForSelector('[data-testid="session-analysis"][data-editing="1"]');
  const finding = (i) => page.locator('[data-testid="sa-finding"]').nth(i);
  await finding(0).locator('[data-testid="sa-edit"]').click();
  await page.fill('[data-testid="sa-edit-text"]', "Longer freshness, not the design, is what would justify a higher price.");
  await page.click('[data-testid="sa-edit-save"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="sa-finding"] span')?.textContent === "Longer freshness, not the design, is what would justify a higher price.");
  assert.equal(await finding(0).locator('[data-testid="sa-edited"]').count(), 1, "marked as reworded");
  assert.deepEqual((await finding(0).locator('[data-testid="sa-evidence"]').allTextContents()).map((t) => t.trim()), ["Chloe · 0:44", "Ben · 0:52"], "its evidence is as it was");
  ok("rewording a finding keeps its evidence and marks it “Reworded”");

  await finding(1).locator('[data-testid="sa-remove"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sa-finding"]').length === 1);
  assert.deepEqual(await texts('[data-testid="sa-recommendation"]'), ["Test a freshness claim before any price change."]);
  assert.match(await page.textContent('[data-testid="sa-note"]'), /1 recommendation rested only on that finding and was removed with it/);
  ok("removing a finding removes the recommendation that rested only on it, and says so");

  await page.locator('[data-testid="sa-conclusions"] [data-testid="sa-add"]').click();
  await page.fill('[data-testid="sa-add-text"]', "Run a second group with older buyers before deciding.");
  await page.click('[data-testid="sa-add-save"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sa-conclusion"]').length === 2);
  assert.equal(await page.locator('[data-testid="sa-conclusion"]').nth(1).locator('[data-testid="sa-added"]').count(), 1);
  ok("a researcher's own conclusion is added and marked “Researcher's note”");

  const benQuotes = page.locator('[data-testid="sa-participant"][data-speaker="Ben"] [data-testid="sa-quote"]');
  assert.equal(await benQuotes.count(), 1);
  assert.equal(await page.locator('[data-testid="sa-participant"][data-speaker="Ben"] [data-testid="sa-quote"] [data-testid="sa-edit"]').count(), 0, "a quote cannot be reworded");
  await benQuotes.locator('[data-testid="sa-remove-quote"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="sa-participant"][data-speaker="Ben"] [data-testid="sa-quote"]').length === 0);
  ok("a quote is the participant's own words: it can be removed, not changed");

  await page.click('[data-testid="sa-edit-mode"]');
  assert.match(await page.textContent('[data-testid="sa-meta"]'), /edited by a researcher on/);
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="sa-download"]')]);
  const md2 = readFileSync(await dl2.path(), "utf8");
  assert.match(md2, /1\. Longer freshness, not the design, is what would justify a higher price\. \(Chloe 0:44; Ben 0:52\) \[reworded by the researcher\]/);
  assert.match(md2, /- Run a second group with older buyers before deciding\. \[researcher's note\]/);
  assert.ok(!/opening mechanism is a problem|Fix the opening/.test(md2), "what was removed is not in the document");
  assert.match(md2, /then edited by a researcher/);
  ok("the document carries the edits, each marked as the researcher's");
  assert.equal(await page.locator('[data-testid="sa-auto-toggle"]').isChecked(), true);
  ok("the automatic setting is shown, on");

  assert.deepEqual(logs, [], "no page error");
  ok("no page error");
} catch (e) { console.log(logs.slice(-10).join("\n")); throw e; } finally { await browser.close(); }
console.log(`\n${passed} checks passed`);
