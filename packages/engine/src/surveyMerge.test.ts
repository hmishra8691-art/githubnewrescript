import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { diffSurveys } from "./surveyActions.js";
import { diffLines, merge3List, mergeSurveys } from "./surveyMerge.js";

/* P8 — two people's changes to one questionnaire, merged at the level a person edits at. */
const rule = (ref: string, value: unknown) => ({ type: "rule", source: { kind: "question", ref }, operator: "selected", value });
const base = () => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Brand study", version: "1.0", schemaVersion: 1, status: "draft" },
  questions: [
    { id: "q1", code: "Q1", variableName: "Q1", type: "single_select", text: "Do you own a car?", options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }] },
    { id: "q2", code: "Q2", variableName: "Q2", type: "multi_select", text: "Which brands do you know?", options: [{ code: 1, label: "Acme" }, { code: 2, label: "Bolt" }, { code: 3, label: "Corva" }] },
    { id: "q3", code: "Q3", variableName: "Q3", type: "numeric", text: "How old are you?" },
    { id: "q4", code: "Q4", variableName: "Q4", type: "open_text", text: "Anything else?" },
  ],
  flow: [
    { type: "page", id: "p1", questionIds: ["q1", "q2"] },
    { type: "page", id: "p2", questionIds: ["q3", "q4"] },
    { type: "end", id: "e", status: "complete" },
  ],
});
type Def = ReturnType<typeof base>;
const edit = (f: (d: Def) => void): Def => { const d = structuredClone(base()); f(d); return SurveyDefinition.parse(d); };
const q = (d: Def, id: string) => d.questions.find((x) => x.id === id)!;
const page = (d: Def, id: string) => (d.flow as { id: string; questionIds: string[] }[]).find((p) => p.id === id)!;

test("a list merged three ways: removals, insertions that keep their neighbour, and a move", () => {
  assert.deepEqual(merge3List(["a", "b", "c"], ["a", "b", "c"], ["a", "c"]), ["a", "c"]);
  assert.deepEqual(merge3List(["a", "b", "c"], ["a", "x", "b", "c"], ["a", "b", "y", "c"]), ["a", "x", "b", "y", "c"]);
  assert.deepEqual(merge3List(["a", "b"], ["a", "m", "b"], ["a", "t", "b"]), ["a", "t", "m", "b"], "both inserted after a: both are kept");
  assert.deepEqual(merge3List(["a", "b", "c"], ["a", "b", "c"], ["c", "a", "b"]), ["c", "a", "b"], "theirs moved c to the front");
  assert.deepEqual(merge3List(["a", "b", "c"], ["b", "a", "c"], ["a", "b", "c"]), ["b", "a", "c"], "mine's own move is kept");
  assert.deepEqual(merge3List(["a", "b"], ["a"], ["a", "b", "n"]), ["a", "n"], "what mine removed stays removed");
});

test("different fields of one question, different answers of one list, and different questions all merge without a conflict", () => {
  const mine = edit((d) => { q(d, "q1").text = "Do you own or lease a car?"; q(d, "q2").options![0]!.label = "Acme Motors"; });
  const theirs = edit((d) => { q(d, "q1").required = true; q(d, "q2").options!.push({ code: 4, label: "Dune" } as never); q(d, "q3").text = "What is your age?"; });
  const r = mergeSurveys(base(), mine, theirs);
  assert.equal(r.ok, true);
  assert.deepEqual(r.conflicts, []);
  const d = r.def!;
  assert.equal(q(d, "q1").text, "Do you own or lease a car?");
  assert.equal(q(d, "q1").required, true);
  assert.deepEqual(q(d, "q2").options!.map((o) => o.label), ["Acme Motors", "Bolt", "Corva", "Dune"]);
  assert.equal(q(d, "q3").text, "What is your age?");
  /* what came in is theirs' three changes, and none of mine */
  const lines = diffLines(r.broughtIn!);
  assert.deepEqual(lines.map((l) => l.where).sort(), ["Q1", "Q2", "Q3"]);
  assert.ok(lines.every((l) => l.kind === "changed"));
});

