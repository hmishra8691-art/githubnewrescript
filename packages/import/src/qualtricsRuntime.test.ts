/**
 * QUALTRICS QUESTION JAVASCRIPT THAT RUNS (qualtricsRuntime.ts). Every script below is written for this test in
 * the shapes the 134-export census found; none is a client's. A wrapped script is judged by RUNNING it the way the
 * sandboxed frame does — `new Function("rs", code)(rs)` on the loop-guarded code — against an `rs` that records
 * what it was asked, and then pressing Next (the "submit" lifecycle). What matters is what reaches the survey.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { guardScriptLoops, validateUxScript } from "@rescript/engine";
import type { SurveyDefinition } from "@rescript/schema";
import { wrapQualtricsScript } from "./qualtricsRuntime.js";
import { analyzeImport } from "./index.js";

interface Run { writes: [string, unknown][]; calls: string[]; logs: string[]; submit: () => Promise<unknown>; clock: { now: number } }
/** run a wrapped script as the frame does; `embedded` is what the survey already holds; `refuse` names fields the engine would not store */
function run(script: string, embedded: Record<string, unknown> = {}, refuse: string[] = []): Run {
  const out: Run = { writes: [], calls: [], logs: [], submit: async () => undefined, clock: { now: 1_000_000 } };
  const handlers: Record<string, ((e: unknown) => unknown)[]> = {};
  const rs = {
    listen: (ev: string, fn: (e: unknown) => unknown) => { (handlers[ev] ??= []).push(fn); },
    setEmbedded: (name: string, value: unknown) => { if (refuse.includes(name)) return Promise.resolve({ ok: false, reason: "not an embedded field of this survey" }); out.writes.push([name, value]); embedded[name] = value; return Promise.resolve({ ok: true }); },
    getEmbedded: (name: string) => (name in embedded ? embedded[name] : null),
    hide: (t: string) => { out.calls.push(`hide:${t}`); }, show: (t: string) => { out.calls.push(`show:${t}`); },
    log: (...a: unknown[]) => { out.logs.push(a.join(" ")); },
  };
  const realNow = Date.now;
  Date.now = () => out.clock.now;
  try {
    const guarded = guardScriptLoops(script);
    assert.deepEqual(guarded.errors, [], "the loop guard accepts it");
    (globalThis as { __g?: () => void }).__g = () => undefined;
    new Function("rs", guarded.code)(Object.freeze(rs));
  } finally { Date.now = realNow; }
  out.submit = async () => { Date.now = () => out.clock.now; try { return await Promise.all((handlers.submit ?? []).map((h) => h({ event: "submit" }))); } finally { Date.now = realNow; } };
  return out;
}
const ok = (code: string, qid = "QID7") => { const r = wrapQualtricsScript(code, qid); assert.equal(r.ok, true, `wrapped: ${(r.reasons ?? []).join("; ")}`); return r; };
const no = (code: string) => { const r = wrapQualtricsScript(code, "QID7"); assert.equal(r.ok, false); return r.reasons!.join(" | "); };

test("the commonest script — seconds on the page into a field when Next is pressed — writes the seconds", async () => {
  const r = ok(`Qualtrics.SurveyEngine.addOnReady(function(){var start=Date.now();Qualtrics.SurveyEngine.addOnPageSubmit(function(){Qualtrics.SurveyEngine.setEmbeddedData("TIME_T1",Math.round((Date.now()-start)/1000));});});`);
  assert.deepEqual(r.fields, ["TIME_T1"]);
  const x = run(r.script!);
  assert.deepEqual(x.writes, [], "nothing is written while the page is open");
  x.clock.now += 42_400;
  await x.submit();
  assert.deepEqual(x.writes, [["TIME_T1", 42]]);
});

