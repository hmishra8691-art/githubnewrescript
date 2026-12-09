/**
 * THE QUALTRICS SCRIPT LAYER (2026-12-08) — what lets a question's JavaScript, written for Qualtrics, run here.
 *
 * A survey imported from Qualtrics carries question scripts written against `Qualtrics.SurveyEngine`, the question
 * object (`this` in a hook), the page and, very often, jQuery. Such a script is kept as its author wrote it, as a
 * UX behaviour on its question with `compat: { kind: "qualtrics", config }`; when the sandboxed frame starts it,
 * the frame is given
 *
 *     <this layer: a Qualtrics object, a view of the page, the part of jQuery scripts use — all on the rs api>
 *     <the author's code>
 *     <start: the onload handlers, then the onready handlers, then anything handed to jQuery(function)>
 *
 * The layer is the platform's, so it lives here once and not in every survey that uses it; a behaviour stores only
 * the author's code and the few facts the layer needs about the survey (`QualtricsCompatConfig`). The author's
 * code is what the survey-script check reads (`validateUxScript`); the layer is written to pass the same check.
 *
 * ## What it provides
 *
 *   Qualtrics.SurveyEngine   addOnload, addOnReady, addOnUnload, addOnPageSubmit, setEmbeddedData, getEmbeddedData,
 *                            setJSEmbeddedData / getJSEmbeddedData (the field is `__js_<name>`, as in Qualtrics)
 *   the question (`this`)    questionId, hide/show/disable/enableNextButton, clickNextButton (rs.next: validation
 *                            and holds apply), getQuestionContainer, getQuestionTextContainer, getChoiceContainer,
 *                            questionContainer, getChoices, getSelectedChoices, getChoiceValue, getTextValue,
 *                            getChoiceRecodeValue, getChoiceDisplayed, setChoiceValue, setChoiceValueByRecodeValue
 *                            (the last group for single-choice, multiple-choice and text questions)
 *   document                 querySelector(All), getElementById, getElementsBy…, createElement — on the script's
 *                            own copy of the page, with Qualtrics' names for things read as the survey's:
 *                            #NextButton, #QID12, .QuestionText, .InputText / .TextEntryBox, .Selection / .LabelWrapper
 *   jQuery, $, $j            selecting, traversing, listening, classes, styles, show / hide, text, attributes,
 *                            and adding elements the script makes itself
 *
 * ## What a script still cannot do, here as in any survey script
 *
 * Change an answer through the page (a value, a tick, a click — answers are set with setChoiceValue), cancel an
 * event, observe a video, reach the network or storage. The importer does not attach a script that needs one of
 * these (import `qualtricsRuntime.ts` says which and why); it is not the layer's job to pretend.
 *
 * ## Differences from Qualtrics, on purpose
 *
 * Embedded values read back are text. Unload handlers run when the page is submitted. `disableNextButton` hides
 * Next. A handler that throws puts Next back before the error is reported: a script's failure never strands a
 * respondent.
 */

/** the kinds of question whose answer the layer reads and sets through the choices calls */
export type QualtricsCompatKind = "single" | "multi" | "text" | "other" | "grid" | "gridMulti" | "form";

/** what the layer needs to know about the survey the script runs in */
export interface QualtricsCompatConfig {
  /** the source question id (`this.questionId`) */
  qid: string;
  /** this question here: its id (its element on the page) and its code (its answer) */
  id: string;
  code: string;
  kind: QualtricsCompatKind;
  /** its choices: [Qualtrics choice id, the option's code here, its recode] */
  choices: [string, string | number, string | number][];
  /** the other questions the code names: source id → id here (their elements) and → code here (their answers) */
  ids: Record<string, string>;
  codes: Record<string, string>;
  /** a grid or a form: its rows — [Qualtrics choice id, the row's code here]. For a grid, `choices` are its scale points. */
  rows?: [string, string][];
  /** the rows of the other questions the code pipes from: source id → { Qualtrics choice id: the row's (or option's) code here } */
  rowsOf?: Record<string, Record<string, string>>;
}


const CORE = String.raw`var Qualtrics = (function () {
  var CFG = __CFG__;
  var onload = [], onready = [], onsubmit = [], onunload = [], waiting = [], wrote = {};
  var question = {
    questionId: CFG.qid,
    hideNextButton: function () { rs.hide("next"); }, showNextButton: function () { rs.show("next"); },
    disableNextButton: function () { rs.hide("next"); }, enableNextButton: function () { rs.show("next"); },
    addOnload: function (f) { onload.push(f); }, addOnReady: function (f) { onready.push(f); },
    addOnUnload: function (f) { onunload.push(f); }, addOnPageSubmit: function (f) { onsubmit.push(f); }
  };
  function plain(v) { return v === undefined || v === null ? "" : typeof v === "number" || typeof v === "boolean" || typeof v === "string" ? v : String(v); }
  function put(name, v) {
    v = plain(v); wrote[name] = v;
    waiting.push(rs.setEmbedded(name, v).then(function (r) { if (r && !r.ok) { rs.log("setEmbeddedData(" + name + ") was not stored: " + r.reason); } }));
  }
  function get(name) { var v = wrote[name]; if (v === undefined) { v = rs.getEmbedded(name); } return v === undefined || v === null ? null : String(v); }
  function run(list, arg) {
    var failed = null;
    list.slice().forEach(function (f) { try { f.call(question, arg); } catch (e) { if (!failed) { failed = e; } } });
    if (failed) { rs.show("next"); throw failed; }
  }
  rs.listen("submit", function () {
    var failed = null;
    try { run(onsubmit, "next"); run(onunload); } catch (e) { failed = e; }
    var all = Promise.all(waiting); waiting = [];
    return failed ? all.then(function () { throw failed; }) : all;
  });
`;

