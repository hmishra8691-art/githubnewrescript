/**
 * RESPONDENT VERIFICATION (2026-12-10): the verification question, the behaviour values a condition reads, and the
 * Intelligent Mode actions that set them up. Each is judged where a respondent meets it: the page's own validation,
 * the engine's own condition evaluator, the action gate and apply.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type Condition } from "@rescript/schema";
import { createResponseState, validateQuestion, evaluateCondition, setBehavior, verificationTask, gradeVerification, verificationStatus, verificationOf } from "./index.js";
import { applyOptionAction, coerceOptionAction, describeOptionAction, type OptionAction, type OptionEnv } from "./optionActions.js";
import { getQuestionByCodeOrVar } from "./state.js";

const beh = (ref: string, operator: string, value: unknown): Condition => ({ type: "rule", source: { kind: "behavior", ref }, operator, value } as Condition);
function survey(onFail: "block" | "flag" = "block", kind: "typed" | "count" = "typed") {
  return SurveyDefinition.parse({
    meta: { id: "s", code: "S", title: "T" },
    questions: [
      { id: "v1", code: "V1", variableName: "V1", type: "open_text", text: "Please confirm you are a person.", required: onFail === "block", settings: { verification: { kind, onFail } } },
      { id: "q2", code: "Q2", variableName: "Q2", type: "single_select", text: "Colour?", options: [{ code: 1, label: "Red" }, { code: 2, label: "Blue" }] },
      { id: "q3", code: "Q3", variableName: "Q3", type: "open_text", text: "Why?" },
    ],
    flow: [{ type: "page", id: "p1", questionIds: ["v1"] }, { type: "page", id: "p2", questionIds: ["q2", "q3"] }],
  });
}
const env = (def: SurveyDefinition): OptionEnv => ({ question: (r) => getQuestionByCodeOrVar(def, r) ?? def.questions.find((q) => q.id === r), condition: () => { throw new Error("none"); }, ids: { next: (p: string) => `${p}_x` } as never, now: "2026-12-10T00:00:00.000Z" });
const act = (op: string, o: Record<string, unknown>): OptionAction => { const a = coerceOptionAction(op, o); assert.ok(a && typeof a !== "string", `coerce ${op}: ${String(a)}`); return a as OptionAction; };

test("a verification task is the same for one respondent on every load, and differs between respondents", () => {
  const def = survey(); const q = def.questions[0];
  const a = verificationTask(q, 12345)!, again = verificationTask(q, 12345)!;
  assert.deepEqual(a, again);
  assert.equal(a.kind, "typed"); assert.equal(a.expect, a.word);
  assert.ok(!a.prompt.includes(a.word!), "the prompt does not give the word away as text");
  const words = new Set(Array.from({ length: 60 }, (_, i) => verificationTask(q, i * 7919 + 1)!.word));
  assert.ok(words.size >= 8, `different respondents get different words (${words.size})`);
  assert.equal(verificationTask(def.questions[2], 1), null, "an ordinary open-text question is not one");
  assert.equal(verificationOf({ type: "single_select", settings: { verification: { kind: "typed", onFail: "block" } } } as never), null, "only a text question can be one");
});

test("grading forgives case, spaces and a number written as a word — and nothing else", () => {
  const def = survey(); const t = verificationTask(def.questions[0], 99)!;
  assert.ok(gradeVerification(t, `  ${t.word!.toUpperCase()} `));
  assert.ok(!gradeVerification(t, `${t.word}x`)); assert.ok(!gradeVerification(t, "")); assert.ok(!gradeVerification(t, "asdf"));
  const c = verificationTask(survey("block", "count").questions[0], 99)!;
  assert.equal(c.kind, "count"); assert.ok(c.count! >= 3 && c.count! <= 7);
  assert.ok(gradeVerification(c, String(c.count))); assert.ok(gradeVerification(c, ` ${c.count} `));
  assert.ok(gradeVerification(c, ["", "", "", "three", "four", "five", "six", "seven"][c.count!]));
  assert.ok(!gradeVerification(c, String(c.count! + 1)));
});

test("“block”: the page does not move on until the word matches; “flag”: it moves on and the failure is known", () => {
  const def = survey(); const q = def.questions[0]; const state = createResponseState(def, { seed: 4242 });
  const t = verificationTask(q, state.seed)!;
  const msgs = (v: unknown) => validateQuestion(def, q, v, { def, state }).map((e) => e.message).join(" ");
  assert.match(msgs(""), /type the word/i, "empty");
  assert.match(msgs("wrong"), /does not match/i);
  assert.equal(msgs(t.word!), "");
  state.answers[q.id] = t.word!;
  assert.deepEqual(verificationStatus(def, state), { asked: 1, failed: [], verified: true });

  const soft = survey("flag"); const sq = soft.questions[0]; const s2 = createResponseState(soft, { seed: 4242 });
  assert.equal(verificationStatus(soft, s2).verified, undefined, "not asked yet");
  s2.answers[sq.id] = "wrong";
  assert.deepEqual(validateQuestion(soft, sq, "wrong", { def: soft, state: s2 }), [], "a flagged failure does not stop the page");
  assert.deepEqual(verificationStatus(soft, s2), { asked: 1, failed: ["v1"], verified: false });
});

test("the behaviour values: a condition reads the human score, the fraud score, the duplicate signal, the channel, the language", () => {
  const def = survey(); const state = createResponseState(def, { seed: 1 });
  const ev = (c: Condition) => evaluateCondition(c, { def, state });
  /* nothing known yet: no branch on these acts */
  assert.equal(ev(beh("human_score", "lt", 0.5)), false); assert.equal(ev(beh("duplicate", "eq", "true")), false); assert.equal(ev(beh("fraud_score", "gte", 30)), false);
  setBehavior(state, { humanScore: 0.9, duplicate: false, channel: "live", language: "en", verified: true });
  assert.equal(ev(beh("human_score", "lt", 0.5)), false); assert.equal(ev(beh("human_score", "gte", 0.5)), true);
  assert.equal(ev(beh("fraud_score", "gte", 30)), false, "10 of 130");
  assert.equal(ev(beh("duplicate", "eq", "true")), false); assert.equal(ev(beh("duplicate", "ne", "true")), true);
  assert.equal(ev(beh("duplicate_score", "gte", 75)), false);
  assert.equal(ev(beh("channel", "eq", "preview")), false); assert.equal(ev(beh("language", "eq", "en")), true);
  assert.equal(ev(beh("verified", "eq", "true")), true);
  /* a doubtful session, in a browser that finished this survey before */
  setBehavior(state, { humanScore: 0.3, duplicate: true, channel: "preview" });
  assert.equal(ev(beh("human_score", "lt", 0.5)), true);
  assert.equal(ev(beh("fraud_score", "gte", 30)), true, "70 + 30");
  assert.equal(ev(beh("duplicate", "eq", "true")), true); assert.equal(ev(beh("duplicate_score", "gte", 75)), true);
  assert.equal(ev(beh("channel", "eq", "preview")), true);
});

