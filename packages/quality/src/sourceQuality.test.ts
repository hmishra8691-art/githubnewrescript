import { test } from "node:test";
import assert from "node:assert/strict";
import { assessSurvey } from "./engine.js";
import { redTeamCorpus } from "./redTeam.js";
import { coordinatedGroups, reconciliationFile, supplierScorecards, type SourceRow } from "./sourceQuality.js";
import { proposeWeights, ruleDrift, type LearnRow } from "./learnedWeights.js";
import type { QualityAssessment } from "./types.js";

/*
 * F9, F10, F12, F8 (2026-12-02). The red-team corpus is the author's simulation (its genuine respondents are not
 * people); the constructed rows are arithmetic checks. Nothing here is validated on a real reviewing history.
 */
const corpus = redTeamCorpus();
const assessed = assessSurvey(corpus.def, corpus.responses.map((l) => l.response));
const corpusRows = (): SourceRow[] => corpus.responses.map((l, i) => ({ sessionId: l.response.sessionId, source: l.label === "genuine" ? (i % 2 ? "panel_a" : "panel_b") : "panel_c", pid: `P${i}`, status: l.response.status, startedAt: l.response.startedAt, completedAt: l.response.completedAt, reviewStatus: null, assessment: assessed.bySession.get(l.response.sessionId) ?? null }));
const fake = (id: string, o: { device?: string; ip?: string; path?: string; dur?: number; similar?: string[]; verdict?: string; flags?: { ruleId: string; category: string; title: string; riskPoints: number; role?: string }[] } = {}): QualityAssessment =>
  ({ verdict: o.verdict ?? "PASS", flags: o.flags ?? [], cluster: { clusterId: null, similarityScore: 0, similarSessionIds: o.similar ?? [], clusterRisk: 0, size: 1, sharedSignals: [] }, system: { SYSTEM_DEVICE_HASH: o.device ?? `d-${id}`, SYSTEM_IP_HASH: o.ip ?? `ip-${id}`, SYSTEM_NAV_FINGERPRINT: o.path ?? `p-${id}`, SYSTEM_TOTAL_DURATION: o.dur ?? 300 } }) as unknown as QualityAssessment;
const row = (id: string, a: QualityAssessment | null, o: Partial<SourceRow> = {}): SourceRow => ({ sessionId: id, source: "panel_a", pid: `pid-${id}`, status: "complete", startedAt: "2026-12-01T10:00:00Z", completedAt: "2026-12-01T10:05:00Z", reviewStatus: null, assessment: a, ...o });

test("F9 on the red-team corpus: the coordinated attacks are grouped, with what links them; no synthetic genuine respondent is in a group", () => {
  const groups = coordinatedGroups(corpusRows());
  const inGroup = new Set(groups.flatMap((g) => g.members));
  const genuine = corpus.responses.filter((l) => l.label === "genuine");
  assert.equal(genuine.filter((l) => inGroup.has(l.response.sessionId)).length, 0);
  assert.ok(groups.length >= 5);
  const farm = groups.find((g) => g.edges.device > 0 && g.devices === 1)!;
  assert.ok(farm && farm.size >= 3 && /on 1 device/.test(farm.why), "responses on one device are a group without any answer similarity");
  const copy = groups.find((g) => g.edges.answers > 0)!;
  assert.match(copy.why, /near-identical answers/);
  for (const g of groups) { assert.ok(g.score >= 40 && g.cohesion > 0 && g.kinds.length > 0); assert.deepEqual(g.sources.map((s) => s.source), ["panel_c"]); }
});

