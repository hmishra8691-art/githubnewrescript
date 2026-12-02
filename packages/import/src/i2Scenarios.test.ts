import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SurveyDefinition } from "@rescript/schema";
import { analyzeImport, runScenarios } from "./index.js";
import { walkSurvey, readByOthers } from "./verify.js";

/*
 * I2, EXAMINED (2026-11-27). Of the 131 behaviour scenarios failing on the ten-file corpus, most were the scenario
 * builder's or the walker's fault, and one was the engine's. These hold each fix on a small survey of its own, and
 * the corpus figure where it is checked: the bench's import.fidelity.
 */
const opts = [{ code: "1", label: "One" }, { code: "2", label: "Two" }, { code: "3", label: "Three" }];
const page = (id: string, ...q: string[]) => ({ type: "page", id, questionIds: q });
const end = (id: string, status = "screened") => ({ type: "end", id, status });
const branch = (id: string, when: unknown, children: unknown[]) => ({ type: "branch", id, branches: [{ id: `${id}_a`, when, children }], otherwise: [] });
const rule = (ref: string, operator: string, value?: unknown) => ({ type: "rule", source: { kind: "question", ref }, operator, ...(value === undefined ? {} : { value }) });
const walk = (def: SurveyDefinition, force: Record<string, unknown> = {}) => walkSurvey(def, "deepest", 7, { force, readBy: readByOthers(def), keepState: true });

test("a number screened on both sides (under 18 or over 44) is passed: candidates come from the rule's own thresholds", () => {
  const def = SurveyDefinition.parse({
    meta: { id: "n", code: "N", title: "N", version: "1" },
    questions: [{ id: "age", code: "AGE", variableName: "AGE", type: "numeric", text: "Age", validation: [{ kind: "min_value", value: 1 }, { kind: "max_value", value: 99 }] }, { id: "q2", code: "Q2", variableName: "Q2", type: "open_text", text: "After" }],
    flow: [page("p1", "age"), branch("t", { type: "group", op: "or", children: [rule("age", "lt", 18), rule("age", "gt", 44)] }, [end("t_end")]), page("p2", "q2"), end("done", "complete")],
  });
  const w = walk(def);
  assert.equal(w.end, "complete");
  assert.ok(w.seen.has("q2"));
  const a = w.state!.answers.age as number;
  assert.ok(a >= 18 && a <= 44, String(a));
});

test("a grid screener that counts high ratings is passed: the walk tries every row in one column", () => {
  const def = SurveyDefinition.parse({
    meta: { id: "g", code: "G", title: "G", version: "1" },
    questions: [
      { id: "grid", code: "GRID", variableName: "GRID", type: "matrix_single", text: "Rate", rows: [{ code: "r1", label: "A" }, { code: "r2", label: "B" }], options: opts },
      { id: "q2", code: "Q2", variableName: "Q2", type: "open_text", text: "After" },
    ],
    flow: [page("p1", "grid"), branch("t", { type: "group", op: "or", children: [{ type: "rule", source: { kind: "question", ref: "grid", rowCode: "r1" }, operator: "notSelected", value: "3" }] }, [end("t_end")]), page("p2", "q2"), end("done", "complete")],
  });
  const w = walk(def);
  assert.equal(w.end, "complete", JSON.stringify(w.state!.answers.grid));
});

test("equally deep answers: the one that switches on fewer ends is kept (a term placed at the end of the screener)", () => {
  /* S2 is unanswered when S1 is answered, so "S2 is not 1 → screened" is already on; S1's own term sits behind it */
  const def = SurveyDefinition.parse({
    meta: { id: "t", code: "T", title: "T", version: "1" },
    questions: ["s1", "s2", "q3"].map((id) => ({ id, code: id.toUpperCase(), variableName: id.toUpperCase(), type: id === "q3" ? "open_text" : "single_select", text: id, ...(id === "q3" ? {} : { options: opts }) })),
    flow: [page("p1", "s1"), page("p2", "s2"), branch("t2", rule("s2", "notSelected", "1"), [end("e2")]), branch("t1", rule("s1", "selected", "1"), [end("e1")]), page("p3", "q3"), end("done", "complete")],
  });
  const w = walk(def);
  assert.equal(w.end, "complete");
  assert.notEqual(String(w.state!.answers.s1), "1", "S1's first answer is the one that screens");
});

