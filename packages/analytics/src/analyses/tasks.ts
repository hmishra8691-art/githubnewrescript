import {
  journeyHalf, journeyStagesOf, journeyTouchpointsOf, journeyScoreLabel,
  prototypeOf, protoShortest, PROTO_OUTCOME_LABELS, type ProtoOutcome,
  siteAsksUrl, siteSuccessOf, siteUrlOf,
} from "@rescript/engine";
import type { AnalysisDefinition, AnalysisResult, ChartData } from "../types.js";
import type { Dataset } from "../dataset.js";
import { fmtNum, fmtPct, lowBaseWarning, makeResult, refused, round } from "./common.js";
import { tQuantile } from "../stats/distributions.js";

/**
 * RESULTS FOR THE P3 TASKS (December 2026 audit): the Journey Map, the Prototype Test and the Website Task.
 *
 * Each reads the columns its question writes to the data file (engine journeyMap.ts, prototypeTest.ts), so the
 * numbers here and the numbers in an export are the same numbers. Shares are of respondents and are weighted when
 * the study is; intervals are on the unweighted counts.
 */

type Q = Dataset["def"]["questions"][number];
const questionOf = (ds: Dataset, v: string | undefined): Q | null => {
  const meta = v ? ds.byName.get(v) : undefined;
  return (meta?.questionId ? ds.def.questions.find((x) => x.id === meta.questionId) : ds.def.questions.find((x) => x.variableName === v)) ?? null;
};
const numOf = (x: unknown): number | null => { if (x == null || x === "") return null; const n = Number(x); return Number.isFinite(n) ? n : null; };
const stripTags = (s: string) => s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
const median = (xs: number[]) => { if (!xs.length) return null; const o = [...xs].sort((a, b) => a - b); const m = Math.floor(o.length / 2); return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; };
/** a 95% interval on a share of respondents (Wilson), in percent */
const wilson = (k: number, n: number): [number, number] | null => { if (!n) return null; const z = 1.96, p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n)); return [round(Math.max(0, (c - m) / d) * 100, 1)!, round(Math.min(1, (c + m) / d) * 100, 1)!]; };
const picks = (def: AnalysisDefinition, ds: Dataset, type: string) =>
  [...new Map([...new Set(def.variables)].map((v) => ({ v, q: questionOf(ds, v) })).filter((x): x is { v: string; q: Q } => !!x.q && x.q.type === type).map((x) => [x.q.id, x])).values()];

/* ============================================================ journey map */

/**
 * JOURNEY MAP — one line per stage: how many scored it, the mean (−2…+2 or −3…+3) with a 95% interval, the share
 * negative and positive, and the share who did not go through it. Then the touchpoints used at each stage, which
 * stage was each respondent's lowest, and what was written at the stages scored negative.
 */
