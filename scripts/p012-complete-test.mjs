/**
 * P0 / P1 / P2 — THE COMPLETION ROUND, in the browser (December 2026).
 *
 *   Tree builder    built row by row in Studio; the same tree in Architect, in the Grid's cell, and from an action
 *   Tree test       a translated tree answered and read against the tree as written
 *   Dial            the clip's length read from the file; the warning on a clip that cannot be recorded
 *   Q-sort          nine piles in one row, in order; stacked on a phone
 *   Areas           an oval area of interest
 *   Click time      counted from the image having loaded
 *   Own upload      a picture the respondent uploaded, marked up at the next question
 *   Highlighter     Japanese and Arabic passages: the word clicked is the word stored
 *   Analysis        several tree tasks, the dial by group, Q-method, a merged card sort, MANOVA with Box's M
 *
 * Needs Studio on :3000 and the respondent app on :3001.   node scripts/p012-complete-test.mjs
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { openPreview } from "./lib/preview.mjs";
import { switchMode } from "./lib/nav.mjs";
import { makeFakeAnalytics } from "./lib/fakeAnalytics.mjs";
import { axTab } from "./lib/axNav.mjs";
import { chromium } from "./lib/playwright.mjs";
import { parseTree, treeLabelPath, treeResult, localizeDefinition, treeOf, passageTokens, markText, applySurveyActions, coerceSurveyActions } from "../packages/engine/dist/index.js";
import { SurveyDefinition } from "../packages/schema/dist/index.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const SURVEY = "22222222-2222-4222-8222-222222222222";
const IMG = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MDAiIGhlaWdodD0iMjAwIj48cmVjdCB3aWR0aD0iNDAwIiBoZWlnaHQ9IjIwMCIgZmlsbD0iI2RiZWFmZSIvPjwvc3ZnPg==";
const h = await openHarness();
const { page } = h;
let n = 0;
const notRun = [];
const ok = (m) => { n++; console.log(`  ok   ${m}`); };
const errors = [];
const shot = async (p, name) => { if (process.env.AX_SHOTS) await p.screenshot({ path: `${process.env.AX_SHOTS}/${name}.png` }); };
const settingsOf = async (id) => (await h.readDef()).questions.find((x) => x.id === id).settings;
const openCard = async (id) => { await h.goTab("Questions"); await page.click(`[data-qid="${id}"]`); };
const labels = async () => page.$$eval('[data-testid="tree-builder"] [data-testid="tree-row"]', (els) => els.map((e) => `${"  ".repeat(Number(e.getAttribute("aria-level")) - 1)}${e.querySelector("input[data-node]").value}`).join("\n"));

/* ============================================================ the tree builder, in Studio */
console.log("\nTREE BUILDER — Studio");
const tq = await h.createFromPicker("experimental", "experimental.tree_test");
await h.setQuestion(tq.id, (x) => { x.settings.tree = "Shop\n  Shoes\nHelp\n  Returns"; x.settings.treeTargets = ["2.1"]; x.code = "T1"; x.variableName = "T1"; });
await openCard(tq.id);
await page.waitForSelector('[data-testid="tree-builder"][data-mode="build"]');
assert.equal(await labels(), "Shop\n  Shoes\nHelp\n  Returns");
assert.equal(await page.isChecked('[data-testid="tree-target-2.1"]'), true);
assert.match(await page.textContent('[data-testid="tree-stats"]'), /4 items, 2 at the top level, 1 right destination/);
ok("the tree is shown as rows — a label, a tick for a right destination and the moves — with its counts");

/* add an item ABOVE the destination: the tick stays on Returns, which is now 3.1 */
await page.click('[data-testid="tree-label-1"]');
await page.keyboard.press("End"); await page.keyboard.press("Enter");
await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "2");
await page.keyboard.type("Offers");
await page.waitForTimeout(150);
let st = await settingsOf(tq.id);
assert.equal(st.tree, "Shop\n  Shoes\nOffers\nHelp\n  Returns");
assert.deepEqual(st.treeTargets, ["3.1"]);
ok("Enter in a label adds an item below it and puts the cursor there; the ticked destination moved with its item (2.1 → 3.1)");

await openCard(tq.id);
await page.waitForSelector('[data-testid="tree-builder"]');
await page.click('[data-testid="tree-child-2"]');                    // inside Offers
await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "2.1");
await page.keyboard.type("This week");
await page.keyboard.press("Enter");                                   // a sibling below it
await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "2.2");
await page.keyboard.type("Clearance");
await page.keyboard.press("Shift+Tab");                               // out a level: a top-level item after Offers
await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "3");
await page.keyboard.press("Tab");                                     // back inside Offers
await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "2.2");
await page.keyboard.press("Alt+ArrowUp");                             // above "This week"
await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "2.1");
await page.waitForTimeout(150);
st = await settingsOf(tq.id);
assert.equal(st.tree, "Shop\n  Shoes\nOffers\n  Clearance\n  This week\nHelp\n  Returns");
assert.deepEqual(st.treeTargets.map((id) => treeLabelPath(parseTree(st.tree), id)), ["Help > Returns"]);
ok("add inside, add below, Shift+Tab out, Tab in and Alt+↑ all work from the keyboard, and the destination is still Help > Returns");

