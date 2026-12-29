/**
 * THE TEXT HIGHLIGHTER, end to end in the browser (December 2026 audit, P0).
 *
 *   Studio: it is in the library; the passage, the unit, the comments and each tag's direction are set
 *       ↓
 *   Respondent: tap words, change tag, re-tag, remove, clear, comment, "nothing stands out", whole sentences,
 *               keyboard, a phone-width screen, the required message
 *       ↓
 *   one stored shape — word positions, tag, comment, the hash of the passage — whatever was used to make it
 *
 * Needs Studio on :3000 and the respondent app on :3001.   node scripts/text-highlighter-test.mjs
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { passageTokens, flattenVariables, createResponseState, questionVariables } from "../packages/engine/dist/index.js";
import { SurveyDefinition } from "../packages/schema/dist/index.js";

const PASSAGE = "Our new oat bar is baked fresh every morning. It has 40% less sugar! Would you try it?";
const h = await openHarness();
const { page } = h;
let n = 0;
const ok = (m) => { n++; console.log(`  ok   ${m}`); };

console.log("\nSTUDIO — in the library, and set up");
const q = await h.createFromPicker("text", "text.highlighter");
assert.equal(q.type, "text_highlight");
assert.deepEqual(q.options.map((o) => o.code), ["like", "dislike"]);
ok("Text Highlighter is offered under Text / Open End and arrives with Like and Dislike");
await h.goTab("Questions");
await page.click(`[data-qid="${q.id}"]`);
await page.waitForSelector('[data-testid="hl-settings"]');
await page.fill('[data-testid="hl-passage"]', PASSAGE);
await page.waitForTimeout(150);
assert.match(await page.textContent('[data-testid="hl-passage-stats"]'), /18 words in 3 sentences/);
await page.selectOption('[data-testid="hl-notes"]', "optional");
assert.equal(await page.$eval('[data-testid="hl-valence-like"]', (e) => e.value), "1");
assert.equal(await page.$eval('[data-testid="hl-valence-dislike"]', (e) => e.value), "-1");
await page.waitForTimeout(150);
let def = await h.readDef();
let stored = def.questions.find((x) => x.id === q.id);
assert.equal(stored.settings.passage, PASSAGE);
assert.equal(stored.settings.highlightNotes, "optional");
const hash = passageTokens(stored).hash;
ok("the passage is counted as typed (18 words, 3 sentences); comments set to optional; Like counts as liked, Dislike as disliked");
const names = questionVariables(stored).map((v) => v.name);
for (const want of ["_N", "_TEXT", "_NOTES", "_like_N", "_dislike_N", "_S1", "_S2", "_S3"]) assert.ok(names.includes(stored.variableName + want), `${want} is not declared`);
ok("the variable dictionary declares the counts, the marked text, the comments and a flag per sentence");

console.log("\nRESPONDENT — words");
const Q = `[data-qid="${q.id}"]`;
const word = (i) => `${Q} [data-testid="rs-hl-word"][data-i="${i}"]`;
let pv = await h.preview([q.id], (d) => { d.questions.find((x) => x.id === q.id).required = true; });
const errors = [];
pv.on("pageerror", (e) => errors.push(String(e)));
await pv.waitForSelector(`${Q} [data-testid="rs-hl-text"]`);
assert.equal((await pv.$$(`${Q} [data-testid="rs-hl-word"]`)).length, 18);
assert.equal((await pv.textContent(`${Q} [data-testid="rs-hl-text"]`)).trim(), PASSAGE, "the passage is not shown exactly as written");
assert.equal(await pv.getAttribute(`${Q} [data-testid="rs-hl-tag-like"]`, "aria-checked"), "true");
ok("the passage is shown exactly as written, 18 words each a control, Like chosen to begin with");

/* a mouse press on "baked" dragged to "fresh" marks the run */
const b5 = await (await pv.$(word(5))).boundingBox(), b6 = await (await pv.$(word(6))).boundingBox();
await pv.mouse.move(b5.x + b5.width / 2, b5.y + b5.height / 2);
await pv.mouse.down();
await pv.mouse.move(b6.x + b6.width / 2, b6.y + b6.height / 2, { steps: 5 });
await pv.mouse.up();
await pv.waitForTimeout(150);
assert.deepEqual(await h.answerOf(pv, q.id), { h: hash, marks: [{ s: 5, e: 6, tag: "like" }] });
assert.equal(await pv.getAttribute(word(5), "aria-pressed"), "true");
assert.match(await pv.getAttribute(word(5), "aria-label"), /baked, highlighted, Like/);
ok("pressing on “baked” and dragging to “fresh” makes one Like mark of the two words");

