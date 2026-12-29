import {
  clickAreasOf, areaOfPoint, clickGrid, timelineReactionsOf, clickTagsOf, clickTargetOf, imageMarksOf, type ClickArea, type ClickPoint,
  passageTokens, highlightTagsOf, markText, type HighlightMark, sortModeOf, placementOf, isDialQuestion, dialSamplesOf, dialStepOf, treeOf, treeTargetsOf, treeLabelPath, TREE_OUTCOME_LABELS, type TreeOutcome,
} from "@rescript/engine";
import type { AnalysisDefinition, AnalysisResult, ChartData } from "../types.js";
import type { Dataset } from "../dataset.js";
import { fmtNum, fmtPct, makeResult, opt, refused, round } from "./common.js";
import { tQuantile } from "../stats/distributions.js";

/**
 * RESULTS FOR THE INTERACTIVE QUESTION TYPES (December 2026 audit, P0).
 *
 * Three question types collected data that no analysis could read — the dataset classed them "complex" and every
 * general analysis skips that role:
 *
 *   click_map          Image Hotspot: where people clicked, by area of interest
 *   reaction_timeline  Video Hotspot / Annotation: when people reacted, by reaction
 *   card_sort          a sort into piles: which cards go together
 *
 * Each reads the columns the question already writes to the data file (`VAR_1_X`, `VAR_JSON`, one column per
 * card), so it works on every response collected before this existed. Shares are of RESPONDENTS and are weighted
 * when the study is; counts of clicks and reactions are counts and are not.
 */

const questionOf = (ds: Dataset, v: string | undefined) => {
  const meta = v ? ds.byName.get(v) : undefined;
  const q = meta?.questionId ? ds.def.questions.find((x) => x.id === meta.questionId) : ds.def.questions.find((x) => x.variableName === v);
  return q ?? null;
};
const numOf = (x: unknown): number | null => { if (x == null || x === "") return null; const n = Number(x); return Number.isFinite(n) ? n : null; };

/* ============================================================ click map */

/** the clicks of one case, read back from its `VAR_<i>_X` / `VAR_<i>_Y` columns, in the order they were made */
export function caseClicks(vars: Record<string, unknown>, varName: string, max = 20): ClickPoint[] {
  const out: ClickPoint[] = [];
  for (let i = 1; i <= max; i++) {
    const x = numOf(vars[`${varName}_${i}_X`]), y = numOf(vars[`${varName}_${i}_Y`]);
    if (x == null || y == null) continue;
    if (x < 0 || x > 100 || y < 0 || y > 100) continue;
    const t = numOf(vars[`${varName}_${i}_T`]), tag = vars[`${varName}_${i}_TAG`];
    out.push({ x, y, ...(t != null ? { t } : {}), ...(tag != null && tag !== "" ? { tag: String(tag) } : {}) });
  }
  return out;
}

const MAX_POINTS_SHOWN = 4000;

/**
 * CLICK MAP. variables[0] = the Image Hotspot question. Per area of interest: how many respondents clicked in it
 * (and what share), how many clicks, the share of all clicks, and the share of FIRST clicks; then "outside every
 * area". With no areas drawn the map and the density grid are still produced — the areas are what turn a picture
 * into a table. options.grid = cells per side of the density grid (default 20).
 */
export function clickMap(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const v = def.variables[0];
  const q = questionOf(ds, v);
  if (!v || !q || q.type !== "hotspot") return refused(def, ds, totalCases, "The click map needs an Image Hotspot question.", ["table"]);
  const areas = clickAreasOf(q);
  const name = q.variableName;
  const perCase = ds.cases.map((c) => caseClicks(c.vars as Record<string, unknown>, name));
  const base = perCase.map((p, i) => (p.length ? i : -1)).filter((i) => i >= 0);
  if (!base.length) return refused(def, ds, totalCases, "Nobody in this selection has clicked on the image yet.", ["table"]);
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const W = base.reduce((t, i) => t + w(i), 0);
  const all: (ClickPoint & { first: boolean })[] = [];
  const stat = new Map<string, { resp: number; respW: number; clicks: number; firstW: number; first: number }>();
  const bump = (code: string) => { let s = stat.get(code); if (!s) { s = { resp: 0, respW: 0, clicks: 0, firstW: 0, first: 0 }; stat.set(code, s); } return s; };
  for (const a of areas) bump(a.code);
  bump("outside");
  for (const i of base) {
    const seen = new Set<string>();
    perCase[i].forEach((p, k) => {
      const code = areaOfPoint(areas, p)?.code ?? "outside";
      const s = bump(code);
      s.clicks++;
      if (!seen.has(code)) { seen.add(code); s.resp++; s.respW += w(i); }
      if (k === 0) { s.first++; s.firstW += w(i); }
      all.push({ ...p, first: k === 0 });
    });
  }
  const total = all.length;
  const row = (code: string, label: string) => {
    const s = stat.get(code)!;
    return { area: label, n: s.resp, pct: W ? round((s.respW / W) * 100, 1) : null, clicks: s.clicks, clickShare: total ? round((s.clicks / total) * 100, 1) : null, first: W ? round((s.firstW / W) * 100, 1) : null };
  };
  const rows = [...areas.map((a) => row(a.code, a.label)), ...(areas.length ? [row("outside", "Outside every area")] : [])];
  /* FIRST-CLICK TEST: with a target area named, the share whose first click fell in it, and how long the first click took */
  const target = clickTargetOf(q);
  const median = (xs: number[]) => { if (!xs.length) return null; const o = [...xs].sort((a, b) => a - b); const m = Math.floor(o.length / 2); return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; };
  const firstT = base.map((i) => perCase[i][0].t).filter((t): t is number => t != null);
  const hitIdx = target ? base.filter((i) => areaOfPoint(areas, perCase[i][0])?.code === target.code) : [];
  const hitW = hitIdx.reduce((t, i) => t + w(i), 0);
  const firstRows = target || firstT.length ? [{
    measure: target ? `First click on “${target.label}”` : "First click",
    n: base.length, hit: target ? (W ? round((hitW / W) * 100, 1) : null) : null,
    medianAll: round(median(firstT), 1),
    medianHit: target ? round(median(hitIdx.map((i) => perCase[i][0].t).filter((t): t is number => t != null)), 1) : null,
    medianMiss: target ? round(median(base.filter((i) => !hitIdx.includes(i)).map((i) => perCase[i][0].t).filter((t): t is number => t != null)), 1) : null,
    timed: firstT.length,
  }] : [];
  /* TAGGED CLICKS: what respondents said each click means, by area */
  const tags = clickTagsOf(q);
  const tagRows = tags.length ? [...areas.map((a) => ({ code: a.code, label: a.label })), { code: "outside", label: areas.length ? "Outside every area" : "Whole image" }].map((a) => {
    const here = base.flatMap((i) => perCase[i].map((p) => ({ i, p }))).filter(({ p }) => (areaOfPoint(areas, p)?.code ?? "outside") === a.code);
    const r: Record<string, string | number | null> = { area: a.label, clicks: here.length };
    tags.forEach((t, ti) => { r[`t_${ti}`] = here.filter(({ p }) => p.tag === t.code).length; r[`r_${ti}`] = W ? round((base.filter((i) => here.some((h) => h.i === i && h.p.tag === t.code)).reduce((s2, i) => s2 + w(i), 0) / W) * 100, 1) : null; });
    return r;
  }).filter((r) => (r.clicks as number) > 0 || areas.length > 0) : [];
  const size = Number(opt(def, "grid", 20)) || 20;
  const grid = clickGrid(all, size);
  /* a study with tens of thousands of clicks draws a sample of the dots; the grid and the table always count them all */
  const step = Math.max(1, Math.ceil(all.length / MAX_POINTS_SHOWN));
  const shown = step === 1 ? all : all.filter((_, i) => i % step === 0);
  const clickmap: NonNullable<ChartData["clickmap"]> = {
    imageUrl: typeof q.settings.imageUrl === "string" ? q.settings.imageUrl : undefined,
    points: shown.map((p) => ({ x: round(p.x, 1)!, y: round(p.y, 1)!, ...(p.first ? { first: true } : {}) })),
    areas: areas.map((a: ClickArea) => ({ ...a, pct: row(a.code, a.label).pct })),
    grid, respondents: base.length, clicks: total, sampled: step > 1,
  };
  const insights: string[] = [];
  const ranked = areas.map((a) => row(a.code, a.label)).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
  if (ranked[0]) insights.push(`“${ranked[0].area}” drew the most respondents: ${fmtPct(ranked[0].pct, 1)} clicked there (n = ${base.length}); ${fmtPct(row("outside", "").pct, 1)} clicked outside every area.`);
  const firstTop = [...ranked].sort((a, b) => (b.first ?? 0) - (a.first ?? 0))[0];
  if (firstTop && firstTop.area !== ranked[0]?.area) insights.push(`First clicks went most often to “${firstTop.area}” (${fmtPct(firstTop.first, 1)}).`);
  if (target && firstRows[0]) insights.push(`First-click test: ${fmtPct(firstRows[0].hit, 1)} clicked “${target.label}” first${firstRows[0].medianAll != null ? `; the median first click took ${fmtNum(firstRows[0].medianAll, 1)} s` : ""}.`);
  if (!areas.length) insights.push(`${total} clicks from ${base.length} respondents. Draw areas of interest on the image in the question's settings to get a table by area and variables for crosstabs.`);
  /* the low-base caution is added once, by makeResult, from the answered base */
  const warnings: string[] = [];
  if (step > 1) warnings.push(`The picture shows every ${step}${step === 2 ? "nd" : step === 3 ? "rd" : "th"} click (${shown.length} of ${total}); the table and the density grid count all of them.`);
  return makeResult(def, ds, {
    tables: [...(firstRows.length ? [{
      id: "first_click", title: target ? "First-click test" : "Time to first click",
      columns: [{ key: "measure", label: "" }, { key: "n", label: "Respondents (n)", type: "count" as const }, ...(target ? [{ key: "hit", label: "Success %", type: "pct" as const, decimals: 1 }] : []), { key: "medianAll", label: "Median seconds to first click", type: "number" as const, decimals: 1 }, ...(target ? [{ key: "medianHit", label: "…when right", type: "number" as const, decimals: 1 }, { key: "medianMiss", label: "…when wrong", type: "number" as const, decimals: 1 }] : []), { key: "timed", label: "Timed (n)", type: "count" as const }],
      rows: firstRows, base: { n: base.length },
      notes: ["Seconds run from the image first being shown to the click, on the respondent's own device. Answers collected before click times were recorded have none and are not in the medians (“Timed”)."],
    }] : []), ...(tagRows.length ? [{
      id: "click_tags", title: "What the clicks mean, by area",
      columns: [{ key: "area", label: "Area" }, { key: "clicks", label: "Clicks", type: "count" as const }, ...tags.flatMap((t, ti) => [{ key: `t_${ti}`, label: `${t.label} (clicks)`, type: "count" as const }, { key: `r_${ti}`, label: `${t.label} (respondents %)`, type: "pct" as const, decimals: 1 }])],
      rows: tagRows, base: { n: base.length },
    }] : []), ...(areas.length ? [{
      id: "click_areas", title: "Clicks by area of interest",
      columns: [{ key: "area", label: "Area" }, { key: "n", label: "Respondents (n)", type: "count" as const }, { key: "pct", label: "Respondents %", type: "pct" as const, decimals: 1 }, { key: "clicks", label: "Clicks", type: "count" as const }, { key: "clickShare", label: "Share of clicks %", type: "pct" as const, decimals: 1 }, { key: "first", label: "First click %", type: "pct" as const, decimals: 1 }],
      rows, base: { n: base.length },
      notes: ["A respondent counts once per area however many times they clicked in it. Where areas overlap, a click belongs to the smallest area containing it. Respondent shares are of those who clicked at least once."],
    }] : [])],
    chart: { categories: rows.map((r) => r.area), series: rows.length ? [{ name: "Respondents %", values: rows.map((r) => r.pct) }, { name: "First click %", values: rows.map((r) => r.first) }] : [], valueFormat: "pct", clickmap },
    insights, warnings, recommendedCharts: areas.length ? ["click_map", "bar_horizontal", "table"] : ["click_map"],
    variablesUsed: [v], totalCases, validN: base.length,
  });
}

