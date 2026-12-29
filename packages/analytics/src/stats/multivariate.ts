/**
 * Clustering (k-means++, agglomerative), PCA / factor analysis (principal
 * axis + varimax), reliability (Cronbach's alpha) and weighting (cell weights,
 * rim weighting by raking).
 */
import { inverse, symmetricEigen, type Matrix } from "./matrix.js";
import { correlationMatrix, pearson } from "./correlation.js";
import { mulberry32 } from "@rescript/engine";

/* ------------------------------------------------------------ k-means */

export interface KMeansResult {
  k: number;
  assignments: number[];
  centroids: number[][];
  sizes: number[];
  withinSS: number;
  totalSS: number;
  iterations: number;
  /**
   * Whether the assignments stopped changing, or `maxIter` simply ran out
   * (audit S13). There was no way to tell the two apart: the same data with
   * `maxIter: 1` returned `iterations: 2` and a different `withinSS`, with
   * nothing in the result to say the run had been cut short. `rimWeights` in
   * this file has always reported it.
   */
  converged: boolean;
  /** average silhouette over a sample — a fit indicator that needs no labels */
  silhouette: number | null;
}

const dist2 = (a: number[], b: number[]) => a.reduce((t, v, i) => t + (v - b[i]) ** 2, 0);

/** Standardize columns (z-scores) so a 0–10 scale does not dominate a 1–5 one. */
export function standardize(rows: number[][]): { rows: number[][]; means: number[]; sds: number[] } {
  const k = rows[0]?.length ?? 0, n = rows.length;
  const means = Array.from({ length: k }, (_, j) => rows.reduce((t, r) => t + r[j], 0) / n);
  const sds = Array.from({ length: k }, (_, j) => Math.sqrt(rows.reduce((t, r) => t + (r[j] - means[j]) ** 2, 0) / Math.max(1, n - 1)) || 1);
  return { rows: rows.map((r) => r.map((v, j) => (v - means[j]) / sds[j])), means, sds };
}

export function kMeans(rows: number[][], k: number, seed = 42, maxIter = 100): KMeansResult {
  const n = rows.length;
  if (n < k) k = Math.max(1, n);
  const rnd = mulberry32(seed);
  // k-means++ seeding
  const centroids: number[][] = [rows[Math.floor(rnd() * n)].slice()];
  while (centroids.length < k) {
    const d = rows.map((r) => Math.min(...centroids.map((c) => dist2(r, c))));
    const total = d.reduce((a, b) => a + b, 0);
    let pick = rnd() * total, idx = 0;
    for (; idx < n - 1; idx++) { pick -= d[idx]; if (pick <= 0) break; }
    centroids.push(rows[idx].slice());
  }
  let assignments = new Array(n).fill(0), iter = 0, converged = false;
  for (iter = 0; iter < maxIter; iter++) {
    const next = rows.map((r) => { let best = 0, bd = Infinity; centroids.forEach((c, ci) => { const d = dist2(r, c); if (d < bd) { bd = d; best = ci; } }); return best; });
    const changed = next.some((a, i) => a !== assignments[i]);
    assignments = next;
    for (let c = 0; c < k; c++) {
      const members = rows.filter((_, i) => assignments[i] === c);
      if (!members.length) continue;
      centroids[c] = members[0].map((_, j) => members.reduce((t, r) => t + r[j], 0) / members.length);
    }
    if (!changed) { converged = true; break; }
  }
  const grand = rows[0].map((_, j) => rows.reduce((t, r) => t + r[j], 0) / n);
  const withinSS = rows.reduce((t, r, i) => t + dist2(r, centroids[assignments[i]]), 0);
  const totalSS = rows.reduce((t, r) => t + dist2(r, grand), 0);
  const sizes = Array.from({ length: k }, (_, c) => assignments.filter((a) => a === c).length);
  // silhouette on up to 300 sampled points
  let silhouette: number | null = null;
  if (k > 1 && n > k) {
    const sample = rows.map((_, i) => i).filter((_, i) => n <= 300 || rnd() < 300 / n);
    let sum = 0, cnt = 0;
    for (const i of sample) {
      const own = assignments[i];
      const same = rows.filter((_, j) => j !== i && assignments[j] === own);
      if (!same.length) continue;
      const a = same.reduce((t, r) => t + Math.sqrt(dist2(rows[i], r)), 0) / same.length;
      let b = Infinity;
      for (let c = 0; c < k; c++) {
        if (c === own) continue;
        const others = rows.filter((_, j) => assignments[j] === c);
        if (!others.length) continue;
        b = Math.min(b, others.reduce((t, r) => t + Math.sqrt(dist2(rows[i], r)), 0) / others.length);
      }
      if (Number.isFinite(b)) { sum += (b - a) / Math.max(a, b); cnt++; }
    }
    silhouette = cnt ? sum / cnt : null;
  }
  /* `iter + 1` counted one pass too many when the loop ran out rather than settling */
  return { k, assignments, centroids, sizes, withinSS, totalSS, iterations: converged ? iter + 1 : maxIter, converged, silhouette };
}

