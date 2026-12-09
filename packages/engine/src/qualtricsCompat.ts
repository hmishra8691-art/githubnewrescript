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
export type QualtricsCompatKind = "single" | "multi" | "text" | "other";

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
}


const CORE = String.raw`var Qualtrics = (function () {
  var CFG = __CFG__;
  var onload = [], onready = [], onsubmit = [], onunload = [], waiting = [], wrote = {};
  var question = {
    questionId: CFG.qid,
    hideNextButton: function () { rs.hide("next"); }, showNextButton: function () { rs.show("next"); },
    disableNextButton: function () { rs.hide("next"); }, enableNextButton: function () { rs.show("next"); }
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
  function tr(s) {
    if (typeof s !== "string") { return s; }
    return s.replace(/#NextButton\b/g, '[data-testid="rs-next"]')
      .replace(/#(QID\d+)\b/g, function (m, q) { return CFG.ids[q] ? '[data-qid="' + CFG.ids[q] + '"]' : m; })
      .replace(/\.QuestionText\b/g, '[data-rs-el="text"]')
      .replace(/\.(QuestionOuter|QuestionBody|Inner)\b/g, "[data-qid]")
      .replace(/(input|textarea)?\.(InputText|TextEntryBox)\b/g, ':is(input[type="text"], textarea)')
      .replace(/(li)?\.(Selection|LabelWrapper)\b/g, '[data-rs-el="option"]');
  }
  function box() { return document.querySelector('[data-qid="' + CFG.id + '"]'); }
  question.getQuestionContainer = box;
  question.getChoiceContainer = box;
  question.getQuestionTextContainer = function () { var b = box(); return b ? b.querySelector('[data-rs-el="text"]') : null; };
  Object.defineProperty(question, "questionContainer", { get: box });
  var page = {
    querySelector: function (s) { return document.querySelector(tr(s)); },
    querySelectorAll: function (s) { return document.querySelectorAll(tr(s)); },
    getElementById: function (i) { return i === "NextButton" ? document.querySelector('[data-testid="rs-next"]') : CFG.ids[i] ? document.querySelector('[data-qid="' + CFG.ids[i] + '"]') : document.getElementById(i); },
    getElementsByTagName: function (t) { return document.getElementsByTagName(t); },
    getElementsByClassName: function (c) { return document.getElementsByClassName(c); },
    createElement: function (t) { return document.createElement(t); },
    createTextNode: function (t) { return document.createTextNode(t); },
    addEventListener: function (e, f) { document.addEventListener(e, f); },
    removeEventListener: function (e, f) { document.removeEventListener(e, f); },
    body: document.body, head: document.head, documentElement: document.documentElement
  };
`;

/* the part of jQuery survey scripts use, on the page as the script may look at it */
const JQ = String.raw`
  var later = [];
  function kebab(k) { return String(k).replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }); }
  function nodes(a) {
    if (!a) { return []; }
    if (typeof a === "string") {
      var s = a.trim();
      if (s.charAt(0) === "<") {
        /* a template parses a fragment as it is written (a bare <tr> or <td> survives); styles are the survey's to add, not a script's */
        var t = document.createElement("template"); t.innerHTML = s;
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
    click: function (f) { if (!f) { unsupported("click() on an element"); return this; } return listen(this, "click", f); },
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
    prop: function (k, v) { if (v === undefined) { return this[0] ? this[0][k] : undefined; } if (k === "disabled" || k === "hidden") { return each(this, function (n) { if (v) { n.setAttribute(k, ""); } else { n.removeAttribute(k); } }); } unsupported("prop(" + k + ", …)"); return this; },
    data: function (k, v) { if (v === undefined) { return this[0] && this[0].getAttribute ? this[0].getAttribute("data-" + k) : undefined; } return each(this, function (n) { n.setAttribute("data-" + k, v); }); },
    val: function (v) { if (v === undefined) { return this[0] ? this[0].value : undefined; } unsupported("val(…) to set a field (use setChoiceValue)"); return this; },
    text: function (v) { if (v === undefined) { return all(this).map(function (n) { return n.textContent; }).join(""); } return each(this, function (n) { n.textContent = v; }); },
    html: function (v) { if (v === undefined) { return this[0] ? this[0].innerHTML : undefined; } return each(this, function (n) { n.innerHTML = v; }); },
    append: function (x) { return put1(this, "append", x); }, prepend: function (x) { return put1(this, "prepend", x); },
    before: function (x) { return put1(this, "before", x); }, after: function (x) { return put1(this, "after", x); },
    appendTo: function (x) { put1(wrap(nodes(x)), "append", this); return this; }, prependTo: function (x) { put1(wrap(nodes(x)), "prepend", this); return this; },
    remove: function () { return each(this, function (n) { if (n.parentNode) { n.parentNode.removeChild(n); } }); },
    empty: function () { return each(this, function (n) { n.textContent = ""; }); },
    trigger: function (e) { unsupported("trigger(" + e + ")"); return this; },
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

const TAIL = String.raw`
  return {
    SurveyEngine: {
      addOnload: function (f) { onload.push(f); }, addOnReady: function (f) { onready.push(f); },
      addOnUnload: function (f) { onunload.push(f); }, addOnPageSubmit: function (f) { onsubmit.push(f); },
      setEmbeddedData: function (k, v) { put(String(k), v); }, getEmbeddedData: function (k) { return get(String(k)); },
      setJSEmbeddedData: function (k, v) { put("__js_" + k, v); }, getJSEmbeddedData: function (k) { return get("__js_" + k); }
    },
    __e: function (name) { var v = get(name); return v === null ? "" : v; },
    __n: function (name) { var v = get(name); return v !== null && v !== "" && isFinite(Number(v)) ? Number(v) : v === null ? "" : v; },
    __a: function (q) { var v = CFG.codes[q] ? rs.getAnswer(CFG.codes[q]) : null; return v === undefined || v === null ? "" : String(v); },
    __page: page,
    __jq: jq,
    __start: function () { run(onload); run(onready); run(later); }
  };
})();
`;

/** the layer for one script, as the first lines of what the frame runs */
export function qualtricsLayerSource(cfg: QualtricsCompatConfig): string {
  return `${CORE.replace("__CFG__", () => JSON.stringify(cfg))}${PAGE}${JQ}${ANSWERS}${TAIL}`;
}

/** what the frame runs for a Qualtrics script: the layer, the author's code (seeing the page and jQuery through the layer, under the names it already uses), the start */
export function composeQualtricsScript(cfg: QualtricsCompatConfig, body: string): string {
  return `${qualtricsLayerSource(cfg)}/* ---- the question's own JavaScript, as written in Qualtrics ---- */\n(function (document, jQuery, $, $j) {\n${body}\n})(Qualtrics.__page, Qualtrics.__jq, Qualtrics.__jq, Qualtrics.__jq);\n/* ---- */\nQualtrics.__start();\n`;
}

/** the script a behaviour's frame is given: its own, or — for a behaviour kept from another platform — its own inside that platform's layer */
export function runnableUxScript(b: { script?: string; compat?: { kind: string; config?: unknown } }): string {
  const body = b.script ?? "";
  return b.compat?.kind === "qualtrics" && b.compat.config ? composeQualtricsScript(b.compat.config as QualtricsCompatConfig, body) : body;
}
