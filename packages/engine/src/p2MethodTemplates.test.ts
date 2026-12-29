import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { applySurveyActions, coerceSurveyActions } from "./surveyActions.js";
import { runQualityCheck } from "./qualityCheck.js";
import { validateQuestion } from "./validate.js";
import { lintQSort, bucketCapacity } from "./bucketRules.js";
import { questionVariables } from "./variables.js";
import { createResponseState } from "./index.js";

/* December 2026 audit, P2: the Q-sort and the two projective templates, through the real action path */

const base = () => SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "x" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });
const coerce = (raw: unknown[]) => coerceSurveyActions(raw);
const act = (raw: unknown[]) => {
  const c = coerce(raw); assert.equal(c.rejected.length, 0, JSON.stringify(c.rejected));
  const r = applySurveyActions(base(), c.actions); assert.ok(r.results.every((x) => x.ok), JSON.stringify(r.results)); return r;
};
const errorsOf = (def: SurveyDefinition, value: unknown) => { const state = createResponseState(def, { sessionId: "s-1234567890abcdef" }); return validateQuestion(def, def.questions[0], value, { def, state, loop: null } as never).map((e) => e.message); };
const S = Array.from({ length: 16 }, (_, i) => `Statement ${i + 1}`);

test("q_sort: piles scored −k…+k with a forced distribution that holds every statement, and it cannot be finished short", () => {
  const r = act([{ op: "add_method_template", template: "q_sort", product: "working from home", statements: S, lowLabel: "Least like me", highLabel: "Most like me" }]);
  const q = r.def.questions[0];
  assert.equal(q.variableName, "QSORT"); assert.equal(q.variant, "dragdrop.buckets"); assert.equal(q.type, "matrix_single");
  assert.equal(q.rows!.length, 16);
  assert.deepEqual(q.options.map((o) => o.code), [-3, -2, -1, 0, 1, 2, 3]);
  assert.equal(q.options[0].label, "−3 Least like me"); assert.equal(q.options[6].label, "+3 Most like me");
  assert.deepEqual(q.options.map((o) => bucketCapacity(q.settings, o)), [1, 2, 3, 4, 3, 2, 1]);
  assert.deepEqual(lintQSort(q), []);
  /* a full, exact sort passes; one statement in the wrong pile does not */
  const piles = [-3, -2, -2, -1, -1, -1, 0, 0, 0, 0, 1, 1, 1, 2, 2, 3];
  const full = Object.fromEntries(q.rows!.map((row, i) => [String(row.code), piles[i]]));
  assert.deepEqual(errorsOf(r.def, full), []);
  const short = { ...full }; delete short.s16;
  assert.ok(errorsOf(r.def, short).some((m) => /needs exactly 1 item — it has 0/.test(m)), JSON.stringify(errorsOf(r.def, short)));
  const t = r.def.research!.analysisPlan!.tests[0];
  assert.equal(t.method, "mean"); assert.deepEqual(t.variables, S.map((_, i) => `QSORT_s${i + 1}`));
  /* the plan names columns the data file really has */
  const names = new Set(questionVariables(q).map((x) => x.name));
  assert.ok(t.variables.every((v) => names.has(v)), [...names].slice(0, 4).join(","));
  assert.equal(runQualityCheck(r.def).deployable, true, JSON.stringify(runQualityCheck(r.def).areas.filter((a) => a.status === "fail")));
});

test("q_sort asks for its statements and refuses a shape that cannot be sorted", () => {
  assert.match(coerce([{ op: "add_method_template", template: "q_sort" }]).rejected[0].reason, /q_sort needs statements .* never invent/);
  assert.match(coerce([{ op: "add_method_template", template: "q_sort", statements: ["a", "b"] }]).rejected[0].reason, /statements must be 5–60 different/);
  assert.match(coerce([{ op: "add_method_template", template: "q_sort", statements: S, piles: 8 }]).rejected[0].reason, /odd number from 5 to 13/);
  assert.match(coerce([{ op: "add_method_template", template: "q_sort", statements: S.slice(0, 6), piles: 9 }]).rejected[0].reason, /at least as many statements as piles/);
  const nine = act([{ op: "add_method_template", template: "q_sort", statements: Array.from({ length: 25 }, (_, i) => `S${i}`) }]);
  assert.deepEqual(nine.def.questions[0].options.map((o) => bucketCapacity(nine.def.questions[0].settings, o)), [1, 2, 3, 4, 5, 4, 3, 2, 1]);
});

