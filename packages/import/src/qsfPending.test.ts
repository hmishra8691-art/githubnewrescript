/**
 * QSF: MATH, PIPES IN VALUES AND CONDITIONS, CUSTOM VALIDATION, QUOTA CELLS (2026-12-08).
 *
 * The file below is written for this test; nothing in it is from a client's survey. Its shapes are the ones a census
 * of 134 real exports found the import storing without making them work (docs/QSF-CORPUS-2026-12-08.md, section 8).
 * Every case is judged in the ENGINE: the imported field is set, the imported text is piped, the imported condition
 * is evaluated, the imported rule validates an answer. A conversion that is well-formed and wrong fails here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Condition, FlowNode, Question, SurveyDefinition } from "@rescript/schema";
import { applyEmbeddedFieldInFlow, compileStyle, createResponseState, effectiveQuestion, evaluateCondition, resolvePipingText, rowOtherCode, setBehavior, setOtherTextFor, validateQuestion, type ResponseState } from "@rescript/engine";
import { analyzeImport } from "./index.js";
import { qsfFieldValue, qsfText, readLogic, unconvertedPiping } from "./adapters/qsf.js";
import { translateQualtricsCss, translateSelector } from "./qualtricsCss.js";

const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const q = (id: string, payload: Record<string, unknown>) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, Configuration: {}, ...payload } });
const leaf = (x: Record<string, unknown>) => ({ Type: "Expression", ...x });
const when = (...xs: Record<string, unknown>[]) => ({ 0: { ...Object.fromEntries(xs.map((x, i) => [i, i ? { Conjuction: "And", ...x } : x])), Type: "If" }, Type: "BooleanExpression" });
const qleaf = (loc: string, Operator: string, RightOperand?: string) => leaf({ LogicType: "Question", QuestionID: /QID\d+/.exec(loc)?.[0], ChoiceLocator: loc, LeftOperand: loc, Operator, ...(RightOperand !== undefined ? { RightOperand } : {}) });
const ed = (FlowID: string, Field: string, Value?: string) => ({ Type: "EmbeddedData", FlowID, EmbeddedData: [{ Description: Field, Type: Value === undefined ? "Recipient" : "Custom", Field, VariableType: "String", DataVisibility: [], AnalyzeText: false, ...(Value === undefined ? {} : { Value }) }] });

function file(so: Record<string, unknown> = { BackButton: "false" }): Record<string, unknown> {
  const use = q("QID1", { QuestionText: "Which do you use?", DataExportTag: "USE", QuestionType: "MC", Selector: "MAVR", SubSelector: "TX", Choices: { 1: { Display: "Alpha" }, 2: { Display: "Beta" }, 3: { Display: "Other", TextEntry: "true" } }, ChoiceOrder: [1, 2, 3], RecodeValues: { 1: "1", 2: "2", 3: "97" } });
  const form = q("QID2", { QuestionText: "Two contacts", DataExportTag: "FORM", QuestionType: "TE", Selector: "FORM", Choices: { 1: { Display: "First", TextEntry: "true" }, 2: { Display: "Second", TextEntry: "true" } }, ChoiceOrder: [1, 2],
    Validation: { Settings: { ForceResponse: "OFF", Type: "CustomValidation", CustomValidation: { Logic: when(qleaf("q://QID2/ChoiceTextEntryValue/1", "NotEqualTo", "${q://QID2/ChoiceTextEntryValue/2}")), Message: { messageID: "MS_x", libraryID: "UR_x" } } } } });
  const rate = q("QID3", { QuestionText: "Rate each", DataExportTag: "RATE", QuestionType: "Matrix", Selector: "Likert", SubSelector: "SingleAnswer", Choices: { 1: { Display: "Alpha" }, 2: { Display: "Beta" }, 5: { Display: "Something else", TextEntry: "true" } }, ChoiceOrder: [1, 2, 5],
    Answers: { 1: { Display: "Poor" }, 2: { Display: "Fair" }, 3: { Display: "Good" } }, AnswerOrder: [1, 2, 3], RecodeValues: { 1: "10", 2: "20", 3: "30" },
    GradingData: [{ ChoiceID: "1", AnswerID: "3", Grades: { SC_1: "2" }, index: 0 }, { ChoiceID: "2", AnswerID: "2", Grades: { SC_1: "5" }, index: 1 }, { ChoiceID: "2", AnswerID: "3", Grades: { SC_1: "9" }, index: 2 }],
    Validation: { Settings: { ForceResponse: "OFF", Type: "CustomValidation", CustomValidation: { Logic: when(qleaf("q://QID3/SelectedAnswerRecode/1", "GreaterThan", "10"), qleaf("q://QID3/SelectedAnswerRecode/2", "GreaterThan", "10")) } } } });
  const zip = q("QID4", { QuestionText: "Your zip", DataExportTag: "ZIP", QuestionType: "TE", Selector: "SL" });
  const open = q("QID5", { QuestionText: "Tell us more", DataExportTag: "OPEN", QuestionType: "TE", Selector: "ESTB", Validation: { Settings: { ForceResponse: "OFF", Type: "MinChar", MinChars: "20" } } });
  const open2 = q("QID6", { QuestionText: "Briefly", DataExportTag: "BRIEF", QuestionType: "TE", Selector: "ML", Validation: { Settings: { ForceResponse: "OFF", Type: "TotalChar", MinChars: "5", TotalChars: "12" } } });
  const show = q("QID7", { DataExportTag: "SHOW", QuestionType: "DB", Selector: "TB",
    QuestionText: "other=${q://QID1/ChoiceTextEntryValue/3}|f2=${q://QID2/ChoiceTextEntryValue/2}|rec=${q://QID3/SelectedAnswerRecode/2}|rowbox=${q://QID3/ChoiceTextEntryValue/5}|price=$${e://Field/price}|less=$e{ ${e://Field/price} - 10 }|cell=${qo://QO_b/QuotaCount}|sp=${e://Field/My%20Field}|lc=${e://field/price}|nobox=${q://QID1/ChoiceTextEntryValue/1}|score=${gr://SC_1/Score}|twice=$e{ ${gr://SC_1/Score} * 2 }" });
  const after = q("QID8", { QuestionText: "State follow-up", DataExportTag: "STATE", QuestionType: "TE", Selector: "SL" });
  const quota = (id: string, Name: string, choice: string, n: number) => ({ SurveyID: "SV_t", Element: "QO", PrimaryAttribute: id, SecondaryAttribute: Name, Payload: { ID: id, Name, Occurrences: n, Logic: when(qleaf(`q://QID1/SelectableChoice/${choice}`, "Selected")), LogicType: "Simple", QuotaAction: "ForBranching", ActionInfo: { 0: { 0: { ActionType: "ForBranching", Type: "Expression", LogicType: "QuotaAction" }, Type: "If" }, Type: "BooleanExpression" }, QuotaRealm: "Survey", Count: 0 } });
  const flow = [
    ed("FL_10", "price", "50"), ed("FL_11", "My Field", "spaced"), ed("FL_12", "n", "0"), ed("FL_13", "ziplist", "10001,10002,10003"),
    { Type: "Block", ID: "BL_main", FlowID: "FL_2" },
    ed("FL_20", "n", "$e{ e://Field/n + 1 }"),
    ed("FL_21", "n", "$e{ ${e://Field/n} + 1 }"),
    ed("FL_22", "half", "$e{ 100 / e://Field/n }"),
    ed("FL_23", "label", "${e://Field/n},CRN"),
    ed("FL_24", "rec1", "${q://QID3/SelectedAnswerRecode/1}"),
    ed("FL_25", "typed", "${q://QID1/ChoiceTextEntryValue/3}"),
    ed("FL_26", "left", "$e{ 20 - ${qo://QO_b/QuotaCount} }"),
    ed("FL_27", "dice", "${rand://int/3:3}"),
    ed("FL_28", "plus", "$e{ q://QID4/ChoiceTextEntryValue + 5 }"),
    ed("FL_29", "sdiff", "$e{ ${gr://SC_1/Score} - 1 }"),
    { Type: "Branch", FlowID: "FL_30", Description: "zip in list", BranchLogic: when(leaf({ LogicType: "EmbeddedField", LeftOperand: "ziplist", Operator: "Contains", RightOperand: "${q://QID4/ChoiceTextEntryValue}" })), Flow: [{ Type: "Block", ID: "BL_state", FlowID: "FL_31" }] },
    { Type: "Branch", FlowID: "FL_32", Description: "beta cell full", BranchLogic: when(leaf({ LogicType: "Quota", QuotaID: "QO_b", Operator: "QuotaMet" })), Flow: [{ Type: "EndSurvey", FlowID: "FL_33" }] },
    { Type: "Branch", FlowID: "FL_34", Description: "n over price", BranchLogic: when(leaf({ LogicType: "EmbeddedField", LeftOperand: "n", Operator: "LessThan", RightOperand: "${e://Field/price}" })), Flow: [{ Type: "EndSurvey", FlowID: "FL_35" }] },
  ];
  const rank = q("QID20", { QuestionText: "Rank them", DataExportTag: "RANK", QuestionType: "RO", Selector: "DND", SubSelector: "TX", Choices: { 1: { Display: "Price" }, 2: { Display: "Speed" }, 4: { Display: "Design" } }, ChoiceOrder: [1, 2, 4] });
  const share = q("QID21", { QuestionText: "Share of spend", DataExportTag: "SHARE", QuestionType: "CS", Selector: "VRTL", SubSelector: "TX", Choices: { 1: { Display: "Online" }, 2: { Display: "In store" } }, ChoiceOrder: [1, 2] });
  const dl = (id: string, tag: string, ...xs: Record<string, unknown>[]) => q(id, { QuestionText: tag, DataExportTag: tag, QuestionType: "TE", Selector: "SL", DisplayLogic: { ...when(...xs), inPage: false } });
  const logicQs = [
    dl("QID30", "TOP2", qleaf("q://QID20/ChoiceNumericEntryValue/4", "LessThanOrEqual", "2")),
    dl("QID31", "FIRST", qleaf("q://QID20/ChoiceNumericEntryValue/2", "EqualTo", "1")),
    dl("QID32", "BELOW1", qleaf("q://QID20/ChoiceNumericEntryValue/1", "GreaterThan", "1")),
    dl("QID33", "ONLINE", qleaf("q://QID21/ChoiceNumericEntryValue/1", "GreaterThan", "50")),
    dl("QID34", "SAW_BETA", qleaf("q://QID1/SelectableChoice/2", "Displayed")),
    dl("QID38", "ZIP_RANGE", qleaf("q://QID4/ChoiceTextEntryValue", "GreaterThanOrEqual", "10000"), qleaf("q://QID4/ChoiceTextEntryValue", "LessThan", "20000")),
    dl("QID36", "FIELD_GT", qleaf("q://QID2/ChoiceTextEntryValue/1", "GreaterThan", "5")),
    dl("QID37", "SAW_ROW", qleaf("q://QID3/SelectableChoice/2/3", "Displayed")),
    dl("QID35", "SAW_TEXT", qleaf("q://QID7/DisplayableQuestion/1", "Displayed")),
  ];
  /* choices carried from the grid: the rows that were rated Good */
  const best = q("QID40", { QuestionText: "Of those you rated Good, which is best?", DataExportTag: "BEST", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: [], ChoiceOrder: [], DynamicChoices: { Locator: "q://QID3/ChoiceGroup/SelectedChoicesForAnswer/3", DynamicType: "ChoiceGroup", Type: "ChoiceGroup" } });
  const bestIs = dl("QID41", "BEST_IS_BETA", qleaf("q://QID40/SelectableChoice/x2", "Selected"));
  /* a grid whose SCALE is carried: one column per brand used */
  const per = q("QID42", { QuestionText: "Which fits each occasion?", DataExportTag: "FIT", QuestionType: "Matrix", Selector: "Likert", SubSelector: "SingleAnswer", Choices: { 1: { Display: "At home" }, 2: { Display: "At work" } }, ChoiceOrder: [1, 2], Answers: [], AnswerOrder: [], DynamicAnswers: { Locator: "q://QID1/ChoiceGroup/SelectedChoices", DynamicType: "ChoiceGroup", Type: "ChoiceGroup" } });
  const fitIs = dl("QID43", "HOME_IS_BETA", qleaf("q://QID42/SelectableChoice/1/x2", "Selected"));
  /* a side-by-side (one choice column, one text column) and a text matrix with three columns */
  const sbs = q("QID50", { QuestionText: "For each device", DataExportTag: "DEV", QuestionType: "SBS", Selector: "SBSMatrix", Choices: { 1: { Display: "Phone" }, 2: { Display: "Laptop" } }, ChoiceOrder: [1, 2],
    AdditionalQuestions: { 1: { QuestionType: "Matrix", Selector: "Likert", SubSelector: "SingleAnswer", QuestionText: "Own it?", Answers: { 1: { Display: "Yes" }, 2: { Display: "No" } }, AnswerOrder: [1, 2], RecodeValues: { 1: "7", 2: "8" }, Choices: { 1: { Display: "Phone" }, 2: { Display: "Laptop" } } },
      2: { QuestionType: "Matrix", Selector: "TE", SubSelector: "Short", QuestionText: "Brand", Answers: { 1: { Display: "Brand" } }, AnswerOrder: [1], Choices: { 1: { Display: "Phone" }, 2: { Display: "Laptop" } } } } });
  const sbsIs = dl("QID51", "OWNS_LAPTOP", qleaf("q://QID50%231/SelectableChoice/2/1", "Selected"));
  const grid3 = q("QID52", { QuestionText: "Three things about each", DataExportTag: "THREE", QuestionType: "Matrix", Selector: "TE", SubSelector: "Short", Choices: { 1: { Display: "Home" }, 2: { Display: "Work" } }, ChoiceOrder: [1, 2], Answers: { 1: { Display: "First" }, 2: { Display: "Second" }, 3: { Display: "Third" } }, AnswerOrder: [1, 2, 3] });
  const grid3Is = dl("QID53", "HOME_SECOND", qleaf("q://QID52/ChoiceTextEntryValue/1/2", "NotEmpty"));
  const main = [use, form, rate, zip, open, open2, show, rank, share, ...logicQs, best, bestIs, per, fitIs, sbs, sbsIs, grid3, grid3Is];
  return {
    SurveyEntry: { SurveyID: "SV_t", SurveyName: "Pending", SurveyLanguage: "EN" },
    SurveyElements: [
      { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
        { Type: "Default", Description: "Main", ID: "BL_main", BlockElements: main.map((e) => ({ Type: "Question", QuestionID: e.PrimaryAttribute })), Options: {} },
        { Type: "Standard", Description: "State", ID: "BL_state", BlockElements: [{ Type: "Question", QuestionID: "QID8" }], Options: {} },
        { Type: "Trash", Description: "Trash", ID: "BL_trash", BlockElements: [] },
      ] },
      { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: flow, Properties: { Count: 40 } } },
      ...main, after,
      quota("QO_a", "Alpha users", "1", 10), quota("QO_b", "Beta users", "2", 20),
      { SurveyID: "SV_t", Element: "SCO", PrimaryAttribute: "Scoring", Payload: { ScoringCategories: [{ ID: "SC_1", Name: "Quality", Description: "" }], ScoringCategoryGroups: [], ScoringSummaryCategory: null, DefaultScoringCategory: "SC_1" } },
      { SurveyID: "SV_t", Element: "QG", PrimaryAttribute: "QG_use", SecondaryAttribute: "Usage", Payload: { ID: "QG_use", Name: "Usage", Quotas: ["QO_a", "QO_b"] } },
      { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: so },
    ],
  };
}

