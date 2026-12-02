import type { AnalysisResult, ChartData, ResultTable } from "./types.js";
import type { FrozenAnswers } from "./viewerAccess.js";

/**
 * ASK THE DASHBOARD (Level 5 roadmap R8, Phase 3 — 2026-12-02): a viewer of a shared report asks in words and gets
 * a table and chart with its base and test.
 *
 * WHAT IT CAN AND CANNOT ANSWER. A share link reaches a published snapshot and nothing else: there is no path from
 * a token to responses, and this does not add one. So the answer is FOUND, not computed: the question is matched to
 * one of the analyses the report froze, in the part of it this viewer is allowed to see (`FrozenAnswers`, already
 * restricted by the link's viewer rules and already protected by the minimum base). A cut nobody published cannot be
 * asked for, and the answer says so and lists what the report does cover.
 *
 *   which analysis    words in the question against each analysis's name, block title, table titles, column and row
 *                     labels; rare words count for more than words every analysis has
 *   which part        a viewer filter or drill-down value named in the question ("in the North") answers from that
 *                     frozen variant
 *   what it says      the row and column the question names, else the largest rows; the base; each test with whether
 *                     it is significant at 5 %
 *
 * NO NUMBER IS WRITTEN THAT THE SNAPSHOT DOES NOT HOLD (`numbers` lists the ones used). No model is involved.
 */
export interface SnapshotAnswer {
  status: "answered" | "not_in_report" | "empty_question";
  answer: string;
  resultId?: string;
  title?: string;
  /** the viewer filter or drill-down value the answer was read from, when the question named one */
  scope?: string | null;
  base?: { n: number; label: string };
  table?: ResultTable;
  chart?: ChartData;
  chartType?: string;
  tests?: { name: string; p: number | null; sentence: string }[];
  notes: string[];
  /** other analyses in the report that fit the question nearly as well */
  others: { id: string; title: string }[];
  /** what the report covers, when the question matched nothing */
  covers?: string[];
  numbers: number[];
}

const STOP = new Set("the a an of in on at to for and or is are was were be been do does did how what which who whom whose when where why many much with by from about our my their this that these those it its as than then there here have has had can could would should will show me tell give us we you your i please any all per vs versus between among across most least more less percent percentage share number people respondents answer answers say said".split(" "));
const stem = (w: string) => (w.length > 5 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 5 && w.endsWith("ing") ? w.slice(0, -3) : w.length > 4 && w.endsWith("ed") ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
export const askTokens = (s: string): string[] => (s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9]+/g) ?? []).filter((w) => (w.length >= 2 || /\d/.test(w)) && !STOP.has(w)).map(stem);