test("F9: a shared network alone links nobody (an office); the same path in the same time alone links nobody; either with the other does; infrastructure is dropped", () => {
  const office = ["a", "b", "c", "d"].map((id) => row(id, fake(id, { ip: "office" })));
  assert.equal(coordinatedGroups(office).length, 0);
  const linear = ["a", "b", "c", "d"].map((id) => row(id, fake(id, { path: "same", dur: 300 })));
  assert.equal(coordinatedGroups(linear).length, 0);
  const both = [...["a", "b", "c", "d"].map((id) => row(id, fake(id, { ip: "office", path: "same", dur: 300 }))), ...Array.from({ length: 30 }, (_, i) => row(`x${i}`, fake(`x${i}`)))];
  const g = coordinatedGroups(both, { minScore: 0 });
  assert.equal(g.length, 1);
  assert.deepEqual(g[0].kinds.sort(), ["network", "timing"]);
  /* durations far apart: the timing edge is not made, so the network edge stands alone again */
  const apart = both.map((r, i) => (i < 4 ? row(r.sessionId, fake(r.sessionId, { ip: "office", path: "same", dur: 100 * (i + 1) })) : r));
  assert.equal(coordinatedGroups(apart, { minScore: 0 }).length, 0);
  /* a device hash half the survey shares is not a device: no edge */
  const common = Array.from({ length: 20 }, (_, i) => row(`c${i}`, fake(`c${i}`, { device: i < 10 ? "kiosk" : undefined })));
  assert.equal(coordinatedGroups(common, { minScore: 0 }).length, 0);
  /* a burst is counted, and reviewers' decisions are carried */
  const farm = ["a", "b", "c"].map((id, i) => row(id, fake(id, { device: "one" }), { completedAt: `2026-12-01T10:0${i}:00Z`, reviewStatus: i === 0 ? "REMOVE" : null }));
  const f = coordinatedGroups([...farm, ...Array.from({ length: 30 }, (_, i) => row(`y${i}`, fake(`y${i}`)))])[0];
  assert.deepEqual([f.size, f.burst, f.removed, f.devices], [3, 3, 1, 1]);
  assert.match(f.why, /3 completed within 60 minutes; all from panel_a/);
});

test("F10: a source is called worse only when its interval lies above the others' and it has enough completes; too few is said", () => {
  const rows = corpusRows();
  const cards = supplierScorecards(rows, coordinatedGroups(rows));
  const c = cards.find((x) => x.source === "panel_c")!, a = cards.find((x) => x.source === "panel_a")!;
  assert.equal(c.standing, "worse");
  assert.match(c.reading, /above every other source together/);
  assert.ok(c.flagged.low! > a.flagged.high!);
  assert.ok(c.inGroups.count >= 90 && a.inGroups.count === 0);
  assert.ok(c.topReasons.length > 0 && c.topReasons[0].responses >= c.topReasons.at(-1)!.responses);
  assert.notEqual(a.standing, "worse");
  const small = [...Array.from({ length: 12 }, (_, i) => row(`s${i}`, fake(`s${i}`, { verdict: i < 3 ? "FLAGGED" : "PASS" }), { source: "tiny" })), ...Array.from({ length: 60 }, (_, i) => row(`o${i}`, fake(`o${i}`), { source: "big" }))];
  const t = supplierScorecards(small).find((x) => x.source === "tiny")!;
  assert.equal(t.standing, "too_few");
  assert.match(t.reading, /12 assessed completes — too few to judge/);
  assert.deepEqual([t.flagged.count, t.flagged.of, t.awaitingReview], [3, 12, 3]);
  /* tests are left out; a direct link is its own source; challenges count only those shown one */
  const mixed = [row("t1", fake("t1"), { isTest: true }), row("d1", fake("d1"), { source: null, challenges: [{ passed: false }] }), row("d2", fake("d2"), { source: null, challenges: [{ passed: true }] }), row("d3", fake("d3"), { source: null })];
  const d = supplierScorecards(mixed);
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].label, d[0].completes, d[0].challengesFailed.count, d[0].challengesFailed.of], ["Direct / open link", 3, 1, 2]);
});

test("F12: the file lists what a reviewer rejected with reasons a supplier can act on, and what is held apart as not rejected; a classification alone rejects nobody", () => {
  const flags = [{ ruleId: "timing.overall_speeding", category: "timing", title: "Speeding", riskPoints: 30 }, { ruleId: "attention.failed", category: "attention", title: "Attention", riskPoints: 20 }, { ruleId: "openend.machine", category: "open_end", title: "Machine", riskPoints: 50, role: "informational" }];
  const rows = [
    row("r1", fake("r1", { verdict: "FLAGGED", flags }), { reviewStatus: "REMOVE", reviewedAt: "2026-12-02T09:00:00Z" }),
    row("r2", fake("r2"), { reviewStatus: "REMOVE", pid: "=cmd()" }),
    row("h1", fake("h1", { verdict: "FLAGGED", flags })),
    row("k1", fake("k1", { verdict: "FLAGGED", flags }), { reviewStatus: "KEEP" }),
    row("n1", fake("n1", { verdict: "FLAGGED", flags }), { reviewStatus: "REMOVE", pid: null }),
    row("ok", fake("ok")), row("other", fake("other"), { source: "panel_b", reviewStatus: "REMOVE" }), row("tst", fake("tst"), { isTest: true, reviewStatus: "REMOVE" }),
  ];
  const f = reconciliationFile(rows, "panel_a", { surveyCode: "BRAND 26", generatedAt: "2026-12-02T10:00:00.000Z" });
  assert.deepEqual([f.completes, f.accepted, f.rejected, f.held, f.unmatched], [6, 2, 3, 1, 1]);
  assert.deepEqual(f.lines.map((l) => [l.participantId, l.status]), [["pid-r1", "rejected"], ["=cmd()", "rejected"], ["pid-h1", "held_for_review"]]);
  assert.deepEqual(f.lines[0].reasons, ["Completed too fast (speeding)", "Failed an attention check"], "the informational rule is not a reason, and thresholds are never quoted");
  assert.deepEqual(f.lines[1].reasons, ["Reviewer decision"]);
  assert.deepEqual(f.lines[2].reasons, ["Under review — not rejected"]);
  assert.equal(f.fileName, "BRAND_26-panel_a-reconciliation-2026-12-02.csv");
  assert.ok(f.csv.includes("Rejected,3") && f.csv.includes("Held for review,1") && f.csv.includes("Without a participant id (not listed),1"));
  assert.ok(f.csv.includes("pid-r1,rejected,Completed too fast (speeding); Failed an attention check,2026-12-02T09:00:00Z"));
  assert.ok(f.csv.includes("'=cmd()"), "a value a spreadsheet would run as a formula is neutralised");
  assert.ok(!f.csv.includes("pid-k1") && !f.csv.includes("pid-other") && !f.csv.includes("pid-ok"));
});

