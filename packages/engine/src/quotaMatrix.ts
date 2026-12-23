import type { FlowNode, Quota, QuotaCell, SurveyDefinition } from "@rescript/schema";
import { autoLabel, makeStep, pathOf, pathToCondition, quotaSourceIndex, rangeBounds, rangesOverlap, stepKey, variableStandIns, visualKind, VARIABLE_PREFIX, type StepInput, type VisualKind, type VisualStep, type VisualWarning } from "./quotaVisual.js";
import { placeCheck } from "./quotaActions.js";
import { quotaReferences } from "./quotaDashboard.js";

/**
 * THE QUOTA MATRIX — a quota as a spreadsheet of combinations (2026-12-24).
 *
 * The researcher picks questions. Every combination of their answers is a ROW. A row that is ticked is a quota
 * cell with a count; a row that is not ticked is not a cell. Nobody writes a condition.
 *
 *   Gender × Age group      row "Female · 25–34"  ☑  [100]     ->  a cell: Gender is Female AND Age is 25–34
 *                           row "Male · 45+"      ☐            ->  no cell
 *
 * WHAT IS STORED IS STILL ONLY THE CELLS. The table is worked out from them every time (`quotaMatrix`): the
 * questions are the ones the cells ask about, the rows are every combination of their values, and a row "is
 * included" exactly when a cell with that condition exists. So there is nothing here for the Advanced editor, the
 * dashboard or the runtime to disagree with: they all read the same cells, and the runtime counts and enforces
 * them with the code it always used.
 *
 * Two things cannot be read back from cells, and are kept by the screen for as long as it is open (`MatrixLayout`),
 * never in the survey: a value someone has kept in the table although no row with it is ticked, and the name and
 * count a row had before it was unticked (so ticking it again restores them).
 *
 * A CELL'S ID IS MADE FROM ITS MEANING (`matrixCellId`): the same combination always gets the same id, so a row
 * that is unticked and ticked again is the same cell with the same counter. A different combination is a
 * different id and starts its own count.
 *
 * Cells whose questions differ (one on Gender alone, others on Gender × Age) are separate tables of the same
 * quota. A cell the reader cannot take apart (an OR, a NOT around a group, a comparison with another question) is
 * listed apart and never touched.
 */

/* ------------------------------------------------------------ what a quota can be built on */

export interface MatrixSource {
  /** the id a step uses: a question's id, `embedded:NAME`, or `calculation:NAME` */
  key: string;
  from: "question" | "embedded" | "calculation";
  code: string; text: string;
  type: VisualKind;
  options: { code: string; label: string }[];
  /** a grid's rows (or a numeric list's fields) */
  rows: { code: string; label: string }[];
  /** true when the table can list the values by itself (options, or rows × options); false when the researcher writes them (a number, a date, text) */
  listed: boolean;
}
const plain = (s: unknown): string => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

export function matrixSources(def: Pick<SurveyDefinition, "questions"> & Partial<Pick<SurveyDefinition, "embeddedData" | "calculations">>): { usable: MatrixSource[]; unusable: { key: string; code: string; why: string }[] } {
  const usable: MatrixSource[] = [], unusable: { key: string; code: string; why: string }[] = [];
  const add = (q: SurveyDefinition["questions"][number], from: MatrixSource["from"]) => {
    const type = visualKind(q);
    if (!type) {
      if (from === "question" && !/^(info|text_block|descriptive|page_break|section)/.test(String(q.type))) unusable.push({ key: q.id, code: q.code, why: q.type === "time" ? "a time of day" : /rank/.test(String(q.type)) ? "a ranking" : /matrix_text|text_list/.test(String(q.type)) ? "text typed into several boxes" : "its answer is not one value, a set of options, or a grid of them" });
      return;
    }
    usable.push({
      key: q.id, from, code: q.code, text: plain(q.text) || q.code, type,
      options: (q.options ?? []).map((o) => ({ code: String(o.code), label: plain(o.label) || String(o.code) })),
      rows: ((q as { rows?: { code: string | number; label?: string }[] }).rows ?? []).map((r) => ({ code: String(r.code), label: plain(r.label) || String(r.code) })),
      listed: type === "single" || type === "multi" || type === "grid",
    });
  };
  for (const q of def.questions) add(q, "question");
  for (const q of variableStandIns(def)) add(q, q.id.startsWith(VARIABLE_PREFIX.embedded) ? "embedded" : "calculation");
  return { usable, unusable };
}

/* ------------------------------------------------------------ the table */

export interface MatrixValue {
  key: string; step: VisualStep; label: string;
  /** shown as rows. A value that is off has no rows at all (the "minus" on an answer). */
  on: boolean;
  /** an answer the question itself has, as opposed to a condition someone wrote or a combined value */
  own: boolean;
}
export interface MatrixDim { key: string; code: string; text: string; type: VisualKind | null; listed: boolean; values: MatrixValue[] }
export interface MatrixTable {
  /** the questions of this table, sorted: stable however they are ordered on screen */
  id: string;
  dims: MatrixDim[];
  /** the included rows: row key -> the cell */
  cells: Map<string, QuotaCell>;
}
export interface MatrixRow { key: string; steps: VisualStep[]; labels: string[]; cell?: QuotaCell }
export interface QuotaMatrix { tables: MatrixTable[]; everyone: QuotaCell[]; advanced: QuotaCell[] }

