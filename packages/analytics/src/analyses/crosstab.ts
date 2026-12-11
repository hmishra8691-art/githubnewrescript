import type { AnalysisDefinition, AnalysisResult, ChartData, ResultColumn, ResultTable, CrosstabRowKind } from "../types.js";
import { categoricalColumn, categoriesOf, labelOf, numericColumn, weights, type Dataset, type VariableMeta } from "../dataset.js";
import { chiSquare, oneWayAnova, type TestResult } from "../stats/tests.js";
import { normalCdf, tTestP } from "../stats/distributions.js";
import { fmtNum, fmtPct, isOrdered, makeResult, MIN_BASE, opt, pct, refused, round } from "./common.js";
import { adjustP, CORRECTION_WORDS, type CorrectionMethod } from "../posthoc.js";
import { itemTable, npsCapable, NPS_GROUPS } from "./itemTable.js";
import { encodedCategorical, encodedWeights, LIST, NO_ANSWER, preAggregates } from "../columns.js";

/**
 * THE CROSSTAB — the table a research studio lives in.
 *
 * One pass over the cases accumulates, per column, the weighted and
 * unweighted cell counts, the column base and Σw² (for the effective base
 * that weighted significance needs), and — for scale and numeric rows — the
 * moments a mean and its test need. Everything the table shows is derived
 * from that accumulator, so a percentage, its letter, its count and its mean
 * are always about the same respondents.
 *
 * Every option defaults to the behaviour a saved analysis had before this
 * module existed: one table per row × column variable, column percentages,
 * a Base (n) row, letters marking significantly higher columns, a chi-square.
 * The options a professional table needs sit on `def.options`:
 *
 *   layout        "separate" | "banner"   — banner puts every column variable side by side in one table
 *   stackRows     boolean                 — banner tables stack every row variable in one table (section rows)
 *   nestRows      boolean                 — rows[1] nested inside rows[0] (group rows, expandable in the UI)
 *   nestCols      boolean                 — columns[1] nested under columns[0] (Gender › Region: every region within
 *                                           each gender), a two-level header; letters compare the columns under the
 *                                           same outer category, the usual banner convention. Up to three levels.
 *   base          "answered" | "all"      — "all" bases on everyone in the column and adds a "No answer" row
 *   minBase       number                  — suppress cells of columns with fewer respondents than this
 *   sortRows      "none" | "desc" | "asc" — order category rows by their Total
 *   hideEmptyRows boolean                 — drop category rows that are 0 in every column
 *   summaryRows   ("mean"|"top1"|"top2"|"bottom1"|"bottom2"|"net"|"nps")[] — for scale rows ("nps": 0–10 scales)
 *   autoNps       boolean (default true)  — a question programmed as NPS gets the NPS rows without being asked
 *   layout "items"                        — one ROW PER ITEM (see itemTable.ts): a loop's brands, a grid's statements
 *   transpose     boolean                 — item tables only: rows and columns exchanged (items across the top)
 *   totalRow      boolean                 — a row summing column percentages (single-response rows)
 *   decimals      number                  — decimals for the % / mean cells
 *   significance  boolean, alpha number   — letters, and their level
 *   sigVsTotal    boolean                 — "+" / "−" on cells that differ from the Total
 *   showCounts    boolean                 — a UI hint; `<key>__n` is always written
 *   nets          {variable, label, codes}[] — the researcher's own merged categories ("Any competitor" = 3 + 4 + 5),
 *                                           shown under the row variable's categories. Counted ONCE PER RESPONDENT
 *                                           (anyone who gave any of the codes), so a multi-select net is never the
 *                                           sum of its parts; lettered like any category row.
 */

interface Acc { count: number; w: number; w2: number; sum: number; sumSq: number; vals: number[]; ws: number[] }
const acc = (): Acc => ({ count: 0, w: 0, w2: 0, sum: 0, sumSq: 0, vals: [], ws: [] });
const inc = (m: Map<string, Acc>, k: string, wt: number, v?: number | null) => {
  const c = m.get(k) ?? acc();
  c.count++; c.w += wt; c.w2 += wt * wt;
  if (v != null) { c.sum += v * wt; c.sumSq += v * v * wt; c.vals.push(v); c.ws.push(wt); }
  m.set(k, c);
};
/**
 * THE COUNTING KERNEL (M1, 2026-12-02). The category cells of one crosstab block counted over the dataset's encoded
 * columns (columns.ts) into typed arrays, instead of per-case maps keyed by strings. It follows the per-case loop it
 * replaces step for step — the same cases kept, the same weights added in the same order (so every sum is the same
 * number to the last bit), a list's repeats counted as before, nets on rows and columns, "no answer" under the
 * "all" base — and hands back the same maps, their keys in the order the loop would have inserted them.
 * crosstabColumnar.test.ts runs both on the same tables and compares the results whole.
 */
interface CountedBlock { grid: Map<string, Map<string, Acc>>; colBase: Map<string, Acc>; rowBase: Map<string, Acc>; noAnswer: Map<string, Acc>; netGrid: Map<number, Map<string, Acc>> }
/** typed accumulators — count, Σw, Σw² — and the order keys were first touched (the order the maps get) */
interface Tally { c: Float64Array; w: Float64Array; w2: Float64Array; order: number[] }
const tally = (size: number): Tally => ({ c: new Float64Array(size), w: new Float64Array(size), w2: new Float64Array(size), order: [] });
interface Counted { colKeys: string[]; dict: string[]; K: number; colBase: Tally; noAnswer: Tally; rowBase: Tally; grid: Tally; cellOrder: number[][]; netGrid: Tally; netOrder: number[]; netCellOrder: number[][]; netKs: number[] }

/*
 * PRE-AGGREGATES (M1). The counts of a block over the whole layer (no row filter) are kept with the dataset, under
 * what decides them — the row variable, the column keys, the column variables, the nets and the base — so a second
 * table on the same banner (a tab book's next stub with the same rows, a dashboard re-drawn, the same table asked
 * again) reads them instead of scanning the responses. They live in the dataset's column store (columns.ts), with its columns.
 */
export const preAggregateStats = { hits: 0, misses: 0 };