test("an alias for the engine, a `self`, the page-submit type and setJSEmbeddedData: the field is __js_<name>, as in Qualtrics", async () => {
  const r = ok(`Qualtrics.SurveyEngine.addOnReady(function(){var self=this,E=Qualtrics.SurveyEngine,start=Date.now();E.addOnPageSubmit(function(type){if(type&&type!=="next")return;E.setJSEmbeddedData("TIME_S6_SECONDS",String(Math.round((Date.now()-start)/1000)));});});`);
  assert.deepEqual(r.fields, ["__js_TIME_S6_SECONDS"]);
  assert.ok(!/[^_\w.]self\b/.test(r.script!.split("as written in Qualtrics")[1]), "the script's own `self` is renamed (the script check refuses the global of that name)");
  const x = run(r.script!);
  x.clock.now += 7_600;
  await x.submit();
  assert.deepEqual(x.writes, [["__js_TIME_S6_SECONDS", "8"]]);
});

test("reads come back as text, a value written on the page is read back on the page, and a missing field is null", async () => {
  const r = ok(`Qualtrics.SurveyEngine.addOnReady(function(){var k="FREQ"+"_ORDER";var xs=String(Qualtrics.SurveyEngine.getEmbeddedData(k)||"").split("|").filter(Boolean);if(xs.indexOf("T01")<0){xs.push("T01");}Qualtrics.SurveyEngine.setEmbeddedData(k,xs.join("|"));Qualtrics.SurveyEngine.setEmbeddedData("FREQ"+"_POS_"+"T01",xs.indexOf("T01")+1);
    Qualtrics.SurveyEngine.setEmbeddedData("SEEN", Qualtrics.SurveyEngine.getEmbeddedData("COUNT") === "3" ? "three" : "other");
    Qualtrics.SurveyEngine.setEmbeddedData("AGAIN", Qualtrics.SurveyEngine.getEmbeddedData("SEEN") + "/" + (Qualtrics.SurveyEngine.getEmbeddedData("NOPE") === null));});`);
  assert.deepEqual(r.fields!.sort(), ["AGAIN", "FREQ_POS_T01", "SEEN"], "names joined from texts are read; the one held in a variable is not");
  assert.equal(r.computedFields, true);
  const x = run(r.script!, { FREQ_ORDER: "T07|T03", COUNT: 3 });
  await x.submit();
  assert.deepEqual(x.writes, [["FREQ_ORDER", "T07|T03|T01"], ["FREQ_POS_T01", 3], ["SEEN", "three"], ["AGAIN", "three/true"]]);
});

test("piped embedded data in the code is filled in: text inside a string, a number where it stands bare", async () => {
  const r = ok(`Qualtrics.SurveyEngine.addOnload(function(){ var seg = "\${e://Field/Segment}"; var n = \${e://Field/Wave} + 1; var t = 'wave-\${e://Field/Wave}-of-' + seg;
    // a comment with \${e://Field/Ignored} and an apostrophe's worth of trouble
    Qualtrics.SurveyEngine.setEmbeddedData("OUT", seg + ":" + n + ":" + t); });`);
  const x = run(r.script!, { Segment: "Growth", Wave: "4" });
  await x.submit();
  assert.deepEqual(x.writes, [["OUT", "Growth:5:wave-4-of-Growth"]]);
});

test("unload handlers run on submit after the page-submit handlers; objects are stored as text; a refused write is logged, not thrown", async () => {
  const r = ok(`var E = Qualtrics.SurveyEngine; var order = [];
    E.addOnUnload(function(){ order.push("unload"); E.setEmbeddedData("ORDER", order.join(">")); });
    E.addOnPageSubmit(function(){ order.push("submit"); E.setEmbeddedData("LIST", ["a","b"]); E.setEmbeddedData("UNDECLARED", 1); });
    E.addOnload(function(){ order.push("load"); }); E.addOnReady(function(){ order.push("ready"); });`);
  const x = run(r.script!, {}, ["UNDECLARED"]);
  await x.submit();
  assert.deepEqual(x.writes, [["LIST", "a,b"], ["ORDER", "load>ready>submit>unload"]]);
  assert.equal(x.logs.length, 1);
  assert.match(x.logs[0], /setEmbeddedData\(UNDECLARED\) was not stored/);
});

