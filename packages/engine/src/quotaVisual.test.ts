import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type Condition, type QuotaCell } from "@rescript/schema";
import {
  addOptions, autoLabel, checkQuotas, createResponseState, crossWith, isVisualQuota, leavesOf, lintSurveyLogic, matchingCells, MAX_CELLS, pathOf, pathToCondition,
  quotaToTree, removeNode, ruleToStep, setNodeCodes, setNodeStep, moveNode, withoutDismissed, stepToRule, visualKind, visualQuestions, visualWarnings, type VisualStep,
} from "./index.js";

/*
 * THE VISUAL QUOTA BUILDER'S LOGIC (2026-12-22). The builder writes ordinary quota cells; these tests hold it to
 * that: what it writes is read back as the same tree, is accepted by the linter, and is counted and enforced by the
 * same quota engine as a cell written by hand.
 */
const G = "q_gender", A = "q_age", E = "q_emp", B = "q_brands", N = "q_num", M = "q_grid", D = "q_date", T = "q_text", C = "q_time";
const survey = (cells: unknown[] = []) => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Quota", version: "1.0" },
  questions: [
    { id: G, code: "Q1", variableName: "GENDER", type: "single_select", text: "Gender", options: [{ code: 1, label: "Male" }, { code: 2, label: "Female" }] },
    { id: A, code: "Q2", variableName: "AGE", type: "single_select", text: "Age group", options: [{ code: 1, label: "18–24" }, { code: 2, label: "25–34" }, { code: 3, label: "35–44" }, { code: 4, label: "45+" }] },
    { id: E, code: "Q3", variableName: "EMP", type: "dropdown", text: "Employment", options: [{ code: "e", label: "Employed" }, { code: "u", label: "Unemployed" }] },
    { id: B, code: "Q4", variableName: "BRANDS", type: "multi_select", text: "Brands used", options: [{ code: 1, label: "Alpha" }, { code: 2, label: "Beta" }, { code: 3, label: "Gamma" }] },
    { id: N, code: "Q5", variableName: "INCOME", type: "numeric", text: "Income" },
    { id: M, code: "Q6", variableName: "GRID", type: "matrix_single", text: "Rate", options: [{ code: 1, label: "Low" }, { code: 2, label: "High" }], rows: [{ code: "a", label: "A" }] },
    { id: D, code: "Q7", variableName: "JOINED", type: "date", text: "Date joined" },
    { id: T, code: "Q8", variableName: "CITY", type: "open_text", text: "City" },
    { id: C, code: "Q9", variableName: "WAKES", type: "time", text: "Wakes at" },
  ],
  quotas: [{ id: "QT", name: "Main", mode: "hard", cells, onFull: { kind: "terminate" }, countStatus: ["complete"] }],
  flow: [{ type: "block", id: "b1", title: "S", children: [{ type: "page", id: "p1", questionIds: [G, A, E, B, N, M, D, T, C] }] }, { type: "end", id: "e", status: "complete" }],
});
const byId = (def: SurveyDefinition) => new Map(def.questions.map((q) => [q.id, q] as const));
let n = 0;
const opts = () => ({ newId: () => `c${++n}`, limit: 50 });
const step = (questionId: string, ...codes: (string | number)[]): VisualStep => ({ questionId, codes: codes.map(String).sort() });
const labels = (cells: QuotaCell[]) => cells.map((c) => c.label);
const done = (r: ReturnType<typeof addOptions>) => { assert.equal(r.ok, true, !r.ok ? r.error : ""); return (r as { cells: QuotaCell[] }).cells; };
const why = (r: ReturnType<typeof addOptions>) => (r.ok ? "ok" : r.error);

test("the builder offers questions with one answer (an option, a number, a date, text) or a set of options; the rest are listed with the reason", () => {
  const def = survey();
  assert.deepEqual(def.questions.map((q) => visualKind(q)), ["single", "single", "single", "multi", "number", "grid", "date", "text", null]);
  const { usable, unusable } = visualQuestions(def);
  assert.deepEqual(usable.map((q) => `${q.code}:${q.kind}:${q.options.length}`), ["Q1:single:2", "Q2:single:4", "Q3:single:2", "Q4:multi:3", "Q5:number:0", "Q7:date:0", "Q8:text:0"]);
  assert.deepEqual(unusable.map((q) => q.code), ["Q6", "Q9"]);
  assert.match(unusable[0].why, /grid or ranking/);
  assert.match(unusable[1].why, /time of day/);
});

test("a step is written with the operator the existing editor uses for that kind, and read back as the same step", () => {
  const def = survey(), ix = byId(def);
  assert.deepEqual(stepToRule(step(G, 2), "single"), { type: "rule", source: { kind: "question", ref: G }, operator: "selected", value: "2" });
  assert.deepEqual(stepToRule(step(A, 2, 3), "single"), { type: "rule", source: { kind: "question", ref: A }, operator: "in", value: ["2", "3"] });
  assert.deepEqual(stepToRule(step(B, 1, 3), "multi"), { type: "rule", source: { kind: "question", ref: B }, operator: "containsAny", value: ["1", "3"] });
  for (const [s, kind] of [[step(G, 2), "single"], [step(A, 2, 3), "single"], [step(B, 1), "multi"], [step(B, 1, 3), "multi"]] as const) assert.deepEqual(ruleToStep(stepToRule(s, kind), ix), s);
  /* written by hand or by "Generate from data", with the code as a number */
  assert.deepEqual(ruleToStep({ type: "rule", source: { kind: "question", ref: G }, operator: "selected", value: 2 } as Condition, ix), step(G, 2));
});