test("a hidden flag the scenario fixes holds from the start, even with no page of its own before it is read", () => {
  const def = SurveyDefinition.parse({
    meta: { id: "h", code: "H", title: "H", version: "1" },
    questions: [
      { id: "flag", code: "FLAG", variableName: "FLAG", type: "single_select", text: "Hidden", options: opts, settings: { hidden: true } },
      { id: "q1", code: "Q1", variableName: "Q1", type: "open_text", text: "Shown when FLAG is 2", displayLogic: rule("flag", "selected", "2") },
    ],
    flow: [page("p1", "q1"), page("p9", "flag"), end("done", "complete")],
  });
  assert.equal(walk(def).seen.has("q1"), false);
  assert.equal(walk(def, { flag: "2" }).seen.has("q1"), true);
});

test("the corpus: scenarios driven through a script-set flag, randomizer draws tried, \"not this answer\" avoiding a sibling term", async () => {
  const corpus = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "corpus");
  /* decipher_1: qTesting is set by the survey from the link field testing2 — the scenario drives the field */
  const d1 = await analyzeImport(new Uint8Array(readFileSync(join(corpus, "decipher", "decipher_1.xml"))), "decipher_1.xml", { surveyId: "s" });
  const b1 = runScenarios(d1.canonical!, d1.result!, { max: 300, budgetMs: 600_000 });
  const flag = b1.scenarios.find((s) => s.id.startsWith("display:") && /S02TermFlag shown if qTesting/.test(s.rule) && s.met)!;
  assert.equal(flag.result, "pass", flag.observed);
  assert.ok(flag.given.some((g) => /^ED\.testing2 = 1/.test(g)), flag.given.join(", "));
  assert.equal(b1.failed, 0, JSON.stringify(b1.scenarios.filter((s) => s.result === "fail").slice(0, 3)));
  /* qualtrics_5: brand blocks inside "randomly present 1 of 4" — tested on a draw that presents them, or not testable */
  const q5 = await analyzeImport(new Uint8Array(readFileSync(join(corpus, "qualtrics", "qualtrics_5.qsf"))), "qualtrics_5.qsf", { surveyId: "s" });
  const b5 = runScenarios(q5.canonical!, q5.result!, { max: 300, budgetMs: 600_000 });
  assert.equal(b5.failed, 0, JSON.stringify(b5.scenarios.filter((s) => s.result === "fail").slice(0, 3)));
  for (const s of b5.scenarios.filter((x) => x.result === "not_testable" && /randomizer/.test(x.observed))) assert.match(s.observed, /none of 16 draws/);
  /* decipher_2: "not Straightliner" is an answer no rule mentions, so the Speeder term does not end the interview instead */
  const d2 = await analyzeImport(new Uint8Array(readFileSync(join(corpus, "decipher", "decipher_2.xml"))), "decipher_2.xml", { surveyId: "s" });
  const b2 = runScenarios(d2.canonical!, d2.result!, { max: 300, budgetMs: 600_000 });
  const qc = b2.scenarios.find((s) => /QC Term: Straightliner/.test(s.rule) && !s.met)!;
  assert.equal(qc.result, "pass", `${qc.given.join(", ")} — ${qc.observed}`);
  assert.ok(!qc.given.some((g) => /Speeder/.test(g)), qc.given.join(", "));
});

/*
 * I2's six unexplained scenarios (2026-12-02). Four were an import defect: a Qualtrics scoring category's Score,
 * copied into an embedded field and read by display logic, was imported as its literal text, so the questions behind
 * it could never be shown. The other two were the walker's: a term that ends the interview as a "complete" (a panel
 * redirect) was not counted as an end, and a target inside a branch the walk did not enter.
 */
