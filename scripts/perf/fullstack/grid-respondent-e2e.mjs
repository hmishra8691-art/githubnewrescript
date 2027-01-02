/**
 * EVERY GRID THROUGH A LIVE LINK: ANSWERED, STORED, DESCRIBED AND EXPORTED AS THE TYPE IT IS (2027-01-01).
 *
 * A published survey of six grids with labels that exist nowhere else — two of them made by the type picker's own
 * function out of other types (a Single Select → Single-Select Matrix; a Single-Select Matrix → Numeric Matrix),
 * which is how the two production faults were made. Answered through /s/<client>/<study> on a 1280 px screen and
 * again on a 390 px touch screen. Then:
 *
 *   the database     each answer has its type's shape: a code per row; a list of codes per row; a NUMBER per cell
 *                    (not a string, not a code); a string per cell; a code per cell
 *   the dictionary   a numeric grid's variables are numeric with no value labels; a choice grid's carry the author's
 *                    scale labels; every variable label names the author's row and column
 *   the export       the CSV in label mode prints the author's labels, and numbers as numbers
 *
 * Needs the stack of README.md with the runtime on :3001. Creates its own workspace on each run.
 *   PGHOST=… PGPORT=… PGUSER=… PGDATABASE=… RESCRIPT_REPO=/path/to/checkout node grid-respondent-e2e.mjs
 */