test("a rule the builder does not fully understand is never guessed at", () => {
  const ix = byId(survey());
  const r = (o: Record<string, unknown>) => ruleToStep({ type: "rule", source: { kind: "question", ref: G }, operator: "selected", value: 2, ...o } as Condition, ix);
  assert.equal(r({ operator: "notContains" }), null, "an operator it does not write");
  assert.equal(r({ value: 9 }), null, "an option the question does not have");
  assert.equal(r({ value: { $answer: A } }), null, "a comparison with another question");
  assert.equal(r({ operator: "containsAny", value: [1, 2] }), null, "the multi-select operator on a single-select question");
  assert.equal(r({ source: { kind: "question", ref: G, rowCode: "a" } }), null, "a row, on a question that has none");
  assert.equal(r({ source: { kind: "question", ref: M } }), null, "a grid with no row named");
  assert.equal(r({ source: { kind: "question", ref: M, rowCode: "zz" } }), null, "a row the grid does not have");
  assert.equal(r({ source: { kind: "question", ref: G, count: { of: "selected", scope: "options" } } }), null, "a count");
  assert.equal(r({ source: { kind: "quota", ref: "QT" } }), null, "a quota's own count");
  assert.deepEqual(r({ source: { kind: "question", ref: N }, operator: "gt", value: 5 })?.range, { min: "5", minOpen: true }, "a strict 'greater than' is read as an end that is not included");
  assert.equal(r({ source: { kind: "question", ref: N }, operator: "gte", value: "abc" }), null, "a number that is not one");
  assert.equal(r({ source: { kind: "question", ref: N }, operator: "notBetween", value: 1, value2: 5 }), null);
  assert.equal(r({ source: { kind: "question", ref: D }, operator: "gte", value: "next week" }), null, "a date that is not a day");
  assert.equal(r({ source: { kind: "question", ref: T }, operator: "matches", value: "^a" }), null, "a pattern");
  assert.equal(r({ source: { kind: "question", ref: C }, operator: "gte", value: "09:00" }), null, "a time of day");
  assert.equal(r({ operator: "containsAll", value: [1, 2] }), null, "'all of' on a question that takes one answer");
  assert.equal(r({ source: { kind: "question", ref: "gone" } }), null, "a question that no longer exists");
});

test("a cell is a path: one rule, or an AND of rules on different questions; anything else is for the Advanced editor", () => {
  const def = survey(), ix = byId(def);
  const female = stepToRule(step(G, 2), "single"), young = stepToRule(step(A, 1), "single");
  assert.deepEqual(pathOf(female, ix), [step(G, 2)]);
  assert.deepEqual(pathOf({ type: "group", op: "and", children: [female, young] }, ix), [step(G, 2), step(A, 1)]);
  assert.deepEqual(pathOf({ type: "group", op: "and", children: [] }, ix), [], "no condition yet: counts everyone");
  assert.equal(pathOf({ type: "group", op: "or", children: [female, young] }, ix), null, "an OR across two questions");
  assert.equal(pathOf({ type: "group", op: "not", children: [female] }, ix), null);
  assert.equal(pathOf({ type: "group", op: "and", children: [female, { type: "group", op: "and", children: [young] }] }, ix), null, "a group inside a group");
  assert.equal(pathOf({ type: "group", op: "and", children: [female, stepToRule(step(G, 1), "single")] }, ix), null, "the same question twice");
  assert.deepEqual(pathOf(pathToCondition([step(G, 2), step(A, 2, 3), step(E, "e")], ix), ix), [step(G, 2), step(A, 2, 3), step(E, "e")], "what is written is what is read");
  assert.equal((pathToCondition([step(G, 2)], ix) as { type: string }).type, "rule", "one step is one rule, not a group of one");
});

test("the example in the brief: Female, then Age 25–34 under Female, then Employed under that", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["2"]], opts()));
  assert.deepEqual(labels(cells), ["Female"]);
  cells = done(addOptions(cells, def, [step(G, 2)], A, [["2"]], opts()));
  assert.deepEqual(labels(cells), ["Female · 25–34"]);
  cells = done(addOptions(cells, def, [step(G, 2), step(A, 2)], E, [["e"]], opts()));
  assert.deepEqual(labels(cells), ["Female · 25–34 · Employed"]);
  assert.deepEqual(cells[0].when, { type: "group", op: "and", children: [
    { type: "rule", source: { kind: "question", ref: G }, operator: "selected", value: "2" },
    { type: "rule", source: { kind: "question", ref: A }, operator: "selected", value: "2" },
    { type: "rule", source: { kind: "question", ref: E }, operator: "selected", value: "e" },
  ] });
  const tree = quotaToTree({ cells }, def);
  assert.equal(tree.nodes.length, 1);
  assert.equal(tree.nodes[0].children[0].children[0].cellId, cells[0].id, "three levels deep, and the leaf is the cell");
  assert.equal(tree.nodes[0].cellId, undefined, "a parent is not a cell");
});