/* ============================================================ reaction timeline */

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * REACTION TIMELINE. variables[0] = the Video Hotspot / Annotation question. The video is cut into bins of
 * options.bin seconds (default: about 30 bins); per bin and reaction, the number of reactions and the share of
 * respondents who reacted in it. Then the peak moments per reaction. options.duration = the video's length in
 * seconds (default: the latest reaction anybody made).
 */
export function reactionTimeline(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const v = def.variables[0];
  const q = questionOf(ds, v);
  if (!v || !q || q.type !== "media_timeline") return refused(def, ds, totalCases, "The reaction timeline needs a Video Hotspot / Annotation question.", ["table"]);
  if (isDialQuestion(q)) return dialTrace(def, ds, totalCases, q, v);
  const name = q.variableName;
  const given = Number(opt(def, "duration", 0)) || null;
  /* answered = the question was shown and submitted: its _N column is present, even when it is 0 (watched, no reaction) */
  const answered = ds.cases.map((c, i) => (numOf((c.vars as Record<string, unknown>)[`${name}_N`]) != null ? i : -1)).filter((i) => i >= 0);
  if (!answered.length) return refused(def, ds, totalCases, "Nobody in this selection has answered this video question yet.", ["table"]);
  const per = new Map<number, ReturnType<typeof timelineReactionsOf>>();
  let dropped = 0, latest = 0;
  for (const i of answered) {
    const raw = (ds.cases[i].vars as Record<string, unknown>)[`${name}_JSON`];
    const all = timelineReactionsOf(raw);
    const kept = timelineReactionsOf(raw, given);
    dropped += all.length - kept.length;
    per.set(i, kept);
    for (const r of kept) if (r.t > latest) latest = r.t;
  }
  const duration = given ?? Math.max(1, Math.ceil(latest));
  const bin = Math.max(1, Math.round(Number(opt(def, "bin", 0)) || Math.max(1, Math.ceil(duration / 30))));
  const nBins = Math.max(1, Math.ceil(duration / bin));
  const codes = (q.options ?? []).length ? q.options.map((o) => ({ code: String(o.code), label: o.label })) : [{ code: "1", label: "Reaction" }];
  const known = new Set(codes.map((c) => c.code));
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const W = answered.reduce((t, i) => t + w(i), 0);
  const count = codes.map(() => new Array<number>(nBins).fill(0));
  const respW = codes.map(() => new Array<number>(nBins).fill(0));
  const anyW = new Array<number>(nBins).fill(0);
  let reactors = 0, total = 0, unknown = 0;
  for (const i of answered) {
    const rs = per.get(i)!;
    const seen = new Set<string>(), seenAny = new Set<number>();
    let counted = false;
    for (const r of rs) {
      const ci = known.has(r.code) ? codes.findIndex((c) => c.code === r.code) : -1;
      if (ci < 0) { unknown++; continue; }
      const b = Math.min(nBins - 1, Math.floor(r.t / bin));
      total++;
      if (!counted) { counted = true; reactors++; }
      count[ci][b]++;
      if (!seen.has(`${ci}|${b}`)) { seen.add(`${ci}|${b}`); respW[ci][b] += w(i); }
      if (!seenAny.has(b)) { seenAny.add(b); anyW[b] += w(i); }
    }
  }
  const labels = Array.from({ length: nBins }, (_, b) => clock(b * bin));
  const share = (x: number) => (W ? round((x / W) * 100, 1) : null);
  const rows = labels.map((label, b) => {
    const r: Record<string, string | number | null> = { time: `${label}–${clock(Math.min(duration, (b + 1) * bin))}`, any: share(anyW[b]) };
    codes.forEach((c, ci) => { r[`n_${ci}`] = count[ci][b]; r[`p_${ci}`] = share(respW[ci][b]); });
    return r;
  });
  const peaks = codes.map((c, ci) => {
    let best = -1; for (let b = 0; b < nBins; b++) if (count[ci][b] > 0 && (best < 0 || respW[ci][b] > respW[ci][best])) best = b;
    return { reaction: c.label, total: count[ci].reduce((a, x) => a + x, 0), peak: best < 0 ? "—" : `${labels[best]}–${clock(Math.min(duration, (best + 1) * bin))}`, peakPct: best < 0 ? null : share(respW[ci][best]) };
  });
  const insights: string[] = [];
  const top = [...peaks].filter((p) => p.peakPct != null).sort((a, b) => (b.peakPct ?? 0) - (a.peakPct ?? 0))[0];
  if (top) insights.push(`The strongest moment is ${top.peak}: ${fmtPct(top.peakPct, 1)} of respondents reacted “${top.reaction}” there (n = ${answered.length}).`);
  insights.push(`${reactors} of ${answered.length} respondents reacted at least once; ${fmtNum(total / Math.max(1, reactors), 1)} reactions each among those who did.`);
  /* the low-base caution is added once, by makeResult, from the answered base */
  const warnings: string[] = [];
  if (dropped) warnings.push(`${dropped} reaction(s) timed after the end of the video (${clock(duration)}) were left out.`);
  if (unknown) warnings.push(`${unknown} reaction(s) carry a code the question no longer has and were left out.`);
  if (!given) warnings.push(`The video's length is taken as ${clock(duration)}, the latest reaction made. Set the length in the analysis options if the video runs longer.`);
  return makeResult(def, ds, {
    tables: [
      { id: "reaction_peaks", title: "Peak moment per reaction", columns: [{ key: "reaction", label: "Reaction" }, { key: "total", label: "Reactions", type: "count" }, { key: "peak", label: "Peak moment" }, { key: "peakPct", label: "Respondents at the peak %", type: "pct", decimals: 1 }], rows: peaks, base: { n: answered.length } },
      { id: "reaction_timeline", title: `Reactions over time (${bin}-second steps)`,
        columns: [{ key: "time", label: "Time" }, { key: "any", label: "Any reaction %", type: "pct", decimals: 1 }, ...codes.flatMap((c, ci) => [{ key: `p_${ci}`, label: `${c.label} %`, type: "pct" as const, decimals: 1 }, { key: `n_${ci}`, label: `${c.label} (n)`, type: "count" as const }])],
        rows, base: { n: answered.length }, notes: ["Percentages are of respondents who answered the question: a respondent counts once per step and reaction however often they tapped. Counts are taps."] },
    ],
    chart: { categories: labels, series: codes.map((c, ci) => ({ name: c.label, values: respW[ci].map(share) })), valueFormat: "pct" },
    insights, warnings, recommendedCharts: ["line", "area_stacked", "bar_stacked", "table"], variablesUsed: [v], totalCases, validN: answered.length,
  });
}