export function journeyMap(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const hit = picks(def, ds, "journey_map")[0];
  if (!hit) return refused(def, ds, totalCases, "This analysis needs a Journey Map question.", ["table"]);
  const q = hit.q, name = q.variableName, half = journeyHalf(q);
  const stages = journeyStagesOf(q), tps = journeyTouchpointsOf(q);
  const vars = (i: number) => ds.cases[i].vars as Record<string, unknown>;
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const sumW = (idx: number[]) => idx.reduce((t, i) => t + w(i), 0);
  const all = ds.cases.map((_, i) => i);
  /* a respondent is in the base when they scored, or skipped, at least one stage */
  const base = all.filter((i) => stages.some((st) => numOf(vars(i)[`${name}_${st.code}`]) != null || Number(vars(i)[`${name}_${st.code}_NA`]) === 1));
  if (!base.length) return refused(def, ds, totalCases, "Nobody in this selection has answered this question yet.", ["table"]);
  const W = sumW(base);

  const stageRows = stages.map((st) => {
    const scored = base.filter((i) => numOf(vars(i)[`${name}_${st.code}`]) != null);
    const xs = scored.map((i) => Number(vars(i)[`${name}_${st.code}`]));
    const sw = sumW(scored);
    const mean = sw ? scored.reduce((t, i, k) => t + w(i) * xs[k], 0) / sw : null;
    /* the interval is the unweighted one: t on the scores' own spread */
    const m0 = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
    const sd = xs.length > 1 ? Math.sqrt(xs.reduce((t, x) => t + (x - m0) ** 2, 0) / (xs.length - 1)) : null;
    const hw = sd != null && mean != null ? tQuantile(0.975, xs.length - 1) * (sd / Math.sqrt(xs.length)) : null;
    const neg = scored.filter((_, k) => xs[k] < 0), pos = scored.filter((_, k) => xs[k] > 0);
    const na = base.filter((i) => Number(vars(i)[`${name}_${st.code}_NA`]) === 1);
    return {
      code: st.code, stage: st.label, n: scored.length, mean: round(mean, 2), low: hw != null ? round(Math.max(-half, mean! - hw), 2) : null, high: hw != null ? round(Math.min(half, mean! + hw), 2) : null,
      negative: sw ? round((sumW(neg) / sw) * 100, 1) : null, positive: sw ? round((sumW(pos) / sw) * 100, 1) : null, skipped: round((sumW(na) / W) * 100, 1), scored,
    };
  });
  const withMean = stageRows.filter((r) => r.mean != null);
  if (!withMean.length) return refused(def, ds, totalCases, "No stage has been scored in this selection — every answer says the stage was not gone through.", ["table"]);

  /* touchpoints: of those who scored a stage, the share who used each one there */
  const tpRows = tps.length ? stages.map((st, k) => {
    const went = stageRows[k].scored, sw = sumW(went);
    return { stage: st.label, n: went.length, ...Object.fromEntries(tps.map((t) => [`tp_${t.code}`, sw ? round((sumW(went.filter((i) => Number(vars(i)[`${name}_${st.code}_TP_${t.code}`]) === 1)) / sw) * 100, 1) : null])) };
  }) : [];
  /* each respondent's lowest stage (the earliest, on a tie — the engine's rule) */
  const lowBase = base.filter((i) => String(vars(i)[`${name}_LOW`] ?? "") !== "");
  const lowRows = stages.map((st) => { const idx = lowBase.filter((i) => String(vars(i)[`${name}_LOW`]) === st.code); return { stage: st.label, n: idx.length, pct: lowBase.length ? round((sumW(idx) / sumW(lowBase)) * 100, 1) : null }; });
  /* what was written where it went badly: the lowest scores first, at most 40 */
  const notes: { stage: string; score: number; scoreLabel: string; note: string }[] = [];
  let notesTotal = 0;
  for (const st of stages) for (const i of base) {
    const note = String(vars(i)[`${name}_${st.code}_NOTE`] ?? "").trim(), s = numOf(vars(i)[`${name}_${st.code}`]);
    if (!note || s == null) continue;
    notesTotal++;
    if (s < 0) notes.push({ stage: st.label, score: s, scoreLabel: journeyScoreLabel(s, half), note });
  }
  const order = new Map(stages.map((s, i) => [s.label, i]));
  notes.sort((a, b) => a.score - b.score || order.get(a.stage)! - order.get(b.stage)!);

  const worst = [...withMean].sort((a, b) => a.mean! - b.mean!)[0], best = [...withMean].sort((a, b) => b.mean! - a.mean!)[0];
  const insights: string[] = [];
  const signed = (x: number | null) => (x == null ? "—" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${fmtNum(Math.abs(x), 2)}`);
  insights.push(withMean.length > 1 && worst.code !== best.code
    ? `The low point of the journey is “${worst.stage}” (mean ${signed(worst.mean)} on a scale of −${half} to +${half}, n = ${worst.n}); the high point is “${best.stage}” (${signed(best.mean)}).`
    : `“${worst.stage}” scored a mean of ${signed(worst.mean)} on a scale of −${half} to +${half} (n = ${worst.n}).`);
  /* is the low point clearly lower than the next stage up: the intervals do not overlap */
  const second = [...withMean].sort((a, b) => a.mean! - b.mean!)[1];
  if (second && worst.high != null && second.low != null) insights.push(worst.high < second.low ? `Its interval lies wholly below every other stage's, so it is the low point beyond sampling noise.` : `Its interval overlaps “${second.stage}” (${signed(second.mean)}), so the two cannot be told apart on this sample.`);
  if (worst.negative != null && worst.negative > 0) insights.push(`${fmtPct(worst.negative, 1)} of those who went through “${worst.stage}” scored it negative.`);
  const topLow = [...lowRows].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))[0];
  if (topLow?.pct && lowBase.length) insights.push(`For ${fmtPct(topLow.pct, 1)} of respondents “${topLow.stage}” was their own lowest stage.`);
  const warnings: string[] = [];
  const fewest = Math.min(...withMean.map((r) => r.n));
  const lb = fewest < base.length ? lowBaseWarning(fewest, "The least-scored stage") : null; if (lb) warnings.push(lb);
  const skippedMost = [...stageRows].sort((a, b) => (b.skipped ?? 0) - (a.skipped ?? 0))[0];
  if (skippedMost.skipped && skippedMost.skipped >= 25) warnings.push(`${fmtPct(skippedMost.skipped, 1)} did not go through “${skippedMost.stage}”; its mean describes only those who did.`);
  if (ds.weighted) warnings.push("Means and shares are weighted; the intervals are computed on the unweighted scores.");

  const tables: AnalysisResult["tables"] = [
    { id: "journey_stages", title: "Journey — stage by stage",
      columns: [{ key: "stage", label: "Stage" }, { key: "n", label: "Scored n", type: "count" }, { key: "mean", label: "Mean", type: "number", decimals: 2 }, { key: "low", label: "95% low", type: "number", decimals: 2 }, { key: "high", label: "95% high", type: "number", decimals: 2 },
        { key: "negative", label: "Negative %", type: "pct", decimals: 1 }, { key: "positive", label: "Positive %", type: "pct", decimals: 1 }, { key: "skipped", label: "Did not go through %", type: "pct", decimals: 1 }],
      rows: stageRows.map(({ scored: _s, code: _c, ...r }) => r), base: { n: base.length },
      notes: [`Scores run from −${half} (${journeyScoreLabel(-half, half).toLowerCase()}) to +${half} (${journeyScoreLabel(half, half).toLowerCase()}). Mean, negative and positive are of those who scored the stage; “did not go through” is of everyone who answered. Stages are in the order of the journey.`] },
    ...(tpRows.length ? [{ id: "journey_touchpoints", title: "Touchpoints used at each stage", columns: [{ key: "stage", label: "Stage" }, { key: "n", label: "Scored n", type: "count" as const }, ...tps.map((t) => ({ key: `tp_${t.code}`, label: `${t.label} %`, type: "pct" as const, decimals: 1 }))],
      rows: tpRows, base: { n: base.length }, notes: ["Of those who scored the stage, the share who said they used each touchpoint there. A respondent may name several, so a row can add to more than 100%."] }] : []),
    ...(lowBase.length ? [{ id: "journey_low", title: "Each respondent's lowest stage", columns: [{ key: "stage", label: "Stage" }, { key: "n", label: "n", type: "count" as const }, { key: "pct", label: "%", type: "pct" as const, decimals: 1 }],
      rows: lowRows, base: { n: lowBase.length }, notes: ["The stage a respondent scored lowest; when two tie, the earlier one. Respondents who scored one stage only are included."] }] : []),
    ...(notes.length ? [{ id: "journey_notes", title: "What was written at stages scored negative", columns: [{ key: "stage", label: "Stage" }, { key: "scoreLabel", label: "Score" }, { key: "note", label: "In their words" }],
      rows: notes.slice(0, 40).map(({ stage, scoreLabel, note }) => ({ stage, scoreLabel, note })), base: { n: notes.length },
      notes: [notes.length > 40 ? `The 40 lowest-scored of ${notes.length} comments at negative stages (${notesTotal} comments in all). The data file has every one.` : `All ${notes.length} comments at negative stages (${notesTotal} comments in all).`] }] : []),
  ];
  const chart: ChartData = { categories: withMean.map((r) => r.stage), series: [{ name: "Mean score", values: withMean.map((r) => r.mean), ci: withMean.map((r) => (r.low != null && r.high != null ? [r.low, r.high] as [number, number] : null)) }], valueFormat: "number" };
  return makeResult(def, ds, { tables, chart, insights, warnings, recommendedCharts: ["line", "bar_vertical", "bar_horizontal", "table"], variablesUsed: [hit.v], totalCases, validN: base.length });
}

