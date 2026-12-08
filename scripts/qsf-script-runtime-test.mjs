/**
 * IMPORTED QUALTRICS JAVASCRIPT, RUNNING — in the real runtime preview (2026-12-08).
 *
 *   node scripts/qsf-script-runtime-test.mjs     (runtime on :3001; RUNTIME_URL to override)
 *
 * A QSF written for this test is imported with packages/import, the survey it produces is handed to the preview,
 * and a respondent goes through it. Nothing is stubbed: the scripts run in the sandboxed frame, write through the
 * engine-checked channel, and what they wrote is read back from the next page, where it is piped into the text.
 *
 *   page 1   a question with the commonest script of the corpus: seconds on the page into an embedded field on Next,
 *            plus a counter kept in a field across pages and a piped field read in the code
 *   page 2   shows the values; its own script appends to the counter and keeps Next hidden for a moment
 *   page 3   shows the counter again
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { sendPreview } from "./lib/preview.mjs";
import { analyzeImport } from "../packages/import/dist/index.js";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const q = (id, payload) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, ...payload } });
const timeScript = (field) => `Qualtrics.SurveyEngine.addOnReady(function(){var start=Date.now();Qualtrics.SurveyEngine.addOnPageSubmit(function(){Qualtrics.SurveyEngine.setEmbeddedData("${field}",Math.round((Date.now()-start)/1000));});});`;
const orderScript = (tag) => `Qualtrics.SurveyEngine.addOnReady(function(){var k="SEEN"+"_ORDER";var xs=String(Qualtrics.SurveyEngine.getEmbeddedData(k)||"").split("|").filter(Boolean);if(xs.indexOf("${tag}")<0){xs.push("${tag}");}Qualtrics.SurveyEngine.setEmbeddedData(k,xs.join("|"));Qualtrics.SurveyEngine.setEmbeddedData("SEEN"+"_POS_"+"${tag}",xs.indexOf("${tag}")+1);});`;
const file = {
  SurveyEntry: { SurveyID: "SV_t", SurveyName: "Scripts that run", SurveyLanguage: "EN" },
  SurveyElements: [
    { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
      { Type: "Default", Description: "Main", ID: "BL_main", BlockElements: [{ Type: "Question", QuestionID: "QID1" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID2" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID3" }], Options: {} },
      { Type: "Trash", Description: "Trash", ID: "BL_trash", BlockElements: [] },
    ] },
    { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
      { Type: "EmbeddedData", FlowID: "FL_2", EmbeddedData: [
        { Description: "TIME_P1", Type: "Custom", Field: "TIME_P1", VariableType: "String", Value: "" }, { Description: "SEEN_ORDER", Type: "Custom", Field: "SEEN_ORDER", VariableType: "String", Value: "" },
        { Description: "Segment", Type: "Custom", Field: "Segment", VariableType: "String", Value: "Growth" }, { Description: "GREETING", Type: "Custom", Field: "GREETING", VariableType: "String", Value: "" }] },
      { Type: "Block", ID: "BL_main", FlowID: "FL_3" }], Properties: { Count: 3 } } },
    q("QID1", { QuestionText: "How satisfied are you?", DataExportTag: "SAT", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "Satisfied" }, 2: { Display: "Not satisfied" } }, ChoiceOrder: [1, 2],
      QuestionJS: `${timeScript("TIME_P1")}\n${orderScript("P1")}\nQualtrics.SurveyEngine.addOnload(function(){ Qualtrics.SurveyEngine.setEmbeddedData("GREETING", "hello-\${e://Field/Segment}"); });` }),
    q("QID2", { QuestionText: "Seconds on the first page: [\${e://Field/TIME_P1}] order: [\${e://Field/SEEN_ORDER}] greeting: [\${e://Field/GREETING}] position: [\${e://Field/SEEN_POS_P1}]", DataExportTag: "SHOW", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "Continue" } }, ChoiceOrder: [1],
      QuestionJS: `${orderScript("P2")}\nQualtrics.SurveyEngine.addOnReady(function(){ var q = this; q.hideNextButton(); setTimeout(function(){ q.showNextButton(); }, 1500); });` }),
    q("QID3", { QuestionText: "Order at the end: [\${e://Field/SEEN_ORDER}]", DataExportTag: "LAST", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "Done" } }, ChoiceOrder: [1] }),
    { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false" } },
  ],
};

const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(file)), "scripts.qsf", { surveyId: "qsfjs" });
const def = a.result?.def;
assert.ok(def, "the file imports");
const behaviors = (def.ux?.behaviors ?? []).filter((b) => b.script);
assert.equal(behaviors.length, 2, "one running script per question that has JavaScript");
assert.ok(behaviors.every((b) => b.enabled !== false), "both switched on");
assert.deepEqual((def.embeddedData ?? []).map((e) => e.name).sort(), ["SEEN_POS_P1", "SEEN_POS_P2"], "the fields the flow did not declare are declared");
ok("import: two scripts wrapped and switched on; the two undeclared fields they write are declared");
def.deployment = { ...(def.deployment ?? {}), clientSlug: "c", studySlug: "s", languages: ["en"], access: { mode: "open" } };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
const logs = [];
page.on("console", (m) => logs.push(`${m.type()}: ${m.text()}`));
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
const sat = def.questions.find((x) => x.variableName === "SAT"), show = def.questions.find((x) => x.variableName === "SHOW"), last = def.questions.find((x) => x.variableName === "LAST");
const next = () => page.locator('[data-rs-button="next"], [data-rs-button="submit"]').first();
try {
  await page.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle" });
  await sendPreview(page, { definition: def }, { selector: `[data-qid="${sat.id}"]` });
  await page.waitForTimeout(3200);
  await page.locator(`[data-qid="${sat.id}"] label`).first().click();
  await next().click();
  await page.waitForSelector(`[data-qid="${show.id}"]`, { timeout: 15000 });
  const text2 = await page.locator(`[data-qid="${show.id}"]`).innerText();
  const secs = Number(/first page: \[(\d+)\]/.exec(text2)?.[1]);
  assert.ok(secs >= 3 && secs <= 30, `the seconds on page 1 were written by the script and piped on page 2 (got “${text2.slice(0, 160)}”)`);
  ok(`page-time script: ${secs} s written to TIME_P1 on Next, read on the next page`);
  /* page 2's own script appends P2 as the page opens, and the piped text follows the field */
  assert.match(text2, /order: \[P1(\|P2)?\]/, text2);
  assert.match(text2, /position: \[1\]/, text2);
  ok("a field read, changed and written back on load (SEEN_ORDER), and a field whose name is joined from texts (SEEN_POS_P1)");
  assert.match(text2, /greeting: \[hello-Growth\]/, text2);
  ok("piped embedded data inside the code is filled in (hello-Growth)");

  /* page 2: Next is hidden by the script, and comes back after its timer */
  const hidden = await next().evaluate((el) => el.closest("[data-rs-ux-hidden]") !== null || getComputedStyle(el).display === "none" || el.offsetParent === null).catch(() => true);
  assert.equal(hidden, true, "Next is hidden while the script holds it");
  await page.waitForFunction(() => { const el = document.querySelector('[data-rs-button="next"], [data-rs-button="submit"]'); return !!el && el.offsetParent !== null && !el.closest("[data-rs-ux-hidden]"); }, null, { timeout: 8000 });
  ok("hideNextButton hides the survey's Next; showNextButton in a timer brings it back");
  await page.locator(`[data-qid="${show.id}"] label`).first().click();
  await next().click();
  await page.waitForSelector(`[data-qid="${last.id}"]`, { timeout: 15000 });
  const text3 = await page.locator(`[data-qid="${last.id}"]`).innerText();
  assert.match(text3, /Order at the end: \[P1\|P2\]/, text3);
  ok("the field carries across pages: page 2's script appended to what page 1's wrote (P1|P2)");
  const bad = logs.filter((l) => /ERROR|refused|not stored|pageerror/i.test(l));
  assert.deepEqual(bad, [], "no script error, refusal or unstored write");
  ok("no script error, no refused write");
} catch (e) {
  console.log(logs.slice(-25).join("\n"));
  throw e;
} finally { await browser.close(); }
console.log(`\n${passed} checks passed`);