/**
 * DIAL TRACE — the reaction timeline of a Video Hotspot / Annotation question in DIAL mode (engine dialRating.ts).
 * Per step of video time: how many respondents have a dial position recorded there, the mean position (0–100)
 * and its 95% interval; then the highest and lowest moments and each respondent's own mean. options.clip = which
 * clip (0 = the first); options.bin = seconds per step (default: the question's recording step, widened so there
 * are about 60 steps at most); options.duration cuts the trace off at the video's length.
 */
function dialTrace(def: AnalysisDefinition, ds: Dataset, totalCases: number, q: NonNullable<ReturnType<typeof questionOf>>, v: string): AnalysisResult {
  const name = q.variableName;
  const clip = Math.max(0, Math.floor(Number(opt(def, "clip", 0)) || 0));
  const given = Number(opt(def, "duration", 0)) || null;
  const step = dialStepOf(q);
  const shown = ds.cases.map((c, i) => (numOf((c.vars as Record<string, unknown>)[`${name}_N`]) != null ? i : -1)).filter((i) => i >= 0);
  if (!shown.length) return refused(def, ds, totalCases, "Nobody in this selection has answered this video question yet.", ["table"]);
  const per = new Map<number, { t: number; d: number }[]>();
  let latest = 0, otherClips = 0, flat = 0;
  for (const i of shown) {
    const all = dialSamplesOf((ds.cases[i].vars as Record<string, unknown>)[`${name}_JSON`]);
    if (all.some((x) => x.v !== clip)) otherClips++;
    const mine = all.filter((x) => x.v === clip && (given == null || x.t <= given));
    if (!mine.length) continue;
    per.set(i, mine);
    if (mine.length >= 5 && mine.every((x) => x.d === mine[0].d)) flat++;
    for (const x of mine) if (x.t > latest) latest = x.t;
  }
  const traced = [...per.keys()];
  if (!traced.length) return refused(def, ds, totalCases, `None of the ${shown.length} respondents who saw this question has a dial position recorded${clip ? ` for clip ${clip + 1}` : ""} — the video did not play for them.`, ["table"]);
  const duration = given ?? latest + step;
  const bin = Math.max(step, Number(opt(def, "bin", 0)) || Math.max(step, Math.ceil(duration / 60 / step) * step));
  const nBins = Math.max(1, Math.ceil(duration / bin - 1e-9));
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  /* per step: each respondent counts once, with the mean of their positions in it */
  const sumW = new Array<number>(nBins).fill(0), sumWD = new Array<number>(nBins).fill(0), n = new Array<number>(nBins).fill(0), sum = new Array<number>(nBins).fill(0), sumSq = new Array<number>(nBins).fill(0);
  const ownMeans: number[] = [];
  for (const i of traced) {
    const mine = per.get(i)!;
    const acc = new Map<number, { s: number; k: number }>();
    for (const x of mine) { const b = Math.min(nBins - 1, Math.floor(x.t / bin + 1e-9)); const a = acc.get(b) ?? { s: 0, k: 0 }; a.s += x.d; a.k++; acc.set(b, a); }
    for (const [b, a] of acc) { const d = a.s / a.k; sumW[b] += w(i); sumWD[b] += w(i) * d; n[b]++; sum[b] += d; sumSq[b] += d * d; }
    ownMeans.push(mine.reduce((t, x) => t + x.d, 0) / mine.length);
  }
  const labels = Array.from({ length: nBins }, (_, b) => clock(b * bin));
  const rows = labels.map((label, b) => {
    const mean = sumW[b] ? sumWD[b] / sumW[b] : null;
    const sd = n[b] > 1 ? Math.sqrt(Math.max(0, (sumSq[b] - (sum[b] * sum[b]) / n[b]) / (n[b] - 1))) : null;
    const half = sd != null && n[b] > 1 ? tQuantile(0.975, n[b] - 1) * (sd / Math.sqrt(n[b])) : null;
    return { time: label, n: n[b], mean: round(mean, 1), low: mean != null && half != null ? round(Math.max(0, mean - half), 1) : null, high: mean != null && half != null ? round(Math.min(100, mean + half), 1) : null, sd: round(sd, 1) };
  });
  /* a moment counts as a peak or a low only where at least half the traced respondents have a position */
  const solid = rows.filter((r) => r.mean != null && r.n >= Math.max(2, traced.length / 2));
  const hi = [...solid].sort((a, b) => (b.mean as number) - (a.mean as number))[0];
  const lo = [...solid].sort((a, b) => (a.mean as number) - (b.mean as number))[0];
  const overall = ownMeans.reduce((a, b) => a + b, 0) / ownMeans.length;
  const insights = [`The dial averaged ${fmtNum(overall, 1)} out of 100 over the clip (n = ${traced.length} with a recorded trace; 50 is the starting position).`];
  if (hi && lo && hi !== lo) insights.push(`It was highest at ${hi.time} (${fmtNum(hi.mean as number, 1)}) and lowest at ${lo.time} (${fmtNum(lo.mean as number, 1)}).`);
  const warnings: string[] = [];
  if (shown.length > traced.length) warnings.push(`${shown.length - traced.length} respondent(s) saw the question but have no dial position recorded — the video did not play for them. They are not in the trace.`);
  if (flat) warnings.push(`${flat} respondent(s) never moved the dial. They are in the trace; the “dial never moved” quality rule flags them.`);
  if (otherClips) warnings.push(`This is clip ${clip + 1}. ${otherClips} respondent(s) also have positions on another clip — set the clip in the analysis options to see it.`);
  if (!given) warnings.push(`The video's length is taken as ${clock(duration)}, the last moment anybody has a position for.`);
  return makeResult(def, ds, {
    tables: [
      { id: "dial_summary", title: "Dial rating — summary", columns: [{ key: "measure", label: "" }, { key: "value", label: "Value" }],
        rows: [{ measure: "Respondents with a trace", value: traced.length }, { measure: "Mean position (0–100)", value: round(overall, 1) }, ...(hi ? [{ measure: "Highest moment", value: `${hi.time} — ${fmtNum(hi.mean as number, 1)}` }] : []), ...(lo ? [{ measure: "Lowest moment", value: `${lo.time} — ${fmtNum(lo.mean as number, 1)}` }] : [])], base: { n: traced.length } },
      { id: "dial_trace", title: `Mean dial position over time (${bin}-second steps)`,
        columns: [{ key: "time", label: "Time" }, { key: "n", label: "n", type: "count" }, { key: "mean", label: "Mean", type: "number", decimals: 1 }, { key: "low", label: "95% low", type: "number", decimals: 1 }, { key: "high", label: "95% high", type: "number", decimals: 1 }, { key: "sd", label: "SD", type: "number", decimals: 1 }],
        rows, base: { n: traced.length }, notes: ["A respondent counts once per step, with the mean of their positions in it. The interval is a t interval on the unweighted respondents; the mean follows the weights when weighting is on. Positions are recorded only while the video plays."] },
    ],
    chart: { categories: labels, series: [{ name: "Mean dial position", values: rows.map((r) => r.mean), ci: rows.map((r) => (r.low != null && r.high != null ? [r.low, r.high] as [number, number] : null)) }], valueFormat: "number" },
    insights, warnings, recommendedCharts: ["line", "table"], variablesUsed: [v], totalCases, validN: traced.length,
  });
}