/* the question's element, the page as the script may look at it, and Qualtrics' names for things translated to the survey's */
const PAGE = String.raw`
  /* Qualtrics' names are ON the page the script sees (see the skin below), so a selector is used as written */
  function tr(s) { return s; }
  function box() { return document.querySelector('[data-qid="' + CFG.id + '"]'); }
  question.getQuestionContainer = box;
  question.getChoiceContainer = box;
  question.getQuestionTextContainer = function () { var b = box(); return b ? b.querySelector('[data-rs-el="text"]') : null; };
  Object.defineProperty(question, "questionContainer", { get: box });
  var page = {
    querySelector: function (s) { return document.querySelector(tr(s)); },
    querySelectorAll: function (s) { return document.querySelectorAll(tr(s)); },
    getElementById: function (i) { return document.getElementById(i) || (i === "NextButton" ? document.querySelector('[data-testid="rs-next"]') : CFG.ids[i] ? document.querySelector('[data-qid="' + CFG.ids[i] + '"]') : null); },
    dispatchEvent: function () { return true; },
    get activeElement() { return document.activeElement; }, get readyState() { return "complete"; }, get title() { return ""; },
    getElementsByTagName: function (t) { return document.getElementsByTagName(t); },
    getElementsByClassName: function (c) { return document.getElementsByClassName(c); },
    createElement: function (t) { return String(t).toLowerCase() === "style" ? styleStandIn() : document.createElement(t); },
    createTextNode: function (t) { return document.createTextNode(t); },
    addEventListener: function (e, f) { document.addEventListener(e, f); },
    removeEventListener: function (e, f) { document.removeEventListener(e, f); },
    body: document.body, documentElement: document.documentElement,
    head: { appendChild: function (n) { return n && n.__style ? n : document.head.appendChild(n); }, insertBefore: function (n, b) { return n && n.__style ? n : document.head.insertBefore(n, b); }, querySelector: function (s) { return document.head.querySelector(s); }, querySelectorAll: function (s) { return document.head.querySelectorAll(s); }, removeChild: function (n) { return n; }, contains: function () { return false; } }
  };
`;

