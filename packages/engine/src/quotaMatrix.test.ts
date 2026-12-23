import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type Condition, type QuotaCell } from "@rescript/schema";
import {
  addDimension, addValue, applyCountBlock, changeValue, checkQuotas, distribute, parseCountBlock, sharesOf, spreadOver, spreadTotal, createResponseState, enforceQuota, filterRows, includeRows, lintSurveyLogic, matchingCells, matrixCellId, matrixSources, matrixTotals, matrixWarnings,
  MAX_MATRIX_ROWS, quotaFullSetting, quotaMatrix, removeDimension, setLimits, setQuotaFullAction, setValueOn, setValuesOn, sortRows, tableRows, tableSize,
  type MatrixEdit, type MatrixLayout, type MatrixTable,
} from "./index.js";

/*
 * THE QUOTA MATRIX (2026-12-24): a quota as a table of combinations. The tests hold it to three things. What a
 * tick writes is an ordinary cell that the existing quota engine counts and enforces. The table is read back from
 * the cells alone. And a cell it cannot read is left exactly as it was.
 */
const G = "q_gender", A = "q_age", R = "q_region", B = "q_brands", N = "q_years", M = "q_grid", F = "q_spend", X = "q_rank";
const SEG = "embedded:SEGMENT", SCORE = "embedded:SCORE", CAT = "calculation:AGECAT", IDX = "calculation:INDEX";
const base = (cells: unknown[] = [], more: Record<string, unknown> = {}) => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Matrix", version: "1.0" },
  questions: [
    { id: G, code: "Q1", variableName: "GENDER", type: "single_select", text: "What is your gender?", options: [{ code: 1, label: "Male" }, { code: 2, label: "Female" }, { code: 3, label: "Other" }, { code: 4, label: "Prefer not to say" }, { code: 5, label: "Not specified" }] },
    { id: A, code: "Q2", variableName: "AGE", type: "single_select", text: "Age group", options: [{ code: 1, label: "18–24" }, { code: 2, label: "25–34" }, { code: 3, label: "35–44" }, { code: 4, label: "45+" }] },
    { id: R, code: "Q3", variableName: "REGION", type: "dropdown", text: "Region", options: ["North", "South", "East", "West", "Central"].map((label, i) => ({ code: i + 1, label })) },
    { id: B, code: "Q4", variableName: "BRANDS", type: "multi_select", text: "Brands used", options: [{ code: 1, label: "Alpha" }, { code: 2, label: "Beta" }, { code: 3, label: "Gamma" }] },
    { id: N, code: "Q5", variableName: "YEARS", type: "numeric", text: "What is your age?" },
    { id: M, code: "Q6", variableName: "RATE", type: "matrix_single", text: "Rate each brand", rows: [{ code: "a", label: "Brand A" }, { code: "b", label: "Brand B" }, { code: "c", label: "Brand C" }], options: [{ code: 1, label: "Excellent" }, { code: 2, label: "Good" }, { code: 3, label: "Average" }, { code: 4, label: "Poor" }] },
    { id: F, code: "Q7", variableName: "SPEND", type: "numeric_list", text: "Monthly spend", rows: [{ code: "food", label: "Food" }, { code: "fuel", label: "Fuel" }] },
    { id: X, code: "Q8", variableName: "RANK", type: "ranking", text: "Rank them", options: [{ code: 1, label: "One" }, { code: 2, label: "Two" }] },
  ],
  embeddedData: [{ name: "SEGMENT", label: "Customer segment" }, { name: "SCORE", label: "Panel score", dataType: "integer" }],
  calculations: [{ id: "c1", targetVariable: "AGECAT", label: "Age category", expression: "1", dataType: "text" }, { id: "c2", targetVariable: "INDEX", label: "Index", expression: "1", dataType: "numeric" }],
  quotas: [{ id: "QT", name: "Main", mode: "hard", cells, onFull: { kind: "terminate" }, countStatus: ["complete"] }],
  flow: [{ type: "page", id: "p1", questionIds: [G, A, R, B, N, M, F, X] }, { type: "end", id: "e", status: "complete" }],
  ...more,
});
const O = { quotaId: "QT", limit: 50 };
const done = (r: MatrixEdit) => { assert.equal(r.ok, true, !r.ok ? r.error : ""); return r as Extract<MatrixEdit, { ok: true }>; };
const why = (r: MatrixEdit) => (r.ok ? "ok" : r.error);
const labels = (cells: QuotaCell[]) => cells.map((c) => c.label);
const table = (cells: QuotaCell[], def = base(), layout?: MatrixLayout): MatrixTable => quotaMatrix({ cells }, def, layout).tables[0];
const rule = (ref: string, operator: string, value: unknown, value2?: unknown, kind = "question") => ({ type: "rule", source: { kind, ref }, operator, value, ...(value2 !== undefined ? { value2 } : {}) });
const who = (def: SurveyDefinition, answers: Record<string, unknown>, more: Partial<{ embedded: Record<string, unknown>; calculated: Record<string, unknown> }> = {}) => {
  const s = createResponseState(def); Object.assign(s.answers, answers); Object.assign(s.embedded, more.embedded ?? {}); Object.assign(s.calculated, more.calculated ?? {});
  return matchingCells(def, s, def.quotas[0]).map((id) => def.quotas[0].cells.find((c) => c.id === id)!.label);
};
const noErrors = (def: SurveyDefinition) => assert.deepEqual(lintSurveyLogic(def).filter((i) => /quota/i.test(JSON.stringify(i)) && (i as { severity?: string }).severity === "error"), []);

