/**
 * VISUAL QUOTA BUILDER (the table of combinations) — browser checks on the Studio sandbox.
 *
 * Picking questions makes every combination a row; ticking a row makes it a quota cell; a count is typed in it.
 * After each step this suite reads the survey definition itself: the cells and their conditions are the thing
 * being checked, not only what the screen says. It also proves that a quota written before this builder is shown
 * without being changed, that a cell which is not a combination is left exactly as written, and that both modes
 * edit the same cells. The counts endpoint is answered by the test; nothing here reaches a database.
 *
 * Needs the Studio on 3000.   node scripts/quota-visual-test.mjs
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";

let passed = 0;
const ok = (msg) => { passed++; console.log(`  ok   ${msg}`); };
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;

const rule = (ref, operator, value, kind = "question") => ({ type: "rule", source: { kind, ref }, operator, value });
const and = (...children) => ({ type: "group", op: "and", children });
const OR_CELL = { id: "lg_or", label: "Men or 45+", limit: 30, limitType: "count", when: { type: "group", op: "or", children: [rule("q_gender", "selected", 1), rule("q_age", "selected", 4)] } };
const LEGACY = [
  { id: "lg_f1", label: "Women 18-24", limit: 20, limitType: "count", when: and(rule("q_gender", "eq", 2), rule("q_age", "eq", 1)) },
  OR_CELL,
  { id: "lg_f2", label: "Women 25-34", limit: 40, limitType: "count", when: and(rule("q_gender", "eq", 2), rule("q_age", "eq", 2)) },
];
const empty = (id, name) => ({ id, name, mode: "hard", cells: [], onFull: { kind: "terminate" }, countStatus: ["complete"] });
const def = {
  meta: { id: "sandbox", code: "SANDBOX", title: "Quota matrix", version: "1.0" },
  questions: [
    { id: "q_gender", code: "Q1", variableName: "GENDER", type: "single_select", text: "What is your gender?", options: [{ code: 1, label: "Male" }, { code: 2, label: "Female" }, { code: 3, label: "Other" }, { code: 4, label: "Prefer not to say" }, { code: 5, label: "Not specified" }] },
    { id: "q_age", code: "Q2", variableName: "AGE", type: "single_select", text: "Age group", options: [{ code: 1, label: "18–24" }, { code: 2, label: "25–34" }, { code: 3, label: "35–44" }, { code: 4, label: "45+" }] },
    { id: "q_region", code: "Q3", variableName: "REGION", type: "single_select", text: "Region", options: ["North", "South", "East", "West", "Central"].map((label, i) => ({ code: i + 1, label })) },
    { id: "q_brands", code: "Q4", variableName: "BRANDS", type: "multi_select", text: "Brands used", options: [{ code: 1, label: "Alpha" }, { code: 2, label: "Beta" }, { code: 3, label: "Gamma" }] },
    { id: "q_years", code: "Q5", variableName: "YEARS", type: "numeric", text: "What is your age?" },
    { id: "q_grid", code: "Q6", variableName: "RATE", type: "matrix_single", text: "Rate each brand", rows: [{ code: "a", label: "Brand A" }, { code: "b", label: "Brand B" }, { code: "c", label: "Brand C" }], options: [{ code: 1, label: "Excellent" }, { code: 2, label: "Good" }, { code: 3, label: "Average" }, { code: 4, label: "Poor" }] },
    { id: "q_rank", code: "Q8", variableName: "RANK", type: "ranking", text: "Rank them", options: [{ code: 1, label: "One" }, { code: 2, label: "Two" }] },
  ],
  embeddedData: [{ name: "SEGMENT", label: "Customer segment" }],
  calculations: [{ id: "c1", targetVariable: "INDEX", label: "Purchase index", expression: "1", dataType: "numeric" }],
  quotas: [empty("q_main", "Main"), empty("q_grid_quota", "Ratings"), empty("q_num", "Ages"), empty("q_var", "Segments"), empty("q_plan", "Plan"),
    { id: "q_legacy", name: "Legacy", mode: "hard", onFull: { kind: "terminate" }, countStatus: ["complete"], cells: LEGACY }],
  flow: [{ type: "page", id: "p1", title: "Page 1", questionIds: ["q_gender", "q_age", "q_region", "q_brands", "q_years", "q_grid", "q_rank"] }, { type: "end", id: "e1", status: "complete" }],
};

const h = await openHarness();
const page = h.page;
await page.route("**/api/surveys/sandbox/quotas?environment=*", (route) => route.fulfill({ status: 200, contentType: "application/json",
  body: JSON.stringify({ counts: { q_legacy: { lg_f1: 20, lg_f2: 26, lg_or: 3 } }, updatedAt: {}, environment: "TEST", perEnvironment: true }) }));
await h.loadDef(def);

