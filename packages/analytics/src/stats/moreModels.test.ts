import { test } from "node:test";
import assert from "node:assert/strict";
import { ordinalLogistic } from "./ordinal.js";
import { ORDINAL_ROWS } from "./ordinalFixture.js";
import { correspondence } from "./correspondence.js";
import { logistic } from "./regression.js";
import { chiSquare } from "./tests.js";

/** M7: more models. Reference values come from independent software, named at each test. */
const near = (a: number, b: number, tol: number, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} vs ${b}`);
const x1 = ORDINAL_ROWS.map((r) => r[0]), x2 = ORDINAL_ROWS.map((r) => r[1]), y = ORDINAL_ROWS.map((r) => r[2]);
const LEVELS = ["Poor", "Fair", "Good", "Excellent"];
const SPEC = { predictors: [{ name: "x1", values: x1 }, { name: "x2", values: x2 }] };

test("ordinal logistic: estimates, standard errors, cuts and log-likelihood match statsmodels' OrderedModel", () => {
  const fit = ordinalLogistic(y, LEVELS, SPEC);
  assert.ok(!("error" in fit), JSON.stringify(fit));
  assert.equal(fit.n, 300); assert.deepEqual(fit.counts, [92, 82, 69, 57]); assert.equal(fit.converged, true);
  /* statsmodels 0.15, OrderedModel(y, [x1, x2], distr="logit") on the same rows */
  near(fit.coefficients[0]!.estimate, 0.98836842, 2e-4, "β x1"); near(fit.coefficients[1]!.estimate, -0.64747693, 2e-4, "β x2");
  near(fit.coefficients[0]!.se!, 0.12374881, 1e-3, "se x1"); near(fit.coefficients[1]!.se!, 0.2169822, 1e-3, "se x2");
  [-1.26751486, 0.13341583, 1.454133].forEach((t, j) => near(fit.thresholds[j]!.estimate, t, 3e-4, `θ${j + 1}`));
  near(fit.logLikelihood, -370.3806452994034, 1e-4, "log-likelihood");
  near(fit.nullLogLikelihood, -411.1719439488996, 1e-8, "null log-likelihood");
  near(fit.lrChiSquare, 2 * (411.1719439488996 - 370.3806452994034), 1e-3); assert.equal(fit.lrDf, 2); assert.ok(fit.lrP < 1e-10);
  near(fit.coefficients[0]!.oddsRatio!, Math.exp(0.98836842), 1e-3);
  assert.deepEqual(fit.thresholds.map((t) => t.between.join("|")), ["Poor|Fair", "Fair|Good", "Good|Excellent"]);
  /* the data were drawn from a proportional-odds model: the check flags nothing */
  assert.ok(fit.parallel.every((p) => !p.flagged), JSON.stringify(fit.parallel.map((p) => p.maxGapInSe)));
  assert.equal(fit.parallel[0]!.byCut.length, 3);
});

test("ordinal logistic: it recovers the parameters the data were drawn with, within two standard errors", () => {
  const fit = ordinalLogistic(y, LEVELS, SPEC);
  assert.ok(!("error" in fit));
  near(fit.coefficients[0]!.estimate, 0.9, 2 * fit.coefficients[0]!.se!); near(fit.coefficients[1]!.estimate, -0.7, 2 * fit.coefficients[1]!.se!);
  [-1.2, 0.1, 1.4].forEach((t, j) => near(fit.thresholds[j]!.estimate, t, 2 * fit.thresholds[j]!.se!));
});

test("ordinal logistic: a predictor that pushes people to both ends violates proportional odds, and the check flags it", () => {
  /* x2 pushes people out of the middle towards BOTH ends: it has opposite effects at the low and the high cut */
  let s = 7; const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  const g = Array.from({ length: 600 }, (_, i) => i % 2), yy = g.map((v) => { const u = rnd(); return v ? (u < 0.42 ? 0 : u < 0.58 ? 1 : 2) : (u < 0.15 ? 0 : u < 0.85 ? 1 : 2); });
  const fit = ordinalLogistic(yy, ["Low", "Mid", "High"], { predictors: [{ name: "g", values: g }] });
  assert.ok(!("error" in fit));
  assert.equal(fit.parallel[0]!.flagged, true, `gap ${fit.parallel[0]!.maxGapInSe}`);
  const [lo, hi] = fit.parallel[0]!.byCut;
  assert.ok(lo!.estimate! < 0 && hi!.estimate! > 0, "the two cuts disagree in sign");
});

test("ordinal logistic: refusals — two levels, no variation, collinear predictors, too few cases, an empty level is dropped", () => {
  assert.match((ordinalLogistic(y.map((v) => Math.min(v, 1)), LEVELS, SPEC) as { error: string }).error, /only two levels.*logistic/);
  assert.match((ordinalLogistic(y.map(() => 2), LEVELS, SPEC) as { error: string }).error, /no variation/);
  assert.match((ordinalLogistic(y, LEVELS, { predictors: [{ name: "a", values: x1 }, { name: "b", values: x1.map((v) => v * 2) }] }) as { error: string }).error, /collinear|separation/);
  assert.match((ordinalLogistic(y.slice(0, 5), LEVELS, { predictors: SPEC.predictors.map((p) => ({ ...p, values: p.values.slice(0, 5) })) }) as { error: string }).error, /complete cases|levels|variation/);
  const five = ordinalLogistic(y.map((v) => (v === 3 ? 4 : v)), [...LEVELS, "Top"], SPEC);
  assert.ok(!("error" in five)); assert.deepEqual(five.levels, ["Poor", "Fair", "Good", "Top"]); assert.deepEqual(five.emptyLevels, ["Excellent"]); near(five.coefficients[0]!.estimate, 0.98836842, 2e-4);
  /* missing values drop the case */
  const miss = ordinalLogistic(y.map((v, i) => (i < 10 ? null : v)), LEVELS, SPEC);
  assert.ok(!("error" in miss)); assert.equal(miss.n, 290);
});

test("ordinal logistic: with the scale cut in two it agrees in direction with the binary model at that cut", () => {
  const fit = ordinalLogistic(y, LEVELS, SPEC), bin = logistic(y.map((v) => (v > 1 ? 1 : 0)), SPEC);
  assert.ok(!("error" in fit) && !("error" in bin));
  near(fit.parallel[0]!.byCut[1]!.estimate!, bin.coefficients[1]!.estimate, 1e-9);
});

/* Greenacre's smoking data (staff group × smoking level), the standard worked example of correspondence analysis */
const SMOKE = [[4, 2, 3, 2], [4, 3, 7, 4], [25, 10, 12, 4], [18, 24, 33, 13], [10, 6, 7, 2]];
const STAFF = ["Senior managers", "Junior managers", "Senior employees", "Junior employees", "Secretaries"], LEVEL = ["None", "Light", "Medium", "Heavy"];

test("correspondence analysis: the smoking data's inertia, shares and coordinates (checked against an SVD in numpy)", () => {
  const ca = correspondence(SMOKE, STAFF, LEVEL);
  assert.ok(!("error" in ca));
  assert.equal(ca.n, 193);
  near(ca.totalInertia, 0.0851898604778407, 1e-10);
  near(ca.dimensions[0]!.inertia, 7.47591059e-2, 1e-9); near(ca.dimensions[1]!.inertia, 1.00171805e-2, 1e-9);
  near(ca.dimensions[0]!.share, 0.877558731, 1e-8); near(ca.dimensions[1]!.cumulative, 0.877558731 + 0.117586535, 1e-8);
  /* numpy's signs are arbitrary; ours make the largest column coordinate positive, which flips dimension 1 and 2 here */
  const F = [[-0.06577, -0.19374], [0.25896, -0.2433], [-0.38059, -0.01066], [0.23295, 0.05774], [-0.20109, 0.07891]];
  const G = [[-0.39331, -0.03049], [0.09946, 0.14106], [0.19632, 0.00736], [0.29378, -0.19777]];
  const s1 = Math.sign(ca.columns[0]!.coords[0]!) * Math.sign(G[0]![0]!), s2 = Math.sign(ca.columns[3]!.coords[1]!) * Math.sign(G[3]![1]!);
  ca.rows.forEach((p, i) => { near(p.coords[0]!, s1 * F[i]![0]!, 1e-5, `row ${i} d1`); near(p.coords[1]!, s2 * F[i]![1]!, 1e-5, `row ${i} d2`); });
  ca.columns.forEach((p, j) => { near(p.coords[0]!, s1 * G[j]![0]!, 1e-5, `col ${j} d1`); near(p.coords[1]!, s2 * G[j]![1]!, 1e-5, `col ${j} d2`); });
  /* the sign rule: each dimension's largest column coordinate is positive */
  for (const k of [0, 1]) { const big = [...ca.columns].sort((a, b) => Math.abs(b.coords[k]!) - Math.abs(a.coords[k]!))[0]!; assert.ok(big.coords[k]! > 0); }
});

test("correspondence analysis: the identities that must hold", () => {
  const ca = correspondence(SMOKE, STAFF, LEVEL, 3);
  assert.ok(!("error" in ca));
  /* total inertia = chi-square / n, the same chi-square the test function gives */
  near(ca.chiSquare, chiSquare(SMOKE).statistic!, 1e-9); assert.equal(ca.df, 12); near(ca.totalInertia * ca.n, ca.chiSquare, 1e-12);
  /* masses sum to 1; contributions to a dimension sum to 1 over rows and over columns; cos² over all dimensions sums to 1 */
  near(ca.rows.reduce((s, p) => s + p.mass, 0), 1, 1e-12); near(ca.columns.reduce((s, p) => s + p.mass, 0), 1, 1e-12);
  for (const k of [0, 1, 2]) { near(ca.rows.reduce((s, p) => s + p.contribution[k]!, 0), 1, 1e-9); near(ca.columns.reduce((s, p) => s + p.contribution[k]!, 0), 1, 1e-9); }
  for (const p of [...ca.rows, ...ca.columns]) near(p.cos2.reduce((a, b) => a + b, 0), 1, 1e-8, p.label);
  /* the weighted mean of the coordinates is the origin; the weighted variance on a dimension is its inertia */
  near(ca.rows.reduce((s, p) => s + p.mass * p.coords[0]!, 0), 0, 1e-12);
  near(ca.rows.reduce((s, p) => s + p.mass * p.coords[0]! ** 2, 0), ca.dimensions[0]!.inertia, 1e-12);
  /* points' inertias sum to the total */
  near(ca.rows.reduce((s, p) => s + p.inertia, 0), ca.totalInertia, 1e-12);
});

test("correspondence analysis: the same picture whatever the order; empty rows are dropped and named; no association is refused", () => {
  const a = correspondence(SMOKE, STAFF, LEVEL);
  const perm = [3, 0, 4, 1, 2];
  const b = correspondence(perm.map((i) => SMOKE[i]!), perm.map((i) => STAFF[i]!), LEVEL);
  assert.ok(!("error" in a) && !("error" in b));
  for (const p of a.rows) { const q = b.rows.find((x) => x.label === p.label)!; near(p.coords[0]!, q.coords[0]!, 1e-9); near(p.coords[1]!, q.coords[1]!, 1e-9); }
  const e = correspondence([...SMOKE, [0, 0, 0, 0]], [...STAFF, "Nobody"], LEVEL);
  assert.ok(!("error" in e)); assert.deepEqual(e.dropped, ["Nobody"]); assert.equal(e.rows.length, 5);
  assert.match((correspondence([[10, 20], [20, 40], [5, 10]], ["a", "b", "c"], ["x", "y"]) as { error: string }).error, /same profile/);
  assert.match((correspondence([[1, 2]], ["a"], ["x", "y"]) as { error: string }).error, /at least two rows/);
  assert.match((correspondence([[1, -2], [3, 4]], ["a", "b"], ["x", "y"]) as { error: string }).error, /counts/);
});

import { growTree, bonferroniMultiplier, MISSING, type TreePredictor } from "./tree.js";

/* a planted structure: recommend = yes for 70% of members who are under 35, 40% of other members, 15% of non-members; region and a noise variable do nothing */
function planted(n = 1200, seed = 5) {
  let s = seed; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const member: string[] = [], age: string[] = [], region: string[] = [], noise: string[] = [], y: string[] = [], spend: number[] = [];
  for (let i = 0; i < n; i++) {
    const m = rnd() < 0.5 ? "1" : "2", a = String(1 + Math.floor(rnd() * 5)), r = String(1 + Math.floor(rnd() * 4)), z = String(1 + Math.floor(rnd() * 6));
    const pr = m === "1" ? (Number(a) <= 2 ? 0.7 : 0.4) : 0.15;
    member.push(m); age.push(a); region.push(r); noise.push(z); y.push(rnd() < pr ? "1" : "0");
    spend.push((m === "1" ? 60 : 30) + (Number(a) >= 4 ? 20 : 0) + (rnd() - 0.5) * 20);
  }
  const P = (name: string, values: string[], k: number, ordered: boolean, labels?: string[]): TreePredictor => ({ name, label: name, ordered, values, categories: Array.from({ length: k }, (_, i) => ({ code: String(i + 1), label: labels?.[i] ?? `${name} ${i + 1}` })) });
  return { y, spend, predictors: [P("Region", region, 4, false), P("Member", member, 2, false, ["Member", "Not a member"]), P("Age", age, 5, true, ["18-24", "25-34", "35-44", "45-54", "55+"]), P("Noise", noise, 6, false)] };
}
const YES_NO = [{ code: "0", label: "No" }, { code: "1", label: "Yes" }];

test("tree: Kass's multipliers", () => {
  assert.equal(bonferroniMultiplier(4, 2, false), 7);    // Stirling S(4,2)
  assert.equal(bonferroniMultiplier(5, 3, false), 25);   // S(5,3)
  assert.equal(bonferroniMultiplier(5, 3, true), 6);     // C(4,2)
  assert.equal(bonferroniMultiplier(5, 2, true), 4);     // C(4,1)
  assert.equal(bonferroniMultiplier(5, 5, true), 1);
  assert.equal(bonferroniMultiplier(5, 2, true, true), 1 + 2 * 3); // C(3,0) + 2·C(3,1)
});

test("tree: the planted structure is found — membership first, then age among members, the bands merged where they do not differ, nothing on region or noise", () => {
  const d = planted();
  const t = growTree({ kind: "categorical", label: "Recommend", values: d.y, categories: YES_NO }, d.predictors);
  assert.ok(!("error" in t), JSON.stringify(t));
  const root = t.nodes[0]!;
  assert.equal(root.split!.variable, "Member");
  const members = t.nodes.find((n) => n.rule?.values.includes("Member"))!, others = t.nodes.find((n) => n.rule?.values.includes("Not a member"))!;
  assert.equal(members.split!.variable, "Age");
  assert.deepEqual(members.split!.groups, [["18-24", "25-34"], ["35-44", "45-54", "55+"]], "five bands merged into the two that differ");
  assert.equal(members.split!.multiplier, 4, "C(4,1) ways to cut five ordered bands in two");
  assert.equal(others.split, null); assert.match(others.stopped!, /no predictor separates this group/);
  assert.deepEqual(t.predictorsUsed.sort(), ["Age", "Member"]);
  const young = t.nodes.find((n) => n.path === "Member: Member; Age: 18-24 or 25-34")!;
  const yes = young.distribution!.find((x) => x.label === "Yes")!.share;
  assert.ok(yes > 0.62 && yes < 0.78, String(yes));
  /* the leaves partition the cases; each child is at least the minimum size; shares add to 1 */
  assert.equal(t.leaves.reduce((s, id) => s + t.nodes[id]!.n, 0), 1200);
  assert.ok(t.nodes.slice(1).every((n) => n.n >= 20));
  near(t.leaves.reduce((s, id) => s + t.nodes[id]!.share, 0), 1, 1e-12);
  assert.ok(t.resubstitutionError! > 0.2 && t.resubstitutionError! < 0.35);
});

test("tree: a split's statistic is the chi-square of its merged table, and its adjusted p is p × the multiplier", () => {
  const d = planted();
  const t = growTree({ kind: "categorical", label: "Recommend", values: d.y, categories: YES_NO }, d.predictors);
  assert.ok(!("error" in t));
  const members = t.nodes.find((n) => n.rule?.values.includes("Member"))!;
  const kids = members.children.map((id) => t.nodes[id]!);
  const table = kids.map((k) => k.distribution!.map((x) => x.count));
  const direct = chiSquare(table);
  near(members.split!.statistic, direct.statistic!, 1e-9); near(members.split!.p, direct.p!, 1e-12);
  near(members.split!.pAdjusted, Math.min(1, direct.p! * 4), 1e-12);
});

test("tree: an outcome unrelated to every predictor grows no tree", () => {
  const d = planted(1200, 9);
  let s = 3; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const y = d.y.map(() => (rnd() < 0.4 ? "1" : "0"));
  const t = growTree({ kind: "categorical", label: "Coin", values: y, categories: YES_NO }, d.predictors);
  assert.ok(!("error" in t));
  assert.equal(t.nodes.length, 1); assert.match(t.nodes[0]!.stopped!, /no predictor separates/);
});

test("tree: a numeric outcome splits on means (F), and reports the variance between leaves", () => {
  const d = planted();
  const t = growTree({ kind: "numeric", label: "Spend", values: d.spend }, d.predictors);
  assert.ok(!("error" in t));
  assert.equal(t.nodes[0]!.split!.variable, "Member"); assert.equal(t.nodes[0]!.split!.test, "anova");
  const members = t.nodes.find((n) => n.rule?.values.includes("Member"))!;
  assert.deepEqual(members.split!.groups, [["18-24", "25-34", "35-44"], ["45-54", "55+"]]);
  near(t.nodes.find((n) => n.path === "Member: Member; Age: 45-54 or 55+")!.mean!, 80, 1.5);
  assert.ok(t.varianceExplained! > 0.85, String(t.varianceExplained));
});

test("tree: limits and missing answers — depth, minimum sizes, 'no answer' as a category that can join any group, too few cases", () => {
  const d = planted();
  const o = { kind: "categorical" as const, label: "Recommend", values: d.y, categories: YES_NO };
  const shallow = growTree(o, d.predictors, { maxDepth: 1 });
  assert.ok(!("error" in shallow)); assert.equal(shallow.depth, 1); assert.ok(shallow.nodes.slice(1).every((n) => /depth limit/.test(n.stopped!)));
  const big = growTree(o, d.predictors, { minChild: 400 });
  assert.ok(!("error" in big)); assert.ok(big.nodes.slice(1).every((n) => n.n >= 400));
  /* membership unknown for a tenth: they behave like non-members here (15%), so "No answer" joins that group */
  const miss = d.predictors.map((p) => (p.name === "Member" ? { ...p, values: p.values.map((v, i) => (i % 10 === 0 ? null : v)) } : p));
  const yy = d.y.map((v, i) => (i % 10 === 0 ? (i % 70 === 0 ? "1" : "0") : v));
  const t = growTree({ ...o, values: yy }, miss);
  assert.ok(!("error" in t));
  assert.ok(t.nodes[0]!.split!.groups.some((g) => g.includes("No answer") && g.includes("Not a member")), JSON.stringify(t.nodes[0]!.split!.groups));
  assert.match((growTree({ ...o, values: d.y.slice(0, 30) }, d.predictors.map((p) => ({ ...p, values: p.values.slice(0, 30) }))) as { error: string }).error, /at least 50 cases/);
  assert.deepEqual(growTree(o, d.predictors), growTree(o, d.predictors));
  void MISSING;
});
