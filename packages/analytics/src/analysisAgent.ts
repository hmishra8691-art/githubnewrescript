import type { AnalysisDefinition, DatasetSpec } from "./types.js";
import { categoricalColumn, categoriesOf, labelOf, numericColumn, type Dataset, type VariableMeta } from "./dataset.js";
import { describe } from "./stats/descriptive.js";
import { kruskalWallis, oneWayAnova, twoWayAnova, chiSquare, type TestResult } from "./stats/tests.js";
import { ols, type LinearModel } from "./stats/regression.js";
import { relativeImportance, MAX_SHAPLEY } from "./stats/relativeImportance.js";
import { adjustP, pairwiseComparisons, CORRECTION_WORDS, type CorrectionMethod } from "./posthoc.js";
import { skewness } from "./dataAdvice.js";

/**
 * THE ANALYSIS AGENT (Level 5 roadmap M6, Phase 3 — 2026-12-03).
 *
 * The planner turns one sentence into one analysis; the plan run computes what the plan lists; the synthesis screens
 * every outcome against every demographic. None of them FOLLOWS a result: a researcher who sees "satisfaction
 * differs by region" still has to ask which regions, whether it survives holding gender constant, whether the gap
 * is the same for men and women, what else moves with satisfaction, and whether those things account for the gap.
 * This does that chain for one question, each step chosen from what the step before found, and keeps the trail:
 *
 *   understand    which variable the question is about (asks back when it is none or several)
 *   describe      the outcome: base, mean, spread, shape. A thin base stops the investigation; a skewed or
 *                 ceilinged outcome switches the later comparisons to rank tests
 *   screen        the outcome across every cut, as ONE family of tests (Holm by default): which differences hold
 *   pairwise      for each cut that holds and has more than two groups: which groups differ from which
 *   adjust        for the strongest cuts, two at a time: does each difference remain with the other held constant,
 *                 and is the gap the same across the other's groups (interaction)
 *   drivers       which measured variables move with the outcome, as shares of the variance explained, with the
 *                 model's assumption checks; a near-copy of the outcome is set aside, not counted as a driver
 *   account       for the largest group gap: how much of it remains once the leading drivers are held constant
 *
 * Every number comes from the statistics in this package, on the dataset given; no model writes a number or a
 * sentence. Every step names the step that led to it and carries an ordinary analysis definition, so a person can
 * open the same analysis in the Analysis tab. It stops when nothing found leads further, or at the step budget, and
 * says which. It reports association, never cause. It reads unweighted answers and says so on a weighted dataset.
 */
export type AgentAction = "understand" | "describe" | "screen" | "pairwise" | "adjust" | "drivers" | "account";
export interface AgentStep {
  id: string; n: number; action: AgentAction; title: string;
  /** why this step was taken, and the step whose result led to it */
  why: string; because?: string;
  did: string;
  numbers: { label: string; value: string }[];
  concluded: string;
  /** the same analysis as an ordinary definition, to open or save */
  definition?: AnalysisDefinition;
  cautions: string[];
}
export interface AgentPoint { text: string; steps: string[] }
export interface Investigation {
  ok: true;
  question: string;
  outcome: { name: string; label: string; role: VariableMeta["role"] };
  steps: AgentStep[];
  answer: { headline: string; points: AgentPoint[]; cautions: string[]; notExamined: string[] };
  analyses: AnalysisDefinition[];
  stopped: string;
  budget: { used: number; max: number };
  n: number;
}
export interface AgentRefusal { ok: false; reason: string; candidates: { name: string; label: string }[] }
export interface AgentOptions { alpha?: number; method?: CorrectionMethod; maxSteps?: number; dataset?: DatasetSpec; /** restrict the cuts examined */ cuts?: string[]; minBase?: number }

const f2 = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? "n/a" : x.toFixed(d));
const pct = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "n/a" : `${Math.round(x * 100)}%`);
const fp = (p: number | null | undefined) => (p == null ? "p n/a" : p < 0.001 ? "p < .001" : `p = ${p.toFixed(3).replace(/^0/, "")}`);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]+/g, " ").split(" ").filter((w) => w.length > 2 && !STOP.has(w));
const STOP = new Set(["the", "and", "for", "what", "why", "which", "who", "how", "does", "did", "are", "was", "with", "that", "this", "our", "overall", "drives", "drive", "driver", "drivers", "differ", "differs", "lower", "higher", "low", "high", "explain", "explains", "behind", "about", "from", "among", "between", "across", "people", "respondents", "more", "less", "than", "most", "least", "score", "scores", "rating", "ratings"]);