const load = async () => { const a = await analyzeImport(enc(file()), "pending.qsf", { surveyId: "s1" }); assert.ok(a.result?.def, "imports"); return { a, def: a.result!.def as SurveyDefinition }; };
const byVar = (def: SurveyDefinition, v: string): Question => { const x = def.questions.find((y) => y.variableName === v || y.code === v); assert.ok(x, `question ${v}`); return x!; };
type Field = { name: string; source: string; value?: string };
const nodes = (def: SurveyDefinition): Record<string, unknown>[] => { const out: Record<string, unknown>[] = []; const w = (ns: unknown) => { for (const n of (ns as Record<string, unknown>[] | undefined) ?? []) { out.push(n); w(n.children); for (const b of (n.branches as { children?: unknown }[] | undefined) ?? []) w(b.children); w(n.otherwise); } }; w(def.flow); return out; };
const fieldsOf = (def: SurveyDefinition, name: string): Field[] => nodes(def).filter((n) => n.type === "embedded_data").flatMap((n) => n.fields as Field[]).filter((f) => f.name === name);
const branch = (def: SurveyDefinition, id: string): Condition => { const n = nodes(def).find((x) => x.id === id) as { branches?: { when: Condition }[] } | undefined; assert.ok(n?.branches?.[0]?.when, `branch ${id}`); return n!.branches![0].when; };

