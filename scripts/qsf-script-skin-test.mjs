/**
 * IMPORTED QUALTRICS JAVASCRIPT THAT WORKS ON QUALTRICS' OWN FIELD NAMES — in the real runtime preview (2026-12-09).
 *
 *   node scripts/qsf-script-skin-test.mjs     (runtime on :3001; RUNTIME_URL to override)
 *
 * The scripts below are written for this test in the shapes a census of 134 real exports found still switched off:
 * they find fields as `input[type=checkbox]:checked`, `input[name="QR~QID5~1"]:checked`, `#QR~QID3~2`, read a
 * ticked field's `value` as the Qualtrics choice id, tick a field (`.click()`, `checked = true`), rewrite what is
 * typed, limit its length, and stop pasting. A QSF with them is imported and a respondent goes through it.
 * Nothing is stubbed: what is asserted is the respondent's real page and what the next page shows was stored.
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { sendPreview } from "./lib/preview.mjs";
import { analyzeImport } from "../packages/import/dist/index.js";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const q = (id, payload) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, Configuration: {}, ...payload } });
const ed = (Field, Value = "") => ({ Description: Field, Type: "Custom", Field, VariableType: "String", Value });

/* a limit on how many may be ticked, counted from the page's own fields; the choice id read from the field */
const LIMIT = `Qualtrics.SurveyEngine.addOnReady(function(){
var self=this;
var engine=Qualtrics.SurveyEngine;
function container(){return document.getElementById(self.questionId)||self.getQuestionContainer();}
function choiceId(x){var m=x.id.match(/-(\\d+)$/);return m?+m[1]:Number(x.value);}
function checkedIds(){return Array.from(container().querySelectorAll("input[type=checkbox]:checked,input[type=radio]:checked")).map(choiceId);}
var limit=Number("\${e://Field/CHILDREN}");var c=container(),m=document.createElement("p");m.setAttribute("role","alert");c.appendChild(m);
function check(){var ids=checkedIds();var over=ids.length>limit;m.textContent=over?"You reported "+limit+" children.":"";engine.setEmbeddedData("TICKED",ids.join("+"));if(over)self.disableNextButton();else self.enableNextButton();}
c.addEventListener("change",check);check();
});`;
/* the choice ticked, read from the page when Next is pressed, by Qualtrics' choice id */
const READ = `Qualtrics.SurveyEngine.addOnReady(function(){
  var E=Qualtrics.SurveyEngine,c=this.getQuestionContainer();
  var r={"1":"A","2":"B","3":"C"};
  E.addOnPageSubmit(function(type){
    if(type&&type!=="next")return;
    var s=c.querySelector('input[type="radio"]:checked');
    E.setEmbeddedData("PICK",s&&Object.prototype.hasOwnProperty.call(r,s.value)?r[s.value]:"none");
  });
});`;
/* a choice ticked by the script, through the field Qualtrics names for it */
const TICK = `Qualtrics.SurveyEngine.addOnReady(function(){
  var qid=this.questionId;
  window.setTimeout(function(){
    var f=document.getElementById("QR~"+qid+"~2");
    if(f){f.click();}
  },50);
});`;
/* what is typed: digits only, no more than five, and no pasting */
const TYPING = `Qualtrics.SurveyEngine.addOnReady(function(){
  var box=this.getQuestionContainer().querySelector(".InputText");
  this.getQuestionContainer().querySelectorAll("input[type=text],textarea,.InputText").forEach(function(x){x.maxLength=5;});
  this.getQuestionContainer().addEventListener('paste', e => e.preventDefault());
  jQuery(box).on("input",function(){ var clean=this.value.replace(/\\D/g,""); if(clean!==this.value){ this.value=clean; } });
});`;
/* a grid read row by row from Qualtrics' field names, with a braceless loop */
const GRID = `Qualtrics.SurveyEngine.addOnReady(function(){
var E=Qualtrics.SurveyEngine, container=this.getQuestionContainer();
var recodes={"1":"low","2":"mid","3":"high"};
E.addOnPageSubmit(function(type){
 if(type&&type!=="next")return;
 var seen=0;
 for(var row=1;row<=2;row++){
  var selected=container.querySelector('input[type="radio"][name="QR~'+container.id+'~'+row+'"]:checked');
  var code=selected&&Object.prototype.hasOwnProperty.call(recodes,selected.value)?recodes[selected.value]:"";
  E.setEmbeddedData("GRID_"+row,code);
 }
 for(var k=1;k<=2;k++) seen+=container.querySelectorAll('input[name="QR~'+container.id+'~'+k+'"]').length;
 E.setEmbeddedData("GRID_FIELDS",seen);
});
});`;

