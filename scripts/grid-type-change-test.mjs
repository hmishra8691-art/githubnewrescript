/**
 * CHANGING A GRID'S TYPE IN THE STUDIO, AND CORRECTING THE TWO STATES OLDER CHANGES LEFT BEHIND (2027-01-01).
 *
 * The Studio (sandbox) and the runtime preview, through the controls a survey creator uses:
 *
 *   1  a Single Select with four options of its own → Single-Select Matrix: the four options are the scale in the
 *      definition, in the column headings the respondent sees, and nothing is parked in a column
 *   2  a Single-Select Matrix → Numeric Matrix: the dialog says the five scale points become five numeric columns;
 *      the builder shows five columns with those labels, each "numeric"; the respondent gets number fields only
 *   3  a grid stored with a leftover column of starter options (46 production drafts): the respondent sees the
 *      author's scale; the properties panel offers to remove the leftover; one click does
 *   4  a Numeric Matrix stored with a single-select first column (7 production drafts): the builder shows the
 *      column as what it is, marked; "Make it numeric" corrects it; the respondent then gets number fields
 *
 *   STUDIO_URL=http://localhost:3000 RUNTIME_URL=http://localhost:3001 node scripts/grid-type-change-test.mjs
 */
import { openHarness, assert } from "./lib/variantHarness.mjs";

const h = await openHarness();
const { page } = h;
let n = 0; const ok = (m) => { n++; console.log(`✔ ${m}`); };
const opt = (labels) => labels.map((label, i) => ({ code: i + 1, label, flags: [] }));
const row = (labels) => labels.map((label, i) => ({ code: `r${i + 1}`, label, flags: [], validation: [], required: false }));
const base = (id, code, type, extra) => ({ id, code, variableName: code, type, text: `${code} question`, options: [], rows: [], columns: [], validation: [], required: false, settings: { readOnly: false, hidden: false }, skipLogic: [], ...extra });
const FOUR = ["Never heard of it", "Heard the name", "Tried it once", "Use it weekly"];
const FIVE = ["Dreadful", "Poor", "Middling", "Good", "Outstanding"];
const ROWS = ["Harbour Blend", "Summit Roast", "Orchard Decaf"];

const def = await h.readDef();
def.questions = [
  base("q1", "Q1", "single_select", { variant: "single_select.radio", options: opt(FOUR) }),
  base("q2", "Q2", "matrix_single", { variant: "matrix.single", options: opt(FIVE), rows: row(ROWS) }),
  base("q3", "Q3", "matrix_single", { variant: "matrix.single", options: opt(FIVE), rows: row(ROWS),
    columns: [{ id: "q3_c1", label: "Q3 question", responseType: "single", variableStem: "Q3", options: opt(["Option 1", "Option 2", "Option 3"]), validation: [], readOnly: false }] }),
  base("q4", "Q4", "composite", { variant: "matrix.numeric", rows: row(ROWS), columns: [
    { id: "q4_c1", label: "Old scale", responseType: "single", variableStem: "Q4", options: opt(FIVE.slice(0, 3)), validation: [], readOnly: false },
    { id: "c2", label: "Cups per week", responseType: "numeric", variableStem: "Q4_C2", options: [], validation: [], readOnly: false }] }),
];
def.flow = [{ type: "page", id: "p1", title: "Page 1", questionIds: ["q1", "q2", "q3", "q4"] }, { type: "end", id: "e1", status: "complete" }];
await h.loadDef(def);

const openQuestion = async (qid) => {
  await h.goTab("Questions");
  await page.waitForSelector(`[data-qid="${qid}"]`);
  if (!(await page.$(`[data-qid="${qid}"].selected`))) await page.click(`[data-qid="${qid}"] .qlist-item`);
  await page.waitForTimeout(300);
};
const Q = async (id) => (await h.readDef()).questions.find((q) => q.id === id);
/** what the respondent's grid shows for one question: headings, and how many of each control */
const drawn = async (id) => {
  const pv = await h.preview([id]);
  await pv.waitForSelector(`[data-qid="${id}"]`);
  const out = await pv.evaluate((qid) => { const r = document.querySelector(`[data-qid="${qid}"]`); return { text: r.innerText.replace(/\s+/g, " "), heads: [...r.querySelectorAll("thead th")].map((e) => e.innerText.trim()).filter(Boolean), radios: r.querySelectorAll('input[type="radio"], [role="radio"]').length, numbers: r.querySelectorAll('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]').length }; }, id);
  await pv.close();
  return out;
};

