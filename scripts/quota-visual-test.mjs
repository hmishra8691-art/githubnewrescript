/**
 * VISUAL QUOTA BUILDER — browser checks on the Studio sandbox.
 *
 * The visual builder and Advanced logic are two editors of the same quota cells. This suite builds a quota by
 * dragging questions and by the buttons, and after each step reads the survey definition itself: the cells and
 * their conditions are the thing being checked, not only what the screen says. It also proves that switching
 * editors changes nothing, and that a cell the visual builder cannot draw is left exactly as it was written.
 * The counts endpoint is mocked; nothing here reaches a database.
 *
 * Needs the Studio on 3000.   node scripts/quota-visual-test.mjs
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";

let passed = 0;
const ok = (msg) => { passed++; console.log(`  ok   ${msg}`); };
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;

const rule = (ref, operator, value) => ({ type: "rule", source: { kind: "question", ref }, operator, value });
const OR_CELL = { id: "lg_or", label: "Men or 45+", limit: 30, limitType: "count", when: { type: "group", op: "or", children: [rule("q_gender", "selected", 1), rule("q_age", "selected", 4)] } };
const def = {
  meta: { id: "sandbox", code: "SANDBOX", title: "Visual quotas", version: "1.0" },
  questions: [
    { id: "q_gender", code: "Q1", variableName: "GENDER", type: "single_select", text: "Gender", options: [{ code: 1, label: "Male" }, { code: 2, label: "Female" }] },
    { id: "q_age", code: "Q2", variableName: "AGE", type: "single_select", text: "Age group", options: [{ code: 1, label: "18–24" }, { code: 2, label: "25–34" }, { code: 3, label: "35–44" }, { code: 4, label: "45+" }] },
    { id: "q_emp", code: "Q3", variableName: "EMP", type: "single_select", text: "Employment status", options: [{ code: 1, label: "Employed" }, { code: 2, label: "Unemployed" }] },
    { id: "q_brands", code: "Q4", variableName: "BRANDS", type: "multi_select", text: "Brands used", options: [{ code: 1, label: "Alpha" }, { code: 2, label: "Beta" }, { code: 3, label: "Gamma" }] },
    { id: "q_income", code: "Q5", variableName: "AGE_EXACT", type: "numeric", text: "Exact age" },
    { id: "q_grid", code: "Q6", variableName: "GRID", type: "matrix_single", text: "Rate each", options: [{ code: 1, label: "Low" }, { code: 2, label: "High" }], rows: [{ code: "a", label: "A" }] },
    { id: "q_joined", code: "Q7", variableName: "JOINED", type: "date", text: "Date joined" },
    { id: "q_city", code: "Q8", variableName: "CITY", type: "open_text", text: "City" },
  ],
  quotas: [
    { id: "q_main", name: "Main", mode: "hard", cells: [], onFull: { kind: "terminate" }, countStatus: ["complete"] },
    { id: "q_extra", name: "Extra", mode: "hard", cells: [], onFull: { kind: "terminate" }, countStatus: ["complete"] },
    { id: "q_legacy", name: "Legacy", mode: "hard", onFull: { kind: "terminate" }, countStatus: ["complete"], cells: [
      { id: "lg_f", label: "Women", limit: 20, limitType: "count", when: rule("q_gender", "selected", 2) },
      OR_CELL,
    ] },
  ],
  flow: [{ type: "page", id: "p1", title: "Page 1", questionIds: ["q_gender", "q_age", "q_emp", "q_brands", "q_income", "q_grid", "q_joined", "q_city"] }, { type: "end", id: "e1", status: "complete" }],
};

const h = await openHarness();
const page = h.page;
await page.route("**/api/surveys/sandbox/quotas?environment=*", (route) => route.fulfill({ status: 200, contentType: "application/json",
  body: JSON.stringify({ counts: { q_legacy: { lg_f: 7, lg_or: 3 } }, updatedAt: {}, environment: "TEST", perEnvironment: true }) }));
await h.loadDef(def);