const card = (id) => `[data-quota-logic-id="${id}"]`;
const main = card("q_main"), legacy = card("q_legacy"), ratings = card("q_grid_quota"), ages = card("q_num"), segs = card("q_var"), plan = card("q_plan");
/* a table with two axes opens as a cross-tab; the checks that read rows ask for the row view first */
const listView = async (scope = "") => { for (const b of await page.$$(`${scope} [data-testid="qm-view-list"][aria-selected="false"]`)) await b.click(); };
const openLogic = async () => {
  await h.goTab("JSON");   // leave the Quotas screen first, so this is always a fresh visit to it
  await h.goTab("Quotas");
  await page.waitForSelector('[data-testid="quota-dashboard"]');
  await page.click('[data-testid="quota-open-logic"]');
  await page.waitForSelector(main);
  await page.waitForTimeout(100);
  await listView();
};
const fullDef = () => h.readDef();
const quota = async (id) => (await fullDef()).quotas.find((q) => q.id === id);
const labels = (q) => q.cells.map((c) => c.label);
const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
const rows = async (scope) => { await listView(scope); return page.$$eval(`${scope} [data-testid="qm-row"]`, (els) => els.map((e) => `${e.dataset.included === "1" ? "✓" : "–"} ${e.dataset.row}`)); };
const row = (scope, name) => `${scope} [data-testid="qm-row"][data-row="${name}"]`;
const value = (scope, dim, name) => `${scope} [data-testid="qm-dim"][data-dim="${dim}"] [data-testid="qm-value"][data-value="${name}"]`;
const shot = async (scope, name) => { if (shots) await page.locator(scope).screenshot({ path: `${shots}/${name}.png` }); };

/* ------------------------------------------------------------ one question */
console.log("\nONE QUESTION: EVERY ANSWER IS A ROW");
await openLogic();
assert.equal(await page.getAttribute(`${main} [data-testid="quota-mode-visual"]`, "aria-selected"), "true");
assert.match((await texts(`${main} [data-testid="quota-mode-visual"]`))[0], /Visual Quota Builder \(recommended\)/);
assert.match((await texts(`${main} [data-testid="qm-start"]`))[0], /Which question is this quota on\?/);
assert.match((await texts(`${main} [data-testid="qm-unusable"] li`))[0], /Q8: a ranking/);
ok("a new quota opens in the Visual Quota Builder and asks one thing: which question; the question it cannot use is named");

await page.selectOption(`${main} [data-testid="qm-start-select"]`, "q_gender");
assert.deepEqual(await rows(main), ["✓ Male", "✓ Female", "✓ Other", "✓ Prefer not to say", "✓ Not specified"]);
assert.deepEqual(await page.$$eval(`${main} [data-testid="qm-count"]`, (els) => els.map((e) => e.value)), ["50", "50", "50", "50", "50"]);
let q = await quota("q_main");
assert.deepEqual(q.cells.map((c) => c.when), [1, 2, 3, 4, 5].map((code) => rule("q_gender", "selected", String(code))));
ok("choosing Gender lists all five answers, ticked, each with a count: five ordinary cells, none added by hand");

await openLogic();
await page.uncheck(`${row(main, "Not specified")} [data-testid="qm-include"]`);
assert.deepEqual((await rows(main)).slice(-1), ["– Not specified"]);
await page.uncheck(`${value(main, "Q1", "Prefer not to say")} [data-testid="qm-value-check"]`);
assert.deepEqual(await rows(main), ["✓ Male", "✓ Female", "✓ Other", "– Not specified"]);
assert.equal(await page.getAttribute(value(main, "Q1", "Prefer not to say"), "data-on"), "0");
await page.fill(`${row(main, "Female")} [data-testid="qm-name"]`, "Women");
await page.fill(`${row(main, "Female")} [data-testid="qm-count"]`, "100");
await page.press(`${row(main, "Female")} [data-testid="qm-count"]`, "Tab");
await page.uncheck(`${row(main, "Female")} [data-testid="qm-include"]`);
assert.match((await texts(row(main, "Female")))[0], /not in the quota/);
await page.check(`${row(main, "Female")} [data-testid="qm-include"]`);
assert.equal(await page.inputValue(`${row(main, "Female")} [data-testid="qm-name"]`), "Women");
assert.equal(await page.inputValue(`${row(main, "Female")} [data-testid="qm-count"]`), "100");
await page.check(`${value(main, "Q1", "Prefer not to say")} [data-testid="qm-value-check"]`);
await shot(main, "single");
q = await quota("q_main");
assert.deepEqual(q.cells.map((c) => [c.label, c.limit]), [["Male", 50], ["Women", 100], ["Other", 50], ["Prefer not to say", 50]]);
assert.deepEqual(q.cells[1].when, rule("q_gender", "selected", "2"), "renaming a row never touches the answer it counts");
ok("untick a row, untick an answer and tick it again, rename a row and set its count; an unticked row ticked again comes back with its name and count");

/* ------------------------------------------------------------ cross quota */
console.log("\nTWO QUESTIONS: EVERY COMBINATION IS A ROW");
await openLogic();
for (const v of ["Other", "Prefer not to say", "Not specified"]) await page.uncheck(`${value(main, "Q1", v)} [data-testid="qm-value-check"]`);
assert.deepEqual(await page.$$eval(`${main} [data-testid="qm-dim"][data-dim="Q1"] [data-testid="qm-value-check"]`, (els) => els.map((e) => [e.type, e.checked])), [["checkbox", true], ["checkbox", true], ["checkbox", false], ["checkbox", false], ["checkbox", false]]);
assert.match((await texts(`${main} [data-testid="qm-dim"][data-dim="Q1"] [data-testid="qm-dim-count"]`))[0], /2 of 5 answers selected/);
await page.selectOption(`${main} [data-testid="qm-cross"]`, "q_age");
assert.deepEqual(await rows(main), ["Male", "Female"].flatMap((g) => ["18–24", "25–34", "35–44", "45+"].map((a) => `✓ ${g} · ${a}`)));
assert.match((await texts(`${main} [data-testid="qm-totals"]`))[0], /8 of 8 combinations in the quota/);
assert.deepEqual(await page.$$eval(`${main} [data-testid="qm-count"]`, (els) => els.map((e) => e.value)), ["50", "50", "50", "50", "100", "100", "100", "100"]);
q = await quota("q_main");
assert.equal(q.cells.length, 8);
assert.deepEqual(q.cells[5].when, and(rule("q_gender", "selected", "2"), rule("q_age", "selected", "2")));
ok("adding Age makes 2 × 4 = 8 rows at once, each 'Gender is … AND Age is …', each starting with its parent row's count");

