/**
 * QSF CONDITIONS ON GRIDS AND LOOPS (2026-12-08), from a census of 134 real exports (docs/QSF-CORPUS-2026-12-08.md).
 *
 * The file below is written for this test; nothing in it is from a client's survey. Each condition has the shape
 * the exports use, and each is judged by running the IMPORTED condition in the engine against answers — a rule that
 * converts to something well-formed and wrong is the failure this file is here for.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Condition, SurveyDefinition } from "@rescript/schema";
import { createResponseState, evaluateCondition } from "@rescript/engine";
import { analyzeImport } from "./index.js";

const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const q = (id: string, payload: Record<string, unknown>) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, ...payload } });
const expr = (loc: string, Operator: string, RightOperand?: string, extra: Record<string, unknown> = {}) => ({ LogicType: "Question", QuestionID: /QID\d+/.exec(loc)?.[0], QuestionIsInLoop: "no", ChoiceLocator: loc, LeftOperand: loc, Operator, ...(RightOperand !== undefined ? { RightOperand } : {}), Type: "Expression", Description: `If ${loc} ${Operator} ${RightOperand ?? ""}`, ...extra });
const when = (...xs: Record<string, unknown>[]) => ({ 0: { ...Object.fromEntries(xs.map((x, i) => [i, x])), Type: "If" }, Type: "BooleanExpression", inPage: false });
const text = (id: string, tag: string, DisplayLogic: unknown) => q(id, { QuestionText: tag, DataExportTag: tag, QuestionType: "TE", Selector: "SL", DisplayLogic });

/* a 4-row grid on a 5-point scale recoded 10..50, a multi-select, and a block looped over the multi-select */
function file(): Record<string, unknown> {
  const grid = q("QID1", { QuestionText: "Rate each", DataExportTag: "RATE", QuestionType: "Matrix", Selector: "Likert", SubSelector: "SingleAnswer",
    Choices: { 1: { Display: "Alpha" }, 2: { Display: "Beta" }, 3: { Display: "Gamma" }, 7: { Display: "Delta" } }, ChoiceOrder: [1, 2, 3, 7],
    Answers: { 1: { Display: "Poor" }, 2: { Display: "Fair" }, 3: { Display: "Good" }, 4: { Display: "Very good" }, 5: { Display: "Excellent" } }, AnswerOrder: [1, 2, 3, 4, 5],
    RecodeValues: { 1: "10", 2: "20", 3: "30", 4: "40", 5: "50" } });
  const brands = q("QID2", { QuestionText: "Which do you use?", DataExportTag: "USE", QuestionType: "MC", Selector: "MAVR", SubSelector: "TX", Choices: { 1: { Display: "Alpha" }, 2: { Display: "Beta" }, 8: { Display: "Gamma" } }, ChoiceOrder: [1, 2, 8], RecodeValues: { 1: "101", 2: "102", 8: "108" } });
  const tests = [
    text("QID10", "CELL", when(expr("q://QID1/SelectableChoice/7/1", "Selected"))),
    text("QID11", "CELL_NOT", when(expr("q://QID1/SelectableChoice/2/5", "NotSelected"))),
    text("QID12", "LEGACY", when(expr("q://QID1/3/4", "Selected"))),
    text("QID13", "RECODE_GT", when(expr("q://QID1/SelectedAnswerRecode/2", "GreaterThan", "20"))),
    text("QID14", "RECODE_LTE", when(expr("q://QID1/SelectedAnswerRecode/7", "LessThanOrEqual", "20"))),
    text("QID15", "COUNT_GTE", when(expr("q://QID1/SelectedAnswerCount/5", "GreaterThanOrEqual", "2"))),
    text("QID16", "COUNT_EQ", when(expr("q://QID1/SelectedAnswerCount/1", "EqualTo", "3"))),
    text("QID17", "MC_RECODE", when(expr("q://QID2/SelectedAnswerRecode/8", "GreaterThan", "0"))),
    text("QID18", "RECODE_NONE", when(expr("q://QID1/SelectedAnswerRecode/1", "GreaterThan", "50"))),
    text("QID20", "IN_LOOP", when({ LogicType: "LoopAndMerge", LeftOperand: "BL_loop,8", Operator: "EqualTo", RightOperand: "lm://CurrentLoop", Type: "Expression", Description: "If Loop 8: Gamma, Current Loop" })),
    text("QID21", "NOT_LOOP", when({ LogicType: "LoopAndMerge", LeftOperand: "BL_loop,1", Operator: "NotEqualTo", RightOperand: "lm://CurrentLoop", Type: "Expression", Description: "If Loop 1: Alpha, Not Current Loop" })),
    text("QID22", "GONE_LOOP", when({ LogicType: "LoopAndMerge", LeftOperand: "BL_gone,1", Operator: "EqualTo", RightOperand: "lm://CurrentLoop", Type: "Expression", Description: "If Loop 1 of a deleted block" })),
  ];
  const carried = q("QID30", { QuestionText: "For each period", DataExportTag: "PERIOD", QuestionType: "Matrix", Selector: "Likert", SubSelector: "MultipleAnswer", Choices: { 1: { Display: "This year" }, 2: { Display: "Last year" } }, ChoiceOrder: [1, 2], Answers: {}, DynamicAnswers: { Locator: "q://QID2/ChoiceGroup/SelectedChoices" } });
  const flat = tests.filter((t) => !/^QID2\d$/.test(String(t.PrimaryAttribute)));
  const looped = tests.filter((t) => /^QID2\d$/.test(String(t.PrimaryAttribute)));
  return {
    SurveyEntry: { SurveyID: "SV_t", SurveyName: "Grid logic", SurveyLanguage: "EN" },
    SurveyElements: [
      { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
        { Type: "Default", Description: "Main", ID: "BL_main", BlockElements: [grid, brands, ...flat, carried].map((e) => ({ Type: "Question", QuestionID: e.PrimaryAttribute })), Options: {} },
        { Type: "Standard", Description: "Per brand", ID: "BL_loop", BlockElements: looped.map((e) => ({ Type: "Question", QuestionID: e.PrimaryAttribute })), Options: { Looping: "Question", LoopingOptions: { QID: "QID2", Locator: "q://QID2/ChoiceGroup/SelectedChoices", ChoiceLocator: "q://QID2/ChoiceGroup/SelectedChoices", Randomization: "None" } } },
        { Type: "Trash", Description: "Trash", ID: "BL_trash", BlockElements: [] },
      ] },
      { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [{ Type: "Block", ID: "BL_main", FlowID: "FL_2" }, { Type: "Block", ID: "BL_loop", FlowID: "FL_3" }], Properties: { Count: 3 } } },
      grid, brands, ...tests, carried,
      { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false" } },
    ],
  };
}