const card = (id) => `[data-quota-logic-id="${id}"]`;
const main = card("q_main"), legacy = card("q_legacy"), extra = card("q_extra");
/* dragging is by pointer events: a mouse drag from the grip, or (further down) a finger */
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
const openLogic = async () => {
  await h.goTab("JSON");   // leave the Quotas screen first, so this is always a fresh visit to it
  await h.goTab("Quotas");
  await page.waitForSelector('[data-testid="quota-dashboard"]');
  await page.click('[data-testid="quota-open-logic"]');
  await page.waitForSelector(main);
};
const quota = async (id) => (await h.readDef()).quotas.find((q) => q.id === id);
const labels = (q) => q.cells.map((c) => c.label);
const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
const question = (code) => `${main} [data-testid="qv-question"][data-question="${code}"]`;
const node = (scope, label) => `${scope} [data-testid="qv-node"]:has(> div > .qv-head .qv-opts:text-is("${label}"))`;
const pick = async (scope, codes, how) => {
  await page.waitForSelector(`${scope} [data-testid="qv-picker"]`);
  if (codes) { await page.click(`${scope} [data-testid="qv-none"]`); for (const c of codes) await page.check(`${scope} [data-testid="qv-opt-${c}"]`); }
  if (how) await page.check(`${scope} [data-testid="qv-${how}"]`);
  await page.click(`${scope} [data-testid="qv-apply"]`);
  await page.waitForSelector(`${scope} [data-testid="qv-picker"]`, { state: "detached" });
};
const shot = async (name) => { if (shots) await page.locator(main).screenshot({ path: `${shots}/${name}.png` }); };

/* ------------------------------------------------------------ the two modes */
console.log("\nTWO MODES");
await openLogic();
assert.equal(await page.getAttribute(`${main} [data-testid="quota-mode-visual"]`, "aria-selected"), "true");
assert.ok(await page.$(`${main} [data-testid="quota-visual"]`));
assert.match((await texts(`${main} [data-testid="qv-empty"]`))[0], /No cells yet/);
ok("a quota with nothing the visual builder cannot draw opens in the Visual builder");
assert.equal(await page.getAttribute(`${legacy} [data-testid="quota-mode-advanced"]`, "aria-selected"), "true");
assert.equal(await page.$(`${legacy} [data-testid="quota-visual"]`), null);
ok("a quota holding a cell it cannot draw opens in Advanced logic, the editor that was there before");

assert.deepEqual(await page.$$eval(`${main} [data-testid="qv-question"]`, (els) => els.map((e) => e.dataset.question)), ["Q1", "Q2", "Q3", "Q4", "Q5", "Q7", "Q8"]);
assert.match((await texts(question("Q4")))[0], /multi-select/);
assert.match((await texts(question("Q5")))[0], /number/);
await page.click(`${main} [data-testid="qv-unusable-toggle"]`);
assert.match((await texts(`${main} [data-testid="qv-unusable"]`))[0], /Q6: a grid or ranking/);
ok("the panel offers option, number, date and text questions, and names the grid that cannot be used, with the reason");
await page.fill(`${main} input[aria-label="Search questions"]`, "employ");
assert.deepEqual(await page.$$eval(`${main} [data-testid="qv-question"]`, (els) => els.map((e) => e.dataset.question)), ["Q3"]);
await page.fill(`${main} input[aria-label="Search questions"]`, "");
ok("the question panel can be searched");

/* ------------------------------------------------------------ drag and drop */
console.log("\nDRAG AND DROP");
await drag(question("Q1"), `${main} [data-testid="qv-drop-root"]`);
await pick(main);
assert.deepEqual(await texts(`${main} [data-testid="qv-node"] > div > .qv-head .qv-opts`), ["Male", "Female"]);
let q = await quota("q_main");
assert.deepEqual(q.cells.map((c) => c.when), [rule("q_gender", "selected", "1"), rule("q_gender", "selected", "2")]);
ok("dragging Gender onto 'Add cells' and confirming writes two ordinary cells: Gender is Male, Gender is Female");

await openLogic();
await drag(question("Q2"), `${node(main, "Female")} > [data-drop]`);
await pick(main, [2]);
q = await quota("q_main");
assert.deepEqual(labels(q), ["Male", "Female · 25–34"]);
ok("dragging Age onto the Female card nests it there: Female is replaced by Female · 25–34, Male is untouched");

