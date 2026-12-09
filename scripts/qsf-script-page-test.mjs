/**
 * IMPORTED QUALTRICS JAVASCRIPT THAT USES THE PAGE, jQuery, THE QUESTION'S ANSWER AND A VIDEO — in the real
 * runtime preview (2026-12-08).
 *
 *   node scripts/qsf-script-page-test.mjs     (runtime on :3001; RUNTIME_URL to override)
 *
 * A QSF written for this test, in the shapes a census of 134 real exports found, is imported with packages/import
 * and a respondent goes through the survey it produces. Nothing is stubbed.
 *
 *   page 1   a choice question, and a text question whose script counts key presses with jQuery on Qualtrics'
 *            own selectors ("#" + questionId + " .InputText", "#NextButton") and writes two embedded fields
 *   page 2   a coding question whose script ticks every choice the page shows, notes how many, and presses Next —
 *            the respondent never acts on this page (with nothing else in it, this script becomes auto-punch rules
 *            on a hidden question instead; the count is what makes it a script to run)
 *   page 3   a question whose script builds a comparison table with jQuery from embedded fields, with its own
 *            <style>; the text shows what pages 1 and 2 wrote
 *   page 4   a clip in the question's text and a script that hides Next until it has ended: Next is held, a seek
 *            ahead is undone, and Next opens when the clip ends
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { sendPreview } from "./lib/preview.mjs";
import { analyzeImport } from "../packages/import/dist/index.js";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

/* three seconds of quiet tone, as a WAV the page can play without the network */
function wav(seconds) {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(4 * Math.sin(i / 6));
  return `data:audio/wav;base64,${b.toString("base64")}`;
}

const q = (id, payload) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, ...payload } });
const sel = (qid, c) => ({ 0: { 0: { LogicType: "Question", QuestionID: qid, QuestionIsInLoop: "no", ChoiceLocator: `q://${qid}/SelectableChoice/${c}`, LeftOperand: `q://${qid}/SelectableChoice/${c}`, Operator: "Selected", Type: "Expression", Description: "If selected" }, Type: "If" }, Type: "BooleanExpression", inPage: false });
const ed = (Field, Value = "") => ({ Description: Field, Type: "Custom", Field, VariableType: "String", Value });