test("a quota can be built on option, number, date and text questions, grids, hidden fields and calculations; the rest are named with the reason", () => {
  const { usable, unusable } = matrixSources(base());
  assert.deepEqual(usable.map((s) => `${s.code}:${s.from}:${s.type}:${s.listed ? "listed" : "written"}`), [
    "Q1:question:single:listed", "Q2:question:single:listed", "Q3:question:single:listed", "Q4:question:multi:listed", "Q5:question:number:written",
    "Q6:question:grid:listed", "Q7:question:gridnum:written", "SEGMENT:embedded:text:written", "SCORE:embedded:number:written", "AGECAT:calculation:text:written", "INDEX:calculation:number:written",
  ]);
  assert.deepEqual(unusable.map((u) => `${u.code}: ${u.why}`), ["Q8: a ranking"]);
});

test("picking one question lists every answer as a row, ticked, with a count: nothing is added by hand", () => {
  const def = base();
  const r = done(addDimension([], def, null, G, O));
  assert.deepEqual(labels(r.cells), ["Male", "Female", "Other", "Prefer not to say", "Not specified"]);
  assert.deepEqual(r.cells.map((c) => [c.when, c.limit, c.limitType]), [1, 2, 3, 4, 5].map((code) => [rule(G, "selected", String(code)), 50, "count"]));
  const t = table(r.cells);
  assert.deepEqual(t.dims.map((d) => [d.code, d.values.length, d.values.every((v) => v.on && v.own)]), [["Q1", 5, true]]);
  assert.deepEqual(tableRows(t).map((row) => [row.labels, !!row.cell]), [[["Male"], true], [["Female"], true], [["Other"], true], [["Prefer not to say"], true], [["Not specified"], true]]);
  noErrors(base(r.cells));
});

test("two questions: every combination is a row; the cells are 'Gender is … AND Age is …'", () => {
  const def = base();
  let cells = done(addDimension([], def, null, G, O)).cells;
  cells = done(setValueOn(cells, def, table(cells), G, "q_gender=3", false, O)).cells;
  cells = done(setValueOn(cells, def, table(cells), G, "q_gender=4", false, O)).cells;
  cells = done(setValueOn(cells, def, table(cells), G, "q_gender=5", false, O)).cells;
  cells = setLimits(cells, [cells[1].id], 120);
  const r = done(addDimension(cells, def, table(cells), A, O));
  assert.equal(r.cells.length, 8);
  assert.deepEqual(labels(r.cells), ["Male · 18–24", "Male · 25–34", "Male · 35–44", "Male · 45+", "Female · 18–24", "Female · 25–34", "Female · 35–44", "Female · 45+"]);
  assert.deepEqual(r.cells[5].when, { type: "group", op: "and", children: [rule(G, "selected", "2"), rule(A, "selected", "2")] });
  assert.deepEqual(r.cells.map((c) => c.limit), [50, 50, 50, 50, 120, 120, 120, 120], "each new row starts with the count of the row it came from");
  const t = table(r.cells);
  assert.equal(tableSize(t), 8);
  assert.deepEqual(t.dims[0].values.map((v) => `${v.label}:${v.on ? "on" : "off"}`), ["Male:on", "Female:on", "Other:off", "Prefer not to say:off", "Not specified:off"], "the answers taken out are still offered, to be put back");
  noErrors(base(r.cells));
});

test("the brief's example: keep Female 18–24, Female 25–34 and Male 25–34; the quota engine counts exactly those", () => {
  const blank = base();
  let cells = done(addDimension([], blank, null, G, O)).cells;
  for (const k of ["q_gender=3", "q_gender=4", "q_gender=5"]) cells = done(setValueOn(cells, blank, table(cells), G, k, false, O)).cells;
  const crossed = done(addDimension(cells, blank, table(cells), A, O));
  let t = table(crossed.cells, blank, { tables: [crossed.layout!] });
  const keep = new Set(["Female · 18–24", "Female · 25–34", "Male · 25–34"]);
  const off = tableRows(t).filter((r) => !keep.has(r.labels.join(" · "))).map((r) => r.key);
  const r = done(includeRows(crossed.cells, blank, t, off, false, O));
  assert.deepEqual(labels(r.cells), ["Male · 25–34", "Female · 18–24", "Female · 25–34"]);
  assert.equal(r.removed, 5);
  t = table(r.cells, blank, { tables: [r.layout!] });
  assert.equal(tableRows(t).length, 8, "the table still shows all eight rows; five are unticked");
  assert.deepEqual(tableRows(t).filter((x) => x.cell).map((x) => x.labels.join(" · ")), ["Male · 25–34", "Female · 18–24", "Female · 25–34"]);

  const def = base(setLimits(r.cells, r.cells.map((c) => c.id), 2));
  assert.deepEqual(who(def, { [G]: 2, [A]: 1 }), ["Female · 18–24"]);
  assert.deepEqual(who(def, { [G]: 1, [A]: 2 }), ["Male · 25–34"]);
  assert.deepEqual(who(def, { [G]: 1, [A]: 1 }), [], "an unticked combination is no cell: that respondent counts nowhere in this quota");
  assert.deepEqual(who(def, { [G]: 2 }), [], "someone who has not answered Age falls in no row");
  const cell = def.quotas[0].cells.find((c) => c.label === "Male · 25–34")!;
  const s = createResponseState(def); Object.assign(s.answers, { [G]: 1, [A]: 2 });
  assert.deepEqual(checkQuotas(def, s, { QT: { [cell.id]: 1 } }), []);
  assert.deepEqual(checkQuotas(def, s, { QT: { [cell.id]: 2 } }), ["QT"], "two of two: the next man of 25–34 is stopped");
  const other = createResponseState(def); Object.assign(other.answers, { [G]: 2, [A]: 2 });
  assert.deepEqual(checkQuotas(def, other, { QT: { [cell.id]: 2 } }), [], "and nobody else is");
});