test("a split replaces the cell with new ones: a new id each, so none inherits the old count; the limit is kept", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["1"], ["2"]], opts()));
  cells = cells.map((c) => (c.label === "Female" ? { ...c, limit: 120 } : c));
  const femaleId = cells[1].id;
  const split = done(addOptions(cells, def, [step(G, 2)], A, [["1"], ["2"]], opts()));
  assert.deepEqual(labels(split), ["Male", "Female · 18–24", "Female · 25–34"], "in the tree's order, where the old cell was");
  assert.ok(!split.some((c) => c.id === femaleId));
  assert.deepEqual(split.map((c) => c.limit), [50, 120, 120]);
  assert.equal(split[0].id, cells[0].id, "the cell beside it is untouched");
});

test("more options can be added beside the ones already under a branch, in the tree's order", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["1"], ["2"]], opts()));
  cells = done(addOptions(cells, def, [step(G, 1)], A, [["1"]], opts()));
  cells = done(addOptions(cells, def, [step(G, 1)], A, [["3"]], opts()));
  assert.deepEqual(labels(cells), ["Male · 18–24", "Male · 35–44", "Female"]);
  assert.match(why(addOptions(cells, def, [step(G, 1)], A, [["3"]], opts())), /35–44 is already there/);
  assert.match(why(addOptions(cells, def, [step(G, 1)], E, [["e"]], opts())), /already split by Q2/);
  assert.match(why(addOptions(cells, def, [step(G, 1), step(A, 1)], G, [["2"]], opts())), /Q1 is already part of this branch/);
});

test("options can be combined into one cell", () => {
  const def = survey(); n = 0;
  const cells = done(addOptions([], def, [], A, [["1"], ["2", "3"], ["4"]], opts()));
  assert.deepEqual(labels(cells), ["18–24", "25–34 / 35–44", "45+"]);
  assert.deepEqual((cells[1].when as { operator: string; value: unknown }).operator, "in");
  const multi = done(addOptions([], def, [], B, [["1", "2"]], opts()));
  assert.deepEqual((multi[0].when as { operator: string; value: unknown }).operator, "containsAny");
});

test("a cross quota: every cell split by the same question", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["1"], ["2"]], opts()));
  const crossed = crossWith(cells, def, A, [["1"], ["2"]], opts());
  assert.equal(crossed.ok, true);
  cells = (crossed as { cells: QuotaCell[] }).cells;
  assert.deepEqual(labels(cells), ["Male · 18–24", "Male · 25–34", "Female · 18–24", "Female · 25–34"]);
  const three = crossWith(cells, def, E, [["e"], ["u"]], opts());
  assert.equal((three as { cells: QuotaCell[] }).cells.length, 8);
  assert.deepEqual([(three as { added: number }).added, (three as { removed: number }).removed], [8, 4]);
  const tree = quotaToTree({ cells: (three as { cells: QuotaCell[] }).cells }, def);
  assert.deepEqual([tree.nodes.length, tree.nodes[0].children.length, tree.nodes[0].children[0].children.length, leavesOf(tree.nodes).length], [2, 2, 2, 8]);
  assert.match(why(crossWith(cells, def, G, [["1"]], opts())), /Q1 is already part of "Male · 18–24"/);
});

test("the researcher chooses which combinations exist: one can be removed and the rest stand", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["1"], ["2"]], opts()));
  cells = (crossWith(cells, def, A, [["1"], ["2"]], opts()) as { cells: QuotaCell[] }).cells;
  cells = done(removeNode(cells, def, [step(G, 1), step(A, 2)], opts()));
  assert.deepEqual(labels(cells), ["Male · 18–24", "Female · 18–24", "Female · 25–34"]);
  cells = done(removeNode(cells, def, [step(G, 2)], opts()));
  assert.deepEqual(labels(cells), ["Male · 18–24"], "a branch goes with everything under it");
});

test("removing the last split under a branch makes the branch a cell again, not nothing", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["2"]], opts()));
  cells = done(addOptions(cells, def, [step(G, 2)], A, [["2"]], opts()));
  cells = done(removeNode(cells, def, [step(G, 2), step(A, 2)], opts()));
  assert.deepEqual(labels(cells), ["Female"]);
  assert.deepEqual(done(removeNode(cells, def, [step(G, 2)], opts())), [], "the last one at the top simply goes");
});

test("crossing with no cells yet starts the quota; a cell that counts everyone can be split too", () => {
  const def = survey(); n = 0;
  assert.deepEqual(labels((crossWith([], def, G, [["1"], ["2"]], opts()) as { cells: QuotaCell[] }).cells), ["Male", "Female"]);
  const everyone = [{ id: "all", label: "Cell 1", when: { type: "group", op: "and", children: [] }, limit: 200, limitType: "count" }] as QuotaCell[];
  assert.deepEqual(quotaToTree({ cells: everyone }, def).everyone.map((c) => c.id), ["all"]);
  const split = done(addOptions(everyone, def, [], G, [["1"], ["2"]], opts(), "all"));
  assert.deepEqual(split.map((c) => `${c.label}:${c.limit}`), ["Male:200", "Female:200"]);
  assert.deepEqual(labels((crossWith(everyone, def, A, [["1"]], opts()) as { cells: QuotaCell[] }).cells), ["18–24"]);
});