await openLogic();
await page.selectOption(`${node(main, "25–34")} [data-testid="qv-nest"]`, "q_emp");
await pick(main, [1]);
await shot("nested");
q = await quota("q_main");
assert.deepEqual(labels(q), ["Male", "Female · 25–34 · Employed"]);
assert.deepEqual(q.cells[1].when, { type: "group", op: "and", children: [rule("q_gender", "selected", "2"), rule("q_age", "selected", "2"), rule("q_emp", "selected", "1")] });
ok("the brief's example, by the 'split by' menu: Gender = Female AND Age = 25–34 AND Employment = Employed");

await openLogic();
assert.equal(await page.getAttribute(`${main} [data-testid="quota-mode-visual"]`, "aria-selected"), "true");
assert.deepEqual(await page.$$eval(`${main} [data-testid="qv-node"]`, (els) => els.map((e) => e.dataset.leaf)), ["1", "0", "0", "1"]);
const depth = await page.$$eval(`${main} [data-testid="qv-node"]`, (els) => Math.max(...els.map((e) => { let d = 0, p = e.parentElement; while (p) { if (p.dataset?.testid === "qv-node") d++; p = p.parentElement; } return d; })));
assert.equal(depth, 2);
const preview = (await texts(`${main} [data-testid="qv-preview"] tbody tr`));
assert.equal(preview.length, 2);
const logic = (await texts(`${main} [data-testid="qv-preview"] tbody tr td.mono`))[1];
assert.match(logic, /Female.*25–34.*Employed/);
assert.match(logic, /\band\b/i);
ok("reopened, the tree is drawn three levels deep from the cells alone, and the live preview reads the generated logic back in words");

await drag(question("Q1"), `${node(main, "25–34")} > [data-drop]`);
assert.match((await texts(`${main} [data-testid="qv-note"]`))[0], /Q1 is already part of this branch/);
assert.equal(await page.$(`${main} [data-testid="qv-picker"]`), null);
ok("a question already on a branch cannot be dropped on it again; the reason is shown and nothing changes");

/* ------------------------------------------------------------ in step with Advanced logic */
console.log("\nIN STEP WITH ADVANCED LOGIC");
const before = JSON.stringify((await quota("q_main")).cells);
await openLogic();
await page.click(`${main} [data-testid="quota-mode-advanced"]`);
assert.equal(await page.$(`${main} [data-testid="quota-visual"]`), null);
const advLabels = await page.$$eval(`${main} > .card`, (cards) => cards.map((c) => c.querySelector("input").value));
assert.deepEqual(advLabels, ["Male", "Female · 25–34 · Employed"]);
await page.click(`${main} [data-testid="quota-mode-visual"]`);
await page.click(`${main} [data-testid="quota-mode-advanced"]`);
await page.click(`${main} [data-testid="quota-mode-visual"]`);
assert.equal(JSON.stringify((await quota("q_main")).cells), before);
ok("Advanced logic shows the same two cells, and switching back and forth changes nothing in the survey");

await openLogic();
await page.click(`${main} [data-testid="quota-mode-advanced"]`);
await page.locator(`${main} > .card`).first().locator("input").first().fill("Men, all ages");
await page.click(`${main} [data-testid="quota-add-cell"]`);
await page.click(`${main} [data-testid="quota-mode-visual"]`);
assert.deepEqual(await page.$$eval(`${main} [data-testid="qv-cell"] input.qv-label`, (els) => els.map((e) => e.value)), ["Cell 3", "Men, all ages", "Female · 25–34 · Employed"]);
assert.ok(await page.$(`${main} [data-testid="qv-everyone"]`));
ok("a name typed and a cell added in Advanced logic are there in the Visual builder (the new cell as 'Everyone', ready to be split)");
await page.selectOption(`${main} [data-testid="qv-everyone"] [data-testid="qv-nest"]`, "q_age");
await pick(main, [4]);
await page.fill(`${node(main, "45+")} [data-testid="qv-limit"]`, "35");
await page.press(`${node(main, "45+")} [data-testid="qv-limit"]`, "Tab");
q = await quota("q_main");
assert.deepEqual(q.cells.map((c) => `${c.label}:${c.limit}`), ["Men, all ages:50", "Female · 25–34 · Employed:50", "45+:35"]);
await openLogic();
await page.click(`${main} [data-testid="quota-mode-advanced"]`);
assert.match((await texts(`${main} > .card`))[2], /45\+/);
assert.deepEqual(await page.$$eval(`${main} > .card`, (cards) => cards.map((c) => c.querySelectorAll("input")[1].value)), ["50", "50", "35"]);
ok("and the other way: a cell split and given a limit in the Visual builder is that cell, with that limit and condition, in Advanced logic");