/* ============================================================ prototype test */

interface ProtoTaskResult {
  code: string; task: string; n: number; hasGoals: boolean;
  rates: { success: number | null; successCI: [number, number] | null; direct: number | null; gaveUp: number; seconds: number | null; misclicks: number | null };
  tables: AnalysisResult["tables"]; chart: ChartData; insights: string[]; warnings: string[];
}

function protoTask(ds: Dataset, q: Q, tag: string): ProtoTaskResult | { refusal: string } {
  const name = q.variableName, proto = prototypeOf(q), hasGoals = proto.goals.length > 0;
  const vars = (i: number) => ds.cases[i].vars as Record<string, unknown>;
  const answered = ds.cases.map((_, i) => (numOf(vars(i)[`${name}_STALE`]) != null ? i : -1)).filter((i) => i >= 0);
  const stale = answered.filter((i) => Number(vars(i)[`${name}_STALE`]) === 1);
  const base = answered.filter((i) => Number(vars(i)[`${name}_STALE`]) !== 1);
  const pre = tag ? `${q.code}: ` : "";
  if (!base.length) return { refusal: stale.length ? `${pre}All ${stale.length} answers were given against an earlier version of the prototype.` : `${pre}Nobody in this selection has answered this question yet.` };
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const W = base.reduce((t, i) => t + w(i), 0);
  const share = (idx: number[]) => (W ? round((idx.reduce((t, i) => t + w(i), 0) / W) * 100, 1)! : 0);
  const secs = (idx: number[]) => round(median(idx.map((i) => numOf(vars(i)[`${name}_SECONDS`])).filter((x): x is number => x != null)), 1);
  const is = (col: string, v: number) => base.filter((i) => Number(vars(i)[`${name}_${col}`]) === v);
  const success = hasGoals ? is("SUCCESS", 1) : [], direct = hasGoals ? is("DIRECT", 1) : [];
  const gaveUp = base.filter((i) => String(vars(i)[`${name}_OUTCOME`]) === "gave_up");
  const line = (measure: string, idx: number[]) => ({ measure, n: idx.length, pct: share(idx), low: wilson(idx.length, base.length)?.[0] ?? null, high: wilson(idx.length, base.length)?.[1] ?? null, seconds: secs(idx) });
  const summary = [
    ...(hasGoals ? [line("Success — reached a goal screen", success), line("Direct success — the shortest way, no misclick", direct)] : []),
    line("Gave up", gaveUp),
    { measure: "Everyone", n: base.length, pct: 100, low: null, high: null, seconds: secs(base) },
  ];
  const outcomes = (hasGoals ? ["direct_success", "indirect_success", "ended", "gave_up"] : ["ended", "gave_up"]) as ProtoOutcome[];
  const outcomeRows = outcomes.map((o) => { const idx = base.filter((i) => String(vars(i)[`${name}_OUTCOME`]) === o); return { outcome: hasGoals || o !== "ended" ? PROTO_OUTCOME_LABELS[o] : "Said they were done", n: idx.length, pct: share(idx) }; });
  /* clicks and misclicks */
  const mis = base.map((i) => numOf(vars(i)[`${name}_MISCLICKS`]) ?? 0), clk = base.map((i) => numOf(vars(i)[`${name}_CLICKS`]) ?? 0);
  const anyMis = base.filter((_, k) => mis[k] > 0);
  const totalClicks = clk.reduce((a, b) => a + b, 0), totalMis = mis.reduce((a, b) => a + b, 0);
  const meanMis = round(totalMis / base.length, 2);
  /* per screen: who saw it, who ended on it, misclicks made on it */
  const nameOf = (c: string) => proto.byCode.get(c)?.name ?? c;
  const seen = new Map<string, number[]>(), missOn = new Map<string, { n: number; people: number[] }>();
  const pathKeys = new Map<string, number[]>();
  for (const i of base) {
    const path = String(vars(i)[`${name}_PATH`] ?? "").split(" ").filter((c) => proto.byCode.has(c));
    for (const c of new Set(path)) (seen.get(c) ?? seen.set(c, []).get(c)!).push(i);
    const key = `${path.join(" ")}|${String(vars(i)[`${name}_OUTCOME`] ?? "")}`;
    (pathKeys.get(key) ?? pathKeys.set(key, []).get(key)!).push(i);
    for (const part of String(vars(i)[`${name}_MISSES`] ?? "").split(" ")) {
      const [c, n] = part.split(":"); const k = Number(n);
      if (!proto.byCode.has(c) || !(k > 0)) continue;
      const m = missOn.get(c) ?? missOn.set(c, { n: 0, people: [] }).get(c)!; m.n += k; m.people.push(i);
    }
  }
  const lastOf = (c: string) => base.filter((i) => String(vars(i)[`${name}_LAST`] ?? "") === nameOf(c));
  const haveMisses = base.some((i) => vars(i)[`${name}_MISSES`] != null);
  const screenRows = proto.screens.map((s) => ({
    screen: s.name, role: s.code === proto.start ? "Start" : proto.goals.includes(s.code) ? "Goal" : "", seen: share(seen.get(s.code) ?? []), ended: share(lastOf(s.code)), endedN: lastOf(s.code).length,
    ...(haveMisses ? { misclicks: missOn.get(s.code)?.n ?? 0, misPeople: share(missOn.get(s.code)?.people ?? []) } : {}),
  }));
  const tally = (col: string) => { const m = new Map<string, number[]>(); for (const i of base) { const x = String(vars(i)[`${name}_${col}`] ?? ""); if (!x) continue; (m.get(x) ?? m.set(x, []).get(x)!).push(i); } return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])); };
  /* which first clicks are on a shortest way to a goal */
  const dist = new Map<string, number>(); { let frontier = [...proto.goals]; for (const g of frontier) dist.set(g, 0); while (frontier.length) { const next: string[] = []; for (const s of proto.screens) if (!dist.has(s.code) && s.links.some((l) => frontier.includes(l.to))) { dist.set(s.code, Math.min(...s.links.filter((l) => dist.has(l.to)).map((l) => dist.get(l.to)!)) + 1); next.push(s.code); } frontier = next; } }
  const startDist = proto.start ? dist.get(proto.start) : undefined;
  const onWay = new Set(proto.start && startDist != null ? proto.byCode.get(proto.start)!.links.filter((l) => dist.get(l.to) === startDist - 1).map((l) => nameOf(l.to)) : []);
  const firstRows = tally("FIRST").map(([label, idx]) => ({ item: label === "(misclick)" ? "A misclick — nowhere that responds" : label, n: idx.length, pct: share(idx), ...(hasGoals ? { right: onWay.has(label) ? "Yes" : "No" } : {}) }));
  const pathRows = [...pathKeys.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, 15).map(([key, idx]) => {
    const [p, o] = key.split("|");
    return { path: p.split(" ").filter(Boolean).map(nameOf).join(" → ") || "(nothing)", outcome: hasGoals || o !== "ended" ? PROTO_OUTCOME_LABELS[o as ProtoOutcome] ?? o : "Said they were done", n: idx.length, pct: share(idx) };
  });

  const insights: string[] = [];
  if (hasGoals) insights.push(`${fmtPct(share(success), 1)} completed the task (n = ${base.length}); ${fmtPct(share(direct), 1)} by the shortest way with no misclick, ${fmtPct(share(gaveUp), 1)} gave up.`);
  else insights.push(`${base.length} respondents tried the prototype; no goal screen is marked, so there is no success rate — only where people went and stopped.`);
  if (totalClicks) insights.push(`${fmtPct(round((totalMis / totalClicks) * 100, 1), 1)} of all clicks hit nothing that responds (${fmtNum(meanMis, 2)} misclicks per respondent; ${fmtPct(share(anyMis), 1)} made at least one).`);
  const worstScreen = haveMisses ? [...proto.screens].map((s) => ({ s, m: missOn.get(s.code)?.n ?? 0 })).sort((a, b) => b.m - a.m)[0] : null;
  if (worstScreen && worstScreen.m > 0 && totalMis > 0) insights.push(`Most misclicks were on “${worstScreen.s.name}” (${worstScreen.m} of ${totalMis}).`);
  if (hasGoals && firstRows[0]) insights.push((firstRows[0] as { right?: string }).right === "Yes" ? `The most common first click (${fmtPct(firstRows[0].pct, 1)}) was towards the goal: “${firstRows[0].item}”.` : `The most common first click (${fmtPct(firstRows[0].pct, 1)}) was not towards the goal: ${firstRows[0].item.startsWith("A misclick") ? "a misclick" : `“${firstRows[0].item}”`}.`);
  const warnings: string[] = [];
  if (stale.length) warnings.push(`${pre}${stale.length} answer(s) were given against an earlier version of the prototype and are left out.`);
  if (hasGoals && protoShortest(proto) == null) warnings.push(`${pre}No goal screen can be reached from the start as the prototype is set up now, so nobody can succeed.`);
  /* one task alone: the result's own base warning says it; side by side, each task says its own */
  const lb = tag ? lowBaseWarning(base.length, q.code) : null; if (lb) warnings.push(lb);

  const T = (id: string) => (tag ? `${id}_${tag}` : id), head = tag ? `${q.code} — ` : "";
  const right = hasGoals ? [{ key: "right", label: "Towards the goal?" }] : [];
  const tables: AnalysisResult["tables"] = [
    { id: T("proto_summary"), title: `${head}Prototype test — summary`, columns: [{ key: "measure", label: "" }, { key: "n", label: "n", type: "count" }, { key: "pct", label: "% of respondents", type: "pct", decimals: 1 }, { key: "low", label: "95% low", type: "pct", decimals: 1 }, { key: "high", label: "95% high", type: "pct", decimals: 1 }, { key: "seconds", label: "Median seconds", type: "number", decimals: 1 }],
      rows: summary, base: { n: base.length }, notes: ["Direct means the fewest screens the prototype allows, with no click that missed a link. The interval is Wilson's, on the unweighted count. Seconds run from the first screen being shown to the task ending, on the respondent's own device."] },
    { id: T("proto_outcomes"), title: `${head}Outcomes`, columns: [{ key: "outcome", label: "Outcome" }, { key: "n", label: "n", type: "count" }, { key: "pct", label: "%", type: "pct", decimals: 1 }], rows: outcomeRows, base: { n: base.length },
      notes: [hasGoals ? "“Stopped elsewhere” is a respondent who said they were done on a screen that is not a goal: they believed they had finished and had not." : "No goal screen is marked, so an ended task is only the respondent's own word that they were done."] },
    { id: T("proto_clicks"), title: `${head}Clicks and misclicks`, columns: [{ key: "measure", label: "" }, { key: "value", label: "Value", type: "number", decimals: 2 }],
      rows: [{ measure: "Clicks per respondent (mean)", value: round(totalClicks / base.length, 2) }, { measure: "Misclicks per respondent (mean)", value: meanMis }, { measure: "Misclicks per respondent (median)", value: median(mis) }, { measure: "Share of all clicks that were misclicks (%)", value: totalClicks ? round((totalMis / totalClicks) * 100, 1) : null }, { measure: "Respondents with at least one misclick (%)", value: share(anyMis) }, { measure: "Screens seen per respondent (mean, counting returns)", value: round(base.reduce((t, i) => t + (numOf(vars(i)[`${name}_SCREENS`]) ?? 0), 0) / base.length, 2) }],
      base: { n: base.length }, notes: ["A misclick is a click on the picture where no link was drawn. Counts are unweighted."] },
    { id: T("proto_screens"), title: `${head}Screen by screen`, columns: [{ key: "screen", label: "Screen" }, { key: "role", label: "" }, { key: "seen", label: "Saw it %", type: "pct", decimals: 1 }, { key: "ended", label: "Ended on it %", type: "pct", decimals: 1 }, { key: "endedN", label: "Ended n", type: "count" },
        ...(haveMisses ? [{ key: "misclicks", label: "Misclicks", type: "count" as const }, { key: "misPeople", label: "Misclicked here %", type: "pct" as const, decimals: 1 }] : [])],
      rows: screenRows, base: { n: base.length }, notes: ["A screen counts once per respondent however often they returned to it. Shares are of everyone who tried the task."] },
    ...(firstRows.length ? [{ id: T("proto_first"), title: `${head}First click — where the first click on the start screen led`, columns: [{ key: "item", label: "Led to" }, { key: "n", label: "n", type: "count" as const }, { key: "pct", label: "%", type: "pct" as const, decimals: 1 }, ...right], rows: firstRows, base: { n: base.length },
      notes: ["Respondents who gave up without clicking have no first click, so the rows may add to less than 100%."] }] : []),
    { id: T("proto_paths"), title: `${head}The most common paths`, columns: [{ key: "path", label: "Screens in order" }, { key: "outcome", label: "Outcome" }, { key: "n", label: "n", type: "count" }, { key: "pct", label: "%", type: "pct", decimals: 1 }], rows: pathRows, base: { n: base.length },
      notes: [pathKeys.size > pathRows.length ? `The ${pathRows.length} most common of ${pathKeys.size} different paths.` : `All ${pathKeys.size} different paths.`] },
  ];
  return {
    code: q.code, task: stripTags(q.text), n: base.length, hasGoals,
    rates: { success: hasGoals ? share(success) : null, successCI: hasGoals ? wilson(success.length, base.length) : null, direct: hasGoals ? share(direct) : null, gaveUp: share(gaveUp), seconds: secs(base), misclicks: meanMis },
    tables, chart: { categories: outcomeRows.map((r) => r.outcome), series: [{ name: "% of respondents", values: outcomeRows.map((r) => r.pct) }], valueFormat: "pct" }, insights, warnings,
  };
}

