import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { exportSurvey, verifyExport, EXPORT_FORMATS } from "./exportAdapters.js";
import { analyzeImport } from "./index.js";
import { qsfFixture } from "./fixtures.js";

/* I10 — a survey written out for another platform, with what was left out, and read back. */
const rule = (ref: string, operator: string, value: unknown) => ({ type: "rule", source: { kind: "question", ref }, operator, value });
const make = (extra: { questions?: unknown[]; flow?: unknown[]; over?: Record<string, unknown> } = {}) => SurveyDefinition.parse({
  meta: { id: "x", code: "CSAT_26", title: "Customer study", version: "1", schemaVersion: 1, status: "draft" },
  questions: [
    { id: "q1", code: "S1", variableName: "S1", type: "single_select", text: "Do you own a car?", required: true, options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }] },
    { id: "q2", code: "AGE", variableName: "AGE", type: "numeric", text: "How old are you?", required: true, validation: [{ kind: "min_value", value: 18 }, { kind: "max_value", value: 99 }, { kind: "integer" }] },
    { id: "q3", code: "BRANDS", variableName: "BRANDS", type: "multi_select", text: "Which brands have you heard of?", required: true, randomization: { enabled: true, scope: "options", method: "shuffle" },
      options: [{ code: 10, label: "Toyota" }, { code: 20, label: "Ford & Sons" }, { code: 30, label: "BMW" }, { code: 98, label: "Other", flags: ["other_specify"] }, { code: 99, label: "None of these", flags: ["exclusive"] }] },
    { id: "q4", code: "RATE", variableName: "RATE", type: "matrix_single", text: "How do you rate each?", required: true, rows: [{ code: "1", label: "Toyota" }, { code: "2", label: "Ford" }], options: [{ code: 1, label: "Poor" }, { code: 2, label: "Good" }, { code: 3, label: "Excellent" }],
      displayLogic: { type: "group", op: "or", children: [rule("q3", "selected", 10), rule("q3", "selected", 20)] } },
    { id: "q5", code: "REGION", variableName: "REGION", type: "dropdown", text: "Where do you live?", options: [{ code: 1, label: "North" }, { code: 2, label: "South" }], displayLogic: rule("q1", "selected", 1) },
    { id: "q6", code: "WHY", variableName: "WHY", type: "long_text", text: "Why did you choose {{S1}}?" },
    { id: "q7", code: "EMAIL", variableName: "EMAIL", type: "open_text", text: "Your email", validation: [{ kind: "email" }] },
    ...(extra.questions ?? []),
  ],
  flow: extra.flow ?? [
    { type: "page", id: "p1", questionIds: ["q1", "q2"] },
    { type: "branch", id: "b1", title: "No car", branches: [{ id: "a1", label: "No car", when: rule("q1", "selected", 2), children: [{ type: "end", id: "e_s", status: "screened" }] }] },
    { type: "page", id: "p2", questionIds: ["q3", "q4"] },
    { type: "page", id: "p3", questionIds: ["q5", "q6", "q7", ...((extra.questions ?? []) as { id: string }[]).map((q) => q.id)] },
    { type: "end", id: "e", status: "complete" },
  ],
  ...(extra.over ?? {}),
});

test("a QSF holds every question with its codes, the logic and the screen-out, and reads back identical", async () => {
  const def = make();
  const out = exportSurvey(def, "qsf");
  assert.equal(out.fileName, "CSAT_26.qsf");
  const file = JSON.parse(out.text) as { SurveyElements: { Element: string; Payload: Record<string, unknown> }[] };
  const sq = (tag: string) => file.SurveyElements.find((e) => e.Element === "SQ" && e.Payload.DataExportTag === tag)!.Payload;
  assert.deepEqual(sq("BRANDS").RecodeValues, { 1: "10", 2: "20", 3: "30", 4: "98", 5: "99" });
  assert.equal((sq("BRANDS").Choices as Record<string, { ExclusiveAnswer?: boolean; TextEntry?: string }>)[5]!.ExclusiveAnswer, true);
  assert.equal((sq("BRANDS").Choices as Record<string, { TextEntry?: string }>)[4]!.TextEntry, "true");
  assert.deepEqual(sq("BRANDS").Randomization, { Type: "All" });
  assert.match(String(sq("WHY").QuestionText), /\$\{q:\/\/QID1\/ChoiceGroup\/SelectedChoices\}/);
  assert.ok(sq("RATE").DisplayLogic && sq("REGION").DisplayLogic);
  const flow = (file.SurveyElements.find((e) => e.Element === "FL")!.Payload as { Flow: { Type: string; Flow?: { Type: string }[] }[] }).Flow;
  assert.deepEqual(flow.map((f) => f.Type), ["Block", "Branch", "Block"]);
  assert.equal(flow[1]!.Flow![0]!.Type, "EndSurvey");
  assert.deepEqual(out.written, { questions: 7, placeholders: 0, logic: 3, pages: 3 });
  assert.deepEqual(out.losses, []);
  const check = await verifyExport(def, out);
  assert.deepEqual(check.differences, []);
  assert.deepEqual(check.questions, { sent: 7, readBack: 7, same: 7 });
  /* and the screen-out behaves: the file read back has the branch that ends the interview */
  assert.match(out.sentence, /7 questions written with 3 rules\. Nothing is left out\. It has not been loaded into the other platform\./);
});

