/**
 * THE AUDIT'S P3 LIST, in the browser (December 2026).
 *
 *   Journey map       set up in the Studio; scored stage by stage by a respondent (mouse, keyboard, phone); analysed
 *   Prototype test    screens and links set up in the Studio (a link drawn on a picture); clicked through, with
 *                     misclicks, a goal, "I'm done" and giving up; analysed
 *   Website task      a site opened in its own tab; what the respondent says, the time away, the pasted address
 *   Screen recording  the respondent's screen recorded with their voice
 *
 * Needs Studio on :3000 and the respondent app on :3001.   node scripts/p3-test.mjs
 * The prototype's pictures are made with ffmpeg; without it that section says NOT RUN.
 * Screen sharing has no picker in an automated browser: Chromium is told to pick a source by itself, and where it
 * will not, the section says so and runs against a stand-in stream — it never claims the real picker was used.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { openPreview } from "./lib/preview.mjs";
import { makeFakeAnalytics } from "./lib/fakeAnalytics.mjs";
import { axTab } from "./lib/axNav.mjs";
import { chromium } from "./lib/playwright.mjs";
import { flattenVariables, createResponseState, prototypeOf, protoResult } from "../packages/engine/dist/index.js";
import { SurveyDefinition } from "../packages/schema/dist/index.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const SURVEY = "22222222-2222-4222-8222-222222222222";
const h = await openHarness();
const { page } = h;
let n = 0;
const notRun = [];
const ok = (m) => { n++; console.log(`  ok   ${m}`); };
const errors = [];
const shot = async (p, name) => { if (process.env.AX_SHOTS) await p.screenshot({ path: `${process.env.AX_SHOTS}/${name}.png` }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rowOf = async (qid, answer) => {
  const d = SurveyDefinition.parse(await h.readDef());
  const state = createResponseState(d, { sessionId: "s-1234567890abcdef" }); state.answers[qid] = answer;
  return { row: flattenVariables(d, state), v: d.questions.find((x) => x.id === qid).variableName, q: d.questions.find((x) => x.id === qid) };
};
const phoneOf = async (qid, routes) => {
  const ctx = await h.browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  if (routes) await routes(ctx);
  const d = await h.readDef();
  d.flow = [{ type: "page", id: "p1", questionIds: [qid] }, { type: "end", id: "e1", status: "complete" }];
  const pv = await openPreview(ctx, RUNTIME, { definition: d });
  pv.on("pageerror", (e) => errors.push(String(e)));
  return { ctx, pv };
};

/* ============================================================ journey map */
console.log("\nJOURNEY MAP — set up in the Studio");
const jq = await h.createFromPicker("experimental", "experimental.journey_map");
assert.equal(jq.type, "journey_map");
assert.equal(jq.rows.length, 5); assert.equal(jq.options.length, 4);
ok("the library offers Journey Map, and a new one arrives with five stages and four touchpoints");

await h.goTab("Questions");
await page.click(`[data-qid="${jq.id}"]`);
await page.waitForSelector('[data-testid="journey-settings"]');
assert.equal(await page.inputValue('[data-testid="journey-notes"]'), "low");
await page.selectOption('[data-testid="journey-scale"]', "7");
await page.waitForTimeout(150);
assert.equal((await h.readDef()).questions.find((x) => x.id === jq.id).settings.journeyScale, 7);
await h.goTab("Questions");
await page.click(`[data-qid="${jq.id}"]`);
await page.waitForSelector('[data-testid="journey-settings"]');
await page.selectOption('[data-testid="journey-scale"]', "5");
await page.waitForTimeout(150);
await shot(page, "p3-journey-studio");
await h.setQuestion(jq.id, (x) => { x.required = true; x.rows = x.rows.slice(0, 1); });
await h.goTab("Questions");
await page.click(`[data-qid="${jq.id}"]`);
await page.waitForSelector('[data-testid="journey-problems"]');
assert.match(await page.textContent('[data-testid="journey-problems"]'), /at least two stages/);
await h.setQuestion(jq.id, (x) => { x.rows = [{ code: "find", label: "Finding out about it" }, { code: "buy", label: "Buying" }, { code: "deliver", label: "Delivery" }, { code: "use", label: "Using it" }, { code: "help", label: "Getting help" }]; });
ok("the scale (5 or 7 points) and the comment rule are set in the Studio; a journey of one stage is named as a problem");