await pv.click(`${Q} [data-testid="rs-hl-tag-dislike"]`);
for (const i of [11, 12, 13]) await pv.click(word(i));
await pv.waitForTimeout(150);
assert.deepEqual((await h.answerOf(pv, q.id)).marks, [{ s: 5, e: 6, tag: "like" }, { s: 11, e: 13, tag: "dislike" }]);
assert.match(await pv.textContent(`${Q} [data-testid="rs-hl-count"]`), /2 highlights/);
ok("with Dislike chosen, three neighbouring words clicked one by one become one Dislike mark");

await pv.click(word(6));                                  // Dislike chosen, "fresh" is Like → re-tagged
await pv.waitForTimeout(120);
assert.deepEqual((await h.answerOf(pv, q.id)).marks, [{ s: 5, e: 5, tag: "like" }, { s: 6, e: 6, tag: "dislike" }, { s: 11, e: 13, tag: "dislike" }]);
await pv.click(word(6));                                  // same tag again → removed
await pv.waitForTimeout(120);
assert.deepEqual((await h.answerOf(pv, q.id)).marks, [{ s: 5, e: 5, tag: "like" }, { s: 11, e: 13, tag: "dislike" }]);
ok("clicking a marked word with another tag chosen re-tags it; with the same tag it is unmarked");

console.log("\nRESPONDENT — comments, keyboard, nothing stands out");
const notes = await pv.$$(`${Q} [data-testid="rs-hl-note"]`);
assert.equal(notes.length, 2, "a comment box per mark");
assert.match(await pv.textContent(`${Q} [data-testid="rs-hl-notes"]`), /“40% less sugar” · Dislike/);
await notes[1].fill("what does 40% of nothing mean");
await pv.waitForTimeout(150);
assert.deepEqual((await h.answerOf(pv, q.id)).marks[1], { s: 11, e: 13, tag: "dislike", note: "what does 40% of nothing mean" });
ok("each mark gets a comment box quoting its words; the comment is stored on the mark");

await pv.focus(word(14));
await pv.keyboard.press("Enter");
await pv.keyboard.press("ArrowRight");
await pv.keyboard.press(" ");
await pv.waitForTimeout(150);
assert.deepEqual((await h.answerOf(pv, q.id)).marks.slice(-1)[0], { s: 14, e: 15, tag: "dislike" });
assert.equal((await h.answerOf(pv, q.id)).marks[1].note, "what does 40% of nothing mean", "adding a mark lost an earlier comment");
ok("Enter marks a word, → moves to the next, Space marks it — and the earlier comment is kept");

await pv.check(`${Q} [data-testid="rs-hl-none"]`);
await pv.waitForTimeout(150);
assert.deepEqual(await h.answerOf(pv, q.id), { h: hash, marks: [], none: true });
assert.equal((await pv.$$(`${Q} [data-testid="rs-hl-word"][aria-pressed="true"]`)).length, 0);
await pv.uncheck(`${Q} [data-testid="rs-hl-none"]`);
await pv.waitForTimeout(150);
assert.equal(await h.answerOf(pv, q.id), undefined);
ok("“Nothing stands out” replaces the marks with an answer of its own; unticking it leaves no answer");