/* ============================================================ card sort */

export interface Merge { left: number; right: number; height: number; size: number }

/**
 * Average-linkage clustering straight from a distance matrix (cards are few, so the direct method is right).
 * Leaves are 0…n-1; merge k creates cluster n+k. Ties break toward the earlier pair, so the result is stable.
 */
export function linkFromDistances(D: readonly (readonly number[])[]): Merge[] {
  const n = D.length;
  const members = new Map<number, number[]>(); for (let i = 0; i < n; i++) members.set(i, [i]);
  let live = [...members.keys()];
  const merges: Merge[] = [];
  const between = (a: number[], b: number[]) => { let s = 0; for (const i of a) for (const j of b) s += D[i][j]; return s / (a.length * b.length); };
  while (live.length > 1) {
    let bi = 0, bj = 1, bd = Infinity;
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const d = between(members.get(live[i])!, members.get(live[j])!);
      if (d < bd - 1e-12) { bd = d; bi = i; bj = j; }
    }
    const a = live[bi], b = live[bj], id = n + merges.length;
    const m = [...members.get(a)!, ...members.get(b)!];
    members.set(id, m);
    merges.push({ left: a, right: b, height: round(bd, 4)!, size: m.length });
    live = live.filter((x) => x !== a && x !== b); live.push(id);
  }
  return merges;
}

/** cut the tree into k groups: undo the last k-1 merges; each leaf gets the index of its group (0…k-1, in leaf order) */
export function cutTree(merges: readonly Merge[], n: number, k: number): number[] {
  const parent = new Map<number, number>();
  const keep = Math.max(0, merges.length - (Math.max(1, Math.min(n, k)) - 1));
  merges.slice(0, keep).forEach((m, i) => { parent.set(m.left, n + i); parent.set(m.right, n + i); });
  const root = (x: number) => { while (parent.has(x)) x = parent.get(x)!; return x; };
  const ids: number[] = []; const out: number[] = [];
  for (let i = 0; i < n; i++) { const r = root(i); let g = ids.indexOf(r); if (g < 0) { ids.push(r); g = ids.length - 1; } out.push(g); }
  return out;
}

const MAX_CARDS = 120;

/**
 * CARD SORT. variables[0] = a question that sorts items into piles (Sortable Cards, Drag into Buckets, a swipe
 * deck, a categorisation — one column per card holding its pile). Three views of the same answers:
 *
 *   cards by pile      the share of respondents who put each card in each pile
 *   similarity         for each pair of cards, the share who put BOTH in the same pile
 *   groups             average-linkage clustering on 100 − similarity: the dendrogram, and a suggested grouping
 *                      (options.groups, default the number of piles)
 *
 * Similarity is unweighted pairs among respondents who placed both cards.
 */
