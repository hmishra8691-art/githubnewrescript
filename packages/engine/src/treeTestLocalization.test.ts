import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { translatableElements, localizeDefinition } from "./localization.js";
import { treeOf, treeResult, treeColumns, parseTree, treeGiveUpLabelOf } from "./treeTest.js";
import { translationInventory } from "./translationTask.js";

/* A tree test in a second language: the menu is translated, and an answer given in it is an answer to the same tree */
const TREE = "Shop\n  Shoes\nHelp\n  Returns\n  Contact us";
const def = (translations: Record<string, { text: string; status: string }> = {}) => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Study", version: "1.0" },
  questions: [{ id: "t1", code: "T1", variableName: "T1", type: "tree_test", variant: "experimental.tree_test", text: "Where would you send an item back?", settings: { tree: TREE, treeTargets: ["2.1"] } }],
  flow: [{ type: "page", id: "p", questionIds: ["t1"] }, { type: "end", id: "e", status: "complete" }],
  localization: { sourceLanguage: "en", languages: [{ code: "es", status: "live" }], translations: { es: translations } },
});
const ES = { "q:t1:tree:1": "Tienda", "q:t1:tree:1.1": "Zapatos", "q:t1:tree:2": "Ayuda", "q:t1:tree:2.1": "Devoluciones", "q:t1:treegiveup": "No lo encuentro" };
const table = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([k, text]) => [k, { text, status: "approved" }]));

test("every item of the menu, and the give-up choice, is a string to translate", () => {
  const els = translatableElements(def()).filter((e) => e.key.startsWith("q:t1:tree"));
  assert.deepEqual(els.map((e) => [e.key, e.source, e.mandatory]), [["q:t1:tree:1", "Shop", true], ["q:t1:tree:1.1", "Shoes", true], ["q:t1:tree:2", "Help", true], ["q:t1:tree:2.1", "Returns", true], ["q:t1:tree:2.2", "Contact us", true], ["q:t1:treegiveup", "I can't find it", false]]);
  assert.match(els[3].label, /T1 · menu item 2\.1/);
  /* and so they are in the translation task's inventory, like any other string */
  assert.ok(translationInventory(def()).units.some((u) => u.key === "q:t1:tree:2.1" && u.source === "Returns"));
  /* with the give-up choice switched off there is nothing to translate for it */
  const off = def(); (off.questions[0].settings as Record<string, unknown>).treeGiveUp = false;
  assert.ok(!translatableElements(off).some((e) => e.key === "q:t1:treegiveup"));
});

test("the translated question shows the translated menu; an item with no translation keeps its own words", () => {
  const es = localizeDefinition(def(table(ES)), "es").questions[0];
  assert.equal((es.settings as { tree?: string }).tree, "Tienda\n  Zapatos\nAyuda\n  Devoluciones\n  Contact us");
  assert.equal(treeGiveUpLabelOf(es), "No lo encuentro");
  assert.equal((localizeDefinition(def(table(ES)), "en").questions[0].settings as { tree?: string }).tree, TREE, "the source language is the tree as written");
  assert.equal((localizeDefinition(def(), "es").questions[0].settings as { tree?: string }).tree, TREE, "no translations: the tree as written");
});

test("an answer given in the translated tree is read against the tree as written", () => {
  const source = def(table(ES));
  const es = localizeDefinition(source, "es").questions[0];
  const shown = treeOf(es);
  assert.equal(shown.hash, parseTree(TREE).hash, "the respondent's tree carries the source tree's hash");
  assert.equal(shown.byId.get("2.1")!.label, "Devoluciones");
  const answer = { h: shown.hash, path: ["2", "2.1"], chosen: "2.1", t: 5 };
  const r = treeResult(source.questions[0], answer);
  assert.equal(r.stale, false); assert.equal(r.outcome, "direct_success");
  /* the data file names the place in the survey's own language, whatever language it was answered in */
  assert.equal(treeColumns(source.questions[0], "T1", answer).T1_CHOSEN, "Help > Returns");
});