await openCard(tq.id);
await page.waitForSelector('[data-testid="tree-builder"]');
await page.click('[data-testid="tree-up-1"]');
assert.match(await page.textContent('[data-testid="tree-note"]'), /already the first item/);
await page.click('[data-testid="tree-target-2.1"]');                  // Clearance is right too
await page.click('[data-testid="tree-remove-1"]');                    // Shop, with Shoes inside it
await page.waitForTimeout(150);
st = await settingsOf(tq.id);
assert.equal(st.tree, "Offers\n  Clearance\n  This week\nHelp\n  Returns");
assert.deepEqual(st.treeTargets.map((id) => treeLabelPath(parseTree(st.tree), id)).sort(), ["Help > Returns", "Offers > Clearance"]);
ok("a move that cannot be made says why; removing an item removes what is inside it; two destinations are kept on their items");

await openCard(tq.id);
await page.waitForSelector('[data-testid="tree-builder"]');
await page.click('[data-testid="tree-mode-text"]');
await page.waitForSelector('[data-testid="tree-text"]');
assert.equal(await page.inputValue('[data-testid="tree-text"]'), "Offers\n  Clearance\n  This week\nHelp\n  Returns");
await page.fill('[data-testid="tree-text"]', "Home\nOffers\n  Clearance\n  This week\nHelp\n  Refunds");
await page.waitForTimeout(150);
assert.match(await page.textContent('[data-testid="tree-note"]'), /No longer a right destination \(renamed or removed\): Help > Returns/);
st = await settingsOf(tq.id);
assert.deepEqual(st.treeTargets, ["2.1"], "Offers > Clearance kept its tick (now 2.1); the renamed Returns lost its");
await openCard(tq.id);
await page.waitForSelector('[data-testid="tree-builder"]');
await page.click('[data-testid="tree-mode-text"]');
await page.fill('[data-testid="tree-text"]', "Home\nOffers\n  Clearance\n  This week\nHelp\n  Returns");
await page.click('[data-testid="tree-mode-build"]');
await page.click('[data-testid="tree-target-3.1"]');
await page.waitForTimeout(150);
await shot(page, "c-tree-builder");
ok("the same tree can be typed as text: a line added above keeps the ticks on their labels, and a renamed destination is named as lost");

/* ============================================================ the same tree in Architect and in the Grid */
console.log("\nTREE BUILDER — Architect and Grid");
await switchMode(page, "architect");
await page.waitForSelector('[data-testid="architect-view"]');
await page.click(`[data-testid="map-row"][data-key="question:${tq.id}"]`);
await page.waitForSelector('[data-testid="architect-view"] [data-testid="tree-builder"]');
assert.equal(await labels(), "Home\nOffers\n  Clearance\n  This week\nHelp\n  Returns");
await page.click('[data-testid="architect-view"] [data-testid="tree-child-3"]');
await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "3.2");
await page.keyboard.type("Contact us");
await page.waitForTimeout(200);
ok("Architect opens the same question editor: the tree builder is there with the tree built in Studio, and an item added there is typed in place");

await switchMode(page, "grid");
await page.waitForSelector('[data-testid="grid-view"]');
const cellSel = '[data-testid="grid-row"][data-code="T1"] .sg-cell[data-col="options"]';
assert.match(await page.textContent(cellSel), /Tree · 7 items · 2 right destinations/);
await page.dblclick(cellSel);
await page.waitForSelector('[data-testid="grid-tree-editor"] [data-testid="tree-builder"]');
assert.match(await labels(), /Help\n {2}Returns\n {2}Contact us$/);
await page.click('[data-testid="grid-tree-editor"] [data-testid="tree-add-root"]');
await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "4");
await page.keyboard.type("About us");
await shot(page, "c-tree-grid");
await page.click('[data-testid="grid-tree-done"]');
await page.waitForTimeout(200);
assert.match(await page.textContent(cellSel), /Tree · 8 items · 2 right destinations/);
await switchMode(page, "studio");
st = await settingsOf(tq.id);
assert.equal(st.tree, "Home\nOffers\n  Clearance\n  This week\nHelp\n  Returns\n  Contact us\nAbout us");
ok("the Grid's Options cell reads “Tree · 7 items · 2 right destinations” and opens the tree builder; Done writes the tree, and Studio shows it");

/* ============================================================ the same tree from an action (Intelligent Mode's path) */
console.log("\nTREE BUILDER — by action, then in Studio");
{
  let d = SurveyDefinition.parse(await h.readDef());
  const c = coerceSurveyActions([{ op: "update_question", target: "T1", settings: { tree: ["Home", "Offers", ["Clearance", "This week"], "Help", ["Delivery", "Returns", "Contact us"], "About us"], treeTargets: ["Help > Returns"], treeGiveUp: "I'd ask someone" } }]);
  assert.deepEqual(c.rejected, []);
  const r = applySurveyActions(d, c.actions);
  assert.ok(r.results[0].ok, JSON.stringify(r.results[0]));
  await h.loadDef(r.def);
  await openCard(tq.id);
  await page.waitForSelector('[data-testid="tree-builder"]');
  assert.equal(await labels(), "Home\nOffers\n  Clearance\n  This week\nHelp\n  Delivery\n  Returns\n  Contact us\nAbout us");
  assert.equal(await page.isChecked('[data-testid="tree-target-3.2"]'), true);
  assert.equal(await page.inputValue('[data-testid="tree-giveup-label"]'), "I'd ask someone");
  ok("an action that gives the tree as a nested list and the destination as “Help > Returns” produces the tree the builder shows, ticked on Returns");
}