export function cardSort(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const v = def.variables[0];
  const q = questionOf(ds, v);
  const mode = q ? sortModeOf(q) : "closed";
  if (!v || !q || !(q.rows?.length) || !(q.type === "matrix_single" || q.type === "matrix_dropdown") || (mode === "closed" && !(q.options?.length)))
    return refused(def, ds, totalCases, "The card sort analysis needs a question that sorts items into piles (one pile per item).", ["table"]);
  const strip = (s: string) => s.replace(/<[^>]+>/g, "").trim();
  const cards = q.rows.map((r) => ({ name: ds.variables.find((m) => m.questionId === q.id && !m.derived && m.name !== q.variableName && m.optionCode == null && m.name.endsWith(`_${r.code}`))?.name ?? "", label: strip(r.label) })).filter((c) => c.name);
  if (cards.length < 3) return refused(def, ds, totalCases, "A card sort needs at least three cards to group.", ["table"]);
  if (cards.length > MAX_CARDS) return refused(def, ds, totalCases, `This sort has ${cards.length} cards; the grouping is computed for up to ${MAX_CARDS}.`, ["table"]);
  /*
   * WHICH PILE. A researcher's pile is its code. A pile a respondent made (open and hybrid sorts) is the name they
   * gave it, folded so that "Fruit", "fruits" and "FRUIT." are one category (engine cardSort.ts). An unnamed pile
   * is still a pile for the similarity of its cards; it is not a category.
   */
  const where = ds.cases.map((c) => cards.map((k) => placementOf(q, (c.vars as Record<string, unknown>)[k.name])));
  const placed = where.map((row) => row.map((x) => x?.key ?? null));
  const base = placed.map((p, i) => (p.some((x) => x != null) ? i : -1)).filter((i) => i >= 0);
  if (!base.length) return refused(def, ds, totalCases, "Nobody in this selection has sorted the cards yet.", ["table"]);
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const Wbase = base.reduce((t, i) => t + w(i), 0);
  const fixedPiles = mode === "open" ? [] : q.options.map((o) => ({ code: String(o.code), label: strip(o.label) }));
  /* the categories respondents made: who used each, under which spellings, and for which cards */
  const made = new Map<string, { resp: number; respW: number; spell: Map<string, number>; cards: number[] }>();
  for (const i of base) {
    const mine = new Set<string>();
    where[i].forEach((x, ci) => {
      if (!x || !x.own || x.key.startsWith("own:#") || x.key === "own:") return;
      let m = made.get(x.key); if (!m) { m = { resp: 0, respW: 0, spell: new Map(), cards: cards.map(() => 0) }; made.set(x.key, m); }
      m.cards[ci]++;
      if (!mine.has(x.key)) { mine.add(x.key); m.resp++; m.respW += w(i); m.spell.set(x.label, (m.spell.get(x.label) ?? 0) + 1); }
    });
  }
  const categories = [...made.entries()].map(([key, m]) => {
    const spellings = [...m.spell.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { key, label: spellings[0][0], resp: m.resp, pct: Wbase ? round((m.respW / Wbase) * 100, 1) : null, spellings: spellings.map((x) => x[0]), cards: m.cards };
  }).sort((a, b) => b.resp - a.resp || a.label.localeCompare(b.label));
  const MAX_OWN_COLUMNS = 12;
  const shownOwn = categories.slice(0, MAX_OWN_COLUMNS);
  const piles = [...fixedPiles, ...shownOwn.map((c) => ({ code: c.key, label: c.label }))];
  const otherOwn = categories.length > shownOwn.length;
  const pilesPer = base.map((i) => new Set(placed[i].filter((x) => x != null)).size).sort((a, b) => a - b);
  const medianPiles = pilesPer[Math.floor(pilesPer.length / 2)] ?? 2;
  const n = cards.length;
  // cards by pile
  const byPile = cards.map((_, ci) => {
    const who = base.filter((i) => placed[i][ci] != null);
    const W = who.reduce((t, i) => t + w(i), 0);
    const share = (test: (key: string) => boolean) => (W ? round((who.filter((i) => test(placed[i][ci]!)).reduce((t, i) => t + w(i), 0) / W) * 100, 1) : null);
    const known = new Set(piles.map((p) => p.code));
    return { n: who.length, pct: piles.map((p) => share((k) => k === p.code)), other: otherOwn || mode !== "closed" ? share((k) => !known.has(k)) : null };
  });
  // similarity
  const sim: (number | null)[][] = Array.from({ length: n }, () => new Array<number | null>(n).fill(null));
  const dist: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let a = 0; a < n; a++) {
    sim[a][a] = 100;
    for (let b = a + 1; b < n; b++) {
      let both = 0, same = 0;
      for (const i of base) { const x = placed[i][a], y = placed[i][b]; if (x == null || y == null) continue; both++; if (x === y) same++; }
      const s = both ? round((same / both) * 100, 1) : null;
      sim[a][b] = s; sim[b][a] = s;
      dist[a][b] = dist[b][a] = s == null ? 100 : 100 - s;
    }
  }
  const merges = linkFromDistances(dist);
  /* how many groups to cut the tree into: the piles the researcher gave, or — where respondents made their own — the number a typical respondent made */
  const wanted = mode === "closed" ? piles.length : medianPiles;
  const k = Math.max(2, Math.min(n - 1, Math.round(Number(opt(def, "groups", wanted)) || wanted)));
  const group = cutTree(merges, n, k);
  const groups = Array.from({ length: k }, (_, g) => {
    const mine = cards.map((_, i) => i).filter((i) => group[i] === g);
    let s = 0, c = 0; for (const a of mine) for (const b of mine) if (a < b && sim[a][b] != null) { s += sim[a][b]!; c++; }
    /* the pile most respondents put this group's cards in — a name for the group, in the researcher's own words */
    const pileScore = piles.map((_, pi) => mine.reduce((t, i) => t + (byPile[i].pct[pi] ?? 0), 0));
    const bestPile = pileScore.indexOf(Math.max(...pileScore));
    return { group: `Group ${g + 1}`, cards: mine.map((i) => cards[i].label).join(", "), size: mine.length, agreement: c ? round(s / c, 1) : null, pile: Math.max(...pileScore, 0) > 0 ? piles[bestPile]?.label ?? "" : "" };
  }).filter((g) => g.size > 0);
  const pairs: { a: string; b: string; s: number }[] = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (sim[a][b] != null) pairs.push({ a: cards[a].label, b: cards[b].label, s: sim[a][b]! });
  pairs.sort((x, y) => y.s - x.s);
  const split = cards.map((c, i) => ({ c, top: Math.max(...byPile[i].pct.map((x) => x ?? 0)) })).sort((a, b) => a.top - b.top)[0];
  const insights: string[] = [];
  if (pairs[0]) insights.push(`“${pairs[0].a}” and “${pairs[0].b}” go together most often: ${fmtPct(pairs[0].s, 1)} of respondents put them in the same pile (n = ${base.length}).`);
  if (split && split.top < 60) insights.push(`“${split.c.label}” is the least settled card: its most common pile holds only ${fmtPct(split.top, 1)} of respondents.`);
  /* the low-base caution is added once, by makeResult, from the answered base */
  const warnings: string[] = [];
  return makeResult(def, ds, {
    tables: [
      { id: "cards_by_pile", title: "Cards by pile (% of respondents)", columns: [{ key: "card", label: "Card" }, { key: "n", label: "n", type: "count" }, ...piles.map((p, pi) => ({ key: `p_${pi}`, label: p.label, type: "pct" as const, decimals: 1 })), ...(mode !== "closed" ? [{ key: "other", label: categories.length > shownOwn.length ? "Other piles of their own" : "Unnamed or other", type: "pct" as const, decimals: 1 }] : [])],
        rows: cards.map((c, i) => ({ card: c.label, n: byPile[i].n, ...Object.fromEntries(piles.map((_, pi) => [`p_${pi}`, byPile[i].pct[pi]])), ...(mode !== "closed" ? { other: byPile[i].other } : {}) })), base: { n: base.length },
        ...(mode !== "closed" ? { notes: ["Piles respondents made are grouped by name, with capitals, accents, punctuation and a plural s ignored; the commonest spelling is shown."] } : {}) },
      ...(categories.length ? [{ id: "card_categories", title: `Piles respondents made (${categories.length})`, columns: [{ key: "category", label: "Pile" }, { key: "n", label: "Respondents (n)", type: "count" as const }, { key: "pct", label: "Respondents %", type: "pct" as const, decimals: 1 }, { key: "cards", label: "Cards most often put there" }, { key: "spellings", label: "Also written as" }],
        rows: categories.map((c) => ({ category: c.label, n: c.resp, pct: c.pct, cards: c.cards.map((x, ci) => ({ x, ci })).filter((y) => y.x > 0).sort((a, b) => b.x - a.x).slice(0, 4).map((y) => cards[y.ci].label).join(", "), spellings: c.spellings.slice(1).join(", ") })), base: { n: base.length } }] : []),
      { id: "card_groups", title: `Suggested grouping (${groups.length} groups)`, columns: [{ key: "group", label: "Group" }, { key: "size", label: "Cards", type: "count" }, { key: "cards", label: "Cards in the group" }, { key: "agreement", label: "Average similarity %", type: "pct", decimals: 1 }, { key: "pile", label: "Most common pile" }],
        rows: groups, notes: ["Groups come from average-linkage clustering of the similarity matrix, cut at the number of groups asked for. Average similarity is the mean, over the pairs in a group, of the share of respondents who put both cards in the same pile."] },
      { id: "card_similarity", title: "Similarity matrix (% who put both cards in the same pile)", columns: [{ key: "card", label: "Card" }, ...cards.map((c, i) => ({ key: `c_${i}`, label: c.label, type: "pct" as const, decimals: 1 }))],
        rows: cards.map((c, a) => ({ card: c.label, ...Object.fromEntries(cards.map((_, b) => [`c_${b}`, sim[a][b]])) })), base: { n: base.length } },
    ],
    chart: {
      categories: cards.map((c) => c.label),
      series: piles.map((p, pi) => ({ name: p.label, values: byPile.map((b) => b.pct[pi]) })),
      matrix: { rows: cards.map((c) => c.label), columns: cards.map((c) => c.label), values: sim },
      dendrogram: merges, valueFormat: "pct",
    },
    insights, warnings, recommendedCharts: ["dendrogram", "heatmap", "bar_stacked_100", "table"], variablesUsed: [v], totalCases, validN: base.length,
  });
}