/** PROTOTYPE TEST — one task in full, or several side by side with the detail of each */
export function prototypeTest(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const picked = picks(def, ds, "prototype_test");
  if (!picked.length) return refused(def, ds, totalCases, "This analysis needs a Prototype Test question.", ["table"]);
  const RECOMMENDED: AnalysisResult["recommendedCharts"] = ["bar_horizontal", "bar_vertical", "donut", "table"];
  if (picked.length === 1) {
    const r = protoTask(ds, picked[0].q, "");
    if ("refusal" in r) return refused(def, ds, totalCases, r.refusal, ["table"]);
    return makeResult(def, ds, { tables: r.tables, chart: r.chart, insights: r.insights, warnings: r.warnings, recommendedCharts: RECOMMENDED, variablesUsed: [picked[0].v], totalCases, validN: r.n });
  }
  const done: ProtoTaskResult[] = [], warnings: string[] = [];
  for (const { q } of picked) { const r = protoTask(ds, q, q.code); if ("refusal" in r) warnings.push(r.refusal); else done.push(r); }
  if (!done.length) return refused(def, ds, totalCases, warnings.join(" "), ["table"]);
  const scored = done.filter((t) => t.rates.success != null);
  const short = (s: string) => (s.length > 70 ? `${s.slice(0, 67)}…` : s);
  const rows = done.map((t) => ({ task: `${t.code} — ${short(t.task)}`, n: t.n, success: t.rates.success, low: t.rates.successCI?.[0] ?? null, high: t.rates.successCI?.[1] ?? null, direct: t.rates.direct, gaveUp: t.rates.gaveUp, misclicks: t.rates.misclicks, seconds: t.rates.seconds }));
  const insights: string[] = [];
  if (scored.length > 1) { const o = [...scored].sort((a, b) => (b.rates.success as number) - (a.rates.success as number)); insights.push(`Of ${scored.length} tasks, success was highest on ${o[0].code} (${fmtPct(o[0].rates.success, 1)}) and lowest on ${o[o.length - 1].code} (${fmtPct(o[o.length - 1].rates.success, 1)}).`); }
  for (const t of done) insights.push(`${t.code}: ${t.insights[0]}`);
  for (const t of done) for (const w of t.warnings) warnings.push(w);
  const detail = done.slice(0, 6);
  if (done.length > detail.length) warnings.push(`The comparison covers all ${done.length} tasks; the detailed tables are shown for the first ${detail.length}. Run a task on its own for its detail.`);
  const tables: AnalysisResult["tables"] = [
    { id: "proto_tasks", title: "Prototype test — task by task", columns: [{ key: "task", label: "Task" }, { key: "n", label: "n", type: "count" }, { key: "success", label: "Success %", type: "pct", decimals: 1 }, { key: "low", label: "95% low", type: "pct", decimals: 1 }, { key: "high", label: "95% high", type: "pct", decimals: 1 }, { key: "direct", label: "Direct %", type: "pct", decimals: 1 }, { key: "gaveUp", label: "Gave up %", type: "pct", decimals: 1 }, { key: "misclicks", label: "Misclicks (mean)", type: "number", decimals: 2 }, { key: "seconds", label: "Median seconds", type: "number", decimals: 1 }],
      rows, base: { n: Math.max(...done.map((t) => t.n)) }, notes: ["Each task has its own base — the respondents who tried it against its current prototype."] },
    ...detail.flatMap((t) => t.tables),
  ];
  const chart: ChartData = scored.length
    ? { categories: scored.map((t) => t.code), series: [{ name: "Success %", values: scored.map((t) => t.rates.success), ci: scored.map((t) => t.rates.successCI) }], valueFormat: "pct" }
    : { categories: done.map((t) => t.code), series: [{ name: "Gave up %", values: done.map((t) => t.rates.gaveUp) }], valueFormat: "pct" };
  return makeResult(def, ds, { tables, chart, insights, warnings, recommendedCharts: RECOMMENDED, variablesUsed: picked.map((p) => p.v), totalCases, validN: Math.max(...done.map((t) => t.n)) });
}