import pg from "pg";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
const REPO = process.env.RESCRIPT_REPO ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const imp = (p) => import(pathToFileURL(resolve(REPO, p)).href);
const { chromium } = await imp("scripts/lib/playwright.mjs");
const { SurveyDefinition, QUESTION_VARIANTS } = await imp("packages/schema/dist/index.js");
const E = await imp("packages/engine/dist/index.js");
const X = await imp("packages/exporters/dist/index.js");
const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let failed = 0, passed = 0;
const ok = (name, cond, detail = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`); if (cond) passed++; else failed++; };

let n = 0; const ids = (p) => `${p}_${++n}`;
const V = (id) => QUESTION_VARIANTS.find((v) => v.id === id);
const ROWS = ["Harbour Blend", "Summit Roast", "Orchard Decaf"];
const make = (variant, id, patch = {}) => { const q = E.withStarterOptions(E.createQuestionFromVariant(V(variant), { code: id.toUpperCase(), variableName: id.toUpperCase() }, ids), ids); return { ...q, id, text: `${id.toUpperCase()} — ${V(variant).name}`, ...patch }; };
const opts = (labels) => labels.map((label, i) => ({ code: i + 1, label, flags: [] }));
const rows = () => ROWS.map((label, i) => ({ code: `r${i + 1}`, label, flags: [], validation: [], required: false }));
const as = (q, variant) => ({ ...E.migrateQuestionType(q, V(variant)).q, id: q.id, text: q.text });

const FOUR = ["Never heard of it", "Heard the name", "Tried it once", "Use it weekly"];
const FIVE = ["Dreadful", "Poor", "Middling", "Good", "Outstanding"];
const qs = [
  /* made the way the first production fault was made */
  { ...as(make("single_select.radio", "g_single", { options: opts(FOUR) }), "matrix.single"), rows: rows() },
  make("matrix.multi", "g_multi", { options: opts(["At breakfast", "At work", "After dinner"]), rows: rows() }),
  /* made the way the second was */
  as(make("matrix.single", "g_num", { options: opts(FIVE), rows: rows() }), "matrix.numeric"),
  (() => { const q = make("matrix.text", "g_text", { rows: rows() }); q.columns = q.columns.map((c) => ({ ...c, label: "In your own words" })); return q; })(),
  (() => { const q = make("matrix.dropdown", "g_drop", { rows: rows() }); q.columns = q.columns.map((c) => ({ ...c, label: "Where bought", options: opts(["Supermarket", "Online", "Café"]) })); return q; })(),
  (() => { const q = make("matrix.constant_sum", "g_sum", { rows: rows().slice(0, 2) }); q.columns = [["c1", "Weekdays"], ["c2", "Weekends"]].map(([id, label], i) => ({ id, label, responseType: "numeric", variableStem: `G_SUM_C${i + 1}`, options: [], validation: [], readOnly: false, min: 0 })); return q; })(),
];
const def = SurveyDefinition.parse({ meta: { id: "grid-e2e", code: "GRIDE2E", title: "Grids", version: "1" }, questions: qs, flow: qs.map((q, i) => ({ type: "page", id: `p${i + 1}`, questionIds: [q.id] })) });
const Qd = (id) => def.questions.find((q) => q.id === id);
ok("as built: the two converted grids are what they were changed to, with the labels they had", Qd("g_single").type === "matrix_single" && Qd("g_single").columns.length === 0 && Qd("g_single").options.map((o) => o.label).join() === FOUR.join()
  && Qd("g_num").variant === "matrix.numeric" && Qd("g_num").columns.map((c) => `${c.label}:${c.responseType}`).join() === FIVE.map((l) => `${l}:numeric`).join() && E.surveyIntegrity(def).counts.error === 0, JSON.stringify(E.surveyIntegrity(def).counts));

const db = new pg.Client(); await db.connect();
const SLUG = `gridco-${Date.now().toString(36)}`;
const cust = (await db.query("insert into public.customers (slug, name) values ($1, 'Grid journey workspace') returning id", [SLUG])).rows[0].id;
const sv = (await db.query("insert into public.surveys (customer_id, code, title, status) values ($1, 'GRIDE2E', 'Grids', 'live') returning id", [cust])).rows[0].id;
const ver = (await db.query("insert into public.survey_versions (survey_id, version, definition) values ($1, '1.0', $2) returning id", [sv, JSON.stringify(def)])).rows[0].id;
await db.query("update public.surveys set current_version_id = $1 where id = $2", [ver, sv]);
await db.query("insert into public.deployments (survey_id, version_id, client_slug, study_slug, mode, active) values ($1, $2, $3, 'grids', 'live', true)", [sv, ver, SLUG]);
await db.query("insert into public.project_wallets (customer_id, survey_id, balance, total_added, state) values ($1, $2, 1000000, 1000000, 'active')", [cust, sv]);

const browser = await chromium.launch();
async function respond(label, ctxOpts, touch) {
  const ctx = await browser.newContext(ctxOpts); const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  const act = (loc) => (touch ? loc.tap() : loc.click());
  const next = () => act(page.locator('[data-testid="rs-next"]'));
  const on = async (id) => { await page.waitForSelector(`[data-qid="${id}"]`, { timeout: 20000 }); return page.locator(`[data-qid="${id}"]`); };
  const text = async (id) => (await page.locator(`[data-qid="${id}"]`).innerText()).replace(/\s+/g, " ");
  const names = (id) => page.evaluate((q) => [...document.querySelectorAll(`[data-qid="${q}"] [aria-label]`)].map((e) => e.getAttribute("aria-label")).join(" "), id);
  const shows = async (id, labels) => { const t = `${await text(id)} ${await names(id)}`; return labels.filter((l) => !t.includes(l)); };
  await page.goto(`${RUNTIME}/s/${SLUG}/grids`, { waitUntil: "networkidle" });

  /* single-select grid: row i gets point i+1 (1, 2, 3) */
  let q = await on("g_single");
  ok(`[${label}] single-select grid shows its four configured headings and three rows, no starter label`, (await shows("g_single", [...FOUR, ...ROWS])).length === 0 && !/Option \d/.test(await text("g_single")), (await shows("g_single", [...FOUR, ...ROWS])).join(", "));
  for (let i = 0; i < 3; i++) await act(q.locator("tbody tr").filter({ has: page.locator('input[type="radio"]') }).nth(i).locator('input[type="radio"]').nth(i));
  await next();
  /* multi-select grid: row 1 → points 1 and 3; row 2 → 2; row 3 → 1 */
  q = await on("g_multi");
  const mrow = (i) => q.locator("tbody tr").filter({ has: page.locator('input[type="checkbox"]') }).nth(i).locator('input[type="checkbox"]');
  for (const [r, c] of [[0, 0], [0, 2], [1, 1], [2, 0]]) await act(mrow(r).nth(c));
  await next();
  /* numeric matrix: 15 number fields, no radio; the cell of row i, column j gets (i+1)*10 + j + 0.5 */
  q = await on("g_num");
  const nums = q.locator('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]');
  ok(`[${label}] Numeric Matrix is number fields under its five configured headings — no radio button`, await nums.count() === 15 && await q.locator('input[type="radio"], [role="radio"]').count() === 0 && (await shows("g_num", [...FIVE, ...ROWS])).length === 0, `${await nums.count()} number fields, ${await q.locator('input[type="radio"]').count()} radios; missing: ${(await shows("g_num", [...FIVE, ...ROWS])).join(", ")}`);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 5; j++) await nums.nth(i * 5 + j).fill(String((i + 1) * 10 + j + 0.5));
  await next();
  q = await on("g_text");
  const texts = q.locator('input[type="text"], input:not([type]), textarea');
  for (let i = 0; i < 3; i++) await texts.nth(i).fill(`note ${i + 1} — ${ROWS[i]}`);
  await next();
  q = await on("g_drop");
  const sels = q.locator("select");
  ok(`[${label}] Dropdown Matrix offers its configured choices`, await sels.count() === 3 && (await sels.first().locator("option").allInnerTexts()).join("|").includes("Supermarket") && !/Choice \d/.test((await sels.first().locator("option").allInnerTexts()).join("|")));
  for (let i = 0; i < 3; i++) await sels.nth(i).selectOption({ index: i + 1 });
  await next();
  q = await on("g_sum");
  ok(`[${label}] Constant-Sum Matrix shows its two configured column headings`, (await shows("g_sum", ["Weekdays", "Weekends", ROWS[0], ROWS[1]])).length === 0 && !/Column \d/.test(await text("g_sum")));
  const sums = q.locator('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]');
  for (const [i, v] of [[0, 60], [1, 40], [2, 25], [3, 75]]) await sums.nth(i).fill(String(v));
  await next();
  await page.waitForFunction(() => !document.querySelector("[data-qid]") && !/Saving your answers/.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
  ok(`[${label}] the survey completes with no script error`, await page.locator("[data-qid]").count() === 0 && errors.length === 0, errors[0] ?? "");
  await ctx.close();
}
await respond("desktop 1280", { viewport: { width: 1280, height: 900 } }, false);
await respond("phone 390", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, true);
await browser.close();

/* ---------------------------------------------------------------- the database */
const stored = (await db.query("select status, answers, session_id, started_at from public.responses where survey_id = $1 order by started_at", [sv])).rows;
ok("two complete responses are stored", stored.length === 2 && stored.every((r) => r.status === "complete"), stored.map((r) => r.status).join());
for (const [i, r] of stored.entries()) {
  const a = r.answers ?? {}, who = i === 0 ? "desktop" : "phone";
  ok(`[${who}] single-select grid: one option code per row — r1→1, r2→2, r3→3`, JSON.stringify(Object.entries(a.g_single ?? {}).map(([k, v]) => [k, Number(v)]).sort()) === JSON.stringify([["r1", 1], ["r2", 2], ["r3", 3]]), JSON.stringify(a.g_single));
  const m = a.g_multi ?? {};
  ok(`[${who}] multi-select grid: a list of codes per row`, Array.isArray(m.r1) && m.r1.map(Number).sort().join() === "1,3" && m.r2?.map(Number).join() === "2" && m.r3?.map(Number).join() === "1", JSON.stringify(m));
  const num = a.g_num ?? {}; const cols = Qd("g_num").columns.map((c) => c.id);
  const cells = ["r1", "r2", "r3"].flatMap((rc, ri) => cols.map((cid, ci) => [num[rc]?.[cid], (ri + 1) * 10 + ci + 0.5]));
  ok(`[${who}] Numeric Matrix: a NUMBER in each of its 15 cells, the one typed there — not a string, not an option code`, cells.length === 15 && cells.every(([got, want]) => typeof got === "number" && got === want), JSON.stringify(num).slice(0, 160));
  const t = a.g_text ?? {}; const tc = Qd("g_text").columns[0].id;
  ok(`[${who}] Text Matrix: the text typed per row`, ["r1", "r2", "r3"].every((rc, k) => t[rc]?.[tc] === `note ${k + 1} — ${ROWS[k]}`), JSON.stringify(t).slice(0, 120));
  const d = a.g_drop ?? {}; const dc = Qd("g_drop").columns[0].id;
  ok(`[${who}] Dropdown Matrix: the chosen option's code per row — 1, 2, 3`, ["r1", "r2", "r3"].map((rc) => Number(d[rc]?.[dc])).join() === "1,2,3", JSON.stringify(d));
  const s = a.g_sum ?? {};
  ok(`[${who}] Constant-Sum Matrix: numbers per cell that sum to 100 in each row`, typeof s.r1?.c1 === "number" && s.r1.c1 + s.r1.c2 === 100 && s.r2.c1 + s.r2.c2 === 100, JSON.stringify(s));
}