/* the part of jQuery survey scripts use, on the page as the script may look at it */
const JQ = String.raw`
  var later = [], cssSent = {};
  function addCss(text) { text = String(text == null ? "" : text).trim(); if (!text || cssSent[text] || !rs.__mirror || !rs.__mirror.css) { return; } cssSent[text] = 1; rs.__mirror.css(text); }
  /* document.createElement("style"): a stand-in whose text goes to the survey as CSS */
  function styleStandIn() {
    var o = { __style: true, id: "", type: "text/css", setAttribute: function () {}, getAttribute: function () { return null; }, remove: function () {}, parentNode: null, sheet: null,
      appendChild: function (n) { addCss(n && (n.data !== undefined ? n.data : n.textContent)); return n; } };
    ["textContent", "innerHTML", "innerText"].forEach(function (k) { Object.defineProperty(o, k, { get: function () { return ""; }, set: function (v) { addCss(v); } }); });
    return o;
  }
  function kebab(k) { return String(k).replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }); }
  function nodes(a) {
    if (!a) { return []; }
    if (typeof a === "string") {
      var s = a.trim();
      if (s.charAt(0) === "<") {
        /* a template parses a fragment as it is written (a bare <tr> or <td> survives); styles are the survey's to add, not a script's */
        var t = document.createElement("template"); t.innerHTML = s;
        /* a <style> the code writes is CSS for the survey to scope and carry, not an element for the page */
        Array.from(t.content.querySelectorAll ? t.content.querySelectorAll("style") : []).forEach(function (st) { addCss(st.textContent); });
        return Array.from(t.content.childNodes).filter(function (k) { return !/^(STYLE|SCRIPT|LINK|META)$/.test(k.nodeName); });
      }
      return Array.from(document.querySelectorAll(tr(s)));
    }
    if (a.nodeType) { return [a]; }
    if (a.length !== undefined) { return Array.from(a); }
    return [a];
  }
  function wrap(list) { var o = Object.create(API); o.length = list.length; list.forEach(function (n, i) { o[i] = n; }); return o; }
  function all(o) { return Array.from(o); }
  function each(o, f) { all(o).forEach(function (n, i) { f(n, i); }); return o; }
  function unsupported(what) { rs.log("jQuery " + what + " is not available to a survey script and was ignored"); }
  function listen(o, names, sel, f) {
    if (typeof sel === "function") { f = sel; sel = null; }
    return each(o, function (n) {
      String(names).split(/\s+/).forEach(function (name) {
        name = name.split(".")[0]; if (!name) { return; }
        /* "when Next is clicked" is "when the page is submitted": by the time a click reaches a script the page is already leaving, so a write made there would be lost */
        if (name === "click" && !sel && n.matches && n.matches('[data-testid="rs-next"]')) { onsubmit.push(function () { f.call(n, { type: "click", target: n, currentTarget: n }); }); return; }
        n.addEventListener(name, sel ? function (e) { var t = e.target && e.target.closest ? e.target.closest(tr(sel)) : null; if (t && n.contains(t)) { f.call(t, e); } } : function (e) { f.call(n, e); });
      });
    });
  }
  function put1(o, how, what) {
    var first = o[0]; if (!first) { return o; }
    nodes(what).forEach(function (k) {
      if (how === "append") { first.appendChild(k); } else if (how === "prepend") { first.insertBefore(k, first.firstChild); }
      else if (how === "before") { first.parentNode.insertBefore(k, first); } else { first.parentNode.insertBefore(k, first.nextSibling); }
    });
    return o;
  }
  var API = {
    each: function (f) { all(this).forEach(function (n, i) { f.call(n, i, n); }); return this; },
    find: function (s) { var out = []; each(this, function (n) { if (n.querySelectorAll) { Array.from(n.querySelectorAll(tr(s))).forEach(function (k) { if (out.indexOf(k) < 0) { out.push(k); } }); } }); return wrap(out); },
    closest: function (s) { var out = []; each(this, function (n) { var c = n.closest ? n.closest(tr(s)) : null; if (c && out.indexOf(c) < 0) { out.push(c); } }); return wrap(out); },
    "parent": function () { var out = []; each(this, function (n) { if (n.parentNode && out.indexOf(n.parentNode) < 0) { out.push(n.parentNode); } }); return wrap(out); },
    children: function (s) { var out = []; each(this, function (n) { Array.from(n.children || []).forEach(function (k) { if (!s || k.matches(tr(s))) { out.push(k); } }); }); return wrap(out); },
    filter: function (s) { return wrap(all(this).filter(function (n, i) { return typeof s === "function" ? s.call(n, i, n) : n.matches && n.matches(tr(s)); })); },
    not: function (s) { return wrap(all(this).filter(function (n) { return !(n.matches && n.matches(tr(s))); })); },
    is: function (s) { return all(this).some(function (n) { return n.matches && n.matches(tr(s)); }); },
    eq: function (i) { var n = this[i < 0 ? this.length + i : i]; return wrap(n ? [n] : []); },
    first: function () { return this.eq(0); }, last: function () { return this.eq(-1); },
    get: function (i) { return i === undefined ? all(this) : this[i]; },
    on: function (names, sel, f) { return listen(this, names, sel, f); }, bind: function (names, f) { return listen(this, names, f); }, one: function (names, sel, f) { return listen(this, names, sel, f); },
    off: function () { return this; }, unbind: function () { return this; }, stop: function () { return this; },
    click: function (f) { if (!f) { return each(this, function (n) { if (n.click) { n.click(); } }); } return listen(this, "click", f); },
    change: function (f) { return f ? listen(this, "change", f) : this; }, keyup: function (f) { return f ? listen(this, "keyup", f) : this; },
    keydown: function (f) { return f ? listen(this, "keydown", f) : this; }, blur: function (f) { return f ? listen(this, "focusout", f) : this; },
    focus: function (f) { return f ? listen(this, "focusin", f) : this; }, hover: function (a, b) { listen(this, "mouseenter", a); return listen(this, "mouseleave", b || a); },
    hide: function () { return each(this, function (n) { n.style.setProperty("display", "none"); }); },
    show: function () { return each(this, function (n) { n.style.removeProperty("display"); }); },
    toggle: function (on) { return each(this, function (n) { var hidden = n.style.getPropertyValue("display") === "none"; if (on === undefined ? hidden : on) { n.style.removeProperty("display"); } else { n.style.setProperty("display", "none"); } }); },
    slideToggle: function () { return this.toggle(); }, slideDown: function () { return this.show(); }, slideUp: function () { return this.hide(); },
    fadeIn: function () { return this.show(); }, fadeOut: function () { return this.hide(); }, fadeToggle: function () { return this.toggle(); },
    css: function (k, v) {
      if (typeof k === "string" && v === undefined) { return this[0] ? this[0].style.getPropertyValue(kebab(k)) : undefined; }
      var set = typeof k === "string" ? {} : k; if (typeof k === "string") { set[k] = v; }
      return each(this, function (n) { Object.keys(set).forEach(function (p) { var val = set[p]; n.style.setProperty(kebab(p), typeof val === "number" && !/^(opacity|z-index|font-weight|line-height|flex|order)/.test(kebab(p)) ? val + "px" : String(val)); }); });
    },
    addClass: function (c) { return each(this, function (n) { String(c).split(/\s+/).filter(Boolean).forEach(function (t) { n.classList.add(t); }); }); },
    removeClass: function (c) { return each(this, function (n) { String(c || "").split(/\s+/).filter(Boolean).forEach(function (t) { n.classList.remove(t); }); }); },
    toggleClass: function (c, on) { return each(this, function (n) { String(c).split(/\s+/).filter(Boolean).forEach(function (t) { n.classList.toggle(t, on); }); }); },
    hasClass: function (c) { return all(this).some(function (n) { return n.classList && n.classList.contains(c); }); },
    attr: function (k, v) { if (v === undefined) { return this[0] && this[0].getAttribute ? this[0].getAttribute(k) : undefined; } return each(this, function (n) { n.setAttribute(k, v); }); },
    removeAttr: function (k) { return each(this, function (n) { n.removeAttribute(k); }); },
    prop: function (k, v) { if (v === undefined) { return this[0] ? this[0][k] : undefined; } if (k === "disabled" || k === "hidden") { return each(this, function (n) { if (v) { n.setAttribute(k, ""); } else { n.removeAttribute(k); } }); } return each(this, function (n) { n[k] = v; }); },
    data: function (k, v) { if (v === undefined) { return this[0] && this[0].getAttribute ? this[0].getAttribute("data-" + k) : undefined; } return each(this, function (n) { n.setAttribute("data-" + k, v); }); },
    val: function (v) { if (v === undefined) { return this[0] ? this[0].value : undefined; } return each(this, function (n) { if ("value" in n) { n.value = v; } }); },
    text: function (v) { if (v === undefined) { return all(this).map(function (n) { return n.textContent; }).join(""); } return each(this, function (n) { n.textContent = v; }); },
    html: function (v) { if (v === undefined) { return this[0] ? this[0].innerHTML : undefined; } return each(this, function (n) { n.innerHTML = v; }); },
    append: function (x) { return put1(this, "append", x); }, prepend: function (x) { return put1(this, "prepend", x); },
    before: function (x) { return put1(this, "before", x); }, after: function (x) { return put1(this, "after", x); },
    appendTo: function (x) { put1(wrap(nodes(x)), "append", this); return this; }, prependTo: function (x) { put1(wrap(nodes(x)), "prepend", this); return this; },
    remove: function () { return each(this, function (n) { if (n.parentNode) { n.parentNode.removeChild(n); } }); },
    empty: function () { return each(this, function (n) { n.textContent = ""; }); },
    trigger: function (e) { var name = String(e && e.type ? e.type : e).split(".")[0]; return each(this, function (n) { if (name === "click" && n.click) { n.click(); } else if (n.dispatchEvent) { n.dispatchEvent(new Event(name, { bubbles: true })); } }); },
    ready: function (f) { later.push(f); return this; }
  };
  function jq(a) { if (typeof a === "function") { later.push(a); return wrap([page]); } return wrap(nodes(a)); }
  jq.each = function (list, f) { if (Array.isArray(list) || (list && list.length !== undefined)) { Array.from(list).forEach(function (v, i) { f.call(v, i, v); }); } else { Object.keys(list || {}).forEach(function (k) { f.call(list[k], k, list[k]); }); } return list; };
  jq.trim = function (s) { return String(s == null ? "" : s).trim(); };
  jq.isArray = Array.isArray;
  jq.inArray = function (v, list) { return list.indexOf(v); };
  jq.extend = function () { return Object.assign.apply(Object, arguments); };
  jq.map = function (list, f) { return Array.from(list).map(function (v, i) { return f(v, i); }); };
`;

