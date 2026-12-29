import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, variantRegistry, isSelectableVariant, responseModelOf } from "@rescript/schema";
import { dialSamplesOf, recordDial, dialSummary, dialColumns, withoutDialSamples, isDialQuestion, dialStepOf } from "./dialRating.js";
import { timelineReactionsOf } from "./clickAreas.js";
import { flattenVariables } from "./flatten.js";
import { questionVariables } from "./variables.js";
import { validateQuestion } from "./validate.js";
import { createQuestionFromVariant } from "./questionCreate.js";
import { variantForActionType } from "./surveyActions.js";
import { createResponseState } from "./index.js";
import { parseTree } from "./treeTest.js";

type Q = ReturnType<typeof createQuestionFromVariant>;
const defOf = (q: Q) => SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "S", version: "1.0" }, questions: [q], flow: [{ type: "page", id: "p", questionIds: [q.id] }, { type: "end", id: "e", status: "complete" }] });
const errors = (q: Q, value: unknown) => { const def = defOf(q); const state = createResponseState(def, { sessionId: "s-1234567890abcdef" }); return validateQuestion(def, def.questions[0], value, { def, state, loop: null } as never).map((e) => e.message); };
const rowOf = (q: Q, value: unknown) => { const def = defOf(q); const state = createResponseState(def, { sessionId: "s-1234567890abcdef" }); state.answers[q.id] = value as never; return flattenVariables(def, state); };
const columnsOf = (q: Q, row: Record<string, unknown>) => Object.keys(row).filter((k) => k === q.variableName || k.startsWith(`${q.variableName}_`)).sort();
const dialQ = (code = "V1") => { const q = createQuestionFromVariant(variantRegistry.get("media.video_timeline")!, { code, variableName: code }); q.id = code.toLowerCase(); q.settings = { ...q.settings, timelineMode: "dial" } as never; q.options = []; return q; };
const treeQ = () => { const q = createQuestionFromVariant(variantRegistry.get("experimental.tree_test")!, { code: "T1", variableName: "T1" }); q.id = "t1"; return q; };

test("a sample is recorded once per step and clip; watching a moment again replaces it", () => {
  let v: unknown[] = [];
  v = recordDial(v, 0.2, 50, 0, 1);
  v = recordDial(v, 1.4, 62, 0, 1);
  v = recordDial(v, 1.9, 70, 0, 1); // same second: replaced
  v = recordDial(v, 2.1, 70, 0, 1);
  v = recordDial(v, 0.4, 30, 1, 1); // another clip
  assert.deepEqual(v, [{ t: 0, d: 50 }, { t: 1, d: 70 }, { t: 2, d: 70 }, { t: 0, d: 30, v: 1 }]);
  assert.deepEqual(recordDial([], 3.2, 140, 0, 0.5), [{ t: 3, d: 100 }]);
  assert.deepEqual(recordDial([], 3.7, -4, 0, 0.5), [{ t: 3.5, d: 0 }]);
});

test("samples and reactions share a list and are read apart", () => {
  const v = [{ t: 4, code: "2" }, { t: 1, d: 55 }, { t: 0, d: 50 }, { t: 2, d: "x" }];
  assert.deepEqual(dialSamplesOf(v), [{ t: 0, d: 50, v: 0 }, { t: 1, d: 55, v: 0 }]);
  assert.deepEqual(dialSamplesOf(JSON.stringify(v)).length, 2);
  assert.deepEqual(timelineReactionsOf(v), [{ t: 4, code: "2" }]);
  assert.equal(withoutDialSamples(v).length, 1);
  assert.deepEqual(dialSamplesOf("not json"), []);
});

test("the summary: mean, range, and how often the dial changed within a clip", () => {
  const s = dialSummary(dialSamplesOf([{ t: 0, d: 50 }, { t: 1, d: 50 }, { t: 2, d: 80 }, { t: 3, d: 20 }, { t: 0, d: 90, v: 1 }]));
  assert.deepEqual(s, { n: 5, mean: 58, min: 20, max: 90, moves: 2, seconds: 5 });
  assert.deepEqual(dialSummary([]), { n: 0, mean: null, min: null, max: null, moves: 0, seconds: 0 });
});

