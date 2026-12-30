import { chiSquareP, fCdf } from "./distributions.js";
import { fCdf } from "./distributions.js";
import { inverse, multiply, symmetricEigen, transpose, zeros, type Matrix } from "./matrix.js";

/**
 * ONE-WAY MANOVA (December 2026 audit, P2): do the groups differ on several outcomes taken together?
 *
 * H = between-groups and E = within-groups sums of squares and cross-products over the complete cases; the four
 * multivariate statistics come from the eigenvalues of E⁻¹H, each with its usual F approximation:
 *   Wilks' Λ (Rao), Pillai's trace, the Hotelling–Lawley trace, and Roy's largest root (an upper bound on F — its
 *   p is a lower bound, and is labelled so).
 * Unweighted, like every inferential test in this package. Refuses rather than guesses: fewer than two groups or
 * two outcomes, a group with one case, too few cases for the error matrix, or outcomes that are linear
 * combinations of each other (E singular).
 */
export interface ManovaStatistic { name: "Wilks' lambda" | "Pillai's trace" | "Hotelling–Lawley trace" | "Roy's largest root"; value: number; f: number; df1: number; df2: number; p: number; bound?: true }
export interface ManovaResult {
  n: number; groups: number; outcomes: number;
  dfHypothesis: number; dfError: number;
  eigenvalues: number[];
  statistics: ManovaStatistic[];
  /** group sizes and means, in the order the groups were given */
  groupN: number[]; means: number[][]; grandMeans: number[];
  /** Box-style warning sign: the largest group is more than 1.5 times the smallest */
  unbalanced: boolean;
}

export function manova(groups: number[][][]): ManovaResult | { error: string } {
  const gs = groups.filter((g) => g.length > 0);
  const g = gs.length;
  const p = gs[0]?.[0]?.length ?? 0;
  if (g < 2) return { error: "MANOVA needs at least two groups with data." };
  if (p < 2) return { error: "MANOVA needs at least two outcomes — with one, use a one-way ANOVA." };
  if (gs.some((x) => x.length < 2)) return { error: "Every group needs at least two complete cases." };
  const N = gs.reduce((t, x) => t + x.length, 0);
  const q = g - 1, v = N - g;
  if (v < p + 1) return { error: `Too few cases: ${N} complete cases in ${g} groups cannot support ${p} outcomes (at least ${g + p + 1} are needed).` };
  const means = gs.map((x) => Array.from({ length: p }, (_, j) => x.reduce((t, r) => t + r[j], 0) / x.length));
  const grand = Array.from({ length: p }, (_, j) => gs.reduce((t, x) => t + x.reduce((s, r) => s + r[j], 0), 0) / N);
  const H = zeros(p, p), E = zeros(p, p);
  gs.forEach((x, k) => {
    for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) {
      H[a][b] += x.length * (means[k][a] - grand[a]) * (means[k][b] - grand[b]);
      let e = 0; for (const r of x) e += (r[a] - means[k][a]) * (r[b] - means[k][b]);
      E[a][b] += e;
    }
  });
  /* the eigenvalues of E⁻¹H are those of the symmetric E^(−½) H E^(−½) */
  const eig = symmetricEigen(E);
  const scale = Math.max(...eig.values.map(Math.abs));
  if (!(scale > 0) || eig.values.some((x) => x <= scale * 1e-10) || !inverse(E)) return { error: "The outcomes are linear combinations of each other (or one has no variation within the groups), so they cannot be tested together — drop one." };
  const V = eig.vectors;
  const D: Matrix = zeros(p, p); eig.values.forEach((x, i) => { D[i][i] = 1 / Math.sqrt(x); });
  const half = multiply(multiply(V, D), transpose(V));
  const M = multiply(multiply(half, H), half);
  for (let a = 0; a < p; a++) for (let b = a + 1; b < p; b++) { const m = (M[a][b] + M[b][a]) / 2; M[a][b] = m; M[b][a] = m; }
  const lambdas = symmetricEigen(M).values.map((x) => (x < 1e-12 ? 0 : x)).sort((a, b) => b - a).slice(0, Math.min(p, q));
  const s = Math.min(p, q);
  const m = (Math.abs(p - q) - 1) / 2, n = (v - p - 1) / 2;
  const upper = (f: number, d1: number, d2: number) => (Number.isFinite(f) && d1 > 0 && d2 > 0 ? Math.min(1, Math.max(0, 1 - fCdf(f, d1, d2))) : NaN);

  const wilks = lambdas.reduce((t, l) => t / (1 + l), 1);
  const denom = p * p + q * q - 5;
  const t = denom > 0 ? Math.sqrt((p * p * q * q - 4) / denom) : 1;
  const w = v + q - (p + q + 1) / 2;
  const wDf1 = p * q, wDf2 = w * t - (p * q - 2) / 2;
  const root = Math.pow(wilks, 1 / t);
  const wF = ((1 - root) / root) * (wDf2 / wDf1);

  const pillai = lambdas.reduce((a, l) => a + l / (1 + l), 0);
  const pDf1 = s * (2 * m + s + 1), pDf2 = s * (2 * n + s + 1);
  const pF = ((2 * n + s + 1) / (2 * m + s + 1)) * (pillai / (s - pillai));

  const hl = lambdas.reduce((a, l) => a + l, 0);
  const hDf1 = s * (2 * m + s + 1), hDf2 = 2 * (s * n + 1);
  const hF = (2 * (s * n + 1) * hl) / (s * s * (2 * m + s + 1));

  const roy = lambdas[0] ?? 0;
  const r = Math.max(p, q);
  const rDf1 = r, rDf2 = v - r + q;
  const rF = (roy * rDf2) / rDf1;

  const sizes = gs.map((x) => x.length);
  return {
    n: N, groups: g, outcomes: p, dfHypothesis: q, dfError: v, eigenvalues: lambdas,
    statistics: [
      { name: "Wilks' lambda", value: wilks, f: wF, df1: wDf1, df2: wDf2, p: upper(wF, wDf1, wDf2) },
      { name: "Pillai's trace", value: pillai, f: pF, df1: pDf1, df2: pDf2, p: upper(pF, pDf1, pDf2) },
      { name: "Hotelling–Lawley trace", value: hl, f: hF, df1: hDf1, df2: hDf2, p: upper(hF, hDf1, hDf2) },
      { name: "Roy's largest root", value: roy, f: rF, df1: rDf1, df2: rDf2, p: upper(rF, rDf1, rDf2), bound: true },
    ],
    groupN: sizes, means, grandMeans: grand,
    unbalanced: Math.max(...sizes) > 1.5 * Math.min(...sizes),
  };
}

