/**
 * VISUAL LIST FILL BUILDER — browser checks on the Studio sandbox.
 *
 * The visual builder and the Advanced editor are two views of the same List Fill. This suite sets one up by
 * dragging (with a mouse and with a finger) and by the buttons, and after each step reads the survey definition
 * itself: source, item priorities, "only when" conditions and destinations are the thing being checked. The
 * preview is the real engine, so its rows are compared with what the configuration must give. It also proves that
 * a list set up by hand before this builder existed is drawn without being changed.
 * The counts endpoint is answered by the test; nothing here reaches a database.
 *
 * Needs the Studio on 3000.   node scripts/listfill-visual-test.mjs
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";

let passed = 0;
const ok = (msg) => { passed++; console.log(`  ok   ${msg}`); };
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;

const rule = (ref, operator, value) => ({ type: "rule", source: { kind: "question", ref }, operator, value });
const OLD_WHEN = { type: "group", op: "or", children: [rule("q_gender", "selected", "f"), rule("q_age", "gt", 60)] };
const OLD = {
  id: "lf_old", name: "OLD", enabled: true, source: { kind: "question", questionId: "q_brands", take: "selected" },
  selection: { count: { kind: "fixed", n: 1 }, method: "random", equalPriority: "random", afterTarget: "continue", afterMaximum: "next_priority", fallback: "random_eligible", weighted: false, allowDuplicates: false, fillToCount: true },
  tracking: { sampleLevel: true, respectQuotas: false, quotaIds: [], separateTestCounts: true, countOnCompleteOnly: false },
  options: [
    { code: "A", label: "Alpha", priority: 1, maximum: 50, eligible: true, eligibleWhen: OLD_WHEN },
    { code: "B", label: "Beta", priority: 2, eligible: true }, { code: "C", label: "Gamma", priority: 2, eligible: true },
  ],
  destinations: [{ questionId: "q_first", write: "answer", position: 1 }, { questionId: "q_second", write: "piping_only", position: 1 }],
  storeTrace: false,
};
const def = {
  meta: { id: "sandbox", code: "SANDBOX", title: "Visual list fill", version: "1.0" },
  questions: [
    { id: "q_brands", code: "Q1", variableName: "BRANDS", type: "multi_select", text: "Which brands do you use?", options: [{ code: "A", label: "Alpha" }, { code: "B", label: "Beta" }, { code: "C", label: "Gamma" }, { code: "D", label: "Delta" }] },
    { id: "q_first", code: "Q2", variableName: "FIRST", type: "single_select", text: "First brand to rate", options: [{ code: "x", label: "x" }] },
    { id: "q_second", code: "Q3", variableName: "SECOND", type: "single_select", text: "Second brand to rate", options: [{ code: "x", label: "x" }] },
    { id: "q_gender", code: "Q4", variableName: "GENDER", type: "single_select", text: "Gender", options: [{ code: "m", label: "Male" }, { code: "f", label: "Female" }] },
    { id: "q_age", code: "Q5", variableName: "AGE", type: "numeric", text: "Age" },
  ],
  listFills: [OLD],
  flow: [{ type: "page", id: "p1", title: "Page 1", questionIds: ["q_gender", "q_age", "q_brands", "q_first", "q_second"] }, { type: "end", id: "e1", status: "complete" }],
};

const h = await openHarness();
const page = h.page;
await page.route("**/api/surveys/sandbox/listfill?environment=*", (route) => route.fulfill({ status: 200, contentType: "application/json",
  body: JSON.stringify({ counts: { lf_old: { A: 12, B: 3 } }, completed: {}, available: true }) }));
await h.loadDef(def);

const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
const list = async (id) => (await h.readDef()).listFills.find((l) => l.id === id);
const openLists = async () => { await h.goTab("JSON"); await h.goTab("List Fill"); await page.waitForSelector('[data-testid="lf-add"]'); };
const drag = (from, to, targetPosition) => page.dragAndDrop(`${from} .drag-grip`, to, targetPosition ? { targetPosition } : {});
const cdp = await page.context().newCDPSession(page);
const centre = async (sel, at) => { const b = await page.locator(sel).first().boundingBox(); return { x: b.x + (at?.x ?? b.width / 2), y: b.y + (at?.y ?? b.height / 2) }; };
const touchDrag = async (from, to, at) => {
  await page.locator(from).first().scrollIntoViewIfNeeded();
  const a = await centre(from);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: a.x, y: a.y }] });
  const b = await centre(to, at);
  for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};

