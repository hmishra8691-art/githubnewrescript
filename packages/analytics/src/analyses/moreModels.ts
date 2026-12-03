import type { AnalysisDefinition, AnalysisResult, ChartData, ResultTable, TreeNode } from "../types.js";
import { categoricalColumn, categoriesOf, labelOf, numericColumn, type Dataset } from "../dataset.js";
import { correspondence as ca } from "../stats/correspondence.js";
import { growTree, type TreeNodeOut, type TreePredictor } from "../stats/tree.js";
import { fmtNum, fmtP, fmtPct, makeResult, opt, refused, round } from "./common.js";

/**
 * MORE MODELS (Level 5 roadmap M7, Phase 3 — 2026-12-03): the runners of two analyses that had no home.
 *
 *   correspondence   a map of the rows and columns of a crosstab (brands × attributes, segments × reasons)
 *   tree             a CHAID-style segmentation tree: the rules that best separate an outcome
 *
 * The statistics are in stats/correspondence.ts and stats/tree.ts; the ordinal model (also M7) is a `regression`
 * with `options.model: "ordinal"`.
 */

/* ------------------------------------------------------------ correspondence analysis */

/** variables: [rows, columns]. Each a single-choice or a multiple-choice variable (a multiple-choice answer counts once per option chosen). */
export function correspondenceAnalysis(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const [rv, cv] = [def.rows?.[0] ?? def.variables[0], def.columns?.[0] ?? def.variables[1]];
  const charts = ["scatter", "heatmap_crosstab", "table"] as const;
  if (!rv || !cv) return refused(def, ds, totalCases, "A correspondence map needs two variables: one for the rows and one for the columns.", [...charts]);
  for (const v of [rv, cv]) { const role = ds.byName.get(v)?.role; if (role !== "categorical" && role !== "multi" && role !== "scale") return refused(def, ds, totalCases, `A correspondence map is drawn from a table of counts, and ${labelOf(ds, v)} is ${role ? `a ${role} variable` : "not in this dataset"}.`, [...charts]); }
  const rc = categoriesOf(ds, rv), cc = categoriesOf(ds, cv);
  const a = categoricalColumn(ds, rv), b = categoricalColumn(ds, cv);
  const table = rc.map(() => cc.map(() => 0));
  let used = 0;
  const multi = [rv, cv].some((v) => ds.byName.get(v)?.role === "multi");
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i]; if (x == null || y == null) continue;
    const xs = Array.isArray(x) ? x : [x], ys = Array.isArray(y) ? y : [y];
    if (!xs.length || !ys.length) continue;
    used++;
    for (const p of xs) for (const q of ys) { const r = rc.findIndex((k) => k.code === p), c = cc.findIndex((k) => k.code === q); if (r >= 0 && c >= 0) table[r]![c]!++; }
  }
  const dims = Math.max(2, Math.min(3, Number(opt(def, "dimensions", 2)) || 2));
  const r = ca(table, rc.map((k) => k.label), cc.map((k) => k.label), dims);
  const warnings: string[] = [];
  if ("error" in r) return makeResult(def, ds, { tables: [], chart: {}, warnings: [`The map could not be drawn: ${r.error}.`], recommendedCharts: [...charts], totalCases, validN: used });
  if (r.dropped.length) warnings.push(`Left out because nobody chose them: ${r.dropped.join(", ")}.`);
  if (multi) warnings.push("A multiple-choice answer is counted once for each option chosen, so the table holds more answers than respondents and the chi-square p-value is not a test of independence. The map itself is read as usual.");
  else if (r.p >= 0.05) warnings.push(`The rows and columns are not significantly associated (χ² = ${fmtNum(r.chiSquare, 2)}, p ${fmtP(r.p)}): the map shows sampling noise as much as structure.`);
  if (ds.weighted) warnings.push("The map is drawn from unweighted counts.");
  const shown = r.dimensions.slice(0, 2).reduce((s, d) => s + d.share, 0);
  if (r.dimensions.length > 2 && shown < 0.7) warnings.push(`Two dimensions show only ${fmtPct(shown * 100, 0)} of the association; points that look close on the map may not be.`);
  const k = r.rows[0]!.coords.length;
  const dimCols = Array.from({ length: k }, (_, d) => ({ key: `d${d}`, label: `Dim ${d + 1}`, type: "number" as const, decimals: 3 }));
  const pts = (set: typeof r.rows, kind: string) => set.map((p) => ({ point: p.label, kind, mass: round(p.mass * 100, 1), ...Object.fromEntries(p.coords.map((v, d) => [`d${d}`, round(v, 3)])), quality: round(p.cos2.slice(0, 2).reduce((x, y) => x + y, 0) * 100, 0), c1: round((p.contribution[0] ?? 0) * 100, 1), c2: round((p.contribution[1] ?? 0) * 100, 1) }));
  const tables: ResultTable[] = [
    { id: "dimensions", title: "Dimensions", columns: [{ key: "dim", label: "Dimension" }, { key: "inertia", label: "Inertia", type: "number", decimals: 4 }, { key: "share", label: "% of association", type: "pct", decimals: 1 }, { key: "cum", label: "Cumulative %", type: "pct", decimals: 1 }],
      rows: r.dimensions.map((d, i) => ({ dim: `Dim ${i + 1}`, inertia: round(d.inertia, 4), share: round(d.share * 100, 1), cum: round(d.cumulative * 100, 1) })) },
    { id: "points", title: "Points on the map", columns: [{ key: "point", label: "Point" }, { key: "kind", label: "Set" }, { key: "mass", label: "% of answers", type: "pct", decimals: 1 }, ...dimCols, { key: "quality", label: "Shown by the map (%)", type: "pct", decimals: 0 }, { key: "c1", label: "Shapes Dim 1 (%)", type: "pct", decimals: 1 }, { key: "c2", label: "Shapes Dim 2 (%)", type: "pct", decimals: 1 }],
      rows: [...pts(r.rows, labelOf(ds, rv)), ...pts(r.columns, labelOf(ds, cv))] },
    { id: "counts", title: `${labelOf(ds, rv)} by ${labelOf(ds, cv)}: the counts mapped`, columns: [{ key: "row", label: labelOf(ds, rv) }, ...cc.map((c, j) => ({ key: `c${j}`, label: c.label, type: "count" as const }))], rows: rc.map((c, i) => ({ row: c.label, ...Object.fromEntries(cc.map((_, j) => [`c${j}`, table[i]![j]!])) })) },
  ];
  const chart: ChartData = { points: [...r.rows.map((p) => ({ x: round(p.coords[0]!, 4)!, y: round(p.coords[1] ?? 0, 4)!, label: p.label, size: round(p.mass, 4)!, group: labelOf(ds, rv) })), ...r.columns.map((p) => ({ x: round(p.coords[0]!, 4)!, y: round(p.coords[1] ?? 0, 4)!, label: p.label, size: round(p.mass, 4)!, group: labelOf(ds, cv) }))], equalAxes: true, valueFormat: "number" };
  const poor = [...r.rows, ...r.columns].filter((p) => p.cos2.slice(0, 2).reduce((x, y) => x + y, 0) < 0.5).map((p) => p.label);
  const insights = [
    `The map shows ${fmtPct(shown * 100, 0)} of the association between ${labelOf(ds, rv)} and ${labelOf(ds, cv)} (dimension 1: ${fmtPct(r.dimensions[0]!.share * 100, 0)}${r.dimensions[1] ? `, dimension 2: ${fmtPct(r.dimensions[1].share * 100, 0)}` : ""}).`,
    `Dimension 1 is shaped most by ${[...r.columns].sort((x, y) => y.contribution[0]! - x.contribution[0]!).slice(0, 2).map((p) => p.label).join(" and ")} (columns) and ${[...r.rows].sort((x, y) => y.contribution[0]! - x.contribution[0]!).slice(0, 2).map((p) => p.label).join(" and ")} (rows).`,
    "Read distances among the row points and among the column points. A row point and a column point are related by their direction from the centre, not by the distance between them.",
    ...(poor.length ? [`Poorly placed by two dimensions (under half of their profile shown): ${poor.slice(0, 6).join(", ")}.`] : []),
  ];
  return makeResult(def, ds, { tables, chart, tests: multi ? [] : [{ test: "chi_square", statistic: r.chiSquare, df: r.df, p: r.p, effectSize: { name: "total inertia", value: r.totalInertia } }], insights, warnings, recommendedCharts: [...charts], totalCases, validN: used, variablesUsed: [rv, cv] });
}