test("Next: hide and show reach the survey's own button; a handler that throws puts Next back before the error is reported", async () => {
  const a = run(ok(`Qualtrics.SurveyEngine.addOnReady(function(){ var q = this; q.hideNextButton(); setTimeout(function(){ q.showNextButton(); }, 0); Qualtrics.SurveyEngine.setEmbeddedData("ID", this.questionId); });`).script!);
  await new Promise((res) => setTimeout(res, 5));
  assert.deepEqual(a.calls, ["hide:next", "show:next"]);
  assert.deepEqual(a.writes, [["ID", "QID7"]]);
  const bad = ok(`Qualtrics.SurveyEngine.addOnReady(function(){ this.hideNextButton(); undefinedHelper(); this.showNextButton(); });`).script!;
  const calls: string[] = [];
  assert.throws(() => new Function("rs", bad)({ listen: () => undefined, hide: (t: string) => calls.push(`hide:${t}`), show: (t: string) => calls.push(`show:${t}`), log: () => undefined }), /undefinedHelper/);
  assert.deepEqual(calls, ["hide:next", "show:next"], "the respondent is not left without Next");
});

test("a script that reaches for the page, a library, the question's choices, or an api the layer lacks is left alone — with the reason", () => {
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ this.hideNextButton(); jQuery("video").on("ended",() => { this.showNextButton() }); });`), /works on the page or a library \(jQuery\)/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnload(function(){ this.getQuestionContainer().addEventListener('paste', e => e.preventDefault()); });`), /question's container, choices or navigation \(getQuestionContainer\)/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ var that = this; that.setChoiceValue(1, true); that.clickNextButton(); });`), /setChoiceValue/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ Qualtrics.SurveyEngine.navClick(event, 'NextButton'); });`), /part of the Qualtrics api the survey does not have \(SurveyEngine\.navClick\)/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ Qualtrics.SurveyEngine.setEmbeddedData("A", "\${q://QID3/ChoiceGroup/SelectedChoices}"); });`), /piped text the script layer does not fill in \(\$\{q:\/\/…\}\)/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ var el = document.getElementById("x"); });`), /document/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ this.questionContainer.style.display = "none"; });`), /questionContainer/);
  assert.match(no(`console.log("no hooks");`), /does not use the Qualtrics api/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnload(function(){ if ("\${e://Field/Country}" == "India") { this.hideNextButton(); } });`), /hides Next and nothing in it brings Next back/);
  /* too long for a survey script: left alone rather than failing the import */
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ var big = "${"x".repeat(19000)}"; Qualtrics.SurveyEngine.setEmbeddedData("A", big.length); });`), /characters long/);
  /* a commented-out call is not a use */
  ok(`Qualtrics.SurveyEngine.addOnReady(function(){ /* jQuery("#x").hide(); */ // document.title
    Qualtrics.SurveyEngine.setEmbeddedData("A", 1); });`);
});

/* ------------------------------------------------------------------ through the import */

