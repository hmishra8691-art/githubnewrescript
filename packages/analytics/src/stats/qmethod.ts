import { symmetricEigen, type Matrix } from "./matrix.js";
import { varimax } from "./multivariate.js";

/**
 * Q-METHODOLOGY (December 2026): the by-person factor analysis of a set of Q-sorts.
 *
 * Where an ordinary factor analysis groups QUESTIONS that are answered alike, this groups PEOPLE who sorted alike:
 * each factor is a viewpoint. The steps are the conventional ones (Brown 1980; Watts & Stenner 2012):
 *
 *  1. correlate every pair of sorts (Pearson, over the statements);
 *  2. extract principal components of that person-by-person matrix and keep `factors` of them (default: those with
 *     an eigenvalue above 1, at most 7, fewer if after rotation a factor is defined by fewer than two sorts);
 *  3. rotate by varimax; a factor most of whose loadings are negative is reflected;
 *  4. FLAG the sorts that define each factor: a loading significant at p < .01 (|a| > 2.58 / √statements) that is
 *     also more than half of that sort's communality (a² > h² / 2), so a sort defines one factor at most;
 *  5. each factor's STATEMENT SCORES: the flagged sorts averaged with weights a / (1 − a²) (a negative loading
 *     counts the sort upside down), then standardised across the statements (z);
 *  6. a statement DISTINGUISHES a factor when its z there differs from its z on every other factor by more than
 *     2.58 standard errors of the difference; it is a CONSENSUS statement when no pair of factors differs on it.
 *     SE of a factor's scores = √(1 − r), r = 0.80·p / (1 + (p − 1)·0.80) for its p defining sorts.
 *
 * `sorts[i][j]` is the pile score person i gave statement j; every sort must be complete.
 */
export interface QFactor {
  eigenvalue: number; explained: number;
  /** indices (into `sorts`) of the sorts that define this factor */
  defining: number[];
  reliability: number; se: number;
  /** z score of each statement on this factor; null when no sort defines it */
  z: (number | null)[];
}
export interface QResult {
  persons: number; statements: number; factors: QFactor[];
  /** rotated loadings[person][factor] */
  loadings: number[][];
  /** which factor each sort defines (−1 = none) */
  flagged: number[];
  /** the loading a sort needs to be significant at p < .01 */
  critical: number;
  eigenvalues: number[];
  /** per statement: the factors it distinguishes (indices), and whether it is a consensus statement */
  distinguishing: number[][]; consensus: boolean[];
  /** correlations between the factors' statement scores */
  factorCorrelations: (number | null)[][];
}

const pearsonRow = (a: number[], b: number[]) => {
  const n = a.length; let sa = 0, sb = 0; for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  const ma = sa / n, mb = sb / n; let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
};

export const Q_MAX_PERSONS = 400;