await h.next(pv);
await pv.waitForTimeout(300);
assert.match(await pv.textContent(Q), /Please highlight at least one part of the text, or choose “Nothing stands out”/);
ok("required and untouched: the page says to highlight something or choose “Nothing stands out”");
await pv.click(word(2));
await pv.waitForTimeout(120);
await pv.click(`${Q} [data-testid="rs-hl-clear"]`);
await pv.waitForTimeout(120);
assert.equal(await h.answerOf(pv, q.id), undefined);
ok("Clear all removes every mark");

console.log("\nRESPONDENT — a phone, by touch");
await pv.close();
const phone = await h.browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
{
  const d = await h.readDef();
  d.flow = [{ type: "page", id: "p1", questionIds: [q.id] }, { type: "end", id: "e1", status: "complete" }];
  const { openPreview } = await import("./lib/preview.mjs");
  pv = await openPreview(phone, process.env.RUNTIME_URL ?? "http://localhost:3001", { definition: d });
}
await pv.waitForSelector(`${Q} [data-testid="rs-hl-text"]`);
const box = await (await pv.$(`${Q} [data-testid="rs-hl-text"]`)).boundingBox();
assert.ok(box.x >= 0 && box.x + box.width <= 390, "the passage overflows a phone-width screen");
const tagBox = await (await pv.$(`${Q} [data-testid="rs-hl-tag-like"]`)).boundingBox();
assert.ok(tagBox.height >= 44, `a tag button is ${tagBox.height}px tall`);
await pv.tap(word(2)); await pv.tap(word(3));
await pv.waitForTimeout(150);
assert.deepEqual(await h.answerOf(pv, q.id), { h: hash, marks: [{ s: 2, e: 3, tag: "like" }] });
const w8 = await (await pv.$(word(8))).boundingBox();
await pv.touchscreen.tap(w8.x + 2, w8.y + 2);
await pv.waitForTimeout(100);
assert.deepEqual((await h.answerOf(pv, q.id)).marks, [{ s: 2, e: 3, tag: "like" }, { s: 8, e: 8, tag: "like" }], "a tap marks one word, and only one");
ok("at phone width the passage fits, the tag buttons are 44px tall, and a tap marks exactly one word");
await pv.close(); await phone.close();

console.log("\nRESPONDENT — whole sentences, and a plain highlighter");
await h.setQuestion(q.id, (x) => { x.settings.highlightUnit = "sentence"; x.settings.highlightNotes = "off"; x.options = []; });
pv = await h.preview([q.id]);
await pv.waitForSelector(`${Q} [data-testid="rs-hl-text"]`);
assert.equal(await pv.$(`${Q} [data-testid^="rs-hl-tag-"]`), null, "no tags, no tag buttons");
await pv.click(word(11));
await pv.waitForTimeout(150);
assert.deepEqual(await h.answerOf(pv, q.id), { h: hash, marks: [{ s: 9, e: 13 }] });
assert.equal(await pv.$(`${Q} [data-testid="rs-hl-notes"]`), null);
await pv.click(word(9));
await pv.waitForTimeout(150);
assert.equal(await h.answerOf(pv, q.id), undefined);
ok("in sentence mode a click takes the whole sentence, and again removes it; with no tags the mark has none");
await pv.click(word(0));
await pv.waitForTimeout(150);
const answer = await h.answerOf(pv, q.id);
await pv.close();

console.log("\nDATA — what the answer writes");
def = SurveyDefinition.parse(await h.readDef());
const state = createResponseState(def, { sessionId: "s-1234567890abcdef" });
state.answers = { [q.id]: answer };
const flat = flattenVariables(def, state);
const V = def.questions.find((x) => x.id === q.id).variableName;
assert.equal(flat[`${V}_N`], 1); assert.equal(flat[`${V}_WORDS`], 9);
assert.equal(flat[`${V}_TEXT`], "Our new oat bar is baked fresh every morning");
assert.equal(flat[`${V}_S1`], 1); assert.equal(flat[`${V}_S2`], 0); assert.equal(flat[`${V}_STALE`], 0);
ok("the answer made in the browser flattens to the counts, the marked sentence and the sentence flags");
assert.deepEqual(errors, [], "the respondent page threw");
ok("the respondent page raised no error");

await h.close();
console.log(`\n${n} checks passed`);
