import { test } from "node:test";
import assert from "node:assert/strict";
import { QUESTION_VARIANTS, Question as QuestionSchema, SurveyDefinition, isSelectableVariant, type Question, type QuestionVariantDef } from "@rescript/schema";
import { migrateQuestionType, staleFields } from "./questionShape.js";
import { createQuestionFromVariant, withStarterOptions } from "./questionCreate.js";
import { questionIntegrity, surveyIntegrity } from "./questionIntegrity.js";
import { gridScaleOptions } from "./gridAxes.js";
import { buildVariableDictionary } from "./variables.js";
import { reviewSurvey } from "./surveyReview.js";
import { duplicateQuestion } from "./questionOps.js";
import { measurementOf, isCategorical } from "./analysisFramework.js";

/*
 * EVERY GRID IS WHAT IT SAYS IT IS, AND KEEPS THE LABELS IT WAS GIVEN (2027-01-01).
 *
 * Two faults in production, both made by changing a question's type:
 *   · a Numeric Matrix whose first column was single-select (7 drafts);
 *   · single-select grids drawing "Option 1 · Option 2 · Option 3" across the top in place of the author's scale,
 *     from a hidden column the type change had left behind (46 drafts).
 * Every test here uses labels that exist nowhere else, so a generic or borrowed label cannot pass by accident.
 */

let n = 0; const ids = (p: string) => `${p}_${++n}`;
const V = (id: string): QuestionVariantDef => QUESTION_VARIANTS.find((v) => v.id === id)!;
const SCALE = ["Terrible", "Weak", "Fair", "Good", "Superb", "Sixth", "Seventh"];
const ROWS = ["Alpha brand", "Bravo brand", "Charlie brand", "Delta brand"];
const COLS = ["Units bought", "Price paid", "Times used"];
/** a question of this variant as the picker makes it, then given labels of its own on every axis it has */
function make(id: string): Question {
  const q = withStarterOptions(createQuestionFromVariant(V(id), { code: "G1", variableName: "G1" }, ids), ids);
  q.text = "How do you rate each brand?";
  q.rows = q.rows.map((r, i) => ({ ...r, label: ROWS[i] ?? `Row of its own ${i}` }));
  q.options = q.options.map((o, i) => ({ ...o, label: SCALE[i] ?? `Point of its own ${i}` }));
  q.columns = q.columns.map((c, i) => ({ ...c, label: COLS[i] ?? `Column of its own ${i}`, options: (c.options ?? []).map((o, k) => ({ ...o, label: `Pick ${k + 1} of ${COLS[i] ?? i}` })) }));
  return q;
}
const labels = (xs: { label: string }[] | undefined) => (xs ?? []).map((x) => x.label);
const colTypes = (q: Question) => q.columns.map((c) => c.responseType);
const STRUCTURAL = new Set(["column-type", "scale-on-column", "scale-shadowed", "scale-missing", "variant-type", "variant-unknown", "columns-missing"]);
const structural = (q: Question) => questionIntegrity(q).filter((f) => STRUCTURAL.has(f.rule)).map((f) => f.rule);

test("a choice question changed into a single- or multi-select grid keeps its options as the scale — no hidden column", () => {
  for (const [from, to] of [["single_select.radio", "matrix.single"], ["multi_select.checkbox", "matrix.multi"], ["single_select.radio", "matrix.likert"], ["single_select.dropdown", "matrix.rating"]] as const) {
    const before = make(from);
    const m = migrateQuestionType(before, V(to));
    assert.deepEqual(labels(m.q.options), labels(before.options), `${from} → ${to}: the options are the scale`);
    assert.deepEqual(m.q.columns, [], `${from} → ${to}: nothing is parked in a column`);
    assert.equal(m.q.variant, to);
    QuestionSchema.parse(m.q);
    /* the author then types the scale they want: that is what every reader sees */
    m.q.options = ["Never", "Sometimes", "Always"].map((label, i) => ({ code: i + 1, label, flags: [] })) as Question["options"];
    assert.deepEqual(labels(gridScaleOptions(m.q)), ["Never", "Sometimes", "Always"]);
    assert.deepEqual(structural(m.q), []);
  }
});