test("the same field changed two ways is a conflict: mine is kept, and both values are shown", () => {
  const mine = edit((d) => { q(d, "q1").text = "Do you have a car?"; });
  const theirs = edit((d) => { q(d, "q1").text = "Is there a car in your household?"; q(d, "q3").required = true; });
  const r = mergeSurveys(base(), mine, theirs);
  assert.equal(r.ok, true);
  assert.deepEqual(r.conflicts, [{ where: "Q1", what: "wording", mine: "Do you have a car?", theirs: "Is there a car in your household?", kept: "mine" }]);
  assert.equal(q(r.def!, "q1").text, "Do you have a car?");
  assert.equal(q(r.def!, "q3").required, true, "the rest of theirs still comes in");
  assert.equal(q(mergeSurveys(base(), mine, theirs, { prefer: "theirs" }).def!, "q1").text, "Is there a car in your household?");
  /* the same change made by both is not a conflict */
  assert.deepEqual(mergeSurveys(base(), mine, mine).conflicts, []);
});

test("a question added by each side lands where its author put it, and a new page comes with its questions", () => {
  const mine = edit((d) => { d.questions.push({ ...q(d, "q4"), id: "qm", code: "QM", variableName: "QM", text: "Mine" }); page(d, "p1").questionIds.push("qm"); });
  const theirs = edit((d) => {
    d.questions.push({ ...q(d, "q4"), id: "qt", code: "QT", variableName: "QT", text: "Theirs" }, { ...q(d, "q4"), id: "qn", code: "QN", variableName: "QN", text: "On a new page" });
    page(d, "p2").questionIds.unshift("qt");
    (d.flow as unknown[]).splice(2, 0, { type: "page", id: "p3", questionIds: ["qn"] });
  });
  const r = mergeSurveys(base(), mine, theirs);
  assert.equal(r.ok, true);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual((r.def!.flow as { id: string; questionIds?: string[] }[]).map((n) => [n.id, (n.questionIds ?? []).join(",")]), [["p1", "q1,q2,qm"], ["p2", "qt,q3,q4"], ["p3", "qn"], ["e", ""]]);
  assert.equal(r.def!.questions.length, 7);
});

test("theirs moved a question to another page while mine reworded it: both happen", () => {
  const mine = edit((d) => { q(d, "q2").text = "Which of these brands have you heard of?"; });
  const theirs = edit((d) => { page(d, "p1").questionIds = ["q1"]; page(d, "p2").questionIds = ["q3", "q2", "q4"]; });
  const r = mergeSurveys(base(), mine, theirs);
  assert.deepEqual(page(r.def!, "p1").questionIds, ["q1"]);
  assert.deepEqual(page(r.def!, "p2").questionIds, ["q3", "q2", "q4"]);
  assert.equal(q(r.def!, "q2").text, "Which of these brands have you heard of?");
  assert.deepEqual(r.conflicts, []);
});

test("removed by one and changed by the other is a conflict; removed by one and untouched by the other is just removed", () => {
  const removed = edit((d) => { d.questions = d.questions.filter((x) => x.id !== "q4"); page(d, "p2").questionIds = ["q3"]; });
  const reworded = edit((d) => { q(d, "q4").text = "Any final comments?"; });
  const keepMine = mergeSurveys(base(), reworded, removed);
  assert.deepEqual(keepMine.conflicts.map((c) => [c.where, c.mine, c.theirs]), [["Q4", "changed", "removed"]]);
  assert.ok(keepMine.def!.questions.some((x) => x.id === "q4"));
  assert.ok(page(keepMine.def!, "p2").questionIds.includes("q4"), "a question that is kept stays on its page");
  const mineRemoved = mergeSurveys(base(), removed, reworded);
  assert.deepEqual(mineRemoved.conflicts.map((c) => [c.where, c.mine, c.theirs]), [["Q4", "removed", "changed"]]);
  assert.ok(!mineRemoved.def!.questions.some((x) => x.id === "q4"));
  const clean = mergeSurveys(base(), edit((d) => { q(d, "q1").required = true; }), removed);
  assert.deepEqual(clean.conflicts, []);
  assert.ok(!clean.def!.questions.some((x) => x.id === "q4"));
  assert.deepEqual(page(clean.def!, "p2").questionIds, ["q3"]);
});

