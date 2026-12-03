import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { createResponseState } from "./state.js";
import { start, visibleQuestions } from "./flow.js";
import { setTracked, setWaveOnly, startTracking, startWave, waveOnlyOf, waveOverview, waveVariablesOf, WAVE_FIELD } from "./waves.js";

/* P6 — one questionnaire across the waves of a tracker. */
const base = () => SurveyDefinition.parse({
  meta: { id: "s", code: "TRK", title: "Brand tracker", version: "1.2", schemaVersion: 1, status: "draft" },
  questions: [
    { id: "q1", code: "Q1", variableName: "AWARE", type: "multi_select", text: "Which brands do you know?", options: [{ code: 1, label: "Acme" }, { code: 2, label: "Bolt" }] },
    { id: "q2", code: "Q2", variableName: "SAT", type: "single_select", text: "How satisfied are you?", options: [{ code: 1, label: "Not satisfied" }, { code: 2, label: "Satisfied" }] },
    { id: "q3", code: "Q3", variableName: "ADS", type: "single_select", text: "Did you see our summer advert?", options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }], displayLogic: { type: "rule", source: { kind: "question", ref: "q2" }, operator: "selected", value: 2 } },
    { id: "q4", code: "Q4", variableName: "INTRO", type: "html", text: "Welcome" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q4", "q1", "q2", "q3"] }, { type: "end", id: "e", status: "complete" }],
});
const must = (r: ReturnType<typeof startTracking>) => { assert.ok(r.ok, r.ok ? "" : r.problem); return r.def; };
const waveField = (d: ReturnType<typeof base>) => (d.flow as { type: string; fields?: { name: string; source: string; value?: string }[] }[]).flatMap((n) => n.fields ?? []).filter((f) => f.name === WAVE_FIELD);

test("starting: the plan is made, WAVE is a fixed field at the start of the flow, and the input is untouched", () => {
  const d0 = base();
  const d = must(startTracking(d0, { id: "W1", label: "Wave 1", period: "2026 Q4" }, "2026-12-03T10:00:00Z"));
  assert.deepEqual(d.waves, { current: "W1", waves: [{ id: "W1", label: "Wave 1", period: "2026 Q4", startedAt: "2026-12-03T10:00:00Z", fromVersion: "1.2" }], tracked: [], baseline: [] });
  assert.equal((d.flow as { type: string }[])[0]!.type, "embedded_data");
  assert.deepEqual(waveField(d), [{ name: "WAVE", source: "static", value: "W1" }]);
  assert.equal(d0.waves, undefined);
  assert.equal((d0.flow as unknown[]).length, 2);
  assert.equal(startTracking(d, { id: "W2" }).ok, false);
  assert.equal(startTracking(d0, { id: "wave one!" }).ok, false);
  assert.ok(SurveyDefinition.safeParse(d).success);
});

test("the next wave records how the tracked questions were asked, becomes current, and moves WAVE", () => {
  let d = must(startTracking(base(), { id: "W1", label: "Wave 1" }));
  d = must(setTracked(d, ["q1", "q2", "nope", "q1"]));
  assert.deepEqual(d.waves!.tracked, ["q1", "q2"]);
  /* the wording changes during wave 1's life; the baseline is what the wave ENDED with */
  d.questions.find((q) => q.id === "q2")!.text = "Overall, how satisfied are you?";
  const d2 = must(startWave(d, { id: "W2", label: "Wave 2" }, "2027-03-01T00:00:00Z"));
  assert.equal(d2.waves!.current, "W2");
  assert.equal(d2.waves!.baselineWave, "W1");
  assert.deepEqual(waveField(d2), [{ name: "WAVE", source: "static", value: "W2" }], "one field, updated in place");
  const sat = d2.waves!.baseline.find((v) => v.name === "SAT")!;
  assert.equal(sat.text, "Overall, how satisfied are you?");
  assert.deepEqual(sat.values, [["1", "Not satisfied"], ["2", "Satisfied"]]);
  assert.ok(d2.waves!.baseline.every((v) => v.questionId === "q1" || v.questionId === "q2"), "only tracked questions are in the baseline");
  assert.ok(d2.waves!.baseline.filter((v) => v.questionId === "q1").length >= 2, "a multiple choice is one variable per answer");
  /* refused: the same id again (in any case), and a wave before tracking */
  assert.match((startWave(d2, { id: "w1" }) as { problem: string }).problem, /cannot be used twice/);
  assert.equal(startWave(base(), { id: "W1" }).ok, false);
  /* untracking drops its baseline */
  assert.ok(must(setTracked(d2, ["q1"])).waves!.baseline.every((v) => v.questionId === "q1"));
});