function countTyped(layer: Dataset, rv: string, cvs: string[], colKeys: string[], keyOf: (cv: string, code: string) => string,
  colNets: { key: string; index: number; codes: Set<string> }[], rowNets: { k: number; codes: Set<string> }[], keep: ((i: number) => boolean) | null, baseMode: "answered" | "all", emptyInBase = false): Counted {
  const n = layer.cases.length;
  const K = colKeys.length;
  const colIndex = new Map(colKeys.map((k, j) => [k, j]));
  const totalIdx = colIndex.get("__total")!;
  const wts = encodedWeights(layer);
  const rCol = encodedCategorical(layer, rv);
  const cCols = cvs.map((cv) => encodedCategorical(layer, cv));
  /* per column variable: dictionary index → column index (-1 when that code is not a column of this table) */
  const toCol = cCols.map((c, k) => Int32Array.from(c.dict, (code) => colIndex.get(keyOf(cvs[k], code)) ?? -1));
  const netCols = colNets.map((nc) => ({ j: colIndex.get(nc.key) ?? -1, col: cCols[nc.index], hit: Uint8Array.from(cCols[nc.index].dict, (code) => (nc.codes.has(code) ? 1 : 0)) })).filter((x) => x.j >= 0);
  const R = rCol.dict.length;
  const T = rowNets.length;
  const rowNetHit = rowNets.map((rn) => Uint8Array.from(rCol.dict, (code) => (rn.codes.has(code) ? 1 : 0)));
  const colBase = tally(K), noAnswer = tally(K), rowBase = tally(R), grid = tally(R * K), netGrid = tally(T * K);
  const cellOrder: number[][] = Array.from({ length: R }, () => []);
  const netOrder: number[] = [];
  const netCellOrder: number[][] = rowNets.map(() => []);
  const rState = rCol.state, rOff = rCol.offsets, rVal = rCol.values;
  let cks = new Int32Array(1 + K * 4 + 64);
  const room = () => { const b = new Int32Array(cks.length * 2); b.set(cks); cks = b; };
  for (let i = 0; i < n; i++) {
    if (keep && !keep(i)) continue;
    const wt = wts[i];
    if (!(wt > 0)) continue;
    const ww = wt * wt;
    /* the columns this respondent falls in: Total first, then each code of each column variable that is a column */
    let m = 1;
    cks[0] = totalIdx;
    for (let k = 0; k < cCols.length; k++) {
      const c = cCols[k];
      if (c.state[i] === NO_ANSWER) continue;
      const map = toCol[k];
      for (let p = c.offsets[i], e = c.offsets[i + 1]; p < e; p++) { const j = map[c.values[p]]; if (j >= 0) { if (m === cks.length) room(); cks[m++] = j; } }
    }
    if (m === 1) continue;
    for (const nc of netCols) {
      if (nc.col.state[i] === NO_ANSWER) continue;
      for (let p = nc.col.offsets[i], e = nc.col.offsets[i + 1]; p < e; p++) if (nc.hit[nc.col.values[p]]) { if (m === cks.length) room(); cks[m++] = nc.j; break; }
    }
    const from = rOff[i], to = rOff[i + 1];
    /* an empty list is a multi-select shown and left with nothing ticked (engine recordEmptySelections): in the base, in no row */
    if (rState[i] === NO_ANSWER || (rState[i] === LIST && from === to && !emptyInBase)) {
      if (baseMode === "all") for (let q = 0; q < m; q++) {
        const j = cks[q];
        if (colBase.c[j] === 0) colBase.order.push(j);
        colBase.c[j]++; colBase.w[j] += wt; colBase.w2[j] += ww;
        if (noAnswer.c[j] === 0) noAnswer.order.push(j);
        noAnswer.c[j]++; noAnswer.w[j] += wt; noAnswer.w2[j] += ww;
      }
      continue;
    }
    for (let q = 0; q < m; q++) { const j = cks[q]; if (colBase.c[j] === 0) colBase.order.push(j); colBase.c[j]++; colBase.w[j] += wt; colBase.w2[j] += ww; }
    for (let p = from; p < to; p++) {
      const r = rVal[p];
      if (rowBase.c[r] === 0) rowBase.order.push(r);
      rowBase.c[r]++; rowBase.w[r] += wt; rowBase.w2[r] += ww;
      const base = r * K;
      for (let q = 0; q < m; q++) { const j = cks[q], g = base + j; if (grid.c[g] === 0) cellOrder[r].push(j); grid.c[g]++; grid.w[g] += wt; grid.w2[g] += ww; }
    }
    for (let t = 0; t < T; t++) {
      const hit = rowNetHit[t];
      let any = false;
      for (let p = from; p < to; p++) if (hit[rVal[p]]) { any = true; break; }
      if (!any) continue;
      const base = t * K;
      for (let q = 0; q < m; q++) { const j = cks[q], g = base + j; if (netGrid.c[g] === 0) { if (!netCellOrder[t].length) netOrder.push(t); netCellOrder[t].push(j); } netGrid.c[g]++; netGrid.w[g] += wt; netGrid.w2[g] += ww; }
    }
  }
  return { colKeys, dict: rCol.dict, K, colBase, noAnswer, rowBase, grid, cellOrder, netGrid, netOrder, netCellOrder, netKs: rowNets.map((x) => x.k) };
}

/** the maps a crosstab block reads, built fresh from the counts (so nothing a caller does reaches a kept pre-aggregate) */
function blockMaps(t: Counted): CountedBlock {
  const accOf = (a: Tally, idx: number): Acc => ({ count: a.c[idx], w: a.w[idx], w2: a.w2[idx], sum: 0, sumSq: 0, vals: [], ws: [] });
  return {
    colBase: new Map(t.colBase.order.map((j) => [t.colKeys[j], accOf(t.colBase, j)])),
    noAnswer: new Map(t.noAnswer.order.map((j) => [t.colKeys[j], accOf(t.noAnswer, j)])),
    rowBase: new Map(t.rowBase.order.map((r) => [t.dict[r], accOf(t.rowBase, r)])),
    /* a row enters the grid when it enters the row base: the loop set both at the same step */
    grid: new Map(t.rowBase.order.map((r) => [t.dict[r], new Map(t.cellOrder[r].map((j) => [t.colKeys[j], accOf(t.grid, r * t.K + j)]))])),
    netGrid: new Map(t.netOrder.map((x) => [t.netKs[x], new Map(t.netCellOrder[x].map((j) => [t.colKeys[j], accOf(t.netGrid, x * t.K + j)]))])),
  };
}

function countBlock(layer: Dataset, rv: string, cvs: string[], colKeys: string[], keyOf: (cv: string, code: string) => string,
  colNets: { key: string; index: number; codes: Set<string> }[], rowNets: { k: number; codes: Set<string> }[], keep: ((i: number) => boolean) | null, baseMode: "answered" | "all", emptyInBase = false): CountedBlock {
  if (keep) return blockMaps(countTyped(layer, rv, cvs, colKeys, keyOf, colNets, rowNets, keep, baseMode, emptyInBase));
  const kept = preAggregates(layer) as Map<string, Counted>;
  const key = JSON.stringify([rv, cvs, colKeys, colNets.map((x) => [x.key, x.index, [...x.codes]]), rowNets.map((x) => [x.k, [...x.codes]]), baseMode, emptyInBase, layer.weighted]);
  let t = kept.get(key);
  if (t) preAggregateStats.hits++;
  else { preAggregateStats.misses++; t = countTyped(layer, rv, cvs, colKeys, keyOf, colNets, rowNets, null, baseMode, emptyInBase); kept.set(key, t); }
  return blockMaps(t);
}

/** effective base of a weighted column: (Σw)² / Σw² — equals the count when every weight is 1 */
const effN = (a: Acc | undefined) => (!a || !a.w2 ? 0 : (a.w * a.w) / a.w2);

/**
 * ONE VARIANCE, USED BY BOTH THE TABLE AND THE TEST.
 *
 * There were two. The significance test (`zMeans`) corrected by the effective
 * base; the SD printed in the cell beside it corrected by the raw count. Same
 * data, same table, two different numbers — and the printed one disagreed with
 * the letters that were supposed to explain it.
 *
 * Both now call this. Where the raw values were retained it takes the two-pass
 * form, because the one-pass `Σx²w/W − mean²` it used to share with `zMeans`
 * loses the answer entirely on large values: on 1e10+1 … 1e10+5 the true SD is
 * 1.58 and cancellation returned 0, clamped silently by `Math.max(0, …)`.
 * Income, revenue and spend variables live in exactly that range. The moment
 * form is kept only for the aggregated accumulators built at the banner level,
 * which never carry the raw values.
 */
function accVariance(a: Acc | undefined): number | null {
  if (!a || !a.w) return null;
  const nEff = effN(a);
  if (nEff <= 1) return null;
  const mean = a.sum / a.w;
  const bessel = nEff / (nEff - 1);
  if (a.vals.length) {
    let ss = 0;
    for (let i = 0; i < a.vals.length; i++) ss += a.ws[i] * (a.vals[i] - mean) ** 2;
    return (ss / a.w) * bessel;
  }
  return Math.max(0, a.sumSq / a.w - mean * mean) * bessel;
}

/** a, b … z, aa, ab … — letters for as many columns as a banner carries */
export function columnLetter(j: number): string {
  const s = String.fromCharCode(97 + (j % 26));
  return j < 26 ? s : String.fromCharCode(97 + Math.floor(j / 26) - 1) + s;
}

/** two-sample z on weighted proportions with effective bases; null when either base is empty */
function zProportions(p1: number, n1: number, p2: number, n2: number): number | null {
  if (!n1 || !n2) return null;
  const pool = (p1 * n1 + p2 * n2) / (n1 + n2);
  const se = Math.sqrt(pool * (1 - pool) * (1 / n1 + 1 / n2));
  if (!se) return null;
  const z = (p1 - p2) / se;
  return 2 * (1 - normalCdf(Math.abs(z)));
}
/**
 * Welch t on weighted means with effective bases (platform audit 2026-11-05, calculation defect 3). This was a z
 * through `normalCdf`, which is conventional for banner tables and immaterial above an effective base of ~30 —
 * and, combined with letters printed on bases as low as 2, meant the smallest bases got the least conservative
 * test. The t with Welch–Satterthwaite degrees of freedom converges on the z as the bases grow and is honest
 * below that; `tCdf` was already in stats/distributions.ts.
 */
function zMeans(a: Acc, b: Acc): number | null {
  const na = effN(a), nb = effN(b);
  if (na < 2 || nb < 2 || !a.w || !b.w) return null;
  const ma = a.sum / a.w, mb = b.sum / b.w;
  const va = accVariance(a), vb = accVariance(b);
  if (va == null || vb == null) return null;
  const sa = va / na, sb = vb / nb;
  const se = Math.sqrt(sa + sb);
  if (!se) return null;
  const df = (sa + sb) ** 2 / ((sa * sa) / (na - 1) + (sb * sb) / (nb - 1));
  if (!Number.isFinite(df) || df < 1) return null;
  return tTestP((ma - mb) / se, df);
}

