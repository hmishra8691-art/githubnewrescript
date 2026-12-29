import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, variantRegistry, isSelectableVariant, pickerTypesOf, responseModelOf } from "@rescript/schema";
import { createQuestionFromVariant } from "./questionCreate.js";
import { questionVariables } from "./variables.js";
import { flattenVariables } from "./flatten.js";
import { validateQuestion } from "./validate.js";
import { passageTokens } from "./textHighlight.js";
import { variantForActionType } from "./surveyActions.js";
import { createResponseState } from "./index.js";

/**
 * THE TEXT HIGHLIGHTER THROUGH THE ENGINE: offered in the library, created like any type, validated, declared in
 * the variable dictionary, and written to the data file — and the dictionary and the file agree on the columns.
 */
const v = variantRegistry.get("text.highlighter")!;
const make = (patch: Record<string, unknown> = {}) => {
  const q = createQuestionFromVariant(v, { code: "T1", variableName: "T1" });
  q.id = "t1";
  q.settings = { ...q.settings, passage: "Our new oat bar is baked fresh every morning. It has 40% less sugar! Would you try it?", ...(patch.settings as object ?? {}) } as never;
  return Object.assign(q, { ...patch, settings: q.settings });
};
const defOf = (q: ReturnType<typeof make>) => SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "S", version: "1.0" }, questions: [q], flow: [{ type: "page", id: "p", questionIds: [q.id] }, { type: "end", id: "e", status: "complete" }] });
const errors = (q: ReturnType<typeof make>, value: unknown) => { const def = defOf(q); const state = createResponseState(def, { sessionId: "s-1234567890abcdef" }); return validateQuestion(def, def.questions[0], value, { def, state, loop: null } as never).map((e) => e.message); };

test("it is in the library, under Text / Open End, as a type of its own", () => {
  assert.ok(isSelectableVariant(v));
  assert.equal(v.baseType, "text_highlight"); assert.equal(v.responseModel, "coordinates"); assert.equal(responseModelOf("text_highlight"), "coordinates");
  assert.ok(pickerTypesOf("text").types.some((t) => t.type.id === "text.highlighter"));
  for (const name of ["text_highlight", "highlighter", "Text Tagging", "text annotation"]) assert.equal(variantForActionType(name), "text.highlighter", name);
});

test("a new one arrives with a passage, Like and Dislike, and parses", () => {
  const q = createQuestionFromVariant(v, 1);
  assert.equal(q.type, "text_highlight");
  assert.ok(passageTokens(q).tokens.length > 10);
  assert.deepEqual(q.options.map((o) => o.code), ["like", "dislike"]);
  assert.doesNotThrow(() => defOf(make()));
});

test("required: something marked, or “nothing stands out”; a hash with no marks is not an answer", () => {
  const q = make({ required: true });
  const h = passageTokens(q).hash;
  assert.match(errors(q, undefined)[0], /highlight at least one part of the text, or choose “Nothing stands out”/);
  assert.match(errors(q, { h, marks: [] })[0], /highlight at least one part/);
  assert.deepEqual(errors(q, { h, marks: [], none: true }), []);
  assert.deepEqual(errors(q, { h, marks: [{ s: 2, e: 3, tag: "like" }] }), []);
  assert.match(errors(make({ required: true, settings: { highlightNone: false } }), undefined)[0], /^Please highlight at least one part of the text\.$/);
  assert.deepEqual(errors(make(), undefined), [], "not required, not answered");
});

test("minimum, maximum and required comments are checked on the marks", () => {
  const q = make({ settings: { minSelections: 2, maxSelections: 3, highlightNotes: "required" } });
  const h = passageTokens(q).hash;
  const m = (s: number, note?: string) => ({ s, e: s, tag: "like", ...(note ? { note } : {}) });
  assert.deepEqual(errors(q, { h, marks: [m(1, "a")] }), ["Please highlight at least 2 parts of the text."]);
  assert.deepEqual(errors(q, { h, marks: [m(1, "a"), m(3, "b"), m(5, "c"), m(7, "d")] }), ["Please highlight at most 3 parts of the text."]);
  assert.deepEqual(errors(q, { h, marks: [m(1, "a"), m(3)] }), ["Please add a comment to each part you highlighted."]);
  assert.deepEqual(errors(q, { h, marks: [m(1, "a"), m(3, "b")] }), []);
  assert.deepEqual(errors(q, { h, marks: [], none: true }), [], "“nothing stands out” is not short of a minimum");
});

test("the variable dictionary and the data file name the same columns", () => {
  const q = make({ options: [{ code: "like", label: "Like", flags: [] }, { code: "dislike", label: "Dislike", flags: [] }, { code: "unclear", label: "Unclear", flags: [] }] });
  const def = defOf(q);
  const declared = questionVariables(def.questions[0]).map((x) => x.name);
  assert.deepEqual(declared, ["T1_N", "T1_WORDS", "T1_TEXT", "T1_NOTES", "T1_JSON", "T1_STALE", "T1_like_N", "T1_dislike_N", "T1_unclear_N", "T1_S1", "T1_S2", "T1_S3"]);
  const h = passageTokens(q).hash;
  const state = createResponseState(def, { sessionId: "s-1234567890abcdef" });
  state.answers = { t1: { h, marks: [{ s: 2, e: 3, tag: "like", note: "crunchy" }, { s: 10, e: 13, tag: "dislike" }] } };
  const flat = flattenVariables(def, state);
  for (const name of declared) assert.ok(name in flat, `${name} is declared but not written`);
  assert.equal(flat.T1_TEXT, "oat bar | has 40% less sugar");
  assert.equal(flat.T1_like_N, 1); assert.equal(flat.T1_S1, 1); assert.equal(flat.T1_S3, 0);
  const written = Object.keys(flat).filter((k) => k.startsWith("T1_"));
  for (const name of written) assert.ok(declared.includes(name), `${name} is written but not declared`);
});

test("an unanswered highlighter writes no columns", () => {
  const def = defOf(make());
  const state = createResponseState(def, { sessionId: "s-1234567890abcdef" });
  assert.deepEqual(Object.keys(flattenVariables(def, state)).filter((k) => k.startsWith("T1_")), []);
});