const q = (id: string, payload: Record<string, unknown>) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, ...payload } });
function file(): Record<string, unknown> {
  const timed = q("QID1", { QuestionText: "How satisfied are you?", DataExportTag: "SAT", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "Yes" }, 2: { Display: "No" } }, ChoiceOrder: [1, 2],
    QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function(){var start=Date.now();Qualtrics.SurveyEngine.addOnPageSubmit(function(){Qualtrics.SurveyEngine.setEmbeddedData("TIME_SAT",Math.round((Date.now()-start)/1000));Qualtrics.SurveyEngine.setEmbeddedData("TIME_EXTRA",1);});});` });
  const dom = q("QID2", { QuestionText: "Tell us more", DataExportTag: "WHY", QuestionType: "TE", Selector: "ML",
    QuestionJS: `Qualtrics.SurveyEngine.addOnload(function(){ this.getQuestionContainer().addEventListener('paste', e => e.preventDefault()); });` });
  const proto = q("QID3", { QuestionText: "Anything else?", DataExportTag: "ELSE", QuestionType: "TE", Selector: "SL",
    QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function(){ var xs = Array.prototype.slice.call(arguments); Qualtrics.SurveyEngine.setEmbeddedData("TIME_SAT", xs.length); });` });
  return {
    SurveyEntry: { SurveyID: "SV_t", SurveyName: "Scripts", SurveyLanguage: "EN" },
    SurveyElements: [
      { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [
        { Type: "Default", Description: "Main", ID: "BL_main", BlockElements: [{ Type: "Question", QuestionID: "QID1" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID2" }, { Type: "Page Break" }, { Type: "Question", QuestionID: "QID3" }], Options: {} },
        { Type: "Trash", Description: "Trash", ID: "BL_trash", BlockElements: [] },
      ] },
      { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [
        { Type: "EmbeddedData", FlowID: "FL_2", EmbeddedData: [{ Description: "TIME_SAT", Type: "Custom", Field: "TIME_SAT", VariableType: "String", Value: "" }] },
        { Type: "Block", ID: "BL_main", FlowID: "FL_3" }], Properties: { Count: 3 } } },
      timed, dom, proto,
      { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: { BackButton: "false" } },
    ],
  };
}

test("through the import: the script is a behaviour on its question, switched on, passes the survey-script check, and its undeclared field is declared", async () => {
  const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(file())), "scripts.qsf", { surveyId: "s1" });
  const def = a.result!.def as SurveyDefinition;
  const sat = def.questions.find((x) => x.variableName === "SAT")!;
  const mine = (def.ux?.behaviors ?? []).filter((b) => b.target.questionId === sat.id);
  assert.equal(mine.length, 1);
  assert.notEqual(mine[0].enabled, false, "switched on");
  assert.deepEqual(mine[0].target, { kind: "question", questionId: sat.id });
  assert.deepEqual(validateUxScript(mine[0].script!, def).errors, []);
  /* TIME_SAT is in the source's flow; TIME_EXTRA is not, so it is declared for the write to be stored */
  assert.deepEqual((def.embeddedData ?? []).map((e) => e.name), ["TIME_EXTRA"]);
  /* and it does what it did */
  const x = run(mine[0].script!);
  x.clock.now += 12_000;
  await x.submit();
  assert.deepEqual(x.writes, [["TIME_SAT", 12], ["TIME_EXTRA", 1]]);
  /* the report: no longer "kept, disabled"; counted as reproduced */
  const said = a.result!.issues.filter((i) => i.location === "QID1 · JavaScript");
  assert.equal(said.length, 1);
  assert.equal(said[0].severity, "low");
  assert.match(said[0].message, /its JavaScript runs here as written/);
  assert.equal(a.result!.inventory.find((i) => i.feature === "custom_js" && i.sourceId === "QID1")?.status, "imported");
  assert.match(a.report!.scripts.find((s) => s.location === "QID1")!.summary, /^Runs: /);
});

test("through the import: a page script stays switched off with the reason, and one the script check refuses is switched off again", async () => {
  const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(file())), "scripts.qsf", { surveyId: "s1" });
  const def = a.result!.def as SurveyDefinition;
  const why = def.questions.find((x) => x.variableName === "WHY")!, els = def.questions.find((x) => x.variableName === "ELSE")!;
  assert.equal((def.ux?.behaviors ?? []).filter((b) => b.target.questionId === why.id).length, 0, "nothing is attached for a script that works on the page");
  assert.match(a.report!.scripts.find((s) => s.location === "QID2")!.summary, /Not run as it is, because it uses the question's container/);
  assert.equal(a.result!.issues.find((i) => i.location === "QID2 · JavaScript")?.severity, "high");
  const refused = (def.ux?.behaviors ?? []).find((b) => b.target.questionId === els.id)!;
  assert.equal(refused.enabled, false);
  assert.match(refused.notes ?? "", /Switched off: the survey-script check refuses it — prototype is not available/);
  assert.equal(a.result!.issues.find((i) => i.location === "QID3 · JavaScript")?.severity, "high");
  assert.equal(a.result!.inventory.find((i) => i.feature === "custom_js" && i.sourceId === "QID3")?.status, "partial");
});
