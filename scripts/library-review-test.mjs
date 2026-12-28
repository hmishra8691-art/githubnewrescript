/**
 * THE DECEMBER 2026 QUESTION-LIBRARY REVIEW, in the browser.
 *
 *   1. the seventeen withdrawn types are gone from the picker, the List /
 *      Form Fields family with them, and nothing else is;
 *   2. what sat under a withdrawn card and was not named is still offered;
 *   3. a survey that ALREADY has the withdrawn types opens unchanged, says
 *      what each question is, and every one of them still renders and can
 *      be answered by a respondent;
 *   4. the address question suggests addresses while the respondent types,
 *      by postal code too, inside the countries the question allows.
 *
 * Needs Studio on :3000 and the respondent app on :3001 started with
 * GEOCODE_API_URL=fake: (the deterministic address provider).
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { variantRegistry } from "../packages/schema/dist/index.js";
import { createQuestionFromVariant } from "../packages/engine/dist/index.js";

const WITHDRAWN = [
  "single_select.buttons", "single_select.list_select", "single_select.statement_choice", "dynamic.respondent_specific",
  "multi_select.buttons", "multi_select.image", "multi_select.icon_multi_select", "multi_select.list_multi_select", "multi_select.multi_item_carousel",
  "list.text_list", "list.numeric_list", "list.dynamic_list", "list.editable_table",
  "matrix.mixed", "matrix.random_rows", "slider.multi_attribute", "carousel.single",
];

const h = await openHarness();
const { page } = h;
let n = 0;
const ok = (m) => { n++; console.log(`  ok   ${m}`); };

const openPicker = async () => {
  await h.goTab("Questions");
  await page.waitForSelector('[data-testid="add-question-type"] >> nth=-1');
  await page.click('[data-testid="add-question-type"] >> nth=-1');
  await page.waitForSelector('[data-testid^="picker-family-"]');
};
const closePicker = async () => { await page.click(".modal .btn.small:has-text('close')"); await page.waitForTimeout(150); };
const offeredIn = async (family) => {
  await page.click(`[data-testid="picker-family-${family}"]`);
  await page.waitForTimeout(120);
  return page.$$eval('[data-testid^="picker-variant-"]', (els) => els.map((e) => e.getAttribute("data-testid").replace("picker-variant-", "")));
};

console.log("\nTHE PICKER — what was named is gone, what was not is still there");
await openPicker();
const families = await page.$$eval('[data-testid^="picker-family-"]', (els) => els.map((e) => e.getAttribute("data-testid").replace("picker-family-", "")));
assert.ok(!families.includes("list"), "List / Form Fields is no longer a family in the picker");
ok(`the List / Form Fields family is gone (${families.length} families listed)`);
const everything = {};
for (const f of families) everything[f] = await offeredIn(f);
const all = Object.values(everything).flat();
for (const id of WITHDRAWN) assert.ok(!all.includes(id), `${id} is still offered`);
ok("none of the seventeen withdrawn types is offered in any family");

for (const keep of ["single_select.radio", "single_select.dropdown", "single_select.cards", "single_select.image", "single_select.icon_select", "single_select.heart_rating", "single_select.product_choice", "single_select.nps", "single_select.pairwise_set"])
  assert.ok(everything.single_select.includes(keep), `${keep} went missing from Single Select`);
for (const keep of ["multi_select.checkbox", "multi_select.dropdown", "multi_select.cards", "multi_select.product_multi_select"])
  assert.ok(everything.multi_select.includes(keep), `${keep} went missing from Multi Select`);
ok("Single Select and Multi Select keep every type that was not named");

for (const keep of ["matrix.single", "matrix.multi", "matrix.likert", "matrix.rating", "matrix.numeric", "matrix.text", "matrix.dropdown", "matrix.semantic", "matrix.slider_matrix", "matrix.star_matrix", "matrix.constant_sum", "matrix.dragdrop_matrix"])
  assert.ok(everything.matrix.includes(keep), `${keep} went missing from Grid / Matrix`);
await page.click('[data-testid="picker-family-matrix"]');
for (const id of ["matrix.numeric", "matrix.text", "matrix.dropdown"]) assert.ok(await page.$(`[data-testid="picker-type-${id}"] .card.selectable`), `${id} is a card of its own now`);
assert.equal(await page.$('[data-testid="picker-presets-matrix.slider_matrix"]'), null, "Slider Matrix carries no 'Start from' row any more");
ok("Grid / Matrix: Numeric, Text and Dropdown Matrix are cards of their own; Slider Matrix stands alone");

assert.deepEqual([...everything.carousel].sort(), ["carousel.comparison", "carousel.judge"]);
ok("Carousel keeps Carousel + Choice and Comparison Carousel");
assert.deepEqual([...everything.form].sort(), ["form.conditional", "form.contact", "form.custom", "form.repeating"]);
await page.click('[data-testid="picker-family-form"]');
assert.equal(await page.$('.modal .chip:has-text("creates a Open Text List")'), null, "no card points at a type nobody can see");
ok("the form family offers Custom, Contact, Repeating and Conditional Form, none pointing at the withdrawn list");
/* a starting point whose type lives in another family is shown in both on purpose; within ONE family nothing repeats */
for (const [f, ids] of Object.entries(everything)) assert.equal(new Set(ids).size, ids.length, `${f} offers a type twice`);
ok("no family offers a type twice");
/* the families this review changed; Text / Open End already said 5 beside 4 cards before it, and is left as found */
for (const f of ["single_select", "multi_select", "matrix", "slider", "carousel", "form", "dynamic"]) {
  const count = await page.$eval(`[data-testid="picker-family-${f}"] .nav-count`, (e) => e.textContent.trim());
  if (count !== "soon") {
    await page.click(`[data-testid="picker-family-${f}"]`);
    await page.waitForTimeout(80);
    const cards = await page.$$eval('.modal .card.selectable[data-testid^="picker-variant-"]', (els) => els.length);
    assert.equal(Number(count), cards, `${f}: the list says ${count}, the pane shows ${cards} cards`);
  }
}
ok("each changed family's count is the number of cards it shows");
await closePicker();