/* ------------------------------------------------------------ the two views */
console.log("\nTWO VIEWS");
await openLists();
assert.equal(await page.getAttribute('[data-testid="lf-mode-advanced-lf_old"]', "aria-selected"), "true");
assert.ok(await page.$('[data-testid="lf-grid-lf_old"]'));
ok("a list that is already set up opens in the Advanced editor, with its grid and counts, as before");
await page.click('[data-testid="lf-add"]');
await page.waitForSelector('[data-testid^="lf-visual-"]');
const ID = (await page.getAttribute('[data-testid^="lf-visual-"]', "data-testid")).replace("lf-visual-", "");
const V = `[data-testid="lf-visual-${ID}"]`;
const pq = (code) => `${V} [data-testid="lv-question"][data-question="${code}"]`;
const item = (code) => `${V} [data-testid="lv-item"][data-code="${code}"]`;
const items = () => page.$$eval(`${V} [data-testid="lv-item"]`, (els) => els.map((e) => e.dataset.code));
const fields = () => page.$$eval(`${V} [data-testid="lv-field"]`, (els) => els.map((e) => e.dataset.question));
const result = () => page.$$eval(`${V} [data-testid="lv-result-row"]`, (els) => els.map((e) => `${e.dataset.position}:${e.dataset.code}${e.textContent.replace(/\s+/g, " ").match(/→ (Q\d(?:, Q\d)*)/)?.[1] ? `→${e.textContent.match(/→ (Q\d(?:, Q\d)*)/)[1]}` : ""}`));
assert.match((await texts(`${V} [data-testid="lv-drop-source"]`))[0], /Drop a question here/);
ok("a new list opens in the Visual builder: reads from → items → fills, with nothing chosen yet");

/* ------------------------------------------------------------ source and items */
console.log("\nSOURCE AND ITEMS");
await drag(pq("Q1"), `${V} [data-testid="lv-drop-source"]`);
await page.waitForSelector(item("A"));
assert.deepEqual(await items(), ["A", "B", "C", "D"]);
assert.match((await texts(`${V} [data-testid="lv-note"]`))[0], /now reads Q1/);
let lf = await list(ID);
assert.deepEqual(lf.source, { kind: "question", questionId: "q_brands", take: "selected" });
assert.deepEqual(lf.options.map((o) => [o.code, o.priority ?? null]), [["A", null], ["B", null], ["C", null], ["D", null]]);
ok("dragging Q1 onto 'Reads from' makes it the source and lists its four answers as items");

await openLists();
await page.click(`${pq("Q5")} [data-testid="lv-use-source"]`, { force: true }).catch(() => {});
assert.equal(await page.isDisabled(`${pq("Q5")} [data-testid="lv-use-source"]`), true);
ok("a question with no answers to list cannot be the source");

await drag(`${item("C")} .lv-item-top`, item("A"), { x: 200, y: 4 });
lf = await list(ID);
assert.deepEqual(lf.options.map((o) => `${o.code}${o.priority}`), ["A2", "B3", "C1", "D4"]);
await openLists();
assert.deepEqual(await items(), ["C", "A", "B", "D"]);
ok("dragging Gamma above Alpha writes priority 1, 2, 3, 4 in the new order; the rows themselves do not move");
await page.click(`${item("C")} [data-testid="lv-down"]`);
assert.deepEqual(await items(), ["A", "C", "B", "D"]);
await touchDrag(`${item("D")} .drag-grip`, item("B"), { x: 200, y: 4 });
await page.waitForTimeout(150);
assert.deepEqual(await items(), ["A", "C", "D", "B"]);
ok("the ↓ button and a touch drag by the grip reorder items the same way");