test("a single-select grid changed to a Numeric Matrix is a numeric matrix: every column numeric, under the scale's own labels", () => {
  const before = make("matrix.single");
  const m = migrateQuestionType(before, V("matrix.numeric"));
  assert.equal(m.q.type, "composite"); assert.equal(m.q.variant, "matrix.numeric");
  assert.deepEqual(labels(m.q.columns), labels(before.options), "the five headings are the five columns");
  assert.deepEqual([...new Set(colTypes(m.q))], ["numeric"], "and not one of them is single-select");
  assert.ok(m.q.columns.every((c) => (c.options ?? []).length === 0));
  assert.equal(new Set(m.q.columns.map((c) => c.id)).size, 5);
  assert.equal(new Set(m.q.columns.map((c) => c.variableStem)).size, 5);
  assert.deepEqual(labels(m.q.rows), labels(before.rows));
  assert.match(m.changes.find((c) => c.field === "columns")!.detail, /5 scale points became 5 numeric columns with the same labels/);
  assert.deepEqual(structural(m.q), []);
  QuestionSchema.parse(m.q);
  for (const to of ["matrix.text", "matrix.constant_sum"]) {
    const x = migrateQuestionType(make("matrix.multi"), V(to));
    assert.deepEqual(labels(x.q.columns), ["Terrible", "Weak", "Fair"], to);
    assert.ok(colTypes(x.q).every((t) => V(to).columnTypes!.includes(t)), to);
  }
});

test("a grid that can hold a choice column gets the scale as one column of a type it allows", () => {
  const one = migrateQuestionType(make("matrix.single"), V("matrix.dropdown"));
  assert.deepEqual(colTypes(one.q), ["dropdown"]);
  assert.deepEqual(labels(one.q.columns[0]!.options), SCALE.slice(0, 5));
  const many = migrateQuestionType(make("matrix.multi"), V("matrix.dropdown"));
  assert.deepEqual(colTypes(many.q), ["multi_dropdown"], "several answers per row stay several answers per row");
  assert.deepEqual(structural(one.q).concat(structural(many.q)), []);
});

test("a cell grid changed to a single- or multi-select grid: the column labels become the scale", () => {
  const sum = make("matrix.constant_sum");
  const m = migrateQuestionType(sum, V("matrix.multi"));
  assert.equal(m.q.type, "matrix_multi");
  assert.deepEqual(labels(m.q.options), COLS);
  assert.deepEqual(m.q.columns, []);
  assert.deepEqual(structural(m.q), []);
  /* a single dropdown column IS a scale, and comes back as one */
  const dd = migrateQuestionType(make("matrix.dropdown"), V("matrix.single"));
  assert.deepEqual(labels(dd.q.options), ["Pick 1 of Units bought", "Pick 2 of Units bought", "Pick 3 of Units bought"]);
  assert.deepEqual(dd.q.columns, []);
});

test("columns take the type of the grid they are moved into, keep their label and id, and say what they lost", () => {
  const before = make("matrix.dropdown");
  const m = migrateQuestionType(before, V("matrix.numeric"));
  assert.deepEqual(colTypes(m.q), ["numeric"]);
  assert.equal(m.q.columns[0]!.label, "Units bought");
  assert.equal(m.q.columns[0]!.id, before.columns[0]!.id);
  assert.deepEqual(m.q.columns[0]!.options, []);
  assert.match(m.changes.find((c) => c.field === "columns")!.detail, /column “Units bought” was dropdown and is now numeric \(removed: its 3 choices\)/);
  const t = migrateQuestionType({ ...make("matrix.numeric"), columns: make("matrix.numeric").columns.map((c) => ({ ...c, min: 0, max: 99 })) }, V("matrix.text"));
  assert.equal(t.q.columns[0]!.responseType, "text");
  assert.equal(t.q.columns[0]!.max, undefined, "a range means nothing on a text column");
});