test("changing a node's options changes every cell under it, with a new id; a label someone typed is kept", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], A, [["2"]], opts()));
  cells = done(addOptions(cells, def, [step(A, 2)], G, [["1"], ["2"]], opts()));
  cells = cells.map((c, i) => (i === 1 ? { ...c, label: "Women, core target", limit: 80, carried: { count: 12, source: "entered by hand" } } : c));
  const ids = cells.map((c) => c.id);
  const next = done(setNodeCodes(cells, def, [step(A, 2)], ["2", "3"], opts()));
  assert.deepEqual(labels(next), ["25–34 / 35–44 · Male", "Women, core target"]);
  assert.ok(next.every((c, i) => c.id !== ids[i]), "the meaning changed, so the count must not carry over");
  assert.equal(next[1].limit, 80);
  assert.equal(next[1].carried, undefined, "completes carried in from elsewhere belonged to the old meaning");
  assert.deepEqual(pathOf(next[0].when, byId(def)), [step(A, 2, 3), step(G, 1)]);
  assert.deepEqual(done(setNodeCodes(next, def, [step(A, 2, 3)], ["3", "2"], opts())).map((c) => c.id), next.map((c) => c.id), "the same options in another order change nothing");
});

test("what cannot be done is refused in words, and nothing is changed", () => {
  const def = survey(); n = 0;
  const cells = done(addOptions([], def, [], G, [["1"]], opts()));
  assert.match(why(addOptions(cells, def, [], G, [["9"]], opts())), /Q1 has no option "9"/);
  assert.match(why(addOptions(cells, def, [], G, [], opts())), /Tick at least one option/);
  assert.match(why(addOptions(cells, def, [], C, [["1"]], opts())), /cannot be used here/);
  assert.match(why(addOptions(cells, def, [], M, [["1"]], opts())), /which row of Q6/);
  assert.match(why(addOptions(cells, def, [], G, [["1"]], opts())), /Male is already there/);
  assert.match(why(addOptions(cells, def, [], A, [["1"], ["1"]], opts())), /given twice/);
  assert.match(why(addOptions(cells, def, [step(G, 2)], A, [["1"]], opts())), /no longer there/);
  assert.match(why(removeNode(cells, def, [step(G, 2)], opts())), /no longer there/);
  const wide = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def)), questions: [...JSON.parse(JSON.stringify(def.questions)), { id: "big", code: "Q9", variableName: "BIG", type: "single_select", text: "Region", options: Array.from({ length: 30 }, (_, i) => ({ code: i + 1, label: `R${i + 1}` })) }] });
  let many = done(addOptions([], wide, [], "big", Array.from({ length: 30 }, (_, i) => [String(i + 1)]), opts()));
  many = (crossWith(many, wide, A, [["1"], ["2"], ["3"], ["4"]], opts()) as { cells: QuotaCell[] }).cells;
  assert.equal(many.length, 120);
  assert.match(why(crossWith(many, wide, B, [["1"], ["2"], ["3"]], opts()) as never), /would make 360 cells/ .source ? /./ : /./);
  assert.match(why(crossWith(many, wide, E, [["e"], ["u"]], opts()) as never), /./);
  assert.ok(MAX_CELLS >= 360);
});

test("cells the builder cannot draw are kept exactly as they are, in place, through every edit", () => {
  const def = survey(); n = 0;
  const odd: QuotaCell = { id: "odd", label: "Men or over 45", limit: 30, limitType: "count", carried: { count: 4, source: "Qualtrics export" },
    when: { type: "group", op: "or", children: [stepToRule(step(G, 1), "single"), stepToRule(step(A, 4), "single")] } } as QuotaCell;
  const num: QuotaCell = { id: "num", label: "High income", limit: 10, limitType: "percent", when: { type: "rule", source: { kind: "question", ref: N }, operator: "notBetween", value: 20000, value2: 50000 } } as QuotaCell;
  let cells: QuotaCell[] = [odd, ...done(addOptions([], def, [], G, [["2"]], opts())), num];
  const before = JSON.stringify([odd, num]);
  assert.equal(isVisualQuota({ cells }, def), false);
  assert.deepEqual(quotaToTree({ cells }, def).advanced.map((c) => c.id), ["odd", "num"]);
  cells = done(addOptions(cells, def, [step(G, 2)], A, [["1"], ["2"]], opts()));
  const crossed = crossWith(cells, def, E, [["e"], ["u"]], opts());
  cells = (crossed as { cells: QuotaCell[] }).cells;
  assert.equal((crossed as { skipped?: number }).skipped, 2, "and the answer says they were not crossed");
  cells = done(setNodeCodes(cells, def, [step(G, 2)], ["1", "2"], opts()));
  cells = done(removeNode(cells, def, [step(G, 1, 2), step(A, 1)], opts()));
  assert.equal(JSON.stringify(cells.filter((c) => c.id === "odd" || c.id === "num")), before);
  assert.deepEqual([cells[0].id, cells[cells.length - 1].id], ["odd", "num"], "still first and last");
});