const file = {
  SurveyEntry: { SurveyID: "SV_t", SurveyName: "Scripts on the page", SurveyLanguage: "EN" },
  SurveyElements: [
    { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
      { Type: "Default", Description: "Main", ID: "BL_main", BlockElements: [{ Type: "Question", QuestionID: "QID1" }, { Type: "Question", QuestionID: "QID2" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID3" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID4" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID5" }], Options: {} },
      { Type: "Trash", Description: "Trash", ID: "BL_trash", BlockElements: [] },
    ] },
    { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
      { Type: "EmbeddedData", FlowID: "FL_2", EmbeddedData: [ed("KeyStrokeCount"), ed("CharacterCount"), ed("CodedCount"), ed("ATTR_1", "Battery"), ed("ATTR_2", "Weight"), ed("P1_1", "8 hours"), ed("P1_2", "45 g"), ed("P2_1", "12 hours"), ed("P2_2", "60 g")] },
      { Type: "Block", ID: "BL_main", FlowID: "FL_3" }], Properties: { Count: 3 } } },
    q("QID1", { QuestionText: "Which have you used?", DataExportTag: "USED", QuestionType: "MC", Selector: "MAVR", SubSelector: "TX", Choices: { 1: { Display: "Alpha" }, 2: { Display: "Beta" }, 3: { Display: "Gamma" } }, ChoiceOrder: [1, 2, 3] }),
    q("QID2", { QuestionText: "Tell us why", DataExportTag: "WHY", QuestionType: "TE", Selector: "SL",
      QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function()
{
var k =0;
	var that = this;
	jQuery("#"+ that.questionId+" .InputText ").on('keyup',function(){
		k++;
	});
	jQuery("#NextButton").on('click',function(){
	  Qualtrics.SurveyEngine.setEmbeddedData("KeyStrokeCount", k);
	  Qualtrics.SurveyEngine.setEmbeddedData("CharacterCount", jQuery("#"+ that.questionId+" .InputText ").val().replace(/ /g,'').length);
  });
});` }),
    q("QID3", { QuestionText: "Hidden coding of what was used", DataExportTag: "HID", QuestionType: "MC", Selector: "MAVR", SubSelector: "TX",
      Choices: { 1: { Display: "Coded Alpha", DisplayLogic: sel("QID1", 1) }, 2: { Display: "Coded Beta", DisplayLogic: sel("QID1", 2) }, 3: { Display: "Coded Gamma", DisplayLogic: sel("QID1", 3) } }, ChoiceOrder: [1, 2, 3],
      QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function()
{
var qobj = this;
	var displayedChoices = [];
	jQuery.each(qobj.getChoices(), function(index, value) {
		if(qobj.getChoiceDisplayed(value)) displayedChoices.push(value);
	});
        for (var i=0; i<displayedChoices.length; i++)
                {
				qobj.setChoiceValue(displayedChoices[i], true);
                }
		Qualtrics.SurveyEngine.setEmbeddedData("CodedCount", displayedChoices.length);
		jQuery("#"+this.questionId).hide()  //to hide question
		qobj.clickNextButton();
});` }),
    q("QID4", { QuestionText: "<div>Coded: [\${q://QID3/ChoiceGroup/SelectedChoices}] count: [\${e://Field/CodedCount}] keys: [\${e://Field/KeyStrokeCount}] chars: [\${e://Field/CharacterCount}]</div><div>Which do you prefer?</div>", DataExportTag: "PREF", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "Option 1" }, 2: { Display: "Option 2" } }, ChoiceOrder: [1, 2],
      QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function () {
  var attributeNames = ["\${e://Field/ATTR_1}", "\${e://Field/ATTR_2}"];
  var p1 = ["\${e://Field/P1_1}", "\${e://Field/P1_2}"];
  var p2 = ["\${e://Field/P2_1}", "\${e://Field/P2_2}"];
jQuery('head').find('#cmp-styles').remove();
  if (!jQuery('#cmp-styles').length) {
    jQuery('head').append('<style id="cmp-styles">' +
      '.cmp-wrap{border:3px solid rgb(10, 20, 30);border-radius:12px;max-width:500px !important;margin:0 auto;}' +
      '.cmp-table{width:100%;border-collapse:collapse;font-size:13px;}' +
      '.cmp-table thead th{padding:12px 16px;font-weight:700;}' +
      '</style>');
  }
  var $wrap = jQuery('<div class="cmp-wrap"></div>');
  var $table = jQuery('<table class="cmp-table"></table>');
  $table.append('<thead><tr>' + '<th class="col-attr">Attribute</th>' + '<th class="col-profile">Option 1</th>' + '<th class="col-profile">Option 2</th>' + '</tr></thead>');
  var $tbody = jQuery('<tbody></tbody>');
  for (var i = 0; i < 2; i++) {
    $tbody.append('<tr>' + '<td class="cmp-attr">' + attributeNames[i] + '</td>' + '<td class="cmp-cell">' + p1[i] + '</td>' + '<td class="cmp-cell">' + p2[i] + '</td>' + '</tr>');
  }
  $table.append($tbody);
  $wrap.append($table);
  jQuery(this.questionContainer).find('.QuestionText').append($wrap);
});` }),
    q("QID5", { QuestionText: `<div>Please play the clip to the end.</div><video controls muted width="320" height="40"><source src="${wav(3)}" type="audio/wav"></video>`, DataExportTag: "CLIP", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "I watched it" } }, ChoiceOrder: [1],
      QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function () {
  /* Next shows when the video ends; no skipping. */
  var q = this;
  q.hideNextButton();
  var video = q.getQuestionContainer().querySelector("video");
  if (!video) { q.showNextButton(); return; }
  var maxWatched = 0, seeking = false;
  video.addEventListener("ended", function () { q.showNextButton(); });
  video.addEventListener("timeupdate", function () { if (!seeking && video.currentTime > maxWatched) { maxWatched = video.currentTime; } });
  video.addEventListener("seeking", function () { seeking = true; if (video.currentTime > maxWatched) { video.currentTime = maxWatched; } });
  video.addEventListener("seeked", function () { if (video.currentTime > maxWatched) { video.currentTime = maxWatched; } seeking = false; });
});` }),
    { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false" } },
  ],
};

