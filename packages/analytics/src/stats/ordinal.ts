import { type Matrix, zeros, scaledInverse, multiplyVec } from "./matrix.js";
import { normalCdf, chiSquareP } from "./distributions.js";
import { designMatrix, logistic, type Coefficient, type DesignSpec } from "./regression.js";

/**
 * ORDINAL LOGISTIC REGRESSION — the proportional-odds model (Level 5 roadmap M7, Phase 3 — 2026-12-03).
 *
 * A five-point satisfaction rating is ordered, not measured: a linear regression treats "4 vs 5" as the same step
 * as "1 vs 2", and a binary model throws away the scale. This models the cumulative odds:
 *
 *     logit P(Y ≤ j) = θ_j − (β₁x₁ + … + βₖxₖ)        j = 1 … J−1, θ₁ < θ₂ < … < θ_{J−1}
 *
 * so exp(β) is the odds ratio of being in a HIGHER category for one more unit of x, the same at every cut of the
 * scale — the assumption the model is named for. Fitted by maximum likelihood (Newton–Raphson on the analytic
 * gradient and Hessian, with step-halving); standard errors from the inverse information.
 *
 * `parallel` is a check of that assumption, not the Brant test: a separate binary model at each cut of the scale,
 * and for each predictor the largest gap between a cut's coefficient and the pooled one in that cut's standard
 * errors. A gap over 2 is flagged. It needs enough answers on both sides of a cut to fit (cuts with under 10 on a
 * side are left out and said).
 */
export interface OrdinalModel {
  kind: "ordinal";
  n: number;
  /** the outcome's levels in order, lowest first */
  levels: string[];
  counts: number[];
  /** the predictors (no intercept): estimate, se, z, p, ci, odds ratio of a higher category */
  coefficients: Coefficient[];
  /** θ_j: the cut between level j and level j+1 */
  thresholds: { between: [string, string]; estimate: number; se: number | null }[];
  logLikelihood: number;
  nullLogLikelihood: number;
  mcFaddenR2: number;
  lrChiSquare: number;
  lrDf: number;
  lrP: number;
  aic: number;
  iterations: number;
  converged: boolean;
  terms: string[];
  parallel: { term: string; pooled: number; byCut: { cut: string; estimate: number | null; se: number | null }[]; maxGapInSe: number | null; flagged: boolean }[];
  parallelNotes: string[];
  /** levels of the scale nobody chose (among the complete cases): left out, since a cut beside an empty level cannot be estimated */
  emptyLevels: string[];
}

const F = (z: number) => (z > 35 ? 1 : z < -35 ? 0 : 1 / (1 + Math.exp(-z)));

