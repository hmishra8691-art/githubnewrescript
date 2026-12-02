import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SurveyDefinition } from "@rescript/schema";
import { chooseChallenge, challengeRecord, gradeChallenge, readChallenges, sessionDoubt, type ChallengeRecord } from "./adaptiveChallenge.js";
import { assessSurvey } from "./engine.js";
import { redTeamCorpus } from "./redTeam.js";
import type { ResponseTelemetry } from "./types.js";

/*
 * F7 (2026-12-02): adaptive challenges. What is measured is on recorded AUTOMATION and on the red-team corpus's
 * synthetic genuine respondents (a simulation of people, not people): no person has been recorded.
 */
const rec = JSON.parse(readFileSync(fileURLToPath(new URL("../fixtures/recorded/automation-2026-11.json", import.meta.url)), "utf8")) as { responses: { style: string; telemetry: ResponseTelemetry }[] };
const opts = (n: number) => Array.from({ length: n }, (_, i) => ({ code: String(i + 1), label: `Answer ${i + 1}` }));
const def = SurveyDefinition.parse({
  meta: { id: "c", code: "C", title: "C", version: "1" },
  questions: [
    { id: "q1", code: "Q1", variableName: "Q1", type: "single_select", text: "Which brand do you use most?", options: opts(5), required: true },
    { id: "q2", code: "Q2", variableName: "Q2", type: "single_select", text: "Yes or no?", options: opts(2), required: true },
    { id: "q3", code: "Q3", variableName: "Q3", type: "open_text", text: "Why?" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q1"] }, { type: "page", id: "p2", questionIds: ["q2"] }, { type: "page", id: "p3", questionIds: ["q3"] }, { type: "end", id: "e", status: "complete" }],
  quality: { challenges: { enabled: true } },
});
const scripted = rec.responses.find((r) => r.style === "dom_script")!.telemetry;
const base = { def, answers: { q1: "3", q2: "1" }, telemetry: scripted, config: def.quality!.challenges, done: [] as ChallengeRecord[], pageId: "p2", pageQuestionIds: ["q2"], seed: 42 };

test("doubt on the recorded automation: every scripted browser reaches the threshold; the patient, pasting, slow and careful agents do not", () => {
  const by: Record<string, number[]> = {};
  for (const r of rec.responses) (by[r.style] ??= []).push(sessionDoubt(r.telemetry).doubt);
  for (const s of ["dom_script", "playwright_fast", "playwright_stealth", "scripted_mouse", "agent_typed"]) assert.ok(by[s].every((d) => d >= 50), `${s}: ${by[s]}`);
  for (const s of ["agent_pasted", "agent_patient", "agent_slow_even", "agent_careful"]) assert.ok(by[s].every((d) => d < 50), `${s}: ${by[s]} — not challenged, and said so`);
  const d = sessionDoubt(scripted);
  assert.ok(d.reasons.some((r) => r.sign === "no_input") && d.reasons.every((r) => r.observed.length > 10));
});

test("the synthetic genuine respondents of the red-team corpus are never challenged; a category the survey does not measure is never counted", () => {
  const genuine = redTeamCorpus().responses.filter((l) => l.label === "genuine");
  assert.equal(genuine.filter((l) => sessionDoubt(l.response.telemetry).doubt >= 50).length, 0);
  assert.equal(sessionDoubt(null).doubt, 0);
  const off = sessionDoubt({ ...scripted, disabled: ["timing", "interaction", "clipboard", "focus"] });
  assert.deepEqual(off, { doubt: 0, reasons: [] });
});

test("a challenge is chosen only when switched on, doubtful enough and under the limit; the same seed gives the same challenge", () => {
  const a = chooseChallenge(base)!;
  assert.equal(a.spec.kind, "reask");
  assert.deepEqual(chooseChallenge(base), a, "deterministic");
  assert.equal(chooseChallenge({ ...base, config: { enabled: false } }), null);
  assert.equal(chooseChallenge({ ...base, config: { enabled: true, threshold: 100 } }), null);
  assert.equal(chooseChallenge({ ...base, telemetry: rec.responses.find((r) => r.style === "agent_careful")!.telemetry }), null);
  const done = [challengeRecord(a.spec, a.doubt, false, { at: 1000, ms: 900, pageId: "p2" })];
  const b = chooseChallenge({ ...base, done })!;
  assert.notEqual(b.spec.kind, "reask", "a kind not yet shown comes first");
  assert.equal(chooseChallenge({ ...base, done: [...done, challengeRecord(b.spec, b.doubt, false, { at: 2000, ms: 900, pageId: "p2" })] }), null, "the limit per interview");
  const passed = [challengeRecord(a.spec, a.doubt, true, { at: 1000, ms: 4000, pageId: "p2" })];
  assert.equal(chooseChallenge({ ...base, done: passed }), null, "passed, and the doubt has not grown: not asked again");
});

test("the three kinds: a re-ask of an earlier answer in another order, a word to type, a picture to pick — each graded on correctness", () => {
  const re = chooseChallenge(base)!.spec;
  assert.ok(re.kind === "reask" && re.questionId === "q1", "only Q1: Q2 has two answers and is on the page being left");
  if (re.kind === "reask") {
    assert.deepEqual(re.options.map((o) => o.code).sort(), ["1", "2", "3", "4", "5"]);
    assert.equal(re.expect, "3");
    assert.equal(gradeChallenge(re, "3"), true);
    assert.equal(gradeChallenge(re, "1"), false);
  }
  const typed = chooseChallenge({ ...base, config: { enabled: true, kinds: ["typed"] } })!.spec;
  assert.ok(typed.kind === "typed" && typed.prompt.includes(typed.expect));
  assert.equal(gradeChallenge(typed, `  ${typed.expect.toUpperCase()}. `), true);
  assert.equal(gradeChallenge(typed, "Sample answer"), false);
  assert.equal(gradeChallenge(typed, ""), false);
  const img = chooseChallenge({ ...base, config: { enabled: true, kinds: ["image"] } })!.spec;
  if (img.kind !== "image") throw new Error("image expected");
  assert.equal(img.pictures.length, 4);
  const count = (svg: string) => (svg.match(/<circle|<polygon|<rect x=/g) ?? []).length;
  const want = Number({ one: 1, two: 2, three: 3, four: 4, five: 5 }[/exactly (\w+)/.exec(img.prompt)![1] as "one"]);
  assert.equal(count(img.pictures.find((p) => p.code === img.expect)!.svg), want, "the expected picture is the one with that many shapes");
  assert.equal(new Set(img.pictures.map((p) => count(p.svg))).size, 4, "no two pictures share a count");
  assert.ok(img.pictures.every((p) => !/<script|href|https?:/i.test(p.svg.replace('xmlns="http://www.w3.org/2000/svg"', ""))), "inline shapes only; nothing is fetched");
  /* nothing to re-ask → the next kind */
  assert.equal(chooseChallenge({ ...base, answers: {} })!.spec.kind, "typed");
});

test("a failed challenge is a flag for a reviewer; a passed one is not; what a browser sends is kept in shape only", () => {
  const corpus = redTeamCorpus();
  const g = corpus.responses.find((l) => l.label === "genuine")!.response;
  const ch = (passed: boolean): ChallengeRecord => ({ id: "ch1", kind: "typed", at: 5000, pageId: "p2", doubt: 60, reasons: ["3 of 3 pages were answered in under 1.5 seconds a question"], passed, ms: 2100 });
  const flagged = (passed: boolean) => { const r = { ...g, sessionId: `${g.sessionId}-${passed}`, telemetry: { ...g.telemetry!, challenges: [ch(passed)] } }; return (assessSurvey(corpus.def, [r]).bySession.get(r.sessionId)?.flags ?? []).filter((f) => f.ruleId === "challenge.failed"); };
  const f = flagged(false);
  assert.equal(f.length, 1);
  assert.match(f[0].observed, /1 of 1 challenge failed \(a word to type, answered in 2\.1 s\); shown because 3 of 3 pages/);
  assert.equal(flagged(true).length, 0);
  const read = readChallenges([{ id: "x".repeat(50), kind: "typed", at: -5, pageId: "p", doubt: 500, reasons: ["a", 2], passed: "yes", ms: 1e12, extra: "<script>" }, { kind: "nonsense" }, null, ...Array(9).fill({ kind: "image", passed: true })]);
  assert.equal(read.length, 3, "only the first 5 are read, and unknown kinds among them dropped");
  assert.deepEqual(read[0], { id: "xxxxxxxxxxxx", kind: "typed", at: 0, pageId: "p", doubt: 100, reasons: ["a", "2"], passed: false, ms: 3_600_000 });
  assert.deepEqual(readChallenges("no"), []);
});