await openLogic();
await page.click(`${main} [data-testid="qm-exclude-shown"]`);
assert.equal((await rows(main)).filter((r) => r.startsWith("–")).length, 8);
for (const name of ["Female · 18–24", "Female · 25–34", "Male · 25–34"]) await page.check(`${row(main, name)} [data-testid="qm-include"]`);
assert.match((await texts(`${main} [data-testid="qm-totals"]`))[0], /3 of 8 combinations in the quota/);
await shot(main, "cross");
q = await quota("q_main");
assert.deepEqual(labels(q), ["Male · 25–34", "Female · 18–24", "Female · 25–34"]);
ok("the brief's example: untick all, tick Female 18–24, Female 25–34 and Male 25–34; the quota is exactly those three cells");

/* ------------------------------------------------------------ find rows, act on them */
console.log("\nFILTER, BULK, SORT");
await openLogic();
await page.click(`${main} [data-testid="qm-pick-Q1"] summary`);
await page.check(`${main} [data-testid="qm-pick-Q1"] [data-testid="qm-pick-check"][data-value="Female"]`);
assert.match((await texts(`${main} [data-testid="qm-shown"]`))[0], /4 of 8 rows shown · 2 ticked/);
await page.click(`${main} [data-testid="qm-include-shown"]`);
await page.fill(`${main} [data-testid="qm-bulk-count"]`, "75");
await page.click(`${main} [data-testid="qm-bulk-apply"]`);
assert.match((await texts(`${main} [data-testid="qm-note"]`))[0], /Count set to 75 on 4 rows/);
/* the filter takes several answers of several questions at once */
await page.click(`${main} [data-testid="qm-pick-Q2"] summary`);
for (const v of ["18–24", "45+"]) await page.check(`${main} [data-testid="qm-pick-Q2"] [data-testid="qm-pick-check"][data-value="${v}"]`);
assert.deepEqual(await rows(main), ["✓ Female · 18–24", "✓ Female · 45+"]);
assert.match((await texts(`${main} [data-testid="qm-pick-Q2"] summary`))[0], /Q2: 2 selected/);
await page.click(`${main} [data-testid="qm-pick-Q1"] summary`);
await page.check(`${main} [data-testid="qm-pick-Q1"] [data-testid="qm-pick-check"][data-value="Male"]`);
assert.deepEqual(await rows(main), ["– Male · 18–24", "– Male · 45+", "✓ Female · 18–24", "✓ Female · 45+"]);
await page.click(`${main} [data-testid="qm-pick-Q1"] [data-testid="qm-pick-none"]`);
await page.click(`${main} [data-testid="qm-pick-Q2"] summary`);
await page.click(`${main} [data-testid="qm-pick-Q2"] [data-testid="qm-pick-none"]`);
await page.click(`${main} [data-testid="qm-search"]`);
await page.fill(`${main} [data-testid="qm-search"]`, "45");
assert.deepEqual(await rows(main), ["– Male · 45+", "✓ Female · 45+"]);
await page.fill(`${main} [data-testid="qm-search"]`, "");
await page.selectOption(`${main} [data-testid="qm-show"]`, "included");
assert.equal((await rows(main)).length, 5);
await page.click(`${main} [data-testid="qm-sort-target"]`);
await page.click(`${main} [data-testid="qm-sort-target"]`);
assert.equal((await rows(main)).slice(-1)[0], "✓ Male · 25–34", "by count, highest first: the 50 is last");
q = await quota("q_main");
assert.deepEqual(q.cells.map((c) => `${c.label}:${c.limit}`), ["Male · 25–34:50", "Female · 18–24:75", "Female · 25–34:75", "Female · 35–44:75", "Female · 45+:75"]);
ok("filter to Female, tick all shown, set 75 on the four rows shown at once; the filter takes several answers per question; search, show only ticked rows, sort by count");