console.log("\nJOURNEY MAP — the respondent");
{
  const Q = `[data-qid="${jq.id}"]`;
  const stage = (c) => `${Q} [data-testid="rs-journey-stage"][data-code="${c}"]`;
  const score = (c, s) => `${stage(c)} [data-testid="rs-journey-score"][data-score="${s}"]`;
  let pv = await h.preview([jq.id]);
  pv.on("pageerror", (e) => errors.push(String(e)));
  await pv.waitForSelector(`${Q} [data-testid="rs-journey"]`);
  assert.equal((await pv.$$(`${Q} [data-testid="rs-journey-stage"]`)).length, 5);
  assert.equal((await pv.$$(`${stage("find")} [data-testid="rs-journey-score"]`)).length, 5, "five points: −2 … +2");
  assert.equal(await pv.$(`${stage("find")} [data-testid="rs-journey-note"]`), null, "no comment box until a stage is scored negative");
  await h.next(pv);
  assert.match(await pv.textContent(Q), /Please say how each stage felt/);
  ok("five stages in order, each with a five-point scale; Next without an answer asks for every stage");

  await pv.click(score("find", 2));
  await pv.click(`${stage("find")} [data-testid="rs-journey-tp"][data-code="web"]`);
  await pv.click(`${stage("find")} [data-testid="rs-journey-tp"][data-code="app"]`);
  await pv.click(score("buy", -2));
  await pv.waitForSelector(`${stage("buy")} [data-testid="rs-journey-note"]`);
  await pv.click(score("deliver", 1));
  await pv.click(score("use", 0));
  await pv.check(`${stage("help")} [data-testid="rs-journey-na"]`);
  await pv.waitForTimeout(150);
  assert.ok(await pv.isDisabled(score("help", 1)), "a stage not gone through cannot be scored");
  await h.next(pv);
  assert.match(await pv.textContent(Q), /Please say what went wrong at “Buying”/);
  await pv.fill(`${stage("buy")} [data-testid="rs-journey-note"]`, "The payment page failed twice.");
  await pv.locator(`${stage("buy")} [data-testid="rs-journey-note"]`).blur();
  await pv.waitForTimeout(200);
  let a = await h.answerOf(pv, jq.id);
  assert.deepEqual(a, { find: { s: 2, tp: ["web", "app"] }, buy: { s: -2, note: "The payment page failed twice." }, deliver: { s: 1 }, use: { s: 0 }, help: { na: true } });
  assert.equal(await pv.textContent(`${stage("buy")} [data-testid="rs-journey-said"]`), "Very negative");
  assert.match(await pv.textContent(`${Q} [data-testid="rs-journey-status"]`), /4 of 5 stages scored/);
  assert.equal((await pv.$$(`${Q} [data-testid="rs-journey-line"] .rs-journey-dot`)).length, 4, "the line across the top has a point per scored stage");
  await shot(pv, "p3-journey-answered");
  ok("scores, touchpoints, a skipped stage and the comment asked for at the negative stage: stored as one answer; the line draws four points");

  const { row, v } = await rowOf(jq.id, a);
  assert.deepEqual([row[`${v}_find`], row[`${v}_buy`], row[`${v}_help_NA`], row[`${v}_find_TP_web`], row[`${v}_find_TP_store`], row[`${v}_buy_NOTE`], row[`${v}_MEAN`], row[`${v}_LOW`], row[`${v}_HIGH`]],
    [2, -2, 1, 1, 0, "The payment page failed twice.", 0.25, "buy", "find"]);
  ok("the data file has a score per stage, a flag per touchpoint, the comment, the mean (0.25) and the lowest and highest stage");

  /* keyboard only */
  await pv.focus(score("use", 1));
  await pv.keyboard.press("Enter");
  await pv.waitForTimeout(150);
  a = await h.answerOf(pv, jq.id);
  assert.equal(a.use.s, 1);
  assert.equal(await pv.getAttribute(score("use", 1), "aria-checked"), "true");
  assert.equal(await pv.getAttribute(score("use", 1), "aria-label"), "Somewhat positive");
  ok("a score can be given from the keyboard; each button is named in words (“Somewhat positive”) and says when it is chosen");
  await pv.close();

  const { ctx, pv: ph } = await phoneOf(jq.id);
  await ph.waitForSelector(`${Q} [data-testid="rs-journey"]`);
  const b = await (await ph.$(score("find", -2))).boundingBox();
  const cards = await Promise.all((await ph.$$(`${Q} [data-testid="rs-journey-stage"]`)).map((e) => e.boundingBox()));
  assert.ok(b.height >= 44, `a score button is ${b.height}px tall`);
  assert.ok(cards.every((c) => c.x >= 0 && c.x + c.width <= 390), "a stage overflows a phone-width screen");
  assert.ok(cards[1].y > cards[0].y + cards[0].height - 1, "on a phone the stages stack");
  await ph.tap(score("find", -1));
  await ph.waitForTimeout(150);
  assert.equal((await h.answerOf(ph, jq.id)).find.s, -1);
  await shot(ph, "p3-journey-phone");
  ok("on a 390-pixel touch screen the stages stack, nothing overflows and the score buttons are 44px tall");
  await ph.close(); await ctx.close();
}

