import { chiSquare, oneWayAnova } from "./tests.js";

/**
 * A SEGMENTATION TREE, CHAID-STYLE (Level 5 roadmap M7, Phase 3 — 2026-12-03): "who are the people most likely to
 * recommend us?" answered as a tree of plain rules. At each node every predictor is tried:
 *
 *   merge    its categories are merged while the two most alike (the pair whose outcome differs least) do not
 *            differ at α_merge. An ordered predictor (a scale, age bands) may only merge neighbours; "no answer"
 *            is a category of its own that may join any group. A group under the minimum size is merged with the
 *            group most like it.
 *   test     the merged groups against the outcome: chi-square for a categorical outcome, F for a numeric one
 *   adjust   the p-value is multiplied by the number of ways the original categories could have been merged into
 *            that many groups (Kass's Bonferroni multiplier), so a predictor with many categories gets no free ride
 *
 * and the predictor with the smallest adjusted p splits the node, if that p is at or under α_split. A node stops at
 * the depth limit, under the minimum size to split, or when nothing passes.
 *
 * This is CHAID as Kass (1980) describes it, without the optional re-split step, with fixed quantile bands for
 * numeric predictors (the caller bands them), and unweighted. It describes the sample it was grown on: there is no
 * pruning and no hold-out here, so the tree's fit to new people is not measured by this function.
 */
export interface TreePredictor { name: string; label: string; ordered: boolean; values: (string | null)[]; categories: { code: string; label: string }[] }
export type TreeOutcome = { kind: "categorical"; label: string; values: (string | null)[]; categories: { code: string; label: string }[] } | { kind: "numeric"; label: string; values: (number | null)[] };
export interface TreeOptions { alphaSplit?: number; alphaMerge?: number; maxDepth?: number; minParent?: number; minChild?: number }
export interface TreeSplit { variable: string; label: string; test: "chi_square" | "anova"; statistic: number; df: number | [number, number]; p: number; multiplier: number; pAdjusted: number; groups: string[][]; categories: number }
export interface TreeNodeOut {
  id: number; parent: number | null; depth: number;
  /** the condition that leads here from the parent */
  rule: { variable: string; label: string; values: string[] } | null;
  /** every condition from the root, in words */
  path: string;
  n: number; share: number;
  distribution?: { code: string; label: string; count: number; share: number }[];
  mean?: number; sd?: number;
  split: TreeSplit | null;
  /** when it was not split: why */
  stopped?: string;
  children: number[];
}
export interface TreeResult { n: number; nodes: TreeNodeOut[]; leaves: number[]; depth: number; predictorsUsed: string[]; considered: number; options: Required<TreeOptions>; /** categorical outcome: share of cases whose own answer is not their leaf's most common answer, on the cases the tree was grown on */ resubstitutionError?: number; /** numeric outcome: share of the variance between leaves */ varianceExplained?: number }

export const MISSING = "\u0000missing";
const fact = (n: number): number => { let f = 1; for (let i = 2; i <= n; i++) f *= i; return f; };
const choose = (n: number, k: number): number => (k < 0 || k > n ? 0 : fact(n) / (fact(k) * fact(n - k)));

/** Kass's multiplier: the number of ways c categories reduce to g groups */
export function bonferroniMultiplier(c: number, g: number, ordered: boolean, hasMissing = false): number {
  if (g >= c || g < 1) return 1;
  if (!ordered) { let s = 0; for (let i = 0; i < g; i++) s += ((i % 2 ? -1 : 1) * (g - i) ** c) / (fact(i) * fact(g - i)); return Math.max(1, Math.round(s)); }
  if (!hasMissing) return Math.max(1, choose(c - 1, g - 1));
  /* ordered with a floating "no answer" category: c counts it */
  return Math.max(1, choose(c - 2, g - 2) + g * choose(c - 2, g - 1));
}

type Group = { codes: string[]; rows: number[] };