test("F8: weights are proposed from reviewers' decisions with enough of them, one bounded step, never applied; drift needs two full windows", () => {
  const mk = (n: number, removed: number, ruleId: string, extra: Partial<LearnRow> = {}): LearnRow[] => Array.from({ length: n }, (_, i) => ({ sessionId: `${ruleId}-${i}`, completedAt: "2026-12-01T00:00:00Z", reviewStatus: i < removed ? "REMOVE" : "KEEP", flags: [{ ruleId, title: ruleId }], ...extra }));
  const rows = [...mk(60, 0, "noisy"), ...mk(60, 3, "weak"), ...mk(40, 38, "sharp"), ...mk(40, 20, "mixed"), ...mk(12, 12, "few"), ...mk(40, 0, "info", { flags: [{ ruleId: "info", role: "informational" }] })];
  const r = proposeWeights(rows, { weak: { weight: 1 }, sharp: { weight: 1.8 } });
  const p = (id: string) => r.proposals.find((x) => x.ruleId === id);
  assert.deepEqual([p("noisy")!.action, p("noisy")!.proposeInformational], ["inform", true]);
  assert.deepEqual([p("weak")!.action, p("weak")!.proposedWeight], ["lower", 0.5]);
  assert.deepEqual([p("sharp")!.action, p("sharp")!.proposedWeight], ["raise", 2], "capped at 2");
  assert.equal(p("mixed")!.action, "keep");
  assert.equal(p("few"), undefined, "12 decisions: too few to propose anything");
  assert.equal(p("info"), undefined, "an informational rule's flags are not a reviewer's test of it");
  assert.deepEqual(r.settings, { noisy: { role: "informational" }, weak: { weight: 0.5 }, sharp: { weight: 2 } });
  assert.match(r.note, /never applied on their own/);
  assert.equal(proposeWeights(mk(40, 1, "low"), { low: { weight: 0.25 } }).proposals[0].action, "keep", "already at the floor");

  const at = (d: number) => new Date(Date.UTC(2026, 11, d, 12)).toISOString();
  const win = (n: number, fired: number, d: number): LearnRow[] => Array.from({ length: n }, (_, i) => ({ sessionId: `w${d}-${i}`, completedAt: at(d), reviewStatus: null, flags: i < fired ? [{ ruleId: "timing.speed", title: "Speeding" }] : [] }));
  const drift = ruleDrift([...win(100, 5, 10), ...win(100, 30, 18)], { now: new Date(Date.UTC(2026, 11, 20)) });
  assert.deepEqual(drift.windows, { recent: 100, before: 100, days: 7 });
  const d = drift.drifts.find((x) => x.ruleId === "timing.speed")!;
  assert.deepEqual([d.direction, d.before.rate, d.recent.rate], ["up", 0.05, 0.3]);
  assert.ok(drift.drifts.some((x) => x.ruleId === "all"));
  assert.equal(ruleDrift([...win(100, 10, 10), ...win(100, 12, 18)], { now: new Date(Date.UTC(2026, 11, 20)) }).drifts.length, 0, "5% apart on 100 each is not drift");
  assert.match(ruleDrift([...win(20, 1, 10), ...win(100, 30, 18)], { now: new Date(Date.UTC(2026, 11, 20)) }).note, /needs 50 assessed completes in each 7-day window; there are 100 and 20/);
});
