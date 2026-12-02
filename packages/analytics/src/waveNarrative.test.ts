import { test } from "node:test";
import assert from "node:assert/strict";
import { mapWave, trackWaves, type WaveData, type TrackerReport, type KpiTrack, type KpiComparison } from "./waveTracker.js";
import { waveNarrative } from "./waveNarrative.js";

function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function wave(id: string, order: number, n: number, young: number, lift: number, seed: number, satScale = 5): WaveData {
  const r = rng(seed);
  const rows = Array.from({ length: n }, () => { const y = r() < young; return { AWARE: r() < (y ? 0.7 : 0.3) + lift ? 1 : 0, AGE: y ? 1 : 2, SAT: 1 + Math.floor(r() * satScale), NPS: Math.floor(r() * 11) }; });
  return { id, label: `Wave ${order}`, order, rows, columns: [
    { name: "AWARE", label: "Are you aware of Brand A?" },
    { name: "AGE", label: "Age group", values: [{ code: "1", label: "18-34" }, { code: "2", label: "35+" }] },
    { name: "SAT", label: "How satisfied are you with Brand A?" },
    { name: "NPS", label: "How likely are you to recommend Brand A?" },
  ] };
}
const kpis = [
  { id: "aware", label: "Awareness", variable: "AWARE", measure: "share" as const, codes: ["1"] },
  { id: "sat", label: "Satisfaction", variable: "SAT", measure: "mean" as const },
];
const run = (ws: WaveData[], composition?: string[]) => trackWaves(ws, Object.fromEntries(ws.slice(1).map((w) => [w.id, mapWave(ws[0], w)])), { kpis: kpis as never, composition });

/* a hand-built report, to pin the multiple-comparison handling exactly */
const cmp = (p: number | null, diff: number | null, verdict: KpiComparison["verdict"], why = ""): KpiComparison => ({ from: "W1", to: "W2", diff, p, test: "two-proportion z", adjustedDiff: null, adjustedP: null, verdict, why });
const track = (id: string, c: KpiComparison, a = 40, b = 50, n = 400): KpiTrack => ({ kpi: { id, label: id, variable: id, measure: "share" } as never, points: [{ wave: "w1", label: "W1", value: a, n, ci: null }, { wave: "w2", label: "W2", value: b, n, ci: null }] as never, adjusted: [] as never, waveOnWave: [c], vsBaseline: [c], trend: null, changes: [] });
const report = (ks: KpiTrack[]): TrackerReport => ({ waves: [{ id: "w1", label: "W1", n: 400 }, { id: "w2", label: "W2", n: 400 }], kpis: ks, composition: [], segments: [], recommendations: [] });

test("one wave, or no KPIs: nothing to narrate", () => {
  assert.equal(waveNarrative(report([])), null);
  assert.equal(waveNarrative({ ...report([track("a", cmp(0.01, 10, "genuine_change"))]), waves: [{ id: "w1", label: "W1", n: 1 }] }), null);
});

test("a change that is significant alone but not after correcting for the measures tested is tentative, not a finding", () => {
  /* 10 measures: one at p = 0.001 (Holm 0.01: holds), one at p = 0.03 (Holm 0.27: does not), eight steady */
  const ks = [track("strong", cmp(0.001, 10, "genuine_change")), track("weak", cmp(0.03, 6, "genuine_change"), 40, 46), ...Array.from({ length: 8 }, (_, i) => track(`s${i}`, cmp(0.5, 1, "no_change"), 40, 41))];
  const n = waveNarrative(report(ks))!;
  assert.deepEqual(n.real.map((x) => x.kpi), ["strong"]);
  assert.deepEqual(n.tentative.map((x) => x.kpi), ["weak"]);
  assert.equal(n.tested, 10);
  assert.equal(n.expectedByChance, 0.5);
  assert.equal(n.steady.count, 8);
  assert.match(n.headline, /1 of 10 measures moved and holds up; 1 more moved but needs confirming/);
  assert.match(n.tentative[0].text, /10 measures were tested and it does not hold after correcting/);
  assert.match(n.real[0].text, /up 10 points, from 40% in W1 to 50% in W2/);
});