/* ============================================================ the same method from the Builder's Study design library */
console.log("\nTREE TEST — from Study design");
{
  const before = (await h.readDef()).questions.length;
  await h.goTab("Study design");
  await page.waitForSelector('[data-testid="sd-method"] [data-testid="method-tree_test"]');
  for (const id of ["q_sort", "sentence_completion", "word_association"]) assert.ok(await page.$(`[data-testid="sd-method"] [data-testid="method-${id}"]`), `${id} is not in the method library`);
  await page.click('[data-testid="sd-method"] [data-testid="method-tree_test"]');
  await page.fill('[data-testid="sd-in-items"]', "Shop > Clothing\nShop > Shoes\nHelp > Delivery\nHelp > Returns\nAbout us");
  await page.fill('[data-testid="sd-in-product"]', "how to send an item back");
  await page.fill('[data-testid="sd-in-brands"]', "Help > Returns");
  await page.click('[data-testid="sd-preview"]');
  await page.waitForSelector('[data-testid="sd-result"]', { timeout: 30000 });
  assert.equal(await page.getAttribute('[data-testid="sd-result"]', "data-ok"), "1", await page.textContent('[data-testid="sd-result"]'));
  await page.click('[data-testid="sd-add"]');
  await page.waitForSelector('[data-testid="sd-added"]');
  const d = await h.readDef();
  assert.equal(d.questions.length, before + 1);
  const made = d.questions[d.questions.length - 1];
  assert.equal(made.type, "tree_test"); assert.equal(made.text, "Where would you look to find how to send an item back?");
  assert.equal(made.settings.tree, "Shop\n  Clothing\n  Shoes\nHelp\n  Delivery\n  Returns\nAbout us");
  assert.deepEqual(made.settings.treeTargets.map((id) => treeLabelPath(parseTree(made.settings.tree), id)), ["Help > Returns"]);
  await openCard(made.id);
  await page.waitForSelector('[data-testid="tree-builder"]');
  assert.equal(await page.isChecked('[data-testid="tree-target-2.2"]'), true);
  ok("Study design lists Tree test, Q-sort, Sentence completion and Word association; a tree test built there from paths opens in the tree builder with Help > Returns ticked");
}

/* ============================================================ a translated tree, answered */
console.log("\nTREE TEST — in a second language");
{
  const d = await h.readDef();
  const T = d.questions.find((x) => x.id === tq.id);
  const tr = Object.fromEntries(Object.entries({ 1: "Inicio", 2: "Ofertas", "2.1": "Liquidación", "2.2": "Esta semana", 3: "Ayuda", "3.1": "Entrega", "3.2": "Devoluciones", "3.3": "Contacto", 4: "Quiénes somos" }).map(([id, text]) => [`q:${T.id}:tree:${id}`, { text, status: "approved" }]));
  tr[`q:${T.id}:treegiveup`] = { text: "Preguntaría a alguien", status: "approved" };
  const source = SurveyDefinition.parse({ ...d, flow: [{ type: "page", id: "p1", questionIds: [T.id] }, { type: "end", id: "e1", status: "complete" }], localization: { sourceLanguage: "en", languages: [{ code: "es", status: "live" }], translations: { es: tr } } });
  const es = localizeDefinition(source, "es");
  const pv = await openPreview(h.browser, RUNTIME, { definition: es });
  pv.on("pageerror", (e) => errors.push(String(e)));
  const Q = `[data-qid="${T.id}"]`;
  await pv.waitForSelector(`${Q} [data-testid="rs-tree"]`);
  assert.match(await pv.textContent(`${Q} [data-testid="rs-tree"]`), /Inicio.*Ofertas.*Ayuda.*Quiénes somos/s);
  assert.match(await pv.textContent(`${Q} [data-testid="rs-tree-giveup"]`), /Preguntaría a alguien/);
  await pv.click(`${Q} [data-testid="rs-tree-item"][data-id="3"]`);
  await pv.click(`${Q} [data-testid="rs-tree-item"][data-id="3.2"]`);
  assert.match(await pv.textContent(`${Q} [data-testid="rs-tree-item"][data-id="3.2"]`), /Devoluciones/);
  await pv.click(`${Q} [data-testid="rs-tree-here"]`);
  await pv.waitForTimeout(150);
  const a = await h.answerOf(pv, T.id);
  assert.equal(a.h, treeOf(source.questions[0]).hash, "the answer carries the hash of the tree as written");
  const r = treeResult(source.questions[0], a);
  assert.equal(r.stale, false); assert.equal(r.outcome, "direct_success");
  await shot(pv, "c-tree-es");
  await pv.close();
  ok("a respondent reads the menu and the give-up choice in Spanish; the answer is read against the tree as written — a direct success");
}