const load = async () => { const a = await analyzeImport(enc(file()), "grid.qsf", { surveyId: "s1" }); assert.ok(a.result?.def, "imports"); return a; };
const byVar = (def: SurveyDefinition, v: string) => { const x = def.questions.find((y) => y.variableName === v || y.code === v); assert.ok(x, `question ${v}`); return x!; };

/** the grid's answers as { rowCode: columnCode }, given by source row id → source answer id */
function shows(def: SurveyDefinition, v: string, rate: Record<string, number>, use: number[] = [], loopCode?: string): boolean {
  const g = byVar(def, "RATE"), u = byVar(def, "USE"), t = byVar(def, v);
  assert.ok(t.displayLogic, `${v} has display logic`);
  const st = createResponseState(def, { seed: 1 });
  const rowCode = (src: string) => (g.rows as { code: string; sourceId?: string }[])[["1", "2", "3", "7"].indexOf(src)].code;
  const colCode = (n: number) => (g.options as { code: string | number }[])[n - 1].code;
  st.answers[g.id] = Object.fromEntries(Object.entries(rate).map(([r, c]) => [rowCode(r), colCode(c)]));
  st.answers[u.id] = use.map((c) => (u.options as { code: string | number }[])[[1, 2, 8].indexOf(c)].code);
  const loop = loopCode === undefined ? null : { loopVar: "item", index: 0, count: 1, code: loopCode, label: "x", fields: {} };
  return evaluateCondition(t.displayLogic as Condition, { def, state: st, loop: loop as never });
}

