import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { synthDataset, D, rule } from "../analyses/fixture.js";
import { runAnalysis } from "../analyses/index.js";
import { buildReproducible, type ReproPackage } from "./reproducible.js";
import type { AnalysisDefinition } from "../types.js";

/**
 * The reproducible export (M8). The point of the export is that the numbers can be recomputed OUTSIDE the tool, so
 * the test does that: it writes each package to a folder and runs its reproduce.py with python3 (pandas, scipy,
 * statsmodels). Where those are not installed the run-it tests are skipped and say so; the structure tests still run.
 */
const ds = synthDataset(400);
const probe = spawnSync("python3", ["-c", "import pandas, scipy, statsmodels"], { encoding: "utf8" });
const PY = probe.status === 0;
const skip = PY ? false : "python3 with pandas, scipy and statsmodels is not installed here";
const write = (p: ReproPackage) => { const dir = mkdtempSync(join(tmpdir(), "repro-")); for (const f of p.files) writeFileSync(join(dir, f.path), f.content); return dir; };
const run = (dir: string) => { const r = spawnSync("python3", [join(dir, "reproduce.py")], { encoding: "utf8", timeout: 120000 }); return { status: r.status, out: `${r.stdout}${r.stderr}` }; };
const pack = (def: AnalysisDefinition) => buildReproducible(def, ds, runAnalysis(def, ds), { generatedAt: "2026-12-03T00:00:00.000Z" });

const CASES: [string, AnalysisDefinition, number][] = [
  ["descriptives", D("descriptive", ["AGE", "GENDER", "SAT"]), 3],
  ["Welch t", D("test", ["SAT", "GENDER"], { options: { test: "t_welch" } }), 2],
  ["equal-variance t", D("test", ["SAT", "GENDER"], { options: { test: "t_independent" } }), 2],
  ["one-way ANOVA", D("test", ["SAT", "COUNTRY"], { options: { test: "anova_one_way" } }), 2],
  ["Kruskal–Wallis", D("test", ["SAT", "COUNTRY"], { options: { test: "kruskal_wallis" } }), 2],
  ["Mann–Whitney", D("test", ["SAT", "GENDER"], { options: { test: "mann_whitney" } }), 2],
  ["chi-square", D("test", ["REGION", "GENDER"], { options: { test: "chi_square" } }), 2],
  ["crosstab", { ...D("crosstab", ["REGION", "GENDER"]), rows: ["REGION"], columns: ["GENDER"], measure: "pct_col", options: { significance: true } }, 8],
  ["Pearson pair", D("correlation", ["SAT", "NPS"]), 1],
  ["Spearman matrix", D("correlation", ["SAT", "NPS", "AGE"], { options: { method: "spearman" } }), 3],
  ["linear regression with a three-category predictor", D("regression", ["SAT", "AGE", "GENDER", "REGION"], { options: { model: "linear" } }), 11],
  ["logistic regression", D("regression", ["GENDER", "AGE", "SAT"], { options: { model: "logistic" } }), 7],
  ["ordinal regression", D("regression", ["SAT", "GENDER", "ITEMS_c"], { options: { model: "ordinal" } }), 5],
  ["a filtered analysis", D("test", ["SAT", "COUNTRY"], { options: { test: "anova_one_way" }, filter: rule("q_gender", 2) as never }), 2],
];

for (const [name, def, min] of CASES) {
  test(`reproduced outside the tool: ${name}`, { skip }, () => {
    const p = pack(def);
    assert.equal(p.scripted, true, p.notes.join(" "));
    assert.ok(p.checks.length >= min, `${p.checks.length} checks`);
    const r = run(write(p));
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, new RegExp(`${p.checks.length} of ${p.checks.length} numbers reproduced`));
    assert.ok(!/FAIL/.test(r.out), r.out);
  });
}

test("a number that does not match fails the script, by name", { skip }, () => {
  const p = pack(D("test", ["SAT", "GENDER"], { options: { test: "t_welch" } }));
  const dir = write(p);
  const e = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));
  e.checks[0].expected += 0.01;
  writeFileSync(join(dir, "expected.json"), JSON.stringify(e));
  const r = run(dir);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /FAIL .*t_welch statistic/); assert.match(r.out, /1 of 2 numbers reproduced/);
  /* and a changed answer in the data is caught the same way */
  const dir2 = write(p);
  const lines = readFileSync(join(dir2, "data.csv"), "utf8").split("\n");
  lines[1] = lines[1]!.replace(/^1,(\d)/, (_, d: string) => `1,${d === "5" ? "1" : "5"}`);
  writeFileSync(join(dir2, "data.csv"), lines.join("\n"));
  assert.equal(run(dir2).status, 1);
});