/* ------------------------------------------------------------ several answers per question */
console.log("\nSEVERAL ANSWERS OF A QUESTION AT ONCE");
await openLogic();
const dimQ = (code) => `${main} [data-testid="qm-dim"][data-dim="${code}"]`;
const ticks = (code) => page.$$eval(`${dimQ(code)} [data-testid="qm-value"]`, (els) => els.filter((e) => e.dataset.on === "1").map((e) => e.dataset.value));
await page.click(`${dimQ("Q2")} [data-testid="qm-clear-all"]`);
assert.deepEqual([await ticks("Q2"), (await rows(main)).length], [[], 0]);
assert.deepEqual(await ticks("Q1"), ["Male", "Female"], "clearing Age leaves the ticks on Gender alone");
for (const v of ["18–24", "35–44", "45+"]) await page.check(`${value(main, "Q2", v)} [data-testid="qm-value-check"]`);
assert.deepEqual(await ticks("Q2"), ["18–24", "35–44", "45+"], "three answers ticked, one after another, none unticking another");
assert.deepEqual(await rows(main), ["Male", "Female"].flatMap((g) => ["18–24", "35–44", "45+"].map((a) => `✓ ${g} · ${a}`)));
await page.check(`${value(main, "Q1", "Other")} [data-testid="qm-value-check"]`);
assert.deepEqual([await ticks("Q1"), await ticks("Q2"), (await rows(main)).length], [["Male", "Female", "Other"], ["18–24", "35–44", "45+"], 9], "ticking an answer of Gender keeps the three ticked on Age");
await page.uncheck(`${row(main, "Other · 45+")} [data-testid="qm-include"]`);
await page.fill(`${row(main, "Other · 18–24")} [data-testid="qm-count"]`, "12");
await page.press(`${row(main, "Other · 18–24")} [data-testid="qm-count"]`, "Tab");
q = await quota("q_main");
assert.equal(q.cells.length, 8);
assert.deepEqual(q.cells.find((c) => c.label === "Other · 18–24").when, and(rule("q_gender", "selected", "3"), rule("q_age", "selected", "1")));
assert.equal(q.cells.find((c) => c.label === "Other · 18–24").limit, 12, "the count typed is on the combination it was typed against");
assert.ok(!q.cells.some((c) => c.label === "Other · 45+"));
await openLogic();
assert.deepEqual([await ticks("Q1"), await ticks("Q2")], [["Male", "Female", "Other"], ["18–24", "35–44", "45+"]], "and the ticks are still there after leaving the screen");
await page.click(`${dimQ("Q2")} [data-testid="qm-select-all"]`);
await page.uncheck(`${value(main, "Q1", "Other")} [data-testid="qm-value-check"]`);
assert.deepEqual(await rows(main).then((r) => r.length), 8);
await page.click(`${main} [data-testid="qm-exclude-shown"]`);
for (const name of ["Female · 18–24", "Female · 25–34", "Female · 35–44", "Female · 45+", "Male · 25–34"]) await page.check(`${row(main, name)} [data-testid="qm-include"]`);
await page.fill(`${main} [data-testid="qm-bulk-count"]`, "75");
await page.selectOption(`${main} [data-testid="qm-show"]`, "included");
await page.click(`${main} [data-testid="qm-pick-Q1"] summary`);
await page.check(`${main} [data-testid="qm-pick-Q1"] [data-testid="qm-pick-check"][data-value="Female"]`);
await page.click(`${main} [data-testid="qm-bulk-apply"]`);
ok("every answer is its own checkbox: Clear all, tick three of four, tick an answer of the other question without losing them, Select all; rows and counts follow, and one combination is still unticked on its own");

/* ------------------------------------------------------------ cross-tab */
console.log("\nCROSS-TAB");
await openLogic();
await page.click(`${main} [data-testid="qm-view-grid"]`);
assert.deepEqual(await page.$$eval(`${main} [data-testid="qm-x"]`, (els) => els.map((e) => `${e.dataset.included === "1" ? "✓" : "–"} ${e.dataset.x}`)).then((x) => [x.length, x[1], x[0]]), [8, "✓ Male · 25–34", "– Male · 18–24"]);
await page.check(`${main} [data-testid="qm-x"][data-x="Male · 18–24"] [data-testid="qm-x-include"]`);
await page.fill(`${main} [data-testid="qm-x"][data-x="Male · 18–24"] [data-testid="qm-x-count"]`, "33");
await page.press(`${main} [data-testid="qm-x"][data-x="Male · 18–24"] [data-testid="qm-x-count"]`, "Tab");
await shot(main, "crosstab");
await page.click(`${main} [data-testid="qm-view-list"]`);
q = await quota("q_main");
assert.deepEqual([q.cells[0].label, q.cells[0].limit], ["Male · 18–24", 33]);
ok("the same table as a cross-tab (Gender down, Age across): a tick and a count in each box, written to the same cells");

/* ------------------------------------------------------------ three and four questions */
console.log("\nTHREE QUESTIONS AND MORE");
await openLogic();
await page.click(`${main} [data-testid="qm-include-shown"]`);
await page.selectOption(`${main} [data-testid="qm-cross"]`, "q_region");
assert.equal((await rows(main)).length, 40);
assert.match((await texts(`${main} [data-testid="qm-totals"]`))[0], /40 of 40 combinations/);
await page.selectOption(`${main} [data-testid="qm-cross"]`, "q_brands");
assert.match((await texts(`${main} [data-testid="qm-pages"]`))[0], /Rows 1–50 of 120/);
assert.equal((await rows(main)).length, 50);
await page.click(`${main} [data-testid="qm-next"]`);
await page.click(`${main} [data-testid="qm-next"]`);
assert.match((await texts(`${main} [data-testid="qm-pages"]`))[0], /Rows 101–120 of 120/);
assert.equal((await rows(main)).slice(-1)[0], "✓ Female · 45+ · Central · Gamma");
assert.match((await texts(`${main} [data-testid="qm-warnings"]`))[0], /Q4 lets a respondent choose several answers/);
await page.fill(`${main} [data-testid="qm-search"]`, "female west beta");
assert.equal((await rows(main)).length, 4);
q = await quota("q_main");
assert.equal(q.cells.length, 120);
assert.equal(new Set(q.cells.map((c) => c.id)).size, 120);
assert.equal(q.cells[119].when.children.length, 4);
ok("Gender × Age × Region is 40 rows; with a multi-select fourth question 120, shown 50 to a page, searchable; the builder says a multi-select can count one person twice");
await openLogic();
await page.click(`${main} [data-testid="qm-dim"][data-dim="Q4"] [data-testid="qm-dim-remove"]`);
await page.click(`${main} [data-testid="qm-dim"][data-dim="Q3"] [data-testid="qm-dim-remove"]`);
assert.equal((await rows(main)).length, 8);
assert.equal(await page.inputValue(`${row(main, "Male · 18–24")} [data-testid="qm-count"]`), "495", "33 × 5 regions × 3 brands, added back together");
ok("taking questions out again merges the rows and adds their counts");

