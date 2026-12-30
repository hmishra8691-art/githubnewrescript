import { test } from "node:test";
import assert from "node:assert/strict";
import { journeyAnswerOf, journeyProblems, journeySummary, journeyColumns, journeyScoreLabel, lintJourneyMap, journeyHalf } from "./journeyMap.js";

const rows = [["aware", "Finding out"], ["buy", "Buying"], ["deliver", "Delivery"], ["use", "First use"]].map(([code, label]) => ({ code, label }));
const options = [{ code: "web", label: "Website" }, { code: "app", label: "App" }, { code: "phone", label: "Phone" }];
const q = (settings: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ code: "J1", required: true, settings, rows, options, ...extra } as never);
const FULL = { aware: { s: 1, tp: ["web"] }, buy: { s: 2, tp: ["web", "app"] }, deliver: { s: -2, tp: ["phone"], note: "It came a week late." }, use: { s: 0 } };

test("an answer is cleaned against the question: unknown stages, scores off the scale and unknown touchpoints go", () => {
  assert.deepEqual(journeyAnswerOf(q(), { ...FULL, ghost: { s: 1 }, buy: { s: 9, tp: ["web", "fax"] }, use: { s: "0", note: "   " } }), { aware: { s: 1, tp: ["web"] }, buy: { tp: ["web"] }, deliver: FULL.deliver, use: { s: 0 } });
  assert.deepEqual(journeyAnswerOf(q(), JSON.stringify(FULL)), FULL, "a data file's JSON reads the same");
  assert.deepEqual(journeyAnswerOf(q(), { deliver: { na: true, s: -2, note: "x" } }), { deliver: { na: true } }, "a stage not gone through carries nothing else");
  assert.deepEqual(journeyAnswerOf(q({ journeyScale: 7 }), { aware: { s: 3 } }), { aware: { s: 3 } });
  assert.deepEqual(journeyAnswerOf(q(), { aware: { s: 3 } }), {}, "+3 is off a five-point scale");
  assert.deepEqual(journeyAnswerOf(q(), "nonsense"), {}); assert.deepEqual(journeyAnswerOf(q(), [1]), {});
  assert.equal(journeyHalf(q()), 2); assert.equal(journeyHalf(q({ journeyScale: 7 })), 3);
});

test("the words for a score", () => {
  assert.deepEqual([-2, -1, 0, 1, 2].map((s) => journeyScoreLabel(s)), ["Very negative", "Somewhat negative", "Neutral", "Somewhat positive", "Very positive"]);
  assert.equal(journeyScoreLabel(-3, 3), "Extremely negative"); assert.equal(journeyScoreLabel(1, 3), "Slightly positive");
});

test("required: every stage scored or marked as not gone through; a low stage can ask what went wrong", () => {
  assert.deepEqual(journeyProblems(q(), FULL), []);
  assert.deepEqual(journeyProblems(q(), undefined), ["Please say how each stage felt."]);
  assert.deepEqual(journeyProblems(q(), { aware: { s: 1 }, buy: { s: 1 }, deliver: { s: 1 } }), ["Please say how “First use” felt. If you did not go through one, tick “I didn’t go through this stage”."]);
  assert.deepEqual(journeyProblems(q({ journeySkip: false }), { aware: { s: 1 }, buy: { s: 1 } }), ["Please say how these stages felt: “Delivery”, “First use”."]);
  assert.deepEqual(journeyProblems(q(), { aware: { s: 1 }, buy: { na: true }, deliver: { s: 0 }, use: { na: true } }), []);
  assert.deepEqual(journeyProblems(q(), Object.fromEntries(rows.map((r) => [r.code, { na: true }]))), ["Please score at least one stage you went through."]);
  assert.deepEqual(journeyProblems(q({ journeyNotes: "low" }), { ...FULL, aware: { s: -1 } }), ["Please say what went wrong at “Finding out”."]);
  assert.deepEqual(journeyProblems(q({ journeyNotes: "low" }), FULL), [], "the low stage has its note; the others need none");
  assert.deepEqual(journeyProblems(q({ journeyNotes: "required" }), FULL), ["Please add a few words about “Finding out”, “Buying”, “First use”."]);
  assert.deepEqual(journeyProblems(q({}, { required: false }), undefined), [], "not required, not answered");
  assert.deepEqual(journeyProblems(q({ journeyNotes: "low" }, { required: false }), { deliver: { s: -1 } }), ["Please say what went wrong at “Delivery”."], "an optional question still asks for the note it was set to need");
});

test("the respondent's journey in a line: mean, lowest and highest stage", () => {
  assert.deepEqual(journeySummary(q(), FULL), { scored: 4, mean: 0.25, low: "deliver", high: "buy", lowScore: -2, highScore: 2 });
  assert.deepEqual(journeySummary(q(), { aware: { s: 1 }, buy: { s: 1 }, deliver: { na: true } }), { scored: 2, mean: 1, low: "aware", high: "aware", lowScore: 1, highScore: 1 }, "on a tie, the first stage");
  assert.equal(journeySummary(q(), {}).mean, null);
});

test("the data file: a score, a not-applicable flag, a flag per touchpoint and the note per stage; then the summary", () => {
  const c = journeyColumns(q(), "J1", { ...FULL, use: { na: true } });
  assert.deepEqual(Object.keys(c).slice(0, 6), ["J1_aware", "J1_aware_NA", "J1_aware_TP_web", "J1_aware_TP_app", "J1_aware_TP_phone", "J1_aware_NOTE"]);
  assert.deepEqual([c.J1_buy, c.J1_buy_NA, c.J1_buy_TP_web, c.J1_buy_TP_app, c.J1_buy_TP_phone, c.J1_buy_NOTE], [2, 0, 1, 1, 0, ""]);
  assert.deepEqual([c.J1_deliver, c.J1_deliver_NOTE], [-2, "It came a week late."]);
  assert.deepEqual([c.J1_use, c.J1_use_NA, c.J1_use_TP_web], ["", 1, ""], "a stage not gone through has no score and no touchpoints");
  assert.deepEqual([c.J1_MEAN, c.J1_LOW, c.J1_HIGH], [0.33, "deliver", "buy"]);
  /* a stage never reached is blank, not 0 */
  assert.deepEqual([journeyColumns(q(), "J1", { aware: { s: 1 } }).J1_buy, journeyColumns(q(), "J1", { aware: { s: 1 } }).J1_buy_NA], ["", ""]);
  /* without notes, skipping or touchpoints those columns do not exist */
  assert.deepEqual(Object.keys(journeyColumns(q({ journeyNotes: "off", journeySkip: false }, { options: [] }), "J1", FULL)), ["J1_aware", "J1_buy", "J1_deliver", "J1_use", "J1_MEAN", "J1_LOW", "J1_HIGH"]);
});

test("set-up: at least two stages, not more than twelve, plain codes", () => {
  assert.deepEqual(lintJourneyMap(q()), []);
  assert.match(lintJourneyMap(q({}, { rows: [rows[0]] }))[0], /at least two stages/);
  assert.match(lintJourneyMap(q({}, { rows: Array.from({ length: 13 }, (_, i) => ({ code: `s${i}`, label: `S${i}` })) }))[0], /13 stages is more than fits/);
  assert.match(lintJourneyMap(q({}, { rows: [{ code: "a b", label: "A" }, rows[1]] }))[0], /letters, digits and _/);
});
