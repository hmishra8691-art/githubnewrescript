import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { applySurveyActions, coerceSurveyActions } from "./surveyActions.js";
import { validateQuestion } from "./validate.js";
import { questionVariables } from "./variables.js";
import { flattenVariables } from "./flatten.js";
import { createResponseState } from "./index.js";
import { prototypeOf, protoResult } from "./prototypeTest.js";
import { translatableElements, localizeDefinition } from "./localization.js";
import { isVideoRecording, isScreenRecording } from "./videoRecording.js";
import { hasInteractionQuestions } from "./clickAreas.js";

/* December 2026 audit, P3: the journey map, the prototype test, the website task and the screen recording through the real paths */

const base = () => SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "x" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });
const act = (raw: unknown[]) => {
  const c = coerceSurveyActions(raw); assert.equal(c.rejected.length, 0, JSON.stringify(c.rejected));
  const r = applySurveyActions(base(), c.actions); assert.ok(r.results.every((x) => x.ok), JSON.stringify(r.results)); return r.def;
};
const errorsOf = (def: SurveyDefinition, value: unknown) => { const state = createResponseState(def, { sessionId: "s-1234567890abcdef" }); return validateQuestion(def, def.questions[0], value, { def, state, loop: null } as never).map((e) => e.message); };
const SCREENS = [
  { code: "home", name: "Home", imageUrl: "https://cdn.test/home.png", links: [{ x: 10, y: 10, w: 30, h: 10, to: "basket" }, { x: 60, y: 10, w: 20, h: 10, to: "help" }] },
  { code: "basket", name: "Basket", imageUrl: "https://cdn.test/basket.png", links: [{ x: 50, y: 80, w: 40, h: 12, to: "paid" }] },
  { code: "help", name: "Help", imageUrl: "https://cdn.test/help.png", links: [{ x: 0, y: 0, w: 15, h: 8, to: "home" }] },
  { code: "paid", name: "Order placed", imageUrl: "https://cdn.test/paid.png", links: [] },
];
const flattenAnswer = (def: SurveyDefinition, value: unknown): Record<string, unknown> => {
  const s = createResponseState(def, { seed: 1 }); s.answers[def.questions[0].id] = value as never;
  const name = def.questions[0].variableName;
  return Object.fromEntries(Object.entries(flattenVariables(def, s) as Record<string, unknown>).filter(([k]) => k === name || k.startsWith(`${name}_`)));
};
/** every column an answer writes is declared in the dictionary, and nothing else is written */
const columnsMatch = (def: SurveyDefinition, value: unknown) => {
  const q = def.questions[0];
  const declared = new Set(questionVariables(q).map((v) => v.name));
  const written = Object.keys(flattenAnswer(def, value));
  for (const k of written) assert.ok(declared.has(k), `${k} is written but not in the dictionary`);
  return written;
};

test("prototype test: Intelligent Mode can build one, screens and links included; an unfinished attempt is not an answer", () => {
  const def = act([{ op: "create_question", type: "prototype_test", code: "P1", text: "Place an order", required: true, settings: { screens: SCREENS, protoGoals: ["paid"] } }]);
  const q = def.questions[0], p = prototypeOf(q);
  assert.equal(q.type, "prototype_test"); assert.equal(q.variant, "experimental.prototype_test");
  assert.deepEqual([p.screens.length, p.start, p.goals, p.byCode.get("home")!.links.length], [4, "home", ["paid"], 2]);
  assert.match(errorsOf(def, undefined)[0], /try the task in the design/);
  assert.match(errorsOf(def, { h: p.hash, path: ["home", "basket"], clicks: [{ s: "home", x: 20, y: 15, to: "basket" }] })[0], /try the task/, "mid-task is not an answer");
  const done = { h: p.hash, path: ["home", "basket", "paid"], clicks: [{ s: "home", x: 20, y: 15, to: "basket" }, { s: "basket", x: 70, y: 85, to: "paid" }], done: true, t: 9.2 };
  assert.deepEqual(errorsOf(def, done), []);
  assert.equal(protoResult(q, done).outcome, "direct_success");
  assert.ok(columnsMatch(def, done).includes("P1_MISSES"));
  assert.deepEqual(errorsOf(def, { h: p.hash, path: ["home"], clicks: [], gaveUp: true, t: 3 }), [], "giving up is an answer");
  assert.equal(hasInteractionQuestions(def), true, "its clicks go in the interactions file");
});

test("a setting that is not a prototype's is refused by name, and a link to a missing screen is dropped by the cleaning", () => {
  const c = coerceSurveyActions([{ op: "create_question", type: "prototype_test", code: "P1", text: "x", settings: { screens: SCREENS, tree: "A\n  B" } }]);
  const r = applySurveyActions(base(), c.actions);
  assert.equal(r.results[0].ok, false); assert.match(String(r.results[0].error), /no setting tree/);
  const def = act([{ op: "create_question", type: "prototype_test", code: "P1", text: "x", settings: { screens: [{ ...SCREENS[0], links: [{ x: 1, y: 1, w: 5, h: 5, to: "nowhere" }] }, SCREENS[3]] } }]);
  assert.equal(prototypeOf(def.questions[0]).byCode.get("home")!.links.length, 0);
});

