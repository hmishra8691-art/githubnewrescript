/**
 * QUALTRICS QUESTION JAVASCRIPT THAT RUNS (qualtricsRuntime.ts). Every script below is written for this test in
 * the shapes the 134-export census found; none is a client's. A wrapped script is judged by RUNNING it the way the
 * sandboxed frame does — `new Function("rs", code)(rs)` on the loop-guarded code — against an `rs` that records
 * what it was asked, and then pressing Next (the "submit" lifecycle). What matters is what reaches the survey.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { guardScriptLoops, validateUxScript, runnableUxScript } from "@rescript/engine";
import type { SurveyDefinition } from "@rescript/schema";
import { wrapQualtricsScript, videoGateOf } from "./qualtricsRuntime.js";
import { analyzeImport } from "./index.js";

interface Run { writes: [string, unknown][]; calls: string[]; logs: string[]; answers: Record<string, unknown>; submit: () => Promise<unknown>; clock: { now: number } }
/** the page, as much of it as the layer touches when it starts: the frame has a real document; here a stand-in whose question card lists the options drawn */
function fakeDocument(drawn: (string | number)[] = []) {
  const card = { querySelectorAll: (sel: string) => (/data-rs-el="option"\]$/.test(sel) ? drawn : []), querySelector: (sel: string) => { const m = /data-rs-id="([^"]+)"/.exec(sel); return m && drawn.map(String).includes(m[1]) ? {} : null; } };
  return { body: {}, head: {}, documentElement: {}, querySelector: (sel: string) => (/^\[data-qid=/.test(sel) ? card : null), querySelectorAll: () => [], getElementById: () => null, getElementsByTagName: () => [], getElementsByClassName: () => [], createElement: () => ({}), createTextNode: () => ({}), addEventListener: () => undefined, removeEventListener: () => undefined };
}
/** run a wrapped script as the frame does; `embedded` is what the survey already holds; `refuse` names fields the engine would not store */
function run(script: string, embedded: Record<string, unknown> = {}, refuse: string[] = [], page: { answers?: Record<string, unknown>; drawn?: (string | number)[] } = {}): Run {
  const out: Run = { writes: [], calls: [], logs: [], answers: { ...(page.answers ?? {}) }, submit: async () => undefined, clock: { now: 1_000_000 } };
  (globalThis as { document?: unknown }).document = fakeDocument(page.drawn);
  const handlers: Record<string, ((e: unknown) => unknown)[]> = {};
  const rs = {
    listen: (ev: string, fn: (e: unknown) => unknown) => { (handlers[ev] ??= []).push(fn); },
    setEmbedded: (name: string, value: unknown) => { if (refuse.includes(name)) return Promise.resolve({ ok: false, reason: "not an embedded field of this survey" }); out.writes.push([name, value]); embedded[name] = value; return Promise.resolve({ ok: true }); },
    getEmbedded: (name: string) => (name in embedded ? embedded[name] : null),
    hide: (t: string) => { out.calls.push(`hide:${t}`); }, show: (t: string) => { out.calls.push(`show:${t}`); },
    getAnswer: (code: string) => out.answers[code],
    /* the host applies an accepted write and tells the frame a moment later; here it is applied before the promise resolves */
    setAnswer: (code: string, value: unknown) => { out.calls.push(`setAnswer:${code}=${JSON.stringify(value)}`); out.answers[code] = value; return Promise.resolve({ ok: true }); },
    next: () => { out.calls.push("next"); },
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
/** a survey with nothing in it: enough for the script check, which only looks names up when a script uses the rs api */
const DEF = { meta: { id: "s", code: "S", title: "t", version: "1.0" }, questions: [], flow: [] } as unknown as SurveyDefinition;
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
  (globalThis as { document?: unknown }).document = fakeDocument();
  assert.throws(() => new Function("rs", bad)({ listen: () => undefined, hide: (t: string) => calls.push(`hide:${t}`), show: (t: string) => calls.push(`show:${t}`), log: () => undefined }), /undefinedHelper/);
  assert.deepEqual(calls, ["hide:next", "show:next"], "the respondent is not left without Next");
});