console.log("\nPICKING WHAT REMAINS STILL WORKS");
const plain = await h.createFromPicker("form", "form.custom");
assert.equal(plain.type, "text_list"); assert.equal(plain.rows.length, 3);
ok("Custom Form creates a three-field form");
const nm = await h.createFromPicker("matrix", "matrix.numeric");
assert.equal(nm.variant, "matrix.numeric");
ok(`Numeric Matrix creates a ${nm.type}`);

console.log("\nA SURVEY THAT ALREADY HAS THE WITHDRAWN TYPES");
const made = WITHDRAWN.map((id, i) => {
  const q = createQuestionFromVariant(variantRegistry.get(id), { code: `W${i + 1}`, variableName: `W${i + 1}` });
  q.id = `w${i + 1}`; q.text = `Existing ${id}`;
  if (!q.options?.length && ["single_select", "multi_select", "image_select", "dropdown"].includes(q.type)) q.options = [{ code: 1, label: "One", flags: [] }, { code: 2, label: "Two", flags: [] }];
  return q;
});
{
  const def = await h.readDef();
  def.questions = made;
  def.flow = [{ type: "page", id: "p1", questionIds: made.map((q) => q.id) }, { type: "end", id: "e1", status: "complete" }];
  await h.loadDef(def);
}
const back = await h.readDef();
for (const q of made) {
  const got = back.questions.find((x) => x.id === q.id);
  assert.ok(got, `${q.variant} did not survive loading`);
  assert.equal(got.variant, q.variant, `${q.variant} was rewritten to ${got.variant}`);
  assert.equal(got.type, q.type);
}
ok("all seventeen load and keep their own type — nothing is rewritten");