/* ------------------------------------------------------------ the fields */
console.log("\nFIELDS");
await drag(pq("Q2"), `${V} [data-testid="lv-drop-fields"]`);
await page.selectOption(`${V} [data-testid="lv-add-field"]`, "q_second");
assert.deepEqual(await fields(), ["Q2", "Q3"]);
await page.click(`${pq("Q2")} [data-testid="lv-use-field"]`);
assert.match((await texts(`${V} [data-testid="lv-note"]`))[0], /already receives an item/);
await page.click(`${pq("Q1")} [data-testid="lv-use-field"]`);
assert.match((await texts(`${V} [data-testid="lv-note"]`))[0], /cannot fill the question it reads from/);
ok("questions are added as fields by dragging or from the menu; the same field twice, or the source itself, is refused in words");
await drag(`${V} [data-testid="lv-field"][data-question="Q3"] .lv-item-top`, `${V} [data-testid="lv-field"][data-question="Q2"]`, { x: 150, y: 4 });
assert.deepEqual(await fields(), ["Q3", "Q2"]);
await page.fill(`${V} [data-testid="lv-count"]`, "2");
await page.press(`${V} [data-testid="lv-count"]`, "Tab");
lf = await list(ID);
assert.deepEqual(lf.destinations.map((d) => [d.questionId, d.write, d.position ?? null]), [["q_second", "answer", null], ["q_first", "answer", null]]);
assert.equal(lf.selection.count.n, 2);
ok("dragging a field reorders them: Q3 now receives the 1st item, Q2 the 2nd; two items are given");

/* ------------------------------------------------------------ only when, and the preview */
console.log("\nONLY WHEN, AND THE PREVIEW");
await openLists();
assert.deepEqual(await result(), ["1:A→Q3", "2:C→Q2"]);
ok("the preview runs the engine for one respondent who chose everything: Alpha goes to Q3, Gamma to Q2");
await page.selectOption(`${item("A")} [data-testid="lv-when-add"]`, "q_gender");
await page.waitForSelector(`${V} [data-testid="qv-picker"]`);
await page.check(`${V} [data-testid="qv-opt-f"]`);
await page.click(`${V} [data-testid="qv-apply"]`);
assert.match((await texts(`${item("A")} [data-testid="lv-when-text"]`))[0], /only when Q4: Female/);
assert.deepEqual(await result(), ["1:C→Q3", "2:D→Q2"]);
assert.match((await texts(`${V} [data-testid="lv-result-skipped"][data-code="A"]`))[0], /not Alpha/);
await page.selectOption(`${V} [data-testid="lv-try-answer-Q4"]`, "f");
assert.deepEqual(await result(), ["1:A→Q3", "2:C→Q2"]);
await page.uncheck(`${V} [data-testid="lv-try-C"]`);
assert.deepEqual(await result(), ["1:A→Q3", "2:D→Q2"]);
if (shots) await page.locator(`[data-testid="lf-${ID}"]`).screenshot({ path: `${shots}/listfill.png` });
lf = await list(ID);
assert.deepEqual(lf.options[0].eligibleWhen, rule("q_gender", "selected", "f"));
ok("'only when Q4: Female' on Alpha is the item's ordinary eligibility condition; the preview follows the answers given to it");

await openLists();
await drag(pq("Q5"), `${item("B")} .lv-when`);
await page.waitForSelector(`${V} [data-testid="qv-picker"]`);
await page.fill(`${V} [data-testid="qv-min"]`, "18");
await page.fill(`${V} [data-testid="qv-max"]`, "34");
await page.click(`${V} [data-testid="qv-apply"]`);
assert.match((await texts(`${item("B")} [data-testid="lv-when-text"]`))[0], /only when Q5: 18–34/);
await page.click(`${item("A")} [data-testid="lv-when-clear"]`);
await page.uncheck(`${item("D")} [data-testid="lv-allowed"]`);
lf = await list(ID);
assert.equal("eligibleWhen" in lf.options[0], false);
assert.deepEqual([lf.options[1].eligibleWhen.operator, lf.options[1].eligibleWhen.value, lf.options[1].eligibleWhen.value2], ["between", 18, 34]);
assert.equal(lf.options[3].eligible, false);
ok("a question dragged onto an item sets its condition (an age range here); a condition can be removed; an item can be switched off");