/* ------------------------------------------------------------ counts from a total, totals that can be typed, paste */
console.log("\nCOUNTS FROM A TOTAL, TYPED TOTALS, PASTE FROM A SPREADSHEET");
const pv = (d, n) => `${plan} [data-testid="qm-dim"][data-dim="${d}"] [data-testid="qm-value"][data-value="${n}"] [data-testid="qm-value-check"]`;
const share = (d, n) => `${plan} [data-testid="qm-plan-dim"][data-dim="${d}"] [data-testid="qm-plan-share"][data-value="${n}"]`;
const box = (name) => `${plan} [data-testid="qm-x"][data-x="${name}"]`;
const boxes = () => page.$$eval(`${plan} [data-testid="qm-x"]`, (els) => els.map((e) => (e.dataset.included === "1" ? e.querySelector('[data-testid="qm-x-count"]').value : "out")));
const pasteInto = (sel, text) => page.$eval(sel, (el, t) => { const dt = new DataTransfer(); dt.setData("text/plain", t); el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); }, text);
await page.selectOption(`${plan} [data-testid="qm-start-select"]`, "q_gender");
assert.equal(await page.$(`${plan} [data-testid="qm-tools"]`), null, "a five-row table has no search or filters to wade through");
for (const v of ["Other", "Prefer not to say", "Not specified"]) await page.uncheck(pv("Q1", v));
await page.selectOption(`${plan} [data-testid="qm-cross"]`, "q_age");
await page.waitForSelector(`${plan} [data-testid="qm-xtab"]`);
assert.equal(await page.getAttribute(`${plan} [data-testid="qm-view-grid"]`, "aria-selected"), "true");
assert.match((await texts(`${plan} [data-testid="qm-summary"]`))[0], /400 completes across 8 of 8 combinations of What is your gender\? × Age group/);
ok("two questions open as the cross-tab, with one sentence above it saying what the quota is; a small table shows no search or filters");

assert.deepEqual(await page.$$eval(`${plan} [data-testid="qm-plan-share"]`, (els) => els.map((e) => e.value)), ["50", "50", "25", "25", "25", "25"]);
await page.fill(`${plan} [data-testid="qm-plan-total"]`, "500");
await page.fill(share("Q1", "Male"), "40");
assert.match((await texts(`${plan} [data-testid="qm-plan-dim"][data-dim="Q1"] [data-testid="qm-plan-sum"]`))[0], /adds to 90%: used as proportions/);
await page.fill(share("Q1", "Female"), "60");
for (const [v, p] of [["18–24", 10], ["25–34", 20], ["35–44", 30], ["45+", 40]]) await page.fill(share("Q2", v), String(p));
assert.deepEqual(await texts(`${plan} [data-testid="qm-plan-sum"]`), ["= 100%", "= 100%"]);
await page.click(`${plan} [data-testid="qm-plan-apply"]`);
assert.deepEqual(await boxes(), ["20", "40", "60", "80", "30", "60", "90", "120"]);
assert.match((await texts(`${plan} [data-testid="qm-note"]`))[0], /Counts filled: 500 across 8 ticked rows/);
assert.match((await texts(`${plan} [data-testid="qm-summary"]`))[0], /^500 completes/);
if (shots) await page.locator(plan).screenshot({ path: `${shots}/plan.png` });
ok("500 completes, 40 / 60 by gender and 10 / 20 / 30 / 40 by age: eight counts worked out, adding up to exactly 500");

await page.fill(`${plan} [data-testid="qm-x-rowtotal"][data-x="Male"] input`, "400");
await page.press(`${plan} [data-testid="qm-x-rowtotal"][data-x="Male"] input`, "Enter");
assert.deepEqual(await boxes(), ["40", "80", "120", "160", "30", "60", "90", "120"]);
await page.fill(`${plan} [data-testid="qm-x-coltotal"][data-x="18–24"] input`, "140");
await page.press(`${plan} [data-testid="qm-x-coltotal"][data-x="18–24"] input`, "Tab");
assert.deepEqual(await boxes(), ["80", "80", "120", "160", "60", "60", "90", "120"]);
await page.fill(`${plan} [data-testid="qm-x-grandtotal"] input`, "77");
await page.press(`${plan} [data-testid="qm-x-grandtotal"] input`, "Enter");
assert.equal((await boxes()).reduce((a, b) => a + Number(b), 0), 77);
ok("a total typed for a row, a column or the whole table rescales the counts in it, keeping their proportions and adding up exactly");