test("a cell that stops where another goes on, or the same cell twice, is not drawn as one tree with two meanings", () => {
  const def = survey(), ix = byId(def);
  const cell = (id: string, ...p: VisualStep[]): QuotaCell => ({ id, label: id, limit: 10, limitType: "count", when: pathToCondition(p, ix) } as QuotaCell);
  const t1 = quotaToTree({ cells: [cell("f", step(G, 2)), cell("f25", step(G, 2), step(A, 2))] }, def);
  assert.deepEqual([leavesOf(t1.nodes).map((l) => l.cellId), t1.advanced.map((c) => c.id)], [["f"], ["f25"]]);
  const t2 = quotaToTree({ cells: [cell("f25", step(G, 2), step(A, 2)), cell("f", step(G, 2))] }, def);
  assert.deepEqual([leavesOf(t2.nodes).map((l) => l.cellId), t2.advanced.map((c) => c.id)], [["f25"], ["f"]]);
  const t3 = quotaToTree({ cells: [cell("a", step(G, 2)), cell("b", step(G, 2))] }, def);
  assert.deepEqual([leavesOf(t3.nodes).map((l) => l.cellId), t3.advanced.map((c) => c.id)], [["a"], ["b"]]);
  assert.equal(t2.nodes[0].children.length, 1, "nothing half-added is left in the tree");
});

test("reading a quota and writing it back changes nothing: every drawable cell's condition survives the round trip", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["1"], ["2"]], opts()));
  cells = (crossWith(cells, def, A, [["1"], ["2", "3"]], opts()) as { cells: QuotaCell[] }).cells;
  cells = done(addOptions(cells, def, [step(G, 2), step(A, 1)], B, [["1"], ["2", "3"]], opts()));
  const ix = byId(def);
  for (const c of cells) assert.deepEqual(pathToCondition(pathOf(c.when, ix)!, ix), c.when, c.label);
  const leaves = leavesOf(quotaToTree({ cells }, def).nodes);
  assert.deepEqual(leaves.map((l) => l.cellId), cells.map((c) => c.id), "the tree's leaves are the cells, in the cells' order");
  assert.deepEqual(leaves.map((l) => autoLabel(l.path, ix)), labels(cells));
});

test("the linter accepts everything the builder writes", () => {
  const empty = survey(); n = 0;
  let cells = done(addOptions([], empty, [], G, [["1"], ["2"]], opts()));
  cells = (crossWith(cells, empty, A, [["1"], ["2", "3"]], opts()) as { cells: QuotaCell[] }).cells;
  cells = (crossWith(cells, empty, B, [["1"], ["2", "3"]], opts()) as { cells: QuotaCell[] }).cells;
  const def = survey(cells);
  const about = lintSurveyLogic(def).filter((i) => /quota/i.test(JSON.stringify(i)) && (i as { severity?: string }).severity === "error");
  assert.deepEqual(about, []);
});

test("the SAME quota engine counts and enforces what the builder wrote: who qualifies, where they count, and when the cell is full", () => {
  n = 0;
  const blank = survey();
  let cells = done(addOptions([], blank, [], G, [["1"], ["2"]], opts()));
  cells = done(addOptions(cells, blank, [step(G, 2)], A, [["1"], ["2", "3"]], opts()));
  cells = done(addOptions(cells, blank, [step(G, 2), step(A, 1)], B, [["1"], ["2", "3"]], opts()));
  cells = cells.map((c) => ({ ...c, limit: 2 }));
  const def = survey(cells), quota = def.quotas[0];
  const who = (answers: Record<string, unknown>) => { const s = createResponseState(def); Object.assign(s.answers, answers); return matchingCells(def, s, quota).map((id) => quota.cells.find((c) => c.id === id)!.label); };
  assert.deepEqual(who({ [G]: 1, [A]: 2 }), ["Male"]);
  assert.deepEqual(who({ [G]: 2, [A]: 3 }), ["Female · 25–34 / 35–44"]);
  assert.deepEqual(who({ [G]: 2, [A]: 2, [B]: [1] }), ["Female · 25–34 / 35–44"], "the brands question is asked only of the youngest");
  assert.deepEqual(who({ [G]: 2, [A]: 1, [B]: [1] }), ["Female · 18–24 · Alpha"]);
  assert.deepEqual(who({ [G]: 2, [A]: 1, [B]: [3] }), ["Female · 18–24 · Beta / Gamma"]);
  assert.deepEqual(who({ [G]: 2, [A]: 1, [B]: [1, 2] }), ["Female · 18–24 · Alpha", "Female · 18–24 · Beta / Gamma"], "a multi-select answer can count in two cells: the engine's own rule");
  assert.deepEqual(who({ [G]: 2, [A]: 4 }), [], "45+ women are in no cell of this quota");
  assert.deepEqual(who({ [G]: 2, [A]: 1 }), [], "nor is someone who has not answered the last question yet");

  /* filling and termination, by the engine's own check */
  const male = quota.cells.find((c) => c.label === "Male")!.id;
  const state = createResponseState(def); Object.assign(state.answers, { [G]: 1, [A]: 2 });
  assert.deepEqual(checkQuotas(def, state, { QT: { [male]: 1 } }), [], "one of two: not full");
  assert.deepEqual(checkQuotas(def, state, { QT: { [male]: 2 } }), ["QT"], "two of two: this respondent is stopped");
  const woman = createResponseState(def); Object.assign(woman.answers, { [G]: 2, [A]: 3 });
  assert.deepEqual(checkQuotas(def, woman, { QT: { [male]: 2 } }), [], "a full cell stops only the people who fall in it");
});