/** a respondent's answers: Beta and Other ("Gamma brand") used, two contacts, a grid rated, a zip */
function respond(def: SurveyDefinition): ResponseState {
  const st = createResponseState(def);
  const use = byVar(def, "USE"), form = byVar(def, "FORM"), rate = byVar(def, "RATE"), zip = byVar(def, "ZIP");
  st.answers[use.id] = [2, 97];
  setOtherTextFor(st, use, 97, "Gamma brand");
  st.answers[form.id] = { [String(form.rows[0].code)]: "ann@example.org", [String(form.rows[1].code)]: "bob@example.org" };
  st.answers[rate.id] = { [String(rate.rows[0].code)]: 30, [String(rate.rows[1].code)]: 20, [String(rate.rows[2].code)]: 10 };
  st.answers[zip.id] = "10002";
  st.embedded.price = "50"; st.embedded.My_Field = "spaced"; st.embedded.n = "0"; st.embedded.ziplist = "10001,10002,10003";
  return st;
}

test("the reader: math and pipes in a field's value and in a text", () => {
  assert.deepEqual(qsfFieldValue("$e{ e://Field/n + 1 }"), { source: "expression", value: "{{ed.n}} + 1", overAnswers: true });
  assert.deepEqual(qsfFieldValue("$e{ ${e://Field/a} + ${e://Field/b} }"), { source: "expression", value: "{{ed.a}} + {{ed.b}}", overAnswers: true });
  assert.deepEqual(qsfFieldValue("${e://Field/a}"), { source: "expression", value: "{{ed.a}}" });
  assert.deepEqual(qsfFieldValue("${e://Field/a},CRN"), { source: "static", value: "{{ed.a}},CRN" }, "text beside a pipe is text, not an expression");
  assert.deepEqual(qsfFieldValue("https://example.org/r?id=${e://Field/rid}"), { source: "static", value: "https://example.org/r?id={{ed.rid}}" });
  assert.equal(qsfText("$${e://Field/price} or $e{ ${e://Field/price} - 10 } now"), "${{ed.price}} or {{expr: {{ed.price}} - 10}} now");
  assert.deepEqual(unconvertedPiping("${{ed.price}} and ${date://CurrentDate/DS} and $e{ broken"), ["${date://CurrentDate/DS}"], "a price is not a pipe; a date pipe still is");
  assert.equal(qsfText("${e://Field/My%20Field} ${e://field/a-b}"), "{{ed.My_Field}} {{ed.a_b}}");
  assert.equal(qsfText("$e{ never closed"), "$e{ never closed", "math whose brace never closes is left as it was");
});

test("a counter set by math counts: the flow's fields are set in order, in the engine", async () => {
  const { def } = await load();
  const st = respond(def);
  const run = (name: string, at = 0) => { const f = fieldsOf(def, name).filter((x) => x.value !== undefined && x.value !== "" )[at]; assert.ok(f, `field ${name}`); return applyEmbeddedFieldInFlow(def, st, f as never); };
  /* n: declared 0, then "n + 1" written bare and written piped */
  const sets = fieldsOf(def, "n");
  assert.equal(sets.length, 3, "one declaration and two assignments");
  for (const f of sets.slice(1)) { assert.equal(f.source, "expression"); applyEmbeddedFieldInFlow(def, st, f as never); }
  assert.equal(Number(st.embedded.n), 2, "0, then +1 twice");
  assert.equal(Number(run("half").value), 50, "100 / n");
  assert.equal(String(run("label").value), "2,CRN", "text with a pipe is filled in, not computed");
  assert.equal(Number(run("rec1").value), 30, "the recode chosen in grid row 1");
  assert.equal(String(run("typed").value), "Gamma brand", "the text typed beside the Other choice");
  assert.equal(Number(run("dice").value), 3, "a random whole number between 3 and 3");
  assert.equal(Number(run("sdiff").value), 6, "a score inside math, in a field: 7 - 1");
  assert.equal(Number(run("plus").value), 10007, "a question named bare inside math: the zip typed, plus 5");
});