test("a row unticked and ticked again is the same cell: same id, so the same counter; its name and count come back while the screen remembers them", () => {
  const def = base();
  let cells = done(addDimension([], def, null, A, O)).cells;
  cells = cells.map((c, i) => (i === 1 ? { ...c, label: "Young adults", limit: 75 } : c));
  const t = table(cells);
  const key = tableRows(t)[1].key;
  const out = done(includeRows(cells, def, t, [key], false, O));
  assert.deepEqual(out.gone.map(([k, c]) => [k, c.label]), [[key, "Young adults"]]);
  const t2 = table(out.cells, def, { tables: [out.layout!] });
  assert.equal(tableRows(t2).length, 4);
  const back = done(includeRows(out.cells, def, t2, [key], true, { ...O, remembered: new Map(out.gone) }));
  assert.deepEqual(back.cells, cells, "exactly as it was, in the same place");
  const fresh = done(includeRows(out.cells, def, t2, [key], true, O));
  assert.deepEqual([fresh.cells[1].id, fresh.cells[1].label, fresh.cells[1].limit], [cells[1].id, "25–34", 50], "without the memory: the same id, the name and count a new row gets");
  assert.equal(matrixCellId("QT", key), cells[1].id);
  assert.notEqual(matrixCellId("OTHER", key), cells[1].id, "another quota's cell for the same combination is a different cell");
  assert.equal(matrixCellId("QT", key, new Set([cells[1].id])), `${cells[1].id}_2`, "an id already taken is never reused for something else");
});

test("three questions: 2 × 4 × 5 = 40 rows, filtered, sorted and totalled like a spreadsheet", () => {
  const def = base();
  let cells = done(addDimension([], def, null, G, O)).cells;
  for (const k of ["q_gender=3", "q_gender=4", "q_gender=5"]) cells = done(setValueOn(cells, def, table(cells), G, k, false, O)).cells;
  cells = done(addDimension(cells, def, table(cells), A, O)).cells;
  cells = done(addDimension(cells, def, table(cells), R, O)).cells;
  assert.equal(cells.length, 40);
  assert.equal(new Set(cells.map((c) => c.id)).size, 40);
  const t = table(cells);
  const rows = tableRows(t);
  assert.deepEqual([rows[0].labels, rows[39].labels], [["Male", "18–24", "North"], ["Female", "45+", "Central"]]);
  assert.equal(filterRows(rows, t, { search: "female west" }).length, 4);
  assert.equal(filterRows(rows, t, { pick: { [A]: "q_age=2", [R]: "q_region=1" } }).length, 2);
  const cut = done(includeRows(cells, def, t, filterRows(rows, t, { pick: { [R]: "q_region=5" } }).map((r) => r.key), false, O));
  const t2 = table(cut.cells, def, { tables: [cut.layout!] });
  assert.deepEqual([filterRows(tableRows(t2), t2, { show: "included" }).length, filterRows(tableRows(t2), t2, { show: "excluded" }).length], [32, 8]);
  const counts = Object.fromEntries(cut.cells.map((c, i) => [c.id, i]));
  assert.equal(sortRows(tableRows(t2), "completed", "desc", counts)[0].cell!.id, cut.cells[31].id);
  assert.equal(sortRows(tableRows(t2), "name", "asc", counts)[0].labels.join(" "), "Female 18–24 Central", "by name: the row's own words when it has no cell");
  assert.deepEqual(matrixTotals(t2, counts), { rows: 40, included: 32, target: 1600, unlimited: 0, completed: (31 * 32) / 2, full: 0 });
  noErrors(base(cells));
});

test("the minus on an answer takes all its rows out; the plus puts them back, ticked", () => {
  const def = base();
  let cells = done(addDimension([], def, null, A, O)).cells;
  cells = done(addDimension(cells, def, table(cells), B, O)).cells;
  assert.equal(cells.length, 12);
  const minus = done(setValueOn(cells, def, table(cells), B, "q_brands=3", false, O));
  assert.equal(minus.cells.length, 8);
  assert.ok(!labels(minus.cells).some((l) => /Gamma/.test(l)));
  const plus = done(setValueOn(minus.cells, def, table(minus.cells, def, { tables: [minus.layout!] }), B, "q_brands=3", true, O));
  assert.deepEqual(plus.cells.map((c) => c.id), cells.map((c) => c.id), "the same twelve cells, in the table's order");
  assert.match(why(setValueOn(cells, def, table(cells), B, "nope", false, O)), /no longer part of this table/);
});

