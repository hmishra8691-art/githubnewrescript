import { symmetricEigen, zeros } from "./matrix.js";
import { chiSquareP } from "./distributions.js";

/**
 * CORRESPONDENCE ANALYSIS (Level 5 roadmap M7, Phase 3 — 2026-12-03): the map behind "which brands go with which
 * attributes". A crosstab of counts is turned into points for its rows and its columns in a few dimensions, so that
 * rows with similar profiles sit together, columns with similar profiles sit together, and the distances are
 * chi-square distances.
 *
 *     P = N / n,  r = row masses,  c = column masses
 *     S = D_r^{-1/2} (P − r cᵀ) D_c^{-1/2}                    the standardised residuals
 *     S = U Σ Vᵀ                                              (from the eigen-decomposition of SᵀS)
 *     rows  F = D_r^{-1/2} U Σ     columns  G = D_c^{-1/2} V Σ   principal coordinates
 *
 * Total inertia = Σ σ² = χ² / n. Each dimension's share of it says how much of the table's association the map
 * shows; a point's quality (cos²) says how well the map places that point; its contribution says how much it shapes
 * a dimension. The sign of a dimension is arbitrary: here each is turned so that its largest column coordinate is
 * positive, so the same table always gives the same picture.
 *
 * In the symmetric map (both sets in principal coordinates) distances WITHIN rows and WITHIN columns can be read;
 * the distance between a row point and a column point cannot, only their direction from the centre.
 */
export interface CaPoint { label: string; mass: number; coords: number[]; /** share of this point's inertia shown by each dimension */ cos2: number[]; /** share of each dimension's inertia due to this point */ contribution: number[]; inertia: number }
export interface CorrespondenceResult {
  n: number;
  totalInertia: number;
  chiSquare: number; df: number; p: number;
  /** per dimension: singular value, principal inertia (eigenvalue), share of the total */
  dimensions: { singular: number; inertia: number; share: number; cumulative: number }[];
  rows: CaPoint[];
  columns: CaPoint[];
  /** rows or columns dropped because nobody was in them */
  dropped: string[];
}

export function correspondence(table: number[][], rowLabels: string[], colLabels: string[], dims = 2): CorrespondenceResult | { error: string } {
  if (!table.length || !table[0]?.length) return { error: "the table is empty" };
  if (table.some((r) => r.some((v) => !(v >= 0) || !Number.isFinite(v)))) return { error: "the table must hold counts" };
  const rowT = table.map((r) => r.reduce((a, b) => a + b, 0)), colT = table[0]!.map((_, j) => table.reduce((s, r) => s + r[j]!, 0));
  const ri = rowT.map((t, i) => (t > 0 ? i : -1)).filter((i) => i >= 0), ci = colT.map((t, j) => (t > 0 ? j : -1)).filter((j) => j >= 0);
  const dropped = [...rowLabels.filter((_, i) => !ri.includes(i)), ...colLabels.filter((_, j) => !ci.includes(j))];
  const N = ri.map((i) => ci.map((j) => table[i]![j]!));
  const I = N.length, J = N[0]?.length ?? 0;
  if (I < 2 || J < 2) return { error: "a map needs at least two rows and two columns with answers" };
  const n = N.flat().reduce((a, b) => a + b, 0);
  const r = N.map((row) => row.reduce((a, b) => a + b, 0) / n), c = N[0]!.map((_, j) => N.reduce((s, row) => s + row[j]!, 0) / n);
  const S = N.map((row, i) => row.map((v, j) => (v / n - r[i]! * c[j]!) / Math.sqrt(r[i]! * c[j]!)));
  const StS = zeros(J, J);
  for (let a = 0; a < J; a++) for (let b = a; b < J; b++) { let s = 0; for (let i = 0; i < I; i++) s += S[i]![a]! * S[i]![b]!; StS[a]![b] = StS[b]![a] = s; }
  const eig = symmetricEigen(StS);
  const order = eig.values.map((v, k) => [v, k] as const).sort((a, b) => b[0] - a[0]);
  const K = Math.min(I - 1, J - 1);
  const total = order.slice(0, K).reduce((s, [v]) => s + Math.max(0, v), 0);
  if (!(total > 1e-14)) return { error: "the rows all have the same profile: there is no association to map" };
  const use = Math.max(1, Math.min(dims, K));
  const dimsOut: CorrespondenceResult["dimensions"] = []; let cum = 0;
  const V: number[][] = [], U: number[][] = [], sig: number[] = [];
  for (let k = 0; k < K; k++) {
    const [val, at] = order[k]!; const lam = Math.max(0, val), s = Math.sqrt(lam);
    cum += lam; dimsOut.push({ singular: s, inertia: lam, share: lam / total, cumulative: cum / total });
    if (k >= use) continue;
    let v = eig.vectors.map((row) => row[at]!);
    /* the sign: the largest column coordinate positive (ties: the first) */
    let big = 0; for (let j = 1; j < J; j++) if (Math.abs(v[j]! / Math.sqrt(c[j]!)) > Math.abs(v[big]! / Math.sqrt(c[big]!)) + 1e-12) big = j;
    if (v[big]! < 0) v = v.map((x) => -x);
    const u = S.map((row) => (s > 1e-12 ? row.reduce((t, x, j) => t + x * v[j]!, 0) / s : 0));
    V.push(v); U.push(u); sig.push(s);
  }
  const point = (label: string, mass: number, k2coords: number[], resid: number[]): CaPoint => {
    const inertia = resid.reduce((t, x) => t + x * x, 0);
    return { label, mass, coords: k2coords, inertia, cos2: k2coords.map((f) => (inertia > 1e-15 ? (mass * f * f) / inertia : 0)), contribution: k2coords.map((f, k) => (sig[k]! > 1e-12 ? (mass * f * f) / (sig[k]! * sig[k]!) : 0)) };
  };
  const rows = ri.map((orig, i) => point(rowLabels[orig] ?? String(orig), r[i]!, U.map((u, k) => (u[i]! * sig[k]!) / Math.sqrt(r[i]!)), S[i]!));
  const columns = ci.map((orig, j) => point(colLabels[orig] ?? String(orig), c[j]!, V.map((v, k) => (v[j]! * sig[k]!) / Math.sqrt(c[j]!)), S.map((row) => row[j]!)));
  const chi = total * n, df = (I - 1) * (J - 1);
  return { n, totalInertia: total, chiSquare: chi, df, p: chiSquareP(chi, df), dimensions: dimsOut, rows, columns, dropped };
}