test("a field worked out from ONE CELL of a quota group reads that cell's count", async () => {
  const { def } = await load();
  const st = respond(def);
  const quota = def.quotas.find((x) => x.id === "QG_use");
  assert.ok(quota && quota.cells.length === 2, "the group is one quota with two cells");
  const cellB = quota!.cells.find((c) => c.label === "Beta users")!;
  const counts = { [quota!.id]: { [quota!.cells[0].id]: 9, [cellB.id]: 4 } };
  const left = fieldsOf(def, "left")[0];
  assert.equal(left.source, "static");
  assert.match(left.value ?? "", new RegExp(`\\{\\{expr: 20 - \\{\\{quota\\.QG_use\\.${cellB.id}\\.count\\}\\}\\}\\}`));
  assert.equal(String(applyEmbeddedFieldInFlow(def, st, left as never, { quotaCounts: counts }).value), "16", "20 less the Beta cell's 4, not the group's 13");
  /* the branch "quota Beta has been met": the Beta cell against its own limit of 20 */
  const full = branch(def, "FL_32");
  assert.equal(evaluateCondition(full, { def, state: st, quotaCounts: counts }), false, "4 of 20");
  assert.equal(evaluateCondition(full, { def, state: st, quotaCounts: { [quota!.id]: { [quota!.cells[0].id]: 0, [cellB.id]: 20 } } }), true, "20 of 20");
  assert.equal(evaluateCondition(full, { def, state: st, quotaCounts: { [quota!.id]: { [quota!.cells[0].id]: 25, [cellB.id]: 3 } } }), false, "the OTHER cell being over 20 does not fill this one");
});

test("piped text on the page: a choice's typed text, a form field, a grid row's recode and box, math, a quota cell", async () => {
  const { a, def } = await load();
  const st = respond(def);
  const rate = byVar(def, "RATE");
  setOtherTextFor(st, rate, rowOtherCode(rate.rows[2].code), "A third thing");
  const quota = def.quotas.find((x) => x.id === "QG_use")!;
  const text = byVar(def, "SHOW").text;
  assert.deepEqual(unconvertedPiping(text), [], text);
  const out = resolvePipingText(text, { def, state: st, quotaCounts: { [quota.id]: { [quota.cells[0].id]: 9, [quota.cells[1].id]: 4 } } });
  const part = (k: string) => new RegExp(`(?:^|\\|)${k}=([^|]*)`).exec(out)?.[1];
  assert.equal(part("other"), "Gamma brand");
  assert.equal(part("f2"), "bob@example.org");
  assert.equal(part("rec"), "20");
  assert.equal(part("rowbox"), "A third thing", "the text typed in a grid row's own box");
  assert.equal(part("price"), "$50", "a dollar sign before a piped price stays a dollar sign");
  assert.equal(part("less"), "40");
  assert.equal(part("cell"), "4");
  assert.equal(part("sp"), "spaced", "a field whose name has a space, percent-encoded in the pipe");
  assert.equal(part("lc"), "50", "“field” in lower case");
  assert.equal(part("score"), "7", "the scoring category's Score: 2 for row 1 at Good, 5 for row 2 at Fair");
  assert.equal(part("twice"), "14", "a score inside math");
  assert.equal(part("nobox"), "", "a choice with no text box pipes nothing…");
  assert.ok(a.result!.issues.some((i) => /has no text box/.test(i.message)), "…and the import says so");
});

test("a grid row with its own text box keeps the box", async () => {
  const { def } = await load();
  const rate = byVar(def, "RATE");
  assert.deepEqual(rate.rows.map((r) => r.flags), [[], [], ["other_specify"]]);
});

test("a comparison against a piped value is resolved when the condition is read", async () => {
  const { def } = await load();
  const st = respond(def);
  const inList = branch(def, "FL_30");
  assert.equal(evaluateCondition(inList, { def, state: st }), true, "10002 is in the list");
  st.answers[byVar(def, "ZIP").id] = "90210";
  assert.equal(evaluateCondition(inList, { def, state: st }), false, "90210 is not");
  const under = branch(def, "FL_34");
  st.embedded.n = "7";
  assert.equal(evaluateCondition(under, { def, state: st }), true, "7 < the price field's 50");
  st.embedded.n = "70";
  assert.equal(evaluateCondition(under, { def, state: st }), false);
});

test("custom validation is enforced: it holds or the answer is refused", async () => {
  const { a, def } = await load();
  const st = respond(def);
  const form = byVar(def, "FORM"), rate = byVar(def, "RATE");
  const check = (qq: Question, value: unknown) => { st.answers[qq.id] = value as never; return validateQuestion(def, qq, value, { def, state: st }); };
  const [f1, f2] = form.rows.map((r) => String(r.code));
  assert.deepEqual(check(form, { [f1]: "ann@example.org", [f2]: "bob@example.org" }), [], "two different contacts are accepted");
  assert.equal(check(form, { [f1]: "ann@example.org", [f2]: "ann@example.org" }).length, 1, "the same contact twice is refused");
  const [r1, r2, r3] = rate.rows.map((r) => String(r.code));
  setOtherTextFor(st, rate, rowOtherCode(r3), "A third thing");
  assert.deepEqual(check(rate, { [r1]: 30, [r2]: 20, [r3]: 10 }), [], "rows 1 and 2 both above 10");
  assert.equal(check(rate, { [r1]: 30, [r2]: 10, [r3]: 30 }).length, 1, "row 2 at 10 is refused");
  assert.equal(check(rate, { [r1]: 10, [r2]: 30, [r3]: 30 }).length, 1, "row 1 at 10 is refused");
  const inv = a.report!.fidelity.features.find((f) => f.feature === "validation")!;
  assert.equal(inv.unsupported, 0, JSON.stringify(inv));
});

test("minimum and total characters are length rules", async () => {
  const { def } = await load();
  const st = respond(def);
  const open = byVar(def, "OPEN"), brief = byVar(def, "BRIEF");
  assert.deepEqual(open.validation.map((v) => [v.kind, v.value]), [["min_length", 20]]);
  assert.deepEqual(brief.validation.map((v) => [v.kind, v.value]), [["min_length", 5], ["max_length", 12]]);
  assert.equal(validateQuestion(def, open, "too short", { def, state: st }).length, 1);
  assert.deepEqual(validateQuestion(def, open, "this answer is long enough to pass", { def, state: st }), []);
  assert.equal(validateQuestion(def, brief, "this is far too long", { def, state: st }).length, 1);
  assert.deepEqual(validateQuestion(def, brief, "just right", { def, state: st }), []);
});

