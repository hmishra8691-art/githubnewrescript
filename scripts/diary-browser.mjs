/**
 * DIARIES AND MISSIONS (Level 5 roadmap Q10) — browser checks. Studio on :3000, runtime on :3001 (AI_API_URL=fake:, no database:
 * the portal serves its seeded in-memory store, where Dia keeps a five-day diary).
 *   node scripts/diary-browser.mjs          DIARY_ONLY=studio|portal runs one half
 *
 *   Studio   the Qualitative workspace's Diary tab: add a plan, see what stops it running and fix it there, put a
 *            task on one day and see the day-by-day list change, see whether the survey reads the day from the link
 *   Portal   on a phone: the diary's days (entered, missed, open), what today asks for, the button that makes
 *            today's entry, and the start link carrying the day and its tasks; nothing wider than the screen
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTab, switchMode } from "./lib/nav.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const ONLY = process.env.DIARY_ONLY ?? "";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const browser = await chromium.launch();

if (!ONLY || ONLY === "studio") {
  console.log("\nQ10 — the plan, in the Studio");
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.setDefaultTimeout(60_000);
  const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim());
  await page.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "networkidle" });
  await page.waitForSelector(".block-badge");
  await switchMode(page, "studio").catch(() => {});
  await openTab(page, "Qualitative");
  await page.waitForSelector('[data-testid="qual-panel"]');
  await page.click('[data-testid="qual-tab-diary"]');
  await page.waitForSelector('[data-testid="qual-diary-none"]');
  await page.click('[data-testid="qual-diary-add"]');
  await page.waitForSelector('[data-testid="qual-diary-plan"]');
  assert.equal(await page.inputValue('[data-testid="qual-diary-days"]'), "7");
  assert.match(await text('[data-testid="qual-diary-problems"]'), /portal is off/);
  ok("a new plan starts at seven days with one task, and says the portal is off");

  await page.click('[data-testid="qual-diary-portal-on"]');
  if (await page.$('[data-testid="qual-diary-retake-on"]')) await page.click('[data-testid="qual-diary-retake-on"]');
  await page.waitForSelector('[data-testid="qual-diary-problems"]', { state: "detached" });
  ok("the two things that would stop it (portal off, one completion per person) are fixed from the same screen");

  await page.fill('[data-testid="qual-diary-days"]', "3");
  await page.click('[data-testid="qual-diary-task-add"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="qual-diary-task"]').length === 2);
  const days = page.locator('[data-testid="qual-diary-task-days"]').nth(1);
  await days.fill("2");
  await days.blur();
  await page.waitForFunction(() => /New task/.test(document.querySelectorAll('[data-testid="qual-diary-schedule"] li')[1]?.textContent ?? ""));
  const sched = await page.$$eval('[data-testid="qual-diary-schedule"] li', (ls) => ls.map((l) => l.textContent));
  assert.deepEqual(sched, ["Today's entry", "Today's entry; New task", "Today's entry"]);
  ok("a task set for day 2 appears on day 2 only in the day-by-day list");

  await days.fill("2, 9");
  await days.blur();
  await page.waitForSelector('[data-testid="qual-diary-problems"]');
  assert.match(await text('[data-testid="qual-diary-problems"]'), /after the diary's last day \(3\)/);
  ok("a task set for a day after the last one is named as a problem");

  assert.equal(await page.getAttribute('[data-testid="qual-diary-field-DIARY_DAY"]', "data-declared"), "false");
  assert.match(await text('[data-testid="qual-diary-survey"]'), /cannot be edited to fill in a past day/);
  assert.match(await text('[data-testid="qual-diary-unsaved"]'), /Save the survey/);
  ok("it says the survey does not yet read DIARY_DAY from the link, and shows no counts for an unsaved survey");
  assert.deepEqual(errors, []);
}

if (!ONLY || ONLY === "portal") {
  console.log("\nQ10 — the diary on a phone");
  const context = await browser.newContext({ baseURL: RUNTIME, viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  await page.goto("/portal/login");
  await page.fill('[data-testid="pt-login"]', "RSP-SANDB0X4");
  await page.fill('[data-testid="pt-password"]', "sandbox portal password");
  await page.click('[data-testid="pt-signin"]');
  await page.waitForURL(/\/portal$/);
  await page.waitForSelector('[data-testid="pt-diary"]');
  assert.match(await page.textContent('[data-testid="pt-diary-sentence"]'), /Day 3 of 5\. Today's entry is waiting\. 1 made so far, 1 missed\./);
  const st = await page.$$eval('[data-testid^="pt-day-"]', (els) => els.map((e) => e.getAttribute("data-status")));
  assert.deepEqual(st, ["done", "missed", "open", "upcoming", "upcoming"]);
  assert.match(await page.textContent('[data-testid="pt-day-2"]'), /Day 2: missed/);
  ok("Dia sees day 1 entered, day 2 missed and day 3 open, in words as well as marks");

  const tasks = await page.$$eval('[data-testid="pt-diary-tasks"] li strong', (els) => els.map((e) => e.textContent));
  assert.deepEqual(tasks, ["Photograph your evening meal", "Film your food shop"]);
  assert.match(await page.textContent('[data-testid="pt-diary-tasks"]'), /a photo, words/);
  assert.match(await page.textContent('[data-testid="pt-start"]'), /Make today's entry \(day 3\)/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, "fits a 390px screen");
  ok("today's two tasks are listed with what each asks for, and the button makes today's entry; nothing is wider than the phone");

  const start = await page.evaluate(async () => { const r = await fetch("/api/portal/assessments/e-diary", { method: "POST", headers: { "content-type": "application/json", "x-rescript-portal": "1" }, body: JSON.stringify({ action: "start" }) }); return { status: r.status, body: await r.json() }; });
  assert.equal(start.status, 200);
  assert.match(start.body.url, /DIARY_DAY=3/);
  assert.match(start.body.url, /DIARY_TASKS=meal%2Cshop/);
  ok("the start link carries day 3 and its two task ids");
}

await browser.close();
console.log(`\n${passed} passed`);