/* ------------------------------------------------------------ in step with Advanced */
console.log("\nIN STEP WITH THE ADVANCED EDITOR");
await openLists();
assert.equal(await page.getAttribute(`[data-testid="lf-mode-visual-${ID}"]`, "aria-selected"), "true");
ok("the editor chosen for a list is remembered after leaving the screen");
await page.click(`[data-testid="lf-mode-advanced-${ID}"]`);
const grid = `[data-testid="lf-grid-${ID}"]`;
assert.deepEqual(await page.$$eval(`${grid} tbody tr[data-code]`, (rows) => rows.map((r) => `${r.dataset.code}${r.querySelector('[data-col="priority"] input').value}`)), ["A1", "C2", "D3", "B4"]);
assert.ok(await page.$(`[data-testid="lf-eligible-when-${ID}-B"].has-logic`));
assert.equal(await page.isChecked(`[data-testid="lf-eligible-${ID}-D"]`), false);
await page.fill(`${grid} tr[data-code="A"] [data-col="priority"] input`, "9");
await page.press(`${grid} tr[data-code="A"] [data-col="priority"] input`, "Tab");
await page.click(`[data-testid="lf-mode-visual-${ID}"]`);
assert.deepEqual(await items(), ["C", "D", "B", "A"]);
ok("the Advanced grid shows the priorities, condition and switch set visually; a priority typed there reorders the picture");

/* ------------------------------------------------------------ a list set up by hand */
console.log("\nA LIST SET UP BEFORE THIS BUILDER");
const before = JSON.stringify(await list("lf_old"));
await openLists();
await page.click('[data-testid="lf-mode-visual-lf_old"]');
const O = '[data-testid="lf-visual-lf_old"]';
assert.match((await texts(`${O} [data-testid="lv-unordered"]`))[0], /picks by random, so the order below is not what decides/);
assert.equal((await page.$$(`${O} [data-testid="lv-tied"]`)).length, 2);
assert.match((await texts(`${O} [data-testid="lv-when-advanced"]`))[0], /only when .*Female.*OR/i);
assert.match((await texts(`${O} [data-testid="lv-positions-by-hand"]`))[0], /set by hand/);
assert.equal((await page.$$(`${O} [data-testid="lv-field"] .drag-grip`)).length, 0);
assert.match((await texts(`${O} [data-testid="lv-item"][data-code="A"] [data-testid="lv-given"]`))[0], /given 12 of at most 50/);
assert.deepEqual(await page.$$eval(`${O} [data-testid="lv-field"] .lv-rank`, (els) => els.map((e) => e.textContent)), ["1", "1"]);
if (shots) await page.locator('[data-testid="lf-lf_old"]').screenshot({ path: `${shots}/listfill-old.png` });
assert.equal(JSON.stringify(await list("lf_old")), before);
ok("it is drawn as it is: random picking named, shared places marked, a condition written in Advanced shown in words, hand-set positions not draggable, counts shown; looking changes nothing");
await openLists();
await page.click(`${O} [data-testid="lv-use-order"]`);
await page.waitForSelector(`${O} [data-testid="lv-ties"]`);
await page.click(`${O} [data-testid="lv-item"][data-code="C"] [data-testid="lv-up"]`);
assert.match((await texts(`${O} [data-testid="lv-note"]`))[0], /Every item now has its own place/);
const old = await list("lf_old");
assert.equal(old.selection.method, "priority_quota");
assert.deepEqual(old.options.map((o) => `${o.code}${o.priority}`), ["A1", "B3", "C2"]);
assert.deepEqual(old.options[0].eligibleWhen, OLD_WHEN);
assert.deepEqual([old.options[0].maximum, old.destinations], [50, OLD.destinations]);
ok("'Pick in the order below' switches the method; moving an item says that shared places end; the hand-written condition, the maximum and the positions are untouched");

/* ------------------------------------------------------------ narrow screens */
console.log("\nNARROW SCREENS");
await openLists();
for (const [w, hgt] of [[820, 1100], [390, 800]]) {
  await page.setViewportSize({ width: w, height: hgt });
  await page.waitForTimeout(250);
  const over = await page.$eval(`[data-testid="lf-${ID}"]`, (cardEl) => {
    const right = cardEl.getBoundingClientRect().right;
    return [...cardEl.querySelectorAll(".lv-col, .lv-item, .qv-panel, .lv-preview, .lv-item-top")].filter((e) => e.getBoundingClientRect().right > right + 1).length;
  });
  assert.equal(over, 0, `nothing sticks out of the list's card at ${w}px`);
  if (shots) await page.locator(`[data-testid="lf-${ID}"]`).screenshot({ path: `${shots}/listfill-narrow-${w}.png` });
}
await page.setViewportSize({ width: 1700, height: 1150 });
ok("at 820 px and 390 px the three steps stack top to bottom and nothing sticks out of the card");

console.log(`\n${passed} checks passed`);
await h.close();