/** `y` holds the level index (0 … J−1) or null; `levels` their labels, lowest first */
export function ordinalLogistic(y: (number | null | undefined)[], levels: string[], spec: DesignSpec, maxIter = 100): OrdinalModel | { error: string } {
  const dm = designMatrix(y, spec);
  const X = dm.X.map((r) => r.slice(1)), terms = dm.terms.slice(1);
  const Yraw = dm.y;
  const n = X.length, k = terms.length;
  if (Yraw.some((v) => !Number.isInteger(v) || v < 0 || v >= levels.length)) return { error: "the outcome must be one of its ordered levels" };
  /* levels nobody chose (among the complete cases) are dropped: a threshold between two empty levels cannot be estimated */
  const used = levels.map((_, j) => Yraw.filter((v) => v === j).length);
  const keep = used.map((c, j) => (c > 0 ? j : -1)).filter((j) => j >= 0);
  const J = keep.length;
  if (J < 3) return { error: J < 2 ? "the outcome has no variation" : "the outcome has only two levels with answers: use a logistic regression" };
  const Y = Yraw.map((v) => keep.indexOf(v));
  const lev = keep.map((j) => levels[j]!), counts = keep.map((j) => used[j]!);
  const m = J - 1 + k;
  if (n <= m + 1) return { error: `needs more than ${m + 1} complete cases, has ${n}` };

  const start = (): number[] => { let c = 0; const th = counts.slice(0, J - 1).map((x) => { c += x; return Math.log(c / (n - c)); }); return [...th, ...new Array(k).fill(0)]; };
  const ll = (p: number[]): number => {
    for (let j = 1; j < J - 1; j++) if (!(p[j]! > p[j - 1]!)) return -Infinity;
    let s = 0;
    for (let i = 0; i < n; i++) {
      let eta = 0; for (let a = 0; a < k; a++) eta += X[i]![a]! * p[J - 1 + a]!;
      const j = Y[i]!;
      const hi = j === J - 1 ? 1 : F(p[j]! - eta), lo = j === 0 ? 0 : F(p[j - 1]! - eta);
      s += Math.log(Math.max(hi - lo, 1e-300));
    }
    return s;
  };
  const derivs = (p: number[]): { g: number[]; H: Matrix } => {
    const g = new Array(m).fill(0), H = zeros(m, m);
    const d = new Array(m).fill(0), d2 = zeros(m, m);
    for (let i = 0; i < n; i++) {
      let eta = 0; for (let a = 0; a < k; a++) eta += X[i]![a]! * p[J - 1 + a]!;
      const j = Y[i]!;
      /* P = F(u) − F(l), u = θ_j − η, l = θ_{j−1} − η; f = F(1−F), f' = f(1−2F) */
      const hasU = j < J - 1, hasL = j > 0;
      const Fu = hasU ? F(p[j]! - eta) : 1, Fl = hasL ? F(p[j - 1]! - eta) : 0;
      const fu = hasU ? Fu * (1 - Fu) : 0, fl = hasL ? Fl * (1 - Fl) : 0;
      const fpu = fu * (1 - 2 * Fu), fpl = fl * (1 - 2 * Fl);
      const P = Math.max(Fu - Fl, 1e-300);
      d.fill(0); for (const r of d2) r.fill(0);
      /* dP and d²P with respect to (θ_j, θ_{j−1}, β) */
      if (hasU) d[j] = fu;
      if (hasL) d[j - 1] = -fl;
      for (let a = 0; a < k; a++) d[J - 1 + a] = -X[i]![a]! * (fu - fl);
      if (hasU) d2[j]![j] = fpu;
      if (hasL) d2[j - 1]![j - 1] = -fpl;
      for (let a = 0; a < k; a++) {
        const xa = X[i]![a]!;
        if (hasU) { d2[j]![J - 1 + a] = -xa * fpu; d2[J - 1 + a]![j] = -xa * fpu; }
        if (hasL) { d2[j - 1]![J - 1 + a] = xa * fpl; d2[J - 1 + a]![j - 1] = xa * fpl; }
        for (let b = 0; b < k; b++) d2[J - 1 + a]![J - 1 + b] = xa * X[i]![b]! * (fpu - fpl);
      }
      /* only the parameters this case touches are non-zero: its two thresholds and the slopes */
      const idx = [...(hasU ? [j] : []), ...(hasL ? [j - 1] : []), ...Array.from({ length: k }, (_, a) => J - 1 + a)];
      for (const a of idx) { g[a] += d[a]! / P; for (const b of idx) H[a]![b]! += d2[a]![b]! / P - (d[a]! * d[b]!) / (P * P); }
    }
    return { g, H };
  };

  let p = start(), cur = ll(p), converged = false, iter = 0, cov: Matrix | null = null;
  for (iter = 0; iter < maxIter; iter++) {
    const { g, H } = derivs(p);
    const info = H.map((r) => r.map((v) => -v));
    cov = scaledInverse(info, 1e-11);
    if (!cov) return { error: "the model cannot be fitted: predictors are collinear, or a level of the outcome is perfectly predicted (separation)" };
    const step = multiplyVec(cov, g);
    let t = 1, next = p, nl = -Infinity;
    for (let h = 0; h < 30; h++) { next = p.map((v, a) => v + t * step[a]!); nl = ll(next); if (nl >= cur - 1e-12) break; t /= 2; }
    if (!(nl >= cur - 1e-12)) break;
    const moved = Math.max(...step.map((s) => Math.abs(s * t)));
    p = next; const gain = nl - cur; cur = nl;
    if (moved < 1e-8 || (gain < 1e-10 && moved < 1e-5)) { converged = true; break; }
  }
  if (!converged) return { error: `the ordinal model did not converge in ${maxIter} iterations: usually a predictor that almost perfectly orders the outcome, or a level with very few answers` };
  const fin = derivs(p);
  cov = scaledInverse(fin.H.map((r) => r.map((v) => -v)), 1e-11);
  if (!cov) return { error: "the model's standard errors cannot be computed (the information matrix is singular)" };
  if (p.slice(J - 1).some((b) => Math.abs(b) > 12)) return { error: "the ordinal model has an extreme coefficient: a predictor almost perfectly orders the outcome (quasi-separation); no odds ratios are shown" };
  const se = (a: number) => { const v = cov![a]![a]!; return v > 0 ? Math.sqrt(v) : null; };
  const coefficients: Coefficient[] = terms.map((term, a) => { const b = p[J - 1 + a]!, s = se(J - 1 + a), z = s ? b / s : null; return { term, estimate: b, se: s, statistic: z, p: z == null ? null : 2 * (1 - normalCdf(Math.abs(z))), ci95: s == null ? null : [b - 1.959964 * s, b + 1.959964 * s], oddsRatio: Math.exp(b) }; });
  const ll0 = counts.reduce((s, c) => s + c * Math.log(c / n), 0);
  const lr = 2 * (cur - ll0);

  /* the proportional-odds check: a binary model of Y > level j at each cut */
  const parallelNotes: string[] = [];
  const cuts: { cut: string; coef: Map<string, { b: number; se: number | null }> | null }[] = [];
  const keptSet = new Set(dm.kept);
  for (let j = 0; j < J - 1; j++) {
    const above = Y.filter((v) => v > j).length;
    const name = `${lev[j]} | ${lev[j + 1]}`;
    if (above < 10 || n - above < 10) { parallelNotes.push(`The cut ${name} has under 10 answers on one side and is left out of the check.`); cuts.push({ cut: name, coef: null }); continue; }
    let row = 0;
    const yb = y.map((_, i) => (keptSet.has(i) ? (Y[row++]! > j ? 1 : 0) : null));
    const fit = logistic(yb, spec);
    if ("error" in fit) { parallelNotes.push(`The cut ${name} could not be fitted on its own (${fit.error}).`); cuts.push({ cut: name, coef: null }); continue; }
    cuts.push({ cut: name, coef: new Map(fit.coefficients.slice(1).map((c) => [c.term, { b: c.estimate, se: c.se }])) });
  }
  const parallel = coefficients.map((c) => {
    const byCut = cuts.map((x) => ({ cut: x.cut, estimate: x.coef?.get(c.term)?.b ?? null, se: x.coef?.get(c.term)?.se ?? null }));
    const gaps = byCut.filter((x) => x.estimate != null && x.se).map((x) => Math.abs(x.estimate! - c.estimate) / x.se!);
    const maxGapInSe = gaps.length ? Math.max(...gaps) : null;
    return { term: c.term, pooled: c.estimate, byCut, maxGapInSe, flagged: maxGapInSe != null && maxGapInSe > 2 };
  });
  return {
    kind: "ordinal", n, levels: lev, counts, coefficients,
    thresholds: Array.from({ length: J - 1 }, (_, j) => ({ between: [lev[j]!, lev[j + 1]!] as [string, string], estimate: p[j]!, se: se(j) })),
    logLikelihood: cur, nullLogLikelihood: ll0, mcFaddenR2: 1 - cur / ll0, lrChiSquare: lr, lrDf: k, lrP: chiSquareP(lr, k), aic: 2 * m - 2 * cur,
    iterations: iter + 1, converged, terms, parallel, parallelNotes, emptyLevels: levels.filter((_, j) => used[j] === 0),
  };
}