/* ============================================================ highlighted text */

/** the marks of one case, read back from its `VAR_JSON` column; positions outside the passage are dropped */
export function caseMarks(vars: Record<string, unknown>, varName: string, words: number, tagCodes: readonly string[]): HighlightMark[] {
  const raw = vars[`${varName}_JSON`];
  if (typeof raw !== "string" || !raw.trim()) return [];
  let arr: unknown; try { arr = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const out: HighlightMark[] = [];
  for (const m of arr as Record<string, unknown>[]) {
    const s = Number(m?.s), e = Number(m?.e);
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e < s || e >= words) continue;
    const tag = m?.tag == null ? undefined : String(m.tag);
    if (tagCodes.length ? !tagCodes.includes(tag ?? "") : tag !== undefined) continue;
    out.push({ s, e, ...(tag ? { tag } : {}), ...(typeof m?.note === "string" && m.note ? { note: m.note } : {}) });
  }
  return out;
}

const MAX_COMMENTS = 200;

/**
 * HIGHLIGHTED TEXT. variables[0] = the Text Highlighter question. The base is everyone who answered — marked
 * something, or said nothing stands out — against the CURRENT passage; answers given against an earlier text are
 * left out and counted. Per sentence and per word: the share of respondents who highlighted it, in all and per
 * tag; with tags that have a direction, NET = liked − disliked. Then the comments, with the words they are about.
 */
export function highlightedText(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const v = def.variables[0];
  const q = questionOf(ds, v);
  if (!v || !q || q.type !== "text_highlight") return refused(def, ds, totalCases, "This analysis needs a Text Highlighter question.", ["table"]);
  const name = q.variableName;
  const passage = passageTokens(q);
  const tags = highlightTagsOf(q);
  const codes = tags.map((t) => t.code);
  const nWords = passage.tokens.length;
  if (!nWords) return refused(def, ds, totalCases, "The question has no passage to read highlights against.", ["table"]);
  const vars = (i: number) => ds.cases[i].vars as Record<string, unknown>;
  const answered = ds.cases.map((_, i) => (numOf(vars(i)[`${name}_N`]) != null ? i : -1)).filter((i) => i >= 0);
  const stale = answered.filter((i) => Number(vars(i)[`${name}_STALE`]) === 1);
  const base = answered.filter((i) => Number(vars(i)[`${name}_STALE`]) !== 1);
  if (!base.length) return refused(def, ds, totalCases, stale.length ? `All ${stale.length} answers were given against an earlier version of the text and cannot be read against this one.` : "Nobody in this selection has answered this question yet.", ["table"]);
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const W = base.reduce((t, i) => t + w(i), 0);
  const share = (x: number) => (W ? round((x / W) * 100, 1)! : 0);
  const anyW = new Array<number>(nWords).fill(0);
  const tagW = codes.map(() => new Array<number>(nWords).fill(0));
  const sAny = passage.sentences.map(() => 0), sTag = codes.map(() => passage.sentences.map(() => 0));
  const comments: { text: string; tag: string; comment: string }[] = [];
  let markers = 0, totalMarks = 0;
  for (const i of base) {
    const marks = caseMarks(vars(i), name, nWords, codes);
    if (marks.length) markers++;
    totalMarks += marks.length;
    const seenAny = new Set<number>(), seenTag = codes.map(() => new Set<number>());
    const sentAny = new Set<number>(), sentTag = codes.map(() => new Set<number>());
    for (const m of marks) {
      const ti = m.tag ? codes.indexOf(m.tag) : -1;
      for (let k = m.s; k <= m.e; k++) {
        seenAny.add(k); sentAny.add(passage.tokens[k].sentence);
        if (ti >= 0) { seenTag[ti].add(k); sentTag[ti].add(passage.tokens[k].sentence); }
      }
      if (m.note && comments.length < MAX_COMMENTS) comments.push({ text: markText(passage, m), tag: ti >= 0 ? tags[ti].label : "", comment: m.note });
    }
    for (const k of seenAny) anyW[k] += w(i);
    seenTag.forEach((set, ti) => { for (const k of set) tagW[ti][k] += w(i); });
    for (const s of sentAny) sAny[s] += w(i);
    sentTag.forEach((set, ti) => { for (const s of set) sTag[ti][s] += w(i); });
  }
  const pos = tags.map((t, i) => (t.valence > 0 ? i : -1)).filter((i) => i >= 0), neg = tags.map((t, i) => (t.valence < 0 ? i : -1)).filter((i) => i >= 0);
  const hasNet = pos.length > 0 && neg.length > 0;
  /* net for a sentence: respondents are counted per tag, so with one liked and one disliked tag this is exactly liked % − disliked % */
  const sentRows = passage.sentences.map((s, si) => {
    const r: Record<string, string | number | null> = { sentence: s.text.length > 90 ? `${s.text.slice(0, 87)}…` : s.text, any: share(sAny[si]) };
    codes.forEach((_, ti) => { r[`t_${ti}`] = share(sTag[ti][si]); });
    if (hasNet) r.net = round(pos.reduce((t, ti) => t + share(sTag[ti][si]), 0) - neg.reduce((t, ti) => t + share(sTag[ti][si]), 0), 1);
    return r;
  });
  const wordRows = passage.tokens.map((t, k) => ({ k, word: t.text, at: k + 1, any: share(anyW[k]), tags: codes.map((_, ti) => share(tagW[ti][k])) }))
    .filter((r) => r.any > 0).sort((a, b) => b.any - a.any || a.k - b.k).slice(0, 25)
    .map((r) => ({ word: r.word, at: r.at, any: r.any, ...Object.fromEntries(r.tags.map((x, ti) => [`t_${ti}`, x])) }));
  const textmap: NonNullable<ChartData["textmap"]> = {
    lead: passage.lead,
    tokens: passage.tokens.map((t, k) => ({ t: t.text, gap: t.gap, pct: share(anyW[k]), tags: Object.fromEntries(codes.map((c, ti) => [c, share(tagW[ti][k])])), sentence: t.sentence })),
    tags: tags.map((t) => ({ code: t.code, label: t.label, color: t.color, valence: t.valence })), respondents: base.length,
  };
  const insights: string[] = [];
  const topS = [...sentRows].sort((a, b) => (b.any as number) - (a.any as number))[0];
  if (topS && (topS.any as number) > 0) insights.push(`The most highlighted sentence is “${topS.sentence}”: ${fmtPct(topS.any as number, 1)} of respondents marked part of it (n = ${base.length}).`);
  if (hasNet) {
    const byNet = [...sentRows].sort((a, b) => (b.net as number) - (a.net as number));
    if ((byNet[0].net as number) > 0) insights.push(`Best received: “${byNet[0].sentence}” (net ${(byNet[0].net as number) > 0 ? "+" : ""}${fmtNum(byNet[0].net as number, 1)}).`);
    const worst = byNet[byNet.length - 1];
    if ((worst.net as number) < 0) insights.push(`Worst received: “${worst.sentence}” (net ${fmtNum(worst.net as number, 1)}).`);
  }
  insights.push(`${markers} of ${base.length} respondents highlighted something; ${base.length - markers} said nothing stands out. ${fmtNum(totalMarks / Math.max(1, markers), 1)} highlights each among those who did.`);
  const warnings: string[] = [];
  if (stale.length) warnings.push(`${stale.length} answer(s) were given against an earlier version of the text and are left out: their marks cannot be placed on the current words.`);
  const tagCols = tags.map((t, ti) => ({ key: `t_${ti}`, label: `${t.label} %`, type: "pct" as const, decimals: 1 }));
  return makeResult(def, ds, {
    tables: [
      { id: "highlight_sentences", title: "Highlights by sentence (% of respondents)", columns: [{ key: "sentence", label: "Sentence" }, { key: "any", label: "Highlighted %", type: "pct", decimals: 1 }, ...tagCols, ...(hasNet ? [{ key: "net", label: "Net (liked − disliked)", type: "number" as const, decimals: 1 }] : [])],
        rows: sentRows, base: { n: base.length }, notes: ["A respondent counts for a sentence when any word of it is highlighted. The base is everyone who answered, including those who said nothing stands out."] },
      { id: "highlight_words", title: "Most highlighted words", columns: [{ key: "word", label: "Word" }, { key: "at", label: "Position", type: "count" }, { key: "any", label: "Highlighted %", type: "pct", decimals: 1 }, ...tagCols], rows: wordRows, base: { n: base.length } },
      ...(comments.length ? [{ id: "highlight_comments", title: `Comments on highlights (${comments.length}${comments.length >= MAX_COMMENTS ? ", first " + MAX_COMMENTS : ""})`, columns: [{ key: "text", label: "Highlighted text" }, ...(tags.length ? [{ key: "tag", label: "Tag" }] : []), { key: "comment", label: "Comment" }], rows: comments }] : []),
    ],
    chart: {
      categories: sentRows.map((r) => String(r.sentence)),
      series: tags.length ? tags.map((t, ti) => ({ name: t.label, values: sentRows.map((r) => r[`t_${ti}`] as number) })) : [{ name: "Highlighted %", values: sentRows.map((r) => r.any as number) }],
      valueFormat: "pct", textmap,
    },
    insights, warnings, recommendedCharts: ["text_map", "bar_horizontal", "bar_grouped", "table"], variablesUsed: [v], totalCases, validN: base.length,
  });
}