interface ColumnDef { key: string; label: string; code: string; variable: string; group: string; letter: string; /** the letter family when it is not the variable (nested columns: one per outer category) */ family?: string }

const NEST_SEP = "\u203a";
/**
 * NESTED COLUMN BANNERS (audit 2026-11-17, P2-05). The column variables are crossed into one derived column
 * variable whose categories are every combination (Male · North, Male · South, Female · North …), so every count,
 * base, mean and test below is the ordinary single-variable machinery — nothing is computed twice. A multi-select at
 * any level puts a respondent in each combination they belong to. Combinations nobody can fall into are kept (an
 * empty column is information), and the outer category labels become the header groups.
 */
function nestColumns(ds: Dataset, cvs: string[]): { ds: Dataset; name: string; outer: Map<string, { group: string; family: string }> } {
  const name = cvs.join(NEST_SEP);
  const levels = cvs.map((cv) => categoriesOf(ds, cv));
  let combos: { code: string; labels: string[] }[] = [{ code: "", labels: [] }];
  for (const cats of levels) combos = combos.flatMap((c) => cats.map((k) => ({ code: c.code ? `${c.code}.${k.code}` : k.code, labels: [...c.labels, k.label] })));
  const outer = new Map<string, { group: string; family: string }>();
  for (const c of combos) {
    const parts = c.code.split(".");
    outer.set(c.code, { group: c.labels.slice(0, -1).join(` ${NEST_SEP} `), family: `${name}#${parts.slice(0, -1).join(".")}` });
  }
  const label = cvs.map((cv) => labelOf(ds, cv)).join(` ${NEST_SEP} `);
  const meta: VariableMeta = { name, label, role: "categorical", categories: combos.map((c) => ({ code: c.code, label: c.labels[c.labels.length - 1] })), derived: true, hidden: false };
  const cols = cvs.map((cv) => categoricalColumn(ds, cv));
  const cases = ds.cases.map((x, i) => {
    let codes: string[] = [""];
    for (const col of cols) {
      const v = col[i];
      if (v == null || (Array.isArray(v) && !v.length)) { codes = []; break; }
      const vs = Array.isArray(v) ? v : [v];
      codes = codes.flatMap((c) => vs.map((k) => (c ? `${c}.${k}` : k)));
    }
    return { ...x, vars: { ...x.vars, [name]: codes.length === 0 ? null : codes.length === 1 ? codes[0] : codes } };
  });
  const byName = new Map(ds.byName); byName.set(name, meta);
  return { ds: { ...ds, cases, byName, variables: [...ds.variables, meta] }, name, outer };
}

interface CrosstabNet { variable: string; label: string; codes: string[] }

/** the nets that can be computed: a known categorical variable, at least two of its real codes, a label */
function cleanNets(raw: unknown, ds: Dataset, warnings: string[]): CrosstabNet[] {
  if (!Array.isArray(raw)) return [];
  const out: CrosstabNet[] = [];
  for (const x of raw.slice(0, 50)) {
    const n = x as Partial<CrosstabNet>;
    if (!n || typeof n.variable !== "string" || !Array.isArray(n.codes)) continue;
    const meta = ds.byName.get(n.variable);
    if (!meta) { warnings.push(`Net “${n.label ?? "?"}” names ${n.variable}, which is not in this survey's dictionary.`); continue; }
    const known = new Set(categoriesOf(ds, n.variable).map((c) => c.code));
    const codes = [...new Set(n.codes.map(String))].filter((c) => known.has(c));
    if (codes.length < 2) { warnings.push(`Net “${n.label ?? "?"}” needs at least two of ${labelOf(ds, n.variable)}'s categories; it is not shown.`); continue; }
    const label = typeof n.label === "string" && n.label.trim() ? n.label.trim().slice(0, 80) : categoriesOf(ds, n.variable).filter((c) => codes.includes(c.code)).map((c) => c.label).join(" + ");
    out.push({ variable: n.variable, label, codes });
  }
  return out;
}

/** the kernel can be switched off — for the equivalence test, which runs every table both ways */
export const COLUMNAR = { on: true };
/** "every case of the layer" — the one filter whose counts are kept as pre-aggregates */
const KEEP_ALL = (_i: number) => true;

