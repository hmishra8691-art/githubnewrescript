import { test } from "node:test";
import assert from "node:assert/strict";
import { def, synthRows, spec, synthDataset } from "./analyses/fixture.js";
import { buildDataset, numericColumn, categoricalColumn, categoriesOf } from "./dataset.js";
import { oneWayAnova } from "./stats/tests.js";
import { adjustP } from "./posthoc.js";
import { runAnalysis } from "./analyses/index.js";
import { investigate, investigationText, resolveOutcome, type Investigation } from "./analysisAgent.js";
import type { AnalyticsRow } from "./dataset.js";

/** The analysis agent (M6). The fixture plants: women more satisfied, a modest country lift, no region effect; Quality and Value follow satisfaction, Service does not. */
const ds = synthDataset(400);
const withRows = (f: (r: AnalyticsRow, i: number) => void, n = 400) => { const rows = synthRows(n); rows.forEach((r, i) => f(r, i)); return buildDataset(def, rows, { spec }); };
const run = (d = ds, q = "what is behind overall satisfaction?", o = {}) => { const r = investigate(d, { question: q }, o); assert.ok(r.ok, JSON.stringify(r)); return r as Investigation; };
const step = (r: Investigation, action: string) => r.steps.filter((s) => s.action === action);

test("it finds what the fixture plants and not what it does not, and follows each result", () => {
  const r = run();
  assert.equal(r.outcome.name, "SAT");
  assert.deepEqual(r.steps.map((s) => s.action), ["understand", "describe", "screen", "pairwise", "adjust", "drivers", "account"]);
  const screen = step(r, "screen")[0]!;
  assert.match(screen.concluded, /2 of 3 hold after correction: Gender, Country/);
  assert.ok(!/Region/.test(r.answer.points.map((p) => p.text).join(" ")), "region is not reported as a difference");
  assert.match(r.answer.headline, /differs most by Gender \(Female 3\.\d\d vs Male 3\.\d\d\) and moves most with/);
  /* a two-group cut needs no pairwise step; the eight-country cut gets one */
  assert.equal(step(r, "pairwise").length, 1);
  assert.match(step(r, "pairwise")[0]!.title, /Country/);
  /* every step after the first names the step that led to it, and that step exists and is earlier */
  for (const s of r.steps.slice(1)) { assert.ok(s.because, s.id); assert.ok(r.steps.findIndex((x) => x.id === s.because) < r.steps.findIndex((x) => x.id === s.id)); }
  /* every point cites steps that exist */
  for (const p of r.answer.points) for (const id of p.steps) assert.ok(r.steps.some((s) => s.id === id), id);
  assert.match(r.stopped, /nothing found leads further/);
});

test("the screen's numbers are the package's own statistics, corrected as one family", () => {
  const r = run();
  const y = numericColumn(ds, "SAT");
  const p = ["GENDER", "REGION", "COUNTRY"].map((g) => { const gv = categoricalColumn(ds, g); return oneWayAnova(categoriesOf(ds, g).map((c) => ({ label: c.label, values: y.filter((_, i) => gv[i] === c.code) as number[] }))).p; });
  const adj = adjustP(p, "holm");
  const line = step(r, "screen")[0]!.numbers.find((n) => n.label === "Country")!.value;
  assert.ok(line.includes(`p = ${adj[2]!.toFixed(3).replace(/^0/, "")} adjusted`), `${line} vs ${adj[2]}`);
  assert.ok(line.includes(`p = ${p[2]!.toFixed(3).replace(/^0/, "")} before`), line);
});

test("every analysis it hands over runs as an ordinary analysis, and the test it names gives the same p", () => {
  const r = run();
  assert.ok(r.analyses.length >= 5);
  for (const a of r.analyses) { const x = runAnalysis(a, ds); assert.equal(x.error, undefined, `${a.name}: ${x.error?.message}`); assert.ok(x.tables.length > 0, a.name); assert.equal(a.options?.agent, true); }
  const byGender = runAnalysis(r.analyses.find((a) => a.name === "Overall satisfaction by Gender")!, ds);
  const y = numericColumn(ds, "SAT"), gv = categoricalColumn(ds, "GENDER");
  const direct = oneWayAnova(categoriesOf(ds, "GENDER").map((c) => ({ label: c.label, values: y.filter((_, i) => gv[i] === c.code) as number[] })));
  assert.ok(byGender.tests.some((t) => t.statistic != null && Math.abs(t.statistic - direct.statistic!) < 1e-6), JSON.stringify(byGender.tests.map((t) => [t.test, t.statistic])));
});

test("drivers: the planted ones lead, the unrelated one does not, a consequence is flagged, and the gap is re-read with them held constant", () => {
  const r = run();
  const d = step(r, "drivers")[0]!;
  assert.match(d.concluded, /Leading: .*Value.*Quality|Leading: .*Quality.*Value/);
  assert.ok(!/Leading:.*Service/.test(d.concluded));
  assert.ok(d.cautions.some((c) => /cannot tell a driver from a consequence/.test(c)));
  assert.ok(d.cautions.some((c) => /recommendation score/.test(c)));
  const a = step(r, "account")[0]!;
  const gapAlone = Number(a.numbers[0]!.value.split(" ")[0]), gapHeld = Number(a.numbers[1]!.value.split(" ")[0]);
  assert.ok(gapAlone > 0.6 && gapHeld < 0.25 && gapHeld < gapAlone, a.numbers.map((n) => n.value).join(" | "));
  assert.ok(r.answer.cautions.some((c) => /not causes/.test(c)));
  assert.ok(r.answer.notExamined.some((c) => /ranking and allocation/.test(c)));
});