/* ============================================================ website task */

/**
 * WEBSITE TASK — what respondents SAID happened on a live site, and what the survey page could observe: how often
 * the site was opened and how long they were away. Nothing here saw the site itself; the result says so.
 */
export function siteTask(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const picked = picks(def, ds, "site_task");
  if (!picked.length) return refused(def, ds, totalCases, "This analysis needs a Website Task question.", ["table"]);
  const vars = (i: number) => ds.cases[i].vars as Record<string, unknown>;
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const rows: Record<string, string | number | null>[] = [], insights: string[] = [], warnings: string[] = [], tables: AnalysisResult["tables"] = [];
  let maxN = 0;
  const many = picked.length > 1;
  for (const { q } of picked) {
    const name = q.variableName;
    const base = ds.cases.map((_, i) => i).filter((i) => { const o = String(vars(i)[`${name}_OUTCOME`] ?? ""); return o === "done" || o === "gave_up"; });
    if (!base.length) { warnings.push(`${many ? `${q.code}: n` : "N"}obody in this selection has answered ${many ? "it" : "this question"} yet.`); continue; }
    maxN = Math.max(maxN, base.length);
    const W = base.reduce((t, i) => t + w(i), 0);
    const share = (idx: number[]) => round((idx.reduce((t, i) => t + w(i), 0) / W) * 100, 1)!;
    const done = base.filter((i) => String(vars(i)[`${name}_OUTCOME`]) === "done"), gave = base.filter((i) => String(vars(i)[`${name}_OUTCOME`]) === "gave_up");
    const away = (idx: number[]) => round(median(idx.map((i) => numOf(vars(i)[`${name}_AWAY_SECONDS`])).filter((x): x is number => x != null)), 1);
    const never = base.filter((i) => (numOf(vars(i)[`${name}_OPENED`]) ?? 0) < 1);
    const again = base.filter((i) => (numOf(vars(i)[`${name}_OPENED`]) ?? 0) > 1);
    const checks = siteAsksUrl(q) && !!siteSuccessOf(q);
    const confirmed = checks ? done.filter((i) => Number(vars(i)[`${name}_URL_OK`]) === 1) : [];
    const pasted = siteAsksUrl(q) ? done.filter((i) => String(vars(i)[`${name}_URL`] ?? "") !== "") : [];
    const ci = wilson(done.length, base.length);
    rows.push({ task: `${q.code} — ${(() => { const t = stripTags(q.text); return t.length > 70 ? `${t.slice(0, 67)}…` : t; })()}`, n: base.length, done: share(done), low: ci?.[0] ?? null, high: ci?.[1] ?? null, confirmed: checks ? share(confirmed) : null, gaveUp: share(gave), away: away(base) });
    const T = (id: string) => (many ? `${id}_${q.code}` : id), head = many ? `${q.code} — ` : "";
    const line = (measure: string, idx: number[]) => ({ measure, n: idx.length, pct: share(idx), away: away(idx) });
    tables.push({ id: T("site_summary"), title: `${head}Website task — what respondents said`, columns: [{ key: "measure", label: "" }, { key: "n", label: "n", type: "count" }, { key: "pct", label: "% of respondents", type: "pct", decimals: 1 }, { key: "away", label: "Median seconds away", type: "number", decimals: 1 }],
      rows: [line("Said they finished the task", done), ...(checks ? [line("…and the address they pasted confirms it", confirmed), line("…but the address they pasted does not", done.filter((i) => !confirmed.includes(i)))] : []), line("Said they could not do it", gave), line("Opened the website more than once", again), ...(never.length ? [line("Never opened the website from the question", never)] : []), line("Everyone", base)],
      base: { n: base.length },
      notes: [`The website (${(() => { try { return new URL(siteUrlOf(q)).host; } catch { return "address not set"; } })()}) opened in its own tab, where the survey cannot see. “Finished” is the respondent's own report${checks ? `; “confirms it” means the address they pasted contains “${siteSuccessOf(q)}”` : ""}. Seconds away is the time the survey tab was in the background after the site was opened — close to time on the task, and longer if they did something else.`] });
    insights.push(`${many ? `${q.code}: ` : ""}${fmtPct(share(done), 1)} said they finished the task and ${fmtPct(share(gave), 1)} said they could not (n = ${base.length}); this is self-reported${checks ? `, and the pasted address confirms it for ${fmtPct(share(confirmed), 1)} of respondents` : ""}.`);
    if (away(done) != null && away(gave) != null && done.length >= 5 && gave.length >= 5) insights.push(`${many ? `${q.code}: ` : ""}Those who finished were away a median of ${fmtNum(away(done), 0)} seconds; those who could not, ${fmtNum(away(gave), 0)}.`);
    if (siteAsksUrl(q) && done.length && pasted.length < done.length) warnings.push(`${many ? `${q.code}: ` : ""}${done.length - pasted.length} respondent(s) who said they finished did not paste an address.`);
    if (never.length) warnings.push(`${many ? `${q.code}: ` : ""}${never.length} respondent(s) answered without opening the website from the question; they may have had it open already, or not tried.`);
    const lb = many ? lowBaseWarning(base.length, q.code) : null; if (lb) warnings.push(lb);
  }
  if (!rows.length) return refused(def, ds, totalCases, warnings.join(" "), ["table"]);
  if (many) tables.unshift({ id: "site_tasks", title: "Website tasks — task by task", columns: [{ key: "task", label: "Task" }, { key: "n", label: "n", type: "count" }, { key: "done", label: "Said finished %", type: "pct", decimals: 1 }, { key: "low", label: "95% low", type: "pct", decimals: 1 }, { key: "high", label: "95% high", type: "pct", decimals: 1 }, { key: "confirmed", label: "Address confirms %", type: "pct", decimals: 1 }, { key: "gaveUp", label: "Could not %", type: "pct", decimals: 1 }, { key: "away", label: "Median seconds away", type: "number", decimals: 1 }],
    rows, base: { n: maxN }, notes: ["Each task has its own base. Finished is self-reported; the interval is Wilson's, on the unweighted count."] });
  const chart: ChartData = many
    ? { categories: rows.map((r) => String(r.task).split(" — ")[0]), series: [{ name: "Said finished %", values: rows.map((r) => r.done as number) }], valueFormat: "pct" }
    : { categories: ["Said they finished", "Said they could not"], series: [{ name: "% of respondents", values: [rows[0].done as number, rows[0].gaveUp as number] }], valueFormat: "pct" };
  return makeResult(def, ds, { tables, chart, insights, warnings, recommendedCharts: ["bar_horizontal", "bar_vertical", "donut", "table"], variablesUsed: picked.map((p) => p.v), totalCases, validN: maxN });
}