await pasteInto(`${box("Male · 18–24")} [data-testid="qm-x-count"]`, "10\t20\t30\t40\r\n50\t60\t70\t80\r\n");
assert.deepEqual(await boxes(), ["10", "20", "30", "40", "50", "60", "70", "80"]);
assert.match((await texts(`${plan} [data-testid="qm-note"]`))[0], /Pasted 8 counts\./);
await pasteInto(`${box("Female · 25–34")} [data-testid="qm-x-count"]`, "1\t2\t3\t4");
assert.deepEqual(await boxes(), ["10", "20", "30", "40", "50", "1", "2", "3"]);
assert.match((await texts(`${plan} [data-testid="qm-note"]`))[0], /Pasted 3 counts\. 1 number fell on a box that is not in the quota \(or past the edge\) and was not used/);
await page.uncheck(`${box("Male · 45+")} [data-testid="qm-x-include"]`);
await pasteInto(`${box("Male · 18–24")} [data-testid="qm-x-count"]`, "100\t200\t300\t400\n500\tn/a\t700\t800");
assert.deepEqual(await boxes(), ["100", "200", "300", "out", "500", "1", "700", "800"], "a number over an unticked box ticks nothing; a cell that is not a number changes nothing");
await page.click(`${plan} [data-testid="qm-view-list"]`);
await pasteInto(`${row(plan, "Male · 25–34")} [data-testid="qm-count"]`, "11\n12\n13");
assert.deepEqual(await page.$$eval(`${plan} [data-testid="qm-row"]`, (els) => els.map((e) => (e.dataset.included === "1" ? e.querySelector('[data-testid="qm-count"]').value : "out"))), ["100", "11", "12", "out", "500", "1", "700", "800"], "in the row view a pasted column goes down the rows, and stops at an unticked one without ticking it");
await pasteInto(`${row(plan, "Male · 18–24")} [data-testid="qm-count"]`, "42");
q = await quota("q_plan");
assert.deepEqual(q.cells.map((c) => `${c.label}:${c.limit}`), ["Male · 18–24:100", "Male · 25–34:11", "Male · 35–44:12", "Female · 18–24:500", "Female · 25–34:1", "Female · 35–44:700", "Female · 45+:800"]);
assert.ok(q.cells.every((c) => c.when.type === "group" && c.when.children.length === 2), "only counts were written");
ok("a block copied from a spreadsheet lands from the box it is pasted on, right and down, in the cross-tab and in the row view; a single number is an ordinary paste");

/* ------------------------------------------------------------ grid */
console.log("\nA GRID QUESTION: ROWS × COLUMNS");
await openLogic();
await page.selectOption(`${ratings} [data-testid="qm-start-select"]`, "q_grid");
assert.equal((await rows(ratings)).length, 12);
assert.deepEqual((await rows(ratings)).slice(0, 2), ["✓ Brand A: Excellent", "✓ Brand A: Good"]);
await page.click(`${ratings} [data-testid="qm-view-grid"]`);
assert.deepEqual(await page.$$eval(`${ratings} [data-testid="qm-xtab"] thead th`, (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()).slice(1)), ["Excellent", "Good", "Average", "Poor", "Total"]);
assert.deepEqual(await page.$$eval(`${ratings} [data-testid="qm-xtab"] tbody th`, (els) => els.map((e) => e.textContent)), ["Brand A", "Brand B", "Brand C"]);
await page.uncheck(`${ratings} [data-testid="qm-x"][data-x="Brand B · Poor"] [data-testid="qm-x-include"]`);
await page.fill(`${ratings} [data-testid="qm-x"][data-x="Brand C · Excellent"] [data-testid="qm-x-count"]`, "20");
await page.press(`${ratings} [data-testid="qm-x"][data-x="Brand C · Excellent"] [data-testid="qm-x-count"]`, "Tab");
assert.match((await texts(`${ratings} [data-testid="qm-warnings"]`))[0], /Q6 is a grid: a respondent answers every row/);
await shot(ratings, "grid");
q = await quota("q_grid_quota");
assert.equal(q.cells.length, 11);
const cEx = q.cells.find((c) => c.label === "Brand C: Excellent");
assert.deepEqual(cEx.when, { type: "rule", source: { kind: "question", ref: "q_grid", rowCode: "c", columnId: "1" }, operator: "selected" });
assert.equal(cEx.limit, 20);
assert.ok(!q.cells.some((c) => c.label === "Brand B: Poor"));
ok("the grid's 3 rows × 4 columns are 12 cells, shown as the grid itself; one box unticked, one count typed; each cell reads its own row");