/* ============================================================ marks drawn on an image */

const MAX_MARK_COMMENTS = 300;

/**
 * IMAGE MARKS. variables[0] = a Draw-on-Image / Image Annotation question. The pins respondents dropped (each with
 * its comment) and the strokes they drew, read back from `VAR_JSON`. Per area of interest — the same areas a click
 * question uses, drawn in this question's settings — the respondents who pinned there, the pins, and the comments
 * made there. A stroke counts for an area when any of its points lies inside. The picture is the image with every
 * pin and stroke on it.
 */
export function imageMarks(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const v = def.variables[0];
  const q = questionOf(ds, v);
  if (!v || !q || q.type !== "annotation") return refused(def, ds, totalCases, "This analysis needs a Draw-on-Image question.", ["table"]);
  const name = q.variableName;
  const areas = clickAreasOf(q);
  const marks = ds.cases.map((c) => imageMarksOf((c.vars as Record<string, unknown>)[`${name}_JSON`]));
  const base = marks.map((m, i) => (m.pins.length || m.strokes.length ? i : -1)).filter((i) => i >= 0);
  if (!base.length) return refused(def, ds, totalCases, "Nobody in this selection has marked the image yet.", ["table"]);
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const W = base.reduce((t, i) => t + w(i), 0);
  const zones = [...areas.map((a) => ({ code: a.code, label: a.label })), { code: "outside", label: areas.length ? "Outside every area" : "Whole image" }];
  const stat = new Map(zones.map((z) => [z.code, { respW: 0, resp: 0, pins: 0, strokes: 0, comments: 0 }]));
  const comments: { area: string; comment: string }[] = [];
  const points: { x: number; y: number }[] = []; const strokes: { x: number; y: number }[][] = [];
  let nPins = 0, nStrokes = 0;
  for (const i of base) {
    const seen = new Set<string>();
    for (const p of marks[i].pins) {
      const code = areaOfPoint(areas, p)?.code ?? "outside";
      const s = stat.get(code)!; s.pins++; nPins++;
      if (!seen.has(code)) { seen.add(code); s.resp++; s.respW += w(i); }
      if (p.comment) { s.comments++; if (comments.length < MAX_MARK_COMMENTS) comments.push({ area: zones.find((z) => z.code === code)!.label, comment: p.comment }); }
      points.push({ x: round(p.x, 1)!, y: round(p.y, 1)! });
    }
    for (const st of marks[i].strokes) {
      nStrokes++;
      const hit = new Set(st.map((p) => areaOfPoint(areas, p)?.code ?? "outside"));
      /* a stroke that touches a named area belongs to it, not to "outside" as well */
      if (hit.size > 1) hit.delete("outside");
      for (const code of hit) { const s = stat.get(code)!; s.strokes++; if (!seen.has(code)) { seen.add(code); s.resp++; s.respW += w(i); } }
      if (strokes.length < 1500) strokes.push(st.filter((_, k) => k % Math.max(1, Math.ceil(st.length / 60)) === 0).map((p) => ({ x: round(p.x, 1)!, y: round(p.y, 1)! })));
    }
  }
  const rows = zones.map((z) => { const s = stat.get(z.code)!; return { area: z.label, n: s.resp, pct: W ? round((s.respW / W) * 100, 1) : null, pins: s.pins, strokes: s.strokes, comments: s.comments }; });
  const step = Math.max(1, Math.ceil(points.length / MAX_POINTS_SHOWN));
  const clickmap: NonNullable<ChartData["clickmap"]> = {
    imageUrl: typeof q.settings.imageUrl === "string" ? q.settings.imageUrl : undefined,
    points: step === 1 ? points : points.filter((_, k) => k % step === 0),
    areas: areas.map((a) => ({ ...a, pct: rows.find((r) => r.area === a.label)?.pct ?? null })),
    grid: clickGrid(points, Number(opt(def, "grid", 20)) || 20), respondents: base.length, clicks: nPins, sampled: step > 1, strokes, noun: "pin",
  };
  const top = areas.length ? [...rows.slice(0, areas.length)].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))[0] : null;
  const insights = [
    ...(top && (top.pct ?? 0) > 0 ? [`“${top.area}” was marked by the most respondents: ${fmtPct(top.pct, 1)} (n = ${base.length}).`] : []),
    `${nPins} pin${nPins === 1 ? "" : "s"} and ${nStrokes} stroke${nStrokes === 1 ? "" : "s"} from ${base.length} respondents; ${comments.length} comment${comments.length === 1 ? "" : "s"}.`,
    ...(!areas.length ? ["Draw areas of interest on the image in the question's settings to get the marks and comments by area."] : []),
  ];
  return makeResult(def, ds, {
    tables: [
      { id: "mark_areas", title: areas.length ? "Marks by area of interest" : "Marks on the image", columns: [{ key: "area", label: "Area" }, { key: "n", label: "Respondents (n)", type: "count" }, { key: "pct", label: "Respondents %", type: "pct", decimals: 1 }, { key: "pins", label: "Pins", type: "count" }, { key: "strokes", label: "Strokes", type: "count" }, { key: "comments", label: "Comments", type: "count" }], rows, base: { n: base.length },
        notes: ["A respondent counts once per area. A pin belongs to the smallest area containing it; a stroke to every area it passes through. Shares are of respondents who marked the image."] },
      ...(comments.length ? [{ id: "mark_comments", title: `Comments on pins (${comments.length}${comments.length >= MAX_MARK_COMMENTS ? ", first " + MAX_MARK_COMMENTS : ""})`, columns: [{ key: "area", label: "Area" }, { key: "comment", label: "Comment" }], rows: [...comments].sort((a, b) => a.area.localeCompare(b.area)) }] : []),
    ],
    chart: { categories: rows.map((r) => r.area), series: [{ name: "Respondents %", values: rows.map((r) => r.pct) }], valueFormat: "pct", clickmap },
    insights, warnings: [], recommendedCharts: ["click_map", "bar_horizontal", "table"], variablesUsed: [v], totalCases, validN: base.length,
  });
}

/* ============================================================ tree test */

/**
 * TREE TEST. variables[0] = the Tree Test question. From the columns each answer wrote: the five outcomes (direct
 * and indirect success, direct and indirect failure, gave up), the success and directness rates with a 95%
 * interval, the median time, where respondents clicked first, and where they said they would look. Answers given
 * against an earlier version of the tree are left out and counted.
 */
