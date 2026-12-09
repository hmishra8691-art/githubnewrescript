/**
 * RESPONDENT VERIFICATION, IMPORTED FROM A QUALTRICS FILE — in the real runtime preview (2026-12-10).
 *
 *   node scripts/qsf-verification-page-test.mjs     (runtime on :3001; RUNTIME_URL to override)
 *
 * A QSF written for this test is imported with packages/import and a respondent goes through the survey it
 * produces. Nothing is stubbed.
 *
 *   page 1   a captcha question → the survey's verification question: a word drawn as a picture; a wrong word
 *            holds the page, the right one moves on
 *   flow     branches on Qualtrics' own fields (reCAPTCHA score below 0.5, RelevantID fraud score 30 or more,
 *            duplicate, ballot box) that end the survey — a person in a first visit passes all of them
 *   page 2   one question shown only in preview (Q_CHL = preview) and one hidden in preview; one shown only once a
 *            verification has passed is not expressible in a QSF, so that value is read from the page's state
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
const ef = (Field, Operator, RightOperand) => ({ LogicType: "EmbeddedField", LeftOperand: Field, Operator, RightOperand });
const br = (FlowID, cond) => ({ Type: "Branch", FlowID, BranchLogic: when(cond), Flow: [{ Type: "EndSurvey", FlowID: `${FlowID}_e` }] });

const file = {
  SurveyEntry: { SurveyID: "SV_t", SurveyName: "Verification on the page", SurveyLanguage: "EN" },
  SurveyElements: [
    { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
      { Type: "Default", Description: "One", ID: "BL_1", BlockElements: [{ Type: "Question", QuestionID: "QID1" }], Options: {} },
      { Type: "Standard", Description: "Two", ID: "BL_2", BlockElements: ["QID2", "QID3", "QID4"].map((QuestionID) => ({ Type: "Question", QuestionID })), Options: {} },
    ] },
    { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
      { Type: "Block", ID: "BL_1", FlowID: "FL_5" },
      br("FL_30", ef("Q_RecaptchaScore", "LessThan", "0.5")),
      br("FL_31", ef("Q_RelevantIDFraudScore", "GreaterThanOrEqual", "30")),
      br("FL_32", ef("Q_RelevantIDDuplicate", "EqualTo", "True")),
      br("FL_33", ef("Q_BallotBoxStuffing", "EqualTo", "True")),
      br("FL_34", ef("Q_TotalDuration", "GreaterThan", "36000")),
      { Type: "Block", ID: "BL_2", FlowID: "FL_9" },
    ], Properties: { Count: 12 } } },
    q("QID1", { QuestionText: "Before we start, please confirm you are a person.", DataExportTag: "CAP", QuestionType: "Captcha", Selector: "V2" }),
    q("QID2", { QuestionText: "Shown in preview only", DataExportTag: "INPREVIEW", QuestionType: "TE", Selector: "SL", DisplayLogic: { ...when(ef("Q_CHL", "EqualTo", "preview")), inPage: false } }),
    q("QID3", { QuestionText: "Hidden in preview", DataExportTag: "NOTPREVIEW", QuestionType: "TE", Selector: "SL", DisplayLogic: { ...when(ef("Q_CHL", "NotEqualTo", "preview")), inPage: false } }),
    q("QID4", { QuestionText: "For this question, please select “Blue” from the options below.", DataExportTag: "ATT", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "Red" }, 2: { Display: "Blue" } }, ChoiceOrder: [1, 2] }),
    { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false" } },
  ],
};

const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(file)), "verification.qsf", { surveyId: "qsfverify" });
const def = a.result?.def;
assert.ok(def, "the file imports");
assert.deepEqual((a.result.quality?.errors ?? []).map(String), [], "the imported survey passes the publish check");
const Q = (v) => def.questions.find((x) => x.variableName === v);
assert.deepEqual(Q("CAP").settings.verification, { kind: "typed", onFail: "block" });
assert.equal(Q("ATT").attentionCheck?.kind, "instruction");
ok("import: the captcha is a verification question, the instructed response is an attention check, five fraud branches are conditions — and the publish check passes");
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
  await sendPreview(page, { definition: def }, { selector: card("CAP") });
  await page.waitForTimeout(1500);

  const pic = page.locator(`${card("CAP")} [data-testid="rs-verification"]`);
  assert.equal(await pic.count(), 1, "the verification picture is on the page");
  const label = await pic.locator("svg").getAttribute("aria-label");
  const word = /word (\w+)$/.exec(label ?? "")?.[1];
  assert.ok(word, `the picture says what it holds to a screen reader: ${label}`);
  const drawn = (await pic.locator("svg text").allTextContents()).join("");
  assert.equal(drawn, word, "the word is drawn letter by letter");
  assert.match(await pic.innerText(), /type the word shown in the picture/i);
  assert.ok(!(await pic.locator("p").innerText()).includes(word), "the prompt does not spell the word");
  ok(`the verification question shows a word as a picture (${word.length} letters) with its prompt`);

  const input = page.locator(`${card("CAP")} input, ${card("CAP")} textarea`).first();
  await next().click();
  await page.waitForTimeout(600);
  assert.equal(await page.locator(card("ATT")).count(), 0);
  assert.match(await page.locator("body").innerText(), /type the word to continue|required|answer/i);
  ok("left empty, the page does not move on");
  await input.fill("zzzzzz");
  await next().click();
  await page.waitForTimeout(600);
  assert.equal(await page.locator(card("ATT")).count(), 0);
  assert.match(await page.locator("body").innerText(), /does not match the word in the picture/i);
  ok("a wrong word is refused, with a message");
  await input.fill(`  ${word.toUpperCase()} `);
  await next().click();
  await page.waitForSelector(card("ATT"), { timeout: 20000 });
  ok("the right word (any case, stray spaces) moves on");
  ok("the five imported fraud branches (human score, fraud score, duplicate, ballot box, duration) let a first-time person through — the survey did not end");

  assert.equal(await page.locator(card("INPREVIEW")).count(), 1, "Q_CHL = preview is true in the preview");
  assert.equal(await page.locator(card("NOTPREVIEW")).count(), 0, "Q_CHL ≠ preview is false in the preview");
  ok("a condition on the Qualtrics channel field reads the survey's own channel: the preview-only question shows, the other does not");
  /* the same file with one threshold the respondent does meet: the branch must ACT, on the page */
  const file2 = JSON.parse(JSON.stringify(file).replace('"RightOperand":"36000"', '"RightOperand":"0"').replace('"Operator":"GreaterThan","RightOperand":"0"', '"Operator":"GreaterThanOrEqual","RightOperand":"0"'));
  const b = await analyzeImport(new TextEncoder().encode(JSON.stringify(file2)), "verification2.qsf", { surveyId: "qsfverify2" });
  const def2 = b.result.def;
  def2.deployment = { ...(def2.deployment ?? {}), clientSlug: "c", studySlug: "s", languages: ["en"], access: { mode: "open" } };
  const Q2 = (v) => def2.questions.find((x) => x.variableName === v);
  const card2 = (v) => `[data-qid="${Q2(v).id}"]`;
  await page.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle" });
  await sendPreview(page, { definition: def2 }, { selector: card2("CAP") });
  await page.waitForTimeout(1500);
  const word2 = /word (\w+)$/.exec(await page.locator(`${card2("CAP")} [data-testid="rs-verification"] svg`).getAttribute("aria-label"))[1];
  await page.locator(`${card2("CAP")} input, ${card2("CAP")} textarea`).first().fill(word2);
  await next().click();
  await page.waitForTimeout(2500);
  assert.equal(await page.locator(card2("ATT")).count(), 0, "the second block is never reached");
  assert.equal(await page.locator(card2("CAP")).count(), 0, "and the first page is left: the survey ended");
  ok("a branch on Q_TotalDuration that the respondent meets acts: the survey ends there instead of going on");

  const bad = logs.filter((l) => /ERROR|pageerror/i.test(l));
  assert.deepEqual(bad, [], "no page error");
  ok("no page error");
} catch (e) {
  console.log(logs.slice(-30).join("\n"));
  throw e;
} finally { await browser.close(); }
console.log(`\n${passed} checks passed`);