test("a cell grid with no variant named is classified by its columns, never stamped Numeric Matrix by default", () => {
  const legacy = (types: string[]): Question => ({ ...make("matrix.numeric"), variant: undefined, columns: types.map((t, i) => ({ id: `c${i}`, label: COLS[i]!, responseType: t, variableStem: `S${i}`, options: t === "single" ? [{ code: 1, label: "Yes" }] : [], validation: [], readOnly: false })) } as unknown as Question);
  const as = (types: string[]) => migrateQuestionType(legacy(types), { baseType: "composite" });
  assert.equal(as(["numeric", "numeric"]).q.variant, "matrix.numeric");
  assert.equal(as(["text", "longtext"]).q.variant, "matrix.text");
  assert.equal(as(["dropdown"]).q.variant, "matrix.dropdown");
  const mixed = as(["single", "numeric"]);
  assert.equal(mixed.q.variant, "matrix.mixed");
  assert.deepEqual(colTypes(mixed.q), ["single", "numeric"], "and its columns are left exactly as they were");
  assert.deepEqual(staleFields(legacy(["single", "numeric"])).filter((c) => c.field === "columns"), [], "a grid from before variants existed is not accused of anything");
});

test("the two states found in production are reported, and the one-click correction repairs them without touching the author's labels", () => {
  /* (1) the shadowed scale: five real options, and a hidden single-select column holding the three starter options */
  const shadowed: Question = { ...make("matrix.single"), columns: [{ id: "g1_c1", label: "How do you rate each brand?", responseType: "single", variableStem: "G1", options: [1, 2, 3].map((k) => ({ code: k, label: `Option ${k}`, flags: [] })), validation: [], readOnly: false }] } as unknown as Question;
  assert.deepEqual(labels(gridScaleOptions(shadowed)), SCALE.slice(0, 5), "every reader takes the author's scale");
  const f1 = questionIntegrity(shadowed).find((f) => f.rule === "scale-shadowed")!;
  assert.equal(f1.severity, "warning"); assert.equal(f1.fixable, true);
  assert.match(f1.actual, /5 options and 1 leftover column holding a different list \(Option 1, Option 2, Option 3\)/);
  assert.deepEqual(staleFields(shadowed).map((c) => `${c.kind} ${c.field}`), ["removed columns"]);
  const fixed1 = migrateQuestionType(shadowed, { baseType: shadowed.type, id: shadowed.variant ?? undefined }).q;
  assert.deepEqual(labels(fixed1.options), SCALE.slice(0, 5)); assert.deepEqual(fixed1.columns, []);
  assert.deepEqual(staleFields(fixed1), [], "and it stays corrected");

  /* (2) the Numeric Matrix whose first column is single-select */
  const wrong: Question = { ...make("matrix.numeric"), columns: [
    { id: "g1_c1", label: "Old scale", responseType: "single", variableStem: "G1", options: [1, 2, 3].map((k) => ({ code: k, label: SCALE[k - 1]!, flags: [] })), validation: [], readOnly: false },
    { id: "c2", label: "Units bought", responseType: "numeric", variableStem: "G1_C2", options: [], validation: [], readOnly: false },
  ] } as unknown as Question;
  const f2 = questionIntegrity(wrong).filter((f) => f.rule === "column-type");
  assert.equal(f2.length, 1); assert.equal(f2[0]!.severity, "error");
  assert.match(f2[0]!.message, /is a Numeric Matrix, but its column “Old scale” is a single column/);
  assert.equal(f2[0]!.expected, "numeric columns"); assert.match(f2[0]!.actual, /column “Old scale” is single/);
  const fixed2 = migrateQuestionType(wrong, { baseType: wrong.type, id: wrong.variant ?? undefined }).q;
  assert.deepEqual(colTypes(fixed2), ["numeric", "numeric"]);
  assert.deepEqual(labels(fixed2.columns), ["Old scale", "Units bought"]);
  assert.deepEqual(questionIntegrity(fixed2).filter((f) => f.severity !== "info"), []);

  /* both reach the review Intelligent Mode is given, with what was expected and what was found */
  const def = SurveyDefinition.parse({ meta: { id: "g", code: "G", title: "G", version: "1" }, questions: [{ ...shadowed, id: "a", code: "A1", variableName: "A1" }, { ...wrong, id: "b", code: "B1", variableName: "B1" }], flow: [{ type: "page", id: "p", questionIds: ["a", "b"] }] });
  const review = reviewSurvey(def).findings.filter((f) => f.category === "structure");
  assert.ok(review.some((f) => f.severity === "critical" && /B1 is a Numeric Matrix, but its column “Old scale” is a single column/.test(f.message) && /Expected: numeric columns/.test(f.message)));
  assert.ok(review.some((f) => f.severity === "warning" && /A1 carries 1 column left by an earlier question type/.test(f.message)));
  assert.deepEqual(surveyIntegrity(def).counts, { error: 1, warning: 1, info: 0 });
});