test("survey options: what does something is carried, a default is not a finding, the rest says what it did", async () => {
  const a = await analyzeImport(enc(file({
    BackButton: "true", QuestionsPerPage: "2", BallotBoxStuffingPrevention: "false", RecaptchaV3: "true", SaveAndContinue: "true",
    SurveyTermination: "Redirect", EOSRedirectURL: "https://panel.example.org/done?rid=${e://Field/price}",
    SurveyProtection: "PublicSurvey", AnonymizeResponse: "No", ResponseSummary: "No", PartialData: "No", SurveyExpiration: "None", Autoadvance: "true", RelevantID: "true",
  })), "options.qsf", { surveyId: "s1" });
  const def = a.result!.def as SurveyDefinition;
  assert.equal(def.deployment.access.allowRetake, true, "multiple submissions were allowed in the source");
  assert.equal(def.deployment.access.botChallenge, true);
  const last = def.flow[def.flow.length - 1] as { type: string; status?: string; redirectUrl?: string };
  assert.deepEqual([last.type, last.status, last.redirectUrl], ["end", "complete", "https://panel.example.org/done?rid={{ed.price}}"]);
  /* twenty-six questions in the main block, two to a page; the one-question block after it is its own page */
  const pages = nodes(def).filter((n) => n.type === "page").map((n) => ((n.questionIds ?? n.questions ?? []) as unknown[]).length);
  assert.deepEqual(pages, [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1], JSON.stringify(pages));
  const so = Object.fromEntries(a.result!.inventory.filter((i) => i.feature === "survey_option").map((i) => [i.sourceId, i.status]));
  assert.deepEqual(so, { BackButton: "imported", QuestionsPerPage: "imported", BallotBoxStuffingPrevention: "imported", RecaptchaV3: "imported", SurveyTermination: "imported", SaveAndContinue: "imported", Autoadvance: "imported", RelevantID: "unsupported" });
  assert.equal(def.branding.layout.autoAdvance, true, "auto-advance is the survey's own auto-next setting");
  /* the defaults alone: nothing to report */
  const b = await analyzeImport(enc(file({ SurveyProtection: "PublicSurvey", AnonymizeResponse: "No", ResponseSummary: "No", PartialData: "No", SurveyExpiration: "None", BallotBoxStuffingPrevention: "true" })), "defaults.qsf", { surveyId: "s2" });
  assert.deepEqual(b.result!.inventory.filter((i) => i.feature === "survey_option").map((i) => [i.sourceId, i.status]), [["BallotBoxStuffingPrevention", "imported"]]);
  assert.equal((b.result!.def as SurveyDefinition).deployment.access.allowRetake, false);
});

test("choices carried from a grid are the rows answered with that scale point, and a condition on one names that row", async () => {
  const { def } = await load();
  const st = respond(def);
  const rate = byVar(def, "RATE"), best = byVar(def, "BEST");
  const [r1, r2, r3] = rate.rows.map((r) => String(r.code));
  assert.deepEqual(best.carryForward, { sourceQuestionId: rate.id, filter: "answered_rows", columns: [30], into: "options", keepOwn: false });
  st.answers[rate.id] = { [r1]: 30, [r2]: 30, [r3]: 10 } as never;
  assert.deepEqual(effectiveQuestion(best, { def, state: st }).options.map((o) => String(o.code)), [r1, r2], "the two rows rated Good, not the third");
  st.answers[rate.id] = { [r1]: 10, [r2]: 30, [r3]: 30 } as never;
  assert.deepEqual(effectiveQuestion(best, { def, state: st }).options.map((o) => String(o.code)), [r2, r3]);
  const isBeta = byVar(def, "BEST_IS_BETA").displayLogic as Condition;
  st.answers[best.id] = r2 as never;
  assert.equal(evaluateCondition(isBeta, { def, state: st }), true, "the carried choice x2 is the grid's row 2");
  st.answers[best.id] = r3 as never;
  assert.equal(evaluateCondition(isBeta, { def, state: st }), false);
});

test("a grid whose scale points come from another question carries them as its scale", async () => {
  const { a, def } = await load();
  const st = respond(def);
  const use = byVar(def, "USE"), fit = byVar(def, "FIT");
  assert.deepEqual(fit.carryForward, { sourceQuestionId: use.id, filter: "selected", into: "options", keepOwn: false });
  st.answers[use.id] = [1, 2] as never;
  const view = effectiveQuestion(fit, { def, state: st });
  assert.deepEqual(view.options.map((o) => [o.code, o.label]), [[1, "Alpha"], [2, "Beta"]], "the two brands used are the grid's columns");
  assert.equal(view.rows.length, 2, "its own two rows");
  const [home, work] = fit.rows.map((r) => String(r.code));
  const cond = byVar(def, "HOME_IS_BETA").displayLogic as Condition;
  st.answers[fit.id] = { [home]: 2, [work]: 1 } as never;
  assert.equal(evaluateCondition(cond, { def, state: st }), true, "“At home” was answered with the carried choice x2, Beta");
  st.answers[fit.id] = { [home]: 1, [work]: 2 } as never;
  assert.equal(evaluateCondition(cond, { def, state: st }), false);
  assert.deepEqual(validateQuestion(def, fit, st.answers[fit.id], { def, state: st }), [], "an answer on a carried scale point is a valid answer");
  assert.equal(a.result!.inventory.find((i) => i.feature === "carry_forward" && i.sourceId === "QID42 scale")?.status, "imported");
});

test("a side-by-side column in a condition, and a text matrix with several columns, are cells of a mixed grid", async () => {
  const { def } = await load();
  const st = respond(def);
  const dev = byVar(def, "DEV"), three = byVar(def, "THREE");
  assert.equal(dev.type, "composite");
  assert.deepEqual(three.columns.map((c) => [c.label, c.responseType]), [["First", "text"], ["Second", "text"], ["Third", "text"]], "three text columns, not one field a row");
  assert.equal(three.type, "composite");
  const [phone, laptop] = dev.rows.map((r) => String(r.code));
  const owns = byVar(def, "OWNS_LAPTOP").displayLogic as Condition;
  st.answers[dev.id] = { [phone]: { [dev.columns[0].id]: 8 }, [laptop]: { [dev.columns[0].id]: 7, [dev.columns[1].id]: "Acme" } } as never;
  assert.equal(evaluateCondition(owns, { def, state: st }), true, "row 2 of column 1 was answered 1 — the answer coded 7 here");
  st.answers[dev.id] = { [phone]: { [dev.columns[0].id]: 7 }, [laptop]: { [dev.columns[0].id]: 8 } } as never;
  assert.equal(evaluateCondition(owns, { def, state: st }), false);
  const [home] = three.rows.map((r) => String(r.code));
  const second = byVar(def, "HOME_SECOND").displayLogic as Condition;
  st.answers[three.id] = { [home]: { [three.columns[1].id]: "garden" } } as never;
  assert.equal(evaluateCondition(second, { def, state: st }), true);
  st.answers[three.id] = { [home]: { [three.columns[0].id]: "kitchen" } } as never;
  assert.equal(evaluateCondition(second, { def, state: st }), false, "another column of the same row is not that cell");
});

test("a condition on a rank or on an allocated amount reads that item", async () => {
  const { def } = await load();
  const st = respond(def);
  const rank = byVar(def, "RANK"), share = byVar(def, "SHARE");
  const codeOf = (qq: Question, label: string) => qq.options.find((o) => o.label === label)!.code;
  const shown = (v: string) => { const dlq = byVar(def, v); assert.ok(dlq.displayLogic, `${v} has display logic`); return evaluateCondition(dlq.displayLogic as Condition, { def, state: st }); };
  /* Speed first, Design second, Price third */
  st.answers[rank.id] = [codeOf(rank, "Speed"), codeOf(rank, "Design"), codeOf(rank, "Price")];
  assert.equal(shown("TOP2"), true, "Design is ranked 2 — within the top 2");
  assert.equal(shown("FIRST"), true, "Speed is ranked 1");
  assert.equal(shown("BELOW1"), true, "Price is ranked 3, below 1");
  st.answers[rank.id] = [codeOf(rank, "Price"), codeOf(rank, "Speed"), codeOf(rank, "Design")];
  assert.equal(shown("TOP2"), false, "Design is now third");
  assert.equal(shown("FIRST"), false, "Speed is now second");
  assert.equal(shown("BELOW1"), false, "Price is now first");
  st.answers[share.id] = { [String(codeOf(share, "Online"))]: 70, [String(codeOf(share, "In store"))]: 30 };
  assert.equal(shown("ONLINE"), true, "70 is more than 50");
  st.answers[share.id] = { [String(codeOf(share, "Online"))]: 20, [String(codeOf(share, "In store"))]: 80 };
  assert.equal(shown("ONLINE"), false, "20 is not");
});

