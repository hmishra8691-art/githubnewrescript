import { test } from "node:test";
import assert from "node:assert/strict";
import { qSortDistribution, qSortLabels, lintQSort, bucketProblems, isQSort } from "./bucketRules.js";

test("a forced distribution is symmetric, peaks in the middle, and holds every statement", () => {
  for (const [n, k] of [[9, 5], [16, 7], [25, 7], [25, 9], [30, 9], [36, 9], [40, 9], [40, 11], [47, 11], [60, 13], [13, 13], [10, 9]] as const) {
    const d = qSortDistribution(n, k);
    assert.equal(d.length, k, `${n}/${k}`);
    assert.equal(d.reduce((a, b) => a + b, 0), n, `${n} over ${k}: ${d}`);
    assert.deepEqual(d, [...d].reverse(), `${n}/${k} symmetric: ${d}`);
    assert.ok(d.every((c) => c >= 1), `${n}/${k} no empty pile: ${d}`);
    const mid = (k - 1) / 2;
    for (let i = 0; i < mid; i++) assert.ok(d[i] <= d[i + 1], `${n}/${k} rises to the middle: ${d}`);
  }
  assert.deepEqual(qSortDistribution(25, 9), [1, 2, 3, 4, 5, 4, 3, 2, 1]);
  assert.deepEqual(qSortDistribution(4, 9), [], "fewer statements than piles has no distribution");
  assert.equal(qSortDistribution(20, 6).length, 7, "an even number of piles is made odd, so there is a middle");
});

test("pile labels run from −k to +k with the ends named", () => {
  assert.deepEqual(qSortLabels(5), [{ code: -2, label: "−2 Most disagree" }, { code: -1, label: "−1" }, { code: 0, label: "0" }, { code: 1, label: "+1" }, { code: 2, label: "+2 Most agree" }]);
});

const q = (exact: boolean, caps: number[], rows = 4) => ({
  code: "QS", required: true, settings: { bucketExact: exact } as never,
  options: caps.map((c, i) => ({ code: i - 1, label: `P${i}`, meta: { capacity: c } })) as never,
  rows: Array.from({ length: rows }, (_, i) => ({ code: `s${i + 1}`, label: `S${i + 1}` })) as never,
});

test("a Q-sort is finished only when every pile holds exactly its number", () => {
  const sort = q(true, [1, 2, 1]);
  assert.ok(isQSort(sort.settings));
  assert.deepEqual(bucketProblems(sort, { s1: -1, s2: 0, s3: 0, s4: 1 }), []);
  assert.deepEqual(bucketProblems(sort, { s1: -1, s2: 0, s3: 1 }), ["“P1” needs exactly 2 items — it has 1."]);
  assert.deepEqual(bucketProblems(sort, { s1: 0, s2: 0 }), ["“P0” needs exactly 1 item — it has 0.", "“P2” needs exactly 1 item — it has 0."]);
  /* the same answer on an ordinary bucket sort with the same capacities is allowed */
  assert.deepEqual(bucketProblems(q(false, [1, 2, 1]), { s1: -1, s2: 0, s3: 1 }), []);
});

test("set-up: the piles must hold as many as there are statements", () => {
  assert.deepEqual(lintQSort(q(true, [1, 2, 1])), []);
  assert.match(lintQSort(q(true, [1, 2, 1], 6))[0], /hold 4 in all but there are 6 statements/);
  assert.deepEqual(lintQSort(q(false, [1, 2, 1], 6)), []);
  const open = q(true, [1, 2, 1]); (open.options as { meta?: unknown }[])[1].meta = {};
  assert.match(lintQSort(open)[0], /needs a capacity on every pile/);
});