/* ------------------------------------------------------------ hierarchical */

export interface DendrogramMerge { left: number; right: number; height: number; size: number }
export interface HierarchicalResult { merges: DendrogramMerge[]; assignments: number[]; k: number }

/**
 * Agglomerative clustering (Ward or average linkage); returns the merge tree and a cut at k.
 *
 * Distances between clusters are kept in a matrix and updated when two clusters merge (the Lance–Williams recurrence), instead of
 * being recomputed from the members of every pair at every step. Same merges and heights as the direct computation (which is kept
 * in the tests as the reference), at a fraction of the cost: 800 rows used to take 17 s (audit F-3). The cost is still cubic in
 * the number of rows with a small constant, which is what the 1,500-row limit in the cluster analysis is for.
 */
export function hierarchical(rows: number[][], k: number, linkage: "ward" | "average" = "ward"): HierarchicalResult {
  const n = rows.length;
  const merges: DendrogramMerge[] = [];
  if (n === 0) return { merges, assignments: [], k };
  // D[a*n+b]: ward → squared distance between centroids; average → mean pairwise distance between members
  const D = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const d2 = dist2(rows[i], rows[j]);
    const v = linkage === "ward" ? d2 : Math.sqrt(d2);
    D[i * n + j] = v; D[j * n + i] = v;
  }
  // `order` is the live clusters in the order the direct method kept them (a merged cluster goes to the end), which is what breaks ties
  const slot: number[] = rows.map((_, i) => i);      // order position → matrix slot
  const id: number[] = rows.map((_, i) => i);        // order position → cluster id (leaf i, merges n, n+1, …)
  const size: number[] = rows.map(() => 1);
  let nextId = n;
  while (slot.length > 1) {
    let bi = 0, bj = 1, bd = Infinity;
    for (let i = 0; i < slot.length; i++) {
      const si = slot[i], ni = size[i];
      for (let j = i + 1; j < slot.length; j++) {
        const d = linkage === "ward" ? (ni * size[j]) / (ni + size[j]) * D[si * n + slot[j]] : D[si * n + slot[j]];
        if (d < bd) { bd = d; bi = i; bj = j; }
      }
    }
    const sa = slot[bi], sb = slot[bj], na = size[bi], nb = size[bj];
    merges.push({ left: id[bi], right: id[bj], height: Math.sqrt(Math.max(0, bd)), size: na + nb });
    // the merged cluster reuses slot sa; its distance to every other live cluster is derived from the two it replaces
    for (let c = 0; c < slot.length; c++) {
      if (c === bi || c === bj) continue;
      const sc = slot[c], nc = size[c];
      const dac = D[sa * n + sc], dbc = D[sb * n + sc];
      const v = linkage === "ward"
        ? (na * dac + nb * dbc) / (na + nb) - (na * nb * D[sa * n + sb]) / ((na + nb) * (na + nb))   // squared distance between centroids after the merge
        : (na * dac + nb * dbc) / (na + nb);
      D[sa * n + sc] = v; D[sc * n + sa] = v;
    }
    for (const arr of [slot, id, size] as number[][]) { arr.splice(bj, 1); arr.splice(bi, 1); }
    slot.push(sa); id.push(nextId++); size.push(na + nb);
  }
  const target = Math.max(1, Math.min(k, n));
  // replay the merges until `target` clusters remain
  const alive = new Map<number, number[]>(rows.map((_, i) => [i, [i]]));
  for (let m = 0; m < merges.length; m++) {
    if (alive.size <= target) break;
    const mg = merges[m];
    const merged = [...(alive.get(mg.left) ?? []), ...(alive.get(mg.right) ?? [])];
    alive.delete(mg.left); alive.delete(mg.right);
    alive.set(n + m, merged);
  }
  const assignments = new Array(n).fill(0);
  let c = 0;
  for (const members of alive.values()) { for (const i of members) assignments[i] = c; c++; }
  return { merges, assignments, k };
}