/* the question's own answer, through the survey's answer calls */
const ANSWERS = String.raw`
  var mine, mineAt = 0;
  function same(a, b) { return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b); }
  function answer() {
    var live = rs.getAnswer(CFG.code);
    if (mine !== undefined && (same(live, mine) || Date.now() - mineAt > 2000)) { mine = undefined; }
    return mine !== undefined ? mine : live;
  }
  function selected() { var v = answer(); return v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v.map(String) : [String(v)]; }
  function choice(id) { id = String(id); var hit = CFG.choices.filter(function (c) { return String(c[0]) === id; })[0]; return hit || null; }
  function save(v) {
    mine = v; mineAt = Date.now();
    waiting.push(rs.setAnswer(CFG.code, v).then(function (r) { if (r && !r.ok) { mine = undefined; rs.log("setChoiceValue was not applied: " + r.reason); } }));
  }
  question.getChoices = function () { return CFG.choices.map(function (c) { return String(c[0]); }); };
  question.getChoiceRecodeValue = function (id) { var c = choice(id); return c ? String(c[2]) : undefined; };
  question.getSelectedChoices = function () { var s = selected(); return CFG.choices.filter(function (c) { return s.indexOf(String(c[1])) >= 0; }).map(function (c) { return String(c[0]); }); };
  question.getTextValue = function () { var v = answer(); return v === undefined || v === null ? "" : String(v); };
  question.getChoiceValue = function (id) { if (CFG.kind === "text") { return question.getTextValue(); } var c = choice(id); return !!c && selected().indexOf(String(c[1])) >= 0; };
  question.getChoiceDisplayed = function (id) {
    var c = choice(id), b = document.querySelector('[data-qid="' + CFG.id + '"]');
    if (!c || !b) { return false; }
    var drawn = b.querySelectorAll('[data-rs-el="option"]');
    return !drawn.length || !!b.querySelector('[data-rs-el="option"][data-rs-id="' + c[1] + '"]');
  };
  question.setChoiceValue = function (id, v) {
    if (CFG.kind === "text") { save(v === undefined || v === null ? "" : String(v)); return; }
    var c = choice(id);
    if (!c) { rs.log("setChoiceValue(" + id + "): this question has no such choice"); return; }
    if (CFG.kind === "multi") {
      var keep = selected().filter(function (x) { return x !== String(c[1]); });
      var next = CFG.choices.filter(function (k) { return keep.indexOf(String(k[1])) >= 0; }).map(function (k) { return k[1]; });
      if (v) { next.push(c[1]); }
      save(next);
    } else if (v) { save(c[1]); } else if (selected()[0] === String(c[1])) { save(null); }
  };
  question.setChoiceValueByRecodeValue = function (r, v) { var hit = CFG.choices.filter(function (c) { return String(c[2]) === String(r); })[0]; if (hit) { question.setChoiceValue(hit[0], v); } else { rs.log("setChoiceValueByRecodeValue(" + r + "): this question has no choice with that recode"); } };
  question.clickNextButton = function () { Promise.all(waiting).then(function () { rs.next(); }); };
`;