/* ============================================================ dial: the clip's length; a clip that cannot be recorded */
console.log("\nDIAL — the clip's length, and a clip that cannot be recorded");
{
  let clip = null;
  try {
    const dir = mkdtempSync(join(tmpdir(), "dial-")); const file = join(dir, "clip.webm");
    execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=6:size=160x90:rate=10", "-c:v", "libvpx", "-b:v", "60k", "-an", file], { stdio: "pipe" });
    if (existsSync(file)) clip = readFileSync(file);
  } catch { clip = null; }
  const vq = await h.createFromPicker("media", "media.video_timeline");
  await h.setQuestion(vq.id, (x) => { x.settings.timelineMode = "dial"; x.options = []; });
  if (!clip) { notRun.push("reading a clip's length from the file (no ffmpeg to make the test clip)"); console.log("  NOT RUN  no ffmpeg here"); }
  else {
    const CLIP = `${STUDIO}/__test/dial.webm`;
    await page.route("**/__test/dial.webm", (r) => r.fulfill({ status: 200, contentType: "video/webm", body: clip }));
    await openCard(vq.id);
    await page.waitForSelector('[data-testid="video-url-0"]');
    await page.fill('[data-testid="video-url-0"]', CLIP);
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="video-duration-0"]')?.value) > 5, null, { timeout: 15000 });
    const len = Number(await page.inputValue('[data-testid="video-duration-0"]'));
    assert.ok(len >= 5.8 && len <= 6.3, `the six-second clip was read as ${len}s`);
    assert.match(await page.textContent('[data-testid="video-length-note-0"]'), /0:06 — read from the file/);
    const stored = (await settingsOf(vq.id)).videos[0].duration;
    assert.equal(stored, len);
    ok(`the Studio reads a clip's length from the file (${len}s) and stores it on the question, where the analyses end the timeline`);
  }
  await openCard(vq.id);
  await page.waitForSelector('[data-testid="video-url-0"]');
  await page.fill('[data-testid="video-url-0"]', "https://www.youtube.com/watch?v=aaaaaaaaaaa");
  await page.waitForSelector('[data-testid="dial-embed-warn-0"]');
  assert.match(await page.textContent('[data-testid="dial-embed-warn-0"]'), /Dial mode cannot record on this clip/);
  assert.match(await page.textContent('[data-testid="video-length-note-0"]'), /cannot be read from another site/);
  assert.equal((await settingsOf(vq.id)).videos[0].duration, undefined, "the first clip's length was kept for a different clip");
  ok("a clip in another site's player is said to be unrecordable in dial mode, in the Studio, before fieldwork");
}

/* ============================================================ Q-sort: nine piles in one row */
console.log("\nQ-SORT — one row of piles");
{
  let d = SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "x" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });
  const c = coerceSurveyActions([{ op: "add_method_template", template: "q_sort", product: "working from home", statements: Array.from({ length: 25 }, (_, i) => `Statement number ${i + 1} about the topic`) }]);
  const r = applySurveyActions(d, c.actions);
  assert.ok(r.results[0].ok);
  const q = r.def.questions[0];
  const one = { ...r.def, flow: [{ type: "page", id: "p1", questionIds: [q.id] }, { type: "end", id: "e1", status: "complete" }] };
  let pv = await openPreview(h.browser, RUNTIME, { definition: one });
  pv.on("pageerror", (e) => errors.push(String(e)));
  await pv.waitForSelector('[data-testid="qsort-piles"]');
  const boxes = await pv.$$eval('[data-testid="qsort-piles"] .rs-dd-bucket', (els) => els.map((e) => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), left: Math.round(b.left), w: Math.round(b.width), code: e.getAttribute("data-code") }; }));
  assert.equal(boxes.length, 9);
  assert.equal(new Set(boxes.map((b) => b.top)).size, 1, `the nine piles are on ${new Set(boxes.map((b) => b.top)).size} rows`);
  assert.deepEqual(boxes.map((b) => b.code), ["-4", "-3", "-2", "-1", "0", "1", "2", "3", "4"]);
  assert.ok(boxes.every((b, i) => i === 0 || b.left > boxes[i - 1].left) && boxes.every((b) => b.w >= 118), JSON.stringify(boxes.map((b) => b.w)));
  assert.match(await pv.textContent('[data-testid="qsort-hint"]'), /exactly the number shown/);
  await shot(pv, "c-qsort-row");
  await pv.close();
  const phone = await h.browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  pv = await openPreview(phone, RUNTIME, { definition: one });
  await pv.waitForSelector('[data-testid="qsort-piles"]');
  const tops = await pv.$$eval('[data-testid="qsort-piles"] .rs-dd-bucket', (els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 9, "on a phone the piles stack");
  await pv.close(); await phone.close();
  ok("a nine-pile Q-sort keeps its piles in one row, −4 to +4, each at least 118px wide (it scrolls sideways when the page is narrower); on a phone they stack");
}

/* ============================================================ an oval area of interest */
console.log("\nAREAS OF INTEREST — an oval");
const hq = await h.createFromPicker("hotspot", "hotspot.click");
await h.setQuestion(hq.id, (x) => { x.settings.imageUrl = IMG; x.settings.maxSelections = 2; x.settings.areas = [{ code: "face", label: "Face", x: 20, y: 20, w: 40, h: 40 }]; });
await openCard(hq.id);
await page.waitForSelector('[data-testid="area-shape"]');
await page.selectOption('[data-testid="area-shape"]', "ellipse");
await page.waitForTimeout(150);
assert.equal((await settingsOf(hq.id)).areas[0].shape, "ellipse");
await openCard(hq.id);
await page.waitForSelector('[data-testid="area-box-face"]');
assert.equal(await page.$eval('[data-testid="area-box-face"]', (e) => getComputedStyle(e).borderTopLeftRadius), "50%");
ok("an area can be an oval: the Studio stores the shape and draws it round");