/* ------------------------------------------------------------ PCA / factor */

export interface FactorResult {
  method: "pca" | "principal_axis";
  variables: string[];
  eigenvalues: number[];
  explained: number[];
  cumulative: number[];
  /** loadings[variable][factor] after rotation */
  loadings: number[][];
  factors: number;
  rotation: "none" | "varimax";
  kmo: number | null;
  /** factor scores per complete case (regression method on standardized data), in `cases` order */
  scores: number[][];
  /** the input row index of each scored case (a case missing any item is not scored) */
  cases: number[];
  communalities: number[];
}

/**
 * Varimax by Kaiser's pairwise planar rotations.
 *
 * This replaces a gradient ascent by polar decomposition that had two
 * problems (audit S3). Its gradient used each variable's ROW sum of squares —
 * that variable's communality — where the varimax gradient needs the FACTOR's
 * column sum, so it climbed the wrong surface: of 400 random loading
 * matrices, 127 finished short of the optimum, the worst by 48%.
 *
 * Correcting the gradient alone was not enough, because that iteration cannot
 * leave a stationary point. On two clean blocks of three variables every
 * loading comes out at ±0.71 on both factors; the true gradient there is
 * zero, so the rotation never starts. That configuration is a saddle, not a
 * maximum — the optimum rotates it to clean simple structure, and the package
 * test that covered it had been passing on a tie-break in the fourth decimal.
 *
 * Kaiser's algorithm takes the factors two at a time and rotates each pair by
 * the angle that maximises the criterion for that pair, in closed form: with
 * u = x² − y² and v = 2xy summed over the p variables,
 *   tan 4φ = (2Σuv − 2ΣuΣv/p) / (Σ(u²−v²) − ((Σu)² − (Σv)²)/p).
 * `atan2` selects the maximum rather than one of the three other stationary
 * angles in the period, and a pair rotation can only raise the criterion.
 * Checked against a brute-force search over every planar rotation: it reaches
 * the optimum on the saddle case, on the 48%-short case, on clean simple
 * structure and on all 400 random matrices, with no shortfall anywhere.
 *
 * Raw (un-normalised) varimax, as before: Kaiser row normalisation is a
 * different estimator and is not what this code targeted.
 */