test("the data dictionary labels a grid's values from the same scale the respondent sees", () => {
  const shadowed = { ...make("matrix.single"), columns: [{ id: "x", label: "x", responseType: "single", variableStem: "X", options: [1, 2, 3].map((k) => ({ code: k, label: `Option ${k}`, flags: [] })), validation: [], readOnly: false }] } as unknown as Question;
  const def = SurveyDefinition.parse({ meta: { id: "g", code: "G", title: "G", version: "1" }, questions: [shadowed], flow: [{ type: "page", id: "p", questionIds: [shadowed.id] }] });
  const vars = buildVariableDictionary(def).filter((v) => v.name.startsWith("G1"));
  assert.ok(vars.length >= 3);
  for (const v of vars) assert.deepEqual(Object.values(v.valueLabels ?? {}), SCALE.slice(0, 5), v.name);
});

test("saved, re-read and duplicated, a grid is the same grid: type, variant, labels and column types", () => {
  for (const id of ["matrix.single", "matrix.multi", "matrix.numeric", "matrix.text", "matrix.dropdown", "matrix.constant_sum", "matrix.likert", "matrix.semantic", "matrix.rating"]) {
    const q = make(id);
    const def = SurveyDefinition.parse({ meta: { id: "g", code: "G", title: "G", version: "1" }, questions: [q], flow: [{ type: "page", id: "p", questionIds: [q.id] }] });
    /* what is stored is JSON; what is loaded is that JSON parsed again */
    const reread = SurveyDefinition.parse(JSON.parse(JSON.stringify(def)));
    const back = reread.questions[0]!;
    const shape = (x: Question) => ({ type: x.type, variant: x.variant, options: labels(x.options), rows: labels(x.rows), columns: x.columns.map((c) => [c.label, c.responseType, labels(c.options)]) });
    assert.deepEqual(shape(back), shape(q), `${id}: stored and re-read`);
    const copy = duplicateQuestion(reread, back.id, ids)!;
    assert.deepEqual(shape(copy), shape(q), `${id}: duplicated`);
    assert.notEqual(copy.id, back.id); assert.notEqual(copy.variableName, back.variableName);
    assert.deepEqual(structural(copy), [], id);
  }
});