test("what a survey script cannot do is not attached — with the reason", () => {
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ this.hideNextButton(); jQuery("video").on("ended",() => { this.showNextButton() }); });`), /works on a video or audio element/);
  /* a key press or a click cannot be cancelled: by the time a script hears of one it has happened */
  assert.match(no(`Qualtrics.SurveyEngine.addOnload(function(){ this.getQuestionContainer().addEventListener('keydown', function (e) { if (e.key === "Enter") { e.preventDefault(); } }); });`), /cancels a key press or a click/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ var that = this; that.setChoiceValue(1, true); that.clickNextButton(); });`), /reads or sets its answer \(setChoiceValue\) on a kind of question the layer does not do that for/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ Qualtrics.SurveyEngine.navClick(event, 'NextButton'); });`), /part of the Qualtrics api the survey does not have \(SurveyEngine\.navClick\)/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ Qualtrics.SurveyEngine.setEmbeddedData("A", "\${lm://Field/2}"); });`), /piped text the script layer does not fill in \(\$\{lm:\/\/…\}\)/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ jQuery(".Skin .SkinInner").css("max-width", "900px"); });`), /Qualtrics' own page frame/);
  /* what a script may add to the page */
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ jQuery(this.getQuestionContainer()).append('<img class="x">'); });`), /may not create \(<img>\)/);
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ var c = document.createElement("canvas"); this.getQuestionContainer().appendChild(c); });`), /may not create \(<canvas>\)/);
  assert.equal(wrapQualtricsScript(`console.log("no hooks");`, "QID7").nothing, true, "text with no Qualtrics call in it is nothing to run");
  /*
   * 2026-12-09 — WHAT USED TO BE ON THIS LIST AND NOW RUNS. The page the script sees carries Qualtrics' own names and
   * what the script does to a field becomes the answer request (engine qualtricsCompat.ts "THE SKIN"); the frame asks
   * the page to stop a paste; a typing limit is an attribute the page takes; a style worked out as the script runs
   * goes through the survey's CSS gate. Behaviour is proved in a browser: scripts/qsf-script-skin-test.mjs.
   */
  for (const code of [
    `Qualtrics.SurveyEngine.addOnload(function(){ this.getQuestionContainer().addEventListener('paste', e => e.preventDefault()); });`,
    `Qualtrics.SurveyEngine.addOnPageSubmit(function(){ var c = this.getQuestionContainer(); var x = c.querySelector('input[type="radio"][name="QR~' + c.id + '~1"]:checked'); Qualtrics.SurveyEngine.setEmbeddedData("A", x ? x.value : ""); });`,
    `Qualtrics.SurveyEngine.addOnPageSubmit(function(){ var n = this.getQuestionContainer().querySelectorAll("input[type=checkbox]:checked").length; Qualtrics.SurveyEngine.setEmbeddedData("N", n); });`,
    `Qualtrics.SurveyEngine.addOnReady(function(){ this.getQuestionContainer().querySelector("input").value = "x"; });`,
    `Qualtrics.SurveyEngine.addOnReady(function(){ jQuery("#" + this.questionId + " input").val("7"); });`,
    `Qualtrics.SurveyEngine.addOnReady(function(){ this.getQuestionContainer().querySelector("input").maxLength = 4; });`,
    `Qualtrics.SurveyEngine.addOnReady(function(){ var css = ".a{color:" + Qualtrics.SurveyEngine.getEmbeddedData("C") + "}"; jQuery("head").append("<style>" + css + "</style>"); });`,
    `Qualtrics.SurveyEngine.addOnReady(function(){ Qualtrics.SurveyEngine.setEmbeddedData("A", "\${q://QID3/ChoiceGroup/SelectedChoices}"); });`,
    `Qualtrics.SurveyEngine.addOnReady(function(){ var parent = this.getQuestionContainer(); for (var i = 0; i < 2; i++) sessionStorage.setItem("k" + i, Object.prototype.hasOwnProperty.call({}, "a") ? "1" : window.location.href); });`,
    `Qualtrics.SurveyEngine.addOnReady(function(){ jQuery(this.getQuestionContainer()).append('<svg viewBox="0 0 4 4"><path d="M0 0L4 4"></path></svg>'); });`,
  ]) {
    const r = ok(code);
    const check = validateUxScript(r.body!, DEF, { compat: "qualtrics" });
    assert.deepEqual(check.errors, [], `the survey-script check accepts it as kept Qualtrics code: ${code.slice(0, 80)}`);
    assert.doesNotThrow(() => new Function("rs", guardScriptLoops(r.script!, { braceless: true }).code), "and what the frame would run parses");
  }
  /* it can take Next away with nothing to bring it back: it runs (as in Qualtrics) and the import says so */
  const guard = ok(`Qualtrics.SurveyEngine.addOnload(function(){ if ("\${e://Field/Country}" == "India") { this.hideNextButton(); } });`);
  assert.equal(guard.strands, true);
  /* the same code as a NATIVE script is still refused: the three readings are for kept Qualtrics code only */
  assert.ok(validateUxScript(`var parent = document.body; parent.querySelector("input").value = "x";`, DEF).errors.length > 0);
  /* too long for a survey script: left alone rather than failing the import */
  assert.match(no(`Qualtrics.SurveyEngine.addOnReady(function(){ var big = "${"x".repeat(21000)}"; Qualtrics.SurveyEngine.setEmbeddedData("A", big.length); });`), /characters long/);
  /* a commented-out call is not a use */
  ok(`Qualtrics.SurveyEngine.addOnReady(function(){ /* jQuery("video").hide(); */ // input.value = 1
    Qualtrics.SurveyEngine.setEmbeddedData("A", 1); });`);
});

test("the page and jQuery are the layer's: a script that uses them is attached, with its table tags and its <style> carried as a style of the survey", () => {
  const r = ok(`Qualtrics.SurveyEngine.addOnReady(function(){
    jQuery('head').find('#cmp-styles').remove();
    jQuery('head').append('<style id="cmp-styles">' + '.cmp-wrap{border:1px solid #e2e6ea;}' + '.cmp-table td{padding:4px;}' + '</style>');
    var $t = jQuery('<table class="cmp-table"></table>'); $t.append('<tr><td>' + "\${e://Field/A1}" + '</td></tr>');
    jQuery(this.questionContainer).find('.QuestionText').append(jQuery('<div class="cmp-wrap"></div>').append($t));
    var el = document.getElementById("NextButton"); });`);
  assert.deepEqual(r.styles, [".cmp-wrap{border:1px solid #e2e6ea;}.cmp-table td{padding:4px;}"]);
  assert.ok(r.uses!.includes("jQuery") && r.uses!.includes("the page"));
  /* what the behaviour stores is the author's code; the layer is added when the frame starts it */
  assert.ok(!/var Qualtrics =/.test(r.body!));
  assert.match(r.script!, /var Qualtrics = \(function/);
  assert.match(r.script!, /\(function \(document, jQuery, \$, \$j, window, sessionStorage, localStorage, location\) \{/);
});

test("the question's answer: choices read and set by their Qualtrics ids, then Next — the 'tick what is shown and move on' script", async () => {
  const code = `Qualtrics.SurveyEngine.addOnReady(function(){ var qobj = this; var displayedChoices = [];
    jQuery.each(qobj.getChoices(), function(index, value) { if(qobj.getChoiceDisplayed(value)) displayedChoices.push(value); });
    for (var i=0; i<displayedChoices.length; i++) { qobj.setChoiceValue(displayedChoices[i], true); }
    qobj.clickNextButton(); });`;
  /* choices 1, 4, 9 are options A, C, Z here (recodes 10, 40, 90); the page draws A and Z */
  const cfg = { qid: "QID7", id: "q7", code: "HID", kind: "multi" as const, choices: [["1", "A", 10], ["4", "C", 40], ["9", "Z", 90]] as [string, string | number, string | number][], ids: { QID7: "q7" }, codes: {} };
  const r = wrapQualtricsScript(code, cfg);
  assert.equal(r.ok, true, (r.reasons ?? []).join("; "));
  const x = run(r.script!, {}, [], { drawn: ["A", "Z"] });
  await new Promise((res) => setTimeout(res, 5));
  assert.deepEqual(x.answers.HID, ["A", "Z"], "the two choices the page shows are selected, by their codes here");
  assert.equal(x.calls[x.calls.length - 1], "next", "and Next is pressed only after the answer has been accepted");
  /* single choice, by recode; reading back; unsetting */
  const s = wrapQualtricsScript(`Qualtrics.SurveyEngine.addOnReady(function(){ var E = Qualtrics.SurveyEngine; this.setChoiceValueByRecodeValue(40, true); E.setEmbeddedData("SEL", this.getSelectedChoices().join(",")); E.setEmbeddedData("REC", this.getChoiceRecodeValue(4)); E.setEmbeddedData("IS9", String(this.getChoiceValue(9))); });`, { ...cfg, kind: "single" });
  const y = run(s.script!, {}, [], { answers: { HID: "Z" } });
  await y.submit();
  assert.equal(y.answers.HID, "C");
  assert.deepEqual(y.writes, [["SEL", "4"], ["REC", "40"], ["IS9", "false"]]);
  /* a text question: the text is the value */
  const t = wrapQualtricsScript(`Qualtrics.SurveyEngine.addOnPageSubmit(function(){ Qualtrics.SurveyEngine.setEmbeddedData("LEN", this.getTextValue().length); });`, { ...cfg, kind: "text", choices: [] });
  const z = run(t.script!, {}, [], { answers: { HID: "hello" } });
  await z.submit();
  assert.deepEqual(z.writes, [["LEN", 5]]);
});

test("the text typed into another question, piped into the code, is that question's answer here", async () => {
  const r = wrapQualtricsScript(`Qualtrics.SurveyEngine.addOnPageSubmit(function(){ Qualtrics.SurveyEngine.setEmbeddedData("BOTH", "\${q://QID3/ChoiceTextEntryValue}" + "/" + "\${e://Field/Seg}"); });`, { qid: "QID7", id: "q7", code: "Q7", kind: "other", choices: [], ids: {}, codes: { QID3: "AGE" } });
  assert.equal(r.ok, true, (r.reasons ?? []).join("; "));
  assert.deepEqual(r.names, ["QID3"]);
  const x = run(r.script!, { Seg: "B" }, [], { answers: { AGE: 42 } });
  await x.submit();
  assert.deepEqual(x.writes, [["BOTH", "42/B"]]);
});

test("a script that only waits for the video to end is read as that, whatever its spelling; one that also records something is not", () => {
  /* jQuery, three lines */
  assert.deepEqual(videoGateOf(`Qualtrics.SurveyEngine.addOnReady(function (){ this.hideNextButton(); jQuery("video").on("ended",() => { this.showNextButton() }); });`), { seekGuard: false, resumesOnPause: false });
  /* plain DOM, with a guard against seeking ahead, logging, and a restart on pause */
  const long = `Qualtrics.SurveyEngine.addOnReady(function () { var q = this; q.hideNextButton(); console.log("ready", new Date().toLocaleTimeString());
    var video = q.getQuestionContainer().querySelector("video"); var source = video ? video.querySelector("source") : null;
    if (!video) { q.showNextButton(); return; }
    var maxWatched = 0, seeking = false;
    video.addEventListener("ended", function () { q.showNextButton(); });
    video.addEventListener("pause", function () { if (!video.ended && !seeking) { video.play().catch(function () {}); } });
    video.addEventListener("timeupdate", function () { if (!seeking && video.currentTime > maxWatched) { maxWatched = video.currentTime; } });
    video.addEventListener("seeking", function () { seeking = true; if (video.currentTime > maxWatched) { video.currentTime = maxWatched; } }); });`;
  assert.deepEqual(videoGateOf(long), { seekGuard: true, resumesOnPause: true });
  /* not "nothing more": it writes that the video was watched, looks up something else, or never gives Next back */
  assert.equal(videoGateOf(`Qualtrics.SurveyEngine.addOnReady(function (){ var q = this; q.hideNextButton(); jQuery("video").on("ended", function () { Qualtrics.SurveyEngine.setEmbeddedData("WATCHED", 1); q.showNextButton(); }); });`), null);
  assert.equal(videoGateOf(`Qualtrics.SurveyEngine.addOnReady(function (){ var q = this; q.hideNextButton(); jQuery(".QuestionText").hide(); jQuery("video").on("ended", function () { q.showNextButton(); }); });`), null);
  assert.equal(videoGateOf(`Qualtrics.SurveyEngine.addOnReady(function (){ this.hideNextButton(); jQuery("video").on("ended", function () { console.log("done"); }); });`), null);
  assert.equal(videoGateOf(`Qualtrics.SurveyEngine.addOnReady(function (){ var start = Date.now(); Qualtrics.SurveyEngine.addOnPageSubmit(function(){ Qualtrics.SurveyEngine.setEmbeddedData("T", Date.now() - start); }); });`), null);
});

test("through the import: the video script is the question's own “watch to the end” setting, and no script is attached for it", async () => {
  const q = (id: string, payload: Record<string, unknown>) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, ...payload } });
  const f = { SurveyEntry: { SurveyID: "SV_t", SurveyName: "Clip", SurveyLanguage: "EN" }, SurveyElements: [
    { SurveyID: "SV_t", Element: "BL", PrimaryAttribute: "Survey Blocks", Payload: [{ Type: "Default", Description: "Main", ID: "BL_main", BlockElements: [{ Type: "Question", QuestionID: "QID1" }, { Type: "Question", QuestionID: "QID2" }], Options: {} }, { Type: "Trash", ID: "BL_t", BlockElements: [] }] },
    { SurveyID: "SV_t", Element: "FL", PrimaryAttribute: "Survey Flow", Payload: { Type: "Root", FlowID: "FL_1", Flow: [{ Type: "Block", ID: "BL_main", FlowID: "FL_3" }], Properties: { Count: 3 } } },
    q("QID1", { QuestionText: '<p>Watch.</p><video controls><source src="https://example.com/a.mp4"></video>', DataExportTag: "CLIP", QuestionType: "DB", Selector: "TB",
      QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function (){ this.hideNextButton(); var v = document.querySelector("video"); v.addEventListener("ended", () => { this.showNextButton(); }); v.addEventListener("seeking", function () { v.currentTime = 0; }); });` }),
    q("QID2", { QuestionText: "And?", DataExportTag: "AND", QuestionType: "TE", Selector: "SL" }),
    { SurveyID: "SV_t", Element: "SO", PrimaryAttribute: "Survey Options", Payload: {} } ] };
  const a = await analyzeImport(new TextEncoder().encode(JSON.stringify(f)), "clip.qsf", { surveyId: "s1" });
  const def = a.result!.def as SurveyDefinition;
  const clip = def.questions.find((x) => x.variableName === "CLIP")!;
  assert.equal(clip.settings.requireComplete, true);
  assert.equal(clip.settings.allowSeek, false);
  assert.equal((def.ux?.behaviors ?? []).length, 0);
  const said = a.result!.issues.filter((i) => i.location === "QID1 · JavaScript");
  assert.equal(said.length, 1); assert.equal(said[0].severity, "info");
  assert.match(said[0].message, /became a setting of the question: Next is held until the video/);
  assert.equal(a.result!.inventory.find((i) => i.feature === "custom_js" && i.sourceId === "QID1")?.status, "imported");
});

