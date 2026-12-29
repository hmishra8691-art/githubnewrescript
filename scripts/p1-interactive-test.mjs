/**
 * THE AUDIT'S P1 LIST, in the browser (December 2026).
 *
 *   Image Hotspot     tags on a click, the time of a click, the keyboard mark, a first-click target
 *   Timed stimulus    a picture shown for N seconds, then taken away (a five-second test)
 *   Card sort         open and hybrid: piles the respondent makes and names
 *   Draw-on-Image     areas of interest in its settings
 *
 * Needs Studio on :3000 and the respondent app on :3001.   node scripts/p1-interactive-test.mjs
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { openPreview } from "./lib/preview.mjs";
import { flattenVariables, createResponseState } from "../packages/engine/dist/index.js";
import { SurveyDefinition } from "../packages/schema/dist/index.js";

/* a 400 × 200 picture with a blue block where the "Buy button" area is drawn */
const IMG = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MDAiIGhlaWdodD0iMjAwIj48cmVjdCB3aWR0aD0iNDAwIiBoZWlnaHQ9IjIwMCIgZmlsbD0iI2RiZWFmZSIvPjxyZWN0IHg9IjI0MCIgeT0iMTIwIiB3aWR0aD0iMTQwIiBoZWlnaHQ9IjcwIiBmaWxsPSIjMjU2M2ViIi8+PC9zdmc+";
const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const h = await openHarness();
const { page } = h;
let n = 0;
const ok = (m) => { n++; console.log(`  ok   ${m}`); };
const errors = [];

console.log("\nIMAGE HOTSPOT — tags, time, keyboard, first-click target");
const hq = await h.createFromPicker("hotspot", "hotspot.click");
await h.setQuestion(hq.id, (x) => {
  x.settings.imageUrl = IMG; x.settings.maxSelections = 3;
  x.settings.areas = [{ code: "cta", label: "Buy button", x: 60, y: 60, w: 35, h: 35 }];
  x.options = [{ code: "like", label: "Like", flags: [] }, { code: "dislike", label: "Dislike", flags: [] }];
});
await h.goTab("Questions");
await page.click(`[data-qid="${hq.id}"]`);
await page.waitForSelector('[data-testid="area-target"]');
await page.selectOption('[data-testid="area-target"]', "cta");
await page.waitForTimeout(150);
let def = await h.readDef();
assert.equal(def.questions.find((x) => x.id === hq.id).settings.clickTarget, "cta");
ok("the Studio offers the drawn areas as the first-click target and stores the choice");

const H = `[data-qid="${hq.id}"]`;
let pv = await h.preview([hq.id]);
pv.on("pageerror", (e) => errors.push(String(e)));
await pv.waitForSelector(`${H} .rs-hotspot`);
assert.equal(await pv.getAttribute(`${H} [data-testid="rs-click-tag-like"]`, "aria-checked"), "true");
await pv.waitForTimeout(1200);
let box = await (await pv.$(`${H} .rs-hotspot`)).boundingBox();
await pv.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
await pv.click(`${H} [data-testid="rs-click-tag-dislike"]`);
await pv.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.3);
await pv.waitForTimeout(150);
let a = await h.answerOf(pv, hq.id);
assert.equal(a.length, 2);
assert.equal(a[0].tag, "like"); assert.equal(a[1].tag, "dislike");
assert.ok(a[0].t >= 1 && a[0].t < 30, `the first click's time is ${a[0].t}s`);
assert.ok(a[1].t >= a[0].t, "the second click is not before the first");
assert.ok(Math.abs(a[0].x - 80) < 2 && Math.abs(a[0].y - 80) < 2);
assert.equal(await pv.getAttribute(`${H} .rs-hotspot-pin >> nth=1`, "data-tag"), "dislike");
ok(`each click carries its tag and its time (${a[0].t}s, ${a[1].t}s); the pins show their tag`);
await pv.focus(`${H} .rs-hotspot`);
await pv.keyboard.press("Enter");
await pv.waitForTimeout(150);
a = await h.answerOf(pv, hq.id);
assert.deepEqual([a[2].x, a[2].y, a[2].k], [50, 50, 1]);
ok("a point placed with the keyboard is marked as such, so the centre of the image is not read as a script");
{
  const d = SurveyDefinition.parse(await h.readDef());
  const st = createResponseState(d, { sessionId: "s-1234567890abcdef" }); st.answers = { [hq.id]: a };
  const flat = flattenVariables(d, st); const V = d.questions.find((x) => x.id === hq.id).variableName;
  assert.equal(flat[`${V}_HIT`], 1); assert.equal(flat[`${V}_FIRST`], "cta"); assert.equal(flat[`${V}_FIRST_T`], a[0].t);
  assert.equal(flat[`${V}_1_TAG`], "like"); assert.equal(flat[`${V}_TAG_dislike_N`], 2);
  ok("the answer flattens to the first-click hit, the time to first click and the tag counts");
}
await pv.close();