export function treeTest(def: AnalysisDefinition, ds: Dataset, totalCases: number): AnalysisResult {
  const v = def.variables[0];
  const q = questionOf(ds, v);
  if (!v || !q || q.type !== "tree_test") return refused(def, ds, totalCases, "This analysis needs a Tree Test question.", ["table"]);
  const name = q.variableName;
  const tree = treeOf(q);
  const targets = treeTargetsOf(q, tree);
  const vars = (i: number) => ds.cases[i].vars as Record<string, unknown>;
  const answered = ds.cases.map((_, i) => (numOf(vars(i)[`${name}_STALE`]) != null ? i : -1)).filter((i) => i >= 0);
  const stale = answered.filter((i) => Number(vars(i)[`${name}_STALE`]) === 1);
  const base = answered.filter((i) => Number(vars(i)[`${name}_STALE`]) !== 1);
  if (!base.length) return refused(def, ds, totalCases, stale.length ? `All ${stale.length} answers were given against an earlier version of the tree.` : "Nobody in this selection has answered this question yet.", ["table"]);
  const w = (i: number) => (ds.weighted ? ds.cases[i].weight : 1);
  const W = base.reduce((t, i) => t + w(i), 0);
  const share = (idx: number[]) => (W ? round((idx.reduce((t, i) => t + w(i), 0) / W) * 100, 1)! : 0);
  /* a 95% interval on a share of respondents (Wilson), on the unweighted count */
  const wilson = (k: number, n: number): [number, number] | null => { if (!n) return null; const z = 1.96, p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n)); return [round(Math.max(0, (c - m) / d) * 100, 1)!, round(Math.min(1, (c + m) / d) * 100, 1)!]; };
  const median = (xs: number[]) => { if (!xs.length) return null; const o = [...xs].sort((a, b) => a - b); const m = Math.floor(o.length / 2); return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; };
  const hasTargets = targets.length > 0;
  const outcomes = Object.keys(TREE_OUTCOME_LABELS) as TreeOutcome[];
  const byOutcome = new Map(outcomes.map((o) => [o, base.filter((i) => String(vars(i)[`${name}_OUTCOME`]) === o)]));
  const gaveUp = byOutcome.get("gave_up")!;
  const success = base.filter((i) => Number(vars(i)[`${name}_SUCCESS`]) === 1);
  const direct = base.filter((i) => Number(vars(i)[`${name}_DIRECT`]) === 1);
  const secs = (idx: number[]) => round(median(idx.map((i) => numOf(vars(i)[`${name}_SECONDS`])).filter((x): x is number => x != null)), 1);
  const summary = [
    ...(hasTargets ? [{ measure: "Success — ended in a right place", n: success.length, pct: share(success), low: wilson(success.length, base.length)?.[0] ?? null, high: wilson(success.length, base.length)?.[1] ?? null, seconds: secs(success) }] : []),
    { measure: "Directness — went straight to where they ended", n: direct.length, pct: share(direct), low: wilson(direct.length, base.length)?.[0] ?? null, high: wilson(direct.length, base.length)?.[1] ?? null, seconds: secs(direct) },
    { measure: "Gave up", n: gaveUp.length, pct: share(gaveUp), low: wilson(gaveUp.length, base.length)?.[0] ?? null, high: wilson(gaveUp.length, base.length)?.[1] ?? null, seconds: secs(gaveUp) },
    { measure: "Everyone", n: base.length, pct: 100, low: null, high: null, seconds: secs(base) },
  ];
  const outcomeRows = hasTargets ? outcomes.map((o) => ({ outcome: TREE_OUTCOME_LABELS[o], n: byOutcome.get(o)!.length, pct: share(byOutcome.get(o)!) })) : [];
  const tally = (col: string) => { const m = new Map<string, number[]>(); for (const i of base) { const x = String(vars(i)[`${name}_${col}`] ?? ""); if (!x) continue; if (!m.has(x)) m.set(x, []); m.get(x)!.push(i); } return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])); };
  const rightStarts = new Set(targets.map((t) => tree.byId.get(t.split(".")[0])?.label));
  const rightEnds = new Set(targets.map((t) => treeLabelPath(tree, t)));
  const firstRows = tally("FIRST").map(([label, idx]) => ({ item: label, n: idx.length, pct: share(idx), ...(hasTargets ? { right: rightStarts.has(label) ? "Yes" : "No" } : {}) }));
  const destRows = tally("CHOSEN").map(([label, idx]) => ({ place: label, n: idx.length, pct: share(idx), ...(hasTargets ? { right: rightEnds.has(label) ? "Yes" : "No" } : {}) }));
  const insights: string[] = [];
  if (hasTargets) insights.push(`${fmtPct(share(success), 1)} found a right place (n = ${base.length}); ${fmtPct(share(byOutcome.get("direct_success")!), 1)} went straight there, ${fmtPct(share(gaveUp), 1)} gave up.`);
  else insights.push(`${base.length} respondents answered; no right destination is marked on the question, so there is no success rate — only where people went.`);
  const wrong = destRows.find((d) => (d as { right?: string }).right === "No");
  if (wrong && wrong.pct >= 10) insights.push(`The most common wrong place was “${wrong.place}” (${fmtPct(wrong.pct, 1)}).`);
  const start = firstRows[0];
  if (start) insights.push(`Most respondents started under “${start.item}” (${fmtPct(start.pct, 1)})${hasTargets ? (start as { right?: string }).right === "Yes" ? ", which is the right branch" : ", which is not the branch the answer is in" : ""}.`);
  const warnings: string[] = [];
  if (stale.length) warnings.push(`${stale.length} answer(s) were given against an earlier version of the tree and are left out.`);
  const right = hasTargets ? [{ key: "right", label: "Right?" }] : [];
  return makeResult(def, ds, {
    tables: [
      { id: "tree_summary", title: "Tree test — summary", columns: [{ key: "measure", label: "" }, { key: "n", label: "n", type: "count" }, { key: "pct", label: "% of respondents", type: "pct", decimals: 1 }, { key: "low", label: "95% low", type: "pct", decimals: 1 }, { key: "high", label: "95% high", type: "pct", decimals: 1 }, { key: "seconds", label: "Median seconds", type: "number", decimals: 1 }], rows: summary, base: { n: base.length },
        notes: ["Direct means every item opened was a step on the way to the place chosen. The interval is Wilson's, on the unweighted count. Seconds run from the tree being shown to the answer, on the respondent's own device."] },
      ...(outcomeRows.length ? [{ id: "tree_outcomes", title: "Outcomes", columns: [{ key: "outcome", label: "Outcome" }, { key: "n", label: "n", type: "count" as const }, { key: "pct", label: "%", type: "pct" as const, decimals: 1 }], rows: outcomeRows, base: { n: base.length } }] : []),
      { id: "tree_first", title: "First click — the top-level item opened first", columns: [{ key: "item", label: "Item" }, { key: "n", label: "n", type: "count" }, { key: "pct", label: "%", type: "pct", decimals: 1 }, ...right], rows: firstRows, base: { n: base.length } },
      { id: "tree_destinations", title: "Where respondents said they would look", columns: [{ key: "place", label: "Place" }, { key: "n", label: "n", type: "count" }, { key: "pct", label: "%", type: "pct", decimals: 1 }, ...right], rows: destRows, base: { n: base.length }, notes: ["Respondents who gave up chose no place and are not in this table."] },
    ],
    chart: hasTargets
      ? { categories: outcomeRows.map((r) => r.outcome), series: [{ name: "% of respondents", values: outcomeRows.map((r) => r.pct) }], valueFormat: "pct" }
      : { categories: destRows.map((r) => r.place), series: [{ name: "% of respondents", values: destRows.map((r) => r.pct) }], valueFormat: "pct" },
    insights, warnings, recommendedCharts: ["bar_horizontal", "bar_vertical", "donut", "table"], variablesUsed: [v], totalCases, validN: base.length,
  });
}