await h.goTab("Questions");
await page.click('[data-qid="w1"]');
await page.waitForSelector('[data-testid="variant-switcher"]');
assert.equal(await page.$eval('[data-testid="variant-switcher"]', (e) => e.value), "single_select.buttons");
assert.equal(await page.$eval('[data-testid="variant-current-legacy"]', (e) => e.textContent), "Button Select");
assert.equal(await page.$eval('[data-testid="family-switcher"]', (e) => e.value), "single_select");
assert.match(await page.textContent('[data-testid="variant-withdrawn-note"]'), /no longer offered for new questions/);
const others = await page.$$eval('[data-testid="variant-switcher"] option', (els) => els.map((o) => o.value));
for (const id of WITHDRAWN.filter((x) => x !== "single_select.buttons")) assert.ok(!others.includes(id), `the type list offers ${id}`);
ok("a Button Select question names itself, says it is no longer offered, and the list offers no other withdrawn type");
await page.click('[data-testid="close-question"]').catch(() => {});

await page.click('[data-qid="w11"]');
await page.waitForSelector('[data-testid="family-switcher"]');
assert.equal(await page.$eval('[data-testid="family-switcher"]', (e) => e.value), "list");
assert.equal(await page.$eval('[data-testid="family-switcher"]', (e) => e.selectedOptions[0].textContent), "List / Form Fields");
assert.equal(await page.$eval('[data-testid="variant-switcher"]', (e) => e.value), "list.numeric_list");
ok("a Numeric List question still shows its own family and type, not the first in the list");
await page.click('[data-testid="close-question"]').catch(() => {});
assert.equal((await h.readDef()).questions.find((x) => x.id === "w11").variant, "list.numeric_list", "opening the question changed its type");

const pv = await h.preview(made.map((q) => q.id));
const errors = [];
pv.on("pageerror", (e) => errors.push(String(e)));
for (const q of made) assert.ok(await pv.$(`[data-qid="${q.id}"]`), `${q.variant} did not render for a respondent`);
const broken = await pv.$$eval("[data-qid]", (els) => els.filter((e) => /unsupported|not supported|unknown question/i.test(e.textContent)).map((e) => e.getAttribute("data-qid")));
assert.deepEqual(broken, [], "a withdrawn type rendered as unsupported");
ok("all seventeen render in the respondent app");
await pv.click('[data-qid="w1"] .rs-option, [data-qid="w1"] button, [data-qid="w1"] label');
await pv.waitForTimeout(150);
assert.ok((await h.answerOf(pv, "w1")) != null, "a Button Select answer was not stored");
await pv.fill('[data-qid="w10"] input', "first field");
await pv.waitForTimeout(150);
assert.ok(JSON.stringify(await h.answerOf(pv, "w10")).includes("first field"), "an Open Text List answer was not stored");
await pv.fill('[data-qid="w11"] input', "42");
await pv.waitForTimeout(150);
assert.ok(JSON.stringify(await h.answerOf(pv, "w11")).includes("42"), "a Numeric List answer was not stored");
assert.deepEqual(errors, [], "the respondent page threw");
ok("a respondent can answer Button Select, Open Text List and Numeric List; the page raised no error");
await pv.close();

console.log("\nADDRESS SEARCH — suggestions while typing");
{
  const def = await h.readDef();
  def.questions = []; def.flow = [{ type: "page", id: "p1", questionIds: [] }, { type: "end", id: "e1", status: "complete" }];
  await h.loadDef(def);
}
const addr = await h.createFromPicker("location", "location.address");
await h.goTab("Questions");
await page.click(`[data-qid="${addr.id}"]`);
await page.waitForSelector('[data-testid="geo-address-countries"]');
await page.fill('[data-testid="geo-address-countries"]', "in, xx1, US india");
await page.press('[data-testid="geo-address-countries"]', "Tab");
await page.waitForTimeout(200);
assert.equal(await page.inputValue('[data-testid="geo-address-countries"]'), "IN, US");
assert.deepEqual((await h.readDef()).questions.find((x) => x.id === addr.id).settings.addressCountries, ["in", "us"]);
ok("Studio: the countries are typed freely and stored as clean two-letter codes");