/* ============================================================ click time is counted from the image having loaded */
console.log("\nCLICK TIME — from the image having loaded");
{
  const SLOW = `${RUNTIME}/__test/slow.svg`;
  await h.setQuestion(hq.id, (x) => { x.settings.imageUrl = SLOW; });
  const d = await h.readDef();
  d.flow = [{ type: "page", id: "p1", questionIds: [hq.id] }, { type: "end", id: "e1", status: "complete" }];
  const svg = Buffer.from(IMG.split(",")[1], "base64");
  /* the picture arrives 2.5 seconds after it is asked for */
  const cx = await h.browser.newContext({ viewport: { width: 1200, height: 900 } });
  let asked = 0;
  await cx.route("**/__test/slow.svg", async (r) => { if (!asked) asked = Date.now(); await new Promise((res) => setTimeout(res, 2500)); await r.fulfill({ status: 200, contentType: "image/svg+xml", body: svg }); });
  const pv = await openPreview(cx, RUNTIME, { definition: d });
  pv.on("pageerror", (e) => errors.push(String(e)));
  const H = `[data-qid="${hq.id}"]`;
  await pv.waitForSelector(`${H} .rs-hotspot`);
  await pv.waitForFunction((sel) => { const im = document.querySelector(`${sel} .rs-hotspot img`); return im && im.complete && im.naturalWidth > 0; }, H, { timeout: 20000 });
  const t0 = asked;
  const waited = (Date.now() - t0) / 1000;
  await pv.waitForTimeout(400);
  const box = await (await pv.$(`${H} .rs-hotspot`)).boundingBox();
  await pv.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await pv.waitForTimeout(150);
  const a = await h.answerOf(pv, hq.id);
  assert.ok(waited >= 2.4, `the image took ${waited}s`);
  assert.ok(a[0].t < 1.5, `the click's time is ${a[0].t}s after an image that took ${waited.toFixed(1)}s to arrive`);
  await pv.close(); await cx.close();
  ok(`an image that took ${waited.toFixed(1)}s to arrive: the click 0.4s after it loaded is timed at ${a[0].t}s, not ${(waited + 0.4).toFixed(1)}s`);
}

/* ============================================================ marking up the respondent's own upload */
console.log("\nOWN UPLOAD — marked up at the next question");
{
  const uq = await h.createFromPicker("upload", "upload.file");
  const aq = await h.createFromPicker("hotspot", "hotspot.draw");
  await h.setQuestion(uq.id, (x) => { x.code = "PHOTO"; x.variableName = "PHOTO"; });
  await openCard(aq.id);
  await page.waitForSelector('[data-testid="annot-image-source"]');
  const opts = await page.$$eval('[data-testid="annot-image-source"] option', (els) => els.map((e) => e.textContent));
  assert.ok(opts.some((o) => /The respondent’s own picture, uploaded at PHOTO/.test(o)), JSON.stringify(opts));
  await page.selectOption('[data-testid="annot-image-source"]', `own:${uq.id}`);
  await page.waitForSelector('[data-testid="annot-own-note"]');
  assert.equal(await page.$('[data-testid="annot-image-url"]'), null, "the fixed image field is not asked for");
  assert.equal(await page.$('[data-testid="areas-editor"] [data-testid="area-add"]') !== null, true);
  assert.equal((await settingsOf(aq.id)).imageFrom, uq.id);
  ok("Draw-on-Image can take “the respondent's own picture, uploaded at PHOTO”; the Studio says what that means for the results");

  const d = await h.readDef();
  d.flow = [{ type: "page", id: "p1", questionIds: [uq.id] }, { type: "page", id: "p2", questionIds: [aq.id] }, { type: "end", id: "e1", status: "complete" }];
  const pv = await openPreview(h.browser, RUNTIME, { definition: d });
  pv.on("pageerror", (e) => errors.push(String(e)));
  await pv.waitForSelector(`[data-qid="${uq.id}"] input[type="file"]`, { state: "attached" });
  await pv.setInputFiles(`[data-qid="${uq.id}"] input[type="file"]`, { name: "my-shelf.svg", mimeType: "image/svg+xml", buffer: Buffer.from(IMG.split(",")[1], "base64") });
  await pv.waitForTimeout(600);
  const up = await h.answerOf(pv, uq.id);
  const file = Array.isArray(up) ? up[0] : up;
  if (!file?.url) { notRun.push("marking up an uploaded picture in the preview (the preview did not keep the upload)"); console.log(`  NOT RUN  the preview did not keep the upload: ${JSON.stringify(up)?.slice(0, 120)}`); }
  else {
    await h.next(pv);
    await pv.waitForSelector(`[data-qid="${aq.id}"] .rs-annot-img`);
    const src = await pv.getAttribute(`[data-qid="${aq.id}"] .rs-annot-img`, "src");
    assert.equal(src.split("?")[0], String(file.url).split("?")[0], "the picture shown is the one uploaded");
    await pv.waitForFunction((sel) => { const im = document.querySelector(sel); return im && im.complete && im.naturalWidth > 0; }, `[data-qid="${aq.id}"] .rs-annot-img`);
    const box = await (await pv.$(`[data-qid="${aq.id}"] .rs-annot-img`)).boundingBox();
    /* a short drag: a stroke with the pen, a pin with the pin tool — either is a mark */
    await pv.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await pv.mouse.down();
    await pv.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.55, { steps: 6 });
    await pv.mouse.up();
    await pv.waitForTimeout(250);
    const a = await h.answerOf(pv, aq.id);
    assert.ok((a?.pins?.length ?? 0) + (a?.strokes?.length ?? 0) >= 1, JSON.stringify(a));
    await shot(pv, "c-own-upload");
    ok("in the preview a respondent uploads a picture, and the next question shows that picture to be marked up; the mark is stored");
  }
  await pv.close();
  /* with no upload there is nothing to mark, and the screen says so */
  const d2 = { ...d, flow: [{ type: "page", id: "p2", questionIds: [aq.id] }, { type: "end", id: "e1", status: "complete" }] };
  const pv2 = await openPreview(h.browser, RUNTIME, { definition: d2 });
  await pv2.waitForSelector('[data-testid="annot-no-upload"]');
  assert.match(await pv2.textContent('[data-testid="annot-no-upload"]'), /uses the picture uploaded at PHOTO/);
  await pv2.close();
  ok("a respondent who uploaded nothing is told there is no picture to mark up, by the upload question's name");
}

