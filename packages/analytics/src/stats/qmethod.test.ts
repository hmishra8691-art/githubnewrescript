import { test } from "node:test";
import assert from "node:assert/strict";
import { qMethod, factorArray, type QResult } from "./qmethod.js";

/*
 * Two viewpoints written out by hand over 16 statements (piles −3 … +3 holding 1 2 3 4 3 2 1), and 12 people: six
 * sort like viewpoint A, six like viewpoint B, each with a couple of neighbouring statements swapped. The analysis
 * should find two factors, put each person on their own viewpoint, and give back the two orders.
 */
const A = [3, 2, 2, 1, 1, 1, 0, 0, 0, 0, -1, -1, -1, -2, -2, -3];
const B = [-3, -2, -1, 0, 1, 2, 0, -1, 3, 0, 2, -2, 1, 0, -1, 1];
const swap = (s: number[], i: number, j: number) => { const o = [...s]; [o[i], o[j]] = [o[j], o[i]]; return o; };
const people = [
  A, swap(A, 0, 1), swap(A, 3, 6), swap(swap(A, 10, 13), 1, 3), swap(A, 14, 15), swap(A, 6, 10),
  B, swap(B, 0, 1), swap(B, 8, 5), swap(swap(B, 2, 3), 9, 12), swap(B, 11, 14), swap(B, 4, 6),
];
const corr = (a: number[], b: number[]) => { const n = a.length, ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n; let ab = 0, aa = 0, bb = 0; for (let i = 0; i < n; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; } return ab / Math.sqrt(aa * bb); };

test("two viewpoints are found, and each person is put on their own", () => {
  const r = qMethod(people) as QResult;
  assert.equal(r.factors.length, 2);
  assert.equal(r.critical, 2.58 / 4);
  const fa = r.flagged[0], fb = r.flagged[6];
  assert.notEqual(fa, fb); assert.ok(fa >= 0 && fb >= 0);
  assert.deepEqual(r.flagged.slice(0, 6), new Array(6).fill(fa)); assert.deepEqual(r.flagged.slice(6), new Array(6).fill(fb));
  assert.ok(r.loadings.slice(0, 6).every((row) => row[fa] > 0.8 && Math.abs(row[fb]) < 0.45), JSON.stringify(r.loadings.slice(0, 6)));
  /* the eigenvalues of the person correlation matrix sum to the number of persons */
  const full = qMethod(people, { factors: 7 }) as QResult;
  assert.ok(Math.abs(full.eigenvalues.slice(0, 10).reduce((a, b) => a + b, 0) - 12) < 2.5 && full.eigenvalues[0] > full.eigenvalues[1]);
  assert.ok(r.factors[fa].reliability > 0.95 && r.factors[fa].defining.length === 6);
});

test("each factor's statement scores give back the viewpoint's order, and its array is a sort in the forced distribution", () => {
  const r = qMethod(people) as QResult;
  const fa = r.flagged[0], fb = r.flagged[6];
  assert.ok(corr(r.factors[fa].z as number[], A) > 0.97, String(corr(r.factors[fa].z as number[], A)));
  assert.ok(corr(r.factors[fb].z as number[], B) > 0.97);
  const arr = factorArray(r.factors[fa].z, A) as number[];
  assert.deepEqual([...arr].sort((x, y) => x - y), [...A].sort((x, y) => x - y), "the array uses exactly the piles of the distribution");
  assert.equal(arr[0], 3); assert.equal(arr[15], -3);
  /* z scores are standardised over the statements */
  const z = r.factors[fa].z as number[];
  assert.ok(Math.abs(z.reduce((a, b) => a + b, 0)) < 1e-9 && Math.abs(z.reduce((t, x) => t + x * x, 0) / 16 - 1) < 1e-9);
});

test("statements the viewpoints place far apart distinguish them; ones they place alike are consensus", () => {
  const r = qMethod(people) as QResult;
  /* statement 1: +3 for A, −3 for B; statement 7: 0 for both */
  assert.equal(r.distinguishing[0].length, 2, "it sets each viewpoint apart from the other");
  assert.equal(r.consensus[0], false);
  assert.equal(r.consensus[6], true); assert.deepEqual(r.distinguishing[6], []);
  assert.ok(Math.abs(r.factorCorrelations[0][1] as number) < 0.5);
});

test("a sort that goes the other way round loads negatively and still counts — upside down", () => {
  const r = qMethod([...people.slice(0, 6), A.map((x) => -x), ...people.slice(6)]) as QResult;
  const fa = r.flagged[0];
  assert.equal(r.flagged[6], fa); assert.ok(r.loadings[6][fa] < -0.8);
  assert.ok(corr(r.factors[fa].z as number[], A) > 0.97, "the mirrored sort strengthens the same order instead of cancelling it");
});

test("it refuses what it cannot analyse, in words", () => {
  assert.match((qMethod([A, B]) as { error: string }).error, /at least three complete sorts/);
  assert.match((qMethod([[1, 2, 3], [1, 2, 3], [3, 2, 1]]) as { error: string }).error, /at least five statements/);
  assert.match((qMethod([A, B, A.map(() => 0)]) as { error: string }).error, /1 sort puts every statement in the same pile/);
  assert.match((qMethod([A, B, [...A.slice(0, 15), NaN]]) as { error: string }).error, /must place every statement/);
  assert.deepEqual(factorArray([null, 1], [0, 1]), [null, null]);
});