/* kept between pages in sessionStorage; a variable of its own called parent; a small drawing; a style worked out as it runs */
const KEEP = `Qualtrics.SurveyEngine.addOnReady(function(){ sessionStorage.setItem("seen", "4"); });`;
const CARD = `Qualtrics.SurveyEngine.addOnReady(function(){
  var parent=this.getQuestionContainer();
  var n=Number(sessionStorage.getItem("seen")||0)+1;
  sessionStorage.setItem("seen", String(n));
  var colour="rgb(1, 2, 3)";
  jQuery("head").append("<style>.pill{color:"+colour+";font-weight:700}</style>");
  jQuery(parent).append('<div class="pill"><svg viewBox="0 0 10 10" width="10" height="10"><circle cx="5" cy="5" r="4" fill="#00aa77"></circle></svg> seen '+n+'</div>');
});`;

const file = {
  SurveyEntry: { SurveyID: "SV_t", SurveyName: "Scripts on Qualtrics' names", SurveyLanguage: "EN" },
  SurveyElements: [
    { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
      { Type: "Default", Description: "One", ID: "BL_1", BlockElements: ["QID1", "QID2", "QID3", "QID4", "QID5"].map((QuestionID) => ({ Type: "Question", QuestionID })), Options: {} },
      { Type: "Standard", Description: "Two", ID: "BL_2", BlockElements: [{ Type: "Question", QuestionID: "QID6" }, { Type: "Question", QuestionID: "QID7" }], Options: {} },
      { Type: "Trash", Description: "Trash", ID: "BL_trash", BlockElements: [] },
    ] },
    { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
      { Type: "EmbeddedData", FlowID: "FL_2", EmbeddedData: [ed("CHILDREN", "2"), ed("TICKED"), ed("PICK"), ed("GRID_1"), ed("GRID_2"), ed("GRID_FIELDS")] },
      { Type: "Block", ID: "BL_1", FlowID: "FL_3" }, { Type: "Block", ID: "BL_2", FlowID: "FL_4" },
    ], Properties: { Count: 5 } } },
    q("QID1", { QuestionText: "Which age groups?", DataExportTag: "AGES", QuestionType: "MC", Selector: "MAVR", SubSelector: "TX", Choices: { 1: { Display: "Under 5" }, 2: { Display: "5 to 11" }, 4: { Display: "12 to 17" } }, ChoiceOrder: [1, 2, 4], RecodeValues: { 1: "10", 2: "20", 4: "40" }, QuestionJS: LIMIT }),
    q("QID2", { QuestionText: "Pick one", DataExportTag: "ONE", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "First" }, 2: { Display: "Second" }, 3: { Display: "Third" } }, ChoiceOrder: [1, 2, 3], RecodeValues: { 1: "100", 2: "200", 3: "300" }, QuestionJS: READ }),
    q("QID3", { QuestionText: "Already chosen for you", DataExportTag: "PRE", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "Red" }, 2: { Display: "Green" }, 3: { Display: "Blue" } }, ChoiceOrder: [1, 2, 3], RecodeValues: { 1: "7", 2: "8", 3: "9" }, QuestionJS: TICK }),
    q("QID4", { QuestionText: "Your code", DataExportTag: "CODE", QuestionType: "TE", Selector: "SL", QuestionJS: TYPING + "\n" + KEEP }),
    q("QID5", { QuestionText: "Rate each", DataExportTag: "RATE", QuestionType: "Matrix", Selector: "Likert", SubSelector: "SingleAnswer", Choices: { 1: { Display: "Speed" }, 2: { Display: "Price" } }, ChoiceOrder: [1, 2], Answers: { 1: { Display: "Low" }, 2: { Display: "Middle" }, 3: { Display: "High" } }, AnswerOrder: [1, 2, 3], RecodeValues: { 1: "11", 2: "22", 3: "33" }, QuestionJS: GRID }),
    q("QID6", { DataExportTag: "SHOW", QuestionType: "DB", Selector: "TB", QuestionText: "ticked=[${e://Field/TICKED}] pick=[${e://Field/PICK}] pre=[${q://QID3/ChoiceGroup/SelectedChoices}] code=[${q://QID4/ChoiceTextEntryValue}] g1=[${e://Field/GRID_1}] g2=[${e://Field/GRID_2}] fields=[${e://Field/GRID_FIELDS}]" }),
    q("QID7", { QuestionText: "A card the script draws", DataExportTag: "CARD", QuestionType: "TE", Selector: "SL", QuestionJS: CARD }),
    { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false" } },
  ],
};