/* ------------------------------------------------------------------ through the import */

const q = (id: string, payload: Record<string, unknown>) => ({ SurveyID: "SV_t", Element: "SQ", PrimaryAttribute: id, Payload: { QuestionID: id, Language: [], DataVisibility: { Private: false, Hidden: false }, Validation: { Settings: { ForceResponse: "OFF", Type: "None" } }, ...payload } });
function file(): Record<string, unknown> {
  const timed = q("QID1", { QuestionText: "How satisfied are you?", DataExportTag: "SAT", QuestionType: "MC", Selector: "SAVR", SubSelector: "TX", Choices: { 1: { Display: "Yes" }, 2: { Display: "No" } }, ChoiceOrder: [1, 2],
    QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function(){var start=Date.now();Qualtrics.SurveyEngine.addOnPageSubmit(function(){Qualtrics.SurveyEngine.setEmbeddedData("TIME_SAT",Math.round((Date.now()-start)/1000));Qualtrics.SurveyEngine.setEmbeddedData("TIME_EXTRA",1);});});` });
  const dom = q("QID2", { QuestionText: "Tell us more", DataExportTag: "WHY", QuestionType: "TE", Selector: "ML",
    QuestionJS: `Qualtrics.SurveyEngine.addOnload(function(){ this.getQuestionContainer().addEventListener('keydown', function (e) { if (e.key === "Enter") { e.preventDefault(); } }); });` });
  const proto = q("QID3", { QuestionText: "Anything else?", DataExportTag: "ELSE", QuestionType: "TE", Selector: "SL",
    QuestionJS: `Qualtrics.SurveyEngine.addOnReady(function(){ var ua = navigator.userAgent; Qualtrics.SurveyEngine.setEmbeddedData("TIME_SAT", ua.length); });` });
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
  assert.equal(mine[0].compat?.kind, "qualtrics");
  assert.equal((mine[0].compat!.config as { id: string }).id, sat.id);
  assert.ok(!/var Qualtrics =/.test(mine[0].script!), "the behaviour stores the author's code, not the layer");
  /* TIME_SAT is in the source's flow; TIME_EXTRA is not, so it is declared for the write to be stored */
  assert.deepEqual((def.embeddedData ?? []).map((e) => e.name), ["TIME_EXTRA"]);
  /* and it does what it did */
  const x = run(runnableUxScript(mine[0]));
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
  assert.equal((def.ux?.behaviors ?? []).filter((b) => b.target.questionId === why.id).length, 0, "nothing is attached for a script that cancels a key press");
  assert.match(a.report!.scripts.find((s) => s.location === "QID2")!.summary, /Not run as it is, because it cancels a key press or a click/);
  assert.equal(a.result!.issues.find((i) => i.location === "QID2 · JavaScript")?.severity, "high");
  const refused = (def.ux?.behaviors ?? []).find((b) => b.target.questionId === els.id)!;
  assert.equal(refused.enabled, false);
  assert.match(refused.notes ?? "", /Switched off: the survey-script check refuses it — navigator is not available/);
  assert.equal(a.result!.issues.find((i) => i.location === "QID3 · JavaScript")?.severity, "high");
  assert.equal(a.result!.inventory.find((i) => i.feature === "custom_js" && i.sourceId === "QID3")?.status, "partial");
});
