import type { KpiComparison, KpiTrack, TrackerReport } from "./waveTracker.js";
import { pv } from "./waveTracker.js";
import { holm } from "./analyses/experimental.js";

/**
 * THE WAVE-ON-WAVE NARRATIVE (Level 5 roadmap R9, Phase 3 — 2026-12-02): "what changed, and is it real?", written.
 *
 * The tracker already judges each KPI between two waves (a genuine change, the sample's composition, a changed
 * question, no change). What it did not do is write that up the way a tracker deck opens, or answer the question a
 * tracker with twenty KPIs must: with twenty measures tested at 5%, one "significant" change is expected by chance.
 *
 * This writes the latest wave against the one before (or against the baseline), in this order:
 *
 *   headline            how many measures moved and hold up, in one sentence
 *   real                significant, still significant once the samples are matched (when composition is checked),
 *                       AND still significant after correcting for every measure tested (Holm)
 *   tentative           significant on its own but not after that correction: said with how many would be expected
 *                       by chance, never dressed up as a finding
 *   composition         moved as fielded, not once the samples are matched: the sample changed, not the measure
 *   not comparable      the question changed between the waves; no test across the break
 *   steady              the rest, counted
 *   trends              measures with a significant trend across three or more waves
 *   caveats             the sample shifts, small bases, what was not checked
 *
 * NO NUMBER IS WRITTEN THAT THE REPORT DOES NOT HOLD. Every sentence carries the figures it used (`numbers`), so the
 * narrative can go through the same invented-number gate as any other text. The wording is fixed; a model may
 * reword it afterwards under that gate, and this is what it rewords from.
 */
export interface NarrativeSentence { text: string; kpi?: string; numbers: number[] }
export interface WaveNarrative {
  from: string; to: string;
  headline: string;
  real: NarrativeSentence[];
  tentative: NarrativeSentence[];
  composition: NarrativeSentence[];
  notComparable: NarrativeSentence[];
  steady: { count: number; labels: string[] };
  trends: NarrativeSentence[];
  caveats: string[];
  /** the measures tested, and how many "significant" results chance alone would be expected to give */
  tested: number; expectedByChance: number;
  /** the whole narrative as paragraphs, for a deck's opening slide or a document */
  text: string;
}
export interface NarrativeOptions { against?: "previous" | "baseline"; alpha?: number; minBase?: number }

const unit = (k: KpiTrack) => (k.kpi.measure === "mean" ? "" : k.kpi.measure === "nps" ? "" : "%");
const fmt = (v: number | null, k: KpiTrack) => (v === null ? "—" : `${v}${unit(k)}`);
const delta = (d: number, k: KpiTrack) => `${d > 0 ? "up" : "down"} ${Math.abs(d)}${k.kpi.measure === "mean" || k.kpi.measure === "nps" ? "" : " points"}`;