export function growTree(outcome: TreeOutcome, predictors: TreePredictor[], options: TreeOptions = {}): TreeResult | { error: string } {
  const o: Required<TreeOptions> = { alphaSplit: options.alphaSplit ?? 0.05, alphaMerge: options.alphaMerge ?? 0.05, maxDepth: options.maxDepth ?? 3, minParent: options.minParent ?? 50, minChild: options.minChild ?? 20 };
  const N = outcome.values.length;
  if (predictors.some((p) => p.values.length !== N)) return { error: "every predictor must have one value per case" };
  const all = outcome.values.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
  if (all.length < o.minParent) return { error: `a tree needs at least ${o.minParent} cases with the outcome, has ${all.length}` };
  if (!predictors.length) return { error: "a tree needs at least one predictor" };
  const cats = outcome.kind === "categorical" ? outcome.categories : [];
  const yc = outcome.kind === "categorical" ? outcome.values : null, yn = outcome.kind === "numeric" ? outcome.values : null;
  const labelOf = (p: TreePredictor, code: string) => (code === MISSING ? "No answer" : p.categories.find((c) => c.code === code)?.label ?? code);

  /** the test of some groups of rows against the outcome */
  const testGroups = (groups: number[][]): { statistic: number; df: number | [number, number]; p: number } | null => {
    if (groups.length < 2) return null;
    if (yc) {
      const t = groups.map((rows) => { const c = cats.map(() => 0); for (const i of rows) { const k = cats.findIndex((x) => x.code === yc[i]); if (k >= 0) c[k]!++; } return c; });
      const keep = cats.map((_, k) => t.some((r) => r[k]! > 0));
      const tt = t.map((r) => r.filter((_, k) => keep[k]));
      if ((tt[0]?.length ?? 0) < 2) return null;
      const r = chiSquare(tt);
      return r.p == null || r.statistic == null ? null : { statistic: r.statistic, df: (r.df as number) ?? (tt.length - 1) * (tt[0]!.length - 1), p: r.p };
    }
    const r = oneWayAnova(groups.map((rows, g) => ({ label: String(g), values: rows.map((i) => yn![i]!) })));
    return r.p == null || r.statistic == null || !Number.isFinite(r.statistic) ? null : { statistic: r.statistic, df: r.df as [number, number], p: r.p };
  };

  const tryPredictor = (p: TreePredictor, rows: number[]): TreeSplit & { parts: Group[] } | null => {
    const order = [...p.categories.map((c) => c.code), MISSING];
    const by = new Map<string, number[]>();
    for (const i of rows) { const v = p.values[i] ?? MISSING; (by.get(v) ?? by.set(v, []).get(v)!).push(i); }
    let groups: Group[] = order.filter((c) => by.has(c)).map((c) => ({ codes: [c], rows: by.get(c)! }));
    const c0 = groups.length, hasMissing = by.has(MISSING);
    if (c0 < 2) return null;
    const allowed = (a: number, b: number) => !p.ordered || Math.abs(a - b) === 1 || groups[a]!.codes.includes(MISSING) || groups[b]!.codes.includes(MISSING);
    const mostAlike = (only?: number): { a: number; b: number; p: number } | null => {
      let best: { a: number; b: number; p: number } | null = null;
      for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
        if (only != null && a !== only && b !== only) continue;
        if (!allowed(a, b)) continue;
        const t = testGroups([groups[a]!.rows, groups[b]!.rows]);
        const pv = t ? t.p : 1;
        if (!best || pv > best.p) best = { a, b, p: pv };
      }
      return best;
    };
    const merge = (a: number, b: number) => { const g: Group = { codes: [...groups[a]!.codes, ...groups[b]!.codes], rows: [...groups[a]!.rows, ...groups[b]!.rows] }; groups = groups.filter((_, i) => i !== a && i !== b); groups.splice(Math.min(a, groups.length), 0, g); };
    while (groups.length > 2) { const m = mostAlike(); if (!m || m.p <= o.alphaMerge) break; merge(m.a, m.b); }
    /* groups under the minimum size join the group most like them */
    for (;;) {
      const small = groups.findIndex((g) => g.rows.length < o.minChild);
      if (small < 0 || groups.length < 2) break;
      const m = mostAlike(small); if (!m) break;
      merge(m.a, m.b);
    }
    if (groups.length < 2 || groups.some((g) => g.rows.length < o.minChild)) return null;
    const t = testGroups(groups.map((g) => g.rows)); if (!t) return null;
    const multiplier = bonferroniMultiplier(c0, groups.length, p.ordered, hasMissing && p.ordered);
    return { variable: p.name, label: p.label, test: yc ? "chi_square" : "anova", statistic: t.statistic, df: t.df, p: t.p, multiplier, pAdjusted: Math.min(1, t.p * multiplier), groups: groups.map((g) => g.codes.map((c) => labelOf(p, c))), categories: c0, parts: groups };
  };

  const nodes: TreeNodeOut[] = [];
  const summarise = (rows: number[]): Pick<TreeNodeOut, "distribution" | "mean" | "sd"> => {
    if (yc) return { distribution: cats.map((c) => { const count = rows.filter((i) => yc[i] === c.code).length; return { code: c.code, label: c.label, count, share: rows.length ? count / rows.length : 0 }; }) };
    const v = rows.map((i) => yn![i]!), m = v.reduce((a, b) => a + b, 0) / v.length;
    return { mean: m, sd: v.length > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)) : 0 };
  };
  let considered = 0;
  const grow = (rows: number[], parent: number | null, depth: number, rule: TreeNodeOut["rule"], path: string) => {
    const id = nodes.length;
    const node: TreeNodeOut = { id, parent, depth, rule, path, n: rows.length, share: rows.length / all.length, ...summarise(rows), split: null, children: [] };
    nodes.push(node);
    if (parent != null) nodes[parent]!.children.push(id);
    if (depth >= o.maxDepth) { node.stopped = `the depth limit (${o.maxDepth})`; return; }
    if (rows.length < o.minParent) { node.stopped = `under ${o.minParent} cases`; return; }
    let best: (TreeSplit & { parts: Group[] }) | null = null;
    for (const p of predictors) { const s = tryPredictor(p, rows); considered++; if (s && (!best || s.pAdjusted < best.pAdjusted - 1e-15 || (Math.abs(s.pAdjusted - best.pAdjusted) <= 1e-15 && s.statistic > best.statistic))) best = s; }
    if (!best || best.pAdjusted > o.alphaSplit) { node.stopped = best ? `no predictor separates this group (best: ${best.label}, adjusted p ${best.pAdjusted < 0.001 ? "< .001" : best.pAdjusted.toFixed(3)})` : "no predictor can split this group into parts of the minimum size"; return; }
    const { parts, ...split } = best;
    node.split = split;
    parts.forEach((g, k) => { const values = split.groups[k]!; grow(g.rows, id, depth + 1, { variable: split.variable, label: split.label, values }, `${path ? `${path}; ` : ""}${split.label}: ${values.join(" or ")}`); });
  };
  grow(all, null, 0, null, "");
  const leaves = nodes.filter((n) => !n.children.length).map((n) => n.id);
  const out: TreeResult = { n: all.length, nodes, leaves, depth: Math.max(...nodes.map((n) => n.depth)), predictorsUsed: [...new Set(nodes.filter((n) => n.split).map((n) => n.split!.variable))], considered, options: o };
  if (yc) out.resubstitutionError = 1 - leaves.reduce((s, id) => s + Math.max(...nodes[id]!.distribution!.map((d) => d.count)), 0) / all.length;
  else { const gm = nodes[0]!.mean!, tot = all.reduce((s, i) => s + (yn![i]! - gm) ** 2, 0); out.varianceExplained = tot > 0 ? leaves.reduce((s, id) => s + nodes[id]!.n * (nodes[id]!.mean! - gm) ** 2, 0) / tot : 0; }
  return out;
}