const A = `[data-qid="${addr.id}"]`;
const input = `${A} [data-testid="rs-geo-address"]`;
let ap = await h.preview([addr.id]);
let calls = [];
ap.on("request", (r) => { if (r.url().includes("/api/geocode")) calls.push(JSON.parse(r.postData() ?? "{}")); });
assert.equal(await ap.getAttribute(input, "role"), "combobox");
assert.equal(await ap.getAttribute(input, "aria-expanded"), "false");

await ap.type(input, "Ma", { delay: 30 });
await ap.waitForTimeout(700);
assert.equal(calls.length, 0, "two characters asked the service");
assert.equal(await ap.$(`${A} [data-testid="rs-geo-hits"]`), null);
ok("two characters: nothing is asked, nothing is shown");

await ap.type(input, "rine Dr", { delay: 30 });
await ap.waitForSelector(`${A} [data-testid="rs-geo-hits"]`);
assert.equal(calls.length, 1, `typing "Marine Dr" made ${calls.length} requests, not one after the pause`);
assert.equal(calls[0].mode, "suggest");
let shown = await ap.$$eval(`${A} [data-testid="rs-geo-hit"] .rs-geo-hit-main`, (els) => els.map((e) => e.textContent));
assert.deepEqual(shown, ["Marine Drive, Mumbai, Maharashtra 400020, India"]);
assert.match(await ap.textContent(`${A} [data-testid="rs-geo-hit-detail"]`), /400020 · Mumbai · Maharashtra · India/);
assert.equal(await ap.getAttribute(input, "aria-expanded"), "true");
assert.match(await ap.textContent(`${A} [data-testid="rs-geo-live"]`), /1 matching address\./);
assert.deepEqual(await h.answerOf(ap, addr.id), { address: { formatted: "Marine Dr" }, source: "typed" }, "the typed text is the answer until a suggestion is chosen");
ok("a pause after typing shows the matching address without pressing anything — one request for the whole word");

await ap.press(input, "ArrowDown");
assert.equal(await ap.getAttribute(input, "aria-activedescendant"), `rs-geo-list-${addr.id}-0`);
await ap.press(input, "Enter");
await ap.waitForSelector(`${A} [data-testid="rs-map-pin"]`);
let v = await h.answerOf(ap, addr.id);
assert.equal(v.source, "search");
assert.deepEqual(v.address, { formatted: "Marine Drive, Mumbai, Maharashtra 400020, India", line1: "Marine Drive", city: "Mumbai", region: "Maharashtra", country: "India", postal: "400020" });
assert.ok(Math.abs(v.lat - 18.9432) < 1e-6 && Math.abs(v.lng - 72.8236) < 1e-6);
assert.equal(await ap.inputValue(input), "Marine Drive, Mumbai, Maharashtra 400020, India");
assert.equal(await ap.$(`${A} [data-testid="rs-geo-hits"]`), null, "the list stays open after a choice");
ok("↓ then Enter chooses it: the full address, its parts, the postal code and the pin are stored");

calls = [];
await ap.fill(input, "");
await ap.type(input, "110001", { delay: 30 });
await ap.waitForSelector(`${A} [data-testid="rs-geo-hits"]`);
shown = await ap.$$eval(`${A} [data-testid="rs-geo-hit"] .rs-geo-hit-main`, (els) => els.map((e) => e.textContent));
assert.deepEqual(shown, ["Connaught Place, New Delhi, Delhi 110001, India"]);
v = await h.answerOf(ap, addr.id);
assert.equal(v.lat, undefined, "retyping kept the old pin");
assert.deepEqual(v.address, { formatted: "110001" }, "retyping kept the old city and postal code beside the new text");
ok("a PIN code on its own finds its place; retyping drops the earlier pin AND the earlier address parts");
await ap.click(`${A} [data-testid="rs-geo-hit"]`);
await ap.waitForTimeout(150);
assert.equal((await h.answerOf(ap, addr.id)).address.postal, "110001");
ok("clicking a suggestion chooses it");