test("a question limited to some waves keeps its own logic, and the runtime shows it only in those waves", () => {
  let d = must(startTracking(base(), { id: "W1" }));
  d = must(setWaveOnly(d, "q3", ["W1"]));
  const q3 = () => d.questions.find((q) => q.id === "q3")!;
  assert.deepEqual(waveOnlyOf(q3()), ["W1"]);
  const logic = q3().displayLogic as { type: string; op: string; children: { type: string; source: { kind: string; ref: string } }[] };
  assert.equal(logic.type, "group"); assert.equal(logic.op, "and");
  assert.deepEqual(logic.children.map((c) => c.source.ref), ["WAVE", "q2"], "the wave rule sits beside the question's own rule");
  const shown = (def: typeof d) => { const st = createResponseState(def, { seed: 1, embedded: {} }); const nav = start(def, st, {}); st.answers.q2 = 2; const step = nav.steps[nav.stepIndex]!; return visibleQuestions(def, step as never, st).map((q) => q.id); };
  assert.ok(shown(d).includes("q3"), "in wave 1 it is asked");
  const d2 = must(startWave(d, { id: "W2" }));
  assert.ok(!shown(d2).includes("q3"), "in wave 2 it is not, with nothing edited");
  /* changing the list replaces the rule; clearing it leaves the question's own logic exactly as it was */
  const both = must(setWaveOnly(d2, "q3", ["W1", "W2", "W9"]));
  assert.deepEqual(waveOnlyOf(both.questions.find((q) => q.id === "q3")!), ["W1", "W2"]);
  assert.ok(shown(both).includes("q3"));
  const cleared = must(setWaveOnly(both, "q3", null));
  assert.deepEqual(cleared.questions.find((q) => q.id === "q3")!.displayLogic, base().questions.find((q) => q.id === "q3")!.displayLogic);
  /* a question with no logic of its own gets just the rule, and loses it cleanly */
  const plain = must(setWaveOnly(d, "q1", ["W1"]));
  assert.equal((plain.questions.find((q) => q.id === "q1")!.displayLogic as { type: string }).type, "rule");
  assert.equal(must(setWaveOnly(plain, "q1", null)).questions.find((q) => q.id === "q1")!.displayLogic, undefined);
  /* refused: an unknown wave only, an unknown question, and a tracked question */
  assert.equal(setWaveOnly(d, "q3", ["W7"]).ok, false);
  assert.equal(setWaveOnly(d, "zz", ["W1"]).ok, false);
  assert.match((setWaveOnly(must(setTracked(d, ["q2"])), "q2", ["W1"]) as { problem: string }).problem, /tracked, so it is asked in every wave/);
});

test("the overview counts what each wave asks and says what is and is not asked now", () => {
  let d = must(startTracking(base(), { id: "W1", label: "Wave 1" }));
  d = must(setWaveOnly(d, "q3", ["W1"]));
  d = must(setTracked(d, ["q1", "q2"]));
  const o1 = waveOverview(d)!;
  assert.match(o1.sentence, /^Wave 1 is wave 1 of 1\. It asks 3 questions; 2 are tracked \(the first wave: there is nothing to compare with yet\)\.$/);
  assert.deepEqual(o1.onlyThisWave.map((q) => q.code), ["Q3"]);
  assert.deepEqual(o1.tracked.map((t) => t.hasBaseline), [false, false]);
  const d2 = must(startWave(d, { id: "W2", label: "Wave 2", period: "2027 Q1" }));
  const o2 = waveOverview(d2)!;
  assert.match(o2.sentence, /^Wave 2 \(2027 Q1\) is wave 2 of 2\. It asks 2 questions; 2 are tracked against Wave 1\. 1 is not asked this wave\.$/);
  assert.deepEqual(o2.waves.map((w) => [w.id, w.asks, w.onlyHere, w.isCurrent]), [["W1", 3, 1, false], ["W2", 2, 0, true]]);
  assert.deepEqual(o2.notThisWave, [{ id: "q3", code: "Q3", waves: ["W1"] }]);
  assert.deepEqual(o2.tracked.map((t) => t.hasBaseline), [true, true]);
  /* a tracked question deleted since the last wave is named */
  d2.questions = d2.questions.filter((q) => q.id !== "q2");
  assert.deepEqual(waveOverview(d2)!.trackedMissing, ["SAT"]);
  assert.equal(waveOverview(base()), null);
  assert.equal(waveVariablesOf(base(), ["q2"]).length, 1);
});
