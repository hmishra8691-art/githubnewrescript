/**
 * Browser suite — F7 ADAPTIVE CHALLENGES (2026-12-02). The runtime preview: the real Runner, engine and collector; no
 * database. A survey with challenges switched on is answered two ways:
 *
 *   A  the way a script does — every page in well under 1.5 s a question: a challenge appears before the next page,
 *      the interview continues whatever is answered, and the telemetry records it (kind, why, passed, ms)
 *   B  the way a person might — a few seconds a page: no challenge is ever shown
 *   C  with challenges off (the default): never shown, however fast
 *
 * Needs the runtime dev server (RUNTIME_URL, default http://localhost:3001).
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { sendPreview } from "./lib/preview.mjs";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const opts = (n) => Array.from({ length: n }, (_, i) => ({ code: String(i + 1), label: `Answer ${i + 1}` }));
const survey = (id, challenges) => ({
  meta: { id, code: id.toUpperCase(), title: id, version: "1" },
  questions: ["q1", "q2", "q3", "q4", "q5", "q6"].map((q, i) => ({ id: q, code: q.toUpperCase(), variableName: q.toUpperCase(), type: "single_select", text: `Question ${i + 1}: which do you prefer?`, options: opts(4), required: true })),
  flow: [...["q1", "q2", "q3", "q4", "q5", "q6"].map((q, i) => ({ type: "page", id: `p${i + 1}`, questionIds: [q] })), { type: "end", id: "e", status: "complete" }],
  ...(challenges ? { quality: { challenges } } : {}),
});
const browser = await chromium.launch();
const errors = [];
async function open(def) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 760 } });
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => { if (!/ChunkLoadError|ResizeObserver loop/.test(String(e))) errors.push(e.message); });
  for (let i = 0; ; i++) { try { await pg.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle", timeout: 180000 }); break; } catch (e) { if (i >= 4) throw e; await sleep(8000); } }
  await sendPreview(pg, { definition: def });
  await pg.waitForSelector("[data-qid]", { timeout: 60000 });
  return pg;
}
const tel = (pg) => pg.evaluate(() => JSON.parse(JSON.stringify(window.__rescriptTelemetry ?? {})));
const onPage = (pg) => pg.evaluate(() => document.querySelector("[data-qid]")?.getAttribute("data-qid") ?? null);
/** answer the page's question (its `pick`-th answer) and press Next */
async function answer(pg, pick = 1, waitMs = 0) {
  if (waitMs) await sleep(waitMs);
  await pg.locator("[data-qid] input[type=radio]").nth(pick - 1).check({ force: true });
  await pg.click('[data-testid="rs-next"]');
}
const dialog = (pg) => pg.locator('[data-testid="rs-challenge"]');

console.log("\nA  answered the way a script does");
{
  const pg = await open(survey("f7-fast", { enabled: true, threshold: 40 }));
  await answer(pg, 2); await sleep(250);
  await answer(pg, 3); await sleep(250);
  await answer(pg, 1); await sleep(250);
  assert.equal(await dialog(pg).count(), 0, "three fast pages are needed before speed can be judged");
  await answer(pg, 4);
  await dialog(pg).waitFor({ timeout: 5000 });
  const kind = await dialog(pg).getAttribute("data-challenge-kind");
  assert.equal(kind, "reask");
  ok("after three pages under 1.5 s a question, a challenge is shown before the next page");
  const prompt = await pg.locator('[data-testid="rs-challenge-prompt"]').innerText();
  assert.match(prompt, /To confirm an earlier answer/);
  assert.equal(await pg.locator('[data-testid="rs-challenge-continue"]').isDisabled(), true);
  assert.equal(await onPage(pg), "q4", "the page behind has not moved");
  /* which question was re-asked, and what was answered there */
  const asked = Number(/Question (\d):/.exec(prompt)[1]);
  const given = { 1: "2", 2: "3", 3: "1" }[asked];
  assert.ok(given, `an EARLIER question is re-asked, not the one on the page (${prompt})`);
  const wrong = given === "4" ? "1" : "4";
  await pg.locator(`[data-testid="rs-challenge-option-${wrong}"]`).check();
  await pg.click('[data-testid="rs-challenge-continue"]');
  await sleep(600);
  assert.equal(await dialog(pg).count(), 0);
  assert.equal(await onPage(pg), "q5", "the interview continues after a wrong answer");
  let t = await tel(pg);
  assert.equal(t.challenges.length, 1);
  assert.deepEqual([t.challenges[0].kind, t.challenges[0].passed, t.challenges[0].questionId, t.challenges[0].pageId], ["reask", false, `q${asked}`, "p4"]);
  assert.ok(t.challenges[0].doubt >= 40 && /under 1\.5 seconds a question/.test(t.challenges[0].reasons[0]) && t.challenges[0].ms > 0);
  ok(`the re-ask is of an earlier question; a wrong answer is recorded (doubt ${t.challenges[0].doubt}) and the interview goes on`);
  /* the second challenge is a kind not yet shown: a word to type — answered correctly */
  await answer(pg, 1);
  await dialog(pg).waitFor({ timeout: 5000 });
  assert.equal(await dialog(pg).getAttribute("data-challenge-kind"), "typed");
  const word = /“(\w+)”/.exec(await pg.locator('[data-testid="rs-challenge-prompt"]').innerText())[1];
  await pg.locator('[data-testid="rs-challenge-input"]').fill(word);
  await pg.keyboard.press("Enter");
  await sleep(600);
  assert.equal(await onPage(pg), "q6");
  t = await tel(pg);
  assert.deepEqual(t.challenges.map((c) => [c.kind, c.passed]), [["reask", false], ["typed", true]]);
  await answer(pg, 2); await sleep(600);
  assert.equal(await dialog(pg).count(), 0, "the limit of two per interview holds");
  ok("a second challenge is a word to type; typed correctly it is recorded as passed, and no third is shown");
  await pg.context().close();
}

console.log("\nB  answered at a person's pace");
{
  const pg = await open(survey("f7-slow", { enabled: true, threshold: 40 }));
  for (let i = 0; i < 5; i++) { await answer(pg, (i % 4) + 1, 1700); await sleep(200); assert.equal(await dialog(pg).count(), 0); }
  assert.equal((await tel(pg)).challenges, undefined);
  ok("no challenge at about two seconds a page");
  await pg.context().close();
}

console.log("\nC  challenges off (the default)");
{
  const pg = await open(survey("f7-off", null));
  for (let i = 0; i < 5; i++) { await answer(pg, 1); await sleep(250); }
  assert.equal(await dialog(pg).count(), 0);
  assert.equal(await onPage(pg), "q6");
  assert.equal((await tel(pg)).challenges, undefined);
  ok("a survey that has not switched them on shows none, however fast it is answered");
  await pg.context().close();
}

await browser.close();
assert.deepEqual(errors, [], "page errors");
console.log(`\n${passed} checks passed`);