export function crosstab(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  /* one row per item (a loop's brands, a grid's statements) instead of one block per variable — itemTable.ts */
  if ((opt(def, "layout", "separate") as string) === "items") return itemTable(def, ds, totalCases);
  const rowVars = def.rows?.length ? def.rows : def.variables.slice(0, 1);
  let colVars = def.columns?.length ? def.columns : def.variables.slice(1, 2);
  const colVarsAsked = colVars;
  const layerVar = def.layers?.[0];
  /* nested columns: crossed into one derived variable before anything is counted (see nestColumns) */
  let nested: ReturnType<typeof nestColumns> | null = null;
  const nestWarnings: string[] = [];
  if ((opt(def, "nestCols", false) as boolean) && colVars.length >= 2) {
    const usable = colVars.filter((cv) => ds.byName.get(cv));
    if (colVars.length > 3) nestWarnings.push(`Nested columns go three levels deep; ${colVars.slice(3).map((cv) => labelOf(ds, cv)).join(", ")} ${colVars.length - 3 === 1 ? "was" : "were"} left out.`);
    const levels = usable.slice(0, 3);
    const width = levels.reduce((n, cv) => n * Math.max(1, categoriesOf(ds, cv).length), 1);
    if (levels.length >= 2 && width <= 120) { nested = nestColumns(ds, levels); ds = nested.ds; colVars = [nested.name]; }
    else if (levels.length >= 2) nestWarnings.push(`Nesting these columns would make ${width} columns; the limit is 120, so they are shown side by side instead.`);
  }
  const measure = def.measure ?? "pct_col";
  const alpha = opt(def, "alpha", 0.05) as number;
  const showSig = opt(def, "significance", true) as boolean;
  /** letters are adjusted for the number of column pairs compared in a row (Holm by default); "none" restores raw pairwise tests */
  const correction = opt(def, "correction", "holm") as CorrectionMethod | "none";
  const correctionWords = correction === "none" ? "" : `, ${CORRECTION_WORDS[correction]}-adjusted for the columns compared in each row`;
  const sigVsTotal = opt(def, "sigVsTotal", false) as boolean;
  const layout = opt(def, "layout", "separate") as "separate" | "banner";
  const stackRows = layout === "banner" && (opt(def, "stackRows", false) as boolean);
  const nestRows = (opt(def, "nestRows", false) as boolean) && rowVars.length >= 2;
  const baseMode = opt(def, "base", "answered") as "answered" | "all";
  /*
   * THE BASE OF A MULTI-SELECT (2026-12-11; platform audit STAT-1). "shown" (the default) counts everyone the question
   * was put to, including those who ticked nothing — the usual tab-specification base. "answered" is the earlier
   * rule: only those who ticked something. The record of "shown, nothing ticked" is an empty list in the answers,
   * which the interview writes when the page is left; a response collected before that has no such record, so for
   * it the two bases are the same.
   */
  const multiBase = opt(def, "multiBase", "shown") as "shown" | "answered";
  const emptyInBase = multiBase !== "answered";
  const minBase = Math.max(0, Number(opt(def, "minBase", 0)) || 0);
  /*
   * THE BASE BELOW WHICH NO LETTER IS PRINTED (platform audit 2026-11-05, calculation defect 2). `minBase`
   * suppresses whole columns and defaults to 0, so a banner column of three respondents used to carry a
   * significance letter a reader would take for a finding; MIN_BASE only drove a caption. Letters and the
   * "+ / −" marks are now withheld for a column whose EFFECTIVE base is below `sigMinBase` (default MIN_BASE,
   * 30). The column's figures still print — the data are the data — and the footnote says why it is unlettered.
   * `sigMinBase: 0` restores the old behaviour for a researcher who wants letters at any base.
   */
  const sigMinBase = Math.max(0, Number(opt(def, "sigMinBase", MIN_BASE)) || 0);
  /** the columns of a block too thin to test, merged with the suppressed ones for the letter functions */
  const untestable = (colBase: Map<string, Acc>, suppressed: Set<string>): Set<string> => {
    if (!sigMinBase) return suppressed;
    const out = new Set(suppressed);
    for (const [key, a] of colBase) if (key !== "__total" && effN(a) < sigMinBase) out.add(key);
    return out;
  };
  let unlettered = 0;
  const sortRows = opt(def, "sortRows", "none") as "none" | "desc" | "asc";
  const hideEmpty = opt(def, "hideEmptyRows", false) as boolean;
  const summaryRows = (opt(def, "summaryRows", []) as string[]).filter(Boolean);
  const autoNps = opt(def, "autoNps", true) as boolean;
  const totalRow = opt(def, "totalRow", false) as boolean;
  const decimals = Math.min(4, Math.max(0, Number(opt(def, "decimals", 1)) || 0));
  const warnings: string[] = [...nestWarnings];
  const nets = cleanNets(opt(def, "nets", []), ds, warnings);
  /** columns under the minimum base, across every table — reported ONCE, not once per column */
  const lowCols = new Map<string, { label: string; group: string; n: number }>();
  const tables: ResultTable[] = [];
  const tests: TestResult[] = [];
  const insights: string[] = [];
  let chart: ChartData = {};

  if (!rowVars.length || !colVars.length) {
    return makeResult(def, ds, { tables, chart, warnings: ["A crosstab needs at least one row variable and one column variable."], recommendedCharts: ["table"], totalCases });
  }
  for (const v of [...rowVars, ...colVars, ...(layerVar ? [layerVar] : [])]) if (!ds.byName.get(v)) warnings.push(`Variable ${v} is not in this survey's dictionary.`);
  /* S-8: a mean of unordered categories is a number with no meaning (REGION "averages" 1.97) — refuse it, and say what to do */
  if (measure === "mean") {
    const nominal = rowVars.filter((v) => ds.byName.get(v) && !isOrdered(ds, v) && ds.byName.get(v)?.role !== "multi");
    if (nominal.length) return refused(def, ds, totalCases, `A mean needs a numeric or scale variable, and ${nominal.map((v) => `“${labelOf(ds, v)}”`).join(", ")} ${nominal.length === 1 ? "is a set of unordered categories" : "are sets of unordered categories"}. Show column % or counts instead, or choose a numeric variable. If the answers really are ordered (a rating), mark the question as a scale in the questionnaire.`, ["table"]);
  }

  const layers: { label: string; ds: Dataset }[] = layerVar
    ? categoriesOf(ds, layerVar).map((c) => ({ label: `${labelOf(ds, layerVar)}: ${c.label}`, ds: { ...ds, cases: ds.cases.filter((x) => String(x.vars[layerVar]) === c.code || (Array.isArray(x.vars[layerVar]) && (x.vars[layerVar] as unknown[]).map(String).includes(c.code))) } }))
    : [{ label: "", ds }];

  /** the column definitions of one table: Total, then each column variable's categories */
  const columnsFor = (cvs: string[]): ColumnDef[] => {
    const out: ColumnDef[] = [{ key: "__total", label: "Total", code: "__total", variable: "", group: "", letter: "" }];
    let j = 0;
    for (const cv of cvs) for (const c of categoriesOf(ds, cv)) {
      // separate tables keep the bare code as the key (what saved charts and exports read); a banner qualifies it
      const nest = nested && cv === nested.name ? nested.outer.get(c.code) : undefined;
      out.push({ key: cvs.length > 1 ? `${cv}::${c.code}` : c.code, label: c.label, code: c.code, variable: cv, group: nest ? nest.group : labelOf(ds, cv), letter: columnLetter(j++), ...(nest ? { family: nest.family } : {}) });
    }
    /* a net on a column variable is a banner column of its own (everyone in any of its categories), lettered only
       against the other nets of that variable — it overlaps its own categories, so testing it against them is invalid */
    nets.forEach((n, k) => { if (!cvs.includes(n.variable)) return; out.push({ key: `${n.variable}::net${k}`, label: `${n.label} (net)`, code: `net${k}`, variable: `${n.variable}#net`, group: labelOf(ds, n.variable), letter: columnLetter(j++) }); });
    return out;
  };

  /** one accumulation of (row variable, row filter) against a set of columns */
  interface Block {
    rv: string; label: string; level: number; groupKey?: string;
    rowsIsNumeric: boolean; meanMode: boolean;
    grid: Map<string, Map<string, Acc>>; colBase: Map<string, Acc>; rowBase: Map<string, Acc>; nums: Map<string, Acc>;
    noAnswer: Map<string, Acc>;
    /** net index → column key → the respondents who gave any of its codes */
    netGrid: Map<number, Map<string, Acc>>;
  }
  const accumulate = (layer: Dataset, rv: string, cols: ColumnDef[], cvs: string[], keep: (i: number) => boolean, level: number, label: string, groupKey?: string): Block => {
    const lw = weights(layer);
    const rMeta = ds.byName.get(rv);
    const rowsIsNumeric = rMeta?.role === "numeric" && !rMeta.categories;
    const meanMode = rowsIsNumeric || measure === "mean";
    const grid = new Map<string, Map<string, Acc>>(), colBase = new Map<string, Acc>(), rowBase = new Map<string, Acc>(), nums = new Map<string, Acc>(), noAnswer = new Map<string, Acc>(), netGrid = new Map<number, Map<string, Acc>>();
    const myNets = nets.map((n, k) => ({ k, codes: new Set(n.codes), n })).filter((x) => x.n.variable === rv);
    const keyOf = (cv: string, code: string) => (cvs.length > 1 ? `${cv}::${code}` : code);
    const known = new Set(cols.map((c) => c.key));
    const colNets = nets.map((n, k) => ({ key: `${n.variable}::net${k}`, index: cvs.indexOf(n.variable), codes: new Set(n.codes) })).filter((x) => x.index >= 0);
    /* category cells: the column store and the counting kernel (M1); a mean keeps the loop below, which also keeps each value */
    if (!meanMode && COLUMNAR.on) {
      const counted = countBlock(layer, rv, cvs, cols.map((c) => c.key), keyOf, colNets, myNets.map((x) => ({ k: x.k, codes: x.codes })), keep === KEEP_ALL ? null : keep, baseMode, emptyInBase);
      return { rv, label, level, groupKey, rowsIsNumeric, meanMode, nums, ...counted };
    }
    const rVals = categoricalColumn(layer, rv);
    const rNum = meanMode ? numericColumn(layer, rv) : null;
    const colVals = cvs.map((cv) => categoricalColumn(layer, cv));
    layer.cases.forEach((_, i) => {
      if (!keep(i)) return;
      const wt = lw?.[i] ?? 1;
      /* ONE BASE (S-13): a zero-weight respondent is not a case here, as in every other runner; and a multi-select never put to the respondent is no answer (one shown and left empty is in the base: `multiBase`) */
      if (!(wt > 0)) return;
      // the columns this respondent falls in: Total when any column variable was answered
      const cks: string[] = [];
      cvs.forEach((cv, k) => { const cc = colVals[k][i]; if (cc == null) return; for (const code of Array.isArray(cc) ? cc : [cc]) { const key = keyOf(cv, code); if (known.has(key)) cks.push(key); } });
      if (!cks.length) return;
      for (const nc of colNets) {
        const cc = colVals[nc.index][i]; if (cc == null) continue;
        if ((Array.isArray(cc) ? cc : [cc]).some((c) => nc.codes.has(String(c))) && known.has(nc.key)) cks.push(nc.key);
      }
      cks.unshift("__total");
      if (meanMode) {
        const v = rNum![i];
        if (v == null) { if (baseMode === "all") for (const ck of cks) { inc(colBase, ck, wt); inc(noAnswer, ck, wt); } return; }
        for (const ck of cks) { inc(nums, ck, wt, v); inc(colBase, ck, wt); }
        return;
      }
      const rc = rVals[i];
      if (rc == null || (Array.isArray(rc) && !rc.length && !emptyInBase)) { if (baseMode === "all") for (const ck of cks) { inc(colBase, ck, wt); inc(noAnswer, ck, wt); } return; }
      const rcs = Array.isArray(rc) ? rc : [rc];
      for (const ck of cks) inc(colBase, ck, wt);
      for (const r of rcs) {
        inc(rowBase, r, wt);
        const rowMap = grid.get(r) ?? new Map<string, Acc>();
        for (const ck of cks) inc(rowMap, ck, wt);
        grid.set(r, rowMap);
      }
      for (const n of myNets) {
        if (!rcs.some((r) => n.codes.has(String(r)))) continue;
        const m = netGrid.get(n.k) ?? new Map<string, Acc>();
        for (const ck of cks) inc(m, ck, wt);
        netGrid.set(n.k, m);
      }
    });
    return { rv, label, level, groupKey, rowsIsNumeric, meanMode, grid, colBase, rowBase, nums, noAnswer, netGrid };
  };

  const cellType = measure === "mean" ? "number" as const : measure === "count" ? "count" as const : "pct" as const;
  const sigNote = `Letters mark columns significantly lower at the ${Math.round((1 - alpha) * 100)}% level (column proportion z-test${ds.weighted ? ", weighted, effective bases" : ""}${correctionWords}).`;

  /**
   * Letters for one row: every pair of columns of one column variable is tested once, the family of p-values
   * is adjusted together, and a column gets the letter of each column it is significantly HIGHER than.
   */
  const letterMarks = (cols: ColumnDef[], suppressed: Set<string>, test: (a: ColumnDef, b: ColumnDef) => { p: number | null; aHigher: boolean } | null): Record<string, string> => {
    const out: Record<string, string> = {};
    const families = new Map<string, ColumnDef[]>();
    for (const c of cols) { if (!c.variable || suppressed.has(c.key)) continue; const fk = c.family ?? c.variable; const f = families.get(fk) ?? []; f.push(c); families.set(fk, f); }
    for (const fam of families.values()) {
      const pairs: { a: ColumnDef; b: ColumnDef; p: number | null; aHigher: boolean }[] = [];
      for (let i = 0; i < fam.length; i++) for (let j = i + 1; j < fam.length; j++) { const r = test(fam[i], fam[j]); if (r) pairs.push({ a: fam[i], b: fam[j], p: r.p, aHigher: r.aHigher }); }
      const adj = correction === "none" ? pairs.map((x) => x.p) : adjustP(pairs.map((x) => x.p), correction);
      const lower = new Map<string, Set<string>>();
      pairs.forEach((x, k) => { const p = adj[k]; if (p == null || !(p < alpha)) return; const hi = x.aHigher ? x.a : x.b, lo = x.aHigher ? x.b : x.a; const set = lower.get(hi.key) ?? new Set<string>(); set.add(lo.key); lower.set(hi.key, set); });
      for (const c of fam) out[c.key] = fam.filter((o) => lower.get(c.key)?.has(o.key)).map((o) => o.letter).join("");
    }
    return out;
  };
  /** turn one block into table rows */
  const emitRows = (b: Block, cols: ColumnDef[], out: Record<string, unknown>[], suppressed: Set<string>) => {
    const rCats = categoriesOf(ds, b.rv);
    const tot = b.colBase.get("__total")?.w ?? 0;
    const val = (v: number | null) => (v == null ? null : cellType === "pct" ? pct(v, decimals) : round(v, decimals));
    const testable = untestable(b.colBase, suppressed);
    unlettered += Math.max(0, testable.size - suppressed.size);
    const letters = (prop: (ck: string) => { p: number; n: number } | null) => letterMarks(cols, testable, (a, o) => {
      const x = prop(a.key), y = prop(o.key); if (!x || !y) return null;
      return { p: zProportions(x.p, x.n, y.p, y.n), aHigher: x.p > y.p };
    });
    const vsTotal = (prop: (ck: string) => { p: number; n: number } | null) => {
      const out: Record<string, string> = {};
      const t = prop("__total"); if (!t) return out;
      /* each column is tested against the rest of the sample; the columns of one column variable are a family, so their p-values are adjusted together, as the letters are */
      const families = new Map<string, { key: string; p: number | null; higher: boolean }[]>();
      for (const c of cols) {
        if (!c.variable || testable.has(c.key)) continue;
        const me = prop(c.key); if (!me || t.n <= me.n) continue;
        // the column against its complement, so a large column is not tested against itself
        const rest = { p: (t.p * t.n - me.p * me.n) / (t.n - me.n), n: t.n - me.n };
        const fk = c.family ?? c.variable;
        const f = families.get(fk) ?? []; f.push({ key: c.key, p: zProportions(me.p, me.n, rest.p, rest.n), higher: me.p > rest.p }); families.set(fk, f);
      }
      for (const f of families.values()) {
        const adj = correction === "none" ? f.map((x) => x.p) : adjustP(f.map((x) => x.p), correction);
        f.forEach((x, k) => { const p = adj[k]; if (p != null && p < alpha) out[x.key] = x.higher ? "+" : "−"; });
      }
      return out;
    };
    const mark = (row: Record<string, unknown>, kind: CrosstabRowKind) => { row.__kind = kind; row.__level = b.level; if (b.groupKey) row.__group = b.groupKey; return row; };

    if (b.meanMode) {
      const meanRow = mark({ row: b.rowsIsNumeric ? "Mean" : `Mean (${b.label})`, __format: "number" }, "summary");
      const sdRow = mark({ row: "Std. deviation", __format: "number" }, "summary");
      const nRow = mark({ row: "n", __format: "count" }, "summary");
      const sig = showSig ? letterMarks(cols, testable, (x, y) => { const m1 = b.nums.get(x.key), m2 = b.nums.get(y.key); if (!m1 || !m2 || !m1.w || !m2.w) return null; return { p: zMeans(m1, m2), aHigher: m1.sum / m1.w > m2.sum / m2.w }; }) : {};
      for (const c of cols) {
        const s = b.nums.get(c.key);
        if (suppressed.has(c.key)) { meanRow[c.key] = null; sdRow[c.key] = null; nRow[c.key] = s?.count ?? 0; continue; }
        const m = s && s.w ? s.sum / s.w : null;
        const variance = accVariance(s);
        meanRow[c.key] = round(m, Math.max(decimals, 2)); sdRow[c.key] = round(variance == null ? null : Math.sqrt(variance), Math.max(decimals, 2)); nRow[c.key] = s?.count ?? 0;
        meanRow[`${c.key}__n`] = s?.count ?? 0;
        if (sig[c.key]) meanRow[`${c.key}__sig`] = sig[c.key];
      }
      out.push(meanRow, sdRow, nRow);
      if (baseMode === "all" && b.noAnswer.size) { const na = mark({ row: "No answer", __format: "count" }, "noanswer"); for (const c of cols) na[c.key] = b.noAnswer.get(c.key)?.count ?? 0; out.push(na); }
      return;
    }

    const prop = (rk: string) => (ck: string) => { const base = b.colBase.get(ck); if (!base || !base.w) return null; return { p: (b.grid.get(rk)?.get(ck)?.w ?? 0) / base.w, n: effN(base) }; };
    let keys = rCats.map((c) => c.code);
    if (hideEmpty) keys = keys.filter((rk) => (b.grid.get(rk)?.get("__total")?.count ?? 0) > 0);
    if (sortRows !== "none") keys = [...keys].sort((x, y) => { const a = b.grid.get(x)?.get("__total")?.w ?? 0, c = b.grid.get(y)?.get("__total")?.w ?? 0; return sortRows === "desc" ? c - a : a - c; });
    for (const rk of keys) {
      const label = rCats.find((c) => c.code === rk)?.label ?? rk;
      const row = mark({ row: label, __code: rk }, "category");
      const rowMap = b.grid.get(rk) ?? new Map<string, Acc>();
      const sig = showSig ? letters(prop(rk)) : {};
      const vs = sigVsTotal ? vsTotal(prop(rk)) : {};
      for (const c of cols) {
        const cell = rowMap.get(c.key) ?? acc();
        const base = b.colBase.get(c.key) ?? acc();
        let v: number | null;
        if (suppressed.has(c.key)) v = null;
        else if (measure === "count") v = round(cell.w, ds.weighted ? 1 : 0);
        else if (measure === "pct_row") v = b.rowBase.get(rk)?.w ? (cell.w / b.rowBase.get(rk)!.w) * 100 : null;
        else if (measure === "pct_total") v = tot ? (cell.w / tot) * 100 : null;
        else v = base.w ? (cell.w / base.w) * 100 : null;
        row[c.key] = measure === "count" ? v : val(v);
        row[`${c.key}__n`] = cell.count;
        if (sig[c.key]) row[`${c.key}__sig`] = sig[c.key];
        if (vs[c.key]) row[`${c.key}__vs`] = vs[c.key];
      }
      out.push(row);
    }
    /* the researcher's nets: one row each, under the categories, from respondents counted once */
    nets.forEach((n, k) => {
      if (n.variable !== b.rv) return;
      const m = b.netGrid.get(k) ?? new Map<string, Acc>();
      const np = (ck: string) => { const base = b.colBase.get(ck); if (!base || !base.w) return null; return { p: (m.get(ck)?.w ?? 0) / base.w, n: effN(base) }; };
      const row = mark({ row: `${n.label} (net)`, __net: true, __codes: n.codes.join(",") }, "summary");
      const sig = showSig ? letters(np) : {};
      const vs = sigVsTotal ? vsTotal(np) : {};
      const rowTot = m.get("__total")?.w ?? 0;
      for (const c of cols) {
        const cell = m.get(c.key) ?? acc();
        const base = b.colBase.get(c.key) ?? acc();
        let v: number | null;
        if (suppressed.has(c.key)) v = null;
        else if (measure === "count") v = round(cell.w, ds.weighted ? 1 : 0);
        else if (measure === "pct_row") v = rowTot ? (cell.w / rowTot) * 100 : null;
        else if (measure === "pct_total") v = tot ? (cell.w / tot) * 100 : null;
        else v = base.w ? (cell.w / base.w) * 100 : null;
        row[c.key] = measure === "count" ? v : val(v);
        row[`${c.key}__n`] = cell.count;
        if (sig[c.key]) row[`${c.key}__sig`] = sig[c.key];
        if (vs[c.key]) row[`${c.key}__vs`] = vs[c.key];
      }
      out.push(row);
    });
    if (baseMode === "all" && b.noAnswer.size) {
      const na = mark({ row: "No answer" }, "noanswer");
      for (const c of cols) { const cell = b.noAnswer.get(c.key) ?? acc(); const base = b.colBase.get(c.key) ?? acc(); na[c.key] = suppressed.has(c.key) ? null : measure === "count" ? round(cell.w, ds.weighted ? 1 : 0) : measure === "pct_row" ? (cell.w ? 100 : 0) : measure === "pct_total" ? val(tot ? (cell.w / tot) * 100 : 0) : val(base.w ? (cell.w / base.w) * 100 : 0); na[`${c.key}__n`] = cell.count; }
      out.push(na);
    }
    const isMulti = ds.byName.get(b.rv)?.role === "multi";
    if (totalRow && !isMulti && measure !== "pct_row") {
      const t = mark({ row: "Total" }, "total");
      for (const c of cols) { if (suppressed.has(c.key)) { t[c.key] = null; continue; } let s = 0; for (const r of out) if (r.__kind === "category" || r.__kind === "noanswer") if (r.__level === b.level && (r.__group ?? "") === (b.groupKey ?? "") && typeof r[c.key] === "number") s += r[c.key] as number; t[c.key] = measure === "count" ? round(s, ds.weighted ? 1 : 0) : val(s); }
      out.push(t);
    }
    // summary rows for a numerically coded frame — mean, boxes, net
    const numericCodes = rCats.map((c) => Number(c.code));
    /*
     * NPS (2026-11-16). A 0–10 recommendation scale is read as three groups and one score: Promoters (9–10),
     * Passives (7–8), Detractors (0–6) and NPS = % promoters − % detractors, per column. The rows are added when
     * the researcher asks for them (`summaryRows` has "nps") and, unless `autoNps` is false, automatically for a
     * question programmed as NPS — so the score is in the table without being calculated by hand afterwards.
     */
    const npsFrame = npsCapable(ds.byName.get(b.rv), rCats.map((c) => c.code));
    const npsAsked = summaryRows.includes("nps");
    const wantNps = npsFrame && (npsAsked || (autoNps && ds.byName.get(b.rv)?.nps === true));
    if (npsAsked && !npsFrame) {
      const w = `NPS rows are not shown for “${labelOf(ds, b.rv)}”: NPS needs a 0–10 scale.`;
      if (!warnings.includes(w)) warnings.push(w);
    }
    const blockSummary = [...summaryRows.filter((x) => x !== "nps"), ...(wantNps ? ["nps"] : [])];
    if (blockSummary.length && !isOrdered(ds, b.rv) && ds.byName.get(b.rv)?.role !== "multi") {
      const w = `Summary rows (${blockSummary.join(", ")}) are not shown for “${labelOf(ds, b.rv)}”: its categories are not ordered, so a mean or a top box would mean nothing.`;
      if (!warnings.includes(w)) warnings.push(w);
    } else if (blockSummary.length && rCats.length >= 2 && numericCodes.every((n) => Number.isFinite(n))) {
      const ordered = [...rCats].map((c) => Number(c.code)).sort((a, b2) => a - b2);
      const topK = (k: number) => new Set(ordered.slice(-k).map(String)), botK = (k: number) => new Set(ordered.slice(0, k).map(String));
      const boxProp = (codes: Set<string>) => (ck: string) => { const base = b.colBase.get(ck); if (!base || !base.w) return null; let w = 0; for (const code of codes) w += b.grid.get(code)?.get(ck)?.w ?? 0; return { p: w / base.w, n: effN(base) }; };
      const boxRow = (name: string, codes: Set<string>, kind: CrosstabRowKind = "summary") => {
        const row = mark({ row: name, __format: "pct" }, kind);
        const pf = boxProp(codes);
        const sig = showSig ? letters(pf) : {};
        const vs = sigVsTotal ? vsTotal(pf) : {};
        for (const c of cols) { const p = pf(c.key); row[c.key] = suppressed.has(c.key) || !p ? null : pct(p.p * 100, decimals); let n = 0; for (const code of codes) n += b.grid.get(code)?.get(c.key)?.count ?? 0; row[`${c.key}__n`] = n; if (sig[c.key]) row[`${c.key}__sig`] = sig[c.key]; if (vs[c.key]) row[`${c.key}__vs`] = vs[c.key]; }
        return row;
      };
      const labelFor = (codes: Set<string>) => rCats.filter((c) => codes.has(c.code)).map((c) => c.label).join(" + ");
      const boxes: Record<string, Record<string, unknown>> = {};
      for (const s of blockSummary) {
        if (s === "nps") {
          const g = NPS_GROUPS;
          const pro = boxRow("Promoters (9–10)", new Set(g.promoters)), pas = boxRow("Passives (7–8)", new Set(g.passives)), det = boxRow("Detractors (0–6)", new Set(g.detractors));
          out.push(pro, pas, det);
          const row = mark({ row: "NPS (promoters − detractors)", __format: "number", __nps: true }, "summary");
          /* from the unrounded shares, so the score is not off by a rounding step from the two rows above it */
          const pp = boxProp(new Set(g.promoters)), dp = boxProp(new Set(g.detractors));
          for (const c of cols) { const p = pp(c.key), d = dp(c.key); row[c.key] = suppressed.has(c.key) || !p || !d ? null : round((p.p - d.p) * 100, decimals); row[`${c.key}__n`] = b.colBase.get(c.key)?.count ?? 0; }
          out.push(row);
        } else if (s === "top1") out.push(boxes.top1 = boxRow(`Top box (${labelFor(topK(1))})`, topK(1)));
        else if (s === "top2") out.push(boxes.top2 = boxRow(`Top 2 box (${labelFor(topK(2))})`, topK(2)));
        else if (s === "bottom1") out.push(boxes.bottom1 = boxRow(`Bottom box (${labelFor(botK(1))})`, botK(1)));
        else if (s === "bottom2") out.push(boxes.bottom2 = boxRow(`Bottom 2 box (${labelFor(botK(2))})`, botK(2)));
        else if (s === "net") {
          const t2 = boxes.top2 ?? boxRow("", topK(2)), b2 = boxes.bottom2 ?? boxRow("", botK(2));
          const row = mark({ row: "Net (top 2 − bottom 2)", __format: "number" }, "summary");
          for (const c of cols) row[c.key] = t2[c.key] == null || b2[c.key] == null ? null : round((t2[c.key] as number) - (b2[c.key] as number), decimals);
          out.push(row);
        } else if (s === "mean") {
          const row = mark({ row: "Mean", __format: "number" }, "summary");
          const moments = new Map<string, Acc>();
          for (const c of cols) { const a = acc(); for (const rc of rCats) { const cell = b.grid.get(rc.code)?.get(c.key); if (!cell) continue; const v = Number(rc.code); a.count += cell.count; a.w += cell.w; a.w2 += cell.w2; a.sum += v * cell.w; a.sumSq += v * v * cell.w; } moments.set(c.key, a); }
          const momentSig = showSig ? letterMarks(cols, testable, (x, y) => { const m1 = moments.get(x.key)!, m2 = moments.get(y.key)!; if (!m1.w || !m2.w) return null; return { p: zMeans(m1, m2), aHigher: m1.sum / m1.w > m2.sum / m2.w }; }) : {};
          for (const c of cols) {
            const a = moments.get(c.key)!;
            row[c.key] = suppressed.has(c.key) || !a.w ? null : round(a.sum / a.w, Math.max(decimals, 2));
            row[`${c.key}__n`] = a.count;
            if (momentSig[c.key]) row[`${c.key}__sig`] = momentSig[c.key];
          }
          out.push(row);
        }
      }
    }
  };

  /**
   * The chart follows the first row × first column pair of the first layer, in
   * the measure the table is in (C-6: a table of row percentages was drawn from
   * column percentages) and without the columns the table suppresses for a
   * small base (C-13: the table showed a dash, the chart drew the bar).
   */
  const chartFrom = (b: Block, cols: ColumnDef[], cv: string, suppressed: ReadonlySet<string> = new Set()) => {
    if (chart.categories?.length) return;
    const all = cols.filter((c) => c.variable === cv);
    const cc = all.filter((c) => !suppressed.has(c.key));
    const dropped = all.length - cc.length;
    if (dropped) warnings.push(`${dropped} column${dropped === 1 ? "" : "s"} with fewer than ${minBase} respondents ${dropped === 1 ? "is" : "are"} left out of the chart, as in the table.`);
    if (!cc.length) return;
    if (b.meanMode) { chart = { categories: cc.map((c) => c.label), series: [{ name: `Mean ${labelOf(ds, b.rv)}`, values: cc.map((c) => { const s = b.nums.get(c.key); return s && s.w ? round(s.sum / s.w) : null; }) }] }; return; }
    const rCats = categoriesOf(ds, b.rv);
    const tot = b.colBase.get("__total")?.w ?? 0;
    const cellOf = (rk: string, ck: string) => b.grid.get(rk)?.get(ck)?.w ?? 0;
    const p = (rk: string, ck: string): number | null => {
      if (measure === "count") return round(cellOf(rk, ck), ds.weighted ? 1 : 0);
      if (measure === "pct_row") { const rb = b.rowBase.get(rk)?.w ?? 0; return rb ? pct((cellOf(rk, ck) / rb) * 100) : null; }
      if (measure === "pct_total") return tot ? pct((cellOf(rk, ck) / tot) * 100) : null;
      const base = b.colBase.get(ck)?.w ?? 0;
      return pct(base ? (cellOf(rk, ck) / base) * 100 : 0);
    };
    chart = {
      categories: rCats.map((c) => c.label),
      series: cc.map((c) => ({ name: c.label, values: rCats.map((r) => p(r.code, c.key)) })),
      matrix: { rows: rCats.map((c) => c.label), columns: cc.map((c) => c.label), values: rCats.map((r) => cc.map((c) => p(r.code, c.key))) },
      valueFormat: measure === "count" ? "number" : "pct",
    };
  };

  /** tests and insights for one row variable against one column variable */
  const testsFor = (b: Block, cols: ColumnDef[], cv: string) => {
    const cc = cols.filter((c) => c.variable === cv);
    const rCats = categoriesOf(ds, b.rv);
    if (b.meanMode) {
      const groups = cc.map((c) => ({ label: c.label, values: b.nums.get(c.key)?.vals ?? [] })).filter((g) => g.values.length > 1);
      if (groups.length >= 2) { const an = oneWayAnova(groups); tests.push({ ...an, note: `${labelOf(ds, b.rv)} by ${labelOf(ds, cv)}${ds.weighted ? " (unweighted)" : ""}`, detail: { ...(an.detail ?? {}), rowVariable: b.rv, columnVariable: cv } }); }
      return;
    }
    // chi-square over the raw counts — single-response rows and columns, and no empty rows or columns
    const rowKeys = rCats.map((c) => c.code);
    const liveCols = cc.filter((c) => (b.colBase.get(c.key)?.count ?? 0) > 0);
    const table = rowKeys.map((rk) => liveCols.map((c) => b.grid.get(rk)?.get(c.key)?.count ?? 0)).filter((r) => r.some((x) => x));
    if (table.length >= 2 && liveCols.length >= 2 && ds.byName.get(b.rv)?.role !== "multi" && ds.byName.get(cv)?.role !== "multi") {
      const cs = chiSquare(table);
      tests.push({ ...cs, note: `${labelOf(ds, b.rv)} × ${labelOf(ds, cv)}${ds.weighted ? " (unweighted counts)" : ""}`, detail: { ...(cs.detail ?? {}), rowVariable: b.rv, columnVariable: cv } });
      const approx = (cs.detail as { assumptionMet?: boolean; pMethod?: string } | undefined)?.assumptionMet === false && (cs.detail as { pMethod?: string }).pMethod !== "fisher_exact";
      if (cs.p != null) insights.push(`${labelOf(ds, b.rv)} ${approx && cs.p < alpha ? "may differ (the chi-square is approximate: too few expected in some cells)" : cs.p < alpha ? "differs significantly" : "does not differ significantly"} by ${labelOf(ds, cv)} (χ² = ${fmtNum(cs.statistic, 2)}, p ${cs.p < 0.001 ? "< .001" : "= " + cs.p.toFixed(3)}${cs.effectSize?.value != null ? `, Cramér's V = ${cs.effectSize.value.toFixed(2)}` : ""}).`);
    }
    /*
     * The biggest gap to the total — but only a gap that is real (S-13/I-2). It used to be the largest difference over
     * every cell, however thin the base and whatever the p: with 40 cells one of them is always "largest". Now each
     * candidate column needs at least MIN_BASE respondents, is tested against the rest of the sample, and the family of
     * tests (every cell considered) is adjusted for the correction the table uses; only a significant gap of five points
     * or more is reported.
     */
    const totW = b.colBase.get("__total")?.w ?? 0;
    const tot = b.colBase.get("__total");
    type Cand = { row: string; col: string; diff: number; total: number; p: number | null };
    const cands: Cand[] = [];
    if (tot && totW) for (const rk of rowKeys) for (const c of cc) {
      const base = b.colBase.get(c.key); if (!base || base.count < MIN_BASE || !base.w) continue;
      const pc = (b.grid.get(rk)?.get(c.key)?.w ?? 0) / base.w, pt = (b.grid.get(rk)?.get("__total")?.w ?? 0) / totW;
      const nMe = effN(base), nAll = effN(tot);
      if (nAll <= nMe) continue;
      const rest = { p: (pt * nAll - pc * nMe) / (nAll - nMe), n: nAll - nMe };
      cands.push({ row: rCats.find((x) => x.code === rk)?.label ?? rk, col: c.label, diff: (pc - pt) * 100, total: pt * 100, p: zProportions(pc, nMe, rest.p, rest.n) });
    }
    if (cands.length) {
      const adj = correction === "none" ? cands.map((x) => x.p) : adjustP(cands.map((x) => x.p), correction);
      const real = cands.filter((x, i) => adj[i] != null && (adj[i] as number) < alpha && Math.abs(x.diff) >= 5);
      const best = real.sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff))[0];
      if (best) insights.push(`Largest gap: “${best.row}” is ${fmtNum(Math.abs(best.diff), 1)} points ${best.diff > 0 ? "higher" : "lower"} among ${best.col} (${fmtPct(best.total + best.diff, 1)} vs ${fmtPct(best.total, 1)} overall${correction === "none" ? "" : `; significant after ${CORRECTION_WORDS[correction]} adjustment`}).`);
    }
  };

  /** build one table for a set of row variables against a set of column variables in one layer */
  const buildTable = (layer: { label: string; ds: Dataset }, rvs: string[], cvs: string[]) => {
    const cols = columnsFor(cvs);
    const out: Record<string, unknown>[] = [];
    const blocks: Block[] = [];
    const all = KEEP_ALL;
    const emit = (rv: string, level: number, label: string, keep: (i: number) => boolean, groupKey?: string) => {
      const b = accumulate(layer.ds, rv, cols, cvs, keep, level, label, groupKey);
      blocks.push(b);
      return b;
    };
    // suppression is decided on the whole table's column bases (the top-level block)
    const top = accumulate(layer.ds, rvs[0], cols, cvs, all, 0, labelOf(ds, rvs[0]));
    const suppressed = new Set<string>();
    if (minBase > 0) for (const c of cols) if (c.variable && (top.colBase.get(c.key)?.count ?? 0) < minBase) suppressed.add(c.key);

    if (nestRows) {
      const [outer, inner] = rvs;
      const oVals = categoricalColumn(layer.ds, outer);
      blocks.push(top);
      for (const oc of categoriesOf(ds, outer)) {
        const keep = (i: number) => { const v = oVals[i]; return v != null && (Array.isArray(v) ? v.map(String).includes(oc.code) : String(v) === oc.code); };
        const groupKey = `${outer}:${oc.code}`;
        const head: Record<string, unknown> = { row: `${labelOf(ds, outer)}: ${oc.label}`, __kind: "group", __level: 0, __key: groupKey, __format: "count" };
        const b = emit(inner, 1, labelOf(ds, inner), keep, groupKey);
        for (const c of cols) head[c.key] = b.colBase.get(c.key)?.count ?? 0;
        out.push(head);
        emitRows(b, cols, out, suppressed);
      }
    } else if (stackRows && rvs.length > 1) {
      for (const rv of rvs) {
        const b = rv === rvs[0] ? (blocks.push(top), top) : emit(rv, 0, labelOf(ds, rv), all);
        out.push({ row: labelOf(ds, rv), __kind: "section", __level: 0, __key: `section:${rv}` });
        emitRows(b, cols, out, suppressed);
      }
    } else {
      blocks.push(top);
      emitRows(top, cols, out, suppressed);
    }

    const baseRow: Record<string, unknown> = { row: "Base (n)", __format: "count", __kind: "base", __level: 0 };
    for (const c of cols) baseRow[c.key] = top.colBase.get(c.key)?.count ?? 0;
    out.push(baseRow);
    if (ds.weighted) { const wb: Record<string, unknown> = { row: "Weighted base", __format: "number", __kind: "base", __level: 0 }; for (const c of cols) wb[c.key] = round(top.colBase.get(c.key)?.w, 1); out.push(wb); }

    const columns: ResultColumn[] = [
      { key: "row", label: rvs.length > 1 ? "" : labelOf(ds, rvs[0]) },
      ...cols.map((c) => ({ key: c.key, label: `${c.label}${showSig && c.variable ? ` (${c.letter})` : ""}${suppressed.has(c.key) ? " *" : ""}`, type: cellType, decimals: cellType === "number" ? Math.max(decimals, 2) : decimals, ...(c.group && (cvs.length > 1 || c.family) ? { group: c.group } : {}), ...(c.letter ? { letter: c.letter } : {}), ...(suppressed.has(c.key) ? { suppressed: true } : {}) })),
    ];
    const colBases: Record<string, number> = {}; for (const c of cols) colBases[c.key] = top.colBase.get(c.key)?.count ?? 0;
    /* a banner run of many questions is named by their number, not by a paragraph of labels */
    const rowsTitle = !nestRows && rvs.length > 4 ? `${rvs.length} questions` : rvs.map((rv) => labelOf(ds, rv)).join(nestRows ? " › " : ", ");
    const title = `${rowsTitle} × ${cvs.map((cv) => labelOf(ds, cv)).join(", ")}${layer.label ? ` — ${layer.label}` : ""}`;
    const notes = [
      measure === "pct_col" ? "Column percentages." : measure === "pct_row" ? "Row percentages." : measure === "pct_total" ? "Percent of total." : measure === "mean" ? "Column means." : ds.weighted ? "Weighted counts." : "Counts.",
      ...(baseMode === "all" ? ["Based on everyone in the column; “No answer” counts the respondents who did not answer the row question."] : []),
      ...((): string[] => {
        const multi = rvs.filter((rv) => ds.byName.get(rv)?.role === "multi");
        const none = multi.reduce((t, rv) => t + categoricalColumn(layer.ds, rv).filter((x) => Array.isArray(x) && !x.length).length, 0);
        if (!none) return [];
        const who = `${none} respondent${none === 1 ? "" : "s"}`;
        return [emptyInBase ? `Base: everyone shown the question, including ${who} who ticked nothing.` : `Base: respondents who ticked at least one answer; ${who} shown the question who ticked nothing ${none === 1 ? "is" : "are"} left out.`];
      })(),
      ...(showSig ? [top.meanMode ? `Letters mark columns with a significantly lower mean at the ${Math.round((1 - alpha) * 100)}% level (Welch t${ds.weighted ? ", weighted, effective bases" : ""}${correctionWords}).` : sigNote] : []),
      ...(showSig && nested ? ["Nested columns: letters compare the columns under the same outer category."] : []),
      ...(showSig && sigMinBase > 0 && unlettered > 0 ? [`Columns with an effective base below ${sigMinBase} carry no significance letters: too few respondents to test.`] : []),
      ...(sigVsTotal ? [`+ / − mark cells significantly above / below the rest of the sample${correction === "none" ? "" : ` (${CORRECTION_WORDS[correction]}-adjusted for the columns compared in each row)`}.`] : []),
      ...(suppressed.size ? [`* Columns with fewer than ${minBase} respondents are suppressed.`] : []),
      ...(Object.entries(colBases).some(([k, b]) => k !== "__total" && b > 0 && b < 30) ? ["Some columns have a base below 30 — read with caution."] : []),
    ];
    for (const c of cols) { const b = colBases[c.key]; if (c.variable && b > 0 && b < 30 && !suppressed.has(c.key)) lowCols.set(`${c.group || labelOf(ds, c.variable)}\u0000${c.label}`, { label: c.label, group: c.group || labelOf(ds, c.variable), n: b }); }
    const id = `xt_${rvs.join("+")}_${cvs.join("+")}${layerVar ? "_" + layer.label : ""}`;
    tables.push({ id, title, columns, rows: out, base: { n: top.colBase.get("__total")?.count ?? 0, weightedN: round(top.colBase.get("__total")?.w, 1) ?? 0 }, columnBases: colBases, notes });
    for (const cv of cvs) { testsFor(top, cols, cv); chartFrom(top, cols, cv, suppressed); }
  };

  for (const layer of layers) {
    if (layout === "banner") {
      if (nestRows || stackRows) buildTable(layer, rowVars, colVars);
      else for (const rv of rowVars) buildTable(layer, [rv], colVars);
    } else {
      if (nestRows) for (const cv of colVars) buildTable(layer, rowVars, [cv]);
      else for (const rv of rowVars) for (const cv of colVars) buildTable(layer, [rv], [cv]);
    }
  }
  if (lowCols.size) warnings.push(lowColumnsWarning([...lowCols.values()]));
  /*
   * THE HEADER n IS THE TOTAL COLUMN'S BASE (audit ANALYTICS-13). Without layers that is the first table's base. With a
   * layer variable the tables are one per layer, so the header counts the respondents who fall in SOME layer and would
   * sit in that first table's Total column: answered the layer variable with a known category, answered a column
   * variable with a known code, answered the first row variable (unless the base is "all"), and carry a positive weight.
   * It used to be left undefined, and `makeResult` then counted everyone who answered ANY of the variables — a header n
   * larger than any Total column on the screen.
   */
  const layeredBase = (): { n: number; weightedN: number } => {
    const inLayer = new Set(layers.flatMap((l) => l.ds.cases));
    const colKeys = new Set(columnsFor(colVars).map((c) => c.key).filter((k) => k !== "__total"));
    const keyOf = (cv: string, code: string) => (colVars.length > 1 ? `${cv}::${code}` : code);
    const colVals = colVars.map((cv) => categoricalColumn(ds, cv));
    const rv0 = rowVars[0];
    const rMeta = ds.byName.get(rv0);
    const rowAnswered = rMeta?.role === "numeric" && !rMeta.categories ? numericColumn(ds, rv0).map((x) => x != null) : categoricalColumn(ds, rv0).map((x) => x != null && !(Array.isArray(x) && !x.length && !emptyInBase));
    let n = 0, w = 0;
    ds.cases.forEach((c, i) => {
      if (!inLayer.has(c)) return;
      const wt = ds.weighted ? c.weight : 1;
      if (!(wt > 0)) return;
      const inColumn = colVars.some((cv, k) => { const cc = colVals[k][i]; if (cc == null) return false; return (Array.isArray(cc) ? cc : [cc]).some((code) => colKeys.has(keyOf(cv, code))); });
      if (!inColumn) return;
      if (baseMode !== "all" && !rowAnswered[i]) return;
      n++; w += wt;
    });
    return { n, weightedN: round(w, 1) ?? n };
  };
  const headerBase = layerVar ? layeredBase() : { n: tables[0]?.base?.n, weightedN: tables[0]?.base?.weightedN };
  return makeResult(def, ds, {
    tables, chart, tests, insights, warnings: [...new Set(warnings)],
    recommendedCharts: ["bar_grouped", "bar_stacked_100", "heatmap_crosstab", "bar_horizontal", "table"],
    variablesUsed: [...rowVars, ...colVarsAsked, ...(layerVar ? [layerVar] : [])], totalCases,
    validN: headerBase.n, ...(ds.weighted && headerBase.weightedN != null ? { validWeightedN: headerBase.weightedN } : {}),
  });
}

/**
 * One sentence for every thin column. Twenty small columns used to be twenty
 * warnings stacked above the table — a wall that read as the result itself.
 * The detail (each column's base) is already printed under its column header;
 * this names the worst few and counts the rest.
 */
export function lowColumnsWarning(cols: { label: string; group: string; n: number }[], min = 30, show = 4): string {
  const sorted = [...cols].sort((a, b) => a.n - b.n);
  const named = sorted.slice(0, show).map((c) => `${c.label} (n = ${c.n})`).join(", ");
  const more = sorted.length > show ? ` and ${sorted.length - show} more` : "";
  return `${sorted.length} column${sorted.length === 1 ? " has" : "s have"} a base under ${min}: ${named}${more} — read ${sorted.length === 1 ? "it" : "those"} with caution.`;
}
