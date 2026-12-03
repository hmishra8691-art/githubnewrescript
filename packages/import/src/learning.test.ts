import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import type { Clarification, Decision } from "./clarify.js";
import { decisionsFromAnswers, usualFor, applyLessons, choiceInWords, choiceSignature, lessonsFromDecisions, lessonsFromEdits, mergeLessons, readLesson, settled, sourceTypeOf, typeHints, type Lesson } from "./learning.js";

/* I11 — what a workspace chose on earlier imports, used on the next one. */
const clar = (id: string, kind: Clarification["kind"], rec: Decision | null, alts: Decision[]): Clarification => ({
  id, kind, question: `About ${id}?`, evidence: "RANDOMIZE", location: id, questionId: "q1",
  recommended: rec ? { label: `rec ${rec.type}`, decision: rec } : null, alternatives: alts.map((d) => ({ label: `alt ${d.type}`, decision: d })),
});
const R = (id: string, mode: "all" | "fix_special" | "none"): Decision => ({ id, type: "randomize", questionId: "q1", mode });
const keep = (id: string): Decision => ({ id, type: "keep" });

test("an answer that is a general choice is a lesson; one that only means something in its survey is not kept", () => {
  const cs = [clar("c1", "randomize_scope", R("c1", "fix_special"), [R("c1", "all")]), clar("c2", "missing_condition", null, [])];
  const { lessons, notGeneral } = lessonsFromDecisions(cs, [R("c1", "all"), { id: "c2", type: "display", questionId: "q2", when: { t: "const", value: true } as never }, R("zz", "none")], "Qualtrics");
  assert.deepEqual(lessons, [{ key: "clarification:randomize_scope:qualtrics", kind: "clarification", choices: { "randomize:all": 1 }, seen: 1 }]);
  assert.equal(notGeneral, 1);
  assert.equal(choiceSignature({ id: "x", type: "skip", questionId: "q", when: {} as never, to: {} as never }), null);
  assert.equal(choiceInWords("randomize:fix_special"), "shuffle and keep the special answers in place");
});

test("one answer is not a habit; two the same are; a split is not", () => {
  const one: Lesson = { key: "k", kind: "clarification", choices: { "randomize:all": 1 }, seen: 1 };
  assert.equal(settled(one), null);
  const two = mergeLessons([one], [one]);
  assert.deepEqual(settled(two[0]), { key: "k", choice: "randomize:all", times: 2, of: 2 });
  const split = mergeLessons(two, [{ key: "k", kind: "clarification", choices: { "randomize:none": 2 }, seen: 2 }]);
  assert.equal(settled(split[0]), null, "2 of 4 is not most of the time");
  const mostly = mergeLessons(two, [{ key: "k", kind: "clarification", choices: { "randomize:all": 2, "randomize:none": 1 }, seen: 3 }]);
  assert.deepEqual(settled(mostly[0]), { key: "k", choice: "randomize:all", times: 4, of: 5 });
  assert.equal(one.seen, 1, "merging does not change what it was given");
});

test("on the next import the usual answer is offered first, and the importer's own stays in the list", () => {
  const lessons: Lesson[] = [{ key: "clarification:randomize_scope:qualtrics", kind: "clarification", choices: { "randomize:all": 3 }, seen: 3 }];
  const c = clar("c9", "randomize_scope", R("c9", "fix_special"), [R("c9", "all"), keep("c9")]);
  const { clarifications: [out], used } = applyLessons([c], lessons, "qualtrics");
  assert.equal(out!.recommended!.decision.type === "randomize" && out!.recommended!.decision.mode, "all");
  assert.equal(out!.because, "You chose this 3 of 3 times on earlier imports.");
  assert.deepEqual(out!.learned, { times: 3, of: 3 });
  assert.deepEqual(out!.alternatives.map((a) => choiceSignature(a.decision)), ["randomize:fix_special", "keep"]);
  assert.equal(used.length, 1);
  assert.equal(c.recommended!.decision.type === "randomize" && c.recommended!.decision.mode, "fix_special", "the input is not changed");
  /* another platform's habits are not this one's; a kind with no option of that choice is left alone */
  assert.equal(applyLessons([c], lessons, "decipher").used.length, 0);
  const noSuch = clar("c8", "randomize_scope", R("c8", "fix_special"), [keep("c8")]);
  assert.equal(applyLessons([noSuch], lessons, "qualtrics").clarifications[0], noSuch);
  /* when history agrees with the importer, the reason says both */
  const agree = applyLessons([clar("c7", "randomize_scope", R("c7", "all"), [keep("c7")])], lessons, "qualtrics").clarifications[0]!;
  assert.equal(agree.recommended!.label, "rec randomize");
  assert.match(agree.because!, /You chose this 3 of 3 times/);
});