const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(file)), "skin.qsf", { surveyId: "qsfskin" });
const def = a.result?.def;
assert.ok(def, "the file imports");
const Q = (v) => def.questions.find((x) => x.variableName === v);
const on = (def.ux?.behaviors ?? []).filter((b) => b.script && b.enabled !== false);
assert.deepEqual(on.map((b) => def.questions.find((x) => x.id === b.target.questionId).variableName).sort(), ["AGES", "CARD", "CODE", "ONE", "PRE", "RATE"], `all six scripts are attached and switched on (${a.report.scripts.map((s) => s.summary.slice(-260)).join(" || ")})`);
ok("import: the six scripts — a tick count, a read on Next, a tick by the script, a typing rule, a grid read, a drawn card — are attached and switched on");
def.deployment = { ...(def.deployment ?? {}), clientSlug: "c", studySlug: "s", languages: ["en"], access: { mode: "open" } };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 1300 } });
const logs = [];
page.on("console", (m) => { const t = m.text(); if (!/Content Security Policy|report-only/.test(t)) logs.push(`${m.type()}: ${t}`); });
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
const next = () => page.locator('[data-testid="rs-next"]').first();
const card = (v) => `[data-qid="${Q(v).id}"]`;
const nextShown = async () => (await next().count()) > 0 && await next().isVisible();
try {
  await page.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle" });
  await sendPreview(page, { definition: def }, { selector: card("AGES") });
  await page.waitForTimeout(2000);

  /* the script ticked "Green" itself, through #QR~QID3~2 */
  await page.waitForFunction((sel) => { const r = document.querySelector(`${sel} input[type="radio"][value="8"]`); return !!r && r.checked; }, card("PRE"), { timeout: 8000 });
  ok("a field ticked by the script (document.getElementById(\"QR~QID3~2\").click()) is ticked on the respondent's page — the option coded 8");

  /* the limit: two children, three age groups ticked */
  await page.locator(`${card("AGES")} label`, { hasText: "Under 5" }).click();
  await page.locator(`${card("AGES")} label`, { hasText: "5 to 11" }).click();
  await page.waitForTimeout(500);
  assert.equal(await nextShown(), true, "two ticked: Next is there");
  await page.locator(`${card("AGES")} label`, { hasText: "12 to 17" }).click();
  await page.waitForFunction((sel) => /You reported 2 children\./.test(document.querySelector(sel)?.textContent ?? ""), card("AGES"), { timeout: 8000 });
  await page.waitForFunction(() => { const b = document.querySelector('[data-testid="rs-next"]'); return !b || getComputedStyle(b).display === "none" || b.hidden || b.offsetParent === null; }, null, { timeout: 8000 });
  ok("three ticked against a limit of two: the script's message is on the page and Next is taken away (it counted input:checked)");
  await page.locator(`${card("AGES")} label`, { hasText: "5 to 11" }).click();
  await page.waitForFunction((sel) => !/You reported/.test(document.querySelector(sel)?.textContent ?? ""), card("AGES"), { timeout: 8000 });
  await page.waitForFunction(() => { const b = document.querySelector('[data-testid="rs-next"]'); return !!b && b.offsetParent !== null; }, null, { timeout: 8000 });
  ok("one unticked: the message goes and Next is back");

  /* typing: digits only, five at most, no paste */
  const box = page.locator(`${card("CODE")} input, ${card("CODE")} textarea`).first();
  await page.waitForFunction((sel) => document.querySelector(`${sel} input, ${sel} textarea`)?.getAttribute("maxlength") === "5", card("CODE"), { timeout: 8000 });
  ok("the typing limit the script set (maxLength = 5) is on the respondent's field");
  await box.click();
  await page.keyboard.type("12a3", { delay: 60 });
  await page.waitForFunction((sel) => (document.querySelector(`${sel} input, ${sel} textarea`)?.value ?? "") === "123", card("CODE"), { timeout: 8000 });
  ok("what the script rewrites as it is typed (digits only) is what the field holds: “12a3” became “123”");
  const pasted = await box.evaluate((el) => { const ev = new Event("paste", { bubbles: true, cancelable: true }); el.dispatchEvent(ev); return ev.defaultPrevented; });
  assert.equal(pasted, true, "a paste into the field is stopped");
  ok("pasting into the field is stopped (the script's paste handler calls preventDefault)");

  /* the single choice and the grid, read on Next */
  await page.locator(`${card("ONE")} label`, { hasText: "Second" }).click();
  await page.locator(`${card("RATE")} [data-rs-id="1::33"] [role="radio"], ${card("RATE")} [data-rs-id="1::33"] input`).first().click();
  await page.locator(`${card("RATE")} [data-rs-id="2::11"] [role="radio"], ${card("RATE")} [data-rs-id="2::11"] input`).first().click();
  await page.waitForTimeout(400);
  await next().click();

  await page.waitForSelector(card("SHOW"), { timeout: 20000 });
  const text = await page.locator(card("SHOW")).innerText();
  const part = (k) => new RegExp(`${k}=\\[([^\\]]*)\\]`).exec(text)?.[1];
  assert.equal(part("ticked"), "1+4", text);
  ok("the ticked fields' values are Qualtrics' choice ids (1 and 4), not this survey's codes (10 and 40)");
  assert.equal(part("pick"), "B", text);
  ok("the choice read on Next from input[type=radio]:checked is choice 2 (“B”)");
  assert.equal(part("pre"), "Green", text);
  ok("the choice the script ticked is the stored answer: Green");
  assert.equal(part("code"), "123", text);
  assert.equal(part("g1"), "high", text);
  assert.equal(part("g2"), "low", text);
  assert.equal(part("fields"), "6", text);
  ok("the grid is read by Qualtrics' field names (QR~QID5~row): row 1 high, row 2 low, three fields a row — with a braceless loop");
  await page.waitForSelector(`${card("CARD")} .pill`, { timeout: 8000 });
  assert.match(await page.locator(`${card("CARD")} .pill`).innerText(), /seen 5/);
  ok("what a script kept in sessionStorage on page 1 (4) is there on page 2: the card says “seen 5”");
  assert.equal(await page.locator(`${card("CARD")} .pill svg circle`).count(), 1);
  assert.equal(await page.locator(`${card("CARD")} .pill svg circle`).getAttribute("fill"), "#00aa77");
  ok("the small drawing the script builds (an svg circle) is on the page");
  await page.waitForFunction((sel) => getComputedStyle(document.querySelector(sel)).color === "rgb(1, 2, 3)", `${card("CARD")} .pill`, { timeout: 8000 });
  ok("a style the script works out as it runs is applied, through the survey's own CSS gate");
  const bad = logs.filter((l) => /ERROR|pageerror|not stored|was not applied/i.test(l));
  assert.deepEqual(bad, [], "no script error and no lost write");
  ok("no script error, no lost write");
} catch (e) {
  console.log(logs.slice(-40).join("\n"));
  throw e;
} finally { await browser.close(); }
console.log(`\n${passed} checks passed`);