/* ------------------------------------------------------------ numeric */
console.log("\nA NUMBER QUESTION: COMPARISONS, NOT A LIST OF ANSWERS");
await openLogic();
const cond = async (scope, op, a, b) => {
  const form = `${scope} [data-testid="qm-cond"] >> nth=-1`;
  await page.locator(`${scope} [data-testid="qm-cond-op"]`).last().selectOption(op);
  await page.locator(`${scope} [data-testid="qm-cond-a"]`).last().fill(String(a));
  if (b !== undefined) await page.locator(`${scope} [data-testid="qm-cond-b"]`).last().fill(String(b));
  await page.locator(`${scope} [data-testid="qm-cond-add"]`).last().click();
  void form;
};
await page.selectOption(`${ages} [data-testid="qm-start-select"]`, "q_years");
await page.waitForSelector(`${ages} [data-testid="qm-pending"]`);
await cond(ages, "gte", 18);
await cond(ages, "between", 25, 34);
await cond(ages, "gt", 45);
await cond(ages, "lt", 18);
await cond(ages, "eq", 30);
assert.deepEqual(await rows(ages), ["✓ ≥ 18", "✓ 25–34", "✓ > 45", "✓ < 18", "✓ = 30"]);
const notes = await texts(`${ages} [data-testid="qm-warnings"] li > span`);
assert.ok(notes.some((n) => /“≥ 18” and “25–34” share at least one value/.test(n)));
assert.ok(!notes.some((n) => /“≥ 18” and “< 18”/.test(n)));
await cond(ages, "between", 40, 20);
assert.match((await texts(`${ages} [data-testid="qm-note"]`))[0], /runs backwards/);
await page.click(`${value(ages, "Q5", "≥ 18")} [data-testid="qm-value-edit"]`);
await page.locator(`${ages} [data-testid="qm-cond-a"]`).first().fill("21");
await page.click(`${ages} [data-testid="qm-cond"] >> text=Change`);
await page.uncheck(`${value(ages, "Q5", "= 30")} [data-testid="qm-value-check"]`);
await shot(ages, "numeric");
q = await quota("q_num");
assert.deepEqual(q.cells.map((c) => [c.label, c.when.operator, c.when.value, c.when.value2]), [["Q5 ≥ 21", "gte", 21, undefined], ["Q5 25–34", "between", 25, 34], ["Q5 > 45", "gt", 45, undefined], ["Q5 < 18", "lt", 18, undefined]]);
ok("age as a number: at least, between, greater than, less than, equal to; overlapping ranges are pointed out, a backwards range refused, a condition edited and one removed");

/* ------------------------------------------------------------ hidden and calculated values */
console.log("\nHIDDEN AND CALCULATED VALUES");
await openLogic();
assert.deepEqual(await page.$$eval(`${segs} [data-testid="qm-start-select"] optgroup`, (els) => els.map((e) => e.label)), ["Questions", "Hidden values", "Calculated values"]);
await page.selectOption(`${segs} [data-testid="qm-start-select"]`, "embedded:SEGMENT");
await page.fill(`${segs} [data-testid="qm-cond-text"]`, "Gold");
await page.click(`${segs} [data-testid="qm-cond-add"]`);
await page.fill(`${segs} [data-testid="qm-cond-text"]`, "Silver");
await page.click(`${segs} [data-testid="qm-cond-add"]`);
await page.selectOption(`${segs} [data-testid="qm-cross"]`, "calculation:INDEX");
await page.waitForSelector(`${segs} [data-testid="qm-pending"]`);
await page.locator(`${segs} [data-testid="qm-pending"] [data-testid="qm-cond-op"]`).selectOption("gt");
await page.fill(`${segs} [data-testid="qm-pending"] [data-testid="qm-cond-a"]`, "50");
await page.click(`${segs} [data-testid="qm-pending"] [data-testid="qm-cond-add"]`);
assert.deepEqual(await rows(segs), ["✓ is “Gold” · > 50", "✓ is “Silver” · > 50"]);
q = await quota("q_var");
assert.deepEqual(q.cells[0].when, and(rule("SEGMENT", "eq", "Gold", "embedded"), rule("INDEX", "gt", 50, "calculation")));
ok("a hidden field (Customer segment is Gold / Silver) crossed with a calculated value (Purchase index > 50): cells that read the value where the survey keeps it");

/* ------------------------------------------------------------ an existing quota, progress, the cell that is not a combination */
console.log("\nA QUOTA THAT WAS ALREADY THERE");
const before = JSON.stringify((await quota("q_legacy")).cells);
await openLogic();
assert.equal(await page.getAttribute(`${legacy} [data-testid="quota-mode-visual"]`, "aria-selected"), "true");
assert.deepEqual(await rows(legacy), ["✓ Female · 18–24", "✓ Female · 25–34"]);
assert.deepEqual(await page.$$eval(`${legacy} [data-testid="qm-name"]`, (els) => els.map((e) => e.value)), ["Women 18-24", "Women 25-34"]);
assert.deepEqual(await texts(`${row(legacy, "Female · 18–24")} [data-testid="qm-done"], ${row(legacy, "Female · 18–24")} [data-testid="qm-left"], ${row(legacy, "Female · 18–24")} [data-testid="qm-pct"], ${row(legacy, "Female · 18–24")} [data-testid="qm-state"]`), ["20", "0", "100%", "Full"]);
assert.deepEqual(await texts(`${row(legacy, "Female · 25–34")} [data-testid="qm-done"], ${row(legacy, "Female · 25–34")} [data-testid="qm-left"], ${row(legacy, "Female · 25–34")} [data-testid="qm-pct"]`), ["26", "14", "65%"]);
assert.deepEqual(await texts(`${legacy} [data-testid="qm-totals"] td`), ["2 of 2 combinations in the quota", "60", "46", "14", "1 full"]);
assert.equal(await page.getAttribute(value(legacy, "Q1", "Male"), "data-on"), "0");
assert.match((await texts(`${legacy} [data-testid="qm-advanced-cell"]`))[0], /3\/30\s*counts when: .*Male.*OR.*45\+/);
await shot(legacy, "legacy");
assert.equal(JSON.stringify((await quota("q_legacy")).cells), before);
ok("a quota written before this builder is read as a table (its own names kept), with completed, remaining, percent and status per row and totals; its OR cell is listed apart; looking changes nothing");
await openLogic();
await page.check(`${value(legacy, "Q1", "Male")} [data-testid="qm-value-check"]`);
q = await quota("q_legacy");
assert.deepEqual(q.cells.find((c) => c.id === "lg_or"), OR_CELL);
assert.equal(q.cells.indexOf(q.cells.find((c) => c.id === "lg_or")), 1, "the OR cell is where it was");
assert.deepEqual(labels(q), ["Male · 18–24", "Men or 45+", "Male · 25–34", "Women 18-24", "Women 25-34"], "the table's cells are in the table's row order");
assert.deepEqual([q.cells.find((c) => c.id === "lg_f1"), q.cells.find((c) => c.id === "lg_f2")], [LEGACY[0], LEGACY[2]], "the old cells are identical: id, name, count and the condition they were written with");
ok("putting Male back adds its two rows; the old cells and the OR cell are identical, the OR cell in its place");

