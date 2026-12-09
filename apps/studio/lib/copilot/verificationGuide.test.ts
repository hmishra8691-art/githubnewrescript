import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { applySurveyActions, coerceSurveyActions, verificationOf } from "@rescript/engine";
import { COPILOT_VERIFICATION_GUIDE, verificationIntent } from "./verificationGuide.ts";
import { copilotUserPrompt } from "./prompt.ts";
import { COPILOT_STABLE_GUIDES, copilotCall } from "../aiPromptCache.ts";

/* 2026-12-10: the respondent-verification guide — sent for bot / captcha / fraud / attention-check requests, cached, examples apply */
const lines = (g: string) => g.split("\n").filter((l) => l.startsWith('{"op":')).map((l) => JSON.parse(l));
const def = () => SurveyDefinition.parse({
  meta: { id: "g", code: "G", title: "Study" },
  questions: [
    { id: "q_v", code: "VERIFY", variableName: "VERIFY", type: "open_text", text: "A quick check" },
    { id: "q_a", code: "AC1", variableName: "AC1", type: "single_select", text: "Please select “Often”.", options: [{ code: 1, label: "Never" }, { code: 2, label: "Sometimes" }, { code: 3, label: "Often" }] },
  ],
  flow: [{ type: "block", id: "b", title: "B", children: [{ type: "page", id: "p", questionIds: ["q_v", "q_a"] }] }, { type: "end", id: "e", status: "complete" }],
});

test("sent for verification requests, not otherwise; cached", () => {
  for (const m of ["add a captcha before the first question", "block bots", "we need human verification", "add an attention check to the grid", "end the survey for duplicate respondents", "screen out fraud", "add a trap question", "import the RelevantID checks"]) {
    assert.ok(verificationIntent(m), m);
    const p = copilotUserPrompt({ outline: "(survey)", surveyLanguage: "English", mode: "edit", message: m });
    const [system] = copilotCall(p);
    assert.ok(system.some((b) => b.includes(COPILOT_VERIFICATION_GUIDE)), `lifted into the cached prefix: ${m}`);
  }
  for (const m of ["Add a question about price", "make Q3 required", "add a 30 second timer to Q4", "verify the totals add up to 100"]) assert.ok(!verificationIntent(m), m);
  assert.ok(COPILOT_STABLE_GUIDES.includes(COPILOT_VERIFICATION_GUIDE));
  assert.ok(COPILOT_VERIFICATION_GUIDE.length < 3_000, `${COPILOT_VERIFICATION_GUIDE.length}`);
  for (const w of ["never promise reCAPTCHA", "never a script", "never ends the interview by itself", "not a third party's"]) assert.ok(COPILOT_VERIFICATION_GUIDE.includes(w), w);
});

test("the worked examples apply as written", () => {
  const ex = lines(COPILOT_VERIFICATION_GUIDE);
  assert.equal(ex.length, 4);
  const first = coerceSurveyActions(ex.slice(0, 3));
  assert.deepEqual(first.rejected, []);
  const r = applySurveyActions(def(), first.actions);
  assert.deepEqual(r.errors, []);
  assert.equal(r.def.deployment.access.botChallenge, true);
  assert.equal(r.def.deployment.access.allowRetake, false);
  const v = r.def.questions.find((q) => q.code === "VERIFY")!;
  assert.deepEqual(verificationOf(v), { kind: "typed", onFail: "block" });
  assert.equal(v.required, true, "a verification that holds the page is required");
  assert.deepEqual(r.def.questions.find((q) => q.code === "AC1")!.attentionCheck?.expected, [3]);
  assert.equal(r.def.questions.find((q) => q.code === "AC1")!.attentionCheck?.kind, "instruction");
  /* the last example takes it off again */
  const off = coerceSurveyActions(ex.slice(3));
  const r2 = applySurveyActions(r.def, off.actions);
  assert.deepEqual(r2.errors, []);
  assert.equal(verificationOf(r2.def.questions.find((q) => q.code === "VERIFY")!), null);
});

test("refusals say what to give", () => {
  const bad = coerceSurveyActions([{ op: "set_attention_check", target: "AC1" }, { op: "set_verification", target: "VERIFY", kind: "puzzle" }, { op: "set_verification" }]);
  assert.equal(bad.actions.length, 0);
  assert.match(bad.rejected.map((x) => x.reason).join(" | "), /needs expected.*kind must be typed \| count.*needs target/);
  const wrong = applySurveyActions(def(), coerceSurveyActions([{ op: "set_verification", target: "AC1" }, { op: "set_attention_check", target: "AC1", expected: [9] }]).actions);
  assert.match(wrong.errors.join(" | "), /a verification question is an open-text question/);
  assert.match(wrong.errors.join(" | "), /has no option with the code or label “9”/);
});