/* ---------------------------------------------------------------- the dictionary and the export */
const dict = E.buildVariableDictionary(def);
const of = (prefix) => dict.filter((v) => v.name.startsWith(prefix));
const numVars = of("G_NUM");
ok("dictionary: the Numeric Matrix is 15 numeric variables with no value labels, each named by its row and its column", numVars.length === 15 && numVars.every((v) => v.dataType === "numeric" && !Object.keys(v.valueLabels ?? {}).length) && ROWS.every((r) => numVars.some((v) => v.label.includes(r))) && FIVE.every((c) => numVars.some((v) => v.label.includes(c))), `${numVars.length} variables; e.g. ${numVars[0]?.label}`);
const sVars = of("G_SINGLE");
ok("dictionary: the single-select grid's three variables carry the author's four scale labels as value labels", sVars.length === 3 && sVars.every((v) => Object.values(v.valueLabels ?? {}).join() === FOUR.join()), JSON.stringify(sVars[0]?.valueLabels));
const sav = numVars.map((v) => X.savVariableFor(v));
ok("SPSS: the Numeric Matrix's variables are numeric, the Text Matrix's are strings", sav.every((v) => v.type === "numeric") && of("G_TEXT").map((v) => X.savVariableFor(v)).every((v) => v.type === "string"));
const states = stored.map((r) => ({ sessionId: r.session_id, respondentId: null, surveyVersion: "1.0", startedAt: r.started_at, status: r.status, answers: r.answers, embedded: {}, calculated: {}, flags: [] }));
const csv = X.responsesToCSV(def, states, undefined, { valueMode: "label", headerMode: "label" });
const [head, first] = csv.split(/\r?\n/);
ok("CSV in label mode: headings name the author's rows and columns; values are the author's labels and the typed numbers", ROWS.every((r) => head.includes(r)) && FIVE.every((c) => head.includes(c)) && head.includes("Weekdays") && !/Option \d|Column \d|Choice \d/.test(head + first)
  && first.includes("Never heard of it") && first.includes("Supermarket") && /(^|,)10\.5(,|$)/.test(first) && /(^|,)34\.5(,|$)/.test(first), first.slice(0, 200));
await db.end();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