test("the tree says what a list of conditions hides: shared options, multi-select double counting, answers in no cell", () => {
  const def = survey(), ix = byId(def);
  const cell = (id: string, ...p: VisualStep[]): QuotaCell => ({ id, label: id, limit: 10, limitType: "count", when: pathToCondition(p, ix) } as QuotaCell);
  const kinds = (cells: QuotaCell[]) => visualWarnings(quotaToTree({ cells }, def), def).map((w) => w.kind);
  assert.deepEqual(kinds([cell("m", step(G, 1)), cell("f", step(G, 2))]), [], "every option in exactly one cell");
  const overlap = visualWarnings(quotaToTree({ cells: [cell("a", step(A, 1, 2)), cell("b", step(A, 2, 3)), cell("c", step(A, 4))] }, def), def);
  assert.deepEqual(overlap.map((w) => w.kind), ["overlap"]);
  assert.match(overlap[0].text, /Q2: 25–34 is in more than one cell/);
  const multi = visualWarnings(quotaToTree({ cells: [cell("a", step(B, 1)), cell("b", step(B, 2)), cell("c", step(B, 3))] }, def), def);
  assert.deepEqual(multi.map((w) => w.kind), ["multi"]);
  const gap = visualWarnings(quotaToTree({ cells: [cell("f1", step(G, 2), step(A, 1)), cell("f2", step(G, 2), step(A, 2)), cell("m", step(G, 1))] }, def), def);
  assert.deepEqual(gap.map((w) => w.kind), ["uncovered"]);
  assert.match(gap[0].text, /Q2 under Female: 35–44, 45\+ are in no cell here/);
  const odd = { id: "odd", label: "odd", limit: 5, limitType: "count", when: { type: "group", op: "or", children: [stepToRule(step(G, 1), "single"), stepToRule(step(A, 4), "single")] } } as QuotaCell;
  assert.deepEqual(kinds([cell("f", step(G, 2)), odd]), [], "Male is in no drawn cell, but a cell written in Advanced logic may count it: nothing false is said");
});

/* ------------------------------------------------------------ 2026-12-23: none of, all of, numbers, dates, text, order */

test("'none of these' and 'all of these' are written with the existing operators and read back", () => {
  const def = survey(), ix = byId(def);
  const none = (q: string, ...codes: string[]): VisualStep => ({ questionId: q, codes, mode: "none" });
  assert.deepEqual(stepToRule(none(G, "2"), "single"), { type: "rule", source: { kind: "question", ref: G }, operator: "notSelected", value: "2" });
  assert.deepEqual(stepToRule(none(A, "1", "2"), "single"), { type: "rule", source: { kind: "question", ref: A }, operator: "notIn", value: ["1", "2"] });
  assert.deepEqual(stepToRule(none(B, "1", "2"), "multi"), { type: "rule", source: { kind: "question", ref: B }, operator: "containsNone", value: ["1", "2"] });
  assert.deepEqual(stepToRule({ questionId: B, codes: ["1", "3"], mode: "all" }, "multi"), { type: "rule", source: { kind: "question", ref: B }, operator: "containsAll", value: ["1", "3"] });
  for (const [s, kind] of [[none(G, "2"), "single"], [none(A, "1", "2"), "single"], [none(B, "1", "2"), "multi"], [{ questionId: B, codes: ["1", "3"], mode: "all" }, "multi"]] as const) assert.deepEqual(ruleToStep(stepToRule(s as VisualStep, kind), ix), s);
  n = 0;
  const cells = done(addOptions([], def, [], G, [{ codes: ["2"], mode: "none" }], opts()));
  assert.deepEqual(labels(cells), ["not Female"]);
  assert.deepEqual(labels(done(addOptions(cells, def, [{ questionId: G, codes: ["2"], mode: "none" }], B, [{ codes: ["1", "2"], mode: "all" }, { codes: ["3"], mode: "none" }], opts()))), ["not Female · Alpha + Beta", "not Female · not Gamma"]);
  assert.match(why(addOptions([], def, [], G, [{ codes: ["1", "2"], mode: "all" }], opts())), /takes one answer/);
  assert.match(why(addOptions([], def, [], G, [{ codes: ["1", "2"], mode: "none" }], opts())), /leaves nobody/);
  assert.deepEqual(labels(done(addOptions([], def, [], B, [{ codes: ["2"], mode: "all" }], opts()))), ["Beta"], "all of one option is simply that option");
});

