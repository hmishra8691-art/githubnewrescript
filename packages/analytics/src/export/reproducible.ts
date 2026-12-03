import type { AnalysisDefinition, AnalysisResult } from "../types.js";
import { categoricalColumn, categoriesOf, numericColumn, weights, type Dataset, type VariableMeta } from "../dataset.js";
import { analysisDataset } from "../analyses/index.js";
import { ANALYTICS_ENGINE_VERSION } from "../provenance.js";
import { REPRODUCE_PY } from "./reproducePy.js";

/**
 * THE REPRODUCIBLE EXPORT (Level 5 roadmap M8, Phase 3 — 2026-12-03).
 *
 * A number in a report could be traced inside the tool (provenance, lineage) but not checked outside it. This
 * writes one analysis as a folder a statistician can run without the tool:
 *
 *   data.csv        the cases the analysis was computed on (its filter and derived variables applied), one column
 *                   per variable it used, as codes and numbers; a weight column when the dataset is weighted
 *   codebook.json   each column: label, type, and the code frame in the questionnaire's order
 *   analysis.json   the analysis exactly as run, with its provenance (hashes, data and survey version, engine version)
 *   expected.json   the numbers the tool showed, each with the tolerance it is compared at
 *   spec.json       what to compute, in a small closed vocabulary the script reads (no code is generated per analysis)
 *   reproduce.py    a fixed Python script (pandas, scipy, statsmodels): recomputes each number from data.csv with
 *                   those libraries' own routines, compares with expected.json, prints PASS or FAIL per number and
 *                   exits non-zero on any failure
 *   README.md       how to run it, what is and is not checked
 *
 * `scripted` is false when the analysis is of a kind, or uses an option, the script does not cover (the list is in
 * `notes`): the folder then still holds the data, the codebook, the analysis and the numbers, and the script says
 * that nothing was recomputed instead of printing a pass.
 *
 * Tolerances: a statistic the result holds at full precision is compared at 1e-6 relative; a value the result holds
 * rounded for display (a coefficient to three decimals) at half a unit of its last digit plus 1e-9.
 */
export interface ReproCheck { id: string; what: string; recipe: number; key: string; expected: number; tolerance: number; relative?: boolean }
export interface ReproPackage { files: { path: string; content: string }[]; scripted: boolean; checks: ReproCheck[]; notes: string[]; rows: number; columns: string[] }
type Recipe = Record<string, unknown> & { do: string };