test("a dial question writes the columns it declares, and counts no sample as a reaction", () => {
  const q = dialQ();
  assert.ok(isDialQuestion(q));
  assert.equal(dialStepOf(q), 1);
  const row = rowOf(q, [{ t: 0, d: 50 }, { t: 1, d: 60 }, { t: 2, d: 60 }]) as Record<string, unknown>;
  assert.equal(row.V1_N, 0);
  assert.equal(row.V1_DIAL_N, 3);
  assert.equal(row.V1_DIAL_MEAN, 56.7);
  assert.equal(row.V1_DIAL_MOVES, 1);
  assert.match(String(row.V1_JSON), /"d":60/);
  assert.deepEqual(columnsOf(q, row), questionVariables(q).map((x) => x.name).sort());
  assert.deepEqual(dialColumns(q, "V1", []), { V1_DIAL_N: 0, V1_DIAL_MEAN: "", V1_DIAL_MIN: "", V1_DIAL_MAX: "", V1_DIAL_MOVES: "" });
  /* a question that is not in dial mode has no dial columns */
  const plain = createQuestionFromVariant(variantRegistry.get("media.video_timeline")!, { code: "V2", variableName: "V2" });
  assert.ok(!questionVariables(plain).some((x) => x.name.includes("_DIAL_")));
  assert.doesNotThrow(() => defOf(q));
});

test("required: a dial question is answered by a recorded trace; the reaction limits do not count samples", () => {
  const q = dialQ(); q.required = true; q.settings = { ...q.settings, maxSelections: 2 } as never;
  assert.ok(errors(q, undefined).length > 0);
  assert.deepEqual(errors(q, [{ t: 0, d: 50 }, { t: 1, d: 51 }, { t: 2, d: 52 }]), []);
});

/* ------------------------------------------------------------ the tree test through the engine */

test("the tree test is in the library as a type of its own, and a new one parses", () => {
  const v = variantRegistry.get("experimental.tree_test")!;
  assert.ok(isSelectableVariant(v));
  assert.equal(v.baseType, "tree_test"); assert.equal(responseModelOf("tree_test"), "coordinates");
  for (const name of ["tree_test", "Tree Testing", "navigation test"]) assert.equal(variantForActionType(name), "experimental.tree_test", name);
  const q = treeQ();
  assert.equal(q.type, "tree_test");
  const t = parseTree((q.settings as { tree?: string }).tree);
  assert.ok(t.nodes.length >= 5);
  assert.ok((q.settings as { treeTargets?: string[] }).treeTargets!.every((id) => t.byId.has(id)), "the starting target is in the starting tree");
  assert.doesNotThrow(() => defOf(q));
});

test("required: a place chosen, or giving up; opening items is not an answer", () => {
  const q = treeQ(); q.required = true;
  const h = parseTree((q.settings as { tree?: string }).tree).hash;
  assert.match(errors(q, undefined)[0], /choose where you would look, or “I can't find it”/);
  assert.match(errors(q, { h, path: ["1", "1.1"], chosen: null })[0], /choose where you would look/);
  assert.deepEqual(errors(q, { h, path: ["2"], chosen: "2.2", t: 4 }), []);
  assert.deepEqual(errors(q, { h, path: [], chosen: null, gaveUp: true }), []);
  const strict = treeQ(); strict.required = true; strict.settings = { ...strict.settings, treeGiveUp: false } as never;
  assert.deepEqual(errors(strict, undefined), ["Please choose where you would look."]);
  assert.deepEqual(errors(treeQ(), undefined), [], "not required, not answered");
});

test("the dictionary and the data file agree on the tree test's columns", () => {
  const q = treeQ();
  const h = parseTree((q.settings as { tree?: string }).tree).hash;
  const row = rowOf(q, { h, path: ["1", "2", "2.2"], chosen: "2.2", t: 9.5 }) as Record<string, unknown>;
  assert.deepEqual(columnsOf(q, row), questionVariables(q).map((x) => x.name).sort());
  assert.equal(row.T1_OUTCOME, "indirect_success");
  assert.equal(row.T1_SUCCESS, 1); assert.equal(row.T1_DIRECT, 0); assert.equal(row.T1_FIRST_OK, 0);
  assert.equal(row.T1_CHOSEN, "Help > Returns"); assert.equal(row.T1_FIRST, "Shop");
  /* with no right destination marked there is no success column, in either place */
  const open = treeQ(); open.settings = { ...open.settings, treeTargets: [] } as never;
  const orow = rowOf(open, { h, path: ["2"], chosen: "2.2" }) as Record<string, unknown>;
  assert.deepEqual(columnsOf(open, orow), questionVariables(open).map((x) => x.name).sort());
  assert.ok(!("T1_SUCCESS" in orow));
});

/* ------------------------------------------------------------ Intelligent Mode: the same tree, built by action */
import { applySurveyActions, coerceSurveyActions } from "./surveyActions.js";

const emptyDef = () => SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "x" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });
const act1 = (def: SurveyDefinition, a: Record<string, unknown>) => { const c = coerceSurveyActions([a]); assert.deepEqual(c.rejected, []); return applySurveyActions(def, c.actions); };