test("website task: finished needs the site opened, and the address when it is asked for", () => {
  const def = act([{ op: "create_question", type: "website_task", code: "W1", text: "Find the delivery price", required: true, settings: { siteUrl: "https://www.example.org/", siteAskUrl: true, siteSuccess: "/delivery" } }]);
  assert.equal(def.questions[0].type, "site_task");
  assert.match(errorsOf(def, undefined)[0], /say whether you finished/);
  assert.match(errorsOf(def, { opened: 0, away: 0, outcome: "done" })[0], /open the website/);
  assert.match(errorsOf(def, { opened: 1, away: 30, outcome: "done" })[0], /paste the address/);
  const ok = { opened: 1, away: 30, outcome: "done", url: "https://www.example.org/help/Delivery", t: 44 };
  assert.deepEqual(errorsOf(def, ok), []);
  assert.deepEqual(errorsOf(def, { opened: 0, away: 0, outcome: "gave_up" }), []);
  const row = flattenAnswer(def, ok);
  assert.deepEqual([row.W1_DONE, row.W1_URL_OK, row.W1_AWAY_SECONDS], [1, 1, 30]);
  columnsMatch(def, ok);
});

test("journey map: stages are rows, touchpoints options; a negative stage needs its few words; the dictionary matches the file", () => {
  const def = act([{ op: "create_question", type: "journey_map", code: "J1", text: "Your last order", required: true,
    rows: ["Finding it", "Buying", "Delivery"], options: ["Website", "App"], settings: { journeyScale: 7 } }]);
  const q = def.questions[0];
  assert.equal(q.type, "journey_map"); assert.equal(q.rows!.length, 3); assert.equal(q.options.length, 2);
  const [a, b, c] = q.rows!.map((r) => String(r.code)), tp = String(q.options[0].code);
  assert.match(errorsOf(def, undefined)[0], /how each stage felt/);
  assert.match(errorsOf(def, { [a]: { s: 2 }, [b]: { s: -3 }, [c]: { na: true } })[0], /what went wrong at “Buying”/);
  const full = { [a]: { s: 2, tp: [tp] }, [b]: { s: -3, note: "The payment failed twice." }, [c]: { na: true } };
  assert.deepEqual(errorsOf(def, full), []);
  const row = flattenAnswer(def, full);
  assert.deepEqual([row[`J1_${a}`], row[`J1_${b}`], row[`J1_${c}_NA`], row[`J1_${a}_TP_${tp}`], row.J1_LOW, row.J1_MEAN], [2, -3, 1, 1, b, -0.5]);
  columnsMatch(def, full);
  assert.equal(questionVariables(q).find((v) => v.name === `J1_${a}`)!.valueCodes!.length, 7, "a 7-point scale has 7 codes");
});

test("the give-up wording of a task is a string to translate, and the translated prototype is the same prototype", () => {
  const def = SurveyDefinition.parse({
    meta: { id: "s", code: "S", title: "Study", version: "1.0" },
    questions: [{ id: "p1", code: "P1", variableName: "P1", type: "prototype_test", variant: "experimental.prototype_test", text: "Place an order", settings: { screens: SCREENS, protoGoals: ["paid"] } }],
    flow: [{ type: "page", id: "p", questionIds: ["p1"] }, { type: "end", id: "e", status: "complete" }],
    localization: { sourceLanguage: "en", languages: [{ code: "es", status: "live" }], translations: { es: { "q:p1:taskgiveup": { text: "No puedo hacerlo", status: "approved" } } } },
  });
  assert.ok(translatableElements(def).some((e) => e.key === "q:p1:taskgiveup" && e.source === "I can't do this"));
  const es = localizeDefinition(def, "es").questions[0];
  assert.equal((es.settings as { protoGiveUp?: string }).protoGiveUp, "No puedo hacerlo");
  assert.equal(prototypeOf(es).hash, prototypeOf(def.questions[0]).hash, "an answer given in Spanish is not set aside");
});

test("screen recording is a recorded answer with the screen as its picture", () => {
  const def = act([{ op: "create_question", type: "screen_recording", code: "R1", text: "Show us how you would do it" }]);
  const q = def.questions[0];
  assert.equal(q.variant, "media.screen_recording"); assert.equal(q.type, "upload");
  assert.deepEqual([isVideoRecording(q), isScreenRecording(q)], [true, true]);
  const cam = act([{ op: "create_question", type: "media.video_recording", code: "R2", text: "Tell us" }]).questions[0];
  assert.deepEqual([isVideoRecording(cam), isScreenRecording(cam)], [true, false]);
});