export function waveNarrative(report: TrackerReport, opts: NarrativeOptions = {}): WaveNarrative | null {
  if (report.waves.length < 2 || !report.kpis.length) return null;
  const alpha = opts.alpha ?? 0.05, minBase = opts.minBase ?? 50;
  const vsBase = opts.against === "baseline";
  const last = report.waves.length - 1;
  const from = report.waves[vsBase ? 0 : last - 1].label, to = report.waves[last].label;
  const cmp = (k: KpiTrack): KpiComparison => (vsBase ? k.vsBaseline : k.waveOnWave)[last - 1];
  const point = (k: KpiTrack, i: number) => k.points[i];
  const composed = report.kpis.some((k) => cmp(k).adjustedP !== null);

  /* the p each measure is judged on: the matched one when composition was checked, else as fielded */
  const judged = report.kpis.map((k) => { const c = cmp(k); return c.verdict === "genuine_change" || c.verdict === "no_change" || c.verdict === "composition" ? (c.adjustedP ?? c.p) : null; });
  const testedIdx = judged.map((p, i) => (p !== null ? i : -1)).filter((i) => i >= 0);
  const adj = holm(testedIdx.map((i) => judged[i]));
  const holmOf = new Map(testedIdx.map((i, j) => [i, adj[j]]));
  const tested = testedIdx.length;

  const real: NarrativeSentence[] = [], tentative: NarrativeSentence[] = [], composition: NarrativeSentence[] = [], notComparable: NarrativeSentence[] = [];
  const steady: string[] = [];
  const smallBases: string[] = [], noData: string[] = [];
  report.kpis.forEach((k, i) => {
    const c = cmp(k);
    const a = point(k, vsBase ? 0 : last - 1), b = point(k, last);
    if (b.n > 0 && b.n < minBase) smallBases.push(`${k.kpi.label} (n = ${b.n} in ${to})`);
    if (c.verdict === "genuine_change" && c.diff !== null) {
      const hp = holmOf.get(i) ?? null;
      /* "hidden as fielded": not significant in the raw figures, significant once the samples are matched */
      const hidden = c.adjustedP !== null && c.adjustedDiff !== null && !(c.p !== null && c.p < alpha);
      const base = hidden
        ? `${k.kpi.label} reads ${fmt(a.value, k)} in ${from} and ${fmt(b.value, k)} in ${to} as fielded (${pv(c.p)}), but the two samples differ; once they are matched it is ${delta(c.adjustedDiff!, k)} (${c.test}, ${pv(c.adjustedP)}; n = ${a.n} and ${b.n})`
        : `${k.kpi.label} is ${delta(c.diff, k)}, from ${fmt(a.value, k)} in ${from} to ${fmt(b.value, k)} in ${to} (${c.test}, ${pv(c.adjustedP ?? c.p)}${c.adjustedP !== null ? " with the samples matched" : ""}; n = ${a.n} and ${b.n})`;
      const nums = [Math.abs(hidden ? c.adjustedDiff! : c.diff), a.value ?? 0, b.value ?? 0, a.n, b.n];
      if (hp !== null && hp < alpha) real.push({ kpi: k.kpi.id, numbers: nums, text: `${base}.${tested > 1 ? ` It holds after correcting for the ${tested} measures tested.` : ""}` });
      else tentative.push({ kpi: k.kpi.id, numbers: [...nums, tested], text: `${base}. On its own that is significant, but ${tested} measures were tested and it does not hold after correcting for that: treat it as a lead to confirm next wave, not a finding.` });
    } else if (c.verdict === "composition" && c.diff !== null) {
      composition.push({ kpi: k.kpi.id, numbers: [Math.abs(c.diff), a.value ?? 0, b.value ?? 0], text: `${k.kpi.label} looks ${delta(c.diff, k)} (${fmt(a.value, k)} to ${fmt(b.value, k)}), but not once the two samples are matched (${pv(c.adjustedP)}): the people answering changed, not the measure.` });
    } else if (c.verdict === "not_comparable") {
      notComparable.push({ kpi: k.kpi.id, numbers: [], text: `${k.kpi.label} cannot be compared between ${from} and ${to}: ${c.why.replace(/^the question changed — /, "the question changed (")}${/^the question changed — /.test(c.why) ? ")" : ""}. It is shown with a break, not tested.` });
    } else if (c.verdict === "no_change") steady.push(k.kpi.label);
    else if (c.verdict === "insufficient") noData.push(k.kpi.label);
  });

  const trends: NarrativeSentence[] = report.waves.length >= 3 ? report.kpis.filter((k) => k.trend && k.trend.p !== null && k.trend.p < alpha).map((k) => {
    const first = k.points.find((p) => p.value !== null), lastP = [...k.points].reverse().find((p) => p.value !== null);
    return { kpi: k.kpi.id, numbers: [first?.value ?? 0, lastP?.value ?? 0, report.waves.length], text: `${k.kpi.label} has a ${k.trend!.direction === "falling" ? "falling" : k.trend!.direction === "rising" ? "rising" : "significant"} trend across the ${report.waves.length} waves (${fmt(first?.value ?? null, k)} to ${fmt(lastP?.value ?? null, k)}; ${k.trend!.test}, ${pv(k.trend!.p)}).` };
  }) : [];

  const expectedByChance = Math.round(tested * alpha * 10) / 10;
  const caveats: string[] = [];
  const shifted = report.composition.filter((c) => c.shifted && c.wave === to);
  if (shifted.length) caveats.push(`The ${to} sample differs from the baseline on ${shifted.map((c) => c.variable).join(", ")}${composed ? "; the comparisons above are made with the samples matched on the profile variables chosen" : ""}.`);
  if (!composed) caveats.push("No profile variables were chosen to match the samples on, so a change caused by a different mix of respondents cannot be told from a real one. Add age, gender or region as composition checks.");
  if (smallBases.length) caveats.push(`Small bases: ${smallBases.slice(0, 5).join("; ")}. Read those with care.`);
  if (noData.length) caveats.push(`No data in one of the two waves for ${noData.slice(0, 5).join(", ")}${noData.length > 5 ? ", …" : ""}: not tested.`);
  if (tested > 1) caveats.push(`${tested} measures were tested at ${Math.round(alpha * 100)}%; about ${expectedByChance} would look significant by chance alone, which is why each change is also corrected for the number tested (Holm).`);

  const n = real.length;
  const headline = n === 0
    ? `Between ${from} and ${to}, no measure moved in a way that holds up${tentative.length ? `; ${tentative.length} moved on ${tentative.length === 1 ? "its" : "their"} own and need${tentative.length === 1 ? "s" : ""} confirming` : ""}${composition.length ? `${tentative.length ? "," : ";"} ${composition.length} only because the sample changed` : ""}.`
    : `Between ${from} and ${to}, ${n} of ${report.kpis.length} measure${report.kpis.length === 1 ? "" : "s"} moved and hold${n === 1 ? "s" : ""} up${tentative.length ? `; ${tentative.length} more moved but need${tentative.length === 1 ? "s" : ""} confirming` : ""}${composition.length ? `; ${composition.length} moved only because the sample changed` : ""}.`;
  const para = (title: string, xs: NarrativeSentence[]) => (xs.length ? [`${title}\n${xs.map((x) => `- ${x.text}`).join("\n")}`] : []);
  const text = [
    headline,
    ...para("Changed, and real", real), ...para("Changed, to confirm", tentative), ...para("Changed only because the sample did", composition), ...para("Not comparable", notComparable),
    ...(steady.length ? [`Steady: ${steady.length} measure${steady.length === 1 ? "" : "s"} within sampling error (${steady.slice(0, 8).join(", ")}${steady.length > 8 ? ", …" : ""}).`] : []),
    ...para("Trends across the waves", trends),
    ...(caveats.length ? [`Read with these in mind\n${caveats.map((c) => `- ${c}`).join("\n")}`] : []),
  ].join("\n\n");
  return { from, to, headline, real, tentative, composition, notComparable, steady: { count: steady.length, labels: steady }, trends, caveats, tested, expectedByChance, text };
}
