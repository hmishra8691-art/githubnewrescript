import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { TASK_UI_STRINGS, taskText, journeyScoreText } from "./taskWords.js";
import { UI_STRINGS, translatableElements, uiStringsFor, uiText } from "./localization.js";
import { journeyScoreLabel } from "./journeyMap.js";
import { validateQuestion } from "./validate.js";
import { createResponseState } from "./index.js";

/* December 2026: the respondent-facing words of the tree test, journey map, prototype test, website task and recorder are interface strings */

const Q = {
  tree: { id: "t", code: "T", variableName: "T", type: "tree_test", variant: "experimental.tree_test", text: "Where?", required: true, settings: { tree: "Shop\n  Shoes\nHelp\n  Returns", treeTargets: ["2.1"] } },
  journey: { id: "j", code: "J", variableName: "J", type: "journey_map", variant: "experimental.journey_map", text: "Your order", required: true, settings: { journeyNotes: "low" }, rows: [{ code: "a", label: "Buying" }, { code: "b", label: "Delivery" }] },
  proto: { id: "p", code: "P", variableName: "P", type: "prototype_test", variant: "experimental.prototype_test", text: "Order", required: true, settings: { protoGoals: ["b"], screens: [{ code: "a", name: "A", imageUrl: "https://x.test/a.png", links: [{ x: 1, y: 1, w: 9, h: 9, to: "b" }] }, { code: "b", name: "B", imageUrl: "https://x.test/b.png", links: [] }] } },
  site: { id: "w", code: "W", variableName: "W", type: "site_task", variant: "experimental.site_task", text: "Find it", required: true, settings: { siteUrl: "https://www.example.org/" } },
  rec: { id: "r", code: "R", variableName: "R", type: "upload", variant: "media.screen_recording", text: "Show us", settings: { recordSource: "screen" } },
  plain: { id: "s", code: "S1", variableName: "S1", type: "single_select", text: "Pick", options: [{ code: 1, label: "Yes" }] },
} as const;
const survey = (keys: (keyof typeof Q)[], translations: Record<string, string> = {}) => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Study", version: "1.0" },
  questions: keys.map((k) => Q[k]),
  flow: [{ type: "page", id: "pg", questionIds: keys.map((k) => Q[k].id) }, { type: "end", id: "e", status: "complete" }],
  localization: { sourceLanguage: "en", languages: [{ code: "hi", status: "live" }], translations: { hi: Object.fromEntries(Object.entries(translations).map(([k, text]) => [`ui:${k}`, { text, status: "approved" }])) } },
});
const uiKeys = (def: SurveyDefinition) => translatableElements(def).filter((e) => e.key.startsWith("ui:")).map((e) => e.key.slice(3));
const errorsIn = (def: SurveyDefinition, qid: string, value: unknown, lang?: string) => {
  const state = createResponseState(def, { sessionId: "s-1234567890abcdef" });
  return validateQuestion(def, def.questions.find((q) => q.id === qid)!, value, { def, state, loop: null, ui: lang ? uiStringsFor(def, lang) : undefined } as never).map((e) => e.message);
};

test("every task word has one id, an English text and a hint, and is an interface string", () => {
  assert.equal(new Set(TASK_UI_STRINGS.map((w) => w.id)).size, TASK_UI_STRINGS.length);
  const known = new Map(UI_STRINGS.map((u) => [u.id, u.en]));
  assert.equal(new Set(UI_STRINGS.map((u) => u.id)).size, UI_STRINGS.length, "an interface string id is used twice");
  for (const w of TASK_UI_STRINGS) { assert.equal(known.get(w.id), w.en, w.id); assert.ok(w.en.trim() && w.hint.length > 10, w.id); assert.match(w.id, new RegExp(`^${w.for === "proto" ? "proto" : w.for}_`), w.id); }
  /* the parameters a text names are the ones the code fills */
  assert.equal(taskText(undefined, "journey_status_n", { n: 2, total: 5 }), "2 of 5 stages scored.");
  assert.equal(uiText(undefined, "tree_status_open", { place: "Help > Returns" }), "Open: Help > Returns");
});