const sqq = (id: string, payload: Record<string, unknown>) => ({ SurveyID: "SV_s", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], ...payload } });
const edGte = (field: string, v: string) => ({ 0: { 0: { LogicType: "EmbeddedField", LeftOperand: field, Operator: "GreaterThanOrEqual", RightOperand: v, Type: "Expression", Description: `If ${field} >= ${v}` }, Type: "If" }, Type: "BooleanExpression" });
function scoredQsf(): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({
    SurveyEntry: { SurveyID: "SV_s", SurveyName: "Scored", SurveyLanguage: "EN" },
    SurveyElements: [
      { SurveyID: "SV_s", Element: "SCO", PrimaryAttribute: "Scoring", Payload: { ScoringCategories: [{ ID: "SC_a", Name: "Picked" }, { ID: "SC_b", Name: "Grid" }, { ID: "SC_c", Name: "Unused" }] } },
      { SurveyID: "SV_s", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
        { Type: "Default", Description: "A", ID: "BL_a", BlockElements: [{ Type: "Question", QuestionID: "QID1" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID2" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID3" }] },
        { Type: "Standard", Description: "B", ID: "BL_b", BlockElements: [{ Type: "Question", QuestionID: "QID4" }, { Type: "Question", QuestionID: "QID5" }] },
      ] },
      { SurveyID: "SV_s", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
        { Type: "Block", ID: "BL_a", FlowID: "FL_2" },
        { Type: "EmbeddedData", FlowID: "FL_3", EmbeddedData: [
          { Field: "S_picked", Type: "Custom", VariableType: "String", Value: "${gr://SC_a/Score}" },
          { Field: "S_grid", Type: "Custom", VariableType: "String", Value: "${gr://SC_b/Score}" },
          { Field: "S_none", Type: "Custom", VariableType: "String", Value: "${gr://SC_c/Score}" },
          { Field: "S_text", Type: "Custom", VariableType: "String", Value: "Score: ${gr://SC_a/Score}" },
        ] },
        { Type: "Block", ID: "BL_b", FlowID: "FL_4" },
      ] } },
      sqq("QID1", { QuestionText: "Which do you use?", DataExportTag: "USE", QuestionType: "MC", Selector: "MAVR", Choices: { 1: { Display: "Alpha" }, 2: { Display: "Beta" }, 3: { Display: "Gamma" } }, ChoiceOrder: [1, 2, 3] }),
      /* the choices are carried from QID1 ("x" + its choice id); two of them carry a grade */
      sqq("QID2", { QuestionText: "Which most?", DataExportTag: "MOST", QuestionType: "MC", Selector: "SAVR", Choices: [], DynamicChoices: { Locator: "q://QID1/ChoiceGroup/SelectedChoices", Type: "Dynamic" },
        GradingData: [{ ChoiceID: "x1", Grades: { SC_a: "1" } }, { ChoiceID: "x2", Grades: { SC_a: "2" } }, { ChoiceID: "x3", Grades: { SC_a: "0" } }] }),
      sqq("QID3", { QuestionText: "Tools per task", DataExportTag: "TOOLS", QuestionType: "Matrix", Selector: "Likert", SubSelector: "MultipleAnswer", Choices: { 1: { Display: "Plan" }, 2: { Display: "Run" } }, ChoiceOrder: [1, 2], ChoiceDataExportTags: { 1: "TOOLS_r1", 2: "TOOLS_r2" },
        Answers: { 10: { Display: "Pen" }, 11: { Display: "App" } }, AnswerOrder: [10, 11], RecodeValues: { 10: "1", 11: "2" },
        GradingData: [{ ChoiceID: "1", AnswerID: "11", Grades: { SC_b: "1" } }, { ChoiceID: "2", AnswerID: "11", Grades: { SC_b: "1" } }] }),
      sqq("QID4", { QuestionText: "Why the top one?", DataExportTag: "WHY", QuestionType: "TE", Selector: "SL", DisplayLogic: edGte("S_picked", "1") }),
      sqq("QID5", { QuestionText: "Why apps?", DataExportTag: "WHYAPP", QuestionType: "TE", Selector: "SL", DisplayLogic: edGte("S_grid", "2") }),
    ],
  }));
}

test("a Qualtrics scoring category's Score piped into an embedded field becomes the sum of the graded answers, carried choices and grid cells included", async () => {
  const a = await analyzeImport(scoredQsf(), "scored.qsf", { surveyId: "s" });
  const def = a.result!.def!;
  const fields = JSON.stringify(def.flow);
  const field = (name: string) => (def.flow as { type: string; fields?: { name: string; source: string; value?: string }[] }[]).flatMap((n) => n.fields ?? []).find((f) => f.name === name)!;
  assert.equal(field("S_picked").source, "expression");
  assert.equal(field("S_picked").value, 'if(MOST == "1", 1, 0) + if(MOST == "2", 2, 0)', "a grade of 0 adds nothing");
  assert.equal(field("S_grid").value, 'if(TOOLS_TOOLS_r1 == "2", 1, 0) + if(TOOLS_TOOLS_r2 == "2", 1, 0)');
  assert.equal(field("S_none").value, "0", "a category no answer is graded in scores 0");
  assert.equal(field("S_text").source, "static", "a Score inside other text is not an expression — kept as text and said so");
  assert.ok(!fields.includes("gr://SC_a/Score}\",\"dataType\":\"decimal"));
  assert.equal(a.result!.inventory.find((i) => i.feature === "embedded" && i.sourceId === "S_picked")?.status, "imported");
  /* and it runs: the question behind the score is shown only when a graded answer is chosen */
  const run = (force: Record<string, unknown>) => walkSurvey(def, "first", 1, { force, keepState: true });
  const shows = (force: Record<string, unknown>, id: string) => run(force).seen.has(id);
  assert.equal(shows({ QID1: [2, 3], QID2: 2 }, "QID4"), true);
  assert.equal(run({ QID1: [2, 3], QID2: 2 }).state!.embedded.S_picked, 2);
  assert.equal(shows({ QID1: [3], QID2: 3 }, "QID4"), false, "the ungraded choice scores 0");
  assert.equal(shows({ QID1: [1], QID2: 1, QID3: { TOOLS_r1: [2], TOOLS_r2: [1, 2] } }, "QID5"), true);
  assert.equal(shows({ QID1: [1], QID2: 1, QID3: { TOOLS_r1: [1], TOOLS_r2: [2] } }, "QID5"), false);
});