test("an outcome bunched at the top switches the comparisons to rank tests, and says why", () => {
  const top = withRows((r, i) => { if (i % 10 < 6) (r.answers as Record<string, unknown>).q_sat = 5; });
  const r = run(top);
  assert.match(step(r, "describe")[0]!.concluded, /bunched at the top of the scale \(\d+%\), so groups are compared with rank tests/);
  assert.match(step(r, "screen")[0]!.did, /Kruskal–Wallis/);
  for (const a of r.analyses.filter((x) => x.kind === "test" && x.variables.length === 2 && !x.options?.posthoc)) assert.equal(a.options?.test, "kruskal_wallis");
});

test("a thin base stops it after the description; an outcome that does not vary stops it too", () => {
  const thin = investigate(buildDataset(def, synthRows(20), { spec }), { outcome: "SAT" });
  assert.ok(thin.ok);
  assert.deepEqual(thin.steps.map((s) => s.action), ["understand", "describe"]);
  assert.match(thin.stopped, /base is too small/);
  const flat = investigate(withRows((r) => { (r.answers as Record<string, unknown>).q_sat = 4; }), { outcome: "SAT" });
  assert.ok(flat.ok); assert.match(flat.stopped, /does not vary/);
});

test("shuffled answers: nothing is reported as a difference", () => {
  /* a seeded Fisher–Yates shuffle of the satisfaction answers: the values stay, their link to every respondent is broken */
  const order = synthRows(400).map((r) => (r.answers as Record<string, unknown>).q_sat);
  let seed = 20261203; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const noise = withRows((r, i) => { (r.answers as Record<string, unknown>).q_sat = order[i]; (r.answers as Record<string, unknown>).q_nps = 5; (r.answers as Record<string, unknown>).q_items = { a: 1 + (i % 5), b: 1 + ((i * 7) % 5), c: 3 }; });
  const r = run(noise);
  assert.match(step(r, "screen")[0]!.concluded, /None of the 3 holds after correction/);
  assert.equal(step(r, "pairwise").length + step(r, "adjust").length + step(r, "account").length, 0);
  assert.match(r.answer.headline, /Nothing examined separates or explains|does not differ by any cut/);
});

test("a near-copy of the outcome is set aside, not called a driver", () => {
  const copy = withRows((r) => { const a = r.answers as Record<string, number>; a.q_cheap = a.q_sat! * 2; });
  const r = run(copy);
  assert.match(step(r, "drivers")[0]!.did, /P_CHEAP set aside as near-copies/);
  assert.ok(!step(r, "drivers")[0]!.numbers.some((n) => n.label === "Too cheap"));
  assert.ok(r.answer.notExamined.some((c) => /P_CHEAP as drivers: near-copies/.test(c)));
});

test("the question is matched to a variable by name, code or label; it asks back when it is none or several", () => {
  assert.equal((resolveOutcome("what drives NPS by gender", ds) as { variable: { name: string } }).variable.name, "NPS");
  assert.equal((resolveOutcome("who is less satisfied? look at satisfaction", ds) as { variable: { name: string } }).variable.name, "SAT");
  const none = investigate(ds, { question: "why is the sky blue" });
  assert.equal(none.ok, false); if (!none.ok) { assert.match(none.reason, /does not name anything measured/); assert.ok(none.candidates.some((c) => c.name === "SAT")); }
  const several = investigate(ds, { question: "too" });
  assert.equal(several.ok, false); if (!several.ok) { assert.match(several.reason, /more than one variable/); assert.deepEqual(several.candidates.map((c) => c.name).sort(), ["P_CHEAP", "P_TOOEXP"]); }
  assert.equal(investigate(ds, {}).ok, false);
  assert.equal(investigate(ds, { outcome: "NOPE" }).ok, false);
  const text = investigate(ds, { outcome: "TEXT" });
  assert.equal(text.ok, false); if (!text.ok) assert.match(text.reason, /open text/);
});

test("a single-choice outcome is compared across cuts and not modelled", () => {
  const r = investigate(ds, { outcome: "REGION" });
  assert.ok(r.ok);
  assert.deepEqual(r.steps.map((s) => s.action), ["understand", "describe", "screen"]);
  assert.match(r.steps[2]!.did, /Chi-square/);
  assert.ok(r.answer.notExamined.some((c) => /single-choice outcome/.test(c)));
});

test("the step budget is kept, and reaching it is said; the same input gives the same investigation", () => {
  const r = run(ds, "what is behind overall satisfaction?", { maxSteps: 4 });
  assert.equal(r.steps.length, 4);
  assert.match(r.stopped, /step budget \(4\) was reached/);
  assert.deepEqual(run(), run());
  const t = investigationText(run());
  assert.match(t, /^Question: what is behind overall satisfaction\?/);
  assert.match(t, /Stopped because nothing found leads further\. 7 of 12 steps used; 400 responses\./);
});

test("on a weighted dataset it says its tests are unweighted", () => {
  const w = { ...ds, weighted: true };
  assert.ok(run(w).answer.cautions.some((c) => /weighted/.test(c)));
});