test("a type's words are listed for translation only in a survey that has the type", () => {
  const none = uiKeys(survey(["plain"]));
  assert.ok(none.includes("required"));
  assert.deepEqual(none.filter((k) => TASK_UI_STRINGS.some((w) => w.id === k)), [], "a plain survey is not asked to translate task words");
  const tree = uiKeys(survey(["plain", "tree"]));
  assert.ok(tree.includes("tree_here") && tree.includes("tree_required_or"));
  assert.ok(!tree.includes("journey_skip") && !tree.includes("rec_start") && !tree.includes("site_done") && !tree.includes("proto_done"));
  for (const [k, id] of [["journey", "journey_skip"], ["proto", "proto_done"], ["site", "site_done"], ["rec", "rec_choose_share"]] as const) {
    const keys = uiKeys(survey(["plain", k]));
    assert.ok(keys.includes(id), `${k}: ${id}`);
    assert.equal(keys.filter((x) => TASK_UI_STRINGS.some((w) => w.id === x)).length, TASK_UI_STRINGS.filter((w) => w.for === k).length, `${k}: exactly its own words`);
  }
  /* a camera recording is a recorded answer too */
  assert.ok(uiKeys(SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "x", version: "1" }, questions: [{ id: "v", code: "V", variableName: "V", type: "upload", variant: "media.video_recording", text: "Tell us" }], flow: [{ type: "page", id: "p", questionIds: ["v"] }, { type: "end", id: "e", status: "complete" }] })).includes("rec_camera_on"));
});

test("a translated word reaches the respondent's catalogue; an untranslated one stays English", () => {
  const def = survey(["tree", "journey"], { tree_here: "मुझे यह यहाँ मिलेगा", journey_skip: "मैं इस चरण से नहीं गुज़रा" });
  const hi = uiStringsFor(def, "hi");
  assert.equal(uiText(hi, "tree_here"), "मुझे यह यहाँ मिलेगा");
  assert.equal(uiText(hi, "tree_chosen"), "✓ Your answer");
  assert.equal(uiText(uiStringsFor(def, "en"), "tree_here"), "I’d find it here");
});

test("validation messages of the task types are said in the respondent's language, with the researcher's own names kept", () => {
  const def = survey(["tree", "journey", "proto", "site"], {
    tree_required_or: "कृपया चुनें कि आप कहाँ देखेंगे, या “{giveUp}”।", journey_required_one: "कृपया बताएँ कि “{stage}” कैसा लगा।", journey_or_skip: "अगर आप किसी चरण से नहीं गुज़रे, तो “{skip}” चुनें।", journey_skip: "मैं इस चरण से नहीं गुज़रा",
    proto_required_or: "कृपया डिज़ाइन में काम आज़माएँ — या “{giveUp}” चुनें।", site_open_before_done: "कृपया पहले वेबसाइट खोलें।", journey_note_missing_low: "कृपया बताएँ कि {stages} पर क्या गड़बड़ हुई।",
  });
  assert.deepEqual(errorsIn(def, "t", undefined, "hi"), ["कृपया चुनें कि आप कहाँ देखेंगे, या “I can't find it”।"]);
  assert.deepEqual(errorsIn(def, "j", { a: { s: 1 } }, "hi"), ["कृपया बताएँ कि “Delivery” कैसा लगा। अगर आप किसी चरण से नहीं गुज़रे, तो “मैं इस चरण से नहीं गुज़रा” चुनें।"]);
  assert.deepEqual(errorsIn(def, "j", { a: { s: -2 }, b: { s: 1 } }, "hi"), ["कृपया बताएँ कि “Buying” पर क्या गड़बड़ हुई।"]);
  assert.deepEqual(errorsIn(def, "p", undefined, "hi"), ["कृपया डिज़ाइन में काम आज़माएँ — या “I can't do this” चुनें।"]);
  assert.deepEqual(errorsIn(def, "w", { opened: 0, away: 0, outcome: "done" }, "hi"), ["कृपया पहले वेबसाइट खोलें।"]);
  /* no catalogue at all (a preview, an old caller): English, as before */
  assert.deepEqual(errorsIn(def, "t", undefined), ["Please choose where you would look, or “I can't find it”."]);
  assert.deepEqual(errorsIn(def, "w", undefined), ["Please try the task, then say whether you finished it — or choose “I couldn't do it”."]);
  assert.deepEqual(errorsIn(def, "p", undefined), ["Please try the task in the design — or choose “I can't do this”."]);
});

test("the score names shown to a respondent are the ones the data file uses, in English, and each is its own string", () => {
  for (const half of [2, 3]) for (let s = -half; s <= half; s++) assert.equal(journeyScoreText(undefined, s, half), journeyScoreLabel(s, half), `${s} of ±${half}`);
  assert.equal(journeyScoreText({ journey_5_neg2: "बहुत नकारात्मक" }, -2, 2), "बहुत नकारात्मक");
  assert.equal(journeyScoreText({ journey_5_neg2: "बहुत नकारात्मक" }, -2, 3), "Quite negative", "the 7-point scale has its own words");
});