/* ------------------------------------------------------------ when a cell is full */
console.log("\nWHEN A CELL IS FULL");
await openLogic();
assert.match((await texts(`${main} [data-testid="qm-full-where"]`))[0], /Not checked anywhere yet\. The quota counts, but nobody is stopped/);
await page.click(`${main} [data-testid="qm-enforce"]`);
assert.match((await texts(`${main} [data-testid="qm-full-where"]`))[0], /Checked in the survey flow in 1 place/);
await page.selectOption(`${main} [data-testid="qm-full-kind"]`, "redirect");
assert.match((await texts(`${main} [data-testid="qm-full-url-missing"]`))[0], /Give the full link/);
await page.fill(`${main} [data-testid="qm-full-url"]`, "https://panel.example/full?rid={{response.id}}");
assert.equal(await page.$(`${main} [data-testid="qm-full-url-missing"]`), null);
let d = await fullDef();
const check = d.flow.find((n) => n.type === "quota_check");
assert.deepEqual([check.quotaIds, check.onFull, d.flow.indexOf(check)], [["q_main"], { kind: "redirect", url: "https://panel.example/full?rid={{response.id}}" }, 1]);
assert.deepEqual(d.quotas.find((x) => x.id === "q_main").onFull, { kind: "redirect", url: "https://panel.example/full?rid={{response.id}}" });
ok("'Check it in the survey' puts the quota check after the page its questions are on; choosing 'send to a link' and typing it sets the quota and that check together");

/* ------------------------------------------------------------ the two modes */
console.log("\nTHE TWO MODES EDIT THE SAME CELLS");
await openLogic();
const mainBefore = JSON.stringify((await quota("q_main")).cells);
await openLogic();
await page.click(`${main} [data-testid="quota-mode-advanced"]`);
assert.deepEqual(await page.$$eval(`${main} > .card`, (cards) => cards.map((c) => c.querySelector("input").value)).then((x) => [x.length, x[0]]), [8, "Male · 18–24"]);
await page.click(`${main} [data-testid="quota-mode-visual"]`);
await page.click(`${main} [data-testid="quota-mode-advanced"]`);
assert.equal(JSON.stringify((await quota("q_main")).cells), mainBefore);
await openLogic();
assert.equal(await page.getAttribute(`${main} [data-testid="quota-mode-advanced"]`, "aria-selected"), "true");
await page.locator(`${main} > .card`).first().locator("input").first().fill("Young men");
await page.click(`${main} [data-testid="quota-add-cell"]`);
await page.click(`${main} [data-testid="quota-mode-visual"]`);
await listView(main);
assert.equal(await page.inputValue(`${row(main, "Male · 18–24")} [data-testid="qm-name"]`), "Young men");
assert.equal((await page.$$(`${main} [data-testid="qm-everyone-cell"]`)).length, 1);
await page.click(`${legacy} [data-testid="qm-open-advanced"]`);
assert.equal(await page.getAttribute(`${legacy} [data-testid="quota-mode-advanced"]`, "aria-selected"), "true");
ok("Advanced Logic shows the same eight cells; switching changes nothing; a name typed and a cell added there appear in the table; the mode chosen is remembered");

/* ------------------------------------------------------------ narrow */
console.log("\nNARROW SCREEN");
await page.setViewportSize({ width: 390, height: 800 });
await page.waitForTimeout(250);
const over = await page.$eval(main, (cardEl) => {
  const right = cardEl.getBoundingClientRect().right;
  return [...cardEl.querySelectorAll(".qm-dim, .qm-tools, .qm-bulk, .qm-wrap, .qm-full")].filter((e) => e.getBoundingClientRect().right > right + 1).length;
});
assert.equal(over, 0);
await shot(main, "narrow-390");
await page.setViewportSize({ width: 1700, height: 1150 });
ok("at 390 px nothing sticks out of the quota's card: the table scrolls sideways inside it");

console.log(`\n${passed} checks passed`);
await h.close();