console.log("\n1 — a choice question becomes a single-select grid");
await openQuestion("q1");
await page.selectOption('[data-testid="variant-switcher"]', "matrix.single").catch(async () => { await page.selectOption('[data-testid="family-switcher"]', "matrix"); });
if (await page.$('[data-testid="type-change-dialog"]')) await page.click('[data-testid="type-change-confirm"]');
await page.waitForTimeout(400);
let q1 = await Q("q1");
if (q1.variant !== "matrix.single") { await openQuestion("q1"); await page.selectOption('[data-testid="variant-switcher"]', "matrix.single"); if (await page.$('[data-testid="type-change-dialog"]')) await page.click('[data-testid="type-change-confirm"]'); await page.waitForTimeout(400); q1 = await Q("q1"); }
assert.equal(q1.type, "matrix_single"); assert.equal(q1.variant, "matrix.single");
assert.deepEqual(q1.options.map((o) => o.label), FOUR, "its four options are the scale");
assert.deepEqual(q1.columns, [], "and no column was made to hold them");
ok("Single Select → Single-Select Matrix: the four options are the scale, and the definition carries no hidden column");
await h.setQuestion("q1", (q) => { q.rows = row(ROWS); });
let d1 = await drawn("q1");
assert.deepEqual(d1.heads, FOUR, `the respondent's headings: ${d1.heads.join(" | ")}`);
assert.ok(!/Option \d/.test(d1.text));
assert.equal(d1.radios, 12);
ok(`the respondent sees those four headings (${d1.heads.join(" · ")}) and 12 radio buttons`);

console.log("\n2 — a single-select grid becomes a Numeric Matrix");
await openQuestion("q2");
await page.selectOption('[data-testid="variant-switcher"]', "matrix.numeric");
await page.waitForSelector('[data-testid="type-change-dialog"]');
const told = await page.$eval('[data-testid="type-change-dialog"]', (e) => e.innerText);
assert.match(told, /5 scale points became 5 numeric columns with the same labels/);
await page.click('[data-testid="type-change-confirm"]');
await page.waitForTimeout(400);
const q2 = await Q("q2");
assert.equal(q2.type, "composite"); assert.equal(q2.variant, "matrix.numeric");
assert.deepEqual(q2.columns.map((c) => [c.label, c.responseType]), FIVE.map((l) => [l, "numeric"]));
assert.deepEqual(q2.rows.map((r) => r.label), ROWS);
ok("the dialog says what will happen before it does: the 5 scale points become 5 numeric columns with the same labels");
await openQuestion("q2");
const cards = await page.$$eval('[data-qid="q2"] [data-testid="column-card"], [data-testid="column-card"]', (els) => els.map((e) => ({ label: e.querySelector('[data-testid="column-label"]')?.innerText?.trim() ?? e.querySelector('[data-testid="column-label"]')?.value ?? "", fixed: e.querySelector('[data-testid="column-type-fixed"]')?.innerText?.trim() ?? null, wrong: !!e.querySelector('[data-testid="column-type-mismatch"]') })));
assert.deepEqual(cards.map((c) => c.label), FIVE, `the builder's column labels: ${JSON.stringify(cards)}`);
assert.ok(cards.every((c) => c.fixed === "numeric" && !c.wrong));
ok("the builder shows five columns under the author's labels, each numeric");
const d2 = await drawn("q2");
assert.deepEqual(d2.heads, FIVE);
assert.equal(d2.radios, 0, "a Numeric Matrix has no radio button");
assert.equal(d2.numbers, 15);
ok("the respondent gets 15 number fields under the five headings, and not one radio button");

console.log("\n3 — a grid stored with a leftover column of starter options");
const d3 = await drawn("q3");
assert.deepEqual(d3.heads, FIVE, `headings: ${d3.heads.join(" | ")}`);
assert.ok(!/Option \d/.test(d3.text), "no starter label reaches the respondent");
ok("the respondent sees the author's five headings, not Option 1 · Option 2 · Option 3");
await openQuestion("q3");
await page.waitForSelector('[data-testid="stale-fields"]');
assert.match(await page.$eval('[data-testid="stale-fields"]', (e) => e.innerText), /1 column — this grid's scale is its 5 options/);
await page.click('[data-testid="stale-fields-clear"]');
await page.waitForTimeout(400);
const q3 = await Q("q3");
assert.deepEqual(q3.columns, []); assert.deepEqual(q3.options.map((o) => o.label), FIVE);
assert.equal(await page.$('[data-testid="stale-fields"]'), null);
ok("the properties panel names the leftover column; one click removes it and the scale is untouched");

console.log("\n4 — a Numeric Matrix stored with a single-select first column");
await openQuestion("q4");
await page.waitForSelector('[data-testid="column-type-mismatch"]');
assert.match(await page.$eval('[data-testid="column-type-mismatch"]', (e) => e.innerText), /single — not a numeric column/);
assert.match(await page.$eval('[data-testid="stale-fields"]', (e) => e.innerText), /does not fit its type[\s\S]*column “Old scale” was single and is now numeric/);
ok("the builder shows the column as what it is — “single — not a numeric column” — and the panel says the configuration does not fit the type");
const before4 = await drawn("q4");
assert.ok(before4.radios > 0, "as stored, the respondent does get radio buttons in it");
await openQuestion("q4");
await page.click('[data-testid="column-type-fix"]');
await page.waitForTimeout(400);
const q4 = await Q("q4");
assert.deepEqual(q4.columns.map((c) => [c.label, c.responseType, c.options.length]), [["Old scale", "numeric", 0], ["Cups per week", "numeric", 0]]);
assert.equal(await page.$('[data-testid="column-type-mismatch"]'), null);
const d4 = await drawn("q4");
assert.equal(d4.radios, 0); assert.equal(d4.numbers, 6);
ok("“Make it numeric” corrects it: two numeric columns, six number fields, no radio button");

await h.close();
console.log(`\n${n} checks passed`);
