/**
 * IMPORTED QUALTRICS MATH, PIPES, CUSTOM VALIDATION, "WAS DISPLAYED" AND CUSTOM CSS — in the real runtime preview
 * (2026-12-08).
 *
 *   node scripts/qsf-pending-page-test.mjs     (runtime on :3001; RUNTIME_URL to override)
 *
 * A QSF written for this test is imported with packages/import and a respondent goes through the survey it
 * produces. Nothing is stubbed.
 *
 *   page 1   a multi-select with an "Other" box, and a two-field form whose custom validation says the two fields
 *            must differ; a minimum-length text
 *   flow     a counter set by Qualtrics math, twice; a field built from text and a pipe
 *   page 2   a text that pipes the Other text, the second form field, the counter, math on a price, and a line
 *            styled by the survey's custom CSS; a question shown only if a choice was DISPLAYED (not selected) on
 *            page 1; a grid whose scale points are carried from the multi-select
 *   end      the survey ends by redirect, with a piped id
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { sendPreview } from "./lib/preview.mjs";
import { analyzeImport } from "../packages/import/dist/index.js";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const q = (id, payload) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, Configuration: {}, ...payload } });
const when = (...xs) => ({ 0: { ...Object.fromEntries(xs.map((x, i) => [i, { Type: "Expression", ...x }])), Type: "If" }, Type: "BooleanExpression" });
const qleaf = (loc, Operator, RightOperand) => ({ LogicType: "Question", QuestionID: /QID\d+/.exec(loc)[0], ChoiceLocator: loc, LeftOperand: loc, Operator, ...(RightOperand !== undefined ? { RightOperand } : {}) });
const ed = (FlowID, Field, Value) => ({ Type: "EmbeddedData", FlowID, EmbeddedData: [{ Description: Field, Type: "Custom", Field, VariableType: "String", Value }] });

const file = {
  SurveyEntry: { SurveyID: "SV_t", SurveyName: "Pending on the page", SurveyLanguage: "EN" },
  SurveyElements: [
    { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
      { Type: "Default", Description: "One", ID: "BL_1", BlockElements: ["QID1", "QID2", "QID3"].map((QuestionID) => ({ Type: "Question", QuestionID })), Options: {} },
      { Type: "Standard", Description: "Two", ID: "BL_2", BlockElements: ["QID4", "QID5", "QID6", "QID7"].map((QuestionID) => ({ Type: "Question", QuestionID })), Options: {} },
      { Type: "Trash", Description: "Trash", ID: "BL_trash", BlockElements: [] },
    ] },
    { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
      ed("FL_2", "n", "0"), ed("FL_3", "price", "50"), ed("FL_4", "rid", "R77"),
      { Type: "Block", ID: "BL_1", FlowID: "FL_5" },
      ed("FL_6", "n", "$e{ e://Field/n + 1 }"), ed("FL_7", "n", "$e{ ${e://Field/n} + 1 }"), ed("FL_8", "tag", "${e://Field/rid}-${q://QID2/ChoiceTextEntryValue/1}"),
      { Type: "Block", ID: "BL_2", FlowID: "FL_9" },
    ], Properties: { Count: 12 } } },
    q("QID1", { QuestionText: "Which do you use?", DataExportTag: "USE", QuestionType: "MC", Selector: "MAVR", SubSelector: "TX", Choices: { 1: { Display: "Alpha" }, 2: { Display: "Beta" }, 3: { Display: "Other", TextEntry: "true" } }, ChoiceOrder: [1, 2, 3], RecodeValues: { 1: "1", 2: "2", 3: "97" } }),
    q("QID2", { QuestionText: "Two colleagues", DataExportTag: "FORM", QuestionType: "TE", Selector: "FORM", Choices: { 1: { Display: "First", TextEntry: "true" }, 2: { Display: "Second", TextEntry: "true" } }, ChoiceOrder: [1, 2],
      Validation: { Settings: { ForceResponse: "OFF", Type: "CustomValidation", CustomValidation: { Logic: when(qleaf("q://QID2/ChoiceTextEntryValue/1", "NotEqualTo", "${q://QID2/ChoiceTextEntryValue/2}")), Message: { messageID: "MS_x", libraryID: "UR_x" } } } } }),
    q("QID3", { QuestionText: "Say a little more", DataExportTag: "MORE", QuestionType: "TE", Selector: "SL", Validation: { Settings: { ForceResponse: "OFF", Type: "MinChar", MinChars: "8" } } }),
    q("QID4", { DataExportTag: "SHOW", QuestionType: "DB", Selector: "TB", QuestionText: 'other=[${q://QID1/ChoiceTextEntryValue/3}] second=[${q://QID2/ChoiceTextEntryValue/2}] n=[${e://Field/n}] tag=[${e://Field/tag}] was=[$${e://Field/price}] now=[$e{ ${e://Field/price} - 10 }] <span class="note">a styled note</span>' }),
    q("QID5", { QuestionText: "You saw Beta", DataExportTag: "SAWBETA", QuestionType: "TE", Selector: "SL", DisplayLogic: { ...when(qleaf("q://QID1/SelectableChoice/2", "Displayed")), inPage: false } }),
    q("QID6", { QuestionText: "You chose Beta", DataExportTag: "CHOSEBETA", QuestionType: "TE", Selector: "SL", DisplayLogic: { ...when(qleaf("q://QID1/SelectableChoice/2", "Selected")), inPage: false } }),
    q("QID7", { QuestionText: "Which fits each occasion?", DataExportTag: "FIT", QuestionType: "Matrix", Selector: "Likert", SubSelector: "SingleAnswer", Choices: { 1: { Display: "At home" }, 2: { Display: "At work" } }, ChoiceOrder: [1, 2], Answers: [], AnswerOrder: [], DynamicAnswers: { Locator: "q://QID1/ChoiceGroup/SelectedChoices", DynamicType: "ChoiceGroup", Type: "ChoiceGroup" } }),
    { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false", SurveyTermination: "Redirect", EOSRedirectURL: "https://panel.example.org/done?rid=${e://Field/rid}", CustomStyles: { customCSS: ".Skin .note { color: rgb(10, 120, 30); font-weight: 700 } tr.ChoiceRow { background: red }" } } },
  ],
};

const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(file)), "pending.qsf", { surveyId: "qsfpending" });
const def = a.result?.def;
assert.ok(def, "the file imports");
assert.deepEqual((a.result.quality?.errors ?? []).map(String), [], "the imported survey passes the publish check");
const Q = (v) => def.questions.find((x) => x.variableName === v);
assert.equal(Q("FORM").validation.filter((v) => v.kind === "condition").length, 1);
assert.deepEqual(Q("MORE").validation.map((v) => [v.kind, v.value]), [["min_length", 8]]);
assert.equal((def.ux?.styles ?? []).filter((s) => s.target.kind === "survey" && /\.note/.test(s.css ?? "")).length, 1);
const end = def.flow[def.flow.length - 1];
assert.equal(end.redirectUrl, "https://panel.example.org/done?rid={{ed.rid}}");
ok("import: the custom validation is a rule, the minimum length is a rule, the custom CSS is a survey style, the survey ends by redirect — and the publish check passes");
def.deployment = { ...(def.deployment ?? {}), clientSlug: "c", studySlug: "s", languages: ["en"], access: { mode: "open" } };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 1000 } });
const logs = [];
page.on("console", (m) => { const t = m.text(); if (!/Content Security Policy|report-only/.test(t)) logs.push(`${m.type()}: ${t}`); });
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
const next = () => page.locator('[data-testid="rs-next"]').first();
const card = (v) => `[data-qid="${Q(v).id}"]`;
try {
  await page.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle" });
  await sendPreview(page, { definition: def }, { selector: card("USE") });
  await page.waitForTimeout(1500);

  /* page 1: Alpha and Other chosen; Beta shown but not chosen */
  await page.locator(`${card("USE")} label`, { hasText: "Alpha" }).click();
  await page.locator(`${card("USE")} label`, { hasText: "Other" }).click();
  const other = page.locator(`${card("USE")} [data-testid="rs-other-input"]`).first();
  await other.fill("Gamma brand");
  const fields = page.locator(`${card("FORM")} input`);
  assert.equal(await fields.count(), 2, "the form has its two fields");
  await fields.nth(0).fill("Ann");
  await fields.nth(1).fill("Ann");
  await page.locator(`${card("MORE")} input, ${card("MORE")} textarea`).first().fill("short");
  await next().click();
  await page.waitForTimeout(700);
  assert.equal(await page.locator(card("SHOW")).count(), 0, "the page does not move on");
  const p1 = await page.locator("body").innerText();
  assert.match(p1, /Please check your answer\./, "the custom validation's message is shown");
  ok("custom validation: the same name in both fields is refused on the page, with a message");
  assert.match(p1, /8/, "the minimum length is said");
  await fields.nth(1).fill("Bob");
  await next().click();
  await page.waitForTimeout(700);
  assert.equal(await page.locator(card("SHOW")).count(), 0, "still held: the text is shorter than 8 characters");
  ok("minimum characters: five characters are refused where eight are asked for");
  await page.locator(`${card("MORE")} input, ${card("MORE")} textarea`).first().fill("long enough now");
  await next().click();

  /* page 2 */
  await page.waitForSelector(card("SHOW"), { timeout: 20000 });
  ok("with two different names and a long enough text the page moves on");
  const text = await page.locator(card("SHOW")).innerText();
  const part = (k) => new RegExp(`${k}=\\[([^\\]]*)\\]`).exec(text)?.[1];
  assert.equal(part("other"), "Gamma brand", text);
  assert.equal(part("second"), "Bob", text);
  ok("piped text: what was typed beside “Other”, and the form's second field");
  assert.equal(part("n"), "2", text);
  assert.equal(part("tag"), "R77-Ann", text);
  ok("the flow's math: a counter set to n + 1 twice reads 2; a field built from text and a pipe reads R77-Ann");
  assert.equal(part("was"), "$50", text);
  assert.equal(part("now"), "40", text);
  ok("math in the text: $50 stays a price, 50 - 10 is 40");
  const note = await page.locator(`${card("SHOW")} .note`).evaluate((el) => `${getComputedStyle(el).color} ${getComputedStyle(el).fontWeight}`);
  assert.equal(note, "rgb(10, 120, 30) 700", "the survey's custom CSS styles the author's own class");
  ok("custom CSS: the author's class in the question text is styled by the imported look-and-feel CSS");
  assert.equal(await page.locator(card("SAWBETA")).count(), 1, "Beta was displayed on page 1");
  assert.equal(await page.locator(card("CHOSEBETA")).count(), 0, "but it was not chosen");
  ok("“was displayed”: the question on a choice that was shown but not chosen appears; the one on “selected” does not");
  const heads = (await page.locator(`${card("FIT")} thead th`).allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  assert.deepEqual(heads, ["Alpha", "Other"], "the grid's columns are the two choices selected on page 1");
  assert.equal(await page.locator(`${card("FIT")} tbody tr`).count(), 2);
  const cells = await page.locator(`${card("FIT")} tbody [data-rs-el="cell"]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-rs-id")));
  assert.deepEqual(cells, ["1::1", "1::97", "2::1", "2::97"], "each row offers the two carried choices, under their own codes");
  await page.locator(`${card("FIT")} [data-rs-id="1::97"] [role="radio"]`).click();
  assert.equal(await page.locator(`${card("FIT")} [data-rs-id="1::97"] [role="radio"]`).getAttribute("aria-checked"), "true", "a carried column can be chosen");
  ok("a grid whose scale is carried: its columns on the page are the choices selected earlier (Alpha, Other), not Beta");
  const bad = logs.filter((l) => /ERROR|pageerror/i.test(l));
  assert.deepEqual(bad, [], "no page error");
  ok("no page error");
} catch (e) {
  console.log(logs.slice(-30).join("\n"));
  throw e;
} finally { await browser.close(); }
console.log(`\n${passed} checks passed`);