/** which variable a question is about: a variable name or question code as a word wins; else the labels sharing most words */
export function resolveOutcome(question: string, ds: Dataset): { variable: VariableMeta } | { ambiguous: VariableMeta[] } | { none: VariableMeta[] } {
  const usable = ds.variables.filter((v) => (v.role === "scale" || v.role === "numeric" || v.role === "categorical") && !v.hidden);
  const text = ` ${question.toLowerCase().replace(/[^a-z0-9_]+/g, " ")} `;
  const named = usable.filter((v) => text.includes(` ${v.name.toLowerCase()} `) || (v.questionCode && v.name === ds.variables.find((x) => x.questionCode === v.questionCode)?.name && text.includes(` ${String(v.questionCode).toLowerCase()} `)));
  /* the first variable named is the outcome; later ones are read as cuts by the caller */
  if (named.length) { const first = named.sort((a, b) => text.indexOf(` ${a.name.toLowerCase()} `) - text.indexOf(` ${b.name.toLowerCase()} `))[0]!; return { variable: first }; }
  const qw = new Set(words(question));
  const scored = usable.map((v) => { const lw = words(v.itemLabel ? `${v.label} ${v.itemLabel}` : v.label); const hit = lw.filter((w) => qw.has(w)).length; return { v, score: lw.length ? hit / Math.sqrt(lw.length) : 0, hit }; }).filter((x) => x.hit > 0).sort((a, b) => b.score - a.score);
  const outcomes = usable.filter((v) => v.role === "scale" || v.role === "numeric").slice(0, 12);
  if (!scored.length) return { none: outcomes };
  const top = scored.filter((x) => x.score >= scored[0]!.score - 1e-9);
  return top.length === 1 ? { variable: top[0]!.v } : { ambiguous: top.map((x) => x.v).slice(0, 8) };
}