export function varimax(L: Matrix, maxSweeps = 100): Matrix {
  const p = L.length, k = L[0]?.length ?? 0;
  if (k < 2 || p < 2) return L.map((row) => row.slice());
  const A = L.map((row) => row.slice());
  const criterion = () => {
    let s = 0;
    for (let j = 0; j < k; j++) {
      let q = 0, r = 0;
      for (let i = 0; i < p; i++) { const v = A[i][j]; q += v ** 4; r += v * v; }
      s += (p * q - r * r) / (p * p);
    }
    return s;
  };
  let last = -Infinity;
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    for (let j = 0; j < k - 1; j++) for (let l = j + 1; l < k; l++) {
      let sU = 0, sV = 0, sUU = 0, sVV = 0, sUV = 0;
      for (let i = 0; i < p; i++) {
        const x = A[i][j], y = A[i][l];
        const u = x * x - y * y, v = 2 * x * y;
        sU += u; sV += v; sUU += u * u; sVV += v * v; sUV += u * v;
      }
      const num = 2 * (p * sUV - sU * sV), den = p * (sUU - sVV) - (sU * sU - sV * sV);
      if (Math.abs(num) < 1e-14 && Math.abs(den) < 1e-14) continue;
      const phi = Math.atan2(num, den) / 4;
      if (Math.abs(phi) < 1e-13) continue;
      const c = Math.cos(phi), s = Math.sin(phi);
      for (let i = 0; i < p; i++) {
        const x = A[i][j], y = A[i][l];
        A[i][j] = c * x + s * y;
        A[i][l] = -s * x + c * y;
      }
    }
    const now = criterion();
    if (now - last < 1e-13 * Math.max(1, Math.abs(now))) break;
    last = now;
  }
  return A;
}

