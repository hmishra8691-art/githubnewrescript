/**
 * IMPORT, PHASE 3 (Level 5 roadmap I7–I11) — browser checks in the sandbox. Studio on :3000 with AI_API_URL=fake:.
 *   node scripts/import-phase3-browser.mjs        IMP_ONLY=i7|i8|i9|i10|i11 runs one section
 *
 *   I7   Tracker → Continuity with an earlier wave: an earlier wave whose scale ran the other way and whose brand
 *        variable had another name is uploaded; the report names the break, the fix is applied through the server
 *        and lands in the editor as one edit; the report then shows the trend continuing
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTabKey, switchMode } from "./lib/nav.mjs";
import { SurveyDefinition } from "../packages/schema/dist/index.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const ONLY = process.env.IMP_ONLY ?? "";
const run = (k) => !ONLY || ONLY === k;
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const AGREE = ["Strongly disagree", "Disagree", "Neither", "Agree", "Strongly agree"];
const tracker = (o = {}) => SurveyDefinition.parse({
  meta: { id: "sandbox", code: "TRK", title: "Brand tracker", version: "1", schemaVersion: 1, status: "draft" },
  questions: [
    { id: "q1", code: "Q1", variableName: o.brandVar ?? "BRAND", type: "single_select", text: "Which brand do you use most often?", options: [{ code: 1, label: "Acme" }, { code: 2, label: "Bolt" }, { code: 3, label: "Corva" }] },
    { id: "q2", code: "Q2", variableName: "VALUE", type: "single_select", text: "How much do you agree that it is good value for money?", options: AGREE.map((label, i) => ({ code: o.flip ? 5 - i : i + 1, label })) },
    { id: "q3", code: "Q3", variableName: "AGE", type: "numeric", text: "How old are you?" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q1", "q2", "q3"] }, { type: "end", id: "e", status: "complete" }],
});

const browser = await chromium.launch();
const open = async (seed) => {
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  page.setDefaultTimeout(60_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  if (seed) await page.addInitScript((d) => { window.__rescriptSandboxSeed = d; }, seed);
  await page.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "networkidle" });
  await page.waitForSelector(".block-badge");
  await switchMode(page, "studio").catch(() => {});
  return { page, errors, text: (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim()) };
};

if (run("i7")) {
  console.log("\nI7 — tracker continuity");
  /* this wave: the scale's codes run 5..1 and the brand variable is MAIN_BRAND; the earlier wave is the original */
  const { page, errors, text } = await open(tracker({ flip: true, brandVar: "MAIN_BRAND" }));
  await openTabKey(page, "tracker");
  await page.waitForSelector('[data-testid="continuity"]');
  await page.setInputFiles('[data-testid="continuity-file"]', { name: "wave-1.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(tracker())) });
  await page.click('[data-testid="continuity-run"]');
  await page.waitForSelector('[data-testid="continuity-result"]');
  assert.match(await text('[data-testid="continuity-read"]'), /wave-1\.json: a questionnaire/);
  assert.match(await text('[data-testid="continuity-summary"]'), /Of 3 variables in the earlier wave, 1 continues unchanged, 1 needs a look, 1 would break the trend and 0 are not in this survey\. 2 can be put right here\./);
  assert.equal(await page.getAttribute('[data-testid="continuity-row"][data-name="VALUE"]', "data-verdict"), "break");
  assert.match(await text('[data-testid="continuity-row"][data-name="VALUE"]'), /“Strongly disagree” was 1, is 5/);
  assert.match(await text('[data-testid="continuity-row"][data-name="BRAND"]'), /MAIN_BRAND.*matched by label/);
  ok("the report names the scale whose codes moved as a break and the renamed variable as something to look at");

  await page.click('[data-testid="continuity-fix"]');
  await page.waitForSelector('[data-testid="continuity-applied"]');
  const applied = await text('[data-testid="continuity-applied"]');
  assert.match(applied, /MAIN_BRAND is now BRAND/);
  assert.match(applied, /Q2: .*“Strongly agree” 1 → 5/);
  assert.match(await text('[data-testid="continuity-summary"]'), /3 continue unchanged, 0 need a look, 0 would break the trend/);
  ok("both fixes are made by the server and the report, run again, shows every trend continuing");

  /* the edit is in the editor: comparing again sends the editor's survey, and one undo takes the fix back */
  await page.click('[data-testid="continuity-run"]');
  await page.waitForFunction(() => /3 continue unchanged/.test(document.querySelector('[data-testid="continuity-summary"]')?.textContent ?? "") && !document.querySelector('[data-testid="continuity-applied"]'));
  await page.keyboard.press("Control+z");
  await page.click('[data-testid="continuity-run"]');
  await page.waitForFunction(() => /1 would break the trend/.test(document.querySelector('[data-testid="continuity-summary"]')?.textContent ?? ""));
  ok("the fix is an edit in the editor (a new comparison sees it) and one undo takes it back");

  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="continuity-crosswalk"]')]);
  assert.equal(dl.suggestedFilename(), "wave-crosswalk.csv");
  assert.deepEqual(errors, []);
  ok("the crosswalk downloads as a CSV");
  await page.context().close();
}

await browser.close();
console.log(`\n${passed} passed`);