/* ============================================================ prototype test */
const HAVE_FFMPEG = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
let PROTO_SCREENS = null;
if (!HAVE_FFMPEG) { notRun.push("prototype test in the browser (no ffmpeg to make the screen pictures)"); console.log("\nPROTOTYPE TEST — NOT RUN: ffmpeg is not installed"); }
else {
  console.log("\nPROTOTYPE TEST — set up in the Studio");
  const dir = mkdtempSync(join(tmpdir(), "p3-"));
  /* four 400×600 "screens": a coloured page with boxes where its buttons are */
  const png = (name, bg, boxes) => {
    const f = join(dir, `${name}.png`);
    const draw = boxes.map(([x, y, w, hh, c]) => `drawbox=x=${x * 4}:y=${y * 6}:w=${w * 4}:h=${hh * 6}:color=${c}:t=fill`).join(",");
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", `color=c=${bg}:s=400x600`, "-frames:v", "1", ...(draw ? ["-vf", draw] : []), f], { stdio: "ignore" });
    assert.ok(existsSync(f)); return readFileSync(f);
  };
  const PICS = {
    home: png("home", "white", [[10, 10, 30, 10, "0x2563eb"], [60, 10, 30, 10, "0x64748b"], [10, 30, 80, 40, "0xe2e8f0"]]),
    basket: png("basket", "white", [[10, 10, 80, 50, "0xe2e8f0"], [50, 80, 40, 12, "0x16a34a"], [5, 2, 15, 6, "0x64748b"]]),
    help: png("help", "0xf8fafc", [[5, 2, 15, 6, "0x64748b"], [10, 20, 80, 60, "0xe2e8f0"]]),
    paid: png("paid", "0xdcfce7", [[30, 30, 40, 20, "0x16a34a"]]),
  };
  const routes = async (target) => target.route("https://cdn.test/**", (r) => { const k = new URL(r.request().url()).pathname.replace(/^\/|\.png$/g, ""); return PICS[k] ? r.fulfill({ status: 200, contentType: "image/png", body: PICS[k] }) : r.fulfill({ status: 404, body: "" }); });
  await routes(page.context());

  const pq = await h.createFromPicker("experimental", "experimental.prototype_test");
  assert.equal(pq.type, "prototype_test"); assert.equal(pq.settings.screens.length, 2);
  await h.goTab("Questions");
  await page.click(`[data-qid="${pq.id}"]`);
  await page.waitForSelector('[data-testid="proto-settings"]');
  assert.match(await page.textContent('[data-testid="proto-problems"]'), /Screen 1, Screen 2 have no picture/);
  assert.match(await page.textContent('[data-testid="proto-canvas-why"]'), /Give this screen a picture/);
  ok("the library offers Prototype Test; a new one has two screens and says what is still missing (their pictures)");

  /* the Studio's own controls: a picture, a third screen, a link drawn on the picture */
  await page.fill('[data-testid="proto-image-s1"]', "https://cdn.test/home.png");
  await page.fill('[data-testid="proto-image-s2"]', "https://cdn.test/paid.png");
  await page.click('[data-testid="proto-add-screen"]');
  await page.waitForSelector('[data-testid="proto-screen"][data-code="S3"]');
  await page.fill('[data-testid="proto-image-S3"]', "https://cdn.test/basket.png");
  await page.fill('[data-testid="proto-screen"][data-code="S3"] [data-testid="proto-screen-name"]', "Basket");
  await page.click('[data-testid="proto-screen"][data-code="s1"] [data-testid="proto-edit-links"]');
  await page.waitForSelector('[data-testid="proto-canvas"] img');
  await page.waitForFunction(() => { const i = document.querySelector('[data-testid="proto-canvas"] img'); return i && i.complete && i.naturalWidth > 0; });
  await page.locator('[data-testid="proto-canvas"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const cv = await (await page.$('[data-testid="proto-canvas"]')).boundingBox();
  const at = (x, y) => [cv.x + (cv.width * x) / 100, cv.y + (cv.height * y) / 100];
  await page.mouse.move(...at(10, 10)); await page.mouse.down(); await page.mouse.move(...at(25, 15), { steps: 4 }); await page.mouse.move(...at(40, 20), { steps: 4 }); await page.mouse.up();
  await page.waitForSelector('[data-testid="proto-link-row"]');
  await page.selectOption('[data-testid="proto-link-to"]', "S3");
  await page.waitForTimeout(200);
  await shot(page, "p3-proto-link-drawn");
  let def = await h.readDef();
  let P = def.questions.find((x) => x.id === pq.id);
  const drawn = P.settings.screens[0].links[0];
  assert.equal(drawn.to, "S3");
  assert.ok(Math.abs(drawn.x - 10) < 1.5 && Math.abs(drawn.y - 10) < 1.5 && Math.abs(drawn.w - 30) < 1.5 && Math.abs(drawn.h - 10) < 1.5, JSON.stringify(drawn));
  await h.goTab("Questions");
  await page.click(`[data-qid="${pq.id}"]`);
  await page.waitForSelector('[data-testid="proto-settings"]');
  assert.match(await page.textContent('[data-testid="proto-problems"]'), /no goal screen can be reached from the start/);
  await shot(page, "p3-proto-studio");
  ok(`a picture per screen, a third screen, and a link drawn by dragging on the picture (${drawn.x},${drawn.y} ${drawn.w}×${drawn.h} → Basket); the Studio says the goal cannot be reached yet`);

  PROTO_SCREENS = [
    { code: "home", name: "Home", imageUrl: "https://cdn.test/home.png", links: [{ x: 10, y: 10, w: 30, h: 10, to: "basket" }, { x: 60, y: 10, w: 30, h: 10, to: "help" }] },
    { code: "basket", name: "Basket", imageUrl: "https://cdn.test/basket.png", links: [{ x: 50, y: 80, w: 40, h: 12, to: "paid" }, { x: 5, y: 2, w: 15, h: 6, to: "home" }] },
    { code: "help", name: "Help", imageUrl: "https://cdn.test/help.png", links: [{ x: 5, y: 2, w: 15, h: 6, to: "home" }] },
    { code: "paid", name: "Order placed", imageUrl: "https://cdn.test/paid.png", links: [] },
  ];
  await h.setQuestion(pq.id, (x) => { x.settings.screens = PROTO_SCREENS; x.settings.protoGoals = ["paid"]; delete x.settings.protoStart; x.required = true; x.text = "Using this design, place an order."; });
  await h.goTab("Questions");
  await page.click(`[data-qid="${pq.id}"]`);
  await page.waitForSelector('[data-testid="proto-summary"]');
  assert.match(await page.textContent('[data-testid="proto-summary"]'), /shortest way to a goal is 2 clicks/);
  assert.equal(await page.$('[data-testid="proto-problems"]'), null, "a complete prototype has no problems listed");
  ok("with four screens and a goal, the Studio states the shortest way (2 clicks) and lists no problems");

  console.log("\nPROTOTYPE TEST — the respondent");
  const Q = `[data-qid="${pq.id}"]`;
  const open = async () => {
    const ctx = await h.browser.newContext({ viewport: { width: 1100, height: 900 } });
    await routes(ctx);
    const d = await h.readDef();
    d.flow = [{ type: "page", id: "p1", questionIds: [pq.id] }, { type: "end", id: "e1", status: "complete" }];
    const pv = await openPreview(ctx, RUNTIME, { definition: d });
    pv.on("pageerror", (e) => errors.push(String(e)));
    await pv.waitForSelector(`${Q} [data-testid="rs-proto"]`);
    await pv.waitForFunction((q) => { const i = document.querySelector(`${q} .rs-proto-img`); return i && i.complete && i.naturalWidth > 0; }, Q);
    return { ctx, pv };
  };
  const clickAt = async (pv, x, y) => { const b = await (await pv.$(`${Q} [data-testid="rs-proto-stage"]`)).boundingBox(); await pv.mouse.click(b.x + (b.width * x) / 100, b.y + (b.height * y) / 100); await pv.waitForTimeout(250); };
  const screenOf = (pv) => pv.getAttribute(`${Q} [data-testid="rs-proto"]`, "data-screen");

  let { ctx, pv } = await open();
  assert.equal(await screenOf(pv), "home");
  await h.next(pv);
  assert.match(await pv.textContent(Q), /Please try the task in the design/);
  await pv.waitForTimeout(1100);
  await clickAt(pv, 50, 50);
  assert.equal(await screenOf(pv), "home", "a click where no link is changes nothing");
  assert.match(await pv.textContent(`${Q} [data-testid="rs-proto-status"]`), /Nothing happens there/);
  assert.equal(await h.answerOf(pv, pq.id), undefined, "an attempt in progress is not an answer");
  await clickAt(pv, 75, 15);
  assert.equal(await screenOf(pv), "help");
  await clickAt(pv, 12, 5);
  assert.equal(await screenOf(pv), "home");
  await clickAt(pv, 25, 15);
  assert.equal(await screenOf(pv), "basket");
  await shot(pv, "p3-proto-basket");
  await clickAt(pv, 70, 86);
  assert.equal(await screenOf(pv), "paid");
  let a = await h.answerOf(pv, pq.id);
  assert.deepEqual(a.path, ["home", "help", "home", "basket", "paid"]);
  assert.equal(a.done, true); assert.equal(a.clicks.length, 5); assert.equal(a.clicks[0].to, undefined);
  assert.ok(Math.abs(a.clicks[0].x - 50) < 1 && Math.abs(a.clicks[0].y - 50) < 1, JSON.stringify(a.clicks[0]));
  assert.ok(a.t >= 1 && a.t < 60, `the time taken is ${a.t}s`);
  assert.match(await pv.textContent(`${Q} [data-testid="rs-proto-status"]`), /this task is finished/);
  assert.equal(await pv.$(`${Q} [data-testid="rs-proto-done"]`), null, "a finished task cannot be run again");
  await clickAt(pv, 50, 50);
  assert.equal((await h.answerOf(pv, pq.id)).clicks.length, 5, "clicks after the end are not recorded");
  await shot(pv, "p3-proto-finished");
  ok(`a misclick, a detour through Help, then Basket and the goal: 5 clicks recorded with their positions, the path in order and the time (${a.t}s); reaching the goal ends the task`);

  {
    const { row, v, q } = await rowOf(pq.id, a);
    assert.deepEqual([row[`${v}_OUTCOME`], row[`${v}_SUCCESS`], row[`${v}_DIRECT`], row[`${v}_LAST`], row[`${v}_FIRST`], row[`${v}_SCREENS`], row[`${v}_CLICKS`], row[`${v}_MISCLICKS`], row[`${v}_PATH`], row[`${v}_MISSES`]],
      ["indirect_success", 1, 0, "Order placed", "(misclick)", 5, 5, 1, "home help home basket paid", "home:1"]);
    assert.equal(protoResult(q, a, prototypeOf(q)).stale, false);
  }
  ok("that answer reaches the data file as an indirect success with one misclick on Home, whose first click was a misclick");
  await pv.close(); await ctx.close();

  /* keyboard: the links are buttons; then "I'm done" on a screen that is not the goal */
  ({ ctx, pv } = await open());
  await pv.focus(`${Q} [data-testid="rs-proto-link"][data-to="basket"]`);
  await pv.keyboard.press("Enter");
  await pv.waitForTimeout(250);
  assert.equal(await screenOf(pv), "basket");
  await pv.click(`${Q} [data-testid="rs-proto-done"]`);
  await pv.waitForTimeout(200);
  a = await h.answerOf(pv, pq.id);
  assert.deepEqual([a.path, a.done, a.clicks.length, a.clicks[0].to], [["home", "basket"], true, 1, "basket"]);
  assert.equal((await rowOf(pq.id, a)).row[`${(await rowOf(pq.id, a)).v}_OUTCOME`], "ended");
  ok("the links can be followed from the keyboard; “I'm done” on a screen that is not the goal is recorded as stopped elsewhere, not as success");
  await pv.close(); await ctx.close();

  ({ ctx, pv } = await open());
  await pv.click(`${Q} [data-testid="rs-proto-giveup"]`);
  await pv.waitForTimeout(200);
  a = await h.answerOf(pv, pq.id);
  assert.deepEqual([a.gaveUp, a.path, a.clicks], [true, ["home"], []]);
  assert.match(await pv.textContent(`${Q} [data-testid="rs-proto-status"]`), /You stopped this task/);
  ok("giving up is an answer of its own");
  await pv.close(); await ctx.close();

  {
    const { ctx: pc, pv: ph } = await phoneOf(pq.id, routes);
    await ph.waitForSelector(`${Q} [data-testid="rs-proto"]`);
    await ph.waitForFunction((q) => { const i = document.querySelector(`${q} .rs-proto-img`); return i && i.complete && i.naturalWidth > 0; }, Q);
    const st = await (await ph.$(`${Q} [data-testid="rs-proto-stage"]`)).boundingBox();
    assert.ok(st.x >= 0 && st.x + st.width <= 390, `the screen is ${st.width}px wide at x ${st.x}`);
    await ph.touchscreen.tap(st.x + st.width * 0.25, st.y + st.height * 0.15);
    await ph.waitForTimeout(300);
    assert.equal(await ph.getAttribute(`${Q} [data-testid="rs-proto"]`, "data-screen"), "basket");
    await shot(ph, "p3-proto-phone");
    ok("on a 390-pixel touch screen the picture fits the width and a tap on a link follows it");
    await ph.close(); await pc.close();
  }
}

/* ============================================================ website task */
console.log("\nWEBSITE TASK");
{
  const wq = await h.createFromPicker("experimental", "experimental.site_task");
  assert.equal(wq.type, "site_task");
  await h.goTab("Questions");
  await page.click(`[data-qid="${wq.id}"]`);
  await page.waitForSelector('[data-testid="site-settings"]');
  assert.match(await page.textContent('[data-testid="site-problems"]'), /give the address of the website/);
  {
    /* before an address is set: nothing to open, and a required question is still answerable by giving up */
    const pe = await h.preview([wq.id], (d) => { d.questions.find((x) => x.id === wq.id).required = true; });
    await pe.waitForSelector(`[data-qid="${wq.id}"] [data-testid="rs-site-empty"]`);
    assert.equal(await pe.$(`[data-qid="${wq.id}"] [data-testid="rs-site-open"]`), null);
    await pe.click(`[data-qid="${wq.id}"] [data-testid="rs-site-giveup"]`);
    await pe.waitForTimeout(150);
    assert.equal((await h.answerOf(pe, wq.id)).outcome, "gave_up");
    await pe.close();
    await h.goTab("Questions");
    await page.click(`[data-qid="${wq.id}"]`);
    await page.waitForSelector('[data-testid="site-settings"]');
    ok("with no address yet the respondent sees there is nothing to open and can still answer “I couldn't do it”");
  }
  await page.fill('[data-testid="site-url"]', "http://shop.test/");
  await page.waitForSelector('[data-testid="site-url-bad"]');
  await page.fill('[data-testid="site-url"]', "https://shop.test/");
  await page.check('[data-testid="site-ask-url"]');
  await page.fill('[data-testid="site-success"]', "/order/confirmed");
  await page.waitForTimeout(200);
  assert.match(await page.textContent('[data-testid="site-limits"]'), /cannot see what happens on another website/);
  const W = (await h.readDef()).questions.find((x) => x.id === wq.id);
  assert.deepEqual([W.settings.siteUrl, W.settings.siteAskUrl, W.settings.siteSuccess], ["https://shop.test/", true, "/order/confirmed"]);
  await shot(page, "p3-site-studio");
  await h.setQuestion(wq.id, (x) => { x.required = true; });
  ok("the Studio takes the site's address (https only), the address check, and says in the panel what a survey cannot see on another site");

  const Q = `[data-qid="${wq.id}"]`;
  const ctx = await h.browser.newContext({ viewport: { width: 1000, height: 800 } });
  await ctx.route("https://shop.test/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>Shop</title><h1>The shop</h1>" }));
  const d = await h.readDef();
  d.flow = [{ type: "page", id: "p1", questionIds: [wq.id] }, { type: "end", id: "e1", status: "complete" }];
  const pv = await openPreview(ctx, RUNTIME, { definition: d });
  pv.on("pageerror", (e) => errors.push(String(e)));
  await pv.waitForSelector(`${Q} [data-testid="rs-site"]`);
  assert.ok(await pv.isDisabled(`${Q} [data-testid="rs-site-done"]`), "“I finished” waits for the site to be opened");
  assert.equal(await pv.getAttribute(`${Q} [data-testid="rs-site-open"]`, "rel"), "noopener noreferrer");
  await h.next(pv);
  assert.match(await pv.textContent(Q), /Please try the task, then say whether you finished it/);
  const [site] = await Promise.all([ctx.waitForEvent("page"), pv.click(`${Q} [data-testid="rs-site-open"]`)]);
  await site.waitForLoadState();
  assert.equal(await site.title(), "Shop");
  assert.equal(await site.evaluate(() => window.opener), null, "the site gets no handle on the survey tab");
  /* an automated browser does not put the first tab in the background, so the survey tab is told it was hidden for 1.6 seconds */
  await pv.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
  await sleep(1600);
  await pv.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); document.dispatchEvent(new Event("visibilitychange")); });
  await site.close();
  await pv.bringToFront();
  await pv.click(`${Q} [data-testid="rs-site-done"]`);
  await pv.waitForSelector(`${Q} [data-testid="rs-site-url"]`);
  await h.next(pv);
  assert.match(await pv.textContent(Q), /Please paste the address of the page you ended on/);
  await pv.fill(`${Q} [data-testid="rs-site-url"]`, "https://shop.test/order/confirmed?id=7");
  await pv.waitForTimeout(200);
  const a = await h.answerOf(pv, wq.id);
  assert.deepEqual([a.opened, a.outcome, a.url], [1, "done", "https://shop.test/order/confirmed?id=7"]);
  assert.ok(a.away >= 1.5 && a.away < 30, `time away is ${a.away}s`);
  await shot(pv, "p3-site-answered");
  const { row, v } = await rowOf(wq.id, a);
  assert.deepEqual([row[`${v}_OUTCOME`], row[`${v}_DONE`], row[`${v}_OPENED`], row[`${v}_URL_OK`]], ["done", 1, 1, 1]);
  ok(`the site opens in its own tab with no handle on the survey; “finished” then needs the pasted address; the answer holds 1 open, ${a.away}s away, and the address, which confirms the task`);
  await pv.click(`${Q} [data-testid="rs-site-giveup"]`);
  await pv.waitForTimeout(150);
  assert.equal((await h.answerOf(pv, wq.id)).outcome, "gave_up");
  ok("“I couldn't do it” replaces the earlier answer");
  await pv.close(); await ctx.close();
}