test("a form field compared as a number is compared as a number, with an operator the publish check accepts", async () => {
  const { a, def } = await load();
  const st = respond(def);
  const form = byVar(def, "FORM");
  const [f1, f2] = form.rows.map((r) => String(r.code));
  const dlq = byVar(def, "FIELD_GT").displayLogic as Condition;
  st.answers[form.id] = { [f1]: "12", [f2]: "x" } as never;
  assert.equal(evaluateCondition(dlq, { def, state: st }), true, "12 > 5");
  st.answers[form.id] = { [f1]: "3", [f2]: "x" } as never;
  assert.equal(evaluateCondition(dlq, { def, state: st }), false, "3 is not");
  /* a zip typed into a text question, between two bounds */
  const range = byVar(def, "ZIP_RANGE").displayLogic as Condition;
  st.answers[byVar(def, "ZIP").id] = "10002";
  assert.equal(evaluateCondition(range, { def, state: st }), true, "10002 is between 10000 and 20000");
  st.answers[byVar(def, "ZIP").id] = "90210";
  assert.equal(evaluateCondition(range, { def, state: st }), false, "90210 is not");
  assert.ok(!(a.result!.quality?.errors ?? []).some((e) => /cannot be used with/.test(String(e))), "the publish check has no operator to complain about");
});

test("“was displayed” is the survey's own operator, not “was selected”", async () => {
  const { def } = await load();
  const st = respond(def);
  const use = byVar(def, "USE");
  const saw = byVar(def, "SAW_BETA").displayLogic as unknown as { operator: string; value: unknown };
  assert.deepEqual([saw.operator, saw.value], ["displayed", 2]);
  st.answers[use.id] = [1];
  assert.equal(evaluateCondition(saw as never, { def, state: st }), true, "Beta was on the screen though it was not chosen");
  const sawRow = byVar(def, "SAW_ROW").displayLogic as unknown as { operator: string; value: unknown; source: Record<string, unknown> };
  assert.deepEqual([sawRow.operator, sawRow.value, sawRow.source.rowCode], ["displayed", String(byVar(def, "RATE").rows[1].code), undefined], "a grid cell “displayed” asks about the row");
  assert.equal(evaluateCondition(sawRow as never, { def, state: st }), true);
  const sawText = byVar(def, "SAW_TEXT").displayLogic as unknown as { operator: string };
  assert.equal(sawText.operator, "displayed", "a text block is never “answered”; it is asked whether it was displayed");
  assert.equal(evaluateCondition(sawText as never, { def, state: st }), true);
});

test("custom CSS: Qualtrics' page names are translated, the author's own classes are kept, the rest is left out and said", async () => {
  const ids: Record<string, string> = { QID1: "q_use" };
  const t = translateQualtricsCss(`
    /* a comment */
    .Skin .QuestionText { font-size: 18px; }
    #QID1 .QuestionBody, #QID99 .QuestionText { margin-top: 4px }
    .cmp-table td, .UserTable td:first-child { padding: 6px }
    .Skin textarea.InputText { min-height: 80px }
    .LanguageSelectorContainer, tr.ChoiceRow.ReadableAlt, #Plug { display: none }
    .Skin { background: #fafafa }
    @media (max-width: 600px) { .cmp-table { font-size: 12px } .Skin #Buttons { padding: 0 } }
    @import url("https://example.org/x.css");
  `, (qid) => ids[qid]);
  assert.equal(t.css, [
    '[data-rs-el="text"]{font-size: 18px;}',
    '[data-qid="q_use"]{margin-top: 4px}',
    ".cmp-table td,.UserTable td:first-child{padding: 6px}",
    ':is(input[type="text"], textarea){min-height: 80px}',
    "&{background: #fafafa}",
    "@media (max-width: 600px){.cmp-table{font-size: 12px}}",
  ].join(""));
  assert.equal(t.kept, 6);
  assert.deepEqual(t.dropped.map((d) => d.selector), ["#QID99 .QuestionText", ".LanguageSelectorContainer", "tr.ChoiceRow.ReadableAlt", "#Plug", ".Skin #Buttons", '@import url("https://example.org/x.css")']);
  assert.ok("reason" in translateSelector("body .Skin #Plug a", () => undefined));
  assert.deepEqual(translateSelector(".QuestionOuter.QID1 label", (x) => ids[x]), { selector: '[data-qid="q_use"] label' });

  /* through the import: one survey-wide style, which the survey's own CSS gate compiles */
  const a = await analyzeImport(enc(file({ BackButton: "false", CustomStyles: { customCSS: ".Skin .QuestionText { font-size: 18px } .cmp-table td { padding: 6px } tr.ChoiceRow { background: red } #QID4 .QuestionBody { border: 1px solid #ccc }" }, Header: "<style>.note { color: #555 }</style>" })), "css.qsf", { surveyId: "s3" });
  const def = a.result!.def as SurveyDefinition;
  const style = def.ux?.styles.find((x) => x.label === "Imported look and feel CSS");
  assert.ok(style?.css, "a survey-wide style");
  const zip = byVar(def, "ZIP");
  assert.ok(style!.css!.includes(`[data-qid="${zip.id}"]{border: 1px solid #ccc}`), style!.css);
  assert.ok(style!.css!.includes(".note{color: #555}"), "a <style> in the header is read too");
  assert.ok(!/ChoiceRow/.test(style!.css!));
  const compiled = compileStyle(def, style!);
  assert.deepEqual(compiled.errors, []);
  assert.ok(compiled.css.length > 0);
  assert.equal(a.result!.inventory.find((i) => i.feature === "custom_css")?.status, "partial");
  assert.ok(a.result!.issues.some((i) => /tr\.ChoiceRow/.test(i.message)), "what was left out is named");
});

void (0 as unknown as FlowNode);

/* ---- 2026-12-10: respondent verification — fraud fields, the captcha question, AI text analysis, attention checks ---- */