test("a grid question: rows × columns, each one a cell on that row's answer", () => {
  const blank = base();
  const r = done(addDimension([], blank, null, M, O));
  assert.equal(r.cells.length, 12);
  assert.deepEqual(labels(r.cells).slice(0, 5), ["Brand A: Excellent", "Brand A: Good", "Brand A: Average", "Brand A: Poor", "Brand B: Excellent"]);
  assert.deepEqual(r.cells[4].when, { type: "rule", source: { kind: "question", ref: M, rowCode: "b", columnId: "1" }, operator: "selected" }, "the form the Studio keeps a grid-cell rule in: row and answer column, no value");
  /* the same cell written the other way (the answer as the value) is the same row */
  const byValue = [{ id: "v", label: "by value", limit: 5, limitType: "count", when: { type: "rule", source: { kind: "question", ref: M, rowCode: "b" }, operator: "selected", value: 1 } }] as QuotaCell[];
  assert.equal(tableRows(table(byValue)).find((x) => x.cell)?.labels[0], "Brand B: Excellent");
  const clash = [{ id: "x", label: "clash", limit: 5, limitType: "count", when: { type: "rule", source: { kind: "question", ref: M, rowCode: "b", columnId: "2" }, operator: "selected", value: 1 } }] as QuotaCell[];
  assert.equal(quotaMatrix({ cells: clash }, blank).advanced.length, 1, "a rule whose column and value disagree is not ours to settle");
  const def = base(r.cells);
  assert.deepEqual(who(def, { [M]: { a: 1, b: 4, c: 2 } }), ["Brand A: Excellent", "Brand B: Poor", "Brand C: Good"], "one respondent, one cell per grid row");
  assert.deepEqual(who(def, { [M]: { a: 3 } }), ["Brand A: Average"], "a row left unanswered counts nowhere");
  assert.match(matrixWarnings(table(r.cells), blank)[0].text, /Q6 is a grid: a respondent answers every row/);
  noErrors(def);
  const t = table(r.cells);
  const cut = done(includeRows(r.cells, blank, t, [tableRows(t)[3].key, tableRows(t)[7].key], false, O));
  assert.equal(cut.cells.length, 10);
  const crossed = done(addDimension(cut.cells, blank, table(cut.cells), G, O));
  assert.equal(crossed.cells.length, 50, "a grid crossed with a question: each kept grid cell by each answer");
  assert.equal(crossed.cells[0].label, "Brand A: Excellent · Male");
});

test("a number question: equal, greater, at least, less, at most, between; each written with the existing operator and counted as it reads", () => {
  const blank = base();
  let r = done(addDimension([], blank, null, N, O, [{ range: { min: "18" } }]));
  for (const input of [{ range: { min: "25", max: "34" } }, { range: { min: "45", minOpen: true } }, { range: { max: "18", maxOpen: true } }, { range: { max: "17" } }, { range: { min: "30", max: "30" } }])
    r = done(addValue(r.cells, blank, table(r.cells), N, input, O));
  assert.deepEqual(labels(r.cells), ["Q5 ≥ 18", "Q5 25–34", "Q5 > 45", "Q5 < 18", "Q5 ≤ 17", "Q5 = 30"]);
  assert.deepEqual(r.cells.map((c) => { const w = c.when as { operator: string; value: unknown; value2?: unknown }; return [w.operator, w.value, w.value2]; }),
    [["gte", 18, undefined], ["between", 25, 34], ["gt", 45, undefined], ["lt", 18, undefined], ["lte", 17, undefined], ["eq", 30, undefined]]);
  const def = base(r.cells);
  assert.deepEqual(who(def, { [N]: 18 }), ["Q5 ≥ 18"]);
  assert.deepEqual(who(def, { [N]: 45 }), ["Q5 ≥ 18"], "45 is not greater than 45");
  assert.deepEqual(who(def, { [N]: 46 }), ["Q5 ≥ 18", "Q5 > 45"]);
  assert.deepEqual(who(def, { [N]: 17 }), ["Q5 < 18", "Q5 ≤ 17"]);
  assert.deepEqual(who(def, { [N]: 30 }), ["Q5 ≥ 18", "Q5 25–34", "Q5 = 30"]);
  assert.deepEqual(who(def, { [N]: "abc" }), [], "an answer that is not a number counts nowhere");
  assert.deepEqual(who(def, {}), [], "nor does no answer");
  noErrors(def);
  const notes = matrixWarnings(table(r.cells), blank).map((w) => w.text);
  assert.ok(notes.some((n) => /“≥ 18” and “25–34” share at least one value/.test(n)));
  assert.ok(notes.some((n) => /“< 18” and “≤ 17” share/.test(n)));
  assert.ok(!notes.some((n) => /“≥ 18” and “< 18”/.test(n)), "an end that is not included is not shared");
  assert.ok(!notes.some((n) => /“> 45” and “25–34”/.test(n)));
  assert.match(why(addValue(r.cells, blank, table(r.cells), N, { range: { min: "18" } }, O)), /≥ 18 is already in the table/);
  assert.match(why(addValue(r.cells, blank, table(r.cells), N, { range: { min: "40", max: "20" } }, O)), /runs backwards/);
  assert.match(why(addDimension([], blank, null, N, O)), /add at least one condition/);
});

test("a condition that is changed makes new cells; a typed name and the count are kept", () => {
  const def = base();
  let cells = done(addDimension([], def, null, N, O, [{ range: { min: "18" } }, { range: { max: "17" } }])).cells;
  cells = done(addDimension(cells, def, table(cells), G, O)).cells;
  cells = cells.map((c, i) => (i === 1 ? { ...c, label: "Adult women", limit: 90 } : c));
  const t = table(cells);
  const r = done(changeValue(cells, def, t, N, t.dims[0].values[0].key, { range: { min: "21" } }, O));
  assert.deepEqual(labels(r.cells).slice(0, 3), ["Q5 ≥ 21 · Male", "Adult women", "Q5 ≥ 21 · Other"]);
  assert.equal(r.cells[1].limit, 90);
  assert.ok(r.cells.slice(0, 5).every((c, i) => c.id !== cells[i].id), "the meaning changed, so the count must not carry over");
  assert.deepEqual(r.cells.slice(5), cells.slice(5), "rows on the other condition are untouched");
  assert.match(why(changeValue(cells, def, t, N, t.dims[0].values[0].key, { range: { max: "17" } }, O)), /already in the table/);
});

