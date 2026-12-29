/**
 * AREAS OF INTEREST, drawn in the Studio (December 2026 audit, P0): an Image Hotspot question gets named areas,
 * one is drawn by dragging on the image, renamed, recoded and deleted — and what is stored is what the click map
 * and the `…_A_<code>` variables read.
 *
 * Needs the Studio on :3000.   node scripts/click-areas-test.mjs
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { clickAreasOf, questionVariables } from "../packages/engine/dist/index.js";

const IMG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mNkYPhfz8DAwAAABQABAGmYpAAAAABJRU5ErkJggg==";
const h = await openHarness();
const { page } = h;
let n = 0;
const ok = (m) => { n++; console.log(`  ok   ${m}`); };

const q = await h.createFromPicker("hotspot", "hotspot.click");
await h.setQuestion(q.id, (x) => { x.settings.imageUrl = IMG; x.settings.maxSelections = 3; });
await h.goTab("Questions");
await page.click(`[data-qid="${q.id}"]`);
await page.waitForSelector('[data-testid="areas-editor"]');
ok("an Image Hotspot question shows the areas-of-interest editor");
assert.equal(await page.$('[data-testid="area-canvas"]'), null, "no canvas until there is an area to draw");

await page.click('[data-testid="area-add"]');
await page.waitForSelector('[data-testid="area-canvas"]');
await page.fill('[data-testid="area-label"]', "Buy button");
await (await page.$('[data-testid="area-canvas"]')).scrollIntoViewIfNeeded();
await page.waitForTimeout(150);
const box = await (await page.$('[data-testid="area-canvas"]')).boundingBox();
/* drag from (60%, 70%) to (90%, 85%) of the image */
await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.7);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.8, { steps: 4 });
await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.85, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(200);
let def = await h.readDef();
let areas = def.questions.find((x) => x.id === q.id).settings.areas;
assert.equal(areas.length, 1);
assert.equal(areas[0].label, "Buy button"); assert.equal(areas[0].code, "a1");
for (const [k, want] of [["x", 60], ["y", 70], ["w", 30], ["h", 15]]) assert.ok(Math.abs(areas[0][k] - want) <= 1.5, `${k} = ${areas[0][k]}, drawn at ${want}`);
ok(`an area drawn by dragging is stored in percentages of the image (${areas[0].x}, ${areas[0].y}, ${areas[0].w} × ${areas[0].h})`);

await h.goTab("Questions");
await page.click(`[data-qid="${q.id}"]`);
await page.waitForSelector('[data-testid="area-code"]');
await page.fill('[data-testid="area-code"]', "cta");
await page.click('[data-testid="area-add"]');
await page.fill('[data-testid="area-label"]', "Logo");
await page.waitForTimeout(150);
def = await h.readDef();
const stored = def.questions.find((x) => x.id === q.id);
assert.deepEqual(stored.settings.areas.map((a) => [a.code, a.label]), [["cta", "Buy button"], ["a1", "Logo"]]);
assert.deepEqual(clickAreasOf(stored).map((a) => a.code), ["cta", "a1"]);
const names = questionVariables(stored).map((v) => v.name);
for (const want of [`${stored.variableName}_A_cta`, `${stored.variableName}_A_a1`, `${stored.variableName}_FIRST`]) assert.ok(names.includes(want), `${want} is not in the variable dictionary: ${names.join(", ")}`);
ok("a recoded area and a second one give the variables _A_cta, _A_a1 and _FIRST");

await h.goTab("Questions");
await page.click(`[data-qid="${q.id}"]`);
await page.waitForSelector('[data-testid="area-pick-a1"]');
await page.click('[data-testid="area-pick-a1"]');
await page.click('[data-testid="area-delete"]');
await page.waitForTimeout(150);
def = await h.readDef();
assert.deepEqual(def.questions.find((x) => x.id === q.id).settings.areas.map((a) => a.code), ["cta"]);
ok("deleting an area removes it and nothing else");

const pv = await h.preview([q.id]);
assert.ok(await pv.$(`[data-qid="${q.id}"]`), "the question no longer renders for a respondent");
assert.equal(await pv.$(`[data-qid="${q.id}"] [data-testid^="area-"]`), null);
assert.doesNotMatch(await pv.textContent(`[data-qid="${q.id}"]`), /Buy button/);
ok("the respondent sees the image and nothing of the areas");
await pv.close();
await h.close();
console.log(`\n${n} checks passed`);