function securityFile(): Record<string, unknown> {
  const mc = (id: string, tag: string, text: string, labels: string[], Selector = "SAVR") => q(id, { QuestionText: text, DataExportTag: tag, QuestionType: "MC", Selector, SubSelector: "TX", Choices: Object.fromEntries(labels.map((l, i) => [i + 1, { Display: l }])), ChoiceOrder: labels.map((_, i) => i + 1) });
  const te = (id: string, tag: string, text: string, Settings: Record<string, unknown>, Selector = "ESTB") => q(id, { QuestionText: text, DataExportTag: tag, QuestionType: "TE", Selector, Validation: { Settings: { ForceResponse: "ON", ...Settings } } });
  const ef = (Field: string, Operator: string, RightOperand: string) => leaf({ LogicType: "EmbeddedField", LeftOperand: Field, Operator, RightOperand });
  const br = (FlowID: string, cond: Record<string, unknown>) => ({ Type: "Branch", FlowID, BranchLogic: when(cond), Flow: [{ Type: "EndSurvey", FlowID: `${FlowID}_e` }] });
  return {
    SurveyEntry: { SurveyID: "SV_t", SurveyName: "Security", SurveyLanguage: "EN" },
    SurveyElements: [
      { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [{ Type: "Default", Description: "Main", ID: "BL_main", BlockElements: ["QID1", "QID2", "QID3", "QID4", "QID5", "QID6", "QID7"].map((QuestionID) => ({ Type: "Question", QuestionID })) }] },
      { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
        br("FL_30", ef("Q_RecaptchaScore", "LessThan", "0.5")),
        br("FL_31", ef("Q_RelevantIDFraudScore", "GreaterThanOrEqual", "30")),
        br("FL_32", ef("Q_RelevantIDDuplicateScore", "GreaterThanOrEqual", "75")),
        br("FL_33", ef("Q_RelevantIDDuplicate", "EqualTo", "True")),
        br("FL_34", ef("Q_BallotBoxStuffing", "EqualTo", "true")),
        br("FL_35", ef("Q_TotalDuration", "LessThan", "120")),
        br("FL_36", ef("Q_CHL", "EqualTo", "preview")),
        br("FL_37", ef("Q_Language", "EqualTo", "ES")),
        br("FL_38", ef("Q_CHL", "EqualTo", "email")),
        { Type: "Block", ID: "BL_main", FlowID: "FL_2" },
      ] } },
      { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false" } },
      q("QID1", { QuestionText: "", DataExportTag: "CAP", QuestionType: "Captcha", Selector: "V2" }),
      mc("QID2", "ATT", "For this question, please select “Blue” from the options below.", ["Red", "Blue", "Green"]),
      mc("QID3", "COUNTY", "Which county do you live in? If you do not live in any of these, please select 'None of the above'.", ["North", "South", "None of the above"], "DL"),
      mc("QID4", "MULTI", "Please select “Blue” here.", ["Red", "Blue"], "MAVR"),
      te("QID5", "WHY", "Why do you say that?", { Type: "MinChar", MinChars: "3", AITextAnalysis: "Checks" }),
      te("QID6", "AGE", "Your age", { Type: "ContentType", ContentType: "ValidNumber", ValidNumber: { Min: "18", Max: "99", NumDecimals: "0" }, AITextAnalysis: "Checks" }, "SL"),
      te("QID7", "MORE", "Anything else?", { Type: "AITextAnalysis", AITextAnalysis: "Checks" }),
    ],
  };
}