/* ------------------------------------------------------------ cross quotas, combinations, combined options */
console.log("\nCROSS QUOTAS");
await page.click(`${main} [data-testid="quota-mode-visual"]`);
await page.click(`${node(main, "45+")} > div > .qv-head [data-testid="qv-remove"]`);
await page.click(`${node(main, "Female")} > div > .qv-head [data-testid="qv-remove"]`);
await drag(question("Q2"), `${main} [data-testid="qv-drop-cross"]`);
await page.waitForSelector(`${main} [data-testid="qv-picker"]`);
await page.click(`${main} [data-testid="qv-none"]`);
for (const c of [1, 2]) await page.check(`${main} [data-testid="qv-opt-${c}"]`);
assert.match((await texts(`${main} [data-testid="qv-apply"]`))[0], /Make 2 cells/);
await page.click(`${main} [data-testid="qv-apply"]`);
q = await quota("q_main");
assert.deepEqual(labels(q), ["Male · 18–24", "Male · 25–34"], "a cell that is split is named from its options: the name typed for the whole would be wrong on each part");
await openLogic();
await page.click(`${node(main, "Male")} > div > .qv-head [data-testid="qv-remove"]`);
await page.click(`${question("Q1")} [data-testid="qv-add"]`);
await pick(main);
await page.click(`${question("Q2")} [data-testid="qv-cross"]`);
await pick(main, [1, 2, 3]);
q = await quota("q_main");
assert.deepEqual(labels(q), ["Male · 18–24", "Male · 25–34", "Male · 35–44", "Female · 18–24", "Female · 25–34", "Female · 35–44"]);
ok("Gender crossed with three age groups is six cells, one per combination");

await openLogic();
await shot("cross");
assert.match((await texts(`${main} [data-testid="qv-warnings"]`))[0], /Q2 under Male: 45\+ is in no cell here/);
await page.click(`${node(node(main, "Male"), "35–44")} > div > .qv-head [data-testid="qv-remove"]`);
q = await quota("q_main");
assert.deepEqual(labels(q), ["Male · 18–24", "Male · 25–34", "Female · 18–24", "Female · 25–34", "Female · 35–44"]);
ok("one combination removed, the other five stand; the builder says which answers fall in no cell");

await openLogic();
const oldId = (await quota("q_main")).cells[4].id;
await openLogic();
await page.click(`${node(node(main, "Female"), "35–44")} > div > .qv-head [data-testid="qv-edit"]`);
await page.check(`${main} [data-testid="qv-opt-4"]`);
await page.click(`${main} [data-testid="qv-apply"]`);
q = await quota("q_main");
assert.equal(q.cells[4].label, "Female · 35–44 / 45+");
assert.deepEqual(q.cells[4].when.children[1], rule("q_age", "in", ["3", "4"]));
assert.notEqual(q.cells[4].id, oldId);
ok("two options combined into one cell: 'Age is one of 35–44, 45+', and the changed cell is a new cell, so it starts counting from zero");

await openLogic();
await page.click(`${question("Q4")} [data-testid="qv-cross"]`);
await page.waitForSelector(`${main} [data-testid="qv-picker"]`);
assert.match((await texts(`${main} [data-testid="qv-picker"] .qv-hint`))[0], /can choose several/);
await pick(main, [1, 2], "combine");
q = await quota("q_main");
assert.equal(q.cells.length, 5);
assert.deepEqual(q.cells[0].when.children[2], rule("q_brands", "containsAny", ["1", "2"]));
ok("a multi-select question: the picker warns about double counting, and 'one cell for all ticked options' writes 'chose any of Alpha, Beta'");