/* ============================================================ screen recording */
console.log("\nSCREEN RECORDING");
{
  const rq = await h.createFromPicker("media", "media.screen_recording");
  assert.equal(rq.type, "upload"); assert.equal(rq.settings.recordSource, "screen");
  await h.goTab("Questions");
  await page.click(`[data-qid="${rq.id}"]`);
  await page.waitForSelector('[data-testid="vrec-screen-note"]');
  assert.match(await page.textContent('[data-testid="vrec-screen-note"]'), /Phones and tablets cannot share their screen/);
  ok("the library offers Screen Recording under Media; its settings say what it records and that phones are offered an upload");
  const sdef = await h.readDef();
  sdef.flow = [{ type: "page", id: "p1", questionIds: [rq.id] }, { type: "end", id: "e1", status: "complete" }];
  const launch = async () => { const r = await fetch(`${RUNTIME}/api/session/sandbox`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "launch", definition: sdef }) }); const j = await r.json(); assert.ok(j.url, JSON.stringify(j)); return j.url; };
  const Q = `[data-qid="${rq.id}"]`;
  const WATCH = () => {
    const made = (window.__recorders = []);
    const Orig = window.MediaRecorder;
    window.MediaRecorder = class extends Orig { constructor(stream, opts) { super(stream, opts); const rec = { kinds: stream.getTracks().map((t) => t.kind).sort(), labels: stream.getVideoTracks().map((t) => t.label), surface: stream.getVideoTracks()[0]?.getSettings?.().displaySurface ?? null, bytes: 0 }; made.push(rec); this.addEventListener("dataavailable", (e) => { rec.bytes += e.data.size; }); } };
    window.MediaRecorder.isTypeSupported = Orig.isTypeSupported.bind(Orig);
    window.__display = 0; window.__camera = 0;
    const md = navigator.mediaDevices;
    if (md?.getDisplayMedia) { const o = md.getDisplayMedia.bind(md); md.getDisplayMedia = (c) => { window.__display++; return o(c); }; }
    if (md?.getUserMedia) { const o = md.getUserMedia.bind(md); md.getUserMedia = (c) => { if (c?.video) window.__camera++; return o(c); }; }
  };
  /* a stand-in for the share picker, used only when Chromium will not pick a source by itself */
  const STANDIN = () => {
    navigator.mediaDevices.getDisplayMedia = async () => { window.__display = (window.__display ?? 0) + 1; window.__standin = true; const c = document.createElement("canvas"); c.width = 640; c.height = 360; const g = c.getContext("2d"); let k = 0; setInterval(() => { g.fillStyle = k++ % 2 ? "#2563eb" : "#16a34a"; g.fillRect(0, 0, 640, 360); }, 100); return c.captureStream(10); };
  };
  const attempt = async (standin) => {
    const b = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--auto-select-desktop-capture-source=Entire screen", "--auto-accept-this-tab-capture", "--enable-usermedia-screen-capturing"] });
    try {
      const ctx = await b.newContext({ viewport: { width: 1000, height: 760 } });
      await ctx.addInitScript(WATCH);
      if (standin) await ctx.addInitScript(STANDIN);
      await ctx.grantPermissions(["camera", "microphone"]).catch(() => {});
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => { if (!/ChunkLoadError|ResizeObserver/.test(String(e))) errors.push(e.message); });
      const url = await launch();
      for (let i = 0; ; i++) { try { await pg.goto(`${RUNTIME}${url}`, { waitUntil: "networkidle", timeout: 120000 }); break; } catch (e) { if (i >= 3) throw e; await sleep(5000); } }
      await pg.waitForSelector(Q, { timeout: 120000 });
      assert.ok(await pg.isDisabled(`${Q} [data-testid="vrec-camera"]`), "sharing waits for the consent box");
      assert.match(await pg.textContent(`${Q} [data-testid="vrec-camera"]`), /Choose what to share/);
      assert.match(await pg.textContent(Q), /Upload a screen recording/);
      await pg.check(`${Q} [data-testid="vrec-consent-box"]`);
      await pg.click(`${Q} [data-testid="vrec-camera"]`);
      try { await pg.waitForFunction(() => { const v = document.querySelector('[data-testid="vrec-preview"]'); return !!v && v.srcObject && v.readyState >= 2; }, null, { timeout: 12000 }); }
      catch { return { shared: false, text: await pg.textContent(Q) }; }
      await pg.click(`${Q} [data-testid="vrec-record"]`);
      await sleep(2500);
      if (process.env.AX_SHOTS) await pg.screenshot({ path: `${process.env.AX_SHOTS}/p3-screen-recording.png` });
      await pg.click(`${Q} [data-testid="vrec-stop"]`);
      await pg.waitForSelector(`${Q} [data-testid="vrec-playback"]`, { timeout: 20000 });
      await sleep(500);
      return { shared: true, ...(await pg.evaluate((id) => ({ recorders: window.__recorders, display: window.__display, camera: window.__camera, standin: !!window.__standin, answer: window.__rescriptState?.answers?.[id] }), rq.id)) };
    } finally { await b.close(); }
  };
  let r = await attempt(false);
  let real = r.shared;
  if (!real) { console.log(`  note Chromium did not pick a screen by itself here (the page then says: “${(r.text.match(/Nothing was shared[^.]*\./) ?? r.text.match(/cannot record the screen[^.]*\./) ?? ["no message"])[0]}”); running against a stand-in stream`); r = await attempt(true); }
  assert.equal(r.shared, true, "no stream reached the recorder");
  const video = r.recorders.find((x) => x.kinds.includes("video"));
  assert.ok(video, JSON.stringify(r.recorders));
  assert.equal(r.display, 1, "the screen is asked for once"); assert.equal(r.camera, 0, "the camera is never asked for");
  assert.deepEqual(video.kinds, ["audio", "video"], "the screen's picture with the microphone's sound");
  assert.ok(video.bytes > 500, `the recording is ${video.bytes} bytes`);
  const f = Array.isArray(r.answer) ? r.answer[0] : r.answer;
  assert.match(f?.type ?? "", /^video\//);
  if (real) ok(`after consent the browser shares a screen (${video.surface ?? video.labels[0] ?? "a display source"}), not the camera; it is recorded with the microphone (${video.bytes} bytes) and saved as the answer (${f.type})`);
  else { ok(`after consent the recorder asks for the screen, never the camera; a stand-in stream is recorded with the microphone (${video.bytes} bytes) and saved as the answer (${f.type})`); notRun.push("screen recording against the browser's real share picker (this Chromium would not pick a source unattended; a stand-in stream was recorded instead)"); }

  /* a phone has no screen sharing: the respondent is told and offered the upload */
  const { ctx: pc, pv: ph } = await phoneOf(rq.id, async (c) => c.addInitScript(() => { try { delete MediaDevices.prototype.getDisplayMedia; } catch { /* already absent */ } }));
  await ph.waitForSelector(Q);
  await ph.check(`${Q} [data-testid="vrec-consent-box"]`);
  await ph.tap(`${Q} [data-testid="vrec-camera"]`);
  await ph.waitForTimeout(300);
  assert.match(await ph.textContent(Q), /cannot record the screen \(phones and tablets cannot share theirs\) — please upload a screen recording instead/);
  assert.ok(await ph.$(`${Q} [data-testid="vrec-upload"]`));
  assert.equal(await ph.$(`${Q} [data-testid="vrec-camera"]`), null);
  await shot(ph, "p3-screen-phone");
  ok("where the browser cannot share a screen, the respondent is told why and offered the upload");
  await ph.close(); await pc.close();
}
await h.close();