test("a term that ends the interview as a complete (a panel redirect) is still an end: the walk prefers the answer that switches on fewer", () => {
  const def = SurveyDefinition.parse({
    meta: { id: "c", code: "C", title: "C", version: "1" },
    questions: ["age", "s2", "q3"].map((id) => ({ id, code: id.toUpperCase(), variableName: id.toUpperCase(), type: id === "q3" ? "open_text" : "single_select", text: id, ...(id === "q3" ? {} : { options: opts }) })),
    flow: [page("p1", "age"), page("p2", "s2"), { type: "section", id: "terms", children: [branch("t1", rule("age", "selected", "1"), [end("e1", "complete")]), branch("t2", rule("s2", "notSelected", "2"), [end("e2", "complete")])] }, page("p3", "q3"), end("done", "complete")],
  });
  const w = walk(def);
  assert.notEqual(String(w.state!.answers.age), "1", "AGE 1 is the term, though it ends as a complete");
  assert.ok(w.seen.has("q3"));
});

test("a branch whose first question is hidden is tested on the first question a respondent sees; a target inside a branch is given the branch's way in", () => {
  const def = SurveyDefinition.parse({
    meta: { id: "b", code: "B", title: "B", version: "1" },
    questions: [
      { id: "cell", code: "CELL", variableName: "CELL", type: "single_select", text: "Cell", options: opts, settings: { hidden: true } },
      { id: "q1", code: "Q1", variableName: "Q1", type: "single_select", text: "Q1", options: opts },
      { id: "vid", code: "VID", variableName: "VID", type: "single_select", text: "Hidden pick", options: opts, settings: { hidden: true } },
      { id: "q2", code: "Q2", variableName: "Q2", type: "open_text", text: "Shown in the branch" },
      { id: "q3", code: "Q3", variableName: "Q3", type: "open_text", text: "Shown in the branch when Q1 is 2", displayLogic: rule("q1", "selected", "2") },
    ],
    flow: [page("p0", "cell"), page("p1", "q1"), branch("br", rule("cell", "selected", "1"), [page("pv", "vid"), page("p2", "q2"), page("p3", "q3")]), end("done", "complete")],
  });
  assert.equal(walk(def, { cell: "1" }).seen.has("vid"), false, "a hidden question is never seen");
  assert.equal(walk(def, { cell: "1" }).seen.has("q2"), true);
});

test("the corpus: the six scenarios that failed for no known reason pass", async () => {
  const corpus = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "corpus");
  for (const [dir, file] of [["qualtrics", "qualtrics_1.qsf"], ["qualtrics", "qualtrics_2.qsf"], ["decipher", "decipher_5.xml"]]) {
    const a = await analyzeImport(new Uint8Array(readFileSync(join(corpus, dir, file))), file, { surveyId: "s" });
    const b = runScenarios(a.canonical!, a.result!, { max: 300, budgetMs: 600_000 });
    assert.equal(b.failed, 0, `${file}: ${JSON.stringify(b.scenarios.filter((s) => s.result === "fail").slice(0, 3))}`);
    for (const s of b.scenarios.filter((x) => x.result === "not_testable" && /not reached on any walk/.test(x.observed))) assert.match(s.observed, /which the scenario answers/);
  }
  const q2 = await analyzeImport(new Uint8Array(readFileSync(join(corpus, "qualtrics", "qualtrics_2.qsf"))), "qualtrics_2.qsf", { surveyId: "s" });
  const b2 = runScenarios(q2.canonical!, q2.result!, { max: 300, budgetMs: 600_000 });
  for (const id of ["display:QID34:met", "display:QID35:met", "display:QID36:met", "display:QID51:met", "display:QID78:met"]) { const s = b2.scenarios.find((x) => x.id === id); assert.equal(s?.result, "pass", `${id}: ${s?.observed}`); }
});
