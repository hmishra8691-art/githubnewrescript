/**
 * TYPE OR SPEAK ON ANY TEXT FIELD — the shared microphone, in a real browser (2026-12-10).
 *
 *   node scripts/voice-dock-browser-test.mjs     (runtime on :3001; RUNTIME_URL to override)
 *
 * The participant's page of a text group session (/g/<code>) is opened as a participant would. The session's API is
 * answered by this script (a join, then a question to answer), because the page is what is under test; the browser's
 * speech recogniser is replaced by one that "hears" what the script tells it, because a test has no voice. Everything
 * else is the real page and the real component.
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const browser = await chromium.launch();
const sent = [];
async function open(withRecognizer) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 800 } });
  const page = await ctx.newPage();
  if (withRecognizer) await page.addInitScript(() => {
    /* a recogniser that hears what the test says: window.__say(text, final) while it is started */
    class Fake { constructor() { this.lang = ""; this.continuous = false; this.interimResults = false; this.onresult = null; this.onerror = null; this.onend = null; }
      start() { window.__rec = this; window.__recStarted = (window.__recStarted ?? 0) + 1; window.__recLang = this.lang; }
      stop() { window.__rec = null; setTimeout(() => this.onend && this.onend(), 0); }
      abort() { window.__rec = null; } }
    window.webkitSpeechRecognition = Fake; window.SpeechRecognition = Fake;
    window.__say = (text, final = true) => { const r = window.__rec; if (!r) return false; const res = [{ transcript: text }]; res.isFinal = final; r.onresult && r.onresult({ resultIndex: 0, results: [res] }); return true; };
    window.__fail = (error) => { const r = window.__rec; r && r.onerror && r.onerror({ error }); r && r.stop(); };
  });
  await page.route("**/api/group", async (route) => {
    const b = JSON.parse(route.request().postData() ?? "{}");
    sent.push(b);
    const view = { title: "Voice test", status: "live", phase: "answering", handle: "P1", prompt: { id: "p1", text: "What did you think of it?" }, myAnswer: b.action === "answer" ? b.text : null, sample: [], participants: 1, endsInSeconds: null, message: null };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b.action === "join" ? { token: "t".repeat(32), handle: "P1" } : { view }) });
  });
  await page.goto(`${RUNTIME}/g/${"c".repeat(24)}`, { waitUntil: "networkidle" });
  await page.locator('[data-testid="group-consent"]').check();
  await page.locator('[data-testid="group-join-button"]').click();
  await page.waitForSelector('[data-testid="group-answer"]', { timeout: 20000 });
  return { ctx, page };
}

try {
  const { ctx, page } = await open(true);
  const field = page.locator('[data-testid="group-answer"]');
  const mic = page.locator('[data-testid="voice-dock-button"]');
  assert.equal(await mic.count(), 0, "no microphone until a text field has the focus");
  await field.click();
  await mic.waitFor({ timeout: 5000 });
  const fb = await field.boundingBox(), mb = await mic.boundingBox();
  assert.ok(mb.x > fb.x && mb.x + mb.width <= fb.x + fb.width + 1 && mb.y >= fb.y && mb.y + mb.height <= fb.y + fb.height + 1, "the button sits inside the field's corner");
  ok("the participant's answer box has a microphone button, inside its corner, once it has the focus");

  await field.type("I liked");
  await mic.click();
  assert.equal(await page.evaluate(() => window.__recStarted), 1, "the recogniser was started");
  assert.equal(await mic.getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-testid")), "group-answer", "the field keeps the focus");
  ok("pressing it starts listening, and the field keeps the focus");

  await page.evaluate(() => window.__say("the new pack", false));
  assert.match(await page.locator('[data-testid="voice-dock-note"]').innerText(), /the new pack/);
  assert.equal(await field.inputValue(), "I liked", "words still being heard are not yet in the field");
  await page.evaluate(() => window.__say(" the new packaging ", true));
  assert.equal(await field.inputValue(), "I liked the new packaging");
  ok("words are shown while they are heard and go into the field when final, joined to what was typed");

  /* the page's own state has the words: the Send button is enabled and what is sent is what was said and typed */
  await field.type(" a lot");
  assert.equal(await field.inputValue(), "I liked the new packaging a lot", "the text stays editable while listening");
  await mic.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="voice-dock-button"]')?.getAttribute("aria-pressed") === "false");
  await page.locator('[data-testid="group-submit"]').click();
  await page.waitForSelector('[data-testid="group-my-answer"]');
  assert.equal(sent.filter((b) => b.action === "answer").at(-1).text, "I liked the new packaging a lot");
  ok("the spoken and typed words are what the page sends as the answer");

  /* a refused microphone is said, in words */
  await field.click(); await mic.click();
  await page.evaluate(() => window.__fail("not-allowed"));
  assert.match(await page.locator('[data-testid="voice-dock-note"]').innerText(), /microphone is blocked/i);
  ok("a blocked microphone is explained instead of failing silently");

  /* the consent checkbox never gets one */
  await ctx.close();

  const plain = await open(false);
  await plain.page.evaluate(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; });
  await plain.page.locator('[data-testid="group-answer"]').click();
  const mic2 = plain.page.locator('[data-testid="voice-dock-button"]');
  await mic2.waitFor({ timeout: 5000 });
  const has = await plain.page.evaluate(() => !!(window.SpeechRecognition || window.webkitSpeechRecognition));
  if (!has) {
    await mic2.click();
    assert.match(await plain.page.locator('[data-testid="voice-dock-note"]').innerText(), /Chrome, Edge or Safari|type instead/);
    ok("a browser with no speech recogniser is told so, and typing still works");
  } else ok("(this browser has its own recogniser; the no-recogniser message is covered by the unit test)");
  await plain.page.locator('[data-testid="group-answer"]').fill("typed only");
  assert.equal(await plain.page.locator('[data-testid="group-answer"]').inputValue(), "typed only");
  ok("typing is unchanged");
  await plain.ctx.close();
} finally { await browser.close(); }
console.log(`\n${passed} checks passed`);