test("an analysis the script does not cover says so, prints no pass, and still ships the data and the numbers", { skip }, () => {
  const p = pack(D("nps", ["NPS"]));
  assert.equal(p.scripted, false);
  assert.match(p.notes.join(" "), /does not recompute a “nps” analysis/);
  const dir = write(p);
  const r = run(dir);
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /Nothing was recomputed/); assert.ok(!/PASS/.test(r.out));
  assert.ok(JSON.parse(readFileSync(join(dir, "expected.json"), "utf8")).tables.length > 0);
});

test("the package: seven files, the cases after the filter, codes not labels, the codebook in the questionnaire's order, the provenance", () => {
  const def = D("test", ["SAT", "COUNTRY"], { options: { test: "anova_one_way" }, filter: rule("q_gender", 2) as never });
  const result = runAnalysis(def, ds);
  const p = buildReproducible(def, ds, result, { generatedAt: "2026-12-03T00:00:00.000Z" });
  assert.deepEqual(p.files.map((f) => f.path), ["data.csv", "codebook.json", "analysis.json", "expected.json", "spec.json", "reproduce.py", "README.md"]);
  const file = (n: string) => p.files.find((f) => f.path === n)!.content;
  const rows = file("data.csv").trim().split("\n");
  assert.equal(rows[0], "case,SAT,COUNTRY");
  assert.equal(rows.length - 1, result.base.n, "the cases the analysis was computed on");
  assert.ok(rows.length - 1 < 400 && rows.slice(1).every((r) => /^\d+,\d?,\d$/.test(r)), rows[1]);
  const cb = JSON.parse(file("codebook.json"));
  assert.deepEqual(cb.COUNTRY.categories.slice(0, 2), [{ code: "1", label: "Germany" }, { code: "2", label: "France" }]);
  assert.equal(cb.SAT.type, "number");
  const a = JSON.parse(file("analysis.json"));
  assert.equal(a.provenance.definitionHash, result.provenance!.definitionHash);
  assert.equal(a.provenance.engineVersion, result.provenance!.engineVersion);
  assert.ok(a.definition.filter, "the filter travels with the analysis");
  assert.match(file("README.md"), /pip install pandas scipy statsmodels/);
  assert.match(file("README.md"), /recomputes 2 numbers/);
  /* the same analysis exported twice is the same bytes (given the same export time) */
  assert.deepEqual(buildReproducible(def, ds, result, { generatedAt: "2026-12-03T00:00:00.000Z" }).files.map((f) => f.content), p.files.map((f) => f.content));
});

test("what is not scripted is named: a weighted dataset, interactions, another model, a banner, a kind", () => {
  const w = { ...ds, weighted: true };
  const t = D("test", ["SAT", "GENDER"], { options: { test: "t_welch" } });
  const pw = buildReproducible(t, w, runAnalysis(t, ds));
  assert.equal(pw.scripted, false); assert.match(pw.notes[0]!, /weighted/); assert.ok(pw.columns.includes("_weight"));
  assert.match(pack(D("regression", ["SAT", "AGE", "GENDER"], { options: { model: "linear", moderation: true, interactions: [["AGE", "GENDER"]] } })).notes.join(" "), /interaction terms/);
  assert.match(pack(D("regression", ["REGION", "AGE"], { options: { model: "multinomial" } })).notes.join(" "), /not “multinomial”/);
  assert.match(pack({ ...D("crosstab", ["SAT", "GENDER", "REGION"]), rows: ["SAT"], columns: ["GENDER", "REGION"] }).notes.join(" "), /banner/);
  assert.match(pack(D("tree", ["SAT", "GENDER"])).notes.join(" "), /does not recompute a “tree” analysis/);
  assert.match(pack(D("test", ["SAT", "NPS"], { options: { test: "t_paired" } })).notes.join(" "), /not one the script recomputes/);
});