export function factorAnalysis(columns: { name: string; values: (number | null | undefined)[] }[], opts: { method?: "pca" | "principal_axis"; factors?: number; rotation?: "none" | "varimax" } = {}): FactorResult | { error: string } {
  const method = opts.method ?? "pca";
  const p = columns.length;
  if (p < 2) return { error: "needs at least two variables" };
  // complete cases only
  const n = columns[0].values.length;
  const keep = Array.from({ length: n }, (_, i) => i).filter((i) => columns.every((c) => c.values[i] != null && Number.isFinite(c.values[i] as number)));
  if (keep.length < p + 2) return { error: `needs more complete cases (${keep.length}) than variables (${p})` };
  const data = keep.map((i) => columns.map((c) => c.values[i] as number));
  const z = standardize(data).rows;
  const corr = correlationMatrix(columns.map((c, j) => ({ name: c.name, values: keep.map((i) => c.values[i]) })));
  let R: Matrix = corr.r.map((row) => row.map((v) => v ?? 0));
  /* the correlation matrix with unities on the diagonal, kept before principal_axis reduces it in place (audit S4) */
  const R0 = R.map((row) => row.slice());
  if (method === "principal_axis") {
    // replace the diagonal with squared multiple correlations (communality estimates)
    const inv = inverse(R);
    if (inv) R = R.map((row, i) => row.map((v, j) => (i === j ? 1 - 1 / inv[i][i] : v)));
  }
  const eig = symmetricEigen(R);
  /*
   * Reported eigenvalues, "% of variance" and the Kaiser factor count all
   * come from the UNREDUCED correlation matrix — SPSS's "Initial Eigenvalues"
   * column (audit S4).
   *
   * For principal_axis the matrix that is decomposed for the loadings has SMC
   * communalities on its diagonal, so its trace is Σ SMC rather than p and
   * its lower eigenvalues are negative. Dividing those by p anyway produced
   * six negative "% of variance" entries and a cumulative that FELL from
   * 60.3% to 52.8% as factors were added, rendered straight into the
   * "Eigenvalues and variance explained" table. The loadings still come from
   * the reduced matrix — that is what makes this principal axis and not PCA.
   * For method "pca" nothing is reduced, so nothing here changes.
   */
  const initial = method === "principal_axis" ? symmetricEigen(R0).values : eig.values;
  const total = p;
  /*
   * `opts.factors` comes straight from an analysis definition and was never
   * checked against the number of variables (audit S11). `loadings` is built
   * by `.slice(0, factors)` and so could not exceed p, but the scores below
   * read `loadings[k][f]` for every requested f — so `factors: 9` on eight
   * variables produced 400 non-finite score entries, and `factors: -1` gave
   * seven columns of loadings against none of scores.
   */
  const factors = Math.min(p, Math.max(1, Math.round(opts.factors ?? Math.max(1, initial.filter((v) => v > 1).length))));
  let loadings: Matrix = columns.map((_, i) => eig.vectors[i].slice(0, factors).map((v, f) => v * Math.sqrt(Math.max(eig.values[f], 0))));
  const rotation = opts.rotation ?? (factors > 1 ? "varimax" : "none");
  if (rotation === "varimax") loadings = varimax(loadings);
  // sign convention: the largest absolute loading in each factor is positive
  for (let f = 0; f < factors; f++) {
    let big = 0; for (let i = 0; i < p; i++) if (Math.abs(loadings[i][f]) > Math.abs(loadings[big][f])) big = i;
    if (loadings[big][f] < 0) for (let i = 0; i < p; i++) loadings[i][f] = -loadings[i][f];
  }
  const communalities = loadings.map((row) => row.reduce((t, v) => t + v * v, 0));
  /*
   * Factor scores by the regression (Thurstone) method: F = Z · R⁻¹ · Λ, on the data's own correlation matrix R. It
   * used to be Z · Λ divided by the MEAN communality, which gives a factor a variance that depends on the other
   * factors (S-12). For principal components this is Z·V/√λ, whose variance is exactly one. A singular R (a variable
   * that is a copy of another) falls back to dividing each factor by its own sum of squared loadings, which is the same
   * thing for components.
   */
  const corrFull: Matrix = corr.r.map((row) => row.map((v) => v ?? 0));
  const corrInv = inverse(corrFull);
  const scoreWeights: Matrix = corrInv
    ? corrInv.map((rowInv) => Array.from({ length: factors }, (_, f) => rowInv.reduce((t, v, k) => t + v * loadings[k][f], 0)))
    : loadings.map((row) => row.map((v, f) => v / Math.max(1e-9, loadings.reduce((t, r) => t + r[f] * r[f], 0))));
  const scores = z.map((row) => Array.from({ length: factors }, (_, f) => row.reduce((t, v, i) => t + v * scoreWeights[i][f], 0)));
  // KMO from the anti-image correlation matrix
  let kmo: number | null = null;
  const inv = corrInv;
  if (inv) {
    let r2 = 0, q2 = 0;
    for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) {
      if (i === j) continue;
      const rij = corr.r[i][j] ?? 0;
      const qij = -inv[i][j] / Math.sqrt(inv[i][i] * inv[j][j]);
      r2 += rij * rij; q2 += qij * qij;
    }
    kmo = r2 + q2 ? r2 / (r2 + q2) : null;
  }
  return {
    method, variables: columns.map((c) => c.name), eigenvalues: initial,
    explained: initial.map((v) => (v / total) * 100),
    cumulative: initial.reduce<number[]>((acc, v) => [...acc, (acc.at(-1) ?? 0) + (v / total) * 100], []),
    loadings, factors, rotation, kmo, scores, cases: keep, communalities,
  };
}

/* ------------------------------------------------------------ reliability */

export interface ReliabilityResult {
  alpha: number | null;
  standardizedAlpha: number | null;
  items: number;
  n: number;
  itemTotal: { name: string; correlation: number | null; alphaIfDeleted: number | null; mean: number; sd: number }[];
  interItem: (number | null)[][];
  meanInterItem: number | null;
}