/* ------------------------------------------------------------ numbers, dates, text, "none of", "all of" */
console.log("\nMORE THAN OPTIONS");
const qx = (code) => `${extra} [data-testid="qv-question"][data-question="${code}"]`;
await openLogic();
await page.click(`${qx("Q5")} [data-testid="qv-add"]`);
await page.waitForSelector(`${extra} [data-testid="qv-picker"]`);
await page.fill(`${extra} [data-testid="qv-min"]`, "18");
await page.fill(`${extra} [data-testid="qv-max"]`, "24");
await page.click(`${extra} [data-testid="qv-add-row"]`);
await page.locator(`${extra} [data-testid="qv-min"]`).nth(1).fill("25");
assert.match((await texts(`${extra} [data-testid="qv-apply"]`))[0], /Add 2 cells/);
await page.click(`${extra} [data-testid="qv-apply"]`);
q = await quota("q_extra");
assert.deepEqual(q.cells.map((c) => [c.label, c.when.operator, c.when.value, c.when.value2]), [["Q5 18–24", "between", 18, 24], ["Q5 25+", "gte", 25, undefined]]);
ok("a number question: two ranges typed, two cells: 'from 18 to 24' and '25 or more', both ends included");

await openLogic();
await page.selectOption(`${node(extra, "25+")} [data-testid="qv-nest"]`, "q_gender");
await page.waitForSelector(`${extra} [data-testid="qv-picker"]`);
await page.selectOption(`${extra} [data-testid="qv-mode"]`, "none");
assert.match((await texts(`${extra} [data-testid="qv-hint-none"]`))[0], /never asked Q1/);
await page.click(`${extra} [data-testid="qv-none"]`);
await page.check(`${extra} [data-testid="qv-opt-1"]`);
await page.click(`${extra} [data-testid="qv-apply"]`);
q = await quota("q_extra");
assert.equal(q.cells[1].label, "Q5 25+ · not Male");
assert.deepEqual(q.cells[1].when.children[1], rule("q_gender", "notSelected", "1"));
ok("'is none of the ticked options': 25 or more AND not Male, with a note about people who were never asked");

await openLogic();
await page.click(`${qx("Q4")} [data-testid="qv-add"]`);
await page.waitForSelector(`${extra} [data-testid="qv-picker"]`);
await page.selectOption(`${extra} [data-testid="qv-mode"]`, "all");
await page.click(`${extra} [data-testid="qv-none"]`);
for (const c of [1, 2]) await page.check(`${extra} [data-testid="qv-opt-${c}"]`);
await page.click(`${extra} [data-testid="qv-apply"]`);
await page.click(`${qx("Q7")} [data-testid="qv-add"]`);
await page.fill(`${extra} [data-testid="qv-min"]`, "2026-01-01");
await page.click(`${extra} [data-testid="qv-apply"]`);
await page.click(`${qx("Q8")} [data-testid="qv-add"]`);
await page.fill(`${extra} [data-testid="qv-text"]`, "york");
await page.click(`${extra} [data-testid="qv-apply"]`);
await page.waitForSelector(`${extra} [data-testid="qv-picker"]`, { state: "detached" });
if (shots) await page.locator(extra).screenshot({ path: `${shots}/kinds.png` });
q = await quota("q_extra");
assert.deepEqual(q.cells.slice(2).map((c) => [c.label, c.when.operator, c.when.value]), [["Alpha + Beta", "containsAll", ["1", "2"]], ["Q7 from 2026-01-01", "gte", "2026-01-01"], ["Q8 contains “york”", "contains", "york"]]);
ok("'includes all the ticked options' on a multi-select, a date 'on or after', and text 'contains'");

await openLogic();
await page.click(`${node(extra, "18–24")} > div > .qv-head [data-testid="qv-edit"]`);
await page.fill(`${extra} [data-testid="qv-max"]`, "29");
await page.click(`${extra} [data-testid="qv-apply"]`);
await page.click(`${qx("Q5")} [data-testid="qv-add"]`);
await page.fill(`${extra} [data-testid="qv-min"]`, "30");
await page.fill(`${extra} [data-testid="qv-max"]`, "20");
await page.click(`${extra} [data-testid="qv-apply"]`);
assert.match((await texts(`${extra} [data-testid="qv-note"]`))[0], /runs backwards/);
await page.click(`${extra} [data-testid="qv-cancel"]`);
assert.match((await texts(`${extra} [data-testid="qv-warnings"]`))[0], /Q5 18–29 and Q5 25\+ share at least one value/);
q = await quota("q_extra");
assert.equal(q.cells[0].label, "Q5 18–29");
ok("a range is changed in place, a backwards range is refused in words, and two ranges that share a value are pointed out");

