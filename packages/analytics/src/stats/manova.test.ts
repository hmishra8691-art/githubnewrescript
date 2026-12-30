import { test } from "node:test";
import assert from "node:assert/strict";
import { boxM, manova, type BoxMResult, type ManovaResult } from "./manova.js";
import { manova, type ManovaResult } from "./manova.js";

/*
 * Reference values: the same deterministic data pushed through an independent implementation (numpy's general
 * eigen-solver on E⁻¹H and scipy's F distribution), 2026-12. The data is a formula, so both sides build it alike.
 */
const data = (N: number, g: number) => {
  const groups: number[][][] = Array.from({ length: g }, () => []);
  for (let i = 0; i < N; i++) {
    const k = i % g;
    const y1 = k * 0.8 + Math.sin(i * 1.3) * 2;
    const y2 = -0.5 * k + Math.cos(i * 0.7) * 1.5 + 0.3 * y1;
    const y3 = Math.sin(i * 2.1) + 0.05 * (i % 7);
    groups[k].push([y1, y2, y3]);
  }
  return groups;
};
const near = (a: number, b: number, rel = 2e-5) => assert.ok(Math.abs(a - b) <= Math.max(Math.abs(b) * rel, 1e-9), `${a} vs ${b}`);
const check = (r: ManovaResult, ref: [number, number, number, number, number][]) => r.statistics.forEach((s, i) => {
  near(s.value, ref[i][0]); near(s.f, ref[i][1]); near(s.df1, ref[i][2]); near(s.df2, ref[i][3]);
  /* a p this small is compared on its order of magnitude; otherwise to 4 significant figures */
  if (ref[i][4] < 1e-12) assert.ok(s.p < 1e-10, `${s.name} p ${s.p}`); else near(s.p, ref[i][4], 5e-4);
});

test("four groups, three outcomes: the four statistics, their F approximations and p values", () => {
  const r = manova(data(61, 4)) as ManovaResult;
  assert.equal(r.n, 61); assert.equal(r.dfHypothesis, 3); assert.equal(r.dfError, 57);
  near(r.eigenvalues[0], 0.888688, 1e-5);
  check(r, [[0.528743, 4.45675, 9, 134.006, 3.99938e-05], [0.471901, 3.54658, 9, 171, 0.000464707], [0.890059, 5.30739, 9, 161, 2.43205e-06], [0.888688, 16.8851, 3, 57, 5.74532e-08]]);
  assert.ok(r.statistics[3].bound, "Roy's F is an upper bound and says so");
});

test("two groups: the four statistics agree (Hotelling's T²)", () => {
  const r = manova(data(40, 2)) as ManovaResult;
  check(r, [[0.840211, 2.28213, 3, 36, 0.0956654], [0.159789, 2.28213, 3, 36, 0.0956654], [0.190177, 2.28213, 3, 36, 0.0956654], [0.190177, 2.28213, 3, 36, 0.0956654]]);
  assert.equal(new Set(r.statistics.map((s) => s.p.toFixed(8))).size, 1);
});

test("a very large effect", () => {
  const r = manova(data(60, 3)) as ManovaResult;
  check(r, [[0.0220639, 105.091, 6, 110, 3.29104e-43], [1.18641, 27.2206, 6, 112, 7.94544e-20], [34.8742, 313.868, 6, 108, 6.20297e-66], [34.6011, 645.887, 3, 56, 2.16189e-43]]);
  assert.deepEqual(r.groupN, [20, 20, 20]); assert.equal(r.unbalanced, false);
});

test("it refuses what it cannot test", () => {
  assert.match((manova([data(40, 2)[0]]) as { error: string }).error, /at least two groups/);
  assert.match((manova([[[1], [2]], [[2], [3]]]) as { error: string }).error, /at least two outcomes/);
  assert.match((manova([[[1, 2]], [[2, 3], [3, 5]]]) as { error: string }).error, /at least two complete cases/);
  assert.match((manova([[[1, 2, 3], [2, 1, 4]], [[2, 3, 1], [3, 5, 2]]]) as { error: string }).error, /Too few cases/);
  /* the third outcome is the sum of the first two */
  const dep = data(60, 3).map((g) => g.map(([a, b]) => [a, b, a + b]));
  assert.match((manova(dep) as { error: string }).error, /linear combinations/);
});

test("Box's M against the same independent implementation", () => {
  for (const [N, g, m, chi, df, p] of [[61, 4, 3.50045, 3.16749, 18, 0.999958], [40, 2, 0.498736, 0.456081, 6, 0.998333], [60, 3, 2.82733, 2.61239, 12, 0.997717]] as const) {
    const r = boxM(data(N, g)) as BoxMResult;
    near(r.m, m); near(r.chi2, chi); assert.equal(r.df, df); near(r.p, p, 1e-4);
  }
  /* covariances that plainly differ: the second group is the first stretched tenfold on one outcome */
  const a = data(60, 2)[0], b = data(60, 2)[1].map(([x, y, z]) => [x * 10, y, z]);
  assert.ok((boxM([a, b]) as BoxMResult).p < 0.001);
  assert.match((boxM([[[1, 2, 3], [2, 1, 4], [3, 3, 3]], data(40, 2)[1]]) as { error: string }).error, /more cases than outcomes in every group; 1 group has 3 or fewer/);
});