export function qMethod(sorts: number[][], opts: { factors?: number } = {}): QResult | { error: string } {
  const P = sorts.length, S = sorts[0]?.length ?? 0;
  if (P < 3) return { error: "A Q analysis needs at least three complete sorts." };
  if (S < 5) return { error: "A Q analysis needs at least five statements." };
  if (P > Q_MAX_PERSONS) return { error: `A Q analysis takes at most ${Q_MAX_PERSONS} sorts at once (it factors a person-by-person matrix) — filter to the group you are studying.` };
  if (sorts.some((s) => s.length !== S || s.some((x) => !Number.isFinite(x)))) return { error: "Every sort must place every statement." };
  const flat = sorts.filter((s) => s.every((x) => x === s[0])).length;
  if (flat) return { error: `${flat} sort${flat === 1 ? " puts" : "s put"} every statement in the same pile, so ${flat === 1 ? "it has" : "they have"} no order to compare — leave ${flat === 1 ? "it" : "them"} out.` };
  const R: Matrix = sorts.map((a) => sorts.map((b) => pearsonRow(a, b)));
  for (let i = 0; i < P; i++) R[i][i] = 1;
  const eig = symmetricEigen(R);
  const order = eig.values.map((v, i) => i).sort((a, b) => eig.values[b] - eig.values[a]);
  const values = order.map((i) => eig.values[i]);
  const critical = 2.58 / Math.sqrt(S);
  const unrot = (k: number): Matrix => sorts.map((_, i) => order.slice(0, k).map((j) => eig.vectors[i][j] * Math.sqrt(Math.max(0, values[order.indexOf(j)]))));
  const maxK = Math.min(7, P - 1, S - 1);
  const solve = (k: number) => {
    const L = k > 1 ? varimax(unrot(k)) : unrot(k);
    for (let f = 0; f < k; f++) { let sum = 0; for (let i = 0; i < P; i++) sum += L[i][f]; if (sum < 0) for (let i = 0; i < P; i++) L[i][f] = -L[i][f]; }
    const flagged = L.map((row) => {
      const h2 = row.reduce((t, a) => t + a * a, 0);
      let best = -1; for (let f = 0; f < k; f++) if (Math.abs(row[f]) > critical && row[f] * row[f] > h2 / 2 && (best < 0 || Math.abs(row[f]) > Math.abs(row[best]))) best = f;
      return best;
    });
    return { L, flagged };
  };
  let k: number;
  if (opts.factors && opts.factors >= 1) k = Math.min(Math.floor(opts.factors), maxK);
  else {
    /* Kaiser's eigenvalue > 1; then, after rotation, a factor that fewer than two sorts define is not a shared viewpoint — one fewer is kept until every factor has two */
    k = Math.max(1, Math.min(maxK, values.filter((v) => v > 1).length));
    while (k > 1) { const { flagged } = solve(k); if (Array.from({ length: k }, (_, f) => flagged.filter((x) => x === f).length).every((n) => n >= 2)) break; k--; }
  }
  const { L, flagged } = solve(k);
  /* each sort standardised over its statements, so a sort with a wider spread does not count for more */
  const zs = sorts.map((s) => { const m = s.reduce((a, b) => a + b, 0) / S; const sd = Math.sqrt(s.reduce((t, x) => t + (x - m) ** 2, 0) / S) || 1; return s.map((x) => (x - m) / sd); });
  const factors: QFactor[] = [];
  for (let f = 0; f < k; f++) {
    const defining = flagged.map((x, i) => (x === f ? i : -1)).filter((i) => i >= 0);
    const explained = (L.reduce((t, row) => t + row[f] * row[f], 0) / P) * 100;
    const eigenvalue = L.reduce((t, row) => t + row[f] * row[f], 0);
    if (!defining.length) { factors.push({ eigenvalue, explained, defining, reliability: 0, se: 1, z: new Array(S).fill(null) }); continue; }
    const raw = new Array<number>(S).fill(0);
    for (const i of defining) { const a = Math.max(-0.98, Math.min(0.98, L[i][f])); const w = a / (1 - a * a); for (let j = 0; j < S; j++) raw[j] += w * zs[i][j]; }
    const m = raw.reduce((a, b) => a + b, 0) / S, sd = Math.sqrt(raw.reduce((t, x) => t + (x - m) ** 2, 0) / S) || 1;
    const p = defining.length, reliability = (0.8 * p) / (1 + (p - 1) * 0.8);
    factors.push({ eigenvalue, explained, defining, reliability, se: Math.sqrt(1 - reliability), z: raw.map((x) => (x - m) / sd) });
  }
  const scored = factors.map((f, i) => (f.defining.length ? i : -1)).filter((i) => i >= 0);
  const differs = (j: number, a: number, b: number) => Math.abs((factors[a].z[j] as number) - (factors[b].z[j] as number)) > 2.58 * Math.sqrt(factors[a].se ** 2 + factors[b].se ** 2);
  const distinguishing = Array.from({ length: S }, (_, j) => scored.filter((a) => scored.length > 1 && scored.every((b) => b === a || differs(j, a, b))));
  const consensus = Array.from({ length: S }, (_, j) => scored.length > 1 && scored.every((a) => scored.every((b) => b <= a || !differs(j, a, b))));
  const factorCorrelations = factors.map((a) => factors.map((b) => (a.defining.length && b.defining.length ? pearsonRow(a.z as number[], b.z as number[]) : null)));
  return { persons: P, statements: S, factors, loadings: L, flagged, critical, eigenvalues: values.slice(0, Math.min(P, 10)), distinguishing, consensus, factorCorrelations };
}

/**
 * A factor's z scores as a SORT: the statements ranked by z and dealt back into the piles of the forced
 * distribution (`distribution` = the pile scores of one complete sort). Ties in z keep the statements' order.
 */
export function factorArray(z: (number | null)[], distribution: number[]): (number | null)[] {
  if (z.some((x) => x == null) || distribution.length !== z.length) return z.map(() => null);
  const piles = [...distribution].sort((a, b) => a - b);
  const order = z.map((x, j) => [x as number, j] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = new Array<number>(z.length).fill(0);
  order.forEach(([, j], rank) => { out[j] = piles[rank]; });
  return out;
}