const TEST_NAMES: Record<string, string> = { chi_square: "Chi-square test", t_test: "t-test", welch_t: "Welch's t-test", anova: "ANOVA", proportion: "Two-proportion z-test", trend_proportion: "Trend test", correlation: "Correlation", mann_whitney: "Mann–Whitney U", kruskal_wallis: "Kruskal–Wallis", fisher_exact: "Fisher's exact test" };
const pText = (p: number | null) => (p === null ? "p not available" : p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`);
const isCategory = (r: Record<string, unknown>) => { const k = r.__kind; return k === undefined || k === "category"; };
const cellText = (v: unknown, type: string | undefined, fmt: unknown) => (typeof v !== "number" ? String(v ?? "—") : (fmt ?? type) === "pct" ? `${v}%` : String(v));

interface Candidate { id: string; title: string; result: AnalysisResult; fields: { tokens: Set<string>; weight: number }[] }

function candidates(results: Record<string, AnalysisResult>, titles: Record<string, string>): Candidate[] {
  return Object.entries(results).filter(([, r]) => r && !r.error && (r.tables?.length || r.chart?.kpis?.length || r.chart?.series?.length)).map(([id, r]) => {
    const t = r.tables?.[0];
    const rowKey = t?.columns[0]?.key ?? "row";
    return {
      id, title: titles[id] || r.name || t?.title || "Analysis", result: r,
      fields: [
        { tokens: new Set(askTokens(`${titles[id] ?? ""} ${r.name ?? ""}`)), weight: 3 },
        { tokens: new Set(askTokens((r.tables ?? []).map((x) => x.title).join(" "))), weight: 3 },
        { tokens: new Set(askTokens((t?.columns ?? []).slice(1).map((c) => `${c.label} ${c.group ?? ""}`).join(" "))), weight: 2 },
        { tokens: new Set(askTokens((t?.rows ?? []).filter(isCategory).map((x) => String(x[rowKey] ?? "")).join(" "))), weight: 1 },
        { tokens: new Set(askTokens((r.chart?.kpis ?? []).map((k) => k.label).join(" "))), weight: 2 },
      ],
    };
  });
}

/** the label with any significance letter ("Female (b)") removed */
const plain = (label: string) => label.replace(/\s*\([a-z]\)\s*$/i, "");
const named = (label: string, q: Set<string>) => { const ts = askTokens(plain(label)); return ts.length > 0 && ts.every((x) => q.has(x)); };

export function askSnapshot(question: string, view: FrozenAnswers, opts: { titles?: Record<string, string> } = {}): SnapshotAnswer {
  const empty = { notes: [], others: [], numbers: [] };
  const q0 = askTokens(String(question ?? "").slice(0, 400));
  if (!q0.length) return { status: "empty_question", answer: "Ask about something this report shows, for example “satisfaction by region”.", ...empty };
  const titles = opts.titles ?? {};

  /* which part: a viewer filter or a drill-down value the question names in full */
  const qset0 = new Set(q0);
  let results = view.results, scope: string | null = null, scopeTokens: string[] = [];
  const filter = view.filters.find((f) => named(f.name, qset0) && view.filterResults?.[f.id]);
  const drill = filter ? undefined : view.drill?.values.find((v) => named(v.label, qset0) && view.drill?.results[String(v.value)]);
  if (filter) { results = view.filterResults![filter.id]; scope = filter.name; scopeTokens = askTokens(filter.name); }
  else if (drill) { results = view.drill!.results[String(drill.value)]; scope = `${view.drill!.label}: ${drill.label}`; scopeTokens = askTokens(drill.label); }

  const cands = candidates(results, titles);
  const covers = [...new Set(cands.map((c) => c.title))].slice(0, 12);
  if (!cands.length) return { status: "not_in_report", answer: scope ? `This report holds nothing for ${scope}.` : "This report holds no tables or charts to answer from.", scope, covers, ...empty };

  /* which analysis: rare words count for more; the words that named the part are not matched again */
  const df = new Map<string, number>();
  for (const c of cands) for (const tk of new Set(c.fields.flatMap((f) => [...f.tokens]))) df.set(tk, (df.get(tk) ?? 0) + 1);
  const idf = (tk: string) => Math.log(1 + cands.length / (df.get(tk) ?? cands.length));
  const q = scope ? q0.filter((tk) => !scopeTokens.includes(tk)) : q0;
  const words = q.length ? q : q0;
  const scored = cands.map((c) => ({ c, score: words.reduce((s, tk) => s + Math.max(0, ...c.fields.map((f) => (f.tokens.has(tk) ? f.weight : 0))) * idf(tk), 0) })).sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score <= 0) {
    return { status: "not_in_report", scope, covers, ...empty, answer: `This report does not show that${scope ? ` for ${scope}` : ""}. It answers from what was published and cannot run new cuts. It covers: ${covers.slice(0, 8).join("; ")}${covers.length > 8 ? "; and more" : ""}.` };
  }
  const others = scored.slice(1).filter((s) => s.score >= best.score * 0.8 && s.c.title !== best.c.title).slice(0, 3).map((s) => ({ id: s.c.id, title: s.c.title }));
  const r = best.c.result, t = r.tables?.[0];
  const qset = new Set(words);
  const numbers: number[] = [];
  const notes: string[] = [];
  let said = "";

  if (t) {
    const rowKey = t.columns[0]?.key ?? "row";
    const valueCols = t.columns.slice(1).filter((c) => !c.suppressed);
    const col = valueCols.find((c) => c.key !== "__total" && named(c.label, qset)) ?? valueCols.find((c) => c.key === "__total") ?? valueCols[0];
    const cats = t.rows.filter(isCategory);
    const colBase = col ? (t.columnBases?.[col.key] ?? null) : null;
    if (t.columns.slice(1).some((c) => c.suppressed)) notes.push("Some columns are hidden because their base is under the report's minimum.");
    if (col && cats.length) {
      const of = col.key === "__total" || valueCols.length === 1 ? "" : ` among ${plain(col.label)}`;
      const cell = (row: Record<string, unknown>) => { const v = row[col.key]; if (typeof v === "number") numbers.push(v); return cellText(v, col.type, row.__format); };
      const asked = cats.filter((row) => named(String(row[rowKey] ?? ""), qset));
      const pick = asked.length ? asked : [...cats].filter((row) => typeof row[col.key] === "number").sort((a, b) => (b[col.key] as number) - (a[col.key] as number)).slice(0, 3);
      if (pick.length) said = asked.length
        ? `${pick.map((row) => `${String(row[rowKey])}: ${cell(row)}`).join("; ")}${of}.`
        : `Highest${of}: ${pick.map((row) => `${String(row[rowKey])} (${cell(row)})`).join(", ")}.`;
      if (colBase !== null && col.key !== "__total") { numbers.push(colBase); notes.push(`Base for ${plain(col.label)}: n = ${colBase}.`); }
    }
  } else if (r.chart?.kpis?.length) {
    said = `${r.chart.kpis.slice(0, 4).map((k) => { if (typeof k.value === "number") numbers.push(k.value); return `${k.label}: ${k.value}${k.unit ?? ""}`; }).join("; ")}.`;
  }

  const tests = (r.tests ?? []).slice(0, 3).map((x) => {
    const name = TEST_NAMES[x.test] ?? x.test.replace(/_/g, " ");
    const sig = x.p === null ? "could not be computed" : x.p < 0.05 ? "significant at 5%" : "not significant at 5%";
    return { name, p: x.p, sentence: `${name}${x.note ? ` (${x.note})` : ""}: ${pText(x.p)}, ${sig}.` };
  });
  const base = { n: r.base?.n ?? t?.base?.n ?? 0, label: r.base?.label ?? "All respondents" };
  numbers.push(base.n);
  for (const w of (r.warnings ?? []).slice(0, 2)) notes.push(w);
  const answer = [`${best.c.title}${scope ? ` (${scope})` : ""}.`, said, `Base: n = ${base.n}${scope ? "" : ` (${base.label})`}.`, tests[0]?.sentence ?? "No statistical test is attached to this analysis."].filter(Boolean).join(" ");
  return { status: "answered", answer, resultId: best.c.id, title: best.c.title, scope, base, table: t, chart: r.chart, chartType: r.advice?.type ?? r.recommendedCharts?.[0], tests, notes, others, numbers };
}

/** the titles a report's blocks or widgets give its analyses (the words a viewer sees on the page) */
export function blockTitles(definition: { blocks?: { type?: string; title?: string; analysisId?: string }[]; widgets?: { title?: string; analysisId?: string }[] | null }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const b of [...(definition.blocks ?? []), ...(definition.widgets ?? [])]) if (b.analysisId && b.title && !out[b.analysisId]) out[b.analysisId] = b.title;
  return out;
}
