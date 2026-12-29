import type { AnalysisDefinition, AnalysisResult, ResultTable } from "../types.js";
import { labelOf, numericColumn, type Dataset } from "../dataset.js";
import { expandBattery } from "./basics.js";
import { fmtNum, fmtPct, makeResult, opt, refused, round } from "./common.js";
import { qMethod, factorArray, Q_MAX_PERSONS } from "../stats/qmethod.js";

/**
 * Q-METHOD (December 2026) — the viewpoints in a set of Q-sorts. variables = the Q-sort question (or its statement
 * columns); options.factors = how many viewpoints to extract (blank = by the eigenvalue rule). Complete sorts only.
 * The method is `stats/qmethod.ts`; this lays its result out: the factors, each statement's score on each, the
 * statements that set a viewpoint apart and the ones all share, the people who define each viewpoint.
 */
const LOADING_ROWS = 300;
const strip = (s: string) => s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

export function qMethodAnalysis(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const vars = expandBattery(ds, def.variables).filter((v) => { const r = ds.byName.get(v)?.role; return r === "scale" || r === "numeric"; });
  if (vars.length < 5) return refused(def, ds, totalCases, "A Q analysis needs a Q-sort (or a grid on a numeric scale) with at least five statements.", ["table"]);
  const cols = vars.map((v) => numericColumn(ds, v));
  const who: number[] = [];
  let partial = 0;
  for (let i = 0; i < ds.cases.length; i++) {
    const row = cols.map((c) => c[i]);
    const answered = row.filter((x) => x != null && Number.isFinite(x as number)).length;
    if (answered === vars.length) who.push(i); else if (answered) partial++;
  }
  /* a sort with every statement in one pile has no order: left out and counted, not a reason to refuse everyone */
  const flatIdx = new Set(who.filter((i) => cols.every((c) => c[i] === cols[0][i])));
  const used = who.filter((i) => !flatIdx.has(i));
  if (used.length > Q_MAX_PERSONS) return refused(def, ds, totalCases, `A Q analysis takes at most ${Q_MAX_PERSONS} sorts at once (it factors a person-by-person matrix); this selection has ${used.length}. Filter to the group you are studying.`, ["table"]);
  const sorts = used.map((i) => cols.map((c) => c[i] as number));
  const asked = Number(opt(def, "factors", 0)) || 0;
  const r = qMethod(sorts, asked ? { factors: asked } : {});
  if ("error" in r) return refused(def, ds, totalCases, r.error, ["table"]);
  const names = vars.map((v) => { const m = ds.byName.get(v); const l = strip(labelOf(ds, v)); const cut = l.includes(" — ") ? l.slice(l.lastIndexOf(" — ") + 3) : l; return (m?.rowCode != null && cut) || l; });
  const F = (f: number) => `Viewpoint ${f + 1}`;
  /* the forced distribution, when every sort used the same piles the same number of times */
  const shape = (s: number[]) => [...s].sort((a, b) => a - b).join(",");
  const forced = sorts.every((s) => shape(s) === shape(sorts[0]));
  const arrays = r.factors.map((f) => (forced ? factorArray(f.z, sorts[0]) : f.z.map(() => null)));
  const scored = r.factors.map((f, i) => (f.defining.length ? i : -1)).filter((i) => i >= 0);

  const factorTable: ResultTable = {
    id: "q_factors", title: "Viewpoints (rotated factors)",
    columns: [{ key: "factor", label: "Viewpoint" }, { key: "n", label: "Defining sorts", type: "count" }, { key: "share", label: "% of sorts", type: "pct", decimals: 1 }, { key: "explained", label: "% of variance", type: "pct", decimals: 1 }, { key: "reliability", label: "Reliability", type: "number", decimals: 3 }, { key: "se", label: "SE of scores", type: "number", decimals: 3 }],
    rows: [...r.factors.map((f, i) => ({ factor: F(i), n: f.defining.length, share: round((f.defining.length / r.persons) * 100, 1), explained: round(f.explained, 1), reliability: f.defining.length ? round(f.reliability, 3) : null, se: f.defining.length ? round(f.se, 3) : null })),
      { factor: "Defining no viewpoint", n: r.flagged.filter((x) => x < 0).length, share: round((r.flagged.filter((x) => x < 0).length / r.persons) * 100, 1), explained: null, reliability: null, se: null }],
    base: { n: r.persons },
    notes: [`Principal components of the correlations between sorts, varimax rotation. A sort defines a viewpoint when its loading is significant at p < .01 (above ${fmtNum(r.critical, 2)} for ${r.statements} statements) and is more than half of what all the factors explain of it. Reliability assumes a test–retest reliability of .80 for one sort (the conventional value).`],
  };
  const statementTable: ResultTable = {
    id: "q_statements", title: "Each statement's score on each viewpoint",
    columns: [{ key: "statement", label: "Statement" }, ...scored.flatMap((f) => [{ key: `z_${f}`, label: `${F(f)} z`, type: "number" as const, decimals: 2 }, ...(forced ? [{ key: `a_${f}`, label: `${F(f)} pile`, type: "number" as const, decimals: 0 }] : [])]), { key: "note", label: "Reading" }],
    rows: names.map((statement, j) => ({ statement, ...Object.fromEntries(scored.flatMap((f) => [[`z_${f}`, round(r.factors[f].z[j], 2)], ...(forced ? [[`a_${f}`, arrays[f][j]]] : [])])), note: r.consensus[j] ? "Consensus" : r.distinguishing[j].length ? `Distinguishes ${r.distinguishing[j].map((f) => F(f)).join(", ")}` : "" })),
    base: { n: r.persons },
    notes: ["z: the viewpoint's defining sorts averaged (weighted by their loading) and standardised over the statements. Pile: the statements ranked by z and dealt back into the sort's own piles — the viewpoint written as one sort. A statement distinguishes a viewpoint when its z there differs from every other viewpoint's by more than 2.58 standard errors (p < .01); consensus when no two viewpoints differ on it."],
  };
  const extremes: ResultTable = {
    id: "q_extremes", title: "What each viewpoint agrees and disagrees with most",
    columns: [{ key: "factor", label: "Viewpoint" }, { key: "end", label: "" }, { key: "statement", label: "Statement" }, { key: "z", label: "z", type: "number", decimals: 2 }, { key: "sets", label: "Sets it apart?" }],
    rows: scored.flatMap((f) => {
      const order = names.map((_, j) => j).sort((a, b) => (r.factors[f].z[b] as number) - (r.factors[f].z[a] as number));
      const k = Math.min(3, Math.floor(names.length / 2));
      const line = (j: number, end: string) => ({ factor: F(f), end, statement: names[j], z: round(r.factors[f].z[j], 2), sets: r.distinguishing[j].includes(f) ? "Yes" : "" });
      return [...order.slice(0, k).map((j) => line(j, "Most agree")), ...order.slice(-k).reverse().map((j) => line(j, "Most disagree"))];
    }),
    base: { n: r.persons },
  };
  const tables: ResultTable[] = [factorTable, statementTable, extremes];
  if (scored.length > 1) tables.push({
    id: "q_correlations", title: "How alike the viewpoints are (correlation of their statement scores)",
    columns: [{ key: "factor", label: "" }, ...scored.map((f) => ({ key: `c_${f}`, label: F(f), type: "number" as const, decimals: 2 }))],
    rows: scored.map((a) => ({ factor: F(a), ...Object.fromEntries(scored.map((b) => [`c_${b}`, round(r.factorCorrelations[a][b], 2)])) })), base: { n: r.persons },
  });
  tables.push({
    id: "q_loadings", title: "Each sort's loading on each viewpoint",
    columns: [{ key: "respondent", label: "Respondent" }, ...r.factors.map((_, f) => ({ key: `l_${f}`, label: F(f), type: "number" as const, decimals: 2 })), { key: "defines", label: "Defines" }],
    rows: used.slice(0, LOADING_ROWS).map((i, k) => ({ respondent: ds.cases[i].code ?? ds.cases[i].id, ...Object.fromEntries(r.factors.map((_, f) => [`l_${f}`, round(r.loadings[k][f], 2)])), defines: r.flagged[k] >= 0 ? `${F(r.flagged[k])}${r.loadings[k][r.flagged[k]] < 0 ? " (reversed)" : ""}` : "" })),
    base: { n: r.persons }, notes: used.length > LOADING_ROWS ? [`The first ${LOADING_ROWS} of ${used.length} sorts.`] : [],
  });

  const insights: string[] = [];
  insights.push(`${scored.length === 1 ? "One viewpoint" : `${scored.length} viewpoints`} ${scored.length === 1 ? "is" : "are"} shared among the ${r.persons} sorts: ${scored.map((f) => `${F(f)} is defined by ${r.factors[f].defining.length} (${fmtPct(round((r.factors[f].defining.length / r.persons) * 100, 1), 1)})`).join(", ")}; ${r.flagged.filter((x) => x < 0).length} define none.`);
  for (const f of scored.slice(0, 4)) {
    const order = names.map((_, j) => j).sort((a, b) => (r.factors[f].z[b] as number) - (r.factors[f].z[a] as number));
    insights.push(`${F(f)} agrees most with “${names[order[0]]}” and least with “${names[order[order.length - 1]]}”.`);
  }
  const con = names.filter((_, j) => r.consensus[j]);
  if (scored.length > 1 && con.length) insights.push(`All viewpoints place ${con.length === 1 ? "one statement" : `${con.length} statements`} alike${con.length <= 3 ? `: ${con.map((c) => `“${c}”`).join(", ")}` : ""}.`);
  const warnings: string[] = [];
  if (partial) warnings.push(`${partial} respondent(s) did not place every statement and are left out — a Q analysis needs complete sorts.`);
  if (flatIdx.size) warnings.push(`${flatIdx.size} respondent(s) put every statement in the same pile and are left out.`);
  if (!forced) warnings.push("The sorts do not all use the same piles the same number of times (this is not a forced distribution), so each viewpoint is given as z scores only, without the pile each statement would sit in.");
  const empty = r.factors.map((f, i) => (f.defining.length ? -1 : i)).filter((i) => i >= 0);
  if (empty.length) warnings.push(`${empty.map(F).join(", ")}: no sort defines ${empty.length === 1 ? "it" : "them"}, so ${empty.length === 1 ? "it has" : "they have"} no statement scores. Ask for fewer viewpoints.`);
  if (r.persons < 12) warnings.push(`Only ${r.persons} sorts: enough to describe these people, thin for naming viewpoints others would share.`);
  if (ds.weighted) warnings.push("A Q analysis is unweighted: it describes the sorts that were made, not a population.");
  warnings.push("The viewpoints are numbered, not named: read each one's highest and lowest statements and name it yourself. How many to keep is a judgement — try one more and one fewer.");
  const short = (s: string) => (s.length > 42 ? `${s.slice(0, 40)}…` : s);
  return makeResult(def, ds, {
    tables, chart: { categories: names.map(short), series: scored.map((f) => ({ name: F(f), values: r.factors[f].z.map((x) => round(x, 2)) })), valueFormat: "number" },
    insights, warnings, recommendedCharts: ["bar_grouped", "heatmap", "bar_horizontal", "table"], variablesUsed: def.variables, totalCases, validN: r.persons,
  });
}
