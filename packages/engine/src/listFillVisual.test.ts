import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type ListFillOption } from "@rescript/schema";
import {
  addDestination, decideListFill, destinationSlots, itemCondition, listFillOrder, listFillUsesOrder, missingItems, moveDestination, moveListFillItem, setItemCondition,
  type ResponseState,
} from "./index.js";

/*
 * THE VISUAL LIST FILL BUILDER'S LOGIC (2026-12-23). It draws and edits an ordinary List Fill; these tests hold it
 * to that: what it writes is the existing fields (priority, eligibleWhen, destinations), and the existing engine
 * decides on them exactly as the picture says.
 */
const base = {
  meta: { id: "s", code: "S", title: "List fill", version: "1" },
  questions: [
    { id: "q1", code: "Q1", variableName: "BRANDS", type: "multi_select", text: "Which brands?", options: [{ code: "A", label: "Alpha" }, { code: "B", label: "Beta" }, { code: "C", label: "Gamma" }, { code: "D", label: "Delta" }] },
    { id: "q2", code: "Q2", variableName: "FIRST", type: "single_select", text: "First brand", options: [{ code: "x", label: "x" }] },
    { id: "q3", code: "Q3", variableName: "SECOND", type: "single_select", text: "Second brand", options: [{ code: "x", label: "x" }] },
    { id: "gender", code: "Q4", variableName: "GENDER", type: "single_select", text: "Gender", options: [{ code: "m", label: "Male" }, { code: "f", label: "Female" }] },
    { id: "age", code: "Q5", variableName: "AGE", type: "numeric", text: "Age" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q1", "q2", "q3", "gender", "age"] }, { type: "end", id: "e", status: "complete" }],
};
const fill = (options: unknown[], more: Record<string, unknown> = {}) => ({
  id: "lf1", name: "L", enabled: true, source: { kind: "question", questionId: "q1", take: "selected" },
  selection: { count: { kind: "fixed", n: 2 }, method: "highest_priority", equalPriority: "sequential", fallback: "none" }, tracking: { sampleLevel: false },
  options, destinations: [{ questionId: "q2", write: "answer" }, { questionId: "q3", write: "answer" }], ...more,
});
const parse = (lf: unknown) => SurveyDefinition.parse({ ...base, listFills: [lf] });
const state = (answers: Record<string, unknown>): ResponseState => ({ surveyId: "s", surveyVersion: "1", sessionId: "x", seed: 7, startedAt: "2026-12-23T10:00:00Z", status: "in_progress", answers: answers as never, embedded: {}, calculated: {}, flags: [], stepIndex: 0 });
const given = (def: SurveyDefinition, answers: Record<string, unknown>) => decideListFill({ def, listFill: def.listFills[0], state: state(answers), counts: {} }).items.map((i) => i.code);
const opt = (code: string, more: Record<string, unknown> = {}) => ({ code, eligible: true, ...more });

test("the picture's order is the engine's: lower number first, no number last, a shared number shown as shared", () => {
  const def = parse(fill([opt("A"), opt("B", { priority: 2 }), opt("C", { priority: 1 }), opt("D", { priority: 2 })]));
  const order = listFillOrder(def.listFills[0], def.questions[0].options!);
  assert.deepEqual(order.map((o) => `${o.code}:${o.label}:${o.priority ?? "-"}:${o.tied ? "tied" : ""}${o.unranked ? "unranked" : ""}`), ["C:Gamma:1:", "B:Beta:2:tied", "D:Delta:2:tied", "A:Alpha:-:unranked"]);
  assert.deepEqual(given(def, { q1: ["A", "B", "C", "D"] }).slice(0, 1), ["C"], "and the engine gives the first of them first");
  assert.equal(listFillUsesOrder("highest_priority"), true);
  assert.equal(listFillUsesOrder("random"), false);
  assert.equal(listFillUsesOrder("least_filled"), false);
});

test("dragging an item writes 1, 2, 3… and nothing else; the engine then gives the items in that order", () => {
  const start = [opt("A", { maximum: 50, notes: "keep" }), opt("B"), opt("C"), opt("D", { eligible: false })] as ListFillOption[];
  let options = moveListFillItem(start, "C", "A");
  assert.deepEqual(options.map((o) => `${o.code}${o.priority}`), ["A2", "B3", "C1", "D4"], "the rows stay where they are; only the numbers change");
  assert.deepEqual([options[0].maximum, options[0].notes, options[3].eligible], [50, "keep", false]);
  assert.deepEqual(given(parse(fill(options)), { q1: ["A", "B", "C", "D"] }), ["C", "A"]);
  options = moveListFillItem(options, "A", null);
  assert.deepEqual(listFillOrder({ options }).map((o) => o.code), ["C", "B", "D", "A"]);
  assert.deepEqual(given(parse(fill(options)), { q1: ["A", "B", "C", "D"] }), ["C", "B"], "D is switched off, A is now last");
  assert.deepEqual(given(parse(fill(options)), { q1: ["A", "D"] }), ["A"], "only what the respondent chose is ever given");
  assert.deepEqual(moveListFillItem(options, "Z", "A"), options, "an item that is not there: nothing");
  assert.deepEqual(moveListFillItem(options, "A", "A"), options);
});

test("the source's items with no row yet are offered as rows that change nothing", () => {
  const def = parse(fill([opt("B", { priority: 1 })]));
  const add = missingItems(def.listFills[0], def.questions[0].options!);
  assert.deepEqual(add.map((o) => [o.code, o.label, o.eligible, o.priority]), [["A", "Alpha", true, undefined], ["C", "Gamma", true, undefined], ["D", "Delta", true, undefined]]);
  const before = given(def, { q1: ["A", "B", "C"] });
  assert.deepEqual(given(parse(fill([opt("B", { priority: 1 }), ...add])), { q1: ["A", "B", "C"] }), before);
});

test("'only when' is one plain sentence in the item's existing eligibility condition, and the engine obeys it", () => {
  const start = [opt("A", { priority: 1 }), opt("B", { priority: 2 }), opt("C", { priority: 3 })] as ListFillOption[];
  const r = setItemCondition(start, base as never, "A", "gender", ["f"]);
  assert.equal(r.ok, true);
  const options = (r as { options: ListFillOption[] }).options;
  assert.deepEqual(options[0].eligibleWhen, { type: "rule", source: { kind: "question", ref: "gender" }, operator: "selected", value: "f" });
  const def = parse(fill(options));
  assert.deepEqual(itemCondition(def.listFills[0].options[0], def), { kind: "step", step: { questionId: "gender", codes: ["f"] }, text: "Q4: Female" });
  assert.deepEqual(itemCondition(def.listFills[0].options[1], def), { kind: "none" });
  assert.deepEqual(given(def, { q1: ["A", "B", "C"], gender: "f" }), ["A", "B"]);
  assert.deepEqual(given(def, { q1: ["A", "B", "C"], gender: "m" }), ["B", "C"], "Alpha is for women only, so a man gets the next two");

  const age = setItemCondition(options, base as never, "B", "age", { range: { min: "18", max: "34" } });
  const withAge = parse(fill((age as { options: ListFillOption[] }).options));
  assert.equal((itemCondition(withAge.listFills[0].options[1], withAge) as { text: string }).text, "Q5: 18–34");
  assert.deepEqual(given(withAge, { q1: ["B", "C"], age: 40, gender: "m" }), ["C"]);
  const not = setItemCondition(options, base as never, "C", "gender", { codes: ["m"], mode: "none" });
  assert.equal((itemCondition((not as { options: ListFillOption[] }).options[2], base as never) as { text: string }).text, "Q4: not Male");

  const cleared = setItemCondition(options, base as never, "A", null, null) as { options: ListFillOption[] };
  assert.equal("eligibleWhen" in cleared.options[0], false);
  assert.deepEqual(given(parse(fill(cleared.options)), { q1: ["A", "B", "C"], gender: "m" }), ["A", "B"]);
});

test("a condition the builder did not write is recognised as such and never rewritten by reading it", () => {
  const odd = { type: "group", op: "or", children: [{ type: "rule", source: { kind: "question", ref: "gender" }, operator: "selected", value: "f" }, { type: "rule", source: { kind: "question", ref: "age" }, operator: "gt", value: 60 }] };
  const def = parse(fill([opt("A", { eligibleWhen: odd })]));
  assert.deepEqual(itemCondition(def.listFills[0].options[0], def), { kind: "advanced" });
  assert.deepEqual(moveListFillItem(def.listFills[0].options, "A", null)[0].eligibleWhen, def.listFills[0].options[0].eligibleWhen, "and moving the item carries it along untouched");
});

test("what cannot be an 'only when' is refused in words", () => {
  const o = [opt("A")] as ListFillOption[];
  const why = (r: ReturnType<typeof setItemCondition>) => (r.ok ? "ok" : r.error);
  assert.match(why(setItemCondition(o, base as never, "Z", "gender", ["f"])), /no longer in the list/);
  assert.match(why(setItemCondition(o, base as never, "A", "gender", [])), /Tick at least one/);
  assert.match(why(setItemCondition(o, base as never, "A", "gender", ["zz"])), /Q4 has no option "zz"/);
  assert.match(why(setItemCondition(o, base as never, "A", "gender", { codes: ["m", "f"], mode: "all" })), /takes one answer/);
  assert.match(why(setItemCondition(o, base as never, "A", "age", { range: {} })), /lowest value/);
  assert.match(why(setItemCondition(o, base as never, "A", "age", { range: { min: "abc" } })), /cannot be used/);
  assert.match(why(setItemCondition(o, base as never, "A", "nope", ["f"])), /cannot be used here/);
});

test("destinations are slots, first to last; dragging one reorders them and the engine fills them in that order", () => {
  const def = parse(fill([opt("A", { priority: 1 }), opt("B", { priority: 2 })]));
  assert.deepEqual(destinationSlots(def.listFills[0]), { reorderable: true, slots: [{ index: 0, questionId: "q2", slot: 1, write: "answer" }, { index: 1, questionId: "q3", slot: 2, write: "answer" }] });
  const moved = moveDestination(def.listFills[0].destinations, 1, 0)!;
  assert.deepEqual(moved.map((d) => d.questionId), ["q3", "q2"]);
  assert.deepEqual(destinationSlots({ destinations: moved }).slots.map((s) => `${s.slot}:${s.questionId}`), ["1:q3", "2:q2"]);
  assert.deepEqual(moveDestination(moved, 0, null)!.map((d) => d.questionId), ["q2", "q3"]);
  assert.equal(moveDestination(moved, 5, 0), null);

  const add = addDestination(moved, "gender", "q1");
  assert.deepEqual((add as { destinations: { questionId: string }[] }).destinations.map((d) => d.questionId), ["q3", "q2", "gender"]);
  assert.match((addDestination(moved, "q2", "q1") as { error: string }).error, /already receives an item/);
  assert.match((addDestination(moved, "q1", "q1") as { error: string }).error, /cannot fill the question it reads from/);
});

test("positions set by hand to something other than 1, 2, 3… are shown as they are and not reordered here", () => {
  const shared = [{ questionId: "q2", write: "answer", position: 1 }, { questionId: "q3", write: "piping_only", position: 1 }] as never;
  const s = destinationSlots({ destinations: shared });
  assert.equal(s.reorderable, false);
  assert.deepEqual(s.slots.map((x) => `${x.slot}:${x.questionId}:${x.write}`), ["1:q2:answer", "1:q3:piping_only"]);
  assert.equal(moveDestination(shared, 0, 1), null);
  const add = addDestination(shared, "gender") as { destinations: { questionId: string; position?: number }[] };
  assert.deepEqual(add.destinations[2], { questionId: "gender", write: "answer", position: 2 }, "a new one goes after the highest position in use, and the hand-set ones are untouched");
  const explicit = [{ questionId: "q3", write: "answer", position: 2 }, { questionId: "q2", write: "answer", position: 1 }] as never;
  assert.deepEqual(destinationSlots({ destinations: explicit }).slots.map((x) => x.questionId), ["q2", "q3"], "explicit 1 and 2 out of array order: drawn by position");
  assert.deepEqual(moveDestination(explicit, 0, null)!, [{ questionId: "q3", write: "answer" }, { questionId: "q2", write: "answer" }], "and after a move the array order says the same thing the positions did");
});