const groupsOf = (ds: Dataset, y: (number | null)[], g: string) => {
  const cats = categoriesOf(ds, g), gv = categoricalColumn(ds, g);
  const by = new Map<string, number[]>(cats.map((c) => [c.code, []]));
  y.forEach((v, i) => { const c = gv[i]; if (v == null || c == null || Array.isArray(c)) return; by.get(c)?.push(v); });
  return cats.map((c) => ({ code: c.code, label: c.label, values: by.get(c.code) ?? [] })).filter((x) => x.values.length >= 2);
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const dummies = (ds: Dataset, g: string): { name: string; values: (number | null)[] }[] => {
  const cats = categoriesOf(ds, g), gv = categoricalColumn(ds, g);
  return cats.slice(1).map((c) => ({ name: `${g}=${c.label}`, values: gv.map((x) => (x == null || Array.isArray(x) ? null : x === c.code ? 1 : 0)) }));
};

export function investigate(ds: Dataset, goal: { question?: string; outcome?: string }, opts: AgentOptions = {}): Investigation | AgentRefusal {
  const alpha = opts.alpha ?? 0.05, method = opts.method ?? "holm", max = opts.maxSteps ?? 12, minBase = opts.minBase ?? 30;
  const spec: DatasetSpec = opts.dataset ?? ds.spec;
  const question = (goal.question ?? "").trim();
  const cand = (vs: VariableMeta[]) => vs.map((v) => ({ name: v.name, label: v.label }));
  let out: VariableMeta | undefined;
  if (goal.outcome) { out = ds.byName.get(goal.outcome); if (!out) return { ok: false, reason: `There is no variable called ${goal.outcome} in this dataset.`, candidates: [] }; }
  else {
    if (!question) return { ok: false, reason: "Ask a question that names what to look into, for example “what is behind overall satisfaction?”", candidates: [] };
    const r = resolveOutcome(question, ds);
    if ("none" in r) return { ok: false, reason: "The question does not name anything measured in this survey. Say which of these it is about.", candidates: cand(r.none) };
    if ("ambiguous" in r) return { ok: false, reason: "The question could be about more than one variable. Say which.", candidates: cand(r.ambiguous) };
    out = r.variable;
  }
  if (out.role !== "scale" && out.role !== "numeric" && out.role !== "categorical") return { ok: false, reason: `${out.label} is ${out.role === "text" ? "open text" : `a ${out.role} variable`}; the agent investigates a rating, a number or a single choice.`, candidates: [] };
  const Y = out;
  const steps: AgentStep[] = [];
  const analyses: AnalysisDefinition[] = [];
  const cautions = new Set<string>();
  const points: AgentPoint[] = [];
  const add = (s: Omit<AgentStep, "id" | "n">): AgentStep => { const st = { ...s, id: `s${steps.length + 1}`, n: steps.length + 1 }; steps.push(st); if (st.definition) analyses.push(st.definition); for (const c of st.cautions) cautions.add(c); return st; };
  const room = () => steps.length < max;
  const D = (name: string, kind: AnalysisDefinition["kind"], variables: string[], options: Record<string, unknown> = {}): AnalysisDefinition => ({ name, kind, dataset: spec, variables, options: { ...options, agent: true }, notes: question ? `From the investigation: “${question}”` : "From an investigation" });
  const done = (stopped: string, headline: string, notExamined: string[] = []): Investigation => ({
    ok: true, question, outcome: { name: Y.name, label: Y.label, role: Y.role }, steps,
    answer: { headline, points, cautions: [...cautions], notExamined }, analyses, stopped, budget: { used: steps.length, max }, n: ds.cases.length,
  });
  if (ds.weighted) cautions.add("This dataset is weighted. The agent's tests read the unweighted answers; a weighted table of the same cut can differ slightly.");
  if (ds.truncatedAt) cautions.add(`Only the first ${ds.truncatedAt} responses were loaded.`);

  /* 1 understand */
  const understood = add({ action: "understand", title: "What the question is about", why: goal.outcome ? "The outcome was given." : "The question has to name something measured.", did: goal.outcome ? `Took ${Y.name} as the outcome.` : `Read the question and matched it to ${Y.name}.`, numbers: [{ label: "Outcome", value: `${Y.name}: ${Y.label}` }], concluded: `The investigation is about ${Y.label} (${Y.name}).`, cautions: [] });

  /* a single-choice outcome: its distribution across the cuts, and no further (no mean to explain) */
  const cutPool = ds.variables.filter((v) => v.role === "categorical" && !v.hidden && v.name !== Y.name && (!v.name.startsWith("_") || !!opts.cuts?.includes(v.name)) && v.optionCode == null && v.rowCode == null && (!opts.cuts || opts.cuts.includes(v.name)) && (v.questionId == null || v.questionId !== Y.questionId) && categoriesOf(ds, v.name).length >= 2 && categoriesOf(ds, v.name).length <= 12);
  if (Y.role === "categorical") {
    const yv = categoricalColumn(ds, Y.name), ycats = categoriesOf(ds, Y.name);
    const answered = yv.filter((x) => x != null && !Array.isArray(x)).length;
    add({ action: "describe", title: `${Y.label}: the answers`, why: "Before comparing groups, the base has to be enough.", because: understood.id, did: "Counted the answers.", numbers: [{ label: "Answered", value: String(answered) }, ...ycats.slice(0, 8).map((c) => ({ label: c.label, value: pct(yv.filter((x) => x === c.code).length / Math.max(1, answered)) }))], concluded: answered < minBase ? `Only ${answered} answers: too few to compare groups.` : `${answered} answers.`, definition: D(`${Y.label}: distribution`, "descriptive", [Y.name]), cautions: [] });
    if (answered < minBase) return done("the base is too small to go further", `${Y.label} has only ${answered} answers, too few to compare groups.`);
    const raws = cutPool.map((g) => { const cb = categoriesOf(ds, g.name), gv = categoricalColumn(ds, g.name); const t = ycats.map(() => cb.map(() => 0)); yv.forEach((a, i) => { const b = gv[i]; if (a == null || b == null || Array.isArray(a) || Array.isArray(b)) return; const r = ycats.findIndex((c) => c.code === a), c = cb.findIndex((x) => x.code === b); if (r >= 0 && c >= 0) t[r]![c]!++; }); return { g, r: chiSquare(t) }; }).filter((x) => x.r.p != null);
    const adj = adjustP(raws.map((x) => x.r.p), method);
    const holds = raws.map((x, i) => ({ ...x, pAdj: adj[i]! })).filter((x) => x.pAdj != null && x.pAdj < alpha).sort((a, b) => (b.r.effectSize?.value ?? 0) - (a.r.effectSize?.value ?? 0));
    if (room()) {
      const s = add({ action: "screen", title: `${Y.label} across ${raws.length} cuts`, why: "Which groups answer differently.", because: "s2", did: `Chi-square of ${Y.name} by each of ${raws.length} cuts, corrected together (${CORRECTION_WORDS[method]}).`, numbers: raws.map((x, i) => ({ label: labelOf(ds, x.g.name), value: `${fp(adj[i])} adjusted, Cramér's V ${f2(x.r.effectSize?.value)}` })), concluded: holds.length ? `The answers differ by ${holds.map((x) => labelOf(ds, x.g.name)).join(", ")}.` : "No cut shows a difference that holds after correction.", cautions: [] });
      for (const h of holds.slice(0, 3)) analyses.push({ ...D(`${Y.label} by ${labelOf(ds, h.g.name)}`, "crosstab", [Y.name, h.g.name], { significance: true }), rows: [Y.name], columns: [h.g.name], measure: "pct_col" });
      if (holds.length) points.push({ text: `${Y.label} is answered differently by ${holds.map((x) => `${labelOf(ds, x.g.name)} (Cramér's V ${f2(x.r.effectSize?.value)}, ${fp(x.pAdj)} adjusted)`).join("; ")}.`, steps: [s.id] });
      else points.push({ text: `No demographic or segment cut shows a difference in ${Y.label} that holds after correcting for ${raws.length} tests.`, steps: [s.id] });
    }
    cautions.add("These are associations in survey answers, not causes.");
    return done("a single-choice outcome is compared across cuts and not modelled further", holds.length ? `${Y.label} differs most by ${labelOf(ds, holds[0]!.g.name)}.` : `Nothing examined separates the answers to ${Y.label}.`, ["Drivers of a single-choice outcome (a model of which answer is chosen) are not examined by the agent."]);
  }

  /* 2 describe */
  const y = numericColumn(ds, Y.name);
  const d = describe(y);
  const vals = y.filter((v): v is number => v != null);
  const sk = skewness(vals);
  const cats = Y.role === "scale" ? categoriesOf(ds, Y.name) : [];
  const topCode = cats.length ? Math.max(...cats.map((c) => Number(c.code)).filter(Number.isFinite)) : null;
  const atTop = topCode != null && vals.length ? vals.filter((v) => v === topCode).length / vals.length : null;
  const ranks = (sk != null && Math.abs(sk) > 1) || (atTop != null && atTop >= 0.5);
  const describeCautions: string[] = [];
  if (d.missing && d.n && d.missing / (d.n + d.missing) > 0.2) describeCautions.push(`${pct(d.missing / (d.n + d.missing))} of respondents have no answer to ${Y.name}; everything below is about those who answered.`);
  const s2 = add({ action: "describe", title: `${Y.label}: the outcome`, why: "The base and the shape of the outcome decide which comparisons are sound.", because: understood.id, did: "Base, mean, spread and shape.",
    numbers: [{ label: "Answered", value: String(d.n) }, { label: "Mean", value: f2(d.mean) }, { label: "SD", value: f2(d.sd) }, ...(d.ci95 ? [{ label: "95% CI of the mean", value: `${f2(d.ci95[0])} to ${f2(d.ci95[1])}` }] : []), ...(sk != null ? [{ label: "Skewness", value: f2(sk) }] : []), ...(atTop != null ? [{ label: "At the top of the scale", value: pct(atTop) }] : [])],
    concluded: d.n < minBase ? `Only ${d.n} answers: too few to compare groups or fit a model.` : !d.sd ? "Everyone gave the same answer: there is nothing to explain." : ranks ? `${d.n} answers, mean ${f2(d.mean)}. The answers are ${atTop != null && atTop >= 0.5 ? `bunched at the top of the scale (${pct(atTop)})` : `strongly skewed (${f2(sk)})`}, so groups are compared with rank tests.` : `${d.n} answers, mean ${f2(d.mean)} (SD ${f2(d.sd)}). The shape allows comparisons of means.`,
    definition: D(`${Y.label}: description`, "descriptive", [Y.name]), cautions: describeCautions });
  if (d.n < minBase) return done("the base is too small to go further", `${Y.label} has only ${d.n} answers, too few to compare groups or fit a model.`);
  if (!d.sd) return done("the outcome does not vary", `Everyone gave the same answer to ${Y.label}.`);

  /* 3 screen */
  type Hit = { g: VariableMeta; r: TestResult; pAdj: number | null; groups: ReturnType<typeof groupsOf>; small: string[] };
  const raws: Hit[] = cutPool.map((g): Hit | null => { const groups = groupsOf(ds, y, g.name); if (groups.length < 2) return null; const r = (ranks ? kruskalWallis : oneWayAnova)(groups); if (r.p == null || !Number.isFinite(r.statistic ?? NaN)) return null; return { g, r, pAdj: null, groups, small: groups.filter((x) => x.values.length < minBase).map((x) => `${x.label} (n=${x.values.length})`) }; }).filter((x): x is Hit => !!x);
  const adj = adjustP(raws.map((x) => x.r.p), method);
  raws.forEach((x, i) => { x.pAdj = adj[i] ?? null; });
  const holds = raws.filter((x) => x.pAdj != null && x.pAdj < alpha).sort((a, b) => (b.r.effectSize?.value ?? 0) - (a.r.effectSize?.value ?? 0));
  const testName = ranks ? "Kruskal–Wallis" : "ANOVA", testOpt = ranks ? "kruskal_wallis" : "anova_one_way";
  let screen: AgentStep | null = null;
  if (!raws.length) points.push({ text: "There is no categorical variable with 2 to 12 groups to compare the outcome across.", steps: [s2.id] });
  else if (room()) {
    const lostToCorrection = raws.filter((x) => x.r.p != null && x.r.p < alpha && !(x.pAdj != null && x.pAdj < alpha));
    const smalls = holds.flatMap((x) => x.small.map((s) => `${labelOf(ds, x.g.name)}: ${s}`));
    screen = add({ action: "screen", title: `${Y.label} across ${raws.length} cut${raws.length === 1 ? "" : "s"}`, why: ranks ? "Which groups differ. Rank tests, because of the outcome's shape." : "Which groups differ.", because: s2.id,
      did: `${testName} of ${Y.name} by each of ${raws.length} cut${raws.length === 1 ? "" : "s"}, corrected together as one family (${CORRECTION_WORDS[method]}, α = ${alpha}).`,
      numbers: [...raws].sort((a, b) => (a.pAdj ?? 1) - (b.pAdj ?? 1)).map((x) => ({ label: labelOf(ds, x.g.name), value: `${fp(x.pAdj)} adjusted (${fp(x.r.p)} before), ${x.r.effectSize?.name ?? "effect"} ${f2(x.r.effectSize?.value, 3)}` })),
      concluded: holds.length ? `${holds.length} of ${raws.length} hold after correction: ${holds.map((x) => labelOf(ds, x.g.name)).join(", ")}.${lostToCorrection.length ? ` ${lostToCorrection.map((x) => labelOf(ds, x.g.name)).join(", ")} looked different on ${lostToCorrection.length === 1 ? "its" : "their"} own and did not survive the correction.` : ""}` : `None of the ${raws.length} holds after correction.${lostToCorrection.length ? ` ${lostToCorrection.map((x) => labelOf(ds, x.g.name)).join(", ")} looked different alone and did not survive it.` : ""}`,
      cautions: smalls.length ? [`Small groups (under ${minBase}): ${smalls.slice(0, 6).join("; ")}.`] : [] });
    for (const h of holds.slice(0, 4)) analyses.push(D(`${Y.label} by ${labelOf(ds, h.g.name)}`, "test", [Y.name, h.g.name], { test: testOpt }));
    if (!holds.length) points.push({ text: `${Y.label} does not differ by any of the ${raws.length} cuts examined once the tests are corrected together.`, steps: [screen.id] });
  }

  /* 4 pairwise: which groups, for each cut that holds */
  const gap: { cut: Hit; hi: { code: string; label: string; mean: number; n: number }; lo: { code: string; label: string; mean: number; n: number } }[] = [];
  for (const h of holds.slice(0, 3)) {
    const ms = h.groups.map((x) => ({ code: x.code, label: x.label, mean: mean(x.values), n: x.values.length })).sort((a, b) => b.mean - a.mean);
    const hi = ms[0]!, lo = ms[ms.length - 1]!;
    gap.push({ cut: h, hi, lo });
    const lab = labelOf(ds, h.g.name);
    if (h.groups.length === 2 || !room()) { points.push({ text: `${Y.label} is higher among ${hi.label} (${f2(hi.mean)}, n=${hi.n}) than ${lo.label} (${f2(lo.mean)}, n=${lo.n}) (${testName}, ${fp(h.pAdj)} adjusted, ${h.r.effectSize?.name} ${f2(h.r.effectSize?.value, 3)}).`, steps: [screen!.id] }); continue; }
    const pw = pairwiseComparisons(ds, Y.name, h.g.name, { alpha, method, nonparametric: ranks });
    const st = add({ action: "pairwise", title: `${lab}: which groups differ`, why: `${lab} has ${h.groups.length} groups; the overall test does not say which differ.`, because: screen!.id, did: `Every pair of ${lab} groups (${pw.test === "mann_whitney" ? "Mann–Whitney" : "Welch t"}), corrected within the ${pw.pairs.length} pairs (${CORRECTION_WORDS[method]}).`,
      numbers: [...ms.map((m) => ({ label: `${m.label} mean`, value: `${f2(m.mean)} (n=${m.n})` })), ...[...pw.pairs].sort((a, b) => (a.pAdj ?? 1) - (b.pAdj ?? 1)).slice(0, Math.max(3, pw.significant.length)).slice(0, 10).map((p) => ({ label: `${p.a} vs ${p.b}`, value: `${f2(p.diff)} difference, ${fp(p.pAdj)} adjusted${p.significant ? ", holds" : ""}` })), ...(pw.pairs.length > Math.min(10, Math.max(3, pw.significant.length)) ? [{ label: "Other pairs", value: `${pw.pairs.length - Math.min(10, Math.max(3, pw.significant.length))} more, none closer to holding` }] : [])],
      concluded: pw.significant.length ? `${pw.significant.length} of ${pw.pairs.length} pairs differ: ${pw.significant.slice(0, 5).map((p) => `${p.a} vs ${p.b}`).join("; ")}.` : `No single pair differs after correction, though the groups differ overall; the difference is spread across groups.`,
      definition: D(`${Y.label} by ${lab}: pairs`, "test", [Y.name, h.g.name], { test: testOpt, posthoc: true, correction: method }), cautions: [] });
    points.push({ text: `${Y.label} differs by ${lab}: ${hi.label} highest (${f2(hi.mean)}), ${lo.label} lowest (${f2(lo.mean)}); ${pw.significant.length ? `${pw.significant.length} of ${pw.pairs.length} pairs differ after correction` : "no single pair stands out after correction"}.`, steps: [screen!.id, st.id] });
  }

  /* 5 adjust: the strongest cuts two at a time */
  const top = holds.slice(0, 3);
  for (let i = 0; i < top.length && room(); i++) for (let j = i + 1; j < top.length && room(); j++) {
    const a = top[i]!, b = top[j]!;
    const av = categoricalColumn(ds, a.g.name), bv = categoricalColumn(ds, b.g.name);
    const rows = y.map((v, k) => ({ a: av[k], b: bv[k], y: v })).filter((r): r is { a: string; b: string; y: number } => r.y != null && typeof r.a === "string" && typeof r.b === "string");
    let tw: ReturnType<typeof twoWayAnova>;
    try { tw = twoWayAnova(rows); } catch { continue; }
    if (tw.factorA.p == null || tw.factorB.p == null) continue;
    const la = labelOf(ds, a.g.name), lb = labelOf(ds, b.g.name);
    const stays = (r: TestResult) => r.p != null && r.p < alpha;
    const inter = tw.interaction.p != null && tw.interaction.p < alpha;
    const st = add({ action: "adjust", title: `${la} and ${lb} together`, why: `Both ${la} and ${lb} hold on their own; groups of one can be unevenly spread across the other.`, because: screen!.id, did: `Two-way analysis of variance of ${Y.name} on ${la} and ${lb} with their interaction (each effect with the other held constant).`,
      numbers: [{ label: `${la}, ${lb} held constant`, value: `F = ${f2(tw.factorA.statistic)}, ${fp(tw.factorA.p)}, partial η² ${f2(tw.factorA.effectSize?.value, 3)}` }, { label: `${lb}, ${la} held constant`, value: `F = ${f2(tw.factorB.statistic)}, ${fp(tw.factorB.p)}, partial η² ${f2(tw.factorB.effectSize?.value, 3)}` }, { label: "Interaction", value: `F = ${f2(tw.interaction.statistic)}, ${fp(tw.interaction.p)}` }],
      concluded: `${stays(tw.factorA) ? `The ${la} difference remains with ${lb} held constant` : `The ${la} difference does not remain once ${lb} is held constant`}; ${stays(tw.factorB) ? `the ${lb} difference remains with ${la} held constant` : `the ${lb} difference does not remain once ${la} is held constant`}. ${inter ? `The ${la} gap is not the same in every ${lb} group (interaction).` : `There is no sign that the ${la} gap depends on ${lb}.`}`,
      definition: D(`${Y.label} by ${la} and ${lb}`, "test", [Y.name, a.g.name, b.g.name], { test: "anova_two_way" }), cautions: ranks ? ["The two-way step compares means; with this outcome's shape read its p-values as approximate."] : [] });
    if (!stays(tw.factorA) || !stays(tw.factorB) || inter) points.push({ text: st.concluded, steps: [st.id] });
    else points.push({ text: `${la} and ${lb} each matter with the other held constant, and the two do not interact.`, steps: [st.id] });
  }

  /* 6 drivers */
  let drivers: { name: string; label: string; share: number; beta: number | null }[] = [];
  let fitAll: LinearModel | null = null;
  /* candidates: ratings and numbers a respondent gave. Not the system's own columns, not totals, and not the columns of a ranking or an allocation (they sum to a constant, so no model can separate them) */
  const pool = ds.variables.filter((v) => (v.role === "scale" || v.role === "numeric") && !v.hidden && v.name !== Y.name && !v.name.startsWith("_") && !v.derived && v.optionCode == null).map((v) => ({ v, x: numericColumn(ds, v.name) })).filter(({ x }) => { const xs = x.filter((t): t is number => t != null); return xs.length >= minBase && new Set(xs).size > 1; });
  const corr = (x: (number | null)[]) => { const p = x.map((t, i) => [t, y[i]] as const).filter((q): q is readonly [number, number] => q[0] != null && q[1] != null); if (p.length < 3) return 0; const mx = mean(p.map((q) => q[0])), my = mean(p.map((q) => q[1])); let sxy = 0, sxx = 0, syy = 0; for (const [a, b] of p) { sxy += (a - mx) * (b - my); sxx += (a - mx) ** 2; syy += (b - my) ** 2; } return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0; };
  const withR = pool.map((p) => ({ ...p, r: corr(p.x) }));
  const copies = withR.filter((p) => Math.abs(p.r) >= 0.9);
  const usable = withR.filter((p) => Math.abs(p.r) < 0.9).sort((a, b) => Math.abs(b.r) - Math.abs(a.r)).slice(0, MAX_SHAPLEY);
  let driverStep: AgentStep | null = null;
  if (usable.length >= 2 && room()) {
    const ri = relativeImportance(y, usable.map((p) => p.x));
    const fit = ols(y, { predictors: usable.map((p) => ({ name: p.v.name, values: p.x })) });
    if ("error" in ri || "error" in fit) points.push({ text: `A driver model of ${Y.label} could not be fitted on ${usable.length} candidates (${"error" in ri ? ri.error : (fit as { error: string }).error}).`, steps: [s2.id] });
    else {
      fitAll = fit;
      const shares = ri.shapley ?? ri.johnson;
      const tot = shares.reduce((a, b) => a + b, 0) || 1;
      drivers = usable.map((p, i) => ({ name: p.v.name, label: p.v.itemLabel ?? p.v.label, share: shares[i]! / tot, beta: fit.coefficients.find((c) => c.term === p.v.name)?.standardized ?? null })).sort((a, b) => b.share - a.share);
      const perPredictor = ri.n / usable.length;
      const highVif = Object.entries(fit.vif).filter(([, v]) => v > 10).map(([k]) => k);
      const dc: string[] = [...fit.warnings, "A model cannot tell a driver from a consequence: a variable that follows from the outcome appears here exactly as one that leads to it."];
      const followers = usable.filter((p) => p.v.nps && !Y.nps).map((p) => p.v.itemLabel ?? p.v.label);
      if (followers.length) dc.push(`${followers.join(", ")} is a recommendation score, which usually follows from an experience rather than causing it; read its share with that in mind.`);
      if (perPredictor < 10) dc.push(`Only ${Math.round(perPredictor)} complete answers per candidate driver; the shares are unstable.`);
      if (highVif.length) dc.push(`${highVif.join(", ")} overlap strongly with other candidates; their shares divide credit between near-duplicates and their coefficients are not read.`);
      const leading = drivers.filter((x) => x.share >= 0.1).slice(0, 4);
      driverStep = add({ action: "drivers", title: `What moves with ${Y.label}`, why: "Group differences say who; this asks what else rises and falls with the outcome.", because: s2.id, did: `Relative importance (${ri.shapley ? "Shapley" : "Johnson"} shares of R²) and a linear model of ${Y.name} on ${usable.length} measured variables${copies.length ? `; ${copies.map((c) => c.v.name).join(", ")} set aside as near-copies of the outcome (|r| ≥ .90)` : ""}.`,
        numbers: [{ label: "Complete answers", value: String(ri.n) }, { label: "Variance explained (R²)", value: f2(ri.r2) }, ...drivers.slice(0, 8).map((x) => ({ label: x.label, value: `${pct(x.share)} of the explained variance${x.beta != null && !highVif.includes(x.name) ? `, β ${f2(x.beta)}` : ""}` }))],
        concluded: ri.r2 < 0.05 ? `The measured variables explain almost none of ${Y.label} (R² ${f2(ri.r2)}): nothing here is a driver.` : `Together they explain ${pct(ri.r2)} of the variation. ${leading.length ? `Leading: ${leading.map((x) => `${x.label} (${pct(x.share)})`).join(", ")}.` : "No single variable carries a tenth of it."}`,
        definition: D(`Drivers of ${Y.label}`, "regression", [Y.name, ...usable.map((p) => p.v.name)], { model: "linear", relativeImportance: true }), cautions: dc });
      if (ri.r2 >= 0.05 && leading.length) points.push({ text: `What moves with ${Y.label}: ${leading.map((x) => `${x.label} (${pct(x.share)} of the explained variance)`).join(", ")}; all measured variables together explain ${pct(ri.r2)}.`, steps: [driverStep.id] });
      else points.push({ text: `None of the ${usable.length} measured variables explains much of ${Y.label} (R² ${f2(ri.r2)}).`, steps: [driverStep.id] });
      if (ri.r2 < 0.05) drivers = [];
    }
  }

  /* 7 account: how much of the largest gap goes with the leading drivers */
  const g0 = gap[0];
  const lead = drivers.filter((x) => x.share >= 0.1).slice(0, 3);
  if (g0 && lead.length && driverStep && room()) {
    const gv = categoricalColumn(ds, g0.cut.g.name);
    const ind = gv.map((c) => (c === g0.hi.code ? 1 : c === g0.lo.code ? 0 : null));
    const xs = lead.map((l) => ({ name: l.name, values: numericColumn(ds, l.name) }));
    /* both models on the same cases: those with the outcome, one of the two groups and every leading driver */
    const keep = y.map((v, i) => v != null && ind[i] != null && xs.every((x) => x.values[i] != null));
    const yy = y.map((v, i) => (keep[i] ? v : null));
    const alone = ols(yy, { predictors: [{ name: "group", values: ind }] });
    const held = ols(yy, { predictors: [{ name: "group", values: ind }, ...xs] });
    if (!("error" in alone) && !("error" in held)) {
      const c0 = alone.coefficients.find((c) => c.term === "group"), c1 = held.coefficients.find((c) => c.term === "group");
      if (c0 && c1 && c0.estimate) {
        const left = c1.estimate / c0.estimate;
        const lab = labelOf(ds, g0.cut.g.name);
        const st = add({ action: "account", title: `Does that account for the ${lab} gap`, why: `${g0.hi.label} and ${g0.lo.label} are furthest apart, and ${lead.map((l) => l.label).join(", ")} lead the drivers.`, because: driverStep.id, did: `The ${g0.hi.label} − ${g0.lo.label} difference in ${Y.name}, alone and then with ${lead.map((l) => l.name).join(", ")} held constant, on the same ${alone.n} respondents.`,
          numbers: [{ label: "Gap alone", value: `${f2(c0.estimate)} (${fp(c0.p)})` }, { label: "Gap with the drivers held constant", value: `${f2(c1.estimate)} (${fp(c1.p)})` }, { label: "Share of the gap remaining", value: pct(Math.max(0, left)) }],
          concluded: left <= 0.25 ? `Almost all of the gap goes with ${lead.map((l) => l.label).join(", ")}: among respondents alike on those, ${g0.hi.label} and ${g0.lo.label} are ${c1.p != null && c1.p < alpha ? "still slightly apart" : "no longer distinguishable"}.` : left <= 0.75 ? `Part of the gap (${pct(1 - left)}) goes with ${lead.map((l) => l.label).join(", ")}; ${pct(left)} remains among respondents alike on those.` : `The gap is not accounted for by ${lead.map((l) => l.label).join(", ")}: ${pct(Math.min(1, left))} of it remains with them held constant.`,
          definition: D(`${Y.label}: ${lab} gap with drivers held constant`, "regression", [Y.name, g0.cut.g.name, ...lead.map((l) => l.name)], { model: "linear" }), cautions: ["Holding a variable constant shows what goes together in these answers. It does not show that changing the driver would close the gap."] });
        points.push({ text: st.concluded, steps: [st.id] });
      }
    }
  }
  void fitAll;
  cautions.add("These are associations in survey answers, not causes.");
  const notExamined: string[] = [];
  if (holds.length > 3) notExamined.push(`Pairs and adjustment for ${holds.slice(3).map((h) => labelOf(ds, h.g.name)).join(", ")} (the three strongest cuts were followed).`);
  if (copies.length) notExamined.push(`${copies.map((c) => c.v.name).join(", ")} as drivers: near-copies of the outcome.`);
  if (ds.variables.some((v) => v.role === "multi" || v.role === "text" || v.role === "complex")) notExamined.push("Multiple-choice, open-text and task questions (conjoint, MaxDiff) were not used as cuts or drivers.");
  if (withR.length - copies.length > usable.length) notExamined.push(`${withR.length - copies.length - usable.length} weaker measured variables beyond the ${MAX_SHAPLEY} most correlated with the outcome.`);
  if (ds.variables.some((v) => v.role === "numeric" && v.optionCode != null)) notExamined.push("The columns of ranking and allocation questions as drivers (they sum to a constant).");
  const stopped = steps.length >= max ? `the step budget (${max}) was reached` : "nothing found leads further";
  const headline = g0 && lead.length ? `${Y.label} differs most by ${labelOf(ds, g0.cut.g.name)} (${g0.hi.label} ${f2(g0.hi.mean)} vs ${g0.lo.label} ${f2(g0.lo.mean)}) and moves most with ${lead[0]!.label}.`
    : g0 ? `${Y.label} differs most by ${labelOf(ds, g0.cut.g.name)}: ${g0.hi.label} ${f2(g0.hi.mean)} vs ${g0.lo.label} ${f2(g0.lo.mean)}.`
    : lead.length ? `${Y.label} does not differ by any cut examined; it moves most with ${lead[0]!.label}.`
    : `Nothing examined separates or explains ${Y.label} (mean ${f2(d.mean)}, n=${d.n}).`;
  return done(stopped, headline, notExamined);
}

/** the trail as text, for a note or a report appendix */
export function investigationText(inv: Investigation): string {
  const L: string[] = [inv.question ? `Question: ${inv.question}` : `Outcome: ${inv.outcome.label}`, "", inv.answer.headline, ""];
  for (const p of inv.answer.points) L.push(`- ${p.text} [${p.steps.join(", ")}]`);
  L.push("", "Steps");
  for (const s of inv.steps) { L.push(`${s.id}. ${s.title}${s.because ? ` (after ${s.because})` : ""}`, `   Why: ${s.why}`, `   Did: ${s.did}`, ...s.numbers.map((n) => `   ${n.label}: ${n.value}`), `   Concluded: ${s.concluded}`); }
  if (inv.answer.cautions.length) L.push("", "Cautions", ...inv.answer.cautions.map((c) => `- ${c}`));
  if (inv.answer.notExamined.length) L.push("", "Not examined", ...inv.answer.notExamined.map((c) => `- ${c}`));
  L.push("", `Stopped because ${inv.stopped}. ${inv.budget.used} of ${inv.budget.max} steps used; ${inv.n} responses.`);
  return L.join("\n");
}