/* ============================================================ highlighter: Japanese and Arabic */
console.log("\nTEXT HIGHLIGHTER — Japanese and Arabic passages");
{
  const lq = await h.createFromPicker("text", "text.highlighter");
  for (const [lang, passage, pick] of [["Japanese", "新しいオーツバーは毎朝焼きたてです。砂糖は四割少なくなりました。", 2], ["Arabic", "لوح الشوفان الجديد يخبز طازجا كل صباح. يحتوي على سكر أقل بنسبة أربعين في المئة.", 3]]) {
    await h.setQuestion(lq.id, (x) => { x.settings.passage = passage; });
    const d = SurveyDefinition.parse(await h.readDef());
    const q = d.questions.find((x) => x.id === lq.id);
    const server = passageTokens(q);
    const pv = await h.preview([lq.id]);
    pv.on("pageerror", (e) => errors.push(String(e)));
    const L = `[data-qid="${lq.id}"]`;
    await pv.waitForSelector(`${L} [data-testid="rs-hl-word"]`);
    const shown = await pv.$$eval(`${L} [data-testid="rs-hl-word"]`, (els) => els.map((e) => e.textContent));
    assert.deepEqual(shown, server.tokens.map((t) => t.text), `${lang}: the browser and the server cut the passage into different words`);
    await pv.click(`${L} [data-testid="rs-hl-word"] >> nth=${pick}`);
    await pv.waitForTimeout(150);
    const a = await h.answerOf(pv, lq.id);
    assert.equal(a.h, server.hash);
    assert.equal(markText(server, a.marks[0]), shown[pick], `${lang}: the word stored is not the word clicked`);
    if (lang === "Arabic") {
      const dir = await pv.$eval(`${L} [data-testid="rs-hl-text"]`, (e) => getComputedStyle(e).direction);
      const first = await (await pv.$(`${L} [data-testid="rs-hl-word"] >> nth=0`)).boundingBox(), second = await (await pv.$(`${L} [data-testid="rs-hl-word"] >> nth=1`)).boundingBox();
      assert.equal(dir, "rtl", "the passage takes its direction from its text");
      assert.ok(first.x > second.x, "the first word is to the right of the second");
      await shot(pv, "c-hl-arabic");
    }
    await pv.close();
    ok(`${lang}: the browser cuts the passage into the same ${shown.length} words the server does, and clicking “${shown[pick]}” stores that word`);
  }
}

assert.deepEqual(errors, [], "a respondent page threw");
ok("no respondent page raised an error");
await h.close();