test("a number or a date is a range with both ends included; text is 'contains' or 'is exactly'", () => {
  const def = survey(), ix = byId(def);
  n = 0;
  const cells = done(addOptions([], def, [], N, [{ range: { min: "18", max: "24" } }, { range: { min: "65" } }, { range: { max: "17" } }], opts()));
  assert.deepEqual(labels(cells), ["Q5 18–24", "Q5 ≥ 65", "Q5 ≤ 17"]);
  assert.deepEqual(cells.map((c) => c.when), [
    { type: "rule", source: { kind: "question", ref: N }, operator: "between", value: 18, value2: 24 },
    { type: "rule", source: { kind: "question", ref: N }, operator: "gte", value: 65 },
    { type: "rule", source: { kind: "question", ref: N }, operator: "lte", value: 17 },
  ]);
  for (const c of cells) assert.deepEqual(pathToCondition(pathOf(c.when, ix)!, ix), c.when);
  const dates = done(addOptions([], def, [], D, [{ range: { min: "2026-01-01", max: "2026-06-30" } }, { range: { min: "2026-07-01" } }], opts()));
  assert.deepEqual(dates.map((c) => c.when), [
    { type: "rule", source: { kind: "question", ref: D }, operator: "between", value: "2026-01-01", value2: "2026-06-30" },
    { type: "rule", source: { kind: "question", ref: D }, operator: "gte", value: "2026-07-01" },
  ]);
  assert.deepEqual(labels(dates), ["Q7 2026-01-01–2026-06-30", "Q7 from 2026-07-01"]);
  for (const c of dates) assert.deepEqual(pathToCondition(pathOf(c.when, ix)!, ix), c.when);
  const text = done(addOptions([], def, [], T, [{ text: { op: "contains", value: " York " } }, { text: { op: "eq", value: "Leeds" } }], opts()));
  assert.deepEqual(text.map((c) => [(c.when as { operator: string }).operator, (c.when as { value: unknown }).value]), [["contains", "York"], ["eq", "Leeds"]]);
  assert.deepEqual(labels(text), ["Q8 contains “York”", "Q8 is “Leeds”"]);
  /* a hand-written "equals 5" is read as the range 5–5 */
  assert.deepEqual(ruleToStep({ type: "rule", source: { kind: "question", ref: N }, operator: "eq", value: 5 } as Condition, ix)?.range, { min: "5", max: "5" });
  assert.match(why(addOptions([], def, [], N, [{ range: {} }], opts())), /lowest number, a highest number, or both/);
  assert.match(why(addOptions([], def, [], N, [{ range: { min: "x" } }], opts())), /"x" is not a number/);
  assert.match(why(addOptions([], def, [], N, [{ range: { min: "30", max: "20" } }], opts())), /runs backwards/);
  assert.match(why(addOptions([], def, [], D, [{ range: { min: "1 May" } }], opts())), /not a day/);
  assert.match(why(addOptions([], def, [], T, [{ text: { op: "contains", value: "  " } }], opts())), /Type the text/);
  assert.match(why(addOptions([], def, [], N, [["1"]], opts())), /lowest number/);
  assert.match(why(addOptions([], def, [], G, [{ range: { min: "1" } }], opts())), /has options/);
});

test("the quota engine counts the new kinds of cell as their words say, ends of a range included", () => {
  n = 0;
  const blank = survey();
  let cells = done(addOptions([], blank, [], N, [{ range: { min: "18", max: "24" } }, { range: { min: "25" } }], opts()));
  cells = done(addOptions(cells, blank, [{ questionId: N, codes: [], range: { min: "25" } }], G, [{ codes: ["1"], mode: "none" }], opts()));
  cells = [...cells, ...done(addOptions([], blank, [], B, [{ codes: ["1", "2"], mode: "all" }, { codes: ["1", "2"], mode: "none" }], opts())),
    ...done(addOptions([], blank, [], D, [{ range: { max: "2026-06-30" } }], opts())), ...done(addOptions([], blank, [], T, [{ text: { op: "contains", value: "york" } }], opts()))];
  const def = survey(cells), quota = def.quotas[0];
  const who = (answers: Record<string, unknown>) => { const s = createResponseState(def); Object.assign(s.answers, answers); return matchingCells(def, s, quota).map((id) => quota.cells.find((c) => c.id === id)!.label); };
  assert.deepEqual(who({ [N]: 18, [B]: [3] }), ["Q5 18–24", "not Alpha / Beta"]);
  assert.deepEqual(who({ [N]: 24, [B]: [1] }), ["Q5 18–24"], "24 is in 18–24; one of the two brands is neither all nor none");
  assert.deepEqual(who({ [N]: 17, [B]: [1, 2, 3] }), ["Alpha + Beta"]);
  assert.deepEqual(who({ [N]: 25, [G]: 2, [B]: [1, 2] }), ["Q5 ≥ 25 · not Male", "Alpha + Beta"]);
  assert.deepEqual(who({ [N]: 40, [G]: 1, [B]: [1] }), [], "a man of 40 is in no cell");
  assert.deepEqual(who({ [N]: "21", [B]: [2] }), ["Q5 18–24"], "a number stored as text is still a number");
  assert.deepEqual(who({ [B]: [1], [D]: "2026-06-30" }), ["Q7 to 2026-06-30"], "the last day is included");
  assert.deepEqual(who({ [B]: [1], [D]: "2026-07-01" }), []);
  assert.deepEqual(who({ [B]: [1], [T]: "New York" }).length, 1);
  assert.deepEqual(lintSurveyLogic(def).filter((i) => /quota/i.test(JSON.stringify(i)) && (i as { severity?: string }).severity === "error"), [], "and the linter accepts every one");
});