test("a numeric field of a multi-field question, a hidden field and a calculated value: read where the runtime keeps them", () => {
  const blank = base();
  const spend = done(addDimension([], blank, null, F, O, [{ row: "food", range: { min: "100" } }, { row: "fuel", range: { min: "0", max: "49" } }]));
  assert.deepEqual(labels(spend.cells), ["Food ≥ 100", "Fuel 0–49"]);
  assert.deepEqual(spend.cells[0].when, { type: "rule", source: { kind: "question", ref: F, rowCode: "food" }, operator: "gte", value: 100 });
  assert.match(why(addDimension([], blank, null, F, O, [{ range: { min: "1" } }])), /which row of Q7/);
  const seg = done(addDimension(spend.cells, blank, null, SEG, O, [{ text: { op: "eq", value: "Gold" } }, { text: { op: "eq", value: "Silver" } }]));
  const cat = done(addDimension(seg.cells, blank, quotaMatrix({ cells: seg.cells }, blank).tables[1], CAT, O, [{ text: { op: "eq", value: "young" } }]));
  const idx = done(addDimension(cat.cells, blank, null, IDX, O, [{ range: { min: "50", minOpen: true } }]));
  const score = done(addDimension(idx.cells, blank, null, SCORE, O, [{ range: { max: "3" } }]));
  const cells = score.cells;
  assert.deepEqual(labels(cells), ["Food ≥ 100", "Fuel 0–49", "SEGMENT is “Gold” · AGECAT is “young”", "SEGMENT is “Silver” · AGECAT is “young”", "INDEX > 50", "SCORE ≤ 3"]);
  assert.deepEqual(cells[2].when, { type: "group", op: "and", children: [rule("SEGMENT", "eq", "Gold", undefined, "embedded"), rule("AGECAT", "eq", "young", undefined, "calculation")] });
  assert.deepEqual(cells[4].when, rule("INDEX", "gt", 50, undefined, "calculation"));
  const def = base(cells);
  assert.equal(quotaMatrix(def.quotas[0], def).tables.length, 4, "four tables, one per set of questions, read back from the cells alone");
  assert.deepEqual(quotaMatrix(def.quotas[0], def).advanced, []);
  assert.deepEqual(who(def, { [F]: { food: 120, fuel: 60 } }), ["Food ≥ 100"]);
  assert.deepEqual(who(def, { [F]: { food: 20, fuel: 10 } }, { embedded: { SEGMENT: "Gold", SCORE: 2 }, calculated: { AGECAT: "young", INDEX: 51 } }), ["Fuel 0–49", "SEGMENT is “Gold” · AGECAT is “young”", "INDEX > 50", "SCORE ≤ 3"]);
  assert.deepEqual(who(def, {}, { embedded: { SEGMENT: "Gold" }, calculated: { AGECAT: "old", INDEX: 50 } }), [], "the calculated value as it stands when the quota is checked");
  noErrors(def);
});

test("quotas that exist are read as tables without being changed; what cannot be read is listed apart and survives every edit", () => {
  /* as the Copilot's "create quota from dimensions" has always written them: "equals" on a one-answer question, labels joined by × */
  const made = [1, 2].flatMap((g) => [1, 2].map((a) => ({ id: `old_${g}${a}`, label: `G${g} × A${a}`, limit: 10 * g + a, limitType: "count", when: { type: "group", op: "and", children: [rule(G, "eq", g), rule(A, "eq", a)] } })));
  const or: QuotaCell = { id: "or", label: "Men or 45+", limit: 30, limitType: "count", carried: { count: 4, source: "elsewhere" }, when: { type: "group", op: "or", children: [rule(G, "selected", 1), rule(A, "selected", 4)] } as Condition } as QuotaCell;
  const everyone = { id: "all", label: "Everyone", limit: 500, limitType: "count", when: { type: "group", op: "and", children: [] } };
  const alone = { id: "alone", label: "North only", limit: 5, limitType: "count", when: rule(R, "selected", 1) };
  const dup = { id: "dup", label: "again", limit: 1, limitType: "count", when: { type: "group", op: "and", children: [rule(A, "selected", 1), rule(G, "selected", 1)] } };
  const def = base([made[0], or, ...made.slice(1), everyone, alone, dup]);
  const cells = def.quotas[0].cells;
  const m = quotaMatrix(def.quotas[0], def);
  assert.deepEqual(m.tables.map((t) => [t.dims.map((d) => d.code), t.cells.size]), [[["Q1", "Q2"], 4], [["Q3"], 1]]);
  assert.deepEqual([m.advanced.map((c) => c.id), m.everyone.map((c) => c.id)], [["or", "dup"], ["all"]], "the OR cell, and the same combination written twice (in the other order)");
  assert.deepEqual(tableRows(m.tables[0]).filter((r) => r.cell).map((r) => `${r.labels.join("·")}=${r.cell!.label}`), ["Male·18–24=G1 × A1", "Male·25–34=G1 × A2", "Female·18–24=G2 × A1", "Female·25–34=G2 × A2"]);
  assert.equal(tableSize(m.tables[0]), 4, "the answers no cell uses are offered as off, not as rows");

  const keep = JSON.stringify(cells.filter((c) => ["or", "all", "alone", "dup"].includes(c.id)));
  let r = done(includeRows(cells, def, m.tables[0], [tableRows(m.tables[0])[1].key], false, O));
  r = done(setValueOn(r.cells, def, quotaMatrix({ cells: r.cells }, def).tables[0], A, "q_age=3", true, O));
  r = done(addDimension(r.cells, def, quotaMatrix({ cells: r.cells }, def).tables[0], B, O));
  assert.equal(JSON.stringify(r.cells.filter((c) => ["or", "all", "alone", "dup"].includes(c.id))), keep);
  assert.equal(r.cells[0].label, "Male · 18–24 · Alpha", "a split row is named from its answers");
  assert.ok(r.cells.findIndex((c) => c.id === "or") > 0 && r.cells.findIndex((c) => c.id === "alone") > r.cells.findIndex((c) => c.id === "all"), "and the others keep their order");
  const untouched = done(includeRows(cells, def, m.tables[0], [], true, O));
  assert.deepEqual(untouched.cells, cells, "looking, or an edit that changes nothing, rewrites nothing: the old 'equals' cells stay as they were written");
});