test("logic and a branch added by one side arrive whole; nothing is merged into a survey that cannot run", () => {
  const theirs = edit((d) => {
    q(d, "q3").displayLogic = rule("q1", 1) as never;
    (d.flow as unknown[]).splice(1, 0, { type: "branch", id: "b1", title: "No car", branches: [{ id: "a1", label: "No car", when: rule("q1", 2), children: [{ type: "end", id: "e_s", status: "screened" }] }] });
  });
  const mine = edit((d) => { q(d, "q4").required = true; });
  const r = mergeSurveys(base(), mine, theirs);
  assert.equal(r.ok, true);
  assert.deepEqual((r.def!.flow as { id: string }[]).map((n) => n.id), ["p1", "b1", "p2", "e"]);
  assert.ok(q(r.def!, "q3").displayLogic);
  assert.equal(q(r.def!, "q4").required, true);
  /* inputs are untouched */
  assert.equal((mine.flow as unknown[]).length, 3);
  /* nothing to bring in */
  const none = mergeSurveys(base(), mine, base());
  assert.equal(none.def, mine);
  assert.match(none.notes[0]!, /nothing to bring in/);
});

test("the diff as lines: added, removed, changed by field, moved", () => {
  const after = edit((d) => {
    q(d, "q1").text = "Do you own or lease a car?";
    d.questions = d.questions.filter((x) => x.id !== "q4");
    d.questions.push({ ...q(d, "q3"), id: "q5", code: "Q5", variableName: "Q5", text: "How many cars?" });
    page(d, "p2").questionIds = ["q5", "q3"];
    page(d, "p1").questionIds = ["q2", "q1"];
  });
  const lines = diffLines(diffSurveys(base(), after));
  const of = (kind: string) => lines.filter((l) => l.kind === kind).map((l) => l.where);
  assert.deepEqual(of("added"), ["Q5"]);
  assert.deepEqual(of("removed"), ["Q4"]);
  assert.ok(lines.some((l) => l.kind === "changed" && l.where === "Q1" && /^Text: Do you own a car\? → Do you own or lease a car\?$/.test(l.text)), JSON.stringify(lines));
  assert.equal(of("moved").length, 1);
  assert.deepEqual(diffLines(diffSurveys(base(), base())), []);
});

test("the identities: nothing of theirs → mine; nothing of mine → theirs; the same on both sides → that", () => {
  const changes: ((d: Def) => void)[] = [
    (d) => { q(d, "q1").text = "A"; },
    (d) => { q(d, "q2").options!.reverse(); },
    (d) => { page(d, "p1").questionIds = ["q2"]; page(d, "p2").questionIds = ["q1", "q3", "q4"]; },
    (d) => { d.questions = d.questions.filter((x) => x.id !== "q3"); page(d, "p2").questionIds = ["q4"]; },
    (d) => { (d.flow as unknown[]).splice(1, 0, { type: "page", id: "px", questionIds: [] }); d.meta.title = "Renamed"; },
  ];
  for (const [i, c] of changes.entries()) {
    const x = edit(c);
    assert.deepEqual(mergeSurveys(base(), base(), x).def, x, `change ${i}: taken whole when mine did nothing`);
    assert.deepEqual(mergeSurveys(base(), x, base()).def, x, `change ${i}: kept when theirs did nothing`);
    const both = mergeSurveys(base(), x, x);
    assert.deepEqual(both.def, x, `change ${i}: the same on both sides`);
    assert.deepEqual(both.conflicts, []);
  }
  /* every pair of different changes merges into a survey that parses, with each question on at most one page */
  for (const [i, a] of changes.entries()) for (const [j, b] of changes.entries()) {
    if (i === j) continue;
    const r = mergeSurveys(base(), edit(a), edit(b));
    if (!r.ok) { assert.ok(r.problem, `pair ${i},${j} says why`); continue; }
    const placed = (r.def!.flow as { questionIds?: string[] }[]).flatMap((n) => n.questionIds ?? []);
    assert.equal(new Set(placed).size, placed.length, `pair ${i},${j}: no question twice`);
    assert.ok(placed.every((id) => r.def!.questions.some((x) => x.id === id)), `pair ${i},${j}: every placed question exists`);
  }
});
