/**
 * THE COLUMN STORE (Level 5 roadmap M1, 2026-12-02).
 *
 * A dataset holds one object per respondent (`ds.cases[i].vars[name]`), and every analysis used to walk those
 * objects again: `categoricalColumn` rebuilt a string array from every case each time it was asked, and the crosstab
 * then counted into maps keyed by strings. Here each variable is ENCODED once per dataset, on first use:
 *
 *   categorical  a dictionary of the codes seen (as text, exactly what `categoricalColumn` gives) and, per case,
 *                a state (no answer / one code / a list) with the codes as dictionary indexes in one flat Int32Array
 *                (offsets + values, a list keeping its order and any repeats);
 *   numeric      one Float64Array, NaN for no answer (what `numericColumn` gives as null);
 *   weights      one Float64Array (1 when unweighted).
 *
 * The store is kept per `cases` array (a WeakMap), so a filtered or layered dataset, which has its own array, has
 * its own store, and a dataset nobody holds any more takes its store with it. Encoded columns are never handed out
 * for writing; the kernels read them.
 *
 * What this is not yet: a store on disk. The responses still arrive as rows and become cases first; the store
 * removes the repeated work over those cases, not the cases themselves (see ANALYTICS-LIMITS.md).
 */
import type { Dataset } from "./dataset.js";

export const NO_ANSWER = 0, ONE = 1, LIST = 2;

export interface CategoricalColumn {
  /** the codes seen, as text, in first-seen order */
  dict: string[];
  /** per case: NO_ANSWER, ONE or LIST */
  state: Uint8Array;
  /** per case, the slice of `values` it owns: values[offsets[i] .. offsets[i + 1]) */
  offsets: Int32Array;
  /** dictionary indexes */
  values: Int32Array;
}

/** a numeric column: the values, and which cases have one (numericColumn's null is "no value"; it can also give NaN, for a list whose first item is not a number) */
export interface NumericColumn { x: Float64Array; has: Uint8Array }
type Store = { cat: Map<string, CategoricalColumn>; num: Map<string, NumericColumn>; weights?: Float64Array; unweighted?: Float64Array; pre: Map<string, unknown> };
const STORES = new WeakMap<object, Store>();
const storeOf = (ds: Dataset): Store => {
  let s = STORES.get(ds.cases);
  if (!s) { s = { cat: new Map(), num: new Map(), pre: new Map() }; STORES.set(ds.cases, s); }
  return s;
};

/** the categorical column of `name`, encoded once per dataset — the same values `categoricalColumn` returns */
export function encodedCategorical(ds: Dataset, name: string): CategoricalColumn {
  const s = storeOf(ds);
  const hit = s.cat.get(name);
  if (hit) return hit;
  const n = ds.cases.length;
  const state = new Uint8Array(n);
  const offsets = new Int32Array(n + 1);
  const index = new Map<string, number>();
  const dict: string[] = [];
  let values = new Int32Array(Math.max(16, n));
  let used = 0;
  const put = (code: string) => {
    let k = index.get(code);
    if (k === undefined) { k = dict.length; dict.push(code); index.set(code, k); }
    if (used === values.length) { const bigger = new Int32Array(values.length * 2); bigger.set(values); values = bigger; }
    values[used++] = k;
  };
  for (let i = 0; i < n; i++) {
    offsets[i] = used;
    const v = ds.cases[i].vars[name];
    /* exactly categoricalColumn: null / "" → no answer; an array → its items as text; another object → no answer */
    if (v == null || v === "") continue;
    if (Array.isArray(v)) { state[i] = LIST; for (const x of v) put(String(x)); continue; }
    if (typeof v === "object") continue;
    state[i] = ONE;
    put(String(v));
  }
  offsets[n] = used;
  const col: CategoricalColumn = { dict, state, offsets, values: values.slice(0, used) };
  /* a name the dataset does not declare yet is read but not kept: a derived variable is written to the cases before it is declared */
  if (ds.byName.has(name)) s.cat.set(name, col);
  return col;
}

/** the numeric column of `name`, once per dataset — exactly `numericColumn`'s values (null as has = 0) */
export function encodedNumeric(ds: Dataset, name: string): NumericColumn {
  const s = storeOf(ds);
  const hit = s.num.get(name);
  if (hit) return hit;
  const n = ds.cases.length;
  const x = new Float64Array(n), has = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const v = ds.cases[i].vars[name];
    if (v == null || v === "") continue;
    if (Array.isArray(v)) { if (v.length) { x[i] = Number(v[0]); has[i] = 1; } continue; }
    const m = Number(v);
    if (Number.isFinite(m)) { x[i] = m; has[i] = 1; }
  }
  const col = { x, has };
  if (ds.byName.has(name)) s.num.set(name, col);
  return col;
}

/** `numericColumn` from the store: a fresh array each call, so nothing a caller does to it reaches the store */
export function numericValues(ds: Dataset, name: string): (number | null)[] {
  const { x, has } = encodedNumeric(ds, name);
  const out = new Array<number | null>(x.length);
  for (let i = 0; i < x.length; i++) out[i] = has[i] ? x[i] : null;
  return out;
}

/** `categoricalColumn` from the store: a fresh array each call (a list as a fresh array of its codes) */
export function categoricalValues(ds: Dataset, name: string): (string | string[] | null)[] {
  const { dict, state, offsets, values } = encodedCategorical(ds, name);
  const out = new Array<string | string[] | null>(state.length);
  for (let i = 0; i < state.length; i++) {
    if (state[i] === ONE) out[i] = dict[values[offsets[i]]];
    else if (state[i] === LIST) { const a = new Array<string>(offsets[i + 1] - offsets[i]); for (let p = offsets[i], k = 0; p < offsets[i + 1]; p++, k++) a[k] = dict[values[p]]; out[i] = a; }
    else out[i] = null;
  }
  return out;
}

/** the weights, once per dataset and weighting (1 for every case when the dataset is unweighted) */
export function encodedWeights(ds: Dataset): Float64Array {
  const s = storeOf(ds);
  const kept = ds.weighted ? s.weights : s.unweighted;
  if (kept) return kept;
  const n = ds.cases.length;
  const w = new Float64Array(n);
  /* as the crosstab read them: `weights(ds)?.[i] ?? 1` — a missing weight counts as 1 */
  for (let i = 0; i < n; i++) { const x = ds.weighted ? ds.cases[i].weight : 1; w[i] = x ?? 1; }
  if (ds.weighted) s.weights = w; else s.unweighted = w;
  return w;
}

/** the pre-aggregates kept with this dataset (crosstab.ts writes them) — in the same store, so forgetting one forgets both */
export function preAggregates(ds: Dataset): Map<string, unknown> { return storeOf(ds).pre; }

/**
 * Forget what the store holds for this dataset. The store assumes a dataset's case values do not change after it is
 * built — every writer in the platform writes to a fresh copy of the cases (applyLayer, withPlannedVariables) — so
 * only code that rewrites values in place needs this.
 */
export function forgetColumns(ds: Dataset): void { STORES.delete(ds.cases); }

/** how many columns the store holds for this dataset — for tests and the benchmark */
export function storedColumns(ds: Dataset): number {
  const s = STORES.get(ds.cases);
  return s ? s.cat.size + s.num.size : 0;
}