test("a grid cell (row, answer) is that cell — not the scale point that shares the row's number, and not a missing choice", async () => {
  const a = await load(); const def = a.result!.def!;
  /* row 7 has no scale point of its number: this used to be reported as "choice 7 … has no such choice" and the question shown to everyone */
  assert.equal(shows(def, "CELL", { 7: 1 }), true, "row Delta answered Poor");
  assert.equal(shows(def, "CELL", { 7: 2 }), false, "row Delta answered Fair");
  assert.equal(shows(def, "CELL", { 1: 1 }), false, "another row answered Poor — the old reading said yes to this");
  assert.equal(shows(def, "CELL_NOT", { 2: 4 }), true);
  assert.equal(shows(def, "CELL_NOT", { 2: 5 }), false);
  assert.equal(shows(def, "CELL_NOT", { 1: 5, 2: 4 }), true, "Excellent on another row does not count");
  assert.equal(shows(def, "LEGACY", { 3: 4 }), true, "the locator with no part name is row 3, answer 4");
  assert.equal(shows(def, "LEGACY", { 3: 3 }), false);
  assert.ok(!a.result!.issues.some((i) => /has no such choice/.test(i.message) && /QID1\b/.test(i.message)), "no cell is reported as a missing choice");
});

test("an answer-recode comparison on a grid row is the scale points whose recode satisfies it", async () => {
  const def = (await load()).result!.def!;
  /* recodes are 10..50: "> 20" is Good, Very good, Excellent */
  assert.equal(shows(def, "RECODE_GT", { 2: 3 }), true);
  assert.equal(shows(def, "RECODE_GT", { 2: 5 }), true);
  assert.equal(shows(def, "RECODE_GT", { 2: 2 }), false, "20 is not above 20");
  assert.equal(shows(def, "RECODE_GT", { 1: 5 }), false, "the row is not answered");
  assert.equal(shows(def, "RECODE_LTE", { 7: 2 }), true);
  assert.equal(shows(def, "RECODE_LTE", { 7: 3 }), false);
  assert.equal(shows(def, "RECODE_NONE", { 1: 5 }), false, "no scale point is above 50, so it is never true");
});

test("a count of rows with one answer is counted by the engine, for any number", async () => {
  const def = (await load()).result!.def!;
  assert.equal(shows(def, "COUNT_GTE", { 1: 5, 2: 5, 3: 1 }), true, "two rows Excellent");
  assert.equal(shows(def, "COUNT_GTE", { 1: 5, 2: 4, 3: 1 }), false, "one row Excellent");
  assert.equal(shows(def, "COUNT_EQ", { 1: 1, 2: 1, 3: 1, 7: 2 }), true, "exactly three rows Poor");
  assert.equal(shows(def, "COUNT_EQ", { 1: 1, 2: 1, 3: 1, 7: 1 }), false, "four rows Poor");
});

test("an answer-recode comparison on a choice question is that choice being selected, when its recode satisfies it", async () => {
  const def = (await load()).result!.def!;
  assert.equal(shows(def, "MC_RECODE", {}, [8]), true);
  assert.equal(shows(def, "MC_RECODE", {}, [1, 2]), false);
});

test("'this is loop iteration K' compares the iteration with the choice K of the question looped over", async () => {
  const a = await load(); const def = a.result!.def!;
  const u = byVar(def, "USE"); const code = (c: number) => String((u.options as { code: string | number }[])[[1, 2, 8].indexOf(c)].code);
  assert.equal(shows(def, "IN_LOOP", {}, [1, 8], code(8)), true, "in the Gamma iteration");
  assert.equal(shows(def, "IN_LOOP", {}, [1, 8], code(1)), false, "in the Alpha iteration");
  assert.equal(shows(def, "NOT_LOOP", {}, [1, 8], code(8)), true);
  assert.equal(shows(def, "NOT_LOOP", {}, [1, 8], code(1)), false);
  /* a block the file no longer has: said, not guessed */
  assert.ok(a.result!.issues.some((i) => i.severity === "high" && /BL_gone/.test(i.message) && /not in the file or does not loop/.test(i.message)));
});

test("a grid whose scale points are carried from another question carries them as its scale (it was only reported before)", async () => {
  const a = await load();
  /* 2026-12-08: the scale is the grid's option list, and an option list can be carried — behaviour is in qsfPending.test.ts */
  assert.deepEqual(a.result!.issues.filter((i) => i.location === "QID30 · carried scale"), []);
  const grid = byVar(a.result!.def as SurveyDefinition, "PERIOD"), src = byVar(a.result!.def as SurveyDefinition, "USE");
  assert.equal(grid.carryForward?.sourceQuestionId, src.id);
  assert.equal(grid.carryForward?.into, "options");
  assert.ok(a.result!.inventory.some((i) => i.feature === "carry_forward" && i.sourceId === "QID30 scale" && i.status === "imported"));
});