/*
 * THE SKIN (2026-12-09). A Qualtrics script finds its fields by Qualtrics' own names: `#QID7`, `.QuestionText`,
 * `input[name="QR~QID7~3"]:checked`, `#QR~QID7~4~TEXT`, `.InputText`, `#NextButton`, and reads a ticked field's
 * `value` as the choice id. Translating selectors could never cover that (the names are built in the code). So the
 * page the SCRIPT sees — the frame's private mirror, never the respondent's page — is given those names: each
 * question's box, text, body and fields are named as Qualtrics names them, and a field's value is the Qualtrics
 * choice id. A grid drawn without input elements gets one per cell in the mirror, ticked as the cell is.
 *
 * What the script then DOES to a field (`checked = true`, `.click()`, `value = "…"`) is heard by the layer and
 * becomes the answer request the survey checks — the same request setChoiceValue makes.
 */
const SKIN = String.raw`
  var M = rs.__mirror || { quiet: function (f) { f(); }, onSync: function () {}, onProp: function () {}, hostSet: function (f) { f(); }, block: function () {} };
  function mark(n, attrs, classes) {
    if (!n) { return; }
    Object.keys(attrs || {}).forEach(function (k) { if (n.getAttribute(k) !== String(attrs[k])) { n.setAttribute(k, String(attrs[k])); } });
    (classes || []).forEach(function (c) { if (!n.classList.contains(c)) { n.classList.add(c); } });
  }
  function keep(n, v) { n.__keepValue = true; M.hostSet(function () { if (n.value !== String(v)) { n.value = String(v); } }); }
  function byCode(code) { code = String(code); return CFG.choices.filter(function (c) { return String(c[1]) === code; })[0] || null; }
  function rowBySrc(id) { id = String(id); return (CFG.rows || []).filter(function (r) { return String(r[0]) === id; })[0] || null; }
  function rowByCode(code) { code = String(code); return (CFG.rows || []).filter(function (r) { return String(r[1]) === code; })[0] || null; }
  function textFields(b) { return Array.from(b.querySelectorAll("input, textarea")).filter(function (f) { return f.nodeName === "TEXTAREA" || !/^(checkbox|radio|hidden|button|submit|range|file)$/.test(f.type || "text"); }); }
  function skinBox(b, qid, mineBox) {
    mark(b, qid ? { id: qid } : {}, ["QuestionOuter"].concat(qid ? [qid] : []));
    mark(b.querySelector('[data-rs-el="text"]'), {}, ["QuestionText"]);
    var t = b.querySelector('[data-rs-el="text"]'), body = t ? t.nextElementSibling : null;
    mark(body, {}, ["QuestionBody"]);
    Array.from(b.querySelectorAll(".rs-options, table")).forEach(function (l) { mark(l, {}, ["ChoiceStructure"]); });
    Array.from(b.querySelectorAll('[data-rs-el="option"]')).forEach(function (l) {
      var multi = !!l.querySelector('input[type="checkbox"]');
      mark(l, {}, ["Selection", "LabelWrapper", multi ? "MultipleAnswer" : "SingleAnswer"]);
    });
    textFields(b).forEach(function (f) { mark(f, {}, ["InputText"]); });
    if (!mineBox || !qid) { return; }
    /* this question: its fields carry Qualtrics' ids and values */
    Array.from(b.querySelectorAll('[data-rs-el="option"]')).forEach(function (l) {
      var c = byCode(l.getAttribute("data-rs-id")); if (!c) { return; }
      var id = "QR~" + qid + "~" + c[0], box0 = l.querySelector('input[type="checkbox"], input[type="radio"]');
      mark(l, { id: qid + "-" + c[0] + "-label", "for": id, choiceid: c[0] }, []);
      l.__ql = { kind: "choice", id: String(c[0]) };
      if (box0) { mark(box0, { id: id, name: box0.type === "radio" ? "QR~" + qid : id, choiceid: c[0] }, [box0.type === "radio" ? "radio" : "checkbox"]); keep(box0, c[0]); box0.__ql = l.__ql; }
      textFields(l).forEach(function (f) { mark(f, { id: id + "~TEXT", name: id + "~TEXT" }, ["TextEntryBox", "InputText"]); f.__ql = { kind: "other", id: String(c[0]) }; });
    });
    Array.from(b.querySelectorAll("select")).forEach(function (sel) {
      mark(sel, { id: "QR~" + qid, name: "QR~" + qid }, ["ChoiceStructure"]);
      Array.from(sel.options).forEach(function (o) { var c = byCode(o.value); if (c) { o.__code = c[1]; M.hostSet(function () { o.value = String(c[0]); }); } });
      sel.__keepValue = true; sel.__ql = { kind: "select" };
      var live = byCode(String(answer() === undefined || answer() === null ? "" : answer())); M.hostSet(function () { sel.value = live ? String(live[0]) : ""; });
    });
    if (CFG.kind === "text") { textFields(b).forEach(function (f) { mark(f, { id: "QR~" + qid, name: "QR~" + qid + "~TEXT" }, []); f.__ql = { kind: "text" }; }); }
    Array.from(b.querySelectorAll('[data-rs-el="row"]')).forEach(function (r) {
      var row = rowByCode(r.getAttribute("data-rs-id")); mark(r, {}, ["ChoiceRow"]); if (!row) { return; }
      if (CFG.kind === "form") { textFields(r).forEach(function (f) { mark(f, { id: "QR~" + qid + "~" + row[0], name: "QR~" + qid + "~" + row[0] + "~TEXT" }, []); f.__ql = { kind: "field", row: row[1] }; }); return; }
      Array.from(r.querySelectorAll('[data-rs-el="cell"]')).forEach(function (cell) {
        var col = String(cell.getAttribute("data-rs-id") || "").split("::")[1], c = byCode(col); if (!c) { return; }
        var real = Array.from(cell.querySelectorAll('input[type="checkbox"], input[type="radio"]')).filter(function (x) { return !x.__q; })[0] || null, f = real || cell.__qin, multi = CFG.kind === "gridMulti";
        if (!f) { f = document.createElement("input"); f.type = multi ? "checkbox" : "radio"; f.__q = true; cell.__qin = f; cell.appendChild(f); }
        var id = "QR~" + qid + "~" + row[0] + "~" + c[0];
        mark(f, { id: id, name: multi ? id : "QR~" + qid + "~" + row[0] }, []); keep(f, c[0]);
        f.__ql = { kind: "cell", row: row[1], code: c[1] };
        if (!real) { var on = !!cell.querySelector('[aria-checked="true"]'); M.hostSet(function () { if (f.checked !== on) { f.checked = on; } }); }
      });
    });
  }
  function skin() {
    mark(document.querySelector('[data-testid="rs-next"]'), { id: "NextButton" }, []);
    mark(document.querySelector('[data-testid="rs-back"]'), { id: "PreviousButton" }, []);
    var known = {}; Object.keys(CFG.ids || {}).forEach(function (q) { known[CFG.ids[q]] = q; }); known[CFG.id] = CFG.qid;
    Array.from(document.querySelectorAll("[data-qid]")).forEach(function (b) { var id = b.getAttribute("data-qid"); skinBox(b, known[id] || "", id === CFG.id); });
  }
  M.quiet(skin); M.onSync(skin);

  function fire(n, type) { try { n.dispatchEvent(new Event(type, { bubbles: true })); } catch (e) { rs.log(String(e && e.message || e)); } }
  function gridSet(rowCode, code, on, multi) {
    var cur = answer(), next = {}; if (cur && typeof cur === "object" && !Array.isArray(cur)) { Object.keys(cur).forEach(function (k) { next[k] = cur[k]; }); }
    if (multi) { var list = Array.isArray(next[rowCode]) ? next[rowCode].filter(function (x) { return String(x) !== String(code); }) : []; if (on) { list.push(code); } next[rowCode] = list; }
    else if (on) { next[rowCode] = code; } else if (String(next[rowCode]) === String(code)) { delete next[rowCode]; }
    save(next);
  }
  M.onProp(function (n, what, v) {
    if (what === "click" && n.matches && n.matches('[data-testid="rs-next"]')) { question.clickNextButton(); return true; }
    var info = n.__ql, field = n;
    if (!info && what === "click" && n.closest) { var l = n.closest('[data-rs-el="option"]'); if (l && l.__ql) { info = l.__ql; } }
    if (!info) { return false; }
    if (info.kind === "choice") {
      if (field.nodeName !== "INPUT") { field = n.querySelector ? n.querySelector('input[type="checkbox"], input[type="radio"]') || n : n; }
      if (what === "checked") { question.setChoiceValue(info.id, !!v); return true; }
      if (what === "click") {
        var on = CFG.kind === "multi" ? !question.getChoiceValue(info.id) : true;
        question.setChoiceValue(info.id, on);
        if (field && field.nodeName === "INPUT") { M.hostSet(function () { field.checked = on; }); fire(field, "click"); fire(field, "change"); }
        return true;
      }
      return false;
    }
    if (info.kind === "cell") {
      var multi = CFG.kind === "gridMulti";
      if (what === "checked") { gridSet(info.row, info.code, !!v, multi); return true; }
      if (what === "click") { var now = multi ? !n.checked : true; gridSet(info.row, info.code, now, multi); M.hostSet(function () { n.checked = now; }); fire(n, "click"); fire(n, "change"); return true; }
      return false;
    }
    if (what !== "value") { return false; }
    if (info.kind === "text") { save(v === undefined || v === null ? "" : String(v)); return true; }
    if (info.kind === "field") { var cur = answer(), next = {}; if (cur && typeof cur === "object") { Object.keys(cur).forEach(function (k) { next[k] = cur[k]; }); } next[info.row] = v === undefined || v === null ? "" : String(v); save(next); return true; }
    if (info.kind === "select") { var hit = choice(v); save(hit ? hit[1] : null); return true; }
    if (info.kind === "other") { if (v !== "" && v !== null && v !== undefined) { rs.log("a script wrote the text beside a choice; that text is the respondent's to type and was not stored"); } return true; }
    return false;
  });

  /* the window a script may name: its own small one */
  var win = {
    document: page, jQuery: jq, $: jq, $j: jq, Promise: Promise, JSON: JSON, Math: Math, Date: Date,
    Event: typeof Event === "undefined" ? undefined : Event, CustomEvent: typeof CustomEvent === "undefined" ? undefined : CustomEvent, MutationObserver: typeof MutationObserver === "undefined" ? undefined : MutationObserver,
    setTimeout: function (f, ms) { return setTimeout(f, ms); }, clearTimeout: function (t) { clearTimeout(t); },
    requestAnimationFrame: function (f) { return setTimeout(function () { f(Date.now()); }, 16); }, cancelAnimationFrame: function (t) { clearTimeout(t); },
    addEventListener: function (e, f) { if (e === "load" || e === "DOMContentLoaded") { later.push(f); } else { document.addEventListener(e, f); } }, removeEventListener: function () {},
    getComputedStyle: function (el) { return getComputedStyle(el); }, matchMedia: function () { return { matches: false, addListener: function () {}, removeListener: function () {}, addEventListener: function () {}, removeEventListener: function () {} }; },
    scrollTo: function () {}, scroll: function () {}, focus: function () {}, innerWidth: 1024, innerHeight: 768, pageYOffset: 0, scrollY: 0,
    console: { log: function () { rs.log(Array.prototype.join.call(arguments, " ")); }, warn: function () { rs.log(Array.prototype.join.call(arguments, " ")); }, error: function () { rs.log(Array.prototype.join.call(arguments, " ")); }, info: function () {}, debug: function () {} }
  };
  /*
   * sessionStorage / localStorage: what a script keeps between pages. The frame has no storage (and a respondent who
   * resumes on another device would not have it either), so it is kept in one embedded field of the survey,
   * __js_storage, as text — which travels with the response.
   */
  function storage(space) {
    function all0() { try { var o = JSON.parse(get("__js_storage") || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } }
    function mine0() { var o = all0()[space]; return o && typeof o === "object" ? o : {}; }
    function write(m) { var o = all0(); o[space] = m; var text = JSON.stringify(o); if (text.length > 6000) { rs.log("a script's stored values are too large to keep and were not saved"); return; } put("__js_storage", text); }
    return {
      getItem: function (k) { var m = mine0(); return Object.prototype.hasOwnProperty.call(m, k) ? String(m[k]) : null; },
      setItem: function (k, v) { var m = mine0(); m[String(k)] = String(v); write(m); },
      removeItem: function (k) { var m = mine0(); delete m[String(k)]; write(m); },
      clear: function () { write({}); }, key: function (i) { return Object.keys(mine0())[i] || null; },
      get length() { return Object.keys(mine0()).length; }
    };
  }
  win.sessionStorage = storage("s"); win.localStorage = storage("l");
  /* the address of the page: a script has none to read (panel and link values are embedded data here) and none to change */
  win.location = { href: "", search: "", hash: "", hostname: "", host: "", pathname: "", origin: "", protocol: "https:", reload: function () {}, assign: function () { rs.log("a script tried to leave the survey page; that is not a script's to do"); }, replace: function () { rs.log("a script tried to leave the survey page; that is not a script's to do"); }, toString: function () { return ""; } };
  /* a piped answer written into the code: the labels chosen, the code chosen, one row's value */
  function piped(kind, q, arg) {
    var code = CFG.codes[q] || (q === CFG.qid ? CFG.code : null); if (!code) { return ""; }
    var v = rs.getAnswer(code), meta = rs.getQuestion(code) || {}, rows = (CFG.rowsOf && CFG.rowsOf[q]) || {};
    var list = v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : typeof v === "object" ? [] : [v];
    if (kind === "labels") { return list.map(function (c) { var o = (meta.options || []).filter(function (x) { return String(x.code) === String(c); })[0]; return o ? o.label : String(c); }).join(", "); }
    if (kind === "codes") { return list.map(String).join(","); }
    if (kind === "count") { return String(list.length); }
    if (kind === "row") { var rc = rows[String(arg)] !== undefined ? rows[String(arg)] : String(arg); var cell = v && typeof v === "object" && !Array.isArray(v) ? v[rc] : undefined; return cell === undefined || cell === null ? "" : Array.isArray(cell) ? cell.join(",") : String(cell); }
    return v === undefined || v === null ? "" : typeof v === "object" ? "" : String(v);
  }
`;