test("an action builds a tree test from a nested list and destinations named by their path", () => {
  const r = act1(emptyDef(), { op: "create_question", type: "tree test", code: "T1", text: "Where would you send an item back?", settings: { tree: ["Shop", ["Clothing", "Shoes"], "Help", ["Returns", "Contact us"]], treeTargets: ["Help > Returns"], treeGiveUp: "Not sure" } });
  assert.ok(r.results[0].ok, JSON.stringify(r.results[0]));
  const q = r.def.questions[0];
  assert.equal(q.type, "tree_test");
  assert.deepEqual(q.settings, { ...q.settings, tree: "Shop\n  Clothing\n  Shoes\nHelp\n  Returns\n  Contact us", treeTargets: ["2.1"], treeGiveUp: "Not sure" });
  assert.match(r.results[0].description ?? "", /tree test/);
});

test("a tree longer than a short setting is kept whole (it used to be dropped and the starting tree kept)", () => {
  const long = Array.from({ length: 40 }, (_, i) => `Section ${i + 1}\n  Page ${i + 1}a\n  Page ${i + 1}b`).join("\n");
  assert.ok(long.length > 200);
  const r = act1(emptyDef(), { op: "create_question", type: "tree_test", code: "T1", text: "Where?", settings: { tree: long, treeTargets: ["Section 7 > Page 7b"] } });
  assert.equal(parseTree((r.def.questions[0].settings as { tree?: string }).tree).nodes.length, 120);
  assert.deepEqual((r.def.questions[0].settings as { treeTargets?: string[] }).treeTargets, ["7.2"]);
  /* the same reader lets a highlighter's passage through */
  const passage = "Our new oat bar is baked fresh every morning. ".repeat(12);
  const h = act1(emptyDef(), { op: "create_question", type: "text.highlighter", code: "H1", text: "Mark", settings: { passage } });
  assert.equal((h.def.questions[0].settings as { passage?: string }).passage, passage);
});

test("editing the tree by action keeps the ticked destinations on their places; an unknown place is refused by name", () => {
  const made = act1(emptyDef(), { op: "create_question", type: "tree_test", code: "T1", text: "Where?", settings: { tree: "Shop\n  Shoes\nHelp\n  Returns", treeTargets: ["2.1"] } });
  const moved = act1(made.def, { op: "update_question", target: "T1", settings: { tree: "Offers\nShop\n  Shoes\nHelp\n  Returns\n  Contact" } });
  assert.deepEqual((moved.def.questions[0].settings as { treeTargets?: string[] }).treeTargets, ["3.1"]);
  assert.match(moved.results[0].description ?? "", /tree \(6 items\).*right destinations “Help > Returns”/);
  const bad = act1(made.def, { op: "update_question", target: "T1", settings: { treeTargets: ["Nowhere"] } });
  assert.equal(bad.results[0].ok, false);
  assert.match(String((bad.results[0] as { error?: string }).error), /“Nowhere” is not a place in the tree/);
  assert.deepEqual((bad.def.questions[0].settings as { treeTargets?: string[] }).treeTargets, ["2.1"], "a refused edit changes nothing");
  const off = act1(made.def, { op: "update_question", target: "T1", settings: { treeGiveUp: false } });
  assert.equal((off.def.questions[0].settings as { treeGiveUp?: unknown }).treeGiveUp, false);
});

test("the dial, the Q-sort rule and the open card sort are settable by action", () => {
  const v = act1(emptyDef(), { op: "create_question", type: "media.video_timeline", code: "V1", text: "Rate the ad", settings: { timelineMode: "dial", dialStepSeconds: 2, sliderLeftLabel: "Dull", sliderRightLabel: "Gripping" } });
  assert.ok(v.results[0].ok, JSON.stringify(v.results[0]));
  assert.ok(isDialQuestion(v.def.questions[0])); assert.equal(dialStepOf(v.def.questions[0]), 2);
  const b = act1(emptyDef(), { op: "create_question", type: "dragdrop.buckets", code: "B1", text: "Sort", rows: ["One", "Two", "Three"], options: ["Disagree", "Neutral", "Agree"], settings: { bucketExact: true } });
  assert.ok(b.results[0].ok, JSON.stringify(b.results[0]));
  assert.equal((b.def.questions[0].settings as { bucketExact?: boolean }).bucketExact, true);
  const c = act1(emptyDef(), { op: "create_question", type: "card.sortable", code: "C1", text: "Sort", rows: ["Apples", "Kale"], options: ["Fruit", "Veg"], settings: { sortMode: "open" } });
  assert.ok(c.results[0].ok, JSON.stringify(c.results[0]));
});