/* ============================================================ analysis */
console.log("\nANALYSIS — tree tasks, dial by group, Q-method, merged card sort, MANOVA");
{
  const TREE = "Shop\n  Clothing\n  Shoes\nHelp\n  Returns\n  Contact us\nAbout";
  const TH = parseTree(TREE).hash;
  const A = [3, 2, 2, 1, 1, 1, 0, 0, 0, 0, -1, -1, -1, -2, -2, -3], B = [-3, -2, -1, 0, 1, 2, 0, -1, 3, 0, 2, -2, 1, 0, -1, 1];
  const swap = (s, i, j) => { const o = [...s]; [o[i], o[j]] = [o[j], o[i]]; return o; };
  const people = [A, swap(A, 0, 1), swap(A, 3, 6), swap(swap(A, 10, 13), 1, 3), swap(A, 14, 15), swap(A, 6, 10), B, swap(B, 0, 1), swap(B, 8, 5), swap(swap(B, 2, 3), 9, 12), swap(B, 11, 14), swap(B, 4, 6)];
  const adef = SurveyDefinition.parse({
    meta: { id: "s", code: "C", title: "Completion study", version: "1.0" },
    questions: [
      { id: "g", code: "G", variableName: "G", type: "single_select", text: "Cell", options: [{ code: 1, label: "A" }, { code: 2, label: "B" }, { code: 3, label: "C" }, { code: 4, label: "D" }] },
      { id: "t", code: "T", variableName: "T", type: "tree_test", variant: "experimental.tree_test", text: "Where would you send an item back?", settings: { tree: TREE, treeTargets: ["2.1"] } },
      { id: "t2", code: "T2", variableName: "T2", type: "tree_test", variant: "experimental.tree_test", text: "Where would you look for shoes?", settings: { tree: TREE, treeTargets: ["1.2"] } },
      { id: "v", code: "V", variableName: "V", type: "media_timeline", variant: "media.video_timeline", text: "Move the dial", settings: { timelineMode: "dial", videos: [{ url: "https://example.org/ad.mp4", duration: 6 }] } },
      { id: "qs", code: "QS", variableName: "QS", type: "matrix_single", variant: "dragdrop.buckets", text: "Sort the statements", settings: { bucketExact: true },
        rows: A.map((_, j) => ({ code: `s${j + 1}`, label: `Statement ${j + 1}` })), options: [-3, -2, -1, 0, 1, 2, 3].map((c) => ({ code: c, label: String(c), meta: { capacity: [1, 2, 3, 4, 3, 2, 1][c + 3] } })) },
      { id: "c", code: "CS", variableName: "CS", type: "matrix_single", variant: "card.sortable", text: "Sort the foods", settings: { sortMode: "open" },
        rows: [{ code: "a", label: "Apples" }, { code: "b", label: "Bananas" }, { code: "k", label: "Kale" }, { code: "s", label: "Spinach" }], options: [{ code: 1, label: "Healthy" }, { code: 2, label: "Treats" }] },
      { id: "h", code: "H", variableName: "H", type: "hotspot", variant: "hotspot.click", text: "Click", settings: { imageUrl: `${STUDIO}/__test/ad.png`, maxSelections: 1, areas: [{ code: "face", label: "Face", x: 20, y: 20, w: 40, h: 40, shape: "ellipse" }] } },
      { id: "y1", code: "Y1", variableName: "Y1", type: "numeric", text: "Liking" }, { id: "y2", code: "Y2", variableName: "Y2", type: "numeric", text: "Relevance" }, { id: "y3", code: "Y3", variableName: "Y3", type: "numeric", text: "Intent" },
    ],
    flow: [{ type: "page", id: "p1", questionIds: ["g", "t", "t2", "v", "qs", "c", "h", "y1", "y2", "y3"] }, { type: "end", id: "e1", status: "complete" }],
  });
  const paths = [[["2", "2.1"], "2.1", 4], [["2", "2.1"], "2.1", 6], [["2"], "2.1", 5], [["2", "2.1"], "2.1", 8], [["1", "1.2", "2", "2.1"], "2.1", 20], [["1", "2", "2.1"], "2.1", 16], [["2", "2.2"], "2.2", 7], [["1", "1.1"], "1.1", 9], [["1", "3", "2", "2.2"], "2.2", 30], [["1", "2", "3"], null, 40]];
  const second = (i) => (i <= 5 ? [["1", "1.2"], "1.2", 3] : i <= 8 ? [["2", "2.2"], "2.2", 9] : [["3"], null, 15]);
  const dial = [[1, [50, 80, 80, 80, 80, 80]], [1, [50, 60, 60, 60, 60, 60]], [2, [50, 20, 20, 20, 20, 20]], [2, [40, 30, 30, 30, 30, 30]]];
  const sorts = [{ a: "own:Fruit", b: "own:Fruit", k: "own:Greens", s: "own:Greens" }, { a: "own:fruits", b: "own:fruits", k: "own:Vegetables", s: "own:Vegetables" }, { a: "own:FRUIT.", b: "own:FRUIT.", k: "own:greens", s: "own:greens" }, { a: "own:Fruit", b: "own:Yellow", k: "own:Greens", s: "own:Greens" }, { a: "own:Sweet", b: "own:Sweet", k: "own:#2", s: "own:#2" }];
  const ans = (p, c, t) => ({ h: TH, path: p, chosen: c, t, ...(c ? {} : { gaveUp: true }) });
  const rows = Array.from({ length: 61 }, (_, i) => {
    const k = i % 4, y1 = k * 0.8 + Math.sin(i * 1.3) * 2;
    const answers = { g: k + 1, y1, y2: -0.5 * k + Math.cos(i * 0.7) * 1.5 + 0.3 * y1, y3: Math.sin(i * 2.1) + 0.05 * (i % 7) };
    if (i < 10) { answers.t = ans(...paths[i]); answers.t2 = ans(...second(i + 1)); }
    if (i < dial.length) { answers.g = dial[i][0]; answers.v = dial[i][1].map((d, t) => ({ t, d })); }
    if (i < people.length) answers.qs = Object.fromEntries(people[i].map((x, j) => [`s${j + 1}`, x]));
    if (i < sorts.length) answers.c = sorts[i];
    if (i < 6) answers.h = [{ x: i < 4 ? 40 : 21, y: i < 4 ? 40 : 21 }];
    return { id: `r${i}`, session_id: `s${i}`, respondent_code: `R${i}`, status: "complete", is_test: false, started_at: "2026-12-01T10:00:00Z", completed_at: "2026-12-01T10:05:00Z", answers, calculated: {}, embedded: {}, flags: [] };
  });
  const fake = makeFakeAnalytics({ def: adef, rows, survey: SURVEY });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  await ctx.addCookies([{ name: "rescript_session", value: "fake", url: STUDIO }]);
  const ap = await ctx.newPage();
  const aerr = [];
  ap.on("pageerror", (e) => aerr.push(e.message));
  await fake.attach(ap);
  await ap.route("**/__test/ad.png", (r) => r.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mNkYPhfz8DAwAAABQABAGmYpAAAAABJRU5ErkJggg==", "base64") }));
  const text = (sel) => ap.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim());
  await ap.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" });
  await ap.waitForSelector('[data-testid="ax-workspace"]');
  const open = async (kind, name) => {
    await axTab(ap, "home"); await ap.click('[data-testid="ax-quick-analysis"]');
    await ap.waitForSelector('[data-testid="ax-builder"]');
    await ap.click(`[data-testid="ax-kind-${kind}"]`); await ap.fill('[data-testid="ax-name"]', name);
    await ap.click('[data-testid="ax-step-1"]');
  };
  const pick = (label) => ap.click(`.ax-var:has-text("${label}") input`);
  const run = async () => { await ap.click('[data-testid="ax-run"]'); await ap.waitForSelector('[data-testid="ax-result"]'); };
  const tab = async (label) => { await ap.click(`[data-testid="ax-result"] .ax-tab:has-text("${label}")`); await ap.waitForTimeout(150); };
  const save = async () => { await ap.click('[data-testid="ax-save"]'); await ap.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")'); };
  const ashot = async (name) => { if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/${name}.png` }); };

  await open("tree_test", "Two tasks");
  await pick("T · "); await pick("T2 · ");
  await run(); await tab("Tables");
  let t = await text('[data-testid="ax-result"]');
  assert.match(t, /Tree test — task by task/);
  assert.match(t, /T — Where would you send an item back\?\s*10\s*60(\.0)?%/);
  assert.match(t, /T2 — Where would you look for shoes\?\s*10\s*50(\.0)?%/);
  assert.match(t, /All 2 tasks \(mean of the task rates\)\s*55(\.0)?%/);
  assert.match(t, /Tasks each respondent got right \(of 2\)/);
  assert.match(t, /T — Every item of the tree/); assert.match(t, /T2 — The most common paths/);
  await ashot("c-ax-tree-tasks");
  await save();
  ok("two tree tests run together: a line per task (60% and 50%), their mean (55%), how many tasks each respondent got right, and each task's item and path tables");

  await open("reaction_timeline", "Dial by cell");
  await pick("V · ");
  await ap.click('[data-testid="ax-step-4"]');
  await ap.locator('label.ax-field:has-text("One line per group") select').selectOption("G");
  await run();
  await ap.waitForSelector('[data-testid="ax-chart"][data-chart-type="line"]');
  await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Mean dial position by Cell/);
  assert.match(t, /A \(n = 2\)\s*B \(n = 2\)/);
  assert.match(t, /Whole clip\s*66\.7\s*28\.3/);
  assert.ok(!/length is taken as/.test(t), "the clip's stored length is used, so nothing is assumed");
  await ashot("c-ax-dial-by");
  await save();
  ok("the dial trace by group: one line per cell on one chart and their means side by side (66.7 against 28.3); the clip's stored length ends the trace");

  await open("q_method", "Viewpoints");
  await pick("QS · ");
  await run(); await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Viewpoint 1\s*6\s*50(\.0)?%/); assert.match(t, /Viewpoint 2\s*6\s*50(\.0)?%/);
  assert.match(t, /Each statement's score on each viewpoint/);
  assert.match(t, /Distinguishes Viewpoint 1, Viewpoint 2/); assert.match(t, /Consensus/);
  await ashot("c-ax-qmethod");
  await save();
  ok("Q-method on the Q-sort: two viewpoints of six sorts each, every statement's score and pile on each, what distinguishes them and what they share");

  await open("card_sort", "Foods, merged");
  await pick("CS · ");
  await ap.click('[data-testid="ax-step-4"]');
  await ap.fill('[data-testid="ax-opt-merge"]', "Fruit = Sweet, Yellow\nGreens = Vegetables");
  await run(); await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Piles respondents made \(2\)/);
  assert.match(t, /Fruit\s*5\s*100(\.0)?%/); assert.match(t, /Greens\s*4\s*80(\.0)?%/);
  assert.match(t, /Merged by hand: Sweet, Yellow → Fruit; Vegetables → Greens/);
  await save();
  ok("an open card sort with piles merged by hand: five names become Fruit (5 of 5) and Greens (4 of 5), and the result says what was merged");

  await open("click_map", "Oval area");
  await pick("H · ");
  await run();
  await ap.waitForSelector('[data-testid="ax-chart"][data-chart-type="click_map"]');
  assert.ok(await ap.$('[data-testid="click-area-face"] ellipse[data-shape="ellipse"]'), "the oval area is drawn as an oval");
  await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Face\s*4\s*66\.7%/, "the two clicks in the box's corner are outside the oval");
  await ashot("c-ax-oval");
  await save();
  ok("the click map draws the oval, and counts the four clicks inside it — not the two in the corner of its box");

  await open("manova", "Cells on three measures");
  for (const v of ["Y1 · ", "Y2 · ", "Y3 · "]) await pick(v);
  await ap.click('[data-testid="ax-step-4"]');
  await ap.locator('label.ax-field:has-text("Groups") select').selectOption("G");
  await run(); await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Equality of the groups' covariance matrices \(Box's M\)/);
  assert.match(t, /No evidence that they differ|The covariance matrices differ/);
  await save();
  ok("the MANOVA result carries Box's M with its reading");
  assert.deepEqual(aerr, [], "the analytics page threw");
  await browser.close();
}

console.log(`\n${n} checks passed${notRun.length ? `; NOT RUN: ${notRun.join("; ")}` : ""}`);