test("Intelligent Mode: set_verification makes a text question a verification question, and takes it off again", () => {
  const def = survey(); const q3 = def.questions[2];
  const a = act("set_verification", { target: "Q3", kind: "count" });
  const r = applyOptionAction(def, a, env(def));
  assert.deepEqual((q3.settings as { verification?: unknown }).verification, { kind: "count", onFail: "block" });
  assert.equal(q3.required, true, "a blocking check must be answered");
  assert.match(r.description, /Q3/); assert.match(describeOptionAction(a), /verif/i);
  assert.ok(verificationTask(q3, 5));
  applyOptionAction(def, act("set_verification", { target: "Q3", on: false }), env(def));
  assert.equal((q3.settings as { verification?: unknown }).verification, undefined);
  assert.throws(() => applyOptionAction(def, act("set_verification", { target: "Q2" }), env(def)), /text/i, "a choice question cannot be one");
});

test("Intelligent Mode: set_attention_check marks a question with the answers that pass, by code or by label", () => {
  const def = survey(); const q2 = def.questions[1];
  applyOptionAction(def, act("set_attention_check", { target: "Q2", kind: "instruction", expected: ["Blue"] }), env(def));
  assert.equal(q2.attentionCheck?.kind, "instruction"); assert.deepEqual(q2.attentionCheck?.expected.map(String), ["2"]);
  applyOptionAction(def, act("set_attention_check", { target: "Q2", on: false }), env(def));
  assert.equal(q2.attentionCheck, undefined);
  assert.throws(() => applyOptionAction(def, act("set_attention_check", { target: "Q2", expected: ["Purple"] }), env(def)), /Purple/);
});
