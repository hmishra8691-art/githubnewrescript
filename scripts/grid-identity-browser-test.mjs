/**
 * EVERY GRID, DRAWN BY THE REAL RUNTIME, IS THE GRID IT SAYS IT IS AND SHOWS THE LABELS IT WAS GIVEN (2027-01-01).
 *
 * The respondent's side of packages/engine/src/gridIdentity.test.ts. Each grid variant is created as the picker
 * creates it and given labels that exist nowhere else; the runtime's /preview draws it at 1280 px and 390 px; the
 * page is then read:
 *
 *   labels    every configured row label and every configured heading (scale point or column) is on the page, and
 *             no starter label ("Option 1", "Column 2", "Choice 3") is
 *   controls  the controls are the type's own: numbers in a numeric or constant-sum grid and not one radio button,
 *             radio buttons in a single-select grid and not one checkbox, and so on
 *
 * plus the two states found in production, and every grid changed from a single-select grid by the type picker's
 * own function (`migrateQuestionType`).
 *
 *   RUNTIME_URL=http://localhost:3001 node scripts/grid-identity-browser-test.mjs
 */
import { chromium } from "./lib/playwright.mjs";
import { sendPreview } from "./lib/preview.mjs";
import { SurveyDefinition, QUESTION_VARIANTS, isSelectableVariant } from "../packages/schema/dist/index.js";
import * as E from "../packages/engine/dist/index.js";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let failed = 0, passed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`); if (ok) passed++; else failed++; };
let n = 0; const ids = (p) => `${p}_${++n}`;
const V = (id) => QUESTION_VARIANTS.find((v) => v.id === id);
const word = (k) => ["Zephyr", "Quartz", "Maple", "Indigo", "Falcon", "Nectar", "Willow", "Cobalt", "Ember"][k % 9];
/** labels unique to this question and this axis: "Q3 row Maple", "Q3 head Zephyr" */
function make(id, tag) {
  const q = E.withStarterOptions(E.createQuestionFromVariant(V(id), { code: tag, variableName: tag }, ids), ids);
  q.text = `${tag}: ${V(id).name}`;
  q.rows = q.rows.map((r, i) => ({ ...r, label: String(r.label).includes("|") ? `${tag} left ${word(i)} | ${tag} right ${word(i + 3)}` : `${tag} row ${word(i)}` }));
  q.options = q.options.map((o, i) => ({ ...o, label: `${tag} point ${word(i)}` }));
  q.columns = q.columns.map((c, i) => ({ ...c, label: `${tag} head ${word(i)}`, options: (c.options ?? []).map((o, k) => ({ ...o, label: `${tag} pick ${word(k)}` })) }));
  return q;
}
/** what the respondent must be able to read, and which controls the type is made of */
function expectation(q) {
  const v = V(q.variant);
  const rows = q.rows.flatMap((r) => String(r.label).split("|").map((x) => x.trim()));
  const model = v.responseModel;
  const heads = model === "cells" ? q.columns.map((c) => c.label) : q.options.map((o) => o.label);
  const types = new Set(q.columns.map((c) => c.responseType));
  const kind = model === "cells"
    ? (types.size === 1 ? [...types][0] : "mixed")
    : v.renderer === "dragmatrix" ? "drag" : q.type === "matrix_multi" ? "multi" : q.type === "matrix_numeric" ? "rating" : "single";
  return { rows, heads, kind };
}
const grids = QUESTION_VARIANTS.filter((v) => v.family === "matrix" && v.status === "stable" && isSelectableVariant(v));
const cases = grids.map((v, i) => ({ name: v.name, q: make(v.id, `G${i + 1}`) }));
/* every grid the type picker can make out of a single-select grid and a multi-select grid */
for (const from of ["matrix.single", "matrix.multi"]) for (const to of ["matrix.numeric", "matrix.text", "matrix.dropdown", "matrix.constant_sum", "matrix.likert", "matrix.multi", "matrix.single"]) {
  if (from === to) continue;
  const tag = `T${cases.length + 1}`;
  const m = E.migrateQuestionType(make(from, tag), V(to));
  cases.push({ name: `${V(from).name} changed to ${V(to).name}`, q: { ...m.q, id: ids("q"), text: `${tag}: ${V(from).name} → ${V(to).name}` }, changed: true });
}
/* and back: a numeric and a constant-sum grid changed into choice grids */
for (const [from, to] of [["matrix.numeric", "matrix.single"], ["matrix.constant_sum", "matrix.multi"], ["matrix.dropdown", "matrix.numeric"]]) {
  const tag = `T${cases.length + 1}`;
  const m = E.migrateQuestionType(make(from, tag), V(to));
  cases.push({ name: `${V(from).name} changed to ${V(to).name}`, q: { ...m.q, id: ids("q"), text: `${tag}` }, changed: true });
}
/* the two production states, as stored */
const shadow = make("matrix.single", "S1");
shadow.columns = [{ id: "s1_c1", label: "S1 leftover", responseType: "single", variableStem: "S1", options: [1, 2, 3].map((k) => ({ code: k, label: `Option ${k}`, flags: [] })), validation: [], readOnly: false }];
cases.push({ name: "a single-select grid carrying a leftover column of starter options", q: shadow, expectHeads: shadow.options.map((o) => o.label) });

const def = SurveyDefinition.parse({ meta: { id: "grids", code: "GR", title: "Grids", version: "1" }, questions: cases.map((c) => c.q), flow: [{ type: "page", id: "p", questionIds: cases.map((c) => c.q.id) }] });

function read([list]) {
  const out = {};
  for (const { id } of list) {
    const root = document.querySelector(`[data-qid="${id}"]`);
    if (!root) { out[id] = null; continue; }
    const text = root.innerText.replace(/\s+/g, " ");
    /* also what is announced: a stacked card may carry a heading only in the control's accessible name */
    const names = [...root.querySelectorAll("[aria-label], [title], option")].map((e) => `${e.getAttribute("aria-label") ?? ""} ${e.getAttribute("title") ?? ""} ${e.tagName === "OPTION" ? e.textContent : ""}`).join(" ");
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const count = (sel) => [...root.querySelectorAll(sel)].filter((e) => vis(e) || e.closest("label")).length;
    out[id] = {
      text, names,
      generic: (text.match(/\b(?:Option|Column|Choice) \d+\b/g) ?? []).slice(0, 4),
      radios: count('input[type="radio"], [role="radio"]'),
      checks: count('input[type="checkbox"], [role="checkbox"]'),
      selects: count('select, [role="combobox"], [aria-haspopup="listbox"]'),
      numbers: count('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]'),
      texts: count('input[type="text"]:not([inputmode]), input:not([type]):not([inputmode]), textarea'),
      ranges: count('input[type="range"], [role="slider"]'),
      sideScroll: root.scrollWidth > root.clientWidth + 1,
    };
  }
  return out;
}

const browser = await chromium.launch();
for (const [label, viewport] of [["desktop 1280", { width: 1280, height: 900 }], ["tablet 768", { width: 768, height: 1024 }], ["phone 390", { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport, ...(viewport.width < 1024 ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  await page.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle" });
  await sendPreview(page, { definition: def }, { selector: "[data-qid]", timeout: 60000 });
  await page.waitForTimeout(1500);
  const seen = await page.evaluate(read, [cases.map((c) => ({ id: c.q.id }))]);
  for (const c of cases) {
    const s = seen[c.q.id]; const want = expectation(c.q); const heads = c.expectHeads ?? want.heads;
    if (!s) { check(`[${label}] ${c.name}: drawn`, false, "not on the page"); continue; }
    const all = `${s.text} ${s.names}`;
    const missRows = want.rows.filter((l) => !all.includes(l)); const missHeads = heads.filter((l) => !all.includes(l));
    check(`[${label}] ${c.name}: its ${want.rows.length} row labels and ${heads.length} headings, and no starter label`, missRows.length === 0 && missHeads.length === 0 && s.generic.length === 0,
      [missRows.length ? `rows missing: ${missRows.join(", ")}` : "", missHeads.length ? `headings missing: ${missHeads.join(", ")}` : "", s.generic.length ? `starter labels shown: ${s.generic.join(", ")}` : ""].filter(Boolean).join("; "));
    const k = want.kind; const nRows = c.q.rows.length;
    const ok =
      k === "numeric" ? s.numbers >= nRows && s.radios === 0 && s.checks === 0 && s.selects === 0
      : k === "text" || k === "longtext" ? s.texts >= nRows && s.radios === 0 && s.checks === 0 && s.numbers === 0
      : k === "dropdown" ? s.selects >= nRows && s.radios === 0 && s.numbers === 0
      : k === "multi_dropdown" ? s.radios === 0 && s.numbers === 0
      /* one choice per row: as many radio buttons as rows × points, no checkbox, no number field */
      : k === "single" ? s.radios === nRows * heads.length && s.checks === 0 && s.numbers === 0
      : k === "multi" ? s.checks === nRows * heads.length && s.radios === 0 && s.numbers === 0
      /* a rating per row (stars, a slider): its own control, never a checkbox or a typed number */
      : k === "rating" ? s.checks === 0 && s.numbers === 0 && (s.radios > 0 || s.ranges > 0)
      /* drag each row onto a point: no form control at all */
      : k === "drag" ? s.checks === 0 && s.numbers === 0 && s.selects === 0
      : true;
    check(`[${label}] ${c.name}: drawn with ${k} controls and no other type's`, ok, `radios ${s.radios}, checkboxes ${s.checks}, dropdowns ${s.selects}, number fields ${s.numbers}, text fields ${s.texts}, sliders ${s.ranges}`);
  }
  check(`[${label}] no script error`, errors.length === 0, errors[0] ?? "");
  await ctx.close();
}
await browser.close();
console.log(`\n${passed} passed, ${failed} failed (${cases.length} grids at three widths)`);
process.exit(failed ? 1 : 0);