/**
 * BOX'S M — are the groups' covariance matrices equal (the assumption a MANOVA rests on)?
 * M = (N − g)·ln|S_pooled| − Σ (nᵢ − 1)·ln|Sᵢ|, with Box's chi-square approximation:
 * χ² = M·(1 − c), c = (2p² + 3p − 1) / (6(p + 1)(g − 1)) · (Σ 1/(nᵢ − 1) − 1/(N − g)), df = p(p + 1)(g − 1)/2.
 * Needs every group to have more cases than outcomes (else that group's matrix is singular). It is sensitive to
 * non-normal data and to large samples, so it is conventionally read at .001.
 */
export interface BoxMResult { m: number; chi2: number; df: number; p: number }
export function boxM(groups: number[][][]): BoxMResult | { error: string } {
  const gs = groups.filter((g) => g.length > 0);
  const g = gs.length, p = gs[0]?.[0]?.length ?? 0;
  if (g < 2 || p < 1) return { error: "Box's M needs at least two groups." };
  const small = gs.filter((x) => x.length <= p).length;
  if (small) return { error: `Box's M needs more cases than outcomes in every group; ${small} group${small === 1 ? " has" : "s have"} ${p} or fewer.` };
  const N = gs.reduce((t, x) => t + x.length, 0);
  const pooled = zeros(p, p);
  let sumLog = 0, sumInv = 0;
  const logDet = (S: Matrix): number | null => { const e = symmetricEigen(S).values; const top = Math.max(...e.map(Math.abs)); return e.some((x) => x <= top * 1e-12) ? null : e.reduce((t, x) => t + Math.log(x), 0); };
  for (const x of gs) {
    const mean = Array.from({ length: p }, (_, j) => x.reduce((t, r) => t + r[j], 0) / x.length);
    const S = zeros(p, p);
    for (const r of x) for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) S[a][b] += (r[a] - mean[a]) * (r[b] - mean[b]);
    for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) { pooled[a][b] += S[a][b]; S[a][b] /= x.length - 1; }
    const ld = logDet(S);
    if (ld == null) return { error: "One group's outcomes are linear combinations of each other, so its covariance matrix has no determinant." };
    sumLog += (x.length - 1) * ld; sumInv += 1 / (x.length - 1);
  }
  for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) pooled[a][b] /= N - g;
  const ldp = logDet(pooled);
  if (ldp == null) return { error: "The outcomes are linear combinations of each other." };
  const m = (N - g) * ldp - sumLog;
  const c = ((2 * p * p + 3 * p - 1) / (6 * (p + 1) * (g - 1))) * (sumInv - 1 / (N - g));
  const chi2 = m * (1 - c), df = (p * (p + 1) * (g - 1)) / 2;
  return { m, chi2, df, p: chiSquareP(chi2, df) };
}