/* ============================================================ analysis */
console.log("\nANALYSIS — prototype test, journey map, website task");
{
  const SCREENS = PROTO_SCREENS ?? [
    { code: "home", name: "Home", imageUrl: "https://cdn.test/home.png", links: [{ x: 10, y: 10, w: 30, h: 10, to: "basket" }, { x: 60, y: 10, w: 30, h: 10, to: "help" }] },
    { code: "basket", name: "Basket", imageUrl: "https://cdn.test/basket.png", links: [{ x: 50, y: 80, w: 40, h: 12, to: "paid" }, { x: 5, y: 2, w: 15, h: 6, to: "home" }] },
    { code: "help", name: "Help", imageUrl: "https://cdn.test/help.png", links: [{ x: 5, y: 2, w: 15, h: 6, to: "home" }] },
    { code: "paid", name: "Order placed", imageUrl: "https://cdn.test/paid.png", links: [] },
  ];
  const adef = SurveyDefinition.parse({
    meta: { id: "s", code: "P3", title: "P3 study", version: "1.0" },
    questions: [
      { id: "p", code: "P", variableName: "P", type: "prototype_test", variant: "experimental.prototype_test", text: "Place an order", settings: { screens: SCREENS, protoGoals: ["paid"] } },
      { id: "j", code: "J", variableName: "J", type: "journey_map", variant: "experimental.journey_map", text: "Your order", rows: [{ code: "a", label: "Finding it" }, { code: "b", label: "Paying" }, { code: "c", label: "Delivery" }], options: [{ code: "web", label: "Website" }, { code: "app", label: "App" }] },
      { id: "w", code: "W", variableName: "W", type: "site_task", variant: "experimental.site_task", text: "Buy a ticket", settings: { siteUrl: "https://shop.test/", siteAskUrl: true, siteSuccess: "/done" } },
    ],
    flow: [{ type: "page", id: "p1", questionIds: ["p", "j", "w"] }, { type: "end", id: "e1", status: "complete" }],
  });
  const PH = prototypeOf(adef.questions[0]).hash;
  const hit = (s, to) => ({ s, x: 20, y: 15, to }), miss = (s) => ({ s, x: 95, y: 95 });
  const A = (path, clicks, t, end = { done: true }) => ({ h: PH, path, clicks, t, ...end });
  const direct = (t) => A(["home", "basket", "paid"], [hit("home", "basket"), hit("basket", "paid")], t);
  const proto = [direct(5), direct(6), direct(7), direct(8),
    A(["home", "help", "home", "basket", "paid"], [hit("home", "help"), hit("help", "home"), hit("home", "basket"), hit("basket", "paid")], 20),
    A(["home", "basket", "paid"], [miss("home"), miss("home"), hit("home", "basket"), hit("basket", "paid")], 15),
    A(["home", "basket"], [hit("home", "basket")], 9), A(["home", "help"], [hit("home", "help"), miss("help")], 12),
    A(["home"], [miss("home"), miss("home"), miss("home")], 30, { gaveUp: true }), A(["home"], [], 2, { gaveUp: true })];
  const journey = [{ a: { s: 2, tp: ["web"] }, b: { s: -2, note: "The card was refused." }, c: { s: 1 } }, { a: { s: 1, tp: ["web", "app"] }, b: { s: -1, note: "Slow." }, c: { s: 2 } }, { a: { s: 2 }, b: { s: 0 }, c: { na: true } }, { a: { s: 0 }, b: { s: -2, note: "It asked twice." }, c: { s: 2 } }];
  const site = [{ opened: 1, away: 40, outcome: "done", url: "https://shop.test/order/DONE" }, { opened: 2, away: 60, outcome: "done", url: "https://shop.test/cart" }, { opened: 1, away: 50, outcome: "done" }, { opened: 1, away: 20, outcome: "gave_up" }, { opened: 0, away: 0, outcome: "gave_up" }];
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, session_id: `s${i}`, respondent_code: `R${i}`, status: "complete", is_test: false, started_at: "2026-12-01T10:00:00Z", completed_at: "2026-12-01T10:05:00Z",
    answers: { ...(proto[i] ? { p: proto[i] } : {}), ...(journey[i] ? { j: journey[i] } : {}), ...(site[i] ? { w: site[i] } : {}) }, calculated: {}, embedded: {}, flags: [] }));
  const fake = makeFakeAnalytics({ def: adef, rows, survey: SURVEY });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
  await ctx.addCookies([{ name: "rescript_session", value: "fake", url: STUDIO }]);
  const ap = await ctx.newPage();
  const aerr = [];
  ap.on("pageerror", (e) => aerr.push(e.message));
  await fake.attach(ap);
  const text = (sel) => ap.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim());
  await ap.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" });
  await ap.waitForSelector('[data-testid="ax-workspace"]');
  const open = async (kind, name) => {
    await axTab(ap, "home"); await ap.click('[data-testid="ax-quick-analysis"]');
    await ap.waitForSelector('[data-testid="ax-builder"]');
    await ap.click(`[data-testid="ax-kind-${kind}"]`); await ap.fill('[data-testid="ax-name"]', name);
    await ap.click('[data-testid="ax-step-1"]');
  };
  const run = async () => { await ap.click('[data-testid="ax-run"]'); await ap.waitForSelector('[data-testid="ax-result"]'); };
  const tab = async (label) => { await ap.click(`[data-testid="ax-result"] .ax-tab:has-text("${label}")`); await ap.waitForTimeout(150); };
  const save = async () => { await ap.click('[data-testid="ax-save"]'); await ap.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")'); };

  await open("prototype_test", "Order task");
  await ap.click('.ax-var:has-text("P · ") input');
  await run();
  if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/p3-ax-proto-chart.png` });
  await tab("Tables");
  let t = await text('[data-testid="ax-result"]');
  assert.match(t, /Success — reached a goal screen\s*6\s*60(\.0)?%\s*31\.3%\s*83\.2%\s*7\.5/);
  assert.match(t, /Direct success\s*4\s*40/); assert.match(t, /Stopped elsewhere\s*2\s*20/); assert.match(t, /Gave up\s*2\s*20/);
  assert.match(t, /Share of all clicks that were misclicks \(%\)\s*27\.3/);
  assert.match(t, /Home\s*Start\s*100(\.0)?%\s*20(\.0)?%\s*2\s*5/);
  assert.match(t, /Home → Basket → Order placed\s*Direct success\s*4/);
  if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/p3-ax-proto.png`, fullPage: true });
  await tab("Insights");
  assert.match(await text('[data-testid="ax-result"]'), /Most misclicks were on “Home” \(5 of 6\)/);
  ok("Prototype test analysis: 60% success with its interval (31.3–83.2), the four outcomes, 27.3% of clicks missing, misclicks by screen and the common paths");

  await save();
  await open("journey_map", "Order journey");
  await ap.click('.ax-var:has-text("J · ") input');
  await run();
  await ap.waitForSelector('[data-testid="ax-chart"]');
  const chartType = await ap.getAttribute('[data-testid="ax-chart"]', "data-chart-type");
  if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/p3-ax-journey-chart.png` });
  await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Paying\s*4\s*[-−]1\.25/);
  assert.match(t, /Delivery\s*3\s*1\.67/);
  assert.match(t, /What was written at stages scored negative/); assert.match(t, /Very negative\s*The card was refused\./);
  assert.match(t, /Touchpoints used at each stage/);
  if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/p3-ax-journey.png`, fullPage: true });
  await tab("Insights");
  assert.match(await text('[data-testid="ax-result"]'), /low point of the journey is “Paying”/);
  ok(`Journey map analysis: the mean per stage drawn as a ${chartType} chart, “Paying” named as the low point (−1.25), touchpoints by stage and the comments at negative stages`);

  await save();
  await open("site_task", "Ticket task");
  await ap.click('.ax-var:has-text("W · ") input');
  await run();
  await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Said they finished the task\s*3\s*60(\.0)?%\s*50/);
  assert.match(t, /and the address they pasted confirms it\s*1\s*20/);
  assert.match(t, /where the survey cannot see/);
  await tab("Insights");
  assert.match(await text('[data-testid="ax-result"]'), /this is self-reported/);
  if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/p3-ax-site.png`, fullPage: true });
  ok("Website task analysis: 60% said they finished, the pasted address confirms 20%, and the result says in words that it is self-reported");
  assert.deepEqual(aerr, [], aerr.join(" | "));
  await browser.close();
}

assert.deepEqual(errors, [], errors.join(" | "));
ok("no page errors anywhere");
console.log(`\np3-test: ${n} passed${notRun.length ? `; NOT RUN: ${notRun.join("; ")}` : ""}`);