await ap.fill(input, "");
await ap.type(input, "10036", { delay: 30 });
await ap.waitForSelector(`${A} [data-testid="rs-geo-hits"]`);
assert.match(await ap.textContent(`${A} [data-testid="rs-geo-hit"]`), /Times Square/);
ok("a ZIP code in the second allowed country is found too");

await ap.fill(input, "");
await ap.type(input, "Downing", { delay: 30 });
await ap.waitForTimeout(900);
assert.equal(await ap.$(`${A} [data-testid="rs-geo-hits"]`), null, "an address outside the allowed countries was suggested");
assert.equal(await ap.$(`${A} [data-testid="rs-geo-status"]`), null, "suggestions announced 'no match' while typing");
assert.deepEqual(await h.answerOf(ap, addr.id), { address: { formatted: "Downing" }, source: "typed" });
ok("an address in a country the question does not allow is not suggested, quietly — the typed text is kept");
await ap.click(`${A} [data-testid="rs-geo-search"]`);
await ap.waitForSelector(`${A} [data-testid="rs-geo-status"]`);
assert.match(await ap.textContent(`${A} [data-testid="rs-geo-status"]`), /No match found/);
ok("pressing Search says so when nothing matched");

calls = [];
await ap.fill(input, "");
await ap.type(input, "110001", { delay: 30 });
await ap.waitForSelector(`${A} [data-testid="rs-geo-hits"]`);
assert.equal(calls.length, 0, "text already looked up in this question was asked again");
ok("the same text typed again asks nobody");
await ap.press(input, "Escape");
await ap.waitForTimeout(100);
assert.equal(await ap.$(`${A} [data-testid="rs-geo-hits"]`), null);
assert.equal(await ap.inputValue(input), "110001", "Esc cleared the text");
ok("Esc closes the list and keeps the text");
await ap.close();

console.log("\nADDRESS SEARCH — no country limit");
await h.setQuestion(addr.id, (q) => { delete q.settings.addressCountries; });
ap = await h.preview([addr.id]);
await ap.type(input, "Downing", { delay: 30 });
await ap.waitForSelector(`${A} [data-testid="rs-geo-hits"]`);
assert.equal((await ap.$$(`${A} [data-testid="rs-geo-hit"]`)).length, 2, "London and Cambridge");
await ap.press(input, "ArrowUp");
assert.equal(await ap.getAttribute(input, "aria-activedescendant"), `rs-geo-list-${addr.id}-1`, "↑ from the field goes to the last suggestion");
await ap.press(input, "Enter");
await ap.waitForTimeout(150);
assert.equal((await h.answerOf(ap, addr.id)).address.city, "Cambridge");
ok("without a limit both matches are offered; ↑ wraps to the last and Enter chooses it");
await ap.fill(input, "");
await ap.type(input, "Nowhere Lane 99", { delay: 10 });
await ap.press(input, "Tab");
await ap.waitForTimeout(700);
assert.deepEqual(await h.answerOf(ap, addr.id), { address: { formatted: "Nowhere Lane 99" }, source: "typed" });
ok("an address the service does not know is kept exactly as typed");
await ap.setViewportSize({ width: 390, height: 800 });
await ap.fill(input, "");
await ap.type(input, "Downing", { delay: 30 });
await ap.waitForSelector(`${A} [data-testid="rs-geo-hits"]`);
const box = await (await ap.$(`${A} [data-testid="rs-geo-hits"]`)).boundingBox();
const tap = await (await ap.$(`${A} [data-testid="rs-geo-hit"]`)).boundingBox();
assert.ok(box.x >= 0 && box.x + box.width <= 390, "the suggestions overflow a phone-width screen");
assert.ok(tap.height >= 44, `a suggestion is ${tap.height}px tall — too small to tap`);
ok(`at phone width the list fits the screen and each suggestion is ${Math.round(tap.height)}px tall`);
await ap.close();

await h.close();
console.log(`\n${n} checks passed`);
