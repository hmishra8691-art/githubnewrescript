/**
 * ASK THE DASHBOARD (R8) — browser checks on the shared report page. Studio on :3000.
 *
 * The share API needs a database, so `/api/share/<token>` and `/api/share/<token>/ask` are answered here the way
 * the routes answer: the first with a snapshot computed by the real analytics engine, the second by the real
 * `askSnapshot` over that same snapshot. What this proves is the page; the route's gate is the share route's own.
 *
 *   1  the ask box is on a shared report; a question is answered with a sentence, a chart, a table, base and test
 *   2  a question the report does not cover is refused, and offers what the report covers; picking one answers it
 *   3  a question naming a viewer filter answers from that frozen part
 *   4  the box is not printed; no page errors
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { runAnalysis, askSnapshot, blockTitles, filterDataset, DEFAULT_THEME } from "../packages/analytics/dist/index.js";
import { kds } from "../packages/analytics/dist/analyses/knownFixture.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const TOKEN = "t".repeat(32);
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const D = { environment: "LIVE", dataset: "all" };
const ds = kds();
const run = (d) => ({
  sat: runAnalysis({ name: "Satisfaction by gender", kind: "crosstab", dataset: D, variables: ["SAT", "GENDER"], rows: ["SAT"], columns: ["GENDER"], measure: "pct_col" }, d),
  region: runAnalysis({ name: "Region by gender", kind: "crosstab", dataset: D, variables: ["REGION", "GENDER"], rows: ["REGION"], columns: ["GENDER"], measure: "pct_col" }, d),
});
const results = run(ds);
const north = run(filterDataset(ds, { type: "rule", source: { kind: "question", ref: "REGION" }, operator: "eq", value: 1 }));
const definition = { title: "Brand health", blocks: [{ id: "b1", type: "chart", title: "How satisfied customers are", analysisId: "sat", chart: { type: "bar", options: {} } }, { id: "b2", type: "table", title: "Where customers live", analysisId: "region" }] };
const frozen = { results, filters: [{ id: "f1", name: "North stores" }], filterResults: { f1: north }, drill: null };

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const json = (r, body, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
await page.route(`**/api/share/${TOKEN}`, (r) => json(r, { report: { name: "Brand health", title: definition.title, blocks: definition.blocks, viewerSegments: [], branding: {} }, theme: DEFAULT_THEME, results, viewerFilters: frozen.filters, filterResults: frozen.filterResults, drill: null, version: 3, publishedAt: new Date().toISOString(), mode: "snapshot", dataset: { responses: 12 }, permission: "viewer" }));
const asked = [];
await page.route(`**/api/share/${TOKEN}/ask`, async (r) => {
  const { question } = JSON.parse(r.request().postData() ?? "{}");
  asked.push(question);
  const { resultId, others, ...rest } = askSnapshot(question, frozen, { titles: blockTitles(definition) });
  return json(r, { ...rest, others: others.map((o) => o.title), viewerScope: null, version: 3 });
});
await page.goto(`${STUDIO}/share/${TOKEN}`);
await page.waitForSelector('[data-testid="ax-share-view"]');

console.log("\n1 — a question answered from the report");
await page.fill('[data-testid="ax-share-ask-input"]', "How satisfied are customers?");
await page.click('[data-testid="ax-share-ask-go"]');
await page.waitForSelector('[data-testid="ax-share-answer"][data-status="answered"]');
const text = await page.textContent('[data-testid="ax-share-answer-text"]');
assert.match(text, /^How satisfied customers are\. Highest: .*Base: n = 11 \(All respondents\)\. Chi-square test/);
assert.ok(await page.$('[data-testid="ax-share-answer"] svg'), "a chart is drawn");
assert.ok(await page.$('[data-testid="ax-share-answer"] table'), "the table is shown");
const facts = await page.textContent('[data-testid="ax-share-answer-facts"]');
assert.match(facts, /Base: n = 11/);
assert.match(facts, /p = 0\.812, not significant at 5%/);
ok(`“${text.slice(0, 110)}…” with chart, table, base and test`);

console.log("\n2 — a question the report does not cover");
await page.fill('[data-testid="ax-share-ask-input"]', "average income by education");
await page.click('[data-testid="ax-share-ask-go"]');
await page.waitForSelector('[data-testid="ax-share-answer"][data-status="not_in_report"]');
assert.match(await page.textContent('[data-testid="ax-share-answer-text"]'), /does not show that\. It answers from what was published and cannot run new cuts/);
assert.equal(await page.$('[data-testid="ax-share-answer"] table'), null);
await page.click('[data-testid="ax-share-answer"] button:has-text("Where customers live")');
await page.waitForSelector('[data-testid="ax-share-answer"][data-status="answered"]');
assert.match(await page.textContent('[data-testid="ax-share-answer-text"]'), /^Where customers live\./);
ok("refused with what the report covers; picking “Where customers live” answers it");

console.log("\n3 — a viewer filter named in the question");
await page.fill('[data-testid="ax-share-ask-input"]', "satisfied customers in north stores");
await page.click('[data-testid="ax-share-ask-go"]');
await page.waitForFunction(() => /\(North stores\)/.test(document.querySelector('[data-testid="ax-share-answer-text"]')?.textContent ?? ""));
const scoped = await page.textContent('[data-testid="ax-share-answer-facts"]');
assert.match(scoped, new RegExp(`Base: n = ${north.sat.base.n} · North stores`));
assert.notEqual(north.sat.base.n, results.sat.base.n);
ok(`answered from the frozen “North stores” part (n = ${north.sat.base.n}, not ${results.sat.base.n})`);

console.log("\n4 — print and page errors");
await page.emulateMedia({ media: "print" });
assert.equal(await page.isVisible('[data-testid="ax-share-ask"]'), false, "the ask box is not printed");
await page.emulateMedia({ media: "screen" });
assert.deepEqual(errors, []);
assert.equal(asked.length, 4);
ok("the ask box is left out of print; no page errors");

await browser.close();
console.log(`\n${passed} passed`);