test("conditions on Qualtrics' fraud fields read the survey's own measures, and act", async () => {
  const a = await analyzeImport(enc(securityFile()), "security.qsf", { surveyId: "s", uid: (() => { let n = 0; return (p: string) => `${p}_${++n}`; })() });
  const def = a.result!.def!;
  const rules: { ref: string; operator: string; value: unknown; kind: string }[] = [];
  const walk = (c: unknown) => { const x = c as { type?: string; source?: { kind: string; ref: string }; operator?: string; value?: unknown; children?: unknown[] }; if (x?.type === "rule" && x.source) rules.push({ kind: x.source.kind, ref: x.source.ref, operator: x.operator!, value: x.value }); for (const k of x?.children ?? []) walk(k); };
  const conds = ["FL_30", "FL_31", "FL_32", "FL_33", "FL_34", "FL_35", "FL_36", "FL_37", "FL_38"].map((id) => branch(def, id));
  for (const c of conds) walk(c);
  const got = rules.map((r) => `${r.kind}:${r.ref} ${r.operator} ${String(r.value)}`);
  assert.deepEqual(got, [
    "behavior:human_score lt 0.5", "behavior:fraud_score gte 30", "behavior:duplicate_score gte 75", "behavior:duplicate eq true", "behavior:duplicate eq true",
    "behavior:elapsed lt 120", "behavior:channel eq preview", "behavior:language eq es", got[8],
  ]);
  assert.match(got[8], /^embedded:Q_CHL eq email$/, "a channel with no counterpart stays the field it was");
  /* judged in the engine: a clean first-time respondent passes every branch; a doubtful repeat one is caught */
  const state = createResponseState(def, { seed: 7 });
  const fires = () => conds.slice(0, 7).map((c) => evaluateCondition(c, { def, state }));
  assert.deepEqual(fires(), [false, false, false, false, false, false, false], "nothing known: nothing acts");
  setBehavior(state, { humanScore: 0.95, duplicate: false, elapsed: 300, channel: "live", language: "en" });
  assert.deepEqual(fires(), [false, false, false, false, false, false, false]);
  setBehavior(state, { humanScore: 0.2, duplicate: true, elapsed: 40, channel: "preview", language: "es" });
  assert.deepEqual(fires(), [true, true, true, true, true, true, true]);
  const said = a.result!.issues.filter((i) => i.type === "converted" && /Qualtrics field Q_/.test(i.message));
  assert.equal(said.length, 8, "each conversion is said, with what stands behind the number");
  assert.ok(said.some((i) => /not Google's reCAPTCHA score/.test(i.message)));
});

test("a captcha question is a verification question in the same place, and holds the page", async () => {
  const a = await analyzeImport(enc(securityFile()), "security.qsf", { surveyId: "s", uid: (() => { let n = 0; return (p: string) => `${p}_${++n}`; })() });
  const def = a.result!.def!;
  const cap = def.questions.find((x) => x.variableName === "CAP")!;
  assert.equal(cap.type, "open_text"); assert.equal(cap.required, true);
  assert.deepEqual((cap.settings as { verification?: unknown }).verification, { kind: "typed", onFail: "block" });
  assert.ok(cap.text.trim(), "it has words to show even when the source had none");
  assert.equal(def.questions[0].id, cap.id, "in the source's position");
  const state = createResponseState(def, { seed: 11 });
  assert.match(validateQuestion(def, cap, "nope", { def, state }).map((e) => e.message).join(" "), /does not match/);
  assert.notEqual(def.deployment.access.botChallenge, true, "the link's challenge, which needs keys, is not switched on by it");
});

test("AI text analysis switches on the open-end checks for text answers only; an instructed response is an attention check", async () => {
  const a = await analyzeImport(enc(securityFile()), "security.qsf", { surveyId: "s", uid: (() => { let n = 0; return (p: string) => `${p}_${++n}`; })() });
  const def = a.result!.def!;
  assert.equal(def.quality.enabled, true);
  for (const id of ["openend.gibberish", "openend.generic", "openend.too_short"]) assert.equal(def.quality.rules[id]?.enabled, true, id);
  const why = def.questions.find((x) => x.variableName === "WHY")!;
  assert.ok(why.validation.some((v) => v.kind === "min_length" && v.value === 3), "the length rule beside it is kept");
  const said = a.result!.issues.find((i) => /AI text analysis/.test(i.message))!;
  assert.match(said.message, /^2 text questions/); assert.match(said.message, /do not ask the respondent to rewrite/);
  assert.ok(!a.result!.inventory.some((i) => /AITextAnalysis/.test(i.sourceId) && i.status === "unsupported"), "no longer reported as not carried");
  assert.ok(!def.questions.find((x) => x.variableName === "MORE")!.notes?.includes("was not carried"));

  const att = def.questions.find((x) => x.variableName === "ATT")!;
  assert.equal(att.attentionCheck?.kind, "instruction");
  assert.deepEqual(att.attentionCheck?.expected.map(String), [String(att.options.find((o) => o.label === "Blue")!.code)]);
  assert.equal(def.questions.find((x) => x.variableName === "COUNTY")!.attentionCheck, undefined, "a real question with an “if none, select …” hint is not one");
  assert.equal(def.questions.find((x) => x.variableName === "MULTI")!.attentionCheck, undefined, "single-choice only");
});

/* ---- 2026-12-10: a count of rows on a grid whose rows are carried from another question ---- */

test("“N or more rows answered A” on a grid with carried rows is counted in the interview, over the rows that respondent has", async () => {
  const grid = (id: string, tag: string, from: string, tail: string) => q(id, { QuestionText: "Rate each", DataExportTag: tag, QuestionType: "Matrix", Selector: "Likert", SubSelector: "SingleAnswer", Choices: [], ChoiceOrder: [],
    DynamicChoices: { DynamicType: "ChoiceGroup", Locator: `q://${from}/ChoiceGroup/${tail}`, Type: "Dynamic" }, Answers: { 1: { Display: "Poor" }, 2: { Display: "Fair" }, 3: { Display: "Good" } }, AnswerOrder: [1, 2, 3] });
  const count = (qid: string, ans: string, Operator: string, RightOperand: string) => leaf({ LogicType: "Question", QuestionID: qid, ChoiceLocator: `q://${qid}/SelectedAnswerCount/${ans}`, LeftOperand: `q://${qid}/SelectedAnswerCount/${ans}`, Operator, RightOperand });
  const br = (FlowID: string, cond: Record<string, unknown>) => ({ Type: "Branch", FlowID, BranchLogic: when(cond), Flow: [{ Type: "EndSurvey", FlowID: `${FlowID}_e` }] });
  const f = {
    SurveyEntry: { SurveyID: "SV_t", SurveyName: "Carried rows", SurveyLanguage: "EN" },
    SurveyElements: [
      { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [{ Type: "Default", Description: "Main", ID: "BL_main", BlockElements: ["QID1", "QID2", "QID3"].map((QuestionID) => ({ Type: "Question", QuestionID })) }] },
      { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
        { Type: "Block", ID: "BL_main", FlowID: "FL_2" },
        br("FL_40", count("QID2", "1", "GreaterThanOrEqual", "2")),
        br("FL_41", count("QID2", "3", "EqualTo", "0")),
        br("FL_42", count("QID3", "2", "GreaterThanOrEqual", "1")),
      ] } },
      { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false" } },
      q("QID1", { QuestionText: "Which have you visited?", DataExportTag: "SEEN", QuestionType: "MC", Selector: "MAVR", SubSelector: "TX", Choices: { 1: { Display: "North" }, 2: { Display: "South" }, 3: { Display: "East" }, 4: { Display: "West" } }, ChoiceOrder: [1, 2, 3, 4] }),
      grid("QID2", "RATE", "QID1", "SelectedChoicesTextEntry"),
      grid("QID3", "AGAIN", "QID2", "UnselectedChoicesForAnswer/3"),
    ],
  };
  const a = await analyzeImport(enc(f), "carried.qsf", { surveyId: "s", uid: (() => { let n = 0; return (p: string) => `${p}_${++n}`; })() });
  const def = a.result!.def!;
  assert.ok(!a.result!.issues.some((i) => /could not be converted|not one of its answers|has no such row/.test(i.message)), JSON.stringify(a.result!.issues.filter((i) => i.severity === "high").map((i) => i.message)));
  assert.deepEqual(a.result!.quality?.errors ?? [], [], "the publish check passes");
  const rate = def.questions.find((x) => x.variableName === "RATE")!, again = def.questions.find((x) => x.variableName === "AGAIN")!;
  const [poor2, noGood, fair1] = ["FL_40", "FL_41", "FL_42"].map((id) => branch(def, id));
  const state = createResponseState(def, { seed: 3 });
  const ev = (c: Condition) => evaluateCondition(c, { def, state });
  /* this respondent visited North, South and West: three rows */
  state.answers[def.questions.find((x) => x.variableName === "SEEN")!.id] = [1, 2, 4];
  state.answers[rate.id] = { 1: 1, 2: 3, 4: 2 };
  /* "unselected choices for answer 3": the rows shown that were not answered Good — South was, so North and West */
  assert.deepEqual(effectiveQuestion(again, { def, state }).rows.map((r) => String(r.code)), ["1", "4"]);
  assert.equal(ev(poor2), false, "one row answered Poor is not two");
  assert.equal(ev(noGood), false, "a row was answered Good");
  state.answers[rate.id] = { 1: 1, 2: 1, 4: 2 };
  assert.equal(ev(poor2), true, "two rows answered Poor");
  assert.equal(ev(noGood), true, "no row answered Good");
  /* the second grid's rows are the first grid's rows not answered Good; the count works there too */
  assert.equal(ev(fair1), false);
  state.answers[again.id] = { 1: 2 };
  assert.equal(ev(fair1), true, "a row of the twice-carried grid answered Fair");
});

/* ---- 2026-12-10: how condition sets are joined ---- */

test("two condition sets joined by “Or If” are OR; by “And If” are AND — read from the set's Type", () => {
  const sel = (qid: string, c: string) => leaf({ LogicType: "Question", QuestionID: qid, ChoiceLocator: `q://${qid}/SelectableChoice/${c}`, LeftOperand: `q://${qid}/SelectableChoice/${c}`, Operator: "Selected" });
  const set = (Type: string, ...xs: Record<string, unknown>[]) => ({ ...Object.fromEntries(xs.map((x, i) => [i, i ? { Conjuction: "And", ...x } : x])), Type });
  const issues: never[] = [];
  const text = (e: unknown): string => { const x = e as { t: string; op?: string; children?: unknown[]; ref?: { id: string; choice?: string } }; return x.t === "group" ? `(${x.children!.map(text).join(` ${x.op} `)})` : `${x.ref!.id}.${x.ref!.choice}`; };
  /* (country 1 and brand 1) OR (country 2 and brand 2) */
  const either = readLogic({ 0: set("If", sel("QID1", "1"), sel("QID2", "1")), 1: set("ElseIf", sel("QID1", "2"), sel("QID2", "2")), Type: "BooleanExpression" }, "t", issues);
  assert.equal(text(either), "((QID1.1 and QID2.1) or (QID1.2 and QID2.2))");
  const both = readLogic({ 0: set("If", sel("QID1", "1")), 1: set("AndIf", sel("QID2", "2")), Type: "BooleanExpression" }, "t", issues);
  assert.equal(text(both), "(QID1.1 and QID2.2)");
  /* And binds tighter: A, OR B, AND C  is  A or (B and C) */
  const mixed = readLogic({ 0: set("If", sel("QID1", "1")), 1: set("ElseIf", sel("QID1", "2")), 2: set("AndIf", sel("QID2", "2")), Type: "BooleanExpression" }, "t", issues);
  assert.equal(text(mixed), "(QID1.1 or (QID1.2 and QID2.2))");
});