/* ------------------------------------------------------------ reordering */
console.log("\nREORDERING");
await openLogic();
const idsBefore = (await quota("q_extra")).cells.map((c) => c.id).sort();
await openLogic();
await drag(`${node(extra, "Alpha + Beta")} > div > .qv-head`, node(extra, "18–29"), { x: 300, y: 4 });
q = await quota("q_extra");
assert.deepEqual(labels(q), ["Alpha + Beta", "Q5 18–29", "Q5 25+ · not Male", "Q7 from 2026-01-01", "Q8 contains “york”"]);
ok("dragging a cell by its grip onto the top of another puts it before that one");
await openLogic();
await drag(`${node(extra, "18–29")} > div > .qv-head`, node(extra, "from 2026-01-01"), { x: 300, y: (await page.locator(node(extra, "from 2026-01-01")).boundingBox()).height - 4 });
q = await quota("q_extra");
assert.deepEqual(labels(q), ["Alpha + Beta", "Q5 25+ · not Male", "Q7 from 2026-01-01", "Q5 18–29", "Q8 contains “york”"]);
ok("onto the bottom half of another: after it. A branch moves with everything under it");
await openLogic();
await page.click(`${node(extra, "Alpha + Beta")} > div > .qv-head [data-testid="qv-down"]`);
await page.click(`${node(extra, "contains “york”")} > div > .qv-head [data-testid="qv-up"]`);
assert.equal(await page.isDisabled(`${node(extra, "25+")} > div > .qv-head [data-testid="qv-up"]`), true);
q = await quota("q_extra");
assert.deepEqual(labels(q), ["Q5 25+ · not Male", "Alpha + Beta", "Q7 from 2026-01-01", "Q8 contains “york”", "Q5 18–29"]);
assert.deepEqual(q.cells.map((c) => c.id).sort(), idsBefore);
ok("the ↑ ↓ buttons do the same from a keyboard; reordering changes the order only, every cell keeps its id (and so its count)");

/* ------------------------------------------------------------ by finger */
console.log("\nBY FINGER");
await openLogic();
await touchDrag(`${qx("Q3")} .drag-grip`, `${extra} [data-testid="qv-drop-root"]`);
await pick(extra);
q = await quota("q_extra");
assert.deepEqual(labels(q).slice(-2), ["Employed", "Unemployed"]);
ok("a touch drag from a question's grip onto 'Add cells' opens the picker and adds the cells");
await openLogic();
await touchDrag(`${node(extra, "Unemployed")} > div > .qv-head .drag-grip`, node(extra, "Employed"), { x: 300, y: 4 });
q = await quota("q_extra");
assert.deepEqual(labels(q).slice(-2), ["Unemployed", "Employed"]);
ok("and a touch drag of a cell's grip reorders it");
await openLogic();
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
await page.locator(`${qx("Q1")} [data-testid="qv-add"]`).scrollIntoViewIfNeeded();
const tapped = await centre(`${qx("Q1")} [data-testid="qv-add"]`);
await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [tapped] });
await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await page.waitForSelector(`${extra} [data-testid="qv-picker"]`);
await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
await page.click(`${extra} [data-testid="qv-cancel"]`);
ok("a tap is still a tap: touching a button presses it and starts no drag");

/* ------------------------------------------------------------ notes set aside, and the editor remembered */
console.log("\nREMEMBERED ON THIS BROWSER");
const notes = () => page.$$eval(`${main} [data-testid="qv-warnings"] li`, (els) => els.length).catch(() => 0);
const n0 = await notes();
assert.ok(n0 >= 2, `the main quota has notes (${n0})`);
const firstNote = (await texts(`${main} [data-testid="qv-warnings"] li > span`))[0];
await page.click(`${main} [data-testid="qv-dismiss"] >> nth=0`);
assert.equal(await notes(), n0 - 1);
assert.match((await texts(`${main} [data-testid="qv-hidden-notes"]`))[0], /1 note set aside on this browser/);
await openLogic();
assert.equal(await notes(), n0 - 1);
assert.ok(!(await texts(`${main} [data-testid="qv-warnings"] li > span`)).includes(firstNote));
ok("'This is intended' sets a note aside, and it stays set aside after leaving the Quotas screen");
await page.click(`${main} [data-testid="qv-restore-notes"]`);
assert.equal(await notes(), n0);
ok("'Show it again' brings it back");
await page.click(`${main} [data-testid="quota-mode-advanced"]`);
await openLogic();
assert.equal(await page.getAttribute(`${main} [data-testid="quota-mode-advanced"]`, "aria-selected"), "true");
assert.equal(await page.getAttribute(`${extra} [data-testid="quota-mode-visual"]`, "aria-selected"), "true");
await page.click(`${main} [data-testid="quota-mode-visual"]`);
ok("the editor chosen for a quota is remembered after leaving the Quotas screen, per quota");