test("a single measure needs no correction and says none was made", () => {
  const n = waveNarrative(report([track("only", cmp(0.03, 6, "genuine_change"), 40, 46)]))!;
  assert.equal(n.real.length, 1);
  assert.doesNotMatch(n.real[0].text, /correcting/);
  assert.ok(!n.caveats.some((c) => /Holm/.test(c)));
  assert.ok(n.caveats.some((c) => /No profile variables/.test(c)));
});

test("not comparable, no data and small bases are said, never tested", () => {
  const ks = [track("q", cmp(0.001, 10, "not_comparable", "the question changed — scale changed: 1–5 → 1–7")), track("gone", cmp(null, null, "insufficient")), track("small", cmp(0.6, 1, "no_change"), 40, 41, 30)];
  const n = waveNarrative(report(ks))!;
  assert.equal(n.tested, 1);
  assert.match(n.notComparable[0].text, /cannot be compared between W1 and W2: the question changed \(scale changed: 1–5 → 1–7\)/);
  assert.ok(n.caveats.some((c) => /No data in one of the two waves for gone/.test(c)));
  assert.ok(n.caveats.some((c) => /Small bases: small \(n = 30 in W2\)/.test(c)));
  assert.match(n.headline, /no measure moved in a way that holds up\.$/);
});

test("every figure in a sentence is one the report holds", () => {
  const ks = [track("strong", cmp(0.001, 10, "genuine_change")), track("weak", cmp(0.03, 6, "genuine_change"), 40, 46)];
  const n = waveNarrative(report(ks))!;
  for (const s of [...n.real, ...n.tentative]) {
    const k = ks.find((x) => x.kpi.id === s.kpi)!;
    const held = new Set([Math.abs(k.waveOnWave[0].diff!), ...k.points.flatMap((p) => [p.value!, p.n]), n.tested]);
    for (const x of s.numbers) assert.ok(held.has(x), `${x} in "${s.text}"`);
  }
});

test("from real waves: a change that is only the sample is narrated as composition, a real lift as real", () => {
  /* wave 2 is much younger (awareness is higher among the young) with no real lift */
  const comp = waveNarrative(run([wave("w1", 1, 1200, 0.3, 0, 11), wave("w2", 2, 1200, 0.7, 0, 12)], ["AGE"]))!;
  assert.deepEqual(comp.composition.map((x) => x.kpi), ["aware"]);
  assert.equal(comp.real.length, 0);
  assert.match(comp.composition[0].text, /the people answering changed, not the measure/);
  assert.ok(comp.caveats.some((c) => /differs from the baseline on AGE/.test(c)));
  assert.match(comp.headline, /no measure moved in a way that holds up; 1 only because the sample changed/);
  /* same mix, a real 15-point lift */
  const real = waveNarrative(run([wave("w1", 1, 1200, 0.5, 0, 21), wave("w2", 2, 1200, 0.5, 0.15, 22)], ["AGE"]))!;
  assert.deepEqual(real.real.map((x) => x.kpi), ["aware"]);
  assert.match(real.real[0].text, /with the samples matched/);
  assert.match(real.text, /^Between Wave 1 and Wave 2, 1 of 2 measures moved and holds up/);
  assert.match(real.text, /Changed, and real\n- Awareness is up/);
});

test("three waves: the trend is written, and the baseline comparison can be asked for", () => {
  const r = run([wave("w1", 1, 900, 0.5, 0, 31), wave("w2", 2, 900, 0.5, 0.07, 32), wave("w3", 3, 900, 0.5, 0.14, 33)]);
  const n = waveNarrative(r)!;
  assert.equal(n.from, "Wave 2");
  assert.match(n.trends[0].text, /Awareness has a rising trend across the 3 waves/);
  const b = waveNarrative(r, { against: "baseline" })!;
  assert.equal(b.from, "Wave 1");
  assert.equal(b.to, "Wave 3");
  assert.deepEqual(b.real.map((x) => x.kpi), ["aware"]);
});