test("Decipher XML: rows keep their values, conditions and the termination are written, and it reads back", async () => {
  const def = make();
  const out = exportSurvey(def, "decipher");
  assert.match(out.text, /<radio label="S1" optional="0">/);
  assert.match(out.text, /<term label="t_1" cond="S1\.r2">No car<\/term>/);
  assert.match(out.text, /<checkbox label="BRANDS" atleast="1"? ?shuffle="rows">|<checkbox label="BRANDS" shuffle="rows">/);
  assert.match(out.text, /<row label="r2" value="20">Ford &amp; Sons<\/row>/);
  assert.match(out.text, /<noanswer label="r5" value="99">None of these<\/noanswer>/);
  assert.match(out.text, /<radio label="RATE" optional="0" cond="BRANDS\.r1 or BRANDS\.r2">/);
  assert.match(out.text, /<number label="AGE" size="6" optional="0" verify="range\(18,99\)">/);
  assert.match(out.text, /\[pipe: S1\]/);
  assert.equal((out.text.match(/<suspend\/>/g) ?? []).length, 2);
  const check = await verifyExport(def, out);
  assert.equal(check.readable, true);
  assert.equal(check.questions.readBack, 7);
  assert.deepEqual(check.differences, []);
});

test("Triple-S writes the variables and says plainly that it carries no routing", async () => {
  const def = make();
  const out = exportSurvey(def, "triples");
  assert.match(out.text, /<variable ident="1" type="single">\s*<name>S1<\/name>/);
  assert.match(out.text, /<variable ident="\d+" type="multiple">\s*<name>BRANDS<\/name>/);
  assert.match(out.text, /<name>RATE_1<\/name>/);
  assert.match(out.text, /<range from="18" to="99"\/>/);
  assert.ok(out.losses.some((l) => l.where === "Routing" && /no pages, conditions/.test(l.what)));
  const check = await verifyExport(def, out);
  assert.equal(check.questions.readBack, 7);
  assert.deepEqual(check.differences, []);
});

test("what cannot be written is left off and named, never approximated", async () => {
  const def = make({
    questions: [
      { id: "q8", code: "RANK", variableName: "RANK", type: "ranking", text: "Rank these", options: [{ code: 1, label: "A" }, { code: 2, label: "B" }] },
      { id: "q9", code: "DEEP", variableName: "DEEP", type: "single_select", text: "Shown on a nested rule", options: [{ code: 1, label: "A" }, { code: 2, label: "B" }],
        displayLogic: { type: "group", op: "and", children: [rule("q1", "selected", 1), { type: "group", op: "or", children: [rule("q3", "selected", 10), rule("q2", "gt", 40)] }] } },
    ],
    over: { quotas: [{ id: "qa", name: "North", target: 100, cells: [] }] },
  });
  const out = exportSurvey(def, "qsf");
  const where = (w: string) => out.losses.filter((l) => l.where === w).map((l) => l.what).join(" ");
  assert.match(where("RANK"), /no counterpart in this adapter: a text placeholder/);
  assert.match(where("DEEP"), /NOT written: in the file this question is always shown/);
  assert.match(where("Quotas"), /1 quota not written/);
  assert.equal(out.written.placeholders, 1);
  const file = JSON.parse(out.text) as { SurveyElements: { Element: string; Payload: Record<string, unknown> }[] };
  const deep = file.SurveyElements.find((e) => e.Element === "SQ" && e.Payload.DataExportTag === "DEEP")!.Payload;
  assert.equal(deep.DisplayLogic, undefined, "no half-right rule in the file");
  assert.match(out.sentence, /3 things are NOT in the file/);
  /* Decipher can nest and compare a number, so the same rule IS written there */
  const dec = exportSurvey(def, "decipher");
  assert.match(dec.text, /cond="S1\.r1 and \(BRANDS\.r1 or AGE\.ival &gt; 40\)"/);
  assert.ok(!dec.losses.some((l) => l.where === "DEEP"));
  const check = await verifyExport(def, out);
  assert.ok(!check.differences.some((d) => /^RANK|^DEEP/.test(d)), "a named loss is not reported again as a surprise");
});

test("a branch whose condition cannot be written is left out whole when it ends the interview", () => {
  const def = make({ flow: [
    { type: "page", id: "p1", questionIds: ["q1", "q2", "q3", "q4", "q5", "q6", "q7"] },
    { type: "branch", id: "b1", title: "Too young", branches: [{ id: "a1", label: "Too young", when: rule("q2", "lt", 21), children: [{ type: "end", id: "e_s", status: "screened" }] }] },
    { type: "end", id: "e", status: "complete" },
  ] });
  const out = exportSurvey(def, "qsf");
  assert.ok(out.losses.some((l) => /WHOLE branch is left out: nobody is screened out by it/.test(l.what)));
  assert.ok(!out.text.includes("EndSurvey"));
  assert.match(exportSurvey(def, "decipher").text, /<term label="t_1" cond="AGE\.ival &lt; 21">/);
});

test("a survey imported from a QSF goes back out and reads back the same", async () => {
  const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(qsfFixture())), "x.qsf", { surveyId: "s" });
  const def = a.result!.def as SurveyDefinition;
  const out = exportSurvey(def, "qsf");
  const check = await verifyExport(def, out);
  assert.equal(check.readable, true);
  assert.ok(check.questions.same >= 6, check.sentence + " " + check.differences.join(" | "));
  assert.equal(EXPORT_FORMATS.length, 3);
});

test("reading back catches a file that lost a question or changed a code", async () => {
  const def = make();
  const out = exportSurvey(def, "decipher");
  const cut = { ...out, text: out.text.replace(/<number label="AGE"[\s\S]*?<\/number>/, "").replace('value="20"', 'value="21"') };
  const check = await verifyExport(def, cut);
  assert.ok(check.differences.some((d) => /^AGE is in the survey and was not read back/.test(d)));
  assert.ok(check.differences.some((d) => /^BRANDS: answers differ/.test(d)));
  assert.equal(check.questions.readBack, 6);
  const junk = await verifyExport(def, { ...out, text: "not a survey" });
  assert.equal(junk.questions.readBack, 0);
});