test("taking a question out of a table merges the rows that differed only by it, adding their counts", () => {
  const def = base();
  let cells = done(addDimension([], def, null, A, O)).cells;
  cells = done(addDimension(cells, def, table(cells), B, O)).cells;
  cells = setLimits(cells, [cells[0].id], 7);
  const t = table(cells);
  const r = done(removeDimension(cells, def, t, B, O));
  assert.deepEqual(r.cells.map((c) => [c.label, c.limit]), [["18–24", 107], ["25–34", 150], ["35–44", 150], ["45+", 150]]);
  const gone = done(removeDimension(r.cells, def, table(r.cells), A, O));
  assert.deepEqual([gone.cells, gone.layout], [[], null], "the last question out: no table, no cells");
});

test("what cannot be done is refused in words", () => {
  const def = base();
  const cells = done(addDimension([], def, null, G, O)).cells;
  assert.match(why(addDimension(cells, def, table(cells), G, O)), /Q1 is already in this table/);
  assert.match(why(addDimension(cells, def, table(cells), X, O)), /cannot be used in a quota/);
  assert.match(why(addDimension([], def, null, SEG, O)), /Say which value of SEGMENT counts/);
  const big = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def)), questions: ["a", "b", "c", "d"].map((x) => ({ id: x, code: x.toUpperCase(), variableName: x.toUpperCase(), type: "single_select", text: x, options: Array.from({ length: 12 }, (_, i) => ({ code: i + 1, label: `${x}${i + 1}` })) })), flow: [{ type: "page", id: "p", questionIds: ["a", "b", "c", "d"] }, { type: "end", id: "e", status: "complete" }] });
  let c = done(addDimension([], big, null, "a", O)).cells;
  c = done(addDimension(c, big, table(c, big), "b", O)).cells;
  assert.equal(c.length, 144);
  assert.match(why(addDimension(c, big, table(c, big), "c", O)), /would make 1728 cells in this quota. The limit is 1000/);
  const few = done(includeRows(c, big, table(c, big), tableRows(table(c, big)).slice(10).map((r) => r.key), false, O));
  const third = done(addDimension(few.cells, big, table(few.cells, big, { tables: [few.layout!] }), "c", O));
  assert.equal(third.cells.length, 120, "with most rows unticked first, the third question fits: only ticked rows are split");
  assert.match(why(addDimension(third.cells, big, table(third.cells, big, { tables: [third.layout!] }), "d", O)), new RegExp(`table of 20736 rows. The limit is ${MAX_MATRIX_ROWS}`));
});

test("counts are set for many cells at once; nothing else is touched", () => {
  const def = base();
  const cells = done(addDimension([], def, null, A, O)).cells;
  const next = setLimits(cells, [cells[0].id, cells[2].id, "nope"], 125.9);
  assert.deepEqual(next.map((c) => c.limit), [125, 50, 125, 50]);
  assert.deepEqual(setLimits(cells, [cells[0].id], -5)[0].limit, 0);
  assert.deepEqual(next.map((c) => [c.id, c.label, c.when]), cells.map((c) => [c.id, c.label, c.when]));
});

test("when a cell is full: the quota's setting and the check that carries it out are changed together; a shared check is left alone and reported", () => {
  const def = base([{ id: "c1", label: "Male", limit: 1, limitType: "count", when: rule(G, "selected", 1) }]);
  const ids = ((n) => (p: string) => `${p}_${++n}`)(0);
  assert.deepEqual(quotaFullSetting(def, "QT"), { kind: "terminate", url: "", checks: [], enforced: false, soft: false });
  const nodeId = enforceQuota(def, "QT", ids)!;
  const at = def.flow.findIndex((n) => n.id === nodeId);
  assert.deepEqual([def.flow[at].type, at], ["quota_check", 1], "after the page that asks the question the cells read");
  assert.equal(enforceQuota(def, "QT", ids), null, "already checked: not placed twice");
  assert.deepEqual(setQuotaFullAction(def, "QT", { kind: "redirect", url: " https://panel.example/full?id={{response.id}} " }), { shared: 0 });
  assert.deepEqual(quotaFullSetting(def, "QT"), { kind: "redirect", url: "https://panel.example/full?id={{response.id}}", checks: [{ nodeId, kind: "redirect", url: "https://panel.example/full?id={{response.id}}", shared: false }], enforced: true, soft: false });
  setQuotaFullAction(def, "QT", { kind: "warn" });
  assert.deepEqual([def.quotas[0].onFull, (def.flow[at] as { onFull: unknown }).onFull], [{ kind: "warn" }, { kind: "flag" }], "the link is dropped with the redirect; 'warn' is carried out as 'continue, marked'");
  def.quotas.push({ ...def.quotas[0], id: "Q2", name: "Second" });
  (def.flow[at] as { quotaIds: string[] }).quotaIds.push("Q2");
  assert.deepEqual(setQuotaFullAction(def, "QT", { kind: "terminate" }), { shared: 1 });
  assert.deepEqual((def.flow[at] as { onFull: unknown }).onFull, { kind: "flag" }, "a check that also serves another quota is not changed from here");
  assert.equal(quotaFullSetting(def, "QT")!.checks[0].shared, true);
  assert.equal(quotaFullSetting(def, "nope"), null);
});