/* ------------------------------------------------------------ narrow screens */
console.log("\nNARROW SCREENS");
for (const [w, hgt] of [[820, 1100], [390, 800]]) {
  await page.setViewportSize({ width: w, height: hgt });
  await page.waitForTimeout(250);
  const over = await page.$eval(extra, (cardEl) => {
    const right = cardEl.getBoundingClientRect().right;
    return [...cardEl.querySelectorAll(".qv-node, .qv-panel, .qv-zones, .qv-preview, .qv-cell, .qv-head")].filter((e) => e.getBoundingClientRect().right > right + 1).length;
  });
  assert.equal(over, 0, `nothing sticks out of the quota card at ${w}px`);
  const cols = await page.$eval(`${extra} [data-testid="quota-visual"]`, (e) => getComputedStyle(e).gridTemplateColumns.split(" ").length);
  assert.equal(cols, 1);
  if (shots) await page.locator(extra).screenshot({ path: `${shots}/narrow-${w}.png` });
}
await page.click(`${qx("Q2")} [data-testid="qv-add"]`);
await page.waitForSelector(`${extra} [data-testid="qv-picker"]`);
if (shots) await page.locator(`${extra} [data-testid="qv-picker"]`).screenshot({ path: `${shots}/narrow-picker.png` });
await page.click(`${extra} [data-testid="qv-cancel"]`);
await page.setViewportSize({ width: 1700, height: 1150 });
ok("at 820 px and 390 px the builder is one column and nothing sticks out of the card; the buttons still work");

/* ------------------------------------------------------------ what the builder cannot draw */
console.log("\nCELLS WRITTEN IN ADVANCED LOGIC");
await openLogic();
await page.click(`${legacy} [data-testid="quota-mode-visual"]`);
assert.deepEqual(await texts(`${legacy} [data-testid="qv-node"]:not(.adv) > div > .qv-head .qv-opts`), ["Female"]);
assert.deepEqual(await texts(`${legacy} [data-testid="qv-node"]:not(.adv) [data-testid="qv-count"]`), ["7/20"]);
assert.match((await texts(`${legacy} [data-testid="qv-advanced-cell"]`))[0], /Men or 45\+.*3\/30/);
ok("a quota written by hand before this builder existed is drawn from its cells, with its counts; its OR cell is shown, not redrawn");
await page.click(`${legacy} [data-testid="qv-question"][data-question="Q3"] [data-testid="qv-cross"]`);
await pick(legacy);
assert.match((await texts(`${legacy} [data-testid="qv-note"]`))[0], /1 cell written in Advanced logic was left as it is/);
assert.match((await texts(`${legacy} [data-testid="qv-note"]`))[0], /start counting from zero/);
if (shots) await page.locator(legacy).screenshot({ path: `${shots}/legacy.png` });
q = await quota("q_legacy");
assert.deepEqual(labels(q), ["Female · Employed", "Female · Unemployed", "Men or 45+"]);
assert.deepEqual(q.cells.slice(0, 2).map((c) => c.limit), [20, 20], "each part starts with the limit of the cell it was split from");
assert.deepEqual(q.cells[2], OR_CELL);
ok("crossing that quota splits the cell it can draw and says the OR cell was left alone; the OR cell is identical, to the character");
await openLogic();
await page.click(`${legacy} [data-testid="quota-mode-visual"]`);
await page.click(`${legacy} [data-testid="qv-open-advanced"]`);
assert.equal(await page.getAttribute(`${legacy} [data-testid="quota-mode-advanced"]`, "aria-selected"), "true");
ok("'Edit in Advanced logic' on such a cell opens the existing editor");

console.log(`\n${passed} checks passed`);
await h.close();