test("sentence_completion: one open end per stem, one to a page under a randomizer, themes in the plan", () => {
  const r = act([{ op: "add_method_template", template: "sentence_completion", stems: ["People who shop here are", "The thing I would change is…", "A bank should always"] }]);
  assert.deepEqual(r.def.questions.map((q) => [q.variableName, q.type]), [["COMPLETE_1", "open_text"], ["COMPLETE_2", "open_text"], ["COMPLETE_3", "open_text"]]);
  assert.match(r.def.questions[1].text, /<strong>The thing I would change is …<\/strong>/, "a stem's own trailing dots are not doubled");
  const block = r.def.flow[0] as { type: string; children: { type: string; children: { type: string; questionIds: string[] }[] }[] };
  assert.equal(block.type, "block"); assert.equal(block.children[0].type, "randomizer");
  assert.deepEqual(block.children[0].children.map((p) => p.questionIds.length), [1, 1, 1]);
  const t = r.def.research!.analysisPlan!.tests[0];
  assert.equal(t.method, "text_themes"); assert.deepEqual(t.variables, ["COMPLETE_1", "COMPLETE_2", "COMPLETE_3"]);
  assert.match(coerce([{ op: "add_method_template", template: "sentence_completion" }]).rejected[0].reason, /needs stems .* never invent/);
  assert.equal(runQualityCheck(r.def).deployable, true, JSON.stringify(runQualityCheck(r.def).areas.filter((a) => a.status === "fail")));
});

test("word_association: three words per stimulus, the first required, themes in the plan", () => {
  const r = act([{ op: "add_method_template", template: "word_association", stimuli: ["Alpha Bank", "Beta Bank"] }]);
  assert.deepEqual(r.def.questions.map((q) => [q.variableName, q.type, q.rows!.length]), [["ASSOC_1", "text_list", 3], ["ASSOC_2", "text_list", 3]]);
  assert.match(r.def.questions[0].text, /<strong>Alpha Bank<\/strong>/);
  assert.deepEqual(r.def.questions[0].rows!.map((x) => !!x.required), [true, false, false]);
  assert.equal(r.def.research!.analysisPlan!.tests[0].method, "text_themes");
  assert.match(coerce([{ op: "add_method_template", template: "word_association" }]).rejected[0].reason, /needs stimuli .* never invent/);
  assert.match(coerce([{ op: "add_method_template", template: "word_association", stimuli: ["A", "a"] }]).rejected[0].reason, /2–12 different/);
  assert.equal(runQualityCheck(r.def).deployable, true, JSON.stringify(runQualityCheck(r.def).areas.filter((a) => a.status === "fail")));
  /* a second copy needs a prefix, like every template */
  const c = coerce([{ op: "add_method_template", template: "word_association", stimuli: ["X", "Y"] }]);
  const again = applySurveyActions(r.def, c.actions);
  assert.ok(!again.results[0].ok && /already has ASSOC_1/.test(String((again.results[0] as { error?: string }).error ?? JSON.stringify(again.results[0]))));
});

/* ------------------------------------------------------------ the same methods from the Builder's Study design library */
import { STUDY_METHODOLOGIES, recommendMethodology } from "./studyMethodology.js";
import { parseTree, treeLabelPath, treeTextFromPaths } from "./treeTest.js";

test("Study design builds a tree test from paths, with the right destination found by its name", () => {
  const m = STUDY_METHODOLOGIES.find((x) => x.id === "tree_test")!;
  const r = applySurveyActions(base(), m.build({ items: ["Shop > Clothing", "Shop > Shoes", "Help > Delivery", "Help > Returns", "About us"], product: "how to send an item back", brands: ["Help > Returns"] }));
  assert.ok(r.results.every((x) => x.ok), JSON.stringify(r.results));
  const q = r.def.questions[0];
  assert.equal(q.type, "tree_test"); assert.equal(q.text, "Where would you look to find how to send an item back?");
  const t = parseTree((q.settings as { tree?: string }).tree);
  assert.deepEqual(t.roots.map((id) => t.byId.get(id)!.label), ["Shop", "Help", "About us"]);
  assert.deepEqual((q.settings as { treeTargets?: string[] }).treeTargets!.map((id) => treeLabelPath(t, id)), ["Help > Returns"]);
  assert.equal(treeTextFromPaths(["A", "  B"]), "A\n  B", "lines already indented are taken as they are");
  assert.equal(treeTextFromPaths(["help > Returns", "Help > Contact"]), "help\n  Returns\n  Contact", "a parent named twice is one parent");
  assert.equal(recommendMethodology("We want to run a tree test of the new help menu")?.recommended.id, "tree_test");
});

test("Study design builds the Q-sort and the two projective blocks through the same templates Intelligent Mode uses", () => {
  const items = ["One thing", "Another thing", "A third", "A fourth", "A fifth", "A sixth"];
  const viaStudy = (id: string) => applySurveyActions(base(), STUDY_METHODOLOGIES.find((x) => x.id === id)!.build({ items }));
  const q = viaStudy("q_sort");
  assert.ok(q.results.every((x) => x.ok), JSON.stringify(q.results));
  const viaAction = act([{ op: "add_method_template", template: "q_sort", statements: items }]);
  assert.deepEqual(q.def.questions.map((x) => [x.code, x.rows!.map((r) => r.label), x.options.map((o) => o.meta)]), viaAction.def.questions.map((x) => [x.code, x.rows!.map((r) => r.label), x.options.map((o) => o.meta)]));
  assert.deepEqual(viaStudy("sentence_completion").def.questions.map((x) => x.variableName), items.map((_, i) => `COMPLETE_${i + 1}`));
  assert.deepEqual(viaStudy("word_association").def.questions.map((x) => x.variableName), items.map((_, i) => `ASSOC_${i + 1}`));
  assert.equal(recommendMethodology("a Q-sort of attitudes to remote work")?.recommended.id, "q_sort");
});