test("several answers of a question are ticked at once, and all cleared or all selected in one change; the row filter takes several values too", () => {
  const def = base();
  let cells = done(addDimension([], def, null, G, O)).cells;
  cells = done(addDimension(cells, def, table(cells), A, O)).cells;
  assert.equal(cells.length, 20);
  const some = done(setValuesOn(cells, def, table(cells), G, ["q_gender=3", "q_gender=4", "q_gender=5"], false, O));
  assert.deepEqual([some.cells.length, some.removed, some.gone.length], [8, 12, 12]);
  let t = table(some.cells, def, { tables: [some.layout!] });
  assert.deepEqual(t.dims[0].values.map((v) => v.on), [true, true, false, false, false]);
  assert.deepEqual(t.dims[1].values.map((v) => v.on), [true, true, true, true], "the other question's ticks are untouched");
  const none = done(setValuesOn(some.cells, def, t, A, t.dims[1].values.map((v) => v.key), false, O));
  assert.equal(none.cells.length, 0, "clear all: no rows");
  t = table(none.cells, def, { tables: [none.layout!] });
  assert.deepEqual([tableSize(t), t.dims[0].values.filter((v) => v.on).length], [0, 2], "the table and the other question's ticks are still there");
  const two = done(setValuesOn(none.cells, def, t, A, ["q_age=2", "q_age=4"], true, { ...O, remembered: new Map(none.gone) }));
  assert.deepEqual(labels(two.cells), ["Male · 25–34", "Male · 45+", "Female · 25–34", "Female · 45+"]);
  assert.deepEqual(two.cells.map((c) => c.id), cells.filter((c) => /^(Male|Female) · (25–34|45\+)$/.test(c.label)).map((c) => c.id), "the same cells as before they were cleared");
  t = table(two.cells, def, { tables: [two.layout!] });
  const all = done(setValuesOn(two.cells, def, t, A, t.dims[1].values.map((v) => v.key), true, O));
  assert.equal(all.cells.length, 8);
  assert.equal(done(setValuesOn(all.cells, def, table(all.cells, def, { tables: [all.layout!] }), A, ["q_age=1"], true, O)).added, 0, "already ticked: nothing");
  t = table(cells);
  const rows = tableRows(t);
  assert.equal(filterRows(rows, t, { pick: { [G]: ["q_gender=1", "q_gender=2"], [A]: ["q_age=1", "q_age=4"] } }).length, 4);
  assert.equal(filterRows(rows, t, { pick: { [G]: [], [A]: ["q_age=1"] } }).length, 5, "nothing chosen for a question: every value of it");
  assert.equal(filterRows(rows, t, { pick: { [G]: "q_gender=2" } }).length, 4, "one value, as before");
});

/* ------------------------------------------------------------ counts from a total, row and column totals, paste */