export function cronbachAlpha(columns: { name: string; values: (number | null | undefined)[] }[]): ReliabilityResult {
  const p = columns.length;
  const n = columns[0]?.values.length ?? 0;
  const keep = Array.from({ length: n }, (_, i) => i).filter((i) => columns.every((c) => c.values[i] != null && Number.isFinite(c.values[i] as number)));
  const data = keep.map((i) => columns.map((c) => c.values[i] as number));
  const alphaOf = (cols: number[]) => {
    if (cols.length < 2 || data.length < 2) return null;
    const totals = data.map((r) => cols.reduce((t, j) => t + r[j], 0));
    const varOf = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return xs.reduce((t, x) => t + (x - m) ** 2, 0) / (xs.length - 1); };
    const itemVar = cols.reduce((t, j) => t + varOf(data.map((r) => r[j])), 0);
    const totVar = varOf(totals);
    return totVar ? (cols.length / (cols.length - 1)) * (1 - itemVar / totVar) : null;
  };
  const all = columns.map((_, j) => j);
  const inter = correlationMatrix(columns.map((c) => ({ name: c.name, values: keep.map((i) => c.values[i]) }))).r;
  const offDiag: number[] = [];
  for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) if (i !== j && inter[i][j] != null) offDiag.push(inter[i][j] as number);
  const rBar = offDiag.length ? offDiag.reduce((a, b) => a + b, 0) / offDiag.length : null;
  return {
    alpha: alphaOf(all), standardizedAlpha: rBar == null ? null : (p * rBar) / (1 + (p - 1) * rBar), items: p, n: data.length,
    itemTotal: columns.map((c, j) => {
      const xs = data.map((r) => r[j]);
      const rest = data.map((r) => all.filter((x) => x !== j).reduce((t, x) => t + r[x], 0));
      const m = xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
      return { name: c.name, correlation: pearson(xs, rest), alphaIfDeleted: alphaOf(all.filter((x) => x !== j)), mean: m, sd: Math.sqrt(xs.reduce((t, x) => t + (x - m) ** 2, 0) / Math.max(1, xs.length - 1)) };
    }),
    interItem: inter, meanInterItem: rBar,
  };
}

/* ------------------------------------------------------------ weighting */

export interface RimTarget { variable: string; targets: Record<string, number> /* category → target share (0–1 or %) */ }
export interface WeightingResult {
  weights: number[];
  iterations: number;
  converged: boolean;
  /**
   * Whether the declared cap holds on the weights actually returned (audit
   * S10). False only when the bounds cannot be met at mean 1 at all — they
   * exclude 1, or every weight is pinned to one of them.
   */
  capFeasible: boolean;
  efficiency: number;
  designEffect: number;
  min: number; max: number;
  achieved: { variable: string; category: string; target: number; achieved: number }[];
}

/**
 * BRING THE WEIGHTS TO MEAN 1 WITHOUT BREAKING THE CAP (audit S10).
 *
 * The raking loop caps each weight and then divides the vector by its mean,
 * which undoes the cap it just applied: 95 cases of "A" and 5 of "B" against
 * targets of 10% and 90% with `cap: [0.2, 5]` returned a maximum of 11.36 —
 * 2.27× the declared bound — because after capping the mean was 0.44 and
 * 5/0.44 is 11.36. The weights a caller receives are the ones that end up in
 * every base and every effective n, so the bound has to hold on those.
 *
 * Trim and redistribute, the standard method: clip to the bounds, then bring
 * the mean back to 1 by moving only the weights that are NOT sitting on a
 * bound, and repeat. The fixed point has mean exactly 1 with every weight
 * inside the cap, and it exists whenever lo ≤ 1 ≤ hi. When it does not —
 * bounds that exclude 1, or every weight pinned — the weights are returned
 * clipped, and `capFeasible` says so rather than quietly breaching either
 * the cap or the normalisation.
 */