test("every grid type changed into every other: the right type, no misfit, no label lost, and nothing left to correct", () => {
  const grids = QUESTION_VARIANTS.filter((v) => v.family === "matrix" && v.status === "stable" && isSelectableVariant(v));
  assert.ok(grids.length >= 12, `${grids.length} grid variants`);
  let pairs = 0;
  for (const a of grids) for (const b of grids) {
    if (a.id === b.id) continue;
    pairs++;
    const before = make(a.id);
    const m = migrateQuestionType(before, b);
    const at = `${a.id} → ${b.id}`;
    assert.equal(m.q.variant, b.id, at);
    assert.equal(m.q.type, b.baseType, at);
    assert.deepEqual(structural(m.q), [], `${at}: ${JSON.stringify(questionIntegrity(m.q).filter((f) => STRUCTURAL.has(f.rule)).map((f) => f.message))}`);
    assert.deepEqual(labels(m.q.rows), labels(before.rows), `${at}: rows`);
    /* what the author configured across the top — the scale's points, or the columns — is still across the top, or is the list of a choice column */
    const top = before.columns.length ? labels(before.columns) : labels(before.options);
    const after = new Set([...labels(m.q.options), ...labels(m.q.columns), ...m.q.columns.flatMap((c) => labels(c.options))]);
    const survivesAsScale = m.q.options.length > 0 && before.columns.length === 1 && (before.columns[0]!.options ?? []).length > 0;   // one choice column became the scale: its LIST is the labels now
    if (top.length && !survivesAsScale && !(b.baseType === "matrix_numeric")) for (const l of top) assert.ok(after.has(l), `${at}: “${l}” was lost (${[...after].join(" | ")})`);
    assert.ok(![...after].some((l) => /^(Option|Column|Choice) \d+$/.test(l)), `${at}: a generic label appeared (${[...after].join(" | ")})`);
    assert.deepEqual(staleFields(m.q).filter((c) => c.kind === "transformed"), [], `${at}: the result needs no further correction`);
    QuestionSchema.parse(m.q);
  }
  assert.ok(pairs >= 130, `${pairs} conversions`);
});

test("a question of every selectable type, as the picker creates it, is what it says it is", () => {
  const made = QUESTION_VARIANTS.filter((v) => isSelectableVariant(v)).map((v) => ({ v, q: withStarterOptions(createQuestionFromVariant(v, { code: "A", variableName: "A" }, ids), ids) }));
  assert.ok(made.length >= 130);
  for (const { v, q } of made) {
    assert.equal(q.variant, v.id); assert.ok(q.type === v.baseType || (v.altBaseTypes ?? []).includes(q.type), v.id);
    assert.deepEqual(questionIntegrity(q).filter((f) => f.severity !== "info").map((f) => `${f.rule}: ${f.message}`), [], v.id);
  }
  assert.equal(new Set(QUESTION_VARIANTS.map((v) => v.id)).size, QUESTION_VARIANTS.length, "every variant id is unique");
});

test("analysis reads a grid at the level its type measures: numbers as numbers, choices as categories", () => {
  /* a Numeric Matrix and a constant-sum grid were "nominal" — a cell grid has no options, and only options were asked about */
  assert.equal(measurementOf(make("matrix.numeric")), "ratio");
  assert.equal(measurementOf(make("matrix.constant_sum")), "ratio");
  assert.equal(isCategorical(measurementOf(make("matrix.numeric"))), false, "a numeric grid is not offered as a category");
  assert.equal(measurementOf(migrateQuestionType(make("matrix.single"), V("matrix.numeric")).q), "ratio", "and one made from a single-select grid is numeric too");
  assert.equal(measurementOf(make("matrix.text")), "text");
  assert.equal(measurementOf(make("matrix.multi")), "multi");
  assert.equal(measurementOf(make("matrix.dropdown")), "nominal");
  assert.equal(measurementOf(make("matrix.slider_matrix")), "ratio");
  assert.ok(isCategorical(measurementOf(make("matrix.single"))));
  assert.equal(measurementOf(make("matrix.likert")), "nominal", "labels of this test's own are not an anchored scale");
  const likert = withStarterOptions(createQuestionFromVariant(V("matrix.likert"), { code: "L", variableName: "L" }, ids), ids);
  assert.equal(measurementOf(likert), "ordinal", "Strongly disagree … Strongly agree is");
  assert.equal(measurementOf(make("matrix.mixed")), "nominal", "a grid that mixes text and number columns has no single level");
});
