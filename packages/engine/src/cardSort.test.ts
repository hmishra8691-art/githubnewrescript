import { test } from "node:test";
import assert from "node:assert/strict";
import { sortModeOf, isOwnPile, isUnnamedPile, ownPileName, ownPileValue, normalisePileName, placementOf, sortProblems } from "./cardSort.js";

const q = (sortMode?: string) => ({ settings: { sortMode }, options: [{ code: 1, label: "<b>Fruit</b>" }, { code: 2, label: "Vegetables" }], rows: [{ code: "a", label: "Apples" }, { code: "k", label: "Kale" }] } as never);

test("the mode defaults to closed", () => {
  assert.equal(sortModeOf(q()), "closed"); assert.equal(sortModeOf(q("open")), "open"); assert.equal(sortModeOf(q("hybrid")), "hybrid"); assert.equal(sortModeOf(q("free")), "closed");
});

test("a pile of the respondent's own is its name; one not yet named is a placeholder", () => {
  assert.equal(ownPileValue("  Green   things ", 3), "own:Green things");
  assert.equal(ownPileValue("", 3), "own:#3");
  assert.equal(ownPileValue("x".repeat(100), 1).length, 4 + 60);
  assert.equal(isOwnPile("own:Green things"), true); assert.equal(isOwnPile("1"), false); assert.equal(isOwnPile(1), false);
  assert.equal(isUnnamedPile("own:#3"), true); assert.equal(isUnnamedPile("own:"), true); assert.equal(isUnnamedPile("own:#3 best"), false); assert.equal(isUnnamedPile("own:Snacks"), false);
  assert.equal(ownPileName("own: Snacks "), "Snacks");
});

test("names for the same idea fold together: case, accents, punctuation, a plain plural", () => {
  for (const n of ["Fruit", " fruits ", "FRUIT.", "Fruits!"]) assert.equal(normalisePileName(n), "fruit", n);
  assert.equal(normalisePileName("Légumes"), "legume");
  assert.equal(normalisePileName("Sweet & salty snacks"), "sweet and salty snack");
  assert.equal(normalisePileName("glass"), "glass", "a word ending in ss is not a plural");
  assert.equal(normalisePileName("gas"), "gas", "nor is a three-letter word");
  assert.notEqual(normalisePileName("Fruit"), normalisePileName("Fruit juice"));
});

test("a placement says which pile, whose, and what to call it", () => {
  assert.deepEqual(placementOf(q(), 1), { key: "1", label: "Fruit", own: false });
  assert.deepEqual(placementOf(q(), "own:Green Things"), { key: "own:green thing", label: "Green Things", own: true });
  assert.deepEqual(placementOf(q(), "own:#2"), { key: "own:#2", label: "(unnamed pile)", own: true });
  assert.equal(placementOf(q(), 9), null, "a pile the question does not have");
  assert.equal(placementOf(q(), ""), null); assert.equal(placementOf(q(), undefined), null);
});

test("what stops a sort being submitted: an unnamed pile, a pile that does not exist, too many piles", () => {
  assert.deepEqual(sortProblems(q("open"), { a: "own:Sweet", k: "own:Green" }), []);
  assert.deepEqual(sortProblems(q("open"), { a: "own:Sweet", k: "own:#2" }), ["Please give each of your piles a name."]);
  assert.deepEqual(sortProblems(q("open"), { a: 1, k: "own:Green" }), ["One of the cards is in a pile that does not exist. Please place it again."], "an open sort has no researcher piles");
  assert.deepEqual(sortProblems(q("hybrid"), { a: 1, k: "own:Green" }), []);
  assert.deepEqual(sortProblems(q("hybrid"), { a: 7 }), ["One of the cards is in a pile that does not exist. Please place it again."]);
  assert.deepEqual(sortProblems(q("closed"), { a: "own:#1" }), [], "a closed sort is checked as the grid it is");
  assert.match(sortProblems(q("open"), Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`c${i}`, `own:P${i}`])))[0], /at most 15 piles/);
  assert.deepEqual(sortProblems(q("open"), undefined), []);
});

test("the page's tidy-up of hidden selections leaves a respondent's own piles alone, and still tidies a closed sort", async () => {
  const { SurveyDefinition } = await import("@rescript/schema");
  const { createResponseState, pruneHiddenSelections } = await import("./index.js");
  const make = (sortMode?: string) => SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "S", version: "1.0" },
    questions: [{ id: "c", code: "C", variableName: "C", type: "matrix_single", variant: "card.sortable", text: "Sort", settings: sortMode ? { sortMode } : {}, rows: [{ code: "a", label: "Apples" }, { code: "k", label: "Kale" }], options: [{ code: 1, label: "Fruit" }, { code: 2, label: "Veg" }] }],
    flow: [{ type: "page", id: "p", questionIds: ["c"] }, { type: "end", id: "e", status: "complete" }] });
  for (const [mode, want] of [["open", { a: "own:#1", k: "own:Greens" }], ["hybrid", { a: "own:#1", k: "own:Greens" }], [undefined, {}]] as const) {
    const def = make(mode);
    const state = createResponseState(def, { sessionId: "s-1234567890abcdef" });
    state.answers = { c: { a: "own:#1", k: "own:Greens" } } as never;
    pruneHiddenSelections(def, def.questions, { def, state, loop: null } as never, null);
    assert.deepEqual(state.answers.c, want, String(mode));
  }
});