const TAIL = String.raw`
  return {
    SurveyEngine: {
      addOnload: function (f) { onload.push(f); }, addOnReady: function (f) { onready.push(f); },
      addOnUnload: function (f) { onunload.push(f); }, addOnPageSubmit: function (f) { onsubmit.push(f); },
      setEmbeddedData: function (k, v) { put(String(k), v); }, getEmbeddedData: function (k) { return get(String(k)); },
      setJSEmbeddedData: function (k, v) { put("__js_" + k, v); }, getJSEmbeddedData: function (k) { return get("__js_" + k); },
      /* what Qualtrics tells a script about the questions on the page: here, this question and its choices */
      QuestionInfo: (function () { var o = {}, ch = {}; CFG.choices.forEach(function (c) { ch[c[0]] = { RecodeValue: String(c[2]), Text: "" }; }); o[CFG.qid] = { QuestionID: CFG.qid, postTag: CFG.code, Choices: ch }; return o; })(),
      getInstance: function () { return question; }, registry: (function () { var o = {}; o[CFG.qid] = question; return o; })()
    },
    __e: function (name) { var v = get(name); return v === null ? "" : v; },
    __n: function (name) { var v = get(name); return v !== null && v !== "" && isFinite(Number(v)) ? Number(v) : v === null ? "" : v; },
    __a: function (q) { var v = CFG.codes[q] ? rs.getAnswer(CFG.codes[q]) : null; return v === undefined || v === null ? "" : String(v); },
    __p: piped,
    __win: win,
    __page: page,
    __jq: jq,
    __start: function () { run(onload); run(onready); run(later); }
  };
})();
`;

