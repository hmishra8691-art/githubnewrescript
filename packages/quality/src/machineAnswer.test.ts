import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { machineAnswer, MACHINE_MIN_CHARS } from "./machineAnswer.js";
import { assessSurvey } from "./engine.js";
import { redTeamCorpus } from "./redTeam.js";
import type { QuestionTiming, ResponseTelemetry } from "./types.js";

/*
 * F5 (2026-12-02). The recorded automation (fixtures/recorded: headless Chromium driven nine ways, canned text) is
 * the only real evidence there is; no person has been recorded, so these hold what the module catches and misses on
 * machines, and that it stays quiet on the synthetic genuine respondents of the red-team corpus — which are the
 * author's simulation of people, not people.
 */
type Rec = { style: string; sessionId: string; answers: Record<string, unknown>; telemetry: ResponseTelemetry & { device?: { type: "desktop"; touch: boolean } } };
const rec = JSON.parse(readFileSync(fileURLToPath(new URL("../fixtures/recorded/automation-2026-11.json", import.meta.url)), "utf8")) as { responses: Rec[] };
const judgeAll = (withPeers: boolean) => {
  const by: Record<string, number[]> = {};
  for (const x of rec.responses) for (const q of ["oe", "oe2"]) {
    const text = x.answers[q];
    if (typeof text !== "string") continue;
    const peers = withPeers ? rec.responses.filter((y) => y !== x).map((y) => y.answers[q]).filter((s): s is string => typeof s === "string") : undefined;
    const t = x.telemetry;
    const v = machineAnswer({ text, timing: t.questions?.[q], keyboardMeasured: true, clipboardMeasured: true, device: t.device ?? null, peers });
    (by[x.style] ??= []).push(v.probability);
  }
  return by;
};
const atLeast = (ps: number[], p: number) => ps.filter((x) => x >= p).length;

test("the recorded machines, each open end judged with the other respondents' answers: what is caught and what is not", () => {
  const by = judgeAll(true);
  /* text typed faster than any person, or set without a key press */
  for (const s of ["playwright_fast", "playwright_stealth", "scripted_mouse", "agent_typed"]) assert.equal(atLeast(by[s], 0.9), by[s].length, s);
  assert.ok(atLeast(by.dom_script, 0.9) >= 10, `dom_script ${by.dom_script}`);
  assert.ok(atLeast(by.agent_slow_even, 0.9) >= 5, `agent_slow_even ${by.agent_slow_even}`);
  /* not caught, and said so: a paste is something people do too; an agent typing at a person's uneven pace has no timing sign */
  for (const s of ["agent_pasted", "agent_patient", "agent_careful"]) assert.equal(atLeast(by[s], 0.9), 0, s);
});

test("judged alone (no other respondents to compare with): timing still catches the scripted browsers; text set by script alone stays under 90%", () => {
  const by = judgeAll(false);
  for (const s of ["playwright_fast", "playwright_stealth", "scripted_mouse", "agent_typed"]) assert.equal(atLeast(by[s], 0.9), by[s].length, s);
  assert.ok(by.dom_script.every((p) => p >= 0.7 && p < 0.9), `no input alone is ${by.dom_script[0]} — desktop dictation also types without keys`);
});

test("the synthetic genuine respondents of the red-team corpus: the rule never fires", () => {
  const corpus = redTeamCorpus();
  const genuine = corpus.responses.filter((l) => l.label === "genuine").map((l) => l.response);
  const res = assessSurvey(corpus.def, genuine);
  const fired = genuine.filter((g) => (res.bySession.get(g.sessionId)?.flags ?? []).some((f) => f.ruleId === "openend.machine"));
  assert.equal(fired.length, 0, fired.map((g) => g.sessionId).join(", "));
});

const timing = (o: Partial<QuestionTiming>): QuestionTiming => ({ changes: 1, pastes: 0, pasteChars: 0, typedChars: 0, copies: 0, ...o });
const TEXT = "I chose it because the battery lasts all day and the price was fair for what you get.";

test("signs and their direction: a person's typing counts against; a touch device makes 'no key presses' weak; short text is not judged", () => {
  const human = machineAnswer({ text: TEXT, keyboardMeasured: true, clipboardMeasured: true, timing: timing({ typedChars: TEXT.length + 4, typing: { keys: TEXT.length + 4, gaps: TEXT.length, meanMs: 210, sdMs: 160, minMs: 60, pauses: 3, corrections: 4 } }) });
  assert.ok(human.probability < 0.05 && human.signs.some((s) => s.sign === "human_typing" && s.ratio < 1), JSON.stringify(human));
  const desktop = machineAnswer({ text: TEXT, keyboardMeasured: true, clipboardMeasured: true, timing: timing({}), device: { type: "desktop", touch: false } });
  const phone = machineAnswer({ text: TEXT, keyboardMeasured: true, clipboardMeasured: true, timing: timing({}), device: { type: "mobile", touch: true } });
  assert.ok(desktop.probability > phone.probability && phone.probability < 0.25, `${desktop.probability} vs ${phone.probability}`);
  const short = machineAnswer({ text: "too pricey", keyboardMeasured: true, clipboardMeasured: true, timing: timing({}) });
  assert.equal(short.signs.length, 0);
  assert.match(short.notJudged[0], new RegExp(`under ${MACHINE_MIN_CHARS} characters`));
  const unmeasured = machineAnswer({ text: TEXT, keyboardMeasured: false, clipboardMeasured: false, timing: timing({}) });
  assert.ok(unmeasured.notJudged.some((x) => /did not measure the keyboard/.test(x)) && !unmeasured.signs.some((s) => s.sign === "no_input"), "a keyboard nobody measured is not 'no key presses'");
});