const csvCell = (v: unknown): string => { if (v == null) return ""; const s = String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const half = (decimals: number) => 0.5 * 10 ** -decimals + 1e-9;

export function buildReproducible(def: AnalysisDefinition, source: Dataset, result: AnalysisResult, opts: { title?: string; generatedAt?: string } = {}): ReproPackage {
  const ds = analysisDataset(def, source);
  const notes: string[] = [];
  const names = [...new Set([...(def.variables ?? []), ...(def.rows ?? []), ...(def.columns ?? []), ...(def.layers ?? [])])].filter((n) => ds.byName.has(n));
  const metas = names.map((n) => ds.byName.get(n)!);
  const isNum = (m: VariableMeta) => m.role === "numeric" || m.role === "scale";
  const col = (m: VariableMeta): (string | number | null)[] => (isNum(m) ? numericColumn(ds, m.name) : categoricalColumn(ds, m.name).map((v) => (v == null ? null : Array.isArray(v) ? v.join("|") : v)));
  const data = metas.map(col);
  const w = ds.weighted ? weights(ds) : null;
  const header = ["case", ...names, ...(w ? ["_weight"] : [])];
  const lines = [header.map(csvCell).join(",")];
  for (let i = 0; i < ds.cases.length; i++) lines.push([i + 1, ...data.map((c) => c[i]), ...(w ? [w[i]] : [])].map(csvCell).join(","));
  const codebook = Object.fromEntries(metas.map((m) => [m.name, { label: m.label, role: m.role, type: isNum(m) ? "number" : m.role === "multi" ? "codes separated by |" : "code", ...(m.questionCode ? { question: m.questionCode } : {}), categories: categoriesOf(ds, m.name) }]));

  /* ---- what the script can recompute ---- */
  const recipes: Recipe[] = [];
  const checks: ReproCheck[] = [];
  const add = (r: Recipe) => recipes.push(r) - 1;
  const check = (recipe: number, key: string, what: string, expected: unknown, tolerance: number, relative = false) => { if (typeof expected === "number" && Number.isFinite(expected)) checks.push({ id: `c${checks.length + 1}`, what, recipe, key, expected, tolerance, ...(relative ? { relative } : {}) }); };
  const label = (n: string) => ds.byName.get(n)?.label ?? n;
  const o = def.options ?? {};
  const unsupported = (why: string) => { notes.push(why); };
  const tableRows = (id: string) => result.tables.find((t) => t.id === id)?.rows ?? [];

  if (result.error) unsupported(`The analysis itself could not be computed (${result.error.message}), so there is nothing to reproduce.`);
  else if (ds.weighted) unsupported("The analysis is weighted. The script does not reproduce weighted statistics; data.csv carries the weight in _weight.");
  else if (Array.isArray(o.layer) && o.layer.length) unsupported("The analysis uses derived variables. data.csv holds them as computed by the tool; the script does not rebuild them from the raw answers, so they are not independently reproduced.");

  if (!notes.length) switch (def.kind) {
    case "descriptive": {
      for (const m of metas) {
        if (m.role === "numeric") {
          const r = add({ do: "describe", variable: m.name });
          const rows = tableRows(`desc_${m.name}`), stat = (s: string) => rows.find((x) => x.stat === s)?.value;
          check(r, "n", `${m.label}: valid n`, stat("Valid n"), 0.5);
          check(r, "mean", `${m.label}: mean`, stat("Mean"), half(2));
          check(r, "sd", `${m.label}: standard deviation`, stat("Std. deviation"), half(2));
        } else if (m.role === "categorical" || m.role === "scale") {
          const r = add({ do: "frequencies", variable: m.name });
          for (const row of tableRows(`freq_${m.name}`)) if (row.code != null && row.code !== "") check(r, `count:${row.code}`, `${m.label}: count of “${row.label}”`, row.count, 0.5);
        } else unsupported(`${m.label} is a ${m.role} variable; its description is not recomputed.`);
      }
      break;
    }
    case "test": {
      const t = result.tests[0]; const [a, b] = def.variables;
      const how = t?.test;
      const map: Record<string, string> = { t_welch: "t_welch", t_independent: "t_independent", anova_one_way: "anova", kruskal_wallis: "kruskal", mann_whitney: "mann_whitney", chi_square: "chi_square" };
      if (!t || !how || !map[how] || !a || !b) { unsupported(`The test “${how ?? String(o.test ?? "auto")}” is not one the script recomputes (it covers Welch and equal-variance t, one-way ANOVA, Kruskal–Wallis, Mann–Whitney and chi-square).`); break; }
      const r = add({ do: map[how]!, outcome: a, group: b });
      check(r, "statistic", `${t.note ?? "test"}: ${how} statistic`, how === "mann_whitney" ? t.statistic : t.statistic, 1e-6, true);
      check(r, "p", `${t.note ?? "test"}: p`, t.p, 1e-9);
      break;
    }
    case "crosstab": {
      const rv = def.rows?.[0], cv = def.columns?.[0];
      if (!rv || !cv || (def.rows?.length ?? 0) !== 1 || (def.columns?.length ?? 0) !== 1 || def.layers?.length || [rv, cv].some((v) => ds.byName.get(v)?.role !== "categorical" && ds.byName.get(v)?.role !== "scale")) { unsupported("The script recomputes a crosstab of one single-choice row variable by one single-choice column variable; this one has a banner, a layer or a multiple-choice or numeric variable."); break; }
      const r = add({ do: "crosstab", row: rv, column: cv });
      for (const row of tableRows(`xt_${rv}_${cv}`)) { if (row.__kind !== "category") continue; for (const c of categoriesOf(ds, cv)) check(r, `n:${row.__code}:${c.code}`, `${label(rv)} “${row.row}” × ${label(cv)} “${c.label}”: count`, row[`${c.code}__n`], 0.5); }
      const t = result.tests.find((x) => x.test === "chi_square");
      if (t) { check(r, "chi2", "chi-square", t.statistic, 1e-6, true); check(r, "p", "chi-square p", t.p, 1e-9); }
      break;
    }
    case "correlation": {
      const method = String(o.method ?? "pearson");
      if (method !== "pearson" && method !== "spearman") { unsupported(`The script recomputes Pearson and Spearman correlations, not ${method}.`); break; }
      const vs = def.variables.filter((v) => ds.byName.has(v));
      if (vs.length === 2 && result.tests[0]) { const r = add({ do: "correlation", method, a: vs[0], b: vs[1] }); check(r, "r", `${label(vs[0]!)} × ${label(vs[1]!)}: ${method} r`, result.tests[0].statistic, 1e-6, true); }
      else { const pairs = tableRows("corr_pairs"); let k = 0; for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) { const row = pairs[k++]; const r = add({ do: "correlation", method, a: vs[i], b: vs[j] }); check(r, "r", `${label(vs[i]!)} × ${label(vs[j]!)}: ${method} r`, row?.r, half(3)); } }
      break;
    }
    case "regression": {
      const model = String(o.model ?? "linear");
      if (!["linear", "logistic", "ordinal"].includes(model)) { unsupported(`The script recomputes linear, logistic and ordinal regression, not “${model}”.`); break; }
      if (o.moderation || (Array.isArray(o.interactions) && o.interactions.length)) { unsupported("The script does not recompute a regression with interaction terms."); break; }
      const [y, ...xs] = def.variables;
      if (!y || !xs.length) { unsupported("The regression has no outcome or no predictors."); break; }
      /* the design, as the engine builds it: a number as it is; two categories → an indicator of the second; more → an indicator per category after the first */
      const terms: Record<string, unknown>[] = [];
      for (const x of xs) {
        const m = ds.byName.get(x); if (!m) continue;
        const cats = m.categories ?? [];
        if (m.role === "categorical" && cats.length > 2) for (const c of cats.slice(1)) terms.push({ term: `${m.label} = ${c.label}`, variable: x, code: c.code });
        else if (m.role === "categorical" && cats.length === 2) terms.push({ term: `${m.label} = ${cats[1]!.label}`, variable: x, code: cats[1]!.code });
        else terms.push({ term: m.label, variable: x });
      }
      const coef = tableRows("coef");
      if (model === "linear") {
        const r = add({ do: "ols", outcome: y, terms });
        coef.forEach((row, i) => { check(r, `b:${i}`, `${row.term}: estimate`, row.estimate, half(3)); check(r, `se:${i}`, `${row.term}: standard error`, row.se, half(3)); });
        const f = result.tests.find((t) => t.test === "f_model"); if (f) check(r, "f", "overall F", f.statistic, 1e-6, true);
      } else if (model === "logistic") {
        const cats = categoriesOf(ds, y);
        const target = (o.target as string | undefined) ?? cats[cats.length - 1]?.code;
        const r = add({ do: "logit", outcome: y, target, terms });
        coef.forEach((row, i) => { check(r, `b:${i}`, `${row.term}: log-odds`, row.estimate, half(3)); check(r, `se:${i}`, `${row.term}: standard error`, row.se, half(3)); });
        const lr = result.tests.find((t) => t.test === "lr_model"); if (lr) check(r, "lr", "likelihood-ratio chi-square", lr.statistic, 1e-5, true);
      } else {
        const cats = categoriesOf(ds, y);
        const levels = cats.every((c) => Number.isFinite(Number(c.code))) ? [...cats].sort((p, q) => Number(p.code) - Number(q.code)).map((c) => c.code) : cats.map((c) => c.code);
        const r = add({ do: "ordinal", outcome: y, levels, terms });
        coef.forEach((row, i) => { check(r, `b:${i}`, `${row.term}: log-odds of a higher answer`, row.estimate, 2e-3); check(r, `se:${i}`, `${row.term}: standard error`, row.se, 3e-3); });
        const lr = result.tests.find((t) => t.test === "lr_model"); if (lr) check(r, "lr", "likelihood-ratio chi-square", lr.statistic, 1e-3, true);
      }
      break;
    }
    default:
      unsupported(`The script does not recompute a “${def.kind}” analysis. It covers descriptives, the common tests, a two-variable crosstab, correlation, and linear, logistic and ordinal regression.`);
  }
  const scripted = checks.length > 0;
  if (!scripted && !notes.length) notes.push("The result holds no number the script knows how to recompute.");

  const prov = result.provenance;
  const analysis = { name: def.name, definition: prov?.definition ?? def, provenance: prov ? { definitionHash: prov.definitionHash, dataVersion: prov.dataVersion, surveyVersion: prov.surveyVersion, engineVersion: prov.engineVersion, dataset: prov.dataset } : { engineVersion: ANALYTICS_ENGINE_VERSION }, base: result.base, computedAt: result.computedAt, exportedAt: opts.generatedAt ?? new Date().toISOString(), warnings: result.warnings };
  const expected = { scripted, checks: checks.map(({ id, what, expected: e, tolerance, relative }) => ({ id, what, expected: e, tolerance, relative: !!relative })), tables: result.tables.map((t) => ({ id: t.id, title: t.title, columns: t.columns.map((c) => ({ key: c.key, label: c.label })), rows: t.rows })), tests: result.tests, notes };
  const readme = [
    `# ${opts.title ?? def.name}: reproducible export`, "",
    `Exported from Rescript (analytics engine ${ANALYTICS_ENGINE_VERSION}). ${ds.cases.length} cases, ${names.length} variable${names.length === 1 ? "" : "s"}.`, "",
    "## Run it", "", "```", "pip install pandas scipy statsmodels", "python reproduce.py", "```", "",
    scripted ? `The script recomputes ${checks.length} number${checks.length === 1 ? "" : "s"} from data.csv with scipy and statsmodels and compares each with what the tool showed (expected.json). It prints PASS or FAIL for each and exits with status 1 if any fails.` : "The script does not recompute this analysis. It checks that the files are readable and says so; it does not print a pass.", "",
    "## Files", "", "- data.csv: the cases the analysis was computed on, after its filter. Codes and numbers; an empty cell is no answer.", "- codebook.json: each column's label, type and code frame.", "- analysis.json: the analysis as run, with its provenance.", "- expected.json: the numbers the tool showed, the tolerance each is compared at, and the result's tables.", "- spec.json: what the script computes.", "- reproduce.py: the script. It is the same file in every export; only spec.json differs.", "",
    "## What is compared", "", ...(scripted ? checks.slice(0, 200).map((c) => `- ${c.what}: ${c.expected} (±${c.relative ? `${c.tolerance} relative` : c.tolerance})`) : ["- Nothing."]), ...(checks.length > 200 ? [`- … and ${checks.length - 200} more (expected.json has all of them).`] : []), "",
    "## What is not", "", ...(notes.length ? notes.map((n) => `- ${n}`) : ["- Confidence intervals, effect sizes, post-hoc pairs and chart values are in expected.json's tables and are not recomputed."]), ...(scripted && notes.length === 0 ? [] : scripted ? ["- Confidence intervals, effect sizes, post-hoc pairs and chart values are not recomputed."] : []), "",
    "A displayed value (a coefficient to three decimals) is compared at half a unit of its last digit; a statistic held at full precision at one part in a million.", "",
  ].join("\n");
  const files = [
    { path: "data.csv", content: `${lines.join("\n")}\n` },
    { path: "codebook.json", content: `${JSON.stringify(codebook, null, 2)}\n` },
    { path: "analysis.json", content: `${JSON.stringify(analysis, null, 2)}\n` },
    { path: "expected.json", content: `${JSON.stringify(expected, null, 2)}\n` },
    { path: "spec.json", content: `${JSON.stringify({ format: "rescript.reproduce", version: 1, recipes, checks: checks.map(({ id, recipe, key }) => ({ id, recipe, key })) }, null, 2)}\n` },
    { path: "reproduce.py", content: REPRODUCE_PY },
    { path: "README.md", content: readme },
  ];
  return { files, scripted, checks, notes, rows: ds.cases.length, columns: header };
}

/** the package as one zip (fixed entry dates, so the same package is the same bytes) */
export async function zipReproducible(pkg: ReproPackage, folder = "reproduce"): Promise<Uint8Array> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const date = new Date(Date.UTC(2026, 0, 1));
  for (const f of pkg.files) zip.file(`${folder}/${f.path}`, f.content, { date });
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