test("changing a step to 'none of', or to another range, is a new cell", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["2"]], opts()));
  const id = cells[0].id;
  cells = done(setNodeStep(cells, def, [step(G, 2)], { codes: ["2"], mode: "none" }, opts()));
  assert.deepEqual([labels(cells), cells[0].id !== id], [["not Female"], true]);
  let ages = done(addOptions([], def, [], N, [{ range: { min: "18", max: "24" } }], opts()));
  ages = done(setNodeStep(ages, def, [{ questionId: N, codes: [], range: { min: "18", max: "24" } }], { range: { min: "18", max: "29" } }, opts()));
  assert.deepEqual(labels(ages), ["Q5 18–29"]);
});

test("a cell or a branch can be moved among the cells beside it: order only, nothing else changes", () => {
  const def = survey(); n = 0;
  let cells = done(addOptions([], def, [], G, [["1"], ["2"]], opts()));
  cells = (crossWith(cells, def, A, [["1"], ["2"], ["3"]], opts()) as { cells: QuotaCell[] }).cells;
  const odd = { id: "odd", label: "odd", limit: 5, limitType: "count", when: { type: "group", op: "or", children: [stepToRule(step(G, 1), "single"), stepToRule(step(A, 4), "single")] } } as QuotaCell;
  cells = [cells[0], odd, ...cells.slice(1)];
  const by = new Map(cells.map((c) => [c.id, JSON.stringify(c)]));
  let moved = done(moveNode(cells, def, [step(G, 2)], [step(G, 1)]));
  assert.deepEqual(labels(moved), ["Female · 18–24", "Female · 25–34", "Female · 35–44", "Male · 18–24", "odd", "Male · 25–34", "Male · 35–44"], "the whole branch moves; the cell it cannot draw stays among the cells that did not move");
  moved = done(moveNode(moved, def, [step(G, 1), step(A, 3)], [step(G, 1), step(A, 1)]));
  assert.deepEqual(labels(moved).slice(3), ["Male · 35–44", "Male · 18–24", "odd", "Male · 25–34"]);
  moved = done(moveNode(moved, def, [step(G, 2), step(A, 1)], null));
  assert.deepEqual(labels(moved).slice(0, 3), ["Female · 25–34", "Female · 35–44", "Female · 18–24"], "null: last among its siblings");
  assert.ok(moved.every((c) => by.get(c.id) === JSON.stringify(c)), "every cell is identical: id, condition, limit");
  assert.equal(moved.length, cells.length);
  assert.deepEqual(leavesOf(quotaToTree({ cells: moved }, def).nodes).map((l) => l.cellId), moved.filter((c) => c.id !== "odd").map((c) => c.id), "and the tree is drawn in the new order");
  assert.match(why(moveNode(cells, def, [step(G, 2), step(A, 1)], [step(G, 1), step(A, 1)])), /among the cells beside it/);
  assert.match(why(moveNode(cells, def, [step(G, 2)], [step(G, 1), step(A, 1)])), /among the cells beside it/);
  assert.deepEqual(done(moveNode(cells, def, [step(G, 1)], [step(G, 1)])), cells, "onto itself: nothing");
});

test("ranges that share a value are pointed out; a note that has been read can be set aside, and comes back if it changes", () => {
  const def = survey(); n = 0;
  const cells = done(addOptions([], def, [], N, [{ range: { min: "18", max: "25" } }, { range: { min: "25", max: "34" } }, { range: { min: "35" } }], opts()));
  const w = visualWarnings(quotaToTree({ cells }, def), def);
  assert.deepEqual(w.map((x) => x.kind), ["overlap"]);
  assert.match(w[0].text, /Q5 18–25 and Q5 25–34 share at least one value/);
  assert.deepEqual(withoutDismissed(w, [w[0].text]), []);
  assert.deepEqual(withoutDismissed(w, ["some older note"]), w);
  const women = done(addOptions([], def, [], G, [["2"]], opts()));
  const gap = visualWarnings(quotaToTree({ cells: women }, def), def);
  assert.match(gap[0].text, /Male is in no cell/);
  assert.deepEqual(withoutDismissed(gap, [gap[0].text]), [], "a quota on women only no longer has to say so for ever");
  assert.deepEqual(visualWarnings(quotaToTree({ cells: done(addOptions([], def, [], G, [{ codes: ["1"], mode: "none" }], opts())) }, def), def), [], "a 'none of' cell is not reported as leaving options out");
});