console.log("\nTIMED STIMULUS — a five-second test");
const tq = await h.createFromPicker("single_select", "single_select.radio");
await h.setQuestion(tq.id, (x) => { x.text = `What was the picture of?<br><img src="${IMG}" alt="stimulus" data-test-stim="1">`; x.settings.stimulusSeconds = 2; });
await h.goTab("Questions");
await page.click(`[data-qid="${tq.id}"]`);
await page.waitForSelector('[data-testid="stimulus-seconds"]', { state: "attached", timeout: 8000 });
assert.equal(await page.inputValue('[data-testid="stimulus-seconds"]'), "2");
await page.click('[data-testid="close-question"]').catch(() => {});
ok("a question with a picture in its text is set to show it for two seconds; the Studio's Timer section carries the setting");
const T = `[data-qid="${tq.id}"]`;
pv = await h.preview([tq.id]);
pv.on("pageerror", (e) => errors.push(String(e)));
await pv.waitForSelector(`${T} img[alt="stimulus"]`);
assert.equal(await pv.isVisible(`${T} img[alt="stimulus"]`), true, "the picture is not shown to begin with");
assert.equal(await pv.$(`${T} [data-testid="rs-qmedia-gone"]`), null);
await pv.waitForSelector(`${T} [data-testid="rs-qmedia-gone"]`, { timeout: 6000 });
assert.equal(await pv.isVisible(`${T} img[alt="stimulus"]`), false, "the picture is still on screen");
assert.match(await pv.textContent(`${T} [data-testid="rs-qmedia-gone"]`), /shown for 2 seconds and is no longer on screen/);
assert.ok((await pv.$$(`${T} input[type="radio"]`)).length >= 2, "the question went away with its picture");
ok("the picture is shown, then taken away after two seconds; the question stays and says what happened");
await pv.close();

console.log("\nCARD SORT — open");
const cq = await h.createFromPicker("card", "card.sortable");
await h.setQuestion(cq.id, (x) => { x.rows = ["Apples", "Bananas", "Kale", "Spinach"].map((label, i) => ({ code: ["a", "b", "k", "s"][i], label, flags: [], validation: [], required: false })); });
await h.goTab("Questions");
await page.click(`[data-qid="${cq.id}"]`);
await page.waitForSelector('[data-testid="cardsort-mode"]');
await page.selectOption('[data-testid="cardsort-mode"]', "open");
await page.waitForSelector('[data-testid="cardsort-open-note"]');
assert.match(await page.textContent('[data-testid="cardsort-open-note"]'), /respondents create the piles and name them/);
assert.equal((await h.readDef()).questions.find((x) => x.id === cq.id).settings.sortMode, "open");
ok("the Studio switches the sort to open and says the Options are not used");

const C = `[data-qid="${cq.id}"]`;
const cardSel = (code) => `${C} [data-testid="osort-card"][data-row="${code}"]`;
pv = await h.preview([cq.id], (d) => { d.questions.find((x) => x.id === cq.id).required = true; });
pv.on("pageerror", (e) => errors.push(String(e)));
await pv.waitForSelector(`${C} [data-testid="osort"]`);
assert.equal((await pv.$$(`${C} [data-testid="osort-loose"] [data-testid="osort-card"]`)).length, 4);
assert.match(await pv.textContent(`${C} [data-testid="osort-status"]`), /4 of 4 cards left to sort/);
await pv.click(cardSel("a"));
assert.match(await pv.textContent(`${C} [data-testid="osort-status"]`), /Holding “Apples”/);
await pv.click(`${C} [data-testid="osort-new"]`);            // a new pile, taking Apples with it
await pv.waitForTimeout(120);
assert.deepEqual(await h.answerOf(pv, cq.id), { a: "own:#1" });
await pv.fill(`${C} [data-testid="osort-name"] >> nth=0`, "Fruit");
await pv.waitForTimeout(120);
assert.deepEqual(await h.answerOf(pv, cq.id), { a: "own:Fruit" });
await pv.click(cardSel("b"));
await pv.click(`${C} [data-testid="osort-drop-own"] >> nth=0`);
await pv.click(cardSel("k"));
await pv.click(`${C} [data-testid="osort-new"]`);
await pv.click(cardSel("s"));
await pv.click(`${C} [data-testid="osort-drop-own"] >> nth=1`);
await pv.waitForTimeout(150);
assert.deepEqual(await h.answerOf(pv, cq.id), { a: "own:Fruit", b: "own:Fruit", k: "own:#2", s: "own:#2" });
assert.match(await pv.textContent(`${C} [data-testid="osort-status"]`), /All cards sorted/);
ok("tap a card, then “New pile” or a pile: four cards into two piles, the first named Fruit");
await h.next(pv);
await pv.waitForTimeout(300);
assert.match(await pv.textContent(C), /Please give each of your piles a name/);
ok("a pile without a name stops the page, in words");
await pv.fill(`${C} [data-testid="osort-name"] >> nth=1`, "Green things");
await pv.waitForTimeout(120);
assert.deepEqual(await h.answerOf(pv, cq.id), { a: "own:Fruit", b: "own:Fruit", k: "own:Green things", s: "own:Green things" });
await pv.click(cardSel("b"));                                  // move Bananas from Fruit to Green things
await pv.click(`${C} [data-testid="osort-drop-own"] >> nth=1`);
await pv.waitForTimeout(120);
assert.equal((await h.answerOf(pv, cq.id)).b, "own:Green things");
await pv.click(`${C} [data-testid="osort-remove"] >> nth=0`);   // remove Fruit: Apples goes back
await pv.waitForTimeout(150);
assert.deepEqual(await h.answerOf(pv, cq.id), { b: "own:Green things", k: "own:Green things", s: "own:Green things" });
assert.equal((await pv.$$(`${C} [data-testid="osort-loose"] [data-testid="osort-card"]`)).length, 1);
ok("naming a pile renames it on every card in it; a card moves between piles; removing a pile sends its cards back");
await pv.close();