const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(file)), "page.qsf", { surveyId: "qsfpage" });
const def = a.result?.def;
assert.ok(def, "the file imports");
const Q = (v) => def.questions.find((x) => x.variableName === v);
const on = (def.ux?.behaviors ?? []).filter((b) => b.script && b.enabled !== false);
assert.deepEqual(on.map((b) => def.questions.find((x) => x.id === b.target.questionId).variableName).sort(), ["HID", "PREF", "WHY"], `the three page scripts are attached and switched on (${a.report.scripts.map((s) => s.summary.slice(0, 160)).join(" | ")})`);
assert.ok(on.every((b) => b.compat?.kind === "qualtrics"));
assert.equal((def.ux?.styles ?? []).filter((s) => s.target.questionId === Q("PREF").id && /cmp-wrap/.test(s.css ?? "")).length, 1, "the script's <style> is a style of the survey, on the question");
assert.equal(Q("CLIP").settings.requireComplete, true); assert.equal(Q("CLIP").settings.allowSeek, false);
assert.equal((def.ux?.behaviors ?? []).filter((b) => b.target.questionId === Q("CLIP").id).length, 0, "the video script is a setting, not a script");
ok("import: three scripts attached and switched on, one <style> carried as a survey style, the video script a “watch to the end” setting");
def.deployment = { ...(def.deployment ?? {}), clientSlug: "c", studySlug: "s", languages: ["en"], access: { mode: "open" } };

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
const logs = [];
page.on("console", (m) => { const t = m.text(); if (!/Content Security Policy|report-only/.test(t)) logs.push(`${m.type()}: ${t}`); });
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
const next = () => page.locator('[data-testid="rs-next"]').first();
const card = (v) => `[data-qid="${Q(v).id}"]`;
try {
  await page.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle" });
  await sendPreview(page, { definition: def }, { selector: card("USED") });
  await page.waitForTimeout(2500);

  /* page 1 */
  await page.locator(`${card("USED")} label`, { hasText: "Alpha" }).click();
  await page.locator(`${card("USED")} label`, { hasText: "Gamma" }).click();
  const box = page.locator(`${card("WHY")} input, ${card("WHY")} textarea`).first();
  await box.click();
  await page.keyboard.type("so far ok", { delay: 40 });
  await page.waitForTimeout(400);
  await next().click();

  /* page 2 passes by itself; page 3 */
  await page.waitForSelector(card("PREF"), { timeout: 20000 });
  ok("the hidden coding page ticked what it shows and pressed Next itself (setChoiceValue, clickNextButton)");
  const text3 = await page.locator(card("PREF")).innerText();
  assert.match(text3, /Coded: \[Coded Alpha, ?Coded Gamma\]/, text3.slice(0, 300));
  ok("its answer is the two choices the page showed — Coded Alpha, Coded Gamma — and not the one hidden by display logic");
  assert.match(text3, /count: \[2\]/, text3.slice(0, 300));
  assert.match(text3, /keys: \[9\]/, text3.slice(0, 300));
  assert.match(text3, /chars: \[7\]/, text3.slice(0, 300));
  ok("jQuery on Qualtrics' selectors: 9 key presses counted on “.InputText”, 7 characters read with .val(), written when “#NextButton” is clicked");

  await page.waitForSelector(`${card("PREF")} table.cmp-table`, { timeout: 8000 });
  const cells = await page.locator(`${card("PREF")} table.cmp-table td`).allInnerTexts();
  assert.deepEqual(cells, ["Battery", "8 hours", "12 hours", "Weight", "45 g", "60 g"]);
  const heads = await page.locator(`${card("PREF")} table.cmp-table thead th`).allInnerTexts();
  assert.deepEqual(heads, ["Attribute", "Option 1", "Option 2"]);
  ok("the table the script builds with jQuery is on the page, in the question's text, filled from embedded data");
  const border = await page.locator(`${card("PREF")} .cmp-wrap`).evaluate((el) => getComputedStyle(el).borderTopColor + " " + getComputedStyle(el).borderTopWidth);
  assert.equal(border, "rgb(10, 20, 30) 3px", "the script's own CSS styles it");
  ok("and it is styled by the script's own CSS, carried as a style of the survey");
  await page.locator(`${card("PREF")} label`, { hasText: "Option 2" }).click();
  await next().click();

  /* page 4: the clip */
  await page.waitForSelector(`${card("CLIP")} video`, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="rs-next"]')?.disabled === true, null, { timeout: 8000 });
  assert.match(await page.locator('[data-testid="rs-next-held"]').innerText(), /watch the video to the end/);
  ok("Next is held while the clip in the question's text has not ended, with the reason shown");
  await page.locator(`${card("CLIP")} video`).evaluate(async (v) => { await v.play(); });
  await page.waitForFunction(() => document.querySelector("video").currentTime > 0.4, null, { timeout: 8000 });
  const after = await page.locator(`${card("CLIP")} video`).evaluate(async (v) => { v.currentTime = 2.6; await new Promise((r) => setTimeout(r, 400)); return v.currentTime; });
  assert.ok(after < 2, `a seek ahead is undone (the clip is at ${after.toFixed(2)} s, not 2.6)`);
  assert.equal(await next().isDisabled(), true);
  ok(`seeking ahead is undone (back at ${after.toFixed(1)} s) and Next stays held`);
  await page.waitForFunction(() => document.querySelector('[data-testid="rs-next"]')?.disabled === false, null, { timeout: 15000 });
  ok("Next opens when the clip ends");
  const bad = logs.filter((l) => /ERROR|pageerror|not stored|was not applied/i.test(l));
  assert.deepEqual(bad, [], "no script error and no lost write");
  ok("no script error, no lost write");
} catch (e) {
  console.log(logs.slice(-30).join("\n"));
  throw e;
} finally { await browser.close(); }
console.log(`\n${passed} checks passed`);