/** What the screen remembers while it is open: values kept in a table with no ticked row, and conditions someone wrote. Never saved with the survey. */
export interface MatrixLayoutTable { dims: { key: string; on: string[]; extra: VisualStep[] }[] }
export interface MatrixLayout { tables: MatrixLayoutTable[] }
export const emptyLayout = (): MatrixLayout => ({ tables: [] });

const tableId = (keys: readonly string[]) => [...keys].sort().join("|");
const rowKeyOf = (dims: readonly { key: string }[], steps: readonly VisualStep[]) => dims.map((d) => stepKey(steps.find((s) => s.questionId === d.key)!)).join(" & ");

type Def = Pick<SurveyDefinition, "questions"> & Partial<Pick<SurveyDefinition, "embeddedData" | "calculations">>;

export function quotaMatrix(quota: Pick<Quota, "cells">, def: Def, layout: MatrixLayout = emptyLayout()): QuotaMatrix {
  const byId = quotaSourceIndex(def);
  const sources = new Map(matrixSources(def).usable.map((s) => [s.key, s] as const));
  const out: QuotaMatrix = { tables: [], everyone: [], advanced: [] };
  interface Draft { order: string[]; used: Map<string, Map<string, VisualStep>>; cells: { cell: QuotaCell; path: VisualStep[] }[] }
  const drafts = new Map<string, Draft>();
  const draft = (order: string[]) => {
    const id = tableId(order);
    let d = drafts.get(id);
    if (!d) { d = { order: [...order], used: new Map(order.map((k) => [k, new Map()])), cells: [] }; drafts.set(id, d); }
    return d;
  };
  /* the screen's own tables first, so a table keeps its place and its column order while it is being edited */
  for (const t of layout.tables) if (t.dims.length && t.dims.every((d) => byId.has(d.key))) draft(t.dims.map((d) => d.key));
  for (const cell of quota.cells) {
    const path = pathOf(cell.when, byId);
    if (!path) { out.advanced.push(cell); continue; }
    if (!path.length) { out.everyone.push(cell); continue; }
    const d = draft(path.map((s) => s.questionId));
    for (const s of path) d.used.get(s.questionId)!.set(stepKey(s), s);
    d.cells.push({ cell, path });
  }
  for (const [id, d] of drafts) {
    const mem = layout.tables.find((t) => tableId(t.dims.map((x) => x.key)) === id);
    const dims: MatrixDim[] = d.order.map((key) => {
      const src = sources.get(key);
      const q = byId.get(key);
      const used = d.used.get(key)!;
      const m = mem?.dims.find((x) => x.key === key);
      const values: MatrixValue[] = [];
      const seen = new Set<string>();
      const push = (step: VisualStep, own: boolean) => {
        const k = stepKey(step);
        if (seen.has(k)) return;
        seen.add(k);
        values.push({ key: k, step, own, on: used.has(k) || !!m?.on.includes(k), label: autoLabel([step], byId).replace(new RegExp(`^${escape(q?.code ?? "\u0000")} `), "") });
      };
      if (src?.type === "single" || src?.type === "multi") for (const o of src.options) push({ questionId: key, codes: [o.code] }, true);
      if (src?.type === "grid") for (const r of src.rows) for (const o of src.options) push({ questionId: key, codes: [o.code], row: r.code }, true);
      for (const s of m?.extra ?? []) push(s, false);
      for (const s of used.values()) push(s, false);
      return { key, code: src?.code ?? q?.code ?? key, text: src?.text ?? key, type: src?.type ?? null, listed: !!src?.listed, values };
    });
    const table: MatrixTable = { id, dims, cells: new Map() };
    for (const { cell, path } of d.cells) {
      const k = rowKeyOf(dims, path);
      /* the same combination twice: one is the row, the other is for the Advanced editor, where the duplicate can be seen and removed */
      if (table.cells.has(k)) out.advanced.push(cell); else table.cells.set(k, cell);
    }
    out.tables.push(table);
  }
  return out;
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** How many rows the table has: the product of the values that are on. */
export const tableSize = (t: Pick<MatrixTable, "dims">) => t.dims.reduce((n, d) => n * d.values.filter((v) => v.on).length, t.dims.length ? 1 : 0);

/** Every row of the table, in the order of the columns: the first question varies slowest, as in a spreadsheet sorted by its columns. */
export function tableRows(t: MatrixTable): MatrixRow[] {
  let rows: { steps: VisualStep[]; labels: string[] }[] = t.dims.length ? [{ steps: [], labels: [] }] : [];
  for (const d of t.dims) {
    const on = d.values.filter((v) => v.on);
    rows = rows.flatMap((r) => on.map((v) => ({ steps: [...r.steps, v.step], labels: [...r.labels, v.label] })));
  }
  return rows.map((r) => { const key = r.steps.map(stepKey).join(" & "); return { key, ...r, cell: t.cells.get(key) }; });
}

export interface RowFilter { search?: string; show?: "all" | "included" | "excluded"; /** per question: the values to show; several can be chosen at once, none chosen = all */ pick?: Record<string, string | readonly string[]> }
/** Rows narrowed the way a spreadsheet filter narrows them: by text, by ticked or not, and by one value per column. */
export function filterRows(rows: readonly MatrixRow[], t: Pick<MatrixTable, "dims">, f: RowFilter): MatrixRow[] {
  const words = (f.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const pick = Object.entries(f.pick ?? {}).map(([k, v]) => [k, new Set(typeof v === "string" ? (v ? [v] : []) : v)] as const).filter(([, v]) => v.size);
  return rows.filter((r) => {
    if (f.show === "included" && !r.cell) return false;
    if (f.show === "excluded" && r.cell) return false;
    for (const [dimKey, keys] of pick) { const i = t.dims.findIndex((d) => d.key === dimKey); if (i >= 0 && !keys.has(stepKey(r.steps[i]))) return false; }
    if (!words.length) return true;
    const text = `${r.labels.join(" ")} ${r.cell?.label ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
export type RowSort = "table" | "name" | "target" | "completed" | "remaining" | "progress";
export function sortRows(rows: readonly MatrixRow[], sort: RowSort, dir: "asc" | "desc", counts: Record<string, number>): MatrixRow[] {
  if (sort === "table") return dir === "asc" ? [...rows] : [...rows].reverse();
  const n = (r: MatrixRow): number => {
    if (!r.cell) return Number.NEGATIVE_INFINITY;
    const done = counts[r.cell.id] ?? 0;
    return sort === "target" ? r.cell.limit : sort === "completed" ? done : sort === "remaining" ? r.cell.limit - done : r.cell.limit > 0 ? done / r.cell.limit : -1;
  };
  const name = (r: MatrixRow) => (r.cell?.label ?? r.labels.join(" · ")).toLowerCase();
  const out = [...rows].sort((a, b) => (sort === "name" ? name(a).localeCompare(name(b), undefined, { numeric: true }) : n(a) - n(b)));
  return dir === "asc" ? out : out.reverse();
}

/* ------------------------------------------------------------ ids and limits */

/** More included cells than this in one quota, or more rows than this in one table, is refused: the survey would carry them all and check them all for every respondent. */
export const MAX_MATRIX_CELLS = 1000;
export const MAX_MATRIX_ROWS = 5000;

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
/** The id of the cell for one combination of one quota: made from the combination, so the same combination is always the same cell (and the same counter). */
export function matrixCellId(quotaId: string, rowKey: string, taken: ReadonlySet<string> = new Set()): string {
  const base = `qc_${fnv(`${quotaId}\u0001${rowKey}`)}${fnv(`${rowKey}\u0002${quotaId}`).slice(0, 3)}`;
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  return id;
}

/* ------------------------------------------------------------ edits: cells in, cells out */

export interface MatrixEditOptions {
  quotaId: string;
  /** the count a newly included row starts with */
  limit?: number;
  /** rows unticked earlier while the screen was open, by row key: ticking one again gives it back as it was */
  remembered?: ReadonlyMap<string, QuotaCell>;
}
export type MatrixEdit =
  | { ok: true; cells: QuotaCell[]; layout: MatrixLayoutTable | null; added: number; removed: number; gone: [string, QuotaCell][] }
  | { ok: false; error: string };
const no = (error: string): MatrixEdit => ({ ok: false, error });

const layoutOf = (dims: readonly MatrixDim[]): MatrixLayoutTable => ({ dims: dims.map((d) => ({ key: d.key, on: d.values.filter((v) => v.on).map((v) => v.key), extra: d.values.filter((v) => !v.own).map((v) => v.step) })) });

/** Put a table's cells back into the quota's list: where the table's cells were (or at the end), in the table's row order. Every other cell keeps its place. */
function arrange(all: readonly QuotaCell[], old: MatrixTable, dims: readonly MatrixDim[], next: Map<string, QuotaCell>): QuotaCell[] {
  const was = new Set([...old.cells.values()].map((c) => c.id));
  const ordered = tableRows({ id: old.id, dims: [...dims], cells: next }).flatMap((r) => (r.cell ? [r.cell] : []));
  /* a cell whose value is not (or no longer) a row of the table would otherwise vanish: keep it, after the rows */
  const placed = new Set(ordered.map((c) => c.id));
  for (const c of next.values()) if (!placed.has(c.id)) ordered.push(c);
  /* the table's cells go into the places the table's cells had, in row order; what is left over follows the last of those places. Cells that are not the table's stay exactly where they are. */
  const out: QuotaCell[] = [];
  let n = 0, last = -1;
  all.forEach((c, i) => { if (was.has(c.id)) last = i; });
  all.forEach((c, i) => {
    if (!was.has(c.id)) out.push(c);
    else if (n < ordered.length) out.push(ordered[n++]);
    if (i === last) while (n < ordered.length) out.push(ordered[n++]);
  });
  while (n < ordered.length) out.push(ordered[n++]);
  return out;
}
function finish(all: readonly QuotaCell[], old: MatrixTable, dims: MatrixDim[], next: Map<string, QuotaCell>): MatrixEdit {
  const before = new Map([...old.cells].map(([k, c]) => [c.id, [k, c] as [string, QuotaCell]]));
  const after = new Set([...next.values()].map((c) => c.id));
  const gone = [...before].filter(([id]) => !after.has(id)).map(([, kc]) => kc);
  const added = [...after].filter((id) => !before.has(id)).length;
  /* nothing ticked or unticked: nothing is rewritten, not even the order */
  const cells = !added && !gone.length ? [...all] : arrange(all, old, dims, next);
  if (cells.length > MAX_MATRIX_CELLS) return no(`That would make ${cells.length} cells in this quota. The limit is ${MAX_MATRIX_CELLS}: untick combinations, or remove answers that are not needed, first.`);
  return { ok: true, cells, layout: dims.length ? layoutOf(dims) : null, added, removed: gone.length, gone };
}
function newCell(steps: VisualStep[], rowKey: string, def: Def, o: MatrixEditOptions, taken: Set<string>, like?: Pick<QuotaCell, "limit" | "limitType">): QuotaCell {
  const back = o.remembered?.get(rowKey);
  if (back && !taken.has(back.id)) { taken.add(back.id); return back; }
  const byId = quotaSourceIndex(def);
  const id = matrixCellId(o.quotaId, rowKey, taken);
  taken.add(id);
  return { id, label: autoLabel(steps, byId), when: pathToCondition(steps, byId), limit: like?.limit ?? o.limit ?? 50, limitType: like?.limitType ?? "count" } as QuotaCell;
}
const idsOf = (cells: readonly QuotaCell[]) => new Set(cells.map((c) => c.id));
const cloneDims = (dims: readonly MatrixDim[]): MatrixDim[] => dims.map((d) => ({ ...d, values: d.values.map((v) => ({ ...v })) }));

/** Tick or untick rows. Unticking removes the cell; ticking makes it (or gives back the one remembered). */
export function includeRows(all: readonly QuotaCell[], def: Def, table: MatrixTable, rowKeys: readonly string[], include: boolean, o: MatrixEditOptions): MatrixEdit {
  const rows = new Map(tableRows(table).map((r) => [r.key, r] as const));
  const next = new Map(table.cells);
  const taken = idsOf(all);
  for (const k of rowKeys) {
    const r = rows.get(k);
    if (!r) continue;
    if (!include) next.delete(k);
    else if (!next.has(k)) next.set(k, newCell(r.steps, k, def, o, taken));
  }
  return finish(all, table, cloneDims(table.dims), next);
}

/**
 * Take an answer out of the table (the "minus"), or put it back (the "plus"). Out: every row with it goes, ticked
 * or not. Back: its rows return, all ticked, as when a question is first added.
 */
export function setValueOn(all: readonly QuotaCell[], def: Def, table: MatrixTable, dimKey: string, valueKey: string, on: boolean, o: MatrixEditOptions): MatrixEdit {
  const dims = cloneDims(table.dims);
  const at = dims.findIndex((d) => d.key === dimKey);
  const value = dims[at]?.values.find((v) => v.key === valueKey);
  if (!value) return no("That answer is no longer part of this table.");
  if (value.on === on) return finish(all, table, dims, new Map(table.cells));
  value.on = on;
  const next = new Map(table.cells);
  if (!on) { for (const r of tableRows(table)) if (r.cell && stepKey(r.steps[at]) === valueKey) next.delete(r.key); return finish(all, table, dims, next); }
  const size = tableSize({ dims });
  if (size > MAX_MATRIX_ROWS) return no(`That would make a table of ${size} rows. The limit is ${MAX_MATRIX_ROWS}: remove answers from another question first.`);
  const taken = idsOf(all);
  for (const r of tableRows({ id: table.id, dims, cells: next })) if (!r.cell && stepKey(r.steps[at]) === valueKey) next.set(r.key, newCell(r.steps, r.key, def, o, taken));
  return finish(all, table, dims, next);
}

/**
 * Several answers of one question at once ("select all", "clear all", or any set of ticks): the same as doing them
 * one after another, as one change. Answers already in the asked-for state are left alone.
 */
export function setValuesOn(all: readonly QuotaCell[], def: Def, table: MatrixTable, dimKey: string, valueKeys: readonly string[], on: boolean, o: MatrixEditOptions): MatrixEdit {
  const dim = table.dims.find((d) => d.key === dimKey);
  if (!dim) return no("That question is no longer part of this table.");
  let cells = [...all], t = table, added = 0, removed = 0;
  const gone: [string, QuotaCell][] = [];
  let layout: MatrixLayoutTable | null = layoutOf(table.dims);
  for (const key of valueKeys) {
    const v = t.dims.find((d) => d.key === dimKey)?.values.find((x) => x.key === key);
    if (!v || v.on === on) continue;
    const r = setValueOn(cells, def, t, dimKey, key, on, o);
    if (!r.ok) return r;
    cells = r.cells; added += r.added; removed += r.removed; gone.push(...r.gone); layout = r.layout;
    const next = layout ? quotaMatrix({ cells }, def, { tables: [layout] }).tables.find((x) => x.id === table.id) : undefined;
    if (!next) break;
    t = next;
  }
  return { ok: true, cells, layout, added, removed, gone };
}

/** Add a value the researcher writes (a number condition, a date range, a text, or a combined set of options): its rows are added, ticked. */
export function addValue(all: readonly QuotaCell[], def: Def, table: MatrixTable, dimKey: string, input: StepInput, o: MatrixEditOptions): MatrixEdit {
  const made = makeStep(def, dimKey, input);
  if (!made.ok) return no(made.error);
  const dim = table.dims.find((d) => d.key === dimKey);
  if (!dim) return no("That question is no longer part of this table.");
  const key = stepKey(made.step);
  const have = dim.values.find((v) => v.key === key);
  if (have?.on) return no(`${have.label} is already in the table.`);
  const withValue: MatrixTable = have ? table : { ...table, dims: table.dims.map((d) => (d.key === dimKey ? { ...d, values: [...d.values, { key, step: made.step, own: false, on: false, label: autoLabel([made.step], quotaSourceIndex(def)).replace(new RegExp(`^${escape(d.code)} `), "") }] } : d)) };
  return setValueOn(all, def, withValue, dimKey, key, true, o);
}

/** Change a value someone wrote ("≥ 18" becomes "≥ 21"). Every row with it now means something else, so every one is a new cell; names typed by hand and counts set are kept. */
export function changeValue(all: readonly QuotaCell[], def: Def, table: MatrixTable, dimKey: string, valueKey: string, input: StepInput, o: MatrixEditOptions): MatrixEdit {
  const made = makeStep(def, dimKey, input);
  if (!made.ok) return no(made.error);
  const dims = cloneDims(table.dims);
  const at = dims.findIndex((d) => d.key === dimKey);
  const i = dims[at]?.values.findIndex((v) => v.key === valueKey) ?? -1;
  if (i < 0) return no("That value is no longer part of this table.");
  const key = stepKey(made.step);
  if (key === valueKey) return finish(all, table, dims, new Map(table.cells));
  if (dims[at].values.some((v) => v.key === key)) return no("That value is already in the table.");
  const byId = quotaSourceIndex(def);
  const old = dims[at].values[i];
  dims[at].values[i] = { ...old, key, step: made.step, own: false, label: autoLabel([made.step], byId).replace(new RegExp(`^${escape(dims[at].code)} `), "") };
  const taken = idsOf(all);
  const next = new Map<string, QuotaCell>();
  const rows = new Map(tableRows(table).map((r) => [r.key, r] as const));
  for (const [k, cell] of table.cells) {
    const r = rows.get(k);
    if (!r || stepKey(r.steps[at]) !== valueKey) { next.set(k, cell); continue; }
    const steps = r.steps.map((s, n) => (n === at ? made.step : s));
    const nk = steps.map(stepKey).join(" & ");
    const fresh = newCell(steps, nk, def, { ...o, remembered: undefined }, taken, cell);
    next.set(nk, { ...fresh, label: cell.label === autoLabel(r.steps, byId) || !cell.label ? fresh.label : cell.label });
  }
  return finish(all, table, dims, next);
}

/**
 * Add a question to the quota. With no table yet, its values are the rows. Added to a table, every ticked row is
 * split by every value of the new question (two genders × four age groups: eight rows), each new row starting with
 * the count of the row it came from; unticked rows stay unticked. A question whose values the researcher writes (a
 * number, a date, text, a hidden value) needs at least one to begin with.
 */
export function addDimension(all: readonly QuotaCell[], def: Def, table: MatrixTable | null, sourceKey: string, o: MatrixEditOptions, inputs: readonly StepInput[] = []): MatrixEdit {
  const src = matrixSources(def).usable.find((s) => s.key === sourceKey);
  if (!src) return no("That cannot be used in a quota: it needs one answer, a set of options, or a grid of them.");
  if (table?.dims.some((d) => d.key === sourceKey)) return no(`${src.code} is already in this table.`);
  const byId = quotaSourceIndex(def);
  const steps: VisualStep[] = [];
  if (src.type === "single" || src.type === "multi") for (const op of src.options) steps.push({ questionId: sourceKey, codes: [op.code] });
  else if (src.type === "grid") for (const r of src.rows) for (const op of src.options) steps.push({ questionId: sourceKey, codes: [op.code], row: r.code });
  for (const input of inputs) {
    const made = makeStep(def, sourceKey, input);
    if (!made.ok) return no(made.error);
    if (steps.some((s) => stepKey(s) === stepKey(made.step))) { if (!src.listed) return no("The same value was given twice."); continue; }
    steps.push(made.step);
  }
  if (!steps.length) return no(src.type === "text" ? `Say which value of ${src.code} counts: type it.` : `Say which values of ${src.code} count: add at least one condition.`);
  const ownCount = !src.listed ? 0 : src.type === "grid" ? src.rows.length * src.options.length : src.options.length;
  const own = new Set(steps.slice(0, ownCount).map(stepKey));
  const dim: MatrixDim = { key: sourceKey, code: src.code, text: src.text, type: src.type, listed: src.listed,
    values: steps.map((step) => ({ key: stepKey(step), step, own: own.has(stepKey(step)), on: true, label: autoLabel([step], byId).replace(new RegExp(`^${escape(src.code)} `), "") })) };
  const old: MatrixTable = table ?? { id: "", dims: [], cells: new Map() };
  const dims = [...cloneDims(old.dims), dim];
  const size = tableSize({ dims });
  if (size > MAX_MATRIX_ROWS) return no(`${src.code} has ${steps.length} values, which would make a table of ${size} rows. The limit is ${MAX_MATRIX_ROWS}: remove answers from another question first.`);
  const taken = idsOf(all);
  const next = new Map<string, QuotaCell>();
  if (!table) for (const step of steps) { const k = stepKey(step); next.set(k, newCell([step], k, def, o, taken)); }
  else {
    const rows = new Map(tableRows(table).map((r) => [r.key, r] as const));
    for (const [k, cell] of table.cells) {
      const r = rows.get(k);
      if (!r) continue;
      for (const step of steps) { const st = [...r.steps, step]; const nk = st.map(stepKey).join(" & "); next.set(nk, newCell(st, nk, def, o, taken, cell)); }
    }
  }
  return finish(all, old, dims, next);
}

/** Take a question out of a table. Rows that differed only by it become one row, whose count is the sum of theirs. The last question out removes the table. */
export function removeDimension(all: readonly QuotaCell[], def: Def, table: MatrixTable, dimKey: string, o: MatrixEditOptions): MatrixEdit {
  const at = table.dims.findIndex((d) => d.key === dimKey);
  if (at < 0) return no("That question is no longer part of this table.");
  const dims = cloneDims(table.dims).filter((d) => d.key !== dimKey);
  const next = new Map<string, QuotaCell>();
  if (dims.length) {
    const rows = new Map(tableRows(table).map((r) => [r.key, r] as const));
    const taken = idsOf(all);
    const sums = new Map<string, { steps: VisualStep[]; limit: number; type: QuotaCell["limitType"] }>();
    for (const [k, cell] of table.cells) {
      const r = rows.get(k);
      if (!r) continue;
      const steps = r.steps.filter((_, i) => i !== at);
      const nk = steps.map(stepKey).join(" & ");
      const s = sums.get(nk);
      if (s) s.limit += cell.limit; else sums.set(nk, { steps, limit: cell.limit, type: cell.limitType });
    }
    for (const [nk, s] of sums) next.set(nk, newCell(s.steps, nk, def, { ...o, remembered: undefined }, taken, { limit: s.limit, limitType: s.type }));
  }
  return finish(all, table, dims, next);
}

/** Set the count of several cells at once. Cells are named by id; anything else in the quota is untouched. */
export function setLimits(all: readonly QuotaCell[], cellIds: readonly string[], limit: number): QuotaCell[] {
  const ids = new Set(cellIds);
  const n = Math.max(0, Math.floor(Number.isFinite(limit) ? limit : 0));
  return all.map((c) => (ids.has(c.id) ? { ...c, limit: n } : c));
}

/* ------------------------------------------------------------ what a researcher should know */

/**
 * What the table shows that could give a respondent more than one row, said before fieldwork:
 *   ranges that share a value            (18–25 and 25–34 both count a 25)
 *   an option in two values of a column  (a combined value beside one of its parts)
 *   a multi-select column                (someone who ticks two answers counts in both rows)
 *   a grid column                        (a respondent answers every row of the grid, so counts once per grid row)
 */
export function matrixWarnings(table: MatrixTable, def: Def): VisualWarning[] {
  const byId = quotaSourceIndex(def);
  const out: VisualWarning[] = [];
  for (const d of table.dims) {
    const on = d.values.filter((v) => v.on);
    if (d.type === "number" || d.type === "date") {
      const r = on.filter((v) => v.step.range).map((v) => ({ v, ...rangeBounds(v.step, d.type) }));
      for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (rangesOverlap(r[i], r[j]))
        out.push({ kind: "overlap", text: `${d.code}: “${r[i].v.label}” and “${r[j].v.label}” share at least one value, so the same respondent counts in a row of each. Which row fills first is then a matter of chance.` });
    } else if (d.type === "single" || d.type === "multi") {
      const plainOn = on.filter((v) => !v.step.mode);
      const used = new Map<string, number>();
      for (const v of plainOn) for (const c of v.step.codes) used.set(c, (used.get(c) ?? 0) + 1);
      const twice = [...used].filter(([, n]) => n > 1).map(([c]) => autoLabel([{ questionId: d.key, codes: [c] }], byId));
      if (twice.length) out.push({ kind: "overlap", text: `${d.code}: ${twice.join(", ")} ${twice.length === 1 ? "is" : "are"} in more than one value, so the same respondent counts in a row of each.` });
      if (d.type === "multi" && on.length > 1) out.push({ kind: "multi", text: `${d.code} lets a respondent choose several answers. Someone who chooses two of them counts in a row of each.` });
    } else if (d.type === "grid" || d.type === "gridnum") {
      const rows = new Set(on.map((v) => v.step.row));
      if (rows.size > 1) out.push({ kind: "multi", text: `${d.code} is a grid: a respondent answers every row of it, so one person counts in a row of this table for each of the ${rows.size} grid rows used.` });
      if (d.type === "gridnum") for (const row of rows) {
        const r = on.filter((v) => v.step.row === row && v.step.range).map((v) => ({ v, ...rangeBounds(v.step, "number") }));
        for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (rangesOverlap(r[i], r[j])) out.push({ kind: "overlap", text: `${d.code}: “${r[i].v.label}” and “${r[j].v.label}” share at least one value.` });
      }
    }
  }
  return out;
}

export interface MatrixTotals { rows: number; included: number; target: number; unlimited: number; completed: number; full: number }
export function matrixTotals(table: MatrixTable, counts: Record<string, number>): MatrixTotals {
  const t: MatrixTotals = { rows: tableSize(table), included: table.cells.size, target: 0, unlimited: 0, completed: 0, full: 0 };
  for (const c of table.cells.values()) {
    const done = counts[c.id] ?? 0;
    t.completed += done;
    if (c.limitType === "count" && c.limit > 0) { t.target += c.limit; if (done >= c.limit) t.full++; } else if (!(c.limit > 0)) t.unlimited++;
  }
  return t;
}

/* ------------------------------------------------------------ when a cell is full */

export interface QuotaFullSetting {
  kind: "terminate" | "redirect" | "flag" | "warn";
  url: string;
  /** where in the survey this quota is checked; none = it counts but never turns anyone away */
  checks: { nodeId: string; kind: string; url: string; shared: boolean }[];
  enforced: boolean;
  soft: boolean;
}
type FlowDef = Pick<SurveyDefinition, "quotas" | "flow" | "questions"> & Partial<SurveyDefinition>;
const checksOf = (def: FlowDef, quotaId: string) => {
  const out: { type: string; id: string; quotaIds: string[]; onFull: { kind: string; url?: string } }[] = [];
  const walk = (nodes: readonly FlowNode[]) => { for (const n of nodes) { if (n.type === "quota_check" && (n as { quotaIds: string[] }).quotaIds.includes(quotaId)) out.push(n as never); const kids = (n as { children?: FlowNode[] }).children; if (kids) walk(kids); } };
  walk(def.flow as FlowNode[]);
  return out;
};

/** What happens when a cell of this quota is full, read from the quota and from the place in the flow that enforces it. */
export function quotaFullSetting(def: FlowDef, quotaId: string): QuotaFullSetting | null {
  const q = def.quotas.find((x) => x.id === quotaId);
  if (!q) return null;
  const checks = checksOf(def, quotaId).map((n) => ({ nodeId: n.id, kind: n.onFull.kind, url: n.onFull.url ?? "", shared: n.quotaIds.length > 1 }));
  const refs = quotaReferences(def as SurveyDefinition, quotaId);
  return { kind: q.onFull.kind, url: q.onFull.url ?? "", checks, enforced: checks.length > 0 || refs.listFills.length > 0, soft: q.mode === "soft" };
}

/**
 * Set what happens when a cell of this quota is full. The quota's own setting is written, and so is the check in
 * the flow that actually carries it out, when that check is this quota's alone. A check shared with other quotas
 * is left as it is (changing it would change them too) and reported, so the screen can say so.
 * MUTATES `def` (it is called on the editor's draft).
 */
export function setQuotaFullAction(def: FlowDef, quotaId: string, action: { kind: QuotaFullSetting["kind"]; url?: string }): { shared: number } {
  const q = def.quotas.find((x) => x.id === quotaId);
  if (!q) return { shared: 0 };
  const url = action.kind === "redirect" ? (action.url ?? "").trim() : "";
  q.onFull = { ...q.onFull, kind: action.kind, ...(url ? { url } : {}) };
  if (!url) delete (q.onFull as { url?: string }).url;
  let shared = 0;
  for (const n of checksOf(def, quotaId)) {
    if (n.quotaIds.length > 1) { shared++; continue; }
    n.onFull = { kind: action.kind === "warn" ? "flag" : action.kind, ...(url ? { url } : {}) };
  }
  return { shared };
}

/** Put this quota's check in the flow, after the last question its cells read (the existing placement rule). MUTATES `def`. Returns the new node's id, or null if it is already checked. */
export function enforceQuota(def: FlowDef, quotaId: string, ids: (prefix: string) => string): string | null {
  const q = def.quotas.find((x) => x.id === quotaId);
  if (!q || checksOf(def, quotaId).length) return null;
  return placeCheck(def as SurveyDefinition, [q], { kind: q.onFull.kind, ...(q.onFull.url ? { url: q.onFull.url } : {}) }, ids as never);
}

/* ------------------------------------------------------------ counts from a total (2026-12-26) */

/**
 * Whole numbers that add up to exactly `total`, in proportion to `weights` (largest remainder: each gets its
 * share rounded down, and the units left over go to the ones that lost most by the rounding, earlier first on a
 * tie). Weights that are all zero are treated as equal. Negative or non-numeric weights count as zero.
 */
export function distribute(total: number, weights: readonly number[]): number[] {
  const t = Math.max(0, Math.round(Number.isFinite(total) ? total : 0));
  if (!weights.length) return [];
  let w = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  let sum = w.reduce((a, b) => a + b, 0);
  if (sum <= 0) { w = w.map(() => 1); sum = w.length; }
  const raw = w.map((x) => (t * x) / sum);
  const out = raw.map(Math.floor);
  let left = t - out.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => ({ i, r: x - out[i] })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of order) { if (left <= 0) break; out[i]++; left--; }
  return out;
}

/** Per question, the share of each of its answers, in any unit (percent, or just weights): `shares[dimKey][valueKey]`. An answer left out counts as zero; a question left out is split equally. */
export type MatrixShares = Record<string, Record<string, number>>;

/**
 * The shares a table's counts imply today: for each question, each answer's part of the total, in percent. This is
 * what the planning panel shows before anything is typed, so "50 / 50" reads back as 50 / 50. With no counts yet,
 * every answer of a question gets the same share.
 */
export function sharesOf(table: MatrixTable): MatrixShares {
  const rows = tableRows(table).filter((r) => r.cell && r.cell.limitType === "count");
  const total = rows.reduce((n, r) => n + Math.max(0, r.cell!.limit), 0);
  const out: MatrixShares = {};
  table.dims.forEach((d, at) => {
    const on = d.values.filter((v) => v.on);
    out[d.key] = {};
    for (const v of on) {
      const part = rows.filter((r) => stepKey(r.steps[at]) === v.key).reduce((n, r) => n + Math.max(0, r.cell!.limit), 0);
      out[d.key][v.key] = total > 0 ? Math.round((part / total) * 1000) / 10 : Math.round(1000 / Math.max(1, on.length)) / 10;
    }
  });
  return out;
}

/**
 * Fill the table's counts from one total and a split per question. A row's part is the product of its answers'
 * shares (40 % of 500 are women, a quarter of them 25–34: 50), taken over the rows that are ticked, so the counts
 * always add up to the total exactly whatever has been unticked. Only cells counted in completes are set; a cell
 * limited in percent, and every cell outside the table, is left alone.
 */
export function spreadTotal(all: readonly QuotaCell[], table: MatrixTable, total: number, shares: MatrixShares = {}): { cells: QuotaCell[]; set: number; total: number } {
  const rows = tableRows(table).filter((r) => r.cell && r.cell.limitType === "count");
  const weight = (r: MatrixRow) => table.dims.reduce((w, d, at) => {
    const s = shares[d.key];
    if (!s) return w;
    const x = s[stepKey(r.steps[at])];
    return w * (Number.isFinite(x) && x > 0 ? x : 0);
  }, 1);
  const counts = distribute(total, rows.map(weight));
  const by = new Map(rows.map((r, i) => [r.cell!.id, counts[i]] as const));
  return { cells: all.map((c) => (by.has(c.id) ? { ...c, limit: by.get(c.id)! } : c)), set: rows.length, total: counts.reduce((a, b) => a + b, 0) };
}

/**
 * Make some cells add up to a total: what typing into a row's or a column's total does. Their counts keep their
 * proportions (100 / 50 retyped as 300 becomes 200 / 100); cells that were all zero share it equally.
 */
export function spreadOver(all: readonly QuotaCell[], cellIds: readonly string[], total: number): QuotaCell[] {
  const ids = cellIds.filter((id) => all.some((c) => c.id === id && c.limitType === "count"));
  const now = ids.map((id) => Math.max(0, all.find((c) => c.id === id)!.limit));
  const next = distribute(total, now);
  const by = new Map(ids.map((id, i) => [id, next[i]] as const));
  return all.map((c) => (by.has(c.id) ? { ...c, limit: by.get(c.id)! } : c));
}

/**
 * A block of counts copied from a spreadsheet: rows on lines, columns separated by tabs (or by semicolons or
 * commas when there are no tabs). A number may carry spaces or thousands separators ("1,250" in a tab-separated
 * block, "1 250"). Anything that is not a whole number of zero or more is `null`: that box is skipped, not zeroed.
 */
export function parseCountBlock(text: string): (number | null)[][] {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return [];
  const sep = lines.some((l) => l.includes("\t")) ? "\t" : lines.some((l) => l.includes(";")) ? ";" : lines.some((l) => /,\s*\d/.test(l) && !/^\s*\d{1,3}(,\d{3})+\s*$/.test(l)) ? "," : "\t";
  return lines.map((line) => line.split(sep).map((raw) => {
    const s = raw.trim().replace(/[\s\u00a0\u202f]/g, "").replace(sep === "," ? /$^/ : /,(?=\d{3}(\D|$))/g, "");
    if (!/^\d+(\.0+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : null;
  }));
}

/**
 * Put a pasted block onto a grid of cells, its top-left number landing on `at`. `grid[r][c]` is the id of the
 * cell in that box, or null for a box that is not in the quota. Numbers that fall on such a box, or outside the
 * grid, are not used, and how many is reported: a paste never ticks a row or adds a cell by itself.
 */
export function applyCountBlock(all: readonly QuotaCell[], grid: readonly (readonly (string | null)[])[], block: readonly (readonly (number | null)[])[], at: { row: number; col: number } = { row: 0, col: 0 }): { cells: QuotaCell[]; set: number; skipped: number } {
  const by = new Map<string, number>();
  let skipped = 0;
  block.forEach((line, r) => line.forEach((n, c) => {
    if (n === null) return;
    const id = grid[at.row + r]?.[at.col + c];
    if (id) by.set(id, n); else skipped++;
  }));
  return { cells: all.map((c) => (by.has(c.id) ? { ...c, limit: by.get(c.id)! } : c)), set: by.size, skipped };
}