/* ------------------------------------------------------------ segmentation tree */

/** a numeric predictor as ordered bands of roughly equal size */
function bands(values: (number | null)[], k: number): { values: (string | null)[]; categories: { code: string; label: string }[] } {
  const xs = values.filter((v): v is number => v != null).sort((a, b) => a - b);
  const cuts: number[] = [];
  for (let i = 1; i < k; i++) { const c = xs[Math.floor((i * xs.length) / k)]; if (c != null && c > (cuts[cuts.length - 1] ?? -Infinity) && c > xs[0]!) cuts.push(c); }
  const edge = (i: number) => (i === 0 ? xs[0]! : cuts[i - 1]!);
  const categories = Array.from({ length: cuts.length + 1 }, (_, i) => ({ code: String(i), label: i === cuts.length ? `${fmtNum(edge(i), 0)}+` : `${fmtNum(edge(i), 0)} to under ${fmtNum(cuts[i]!, 0)}` }));
  return { values: values.map((v) => (v == null ? null : String(cuts.filter((c) => v >= c).length))), categories };
}

/** variables: [outcome, ...predictors] */
export function segmentationTree(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const [y, ...xs] = def.variables;
  const charts = ["treemap", "table", "bar_horizontal"] as const;
  if (!y || !xs.length) return refused(def, ds, totalCases, "A segmentation tree needs an outcome followed by at least one variable to split on.", [...charts]);
  const ym = ds.byName.get(y);
  if (!ym || !["categorical", "scale", "numeric"].includes(ym.role)) return refused(def, ds, totalCases, `A tree's outcome is a single choice, a rating or a number, and ${labelOf(ds, y)} is ${ym ? `a ${ym.role} variable` : "not in this dataset"}.`, [...charts]);
  const asMean = ym.role === "numeric" || (ym.role === "scale" && opt<string>(def, "outcome", "mean") !== "category");
  const target = opt<string | null>(def, "target", null);
  const notes: string[] = [];
  const predictors: TreePredictor[] = [];
  for (const x of xs) {
    const m = ds.byName.get(x);
    if (!m) { notes.push(`${x} is not in this dataset and was left out.`); continue; }
    if (m.role === "numeric") { const b = bands(numericColumn(ds, x), 5); if (b.categories.length < 2) { notes.push(`${m.label} does not vary and was left out.`); continue; } predictors.push({ name: x, label: m.label, ordered: true, ...b }); continue; }
    if (m.role === "categorical" || m.role === "scale") { const col = categoricalColumn(ds, x); predictors.push({ name: x, label: m.label, ordered: m.role === "scale", values: col.map((v) => (v == null || Array.isArray(v) ? null : v)), categories: categoriesOf(ds, x) }); continue; }
    notes.push(`${m.label} is a ${m.role} variable and cannot be split on; it was left out.`);
  }
  if (!predictors.length) return refused(def, ds, totalCases, `None of the variables can be split on. ${notes.join(" ")}`, [...charts]);
  const ycats = categoriesOf(ds, y);
  const outcome = asMean ? { kind: "numeric" as const, label: ym.label, values: numericColumn(ds, y) } : { kind: "categorical" as const, label: ym.label, values: categoricalColumn(ds, y).map((v) => (v == null || Array.isArray(v) ? null : v)), categories: ycats };
  const num = (k: string, d: number) => { const v = Number(opt(def, k, d)); return Number.isFinite(v) && v > 0 ? v : d; };
  const t = growTree(outcome, predictors, { maxDepth: Math.min(5, Math.round(num("maxDepth", 3))), minParent: Math.round(num("minParent", 50)), minChild: Math.round(num("minChild", 20)), alphaSplit: num("alpha", 0.05), alphaMerge: num("alphaMerge", 0.05) });
  if ("error" in t) return makeResult(def, ds, { tables: [], chart: {}, warnings: [`The tree could not be grown: ${t.error}.`, ...notes], recommendedCharts: [...charts], totalCases });
  const tcode = asMean ? null : target ?? ycats[ycats.length - 1]?.code ?? null;
  const tlabel = tcode == null ? "" : ycats.find((c) => c.code === tcode)?.label ?? tcode;
  const value = (n: TreeNodeOut) => (asMean ? n.mean! : n.distribution!.find((d) => d.code === tcode)?.share ?? 0);
  const root = t.nodes[0]!, overall = value(root);
  const show = (v: number) => (asMean ? round(v, 2) : round(v * 100, 1));
  const leaves = t.leaves.map((id) => t.nodes[id]!).sort((a, b) => value(b) - value(a));
  const measure = asMean ? `Mean ${ym.label}` : `% ${tlabel}`;
  const tables: ResultTable[] = [
    { id: "segments", title: "The segments the tree ends in", columns: [{ key: "segment", label: "Segment" }, { key: "n", label: "n", type: "count" }, { key: "share", label: "% of sample", type: "pct", decimals: 1 }, { key: "value", label: measure, type: asMean ? "number" : "pct", decimals: asMean ? 2 : 1 }, { key: "index", label: "Index (all = 100)", type: "number", decimals: 0 }],
      rows: [...leaves.map((n) => ({ segment: n.path || "Everyone", n: n.n, share: round(n.share * 100, 1), value: show(value(n)), index: overall ? round((value(n) / overall) * 100, 0) : null })), { segment: "All", n: root.n, share: 100, value: show(overall), index: 100 }] },
    { id: "splits", title: "The splits, in the order they were made", columns: [{ key: "at", label: "Within" }, { key: "by", label: "Split by" }, { key: "groups", label: "Into" }, { key: "stat", label: asMean ? "F" : "χ²", type: "number", decimals: 2 }, { key: "p", label: "p" }, { key: "mult", label: "× ways to merge", type: "number", decimals: 0 }, { key: "padj", label: "Adjusted p" }],
      rows: t.nodes.filter((n) => n.split).map((n) => ({ at: n.path || "Everyone", by: n.split!.label, groups: n.split!.groups.map((g) => g.join(" / ")).join("  |  "), stat: round(n.split!.statistic, 2), p: fmtP(n.split!.p), mult: n.split!.multiplier, padj: fmtP(n.split!.pAdjusted) })) },
    { id: "stops", title: "Where it stopped, and why", columns: [{ key: "segment", label: "Segment" }, { key: "why", label: "Not split further because" }], rows: leaves.map((n) => ({ segment: n.path || "Everyone", why: n.stopped ?? "" })) },
  ];
  const toTree = (n: TreeNodeOut): TreeNode => ({ name: `${n.rule ? n.rule.values.join(" / ") : "Everyone"} (${asMean ? fmtNum(value(n), 2) : fmtPct(value(n) * 100, 0)})`, ...(n.children.length ? { children: n.children.map((id) => toTree(t.nodes[id]!)) } : { value: n.n }) });
  const chart: ChartData = { tree: [toTree(root)], categories: leaves.map((n) => n.path || "Everyone"), series: [{ name: measure, values: leaves.map((n) => show(value(n))) }], valueFormat: asMean ? "number" : "pct" };
  const warnings = [...notes];
  const insights: string[] = [];
  if (t.nodes.length === 1) warnings.push(`No variable separates ${ym.label} at the ${t.options.alphaSplit} level after adjustment: there is no tree. ${root.stopped ? `(${root.stopped}.)` : ""}`);
  else {
    const hi = leaves[0]!, lo = leaves[leaves.length - 1]!;
    insights.push(`${t.leaves.length} segments from ${t.predictorsUsed.length} variable${t.predictorsUsed.length === 1 ? "" : "s"} (${t.predictorsUsed.map((v) => labelOf(ds, v)).join(", ")}). The first split is on ${root.split!.label}.`);
    insights.push(`Highest: ${hi.path} (${measure.toLowerCase()} ${asMean ? fmtNum(value(hi), 2) : fmtPct(value(hi) * 100, 0)}, ${fmtPct(hi.share * 100, 0)} of the sample). Lowest: ${lo.path} (${asMean ? fmtNum(value(lo), 2) : fmtPct(value(lo) * 100, 0)}, ${fmtPct(lo.share * 100, 0)}).`);
    insights.push(asMean ? `The segments account for ${fmtPct((t.varianceExplained ?? 0) * 100, 0)} of the variation in ${ym.label}, on the respondents the tree was grown on.` : `Guessing each respondent's answer from their segment is wrong for ${fmtPct((t.resubstitutionError ?? 0) * 100, 0)}, on the respondents the tree was grown on.`);
    warnings.push("The tree describes this sample: it was not pruned or checked on respondents held back, so the same rules will fit new respondents less well than they fit these.");
  }
  if (ds.weighted) warnings.push("The tree is grown on unweighted answers.");
  const unused = predictors.filter((p) => !t.predictorsUsed.includes(p.name)).map((p) => p.label);
  if (unused.length && t.nodes.length > 1) insights.push(`Not used by any split: ${unused.join(", ")}.`);
  return makeResult(def, ds, { tables, chart, tests: root.split ? [{ test: root.split.test, statistic: root.split.statistic, df: root.split.df, p: root.split.pAdjusted, note: `First split (${root.split.label}), p adjusted for ${root.split.multiplier} way${root.split.multiplier === 1 ? "" : "s"} to merge its categories` }] : [], insights, warnings, recommendedCharts: [...charts], totalCases, validN: t.n, variablesUsed: [y, ...predictors.map((p) => p.name)] });
}