test("whole numbers that add up exactly, in proportion", () => {
  assert.deepEqual(distribute(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(distribute(500, [50, 50]), [250, 250]);
  assert.deepEqual(distribute(10, [20, 30, 50]), [2, 3, 5]);
  assert.deepEqual(distribute(7, [0, 0, 0]), [3, 2, 2], "nothing to go on: equal parts");
  assert.deepEqual(distribute(5, [1, -3, Number.NaN]), [5, 0, 0]);
  assert.deepEqual(distribute(0, [1, 2]), [0, 0]);
  assert.deepEqual(distribute(9.6, [1]), [10]);
  assert.deepEqual(distribute(3, []), []);
  for (const [t, w] of [[1000, [33.3, 33.3, 33.4]], [137, [5, 1, 9, 2, 2, 7]], [1, [1, 1, 1, 1]]] as const) assert.equal(distribute(t, [...w]).reduce((a, b) => a + b, 0), t);
});

test("a total and a split per question fill every count: 500, 40 % men / 60 % women, age 10 / 20 / 30 / 40", () => {
  const def = base();
  let cells = done(addDimension([], def, null, G, O)).cells;
  cells = done(setValuesOn(cells, def, table(cells), G, ["q_gender=3", "q_gender=4", "q_gender=5"], false, O)).cells;
  cells = done(addDimension(cells, def, table(cells), A, O)).cells;
  const t = table(cells);
  assert.deepEqual(sharesOf(t), { [G]: { "q_gender=1": 50, "q_gender=2": 50 }, [A]: { "q_age=1": 25, "q_age=2": 25, "q_age=3": 25, "q_age=4": 25 } }, "the split the counts imply today");
  const r = spreadTotal(cells, t, 500, { [G]: { "q_gender=1": 40, "q_gender=2": 60 }, [A]: { "q_age=1": 10, "q_age=2": 20, "q_age=3": 30, "q_age=4": 40 } });
  assert.deepEqual(r.cells.map((c) => c.limit), [20, 40, 60, 80, 30, 60, 90, 120]);
  assert.deepEqual([r.set, r.total], [8, 500]);
  assert.deepEqual(sharesOf(table(r.cells)), { [G]: { "q_gender=1": 40, "q_gender=2": 60 }, [A]: { "q_age=1": 10, "q_age=2": 20, "q_age=3": 30, "q_age=4": 40 } }, "and reads back as typed");
  assert.deepEqual(r.cells.map((c) => [c.id, c.when]), cells.map((c) => [c.id, c.when]), "only the counts change");
  assert.deepEqual(spreadTotal(cells, t, 100).cells.map((c) => c.limit), [13, 13, 13, 13, 12, 12, 12, 12], "no split given: equal, and still exactly 100");
  assert.deepEqual(spreadTotal(cells, t, 100, { [G]: { "q_gender=1": 3, "q_gender=2": 1 } }).cells.map((c) => c.limit), [19, 19, 19, 19, 6, 6, 6, 6], "shares are proportions: 3 to 1 is 75 / 25, and a question left out is equal");
});

test("with rows unticked the total is spread over the rows that are in the quota, and cells elsewhere are untouched", () => {
  const def = base();
  let cells = done(addDimension([], def, null, G, O)).cells;
  cells = done(setValuesOn(cells, def, table(cells), G, ["q_gender=3", "q_gender=4", "q_gender=5"], false, O)).cells;
  const crossed = done(addDimension(cells, def, table(cells), A, O));
  let t = table(crossed.cells, def, { tables: [crossed.layout!] });
  const cut = done(includeRows(crossed.cells, def, t, tableRows(t).filter((x) => x.labels[0] === "Male" && x.labels[1] !== "25–34").map((x) => x.key), false, O));
  const or = { id: "or", label: "odd", limit: 30, limitType: "count", when: { type: "group", op: "or", children: [rule(G, "selected", 1), rule(A, "selected", 4)] } } as QuotaCell;
  const pct = { ...cut.cells[4], limitType: "percent" as const, limit: 10 };
  const all = [or, ...cut.cells.slice(0, 4), pct];
  t = quotaMatrix({ cells: all }, def, { tables: [cut.layout!] }).tables[0];
  const r = spreadTotal(all, t, 200);
  assert.deepEqual(r.cells.map((c) => `${c.label}:${c.limit}${c.limitType === "percent" ? "%" : ""}`), ["odd:30", "Male · 25–34:50", "Female · 18–24:50", "Female · 25–34:50", "Female · 35–44:50", "Female · 45+:10%"]);
  assert.deepEqual([r.set, r.total], [4, 200], "four counted rows share the 200; the percent cell and the cell written in Advanced are left as they are");
});

test("typing a row's or a column's total rescales its cells, keeping their proportions", () => {
  const def = base();
  let cells = done(addDimension([], def, null, A, O)).cells;
  cells = cells.map((c, i) => ({ ...c, limit: [100, 50, 50, 0][i] }));
  const ids = cells.map((c) => c.id);
  assert.deepEqual(spreadOver(cells, ids, 400).map((c) => c.limit), [200, 100, 100, 0]);
  assert.deepEqual(spreadOver(cells, ids.slice(0, 2), 30).map((c) => c.limit), [20, 10, 50, 0], "only the cells named");
  assert.deepEqual(spreadOver(cells.map((c) => ({ ...c, limit: 0 })), ids, 10).map((c) => c.limit), [3, 3, 2, 2], "all zero: equal parts");
  assert.deepEqual(spreadOver(cells, ["nope"], 10), cells);
});

test("a block copied from a spreadsheet is read as numbers, and what is not a number is skipped", () => {
  assert.deepEqual(parseCountBlock("50\t60\t70\n80\t90\t100\n"), [[50, 60, 70], [80, 90, 100]]);
  assert.deepEqual(parseCountBlock("50\r\n60\r\n\r\n"), [[50], [60]]);
  assert.deepEqual(parseCountBlock("1,250\t 300 \t\tn/a\t-5\t12.0\t12.5"), [[1250, 300, null, null, null, 12, null]]);
  assert.deepEqual(parseCountBlock("10;20;30"), [[10, 20, 30]]);
  assert.deepEqual(parseCountBlock("10, 20, 30"), [[10, 20, 30]]);
  assert.deepEqual(parseCountBlock("1 250"), [[1250]]);
  assert.deepEqual(parseCountBlock("1,250"), [[1250]], "one number with a thousands separator, not two numbers");
  assert.deepEqual(parseCountBlock("Male\t18–24\t40"), [[null, null, 40]]);
  assert.deepEqual(parseCountBlock(""), []);
});

test("a pasted block lands on the boxes from where it was pasted; a number over a box that is not in the quota is not used", () => {
  const def = base();
  const cells = done(addDimension([], def, null, A, O)).cells;
  const [a, b, c, d] = cells.map((x) => x.id);
  const grid = [[a, b], [c, null], [d, null]];
  const whole = applyCountBlock(cells, grid, [[10, 20], [30, 40], [50, null]]);
  assert.deepEqual([whole.cells.map((x) => x.limit), whole.set, whole.skipped], [[10, 20, 30, 50], 4, 1]);
  const from = applyCountBlock(cells, grid, [[7], [8], [9]], { row: 1, col: 0 });
  assert.deepEqual([from.cells.map((x) => x.limit), from.set, from.skipped], [[50, 50, 7, 8], 2, 1], "pasted from the second box down: the third number falls off the end");
  assert.deepEqual(applyCountBlock(cells, grid, []).cells, cells);
  assert.deepEqual(whole.cells.map((x) => [x.id, x.label, x.when]), cells.map((x) => [x.id, x.label, x.when]));
});