const def = (types: Record<string, string>, notes: Record<string, string> = {}) => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "T", version: "1", schemaVersion: 1, status: "draft" },
  questions: Object.entries(types).map(([id, type]) => ({ id, code: id.toUpperCase(), variableName: id.toUpperCase(), type, text: `Question ${id}`, notes: notes[id] ?? "Imported from qualtrics QID1 (TE/SL).", ...(type === "single_select" ? { options: [{ code: 1, label: "A" }, { code: 2, label: "B" }] } : {}) })),
  flow: [{ type: "page", id: "p", questionIds: Object.keys(types) }, { type: "end", id: "e", status: "complete" }],
});

test("a question whose type was changed after the import is a lesson, with the ones left alone counted beside it", () => {
  assert.equal(sourceTypeOf({ type: "open_text", notes: "Imported from qualtrics QID8 (TE/ESTB).\nmore" }), "TE/ESTB");
  assert.equal(sourceTypeOf({ type: "open_text", variant: "text.email" }), "text.email");
  const imported = def({ q1: "open_text", q2: "open_text", q3: "open_text", q4: "single_select", q5: "open_text" }, { q4: "Imported from qualtrics QID4 (MC/SAVR)." });
  const current = def({ q1: "numeric", q2: "numeric", q3: "open_text", q4: "single_select" });
  const r = lessonsFromEdits(imported, current, "qualtrics");
  assert.deepEqual(r.changes.map((c) => [c.code, c.importedAs, c.now]), [["Q1", "open_text", "numeric"], ["Q2", "open_text", "numeric"]]);
  assert.deepEqual(r.lessons, [{ key: "type:qualtrics:TE/SL:open_text", kind: "type_change", choices: { "to:numeric": 2, kept: 1 }, seen: 3 }]);
  assert.equal(r.unchanged, 2);
  assert.equal(r.removed, 1);
  assert.equal(settled(r.lessons[0]), null, "2 of 3 is under three quarters");
});

test("a kind the workspace has usually re-typed is pointed out on the next import, by question", () => {
  const lessons: Lesson[] = [{ key: "type:qualtrics:TE/SL:open_text", kind: "type_change", choices: { "to:numeric": 4, kept: 1 }, seen: 5 }, { key: "type:qualtrics:MC/SAVR:single_select", kind: "type_change", choices: { kept: 9 }, seen: 9 }];
  const next = def({ a1: "open_text", a2: "single_select", a3: "open_text" }, { a2: "Imported from qualtrics QID2 (MC/SAVR)." });
  const hints = typeHints(next, lessons, "qualtrics");
  assert.equal(hints.length, 1);
  assert.deepEqual(hints[0]!.questions.map((q) => q.code), ["A1", "A3"]);
  assert.equal(hints[0]!.sentence, "2 questions came across as open text from the source's TE/SL. On earlier imports you changed 4 of 5 such questions to numeric: check A1, A3.");
  assert.deepEqual(typeHints(next, lessons, "decipher"), []);
});

test("a stored lesson is rebuilt from its counts, and junk is dropped", () => {
  assert.deepEqual(readLesson({ key: "k", kind: "clarification", choices: { a: 2, b: "x", c: -1 }, seen: 99 }), { key: "k", kind: "clarification", choices: { a: 2 }, seen: 2 });
  assert.equal(readLesson({ key: "k", kind: "other", choices: { a: 1 } }), null);
  assert.equal(readLesson({ key: "k", kind: "clarification", choices: {} }), null);
  assert.equal(readLesson(null), null);
});

test("the guided import's answers (a position) are read back as the decisions they stood for", () => {
  const c = clar("c1", "randomize_scope", R("c1", "fix_special"), [R("c1", "all"), keep("c1")]);
  const ds = decisionsFromAnswers([c], [{ id: "c1", choice: 1 }, { id: "c1x", choice: 0 }, { id: "c1", own: "I will do it by hand" }]);
  assert.deepEqual(ds, [{ id: "c1", type: "randomize", questionId: "q1", mode: "all" }]);
  const lessons: Lesson[] = [{ key: "clarification:randomize_scope:qualtrics", kind: "clarification", choices: { "randomize:all": 2 }, seen: 2 }];
  assert.deepEqual(usualFor("randomize_scope", lessons, "qualtrics"), { key: "clarification:randomize_scope:qualtrics", choice: "randomize:all", times: 2, of: 2 });
  assert.equal(usualFor("embedded_source", lessons, "qualtrics"), null);
});