/** the layer for one script, as the first lines of what the frame runs */
export function qualtricsLayerSource(cfg: QualtricsCompatConfig): string {
  return `${CORE.replace("__CFG__", () => JSON.stringify(cfg))}${PAGE}${JQ}${ANSWERS}${SKIN}${TAIL}`;
}

/** what the frame runs for a Qualtrics script: the layer, the author's code (seeing the page and jQuery through the layer, under the names it already uses), the start */
export function composeQualtricsScript(cfg: QualtricsCompatConfig, body: string): string {
  return `${qualtricsLayerSource(cfg)}/* ---- the question's own JavaScript, as written in Qualtrics ---- */\nQualtrics.__win.Qualtrics = Qualtrics;\n(function (document, jQuery, $, $j, window, sessionStorage, localStorage, location) {\n${body}\n})(Qualtrics.__page, Qualtrics.__jq, Qualtrics.__jq, Qualtrics.__jq, Qualtrics.__win, Qualtrics.__win.sessionStorage, Qualtrics.__win.localStorage, Qualtrics.__win.location);\n/* ---- */\nQualtrics.__start();\n`;
}

/** the script a behaviour's frame is given: its own, or — for a behaviour kept from another platform — its own inside that platform's layer */
export function runnableUxScript(b: { script?: string; compat?: { kind: string; config?: unknown } }): string {
  const body = b.script ?? "";
  return b.compat?.kind === "qualtrics" && b.compat.config ? composeQualtricsScript(b.compat.config as QualtricsCompatConfig, body) : body;
}