function normaliseWithinCap(w: number[], lo: number, hi: number, maxRounds = 50): { w: number[]; feasible: boolean } {
  const n = w.length;
  const clip = (xs: number[]) => xs.map((x) => Math.min(hi, Math.max(lo, x)));
  if (!n) return { w, feasible: true };
  if (!(lo <= 1 && 1 <= hi)) return { w: clip(w), feasible: false };
  let out = w;
  for (let round = 0; round < maxRounds; round++) {
    out = clip(out);
    const sum = out.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - n) <= 1e-9 * n) return { w: out, feasible: true };
    let freeSum = 0, pinnedSum = 0;
    for (const x of out) { if (x > lo + 1e-12 && x < hi - 1e-12) freeSum += x; else pinnedSum += x; }
    const f = freeSum > 0 ? (n - pinnedSum) / freeSum : NaN;
    if (!Number.isFinite(f) || f <= 0) return { w: out, feasible: false };
    out = out.map((x) => (x > lo + 1e-12 && x < hi - 1e-12 ? x * f : x));
  }
  return { w: clip(out), feasible: false };
}

/**
 * Rim weighting (iterative proportional fitting / raking). `cases[i][variable]`
 * is the category of case i. One target dimension = cell weighting.
 */
export function rimWeights(cases: Record<string, string | null | undefined>[], targets: RimTarget[], opts: { maxIter?: number; cap?: [number, number] } = {}): WeightingResult {
  const n = cases.length;
  let w = new Array(n).fill(1);
  const norm = (t: Record<string, number>) => { const s = Object.values(t).reduce((a, b) => a + b, 0); return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, s ? v / s : 0])); };
  const dims = targets.map((t) => ({ variable: t.variable, targets: norm(t.targets) }));
  let iter = 0, converged = false;
  const [lo, hi] = opts.cap ?? [0.2, 5];
  for (iter = 0; iter < (opts.maxIter ?? 100); iter++) {
    let maxChange = 0;
    for (const d of dims) {
      const totals: Record<string, number> = {};
      let W = 0;
      cases.forEach((c, i) => { const cat = c[d.variable]; if (cat == null) return; totals[String(cat)] = (totals[String(cat)] ?? 0) + w[i]; W += w[i]; });
      cases.forEach((c, i) => {
        const cat = c[d.variable]; if (cat == null) return;
        const cur = totals[String(cat)] ?? 0; const target = d.targets[String(cat)];
        if (target == null || !cur) return;
        const f = (target * W) / cur;
        const nw = Math.min(hi, Math.max(lo, w[i] * f));
        maxChange = Math.max(maxChange, Math.abs(nw - w[i]));
        w[i] = nw;
      });
    }
    // rescale to mean 1
    const mean = w.reduce((a, b) => a + b, 0) / n;
    w = w.map((x) => x / mean);
    if (maxChange < 1e-6) { converged = true; break; }
  }
  /*
   * The cap is enforced on what is returned, before anything is measured
   * from it: the design effect, the achieved margins and the min/max below
   * all have to describe the weights the caller actually gets. On a problem
   * the raking solves cleanly no weight sits on a bound and this is a no-op.
   */
  const capped = normaliseWithinCap(w, lo, hi);
  w = capped.w;
  const sumW = w.reduce((a, b) => a + b, 0), sumW2 = w.reduce((a, b) => a + b * b, 0);
  const deff = (n * sumW2) / (sumW * sumW);
  const achieved: WeightingResult["achieved"] = [];
  for (const d of dims) {
    const totals: Record<string, number> = {}; let W = 0;
    cases.forEach((c, i) => { const cat = c[d.variable]; if (cat == null) return; totals[String(cat)] = (totals[String(cat)] ?? 0) + w[i]; W += w[i]; });
    for (const [cat, t] of Object.entries(d.targets)) achieved.push({ variable: d.variable, category: cat, target: t, achieved: W ? (totals[cat] ?? 0) / W : 0 });
  }
  let min = Infinity, max = -Infinity;
  for (const x of w) { if (x < min) min = x; if (x > max) max = x; }
  return { weights: w, iterations: iter + 1, converged, capFeasible: capped.feasible, efficiency: 1 / deff, designEffect: deff, min, max, achieved };
}