console.log("\nCARD SORT — hybrid, on a phone");
await h.setQuestion(cq.id, (x) => { x.settings.sortMode = "hybrid"; });
const phone = await h.browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
{
  const d = await h.readDef();
  d.flow = [{ type: "page", id: "p1", questionIds: [cq.id] }, { type: "end", id: "e1", status: "complete" }];
  pv = await openPreview(phone, RUNTIME, { definition: d });
}
pv.on("pageerror", (e) => errors.push(String(e)));
await pv.waitForSelector(`${C} [data-testid="osort"][data-mode="hybrid"]`);
def = await h.readDef();
const firstPile = String(def.questions.find((x) => x.id === cq.id).options[0].code);
assert.ok(await pv.$(`${C} [data-testid="osort-pile-${firstPile}"]`), "the researcher's piles are not listed");
await pv.tap(cardSel("a"));
await pv.tap(`${C} [data-testid="osort-drop-${firstPile}"]`);
await pv.tap(cardSel("k"));
await pv.tap(`${C} [data-testid="osort-new"]`);
await pv.fill(`${C} [data-testid="osort-name"]`, "Leaves");
await pv.waitForTimeout(150);
const ha = await h.answerOf(pv, cq.id);
assert.ok(String(ha.a) === firstPile, `Apples went to ${JSON.stringify(ha.a)}`);
assert.equal(ha.k, "own:Leaves");
const wide = await (await pv.$(`${C} [data-testid="osort"]`)).boundingBox();
const tall = await (await pv.$(cardSel("b"))).boundingBox();
assert.ok(wide.x >= 0 && wide.x + wide.width <= 390, "the sort overflows a phone-width screen");
assert.ok(tall.height >= 44, `a card is ${tall.height}px tall`);
ok("hybrid on a 390-pixel touch screen: a card into a listed pile, another into a pile of the respondent's own; cards are 44px tall");
await pv.close(); await phone.close();

console.log("\nCARD SORT — closed is unchanged");
await h.setQuestion(cq.id, (x) => { delete x.settings.sortMode; });
pv = await h.preview([cq.id]);
await pv.waitForSelector(`${C} [data-testid="cardsort-card"]`);
assert.equal(await pv.$(`${C} [data-testid="osort"]`), null);
ok("a closed sort still opens the swipe deck");
await pv.close();

console.log("\nDRAW-ON-IMAGE — areas of interest");
const dq = await h.createFromPicker("hotspot", "hotspot.draw");
await h.setQuestion(dq.id, (x) => { x.settings.imageUrl = IMG; });
await h.goTab("Questions");
await page.click(`[data-qid="${dq.id}"]`);
await page.waitForSelector('[data-testid="areas-editor"]');
await page.click('[data-testid="area-add"]');
await page.waitForTimeout(150);
assert.equal(await page.$('[data-testid="area-target"]'), null, "a drawing has no first click to be right or wrong");
assert.match(await page.textContent('[data-testid="areas-editor"]'), /Image marks analysis/);
assert.equal((await h.readDef()).questions.find((x) => x.id === dq.id).settings.areas.length, 1);
ok("Draw-on-Image has the areas editor, worded for marks and without a first-click target");

assert.deepEqual(errors, [], "a respondent page threw");
ok("no respondent page raised an error");
await h.close();
console.log(`\n${n} checks passed`);
