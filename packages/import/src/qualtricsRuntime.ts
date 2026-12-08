import { lexJs, tokenize, type Tok } from "@rescript/engine";

/**
 * QUALTRICS QUESTION JAVASCRIPT THAT RUNS HERE (2026-12-08).
 *
 * Until now an imported script was read, described and kept switched off. A census of 134 real exports
 * (docs/QSF-CORPUS-2026-12-08.md) found 1,071 live question scripts, and the largest family by far — more than four
 * in ten — touches nothing but the survey engine's own calls: "note the time when the page opens; when Next is
 * pressed, write the seconds into an embedded field". There is nothing to rebuild in such a script. It needs the
 * four hooks and the embedded-data calls it was written against, and a place to run.
 *
 * The place exists: a UX behaviour's script runs in the sandboxed frame for exactly the pages that show its
 * question, keeps its variables for as long as the page is open, hears "submit" when Next is pressed, and writes
 * through the engine-checked channel (`rs.setEmbedded`). So the importer now WRAPS such a script instead of
 * translating it:
 *
 *     <a small Qualtrics object, written on the rs api>
 *     <the author's code, unchanged except for piped text>
 *     <start: run the onload handlers, then the onready handlers>
 *
 * Aliases (`var E = Qualtrics.SurveyEngine`), handlers registered inside handlers, closures and helper functions
 * all work because the code is the author's own and `Qualtrics` is a real object — nothing is pattern-matched.
 *
 * ## What is wrapped, and what is not
 *
 * Only a script whose EVERY use of the page and of the Qualtrics api is one the layer provides (`SUPPORTED`). The
 * check is on the code's tokens and is deliberately a refusal list plus an allow list: anything that reaches for
 * the document, jQuery, a question's container or its choices, the network, or a Qualtrics call the layer does
 * not have, leaves the script where it was — kept, switched off, described — with the reason. A script that half
 * runs is worse than one that does not run: "hide Next" followed by a failure is a respondent who cannot continue.
 * For the same reason a handler that throws puts Next back before the error is reported.
 *
 * ## The four things that differ from Qualtrics, on purpose
 *
 *   · `setJSEmbeddedData("x", v)` writes the field `__js_x`, as Qualtrics does (its flow declares `__js_x`).
 *   · Embedded values read back are text, as they are in Qualtrics, whatever type the field is declared with here.
 *   · `addOnUnload` handlers run when the page is submitted, after the page-submit handlers. There is no other
 *     moment a page is left that a script can act in.
 *   · `disableNextButton` hides Next; there is no greyed-out state to put it in.
 *
 * A field the script writes must exist: `fields` lists the names found in the code so the importer can declare
 * the ones the flow does not. A write whose field NAME is worked out as the script runs cannot be declared ahead:
 * the script still runs, the write is stored when the survey declares that field (the source's flow usually does,
 * or the value would not be in its data either) and logged as not stored when it does not, and the import says so.
 */

const SCRIPT_MAX = 20000;
/** the members of `Qualtrics.SurveyEngine` the layer provides */
const ENGINE = new Set(["addOnload", "addOnReady", "addOnUnload", "addOnPageSubmit", "setEmbeddedData", "getEmbeddedData", "setJSEmbeddedData", "getJSEmbeddedData"]);
/** the members of the question object (`this` in a hook) the layer provides */
const QUESTION = new Set(["questionId", "hideNextButton", "showNextButton", "disableNextButton", "enableNextButton"]);
/** Qualtrics question-object members the layer does NOT have; any one of them, anywhere, and the script is left alone */
const QUESTION_ONLY = ["getQuestionContainer", "getQuestionTextContainer", "getChoiceContainer", "questionContainer", "questionclick", "getQuestionInfo", "getQuestionDisplayed", "getPostTag",
  "setChoiceValue", "setChoiceValueByRecodeValue", "setChoiceValueByVariableName", "setChoiceAnswerValue", "getChoiceValue", "getChoiceAnswerValue", "getTextValue", "getChoiceRecodeValue", "getChoiceVariableName",
  "getChoices", "getAnswers", "getSelectedChoices", "getSelectedAnswers", "getSelectedAnswerValue", "getUnselectedChoices", "getChoicesFromRecodeValue", "getChoicesFromVariableName", "getChoiceDisplayed", "getInput",
  "clickNextButton", "clickPreviousButton", "hidePreviousButton", "showPreviousButton", "disablePreviousButton", "enablePreviousButton", "hideChoices", "getQuestionHeight", "getAnswerPosition", "displayErrorMsg", "displayErrorMessage"];
/** names that mean the page, a library or the outside world */
const PAGE = ["document", "jQuery", "$", "$j", "$$", "alert", "confirm", "prompt", "MutationObserver", "IntersectionObserver", "ResizeObserver", "requestAnimationFrame", "getComputedStyle", "Element", "Event", "CustomEvent", "YT", "Vimeo", "Image", "Audio"];

export interface QualtricsRuntimeResult {
  ok: boolean;
  /** ok: the behaviour's script (layer + code + start) */
  script?: string;
  /** ok: the embedded fields the code writes, by the name they are stored under */
  fields?: string[];
  /** ok: what the script uses, for the report ("the page-submit hook, embedded data writes") */
  uses?: string[];
  /** ok: it also writes fields whose NAME is worked out as it runs — those cannot be declared ahead, and one the survey does not declare is not stored */
  computedFields?: boolean;
  /** not ok: why it is left switched off, each a clause that follows "it" */
  reasons?: string[];
}

/** comments out (positions kept, so line numbers in a script error stay right); strings untouched */
function stripComments(src: string): string {
  const { bare, strings } = lexJs(src);
  const out = bare.split("");
  for (const st of strings) for (let i = st.start; i < st.end && i < src.length; i++) out[i] = src[i];
  return out.join("");
}

interface Pipe { scheme: string; rest: string }
const PIPE = /\$\{([a-z]+):\/\/([^}]*)\}/gi;
const HOLD = /__RSPIPE(\d+)__/g;

/**
 * Piped text is taken out before anything reads the code (`${e://Field/x}` has a `//` in it, which every reader of
 * JavaScript takes for a comment) and put back last, as a call: where it stands decides which.
 */
function holdPipes(raw: string): { code: string; pipes: Pipe[] } {
  const pipes: Pipe[] = [];
  return { code: raw.replace(PIPE, (_w, scheme: string, rest: string) => { pipes.push({ scheme, rest }); return `__RSPIPE${pipes.length - 1}__`; }), pipes };
}
function fillPipes(code: string, pipes: Pipe[]): string {
  const { strings } = lexJs(code);
  return code.replace(HOLD, (_w, n: string, at: number) => {
    const name = JSON.stringify(/^Field\/(.+)$/.exec(pipes[Number(n)].rest)![1]);
    const inside = strings.find((st) => at > st.start && at < st.end);
    if (!inside) return `Qualtrics.__n(${name})`;
    const q = code[inside.start];
    return q === "`" ? `\${Qualtrics.__e(${name})}` : `${q} + Qualtrics.__e(${name}) + ${q}`;
  });
}

/** `self` is a global the script check refuses; a script that declares its own (`var self = this`) gets it under another name */
function renameSelf(code: string): string {
  const t = tokenize(code);
  const declared = t.some((x, i) => x.v === "self" && t[i - 1]?.v !== "." && t[i + 1]?.v === "=" && t[i + 2]?.v !== "=");
  if (!declared) return code;
  let out = code;
  for (const x of [...t].reverse()) { const i = t.indexOf(x); if (x.k === "id" && x.v === "self" && t[i - 1]?.v !== "." && !(t[i + 1]?.v === ":" && ["{", ","].includes(t[i - 1]?.v ?? ""))) out = `${out.slice(0, x.pos)}_self${out.slice(x.pos + 4)}`; }
  return out;
}

/** the names bound to `Qualtrics.SurveyEngine` (`var E = Qualtrics.SurveyEngine`), besides the full spelling */
function engineAliases(t: Tok[]): Set<string> {
  const names = new Set<string>();
  for (let i = 0; i + 4 < t.length; i++) {
    if (t[i].k === "id" && t[i + 1].v === "=" && t[i + 2].v === "Qualtrics" && t[i + 3].v === "." && t[i + 4].v === "SurveyEngine" && t[i + 5]?.v !== ".") names.add(t[i].v);
  }
  return names;
}

/** what the layer is, as the script's first lines. Written on the rs api alone; `QID` is the source question id. */
export function qualtricsLayer(qid: string): string {
  return `var Qualtrics = (function () {
  var onload = [], onready = [], onsubmit = [], onunload = [], waiting = [], wrote = {};
  var question = {
    questionId: ${JSON.stringify(qid)},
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
  return {
    SurveyEngine: {
      addOnload: function (f) { onload.push(f); }, addOnReady: function (f) { onready.push(f); },
      addOnUnload: function (f) { onunload.push(f); }, addOnPageSubmit: function (f) { onsubmit.push(f); },
      setEmbeddedData: function (k, v) { put(String(k), v); }, getEmbeddedData: function (k) { return get(String(k)); },
      setJSEmbeddedData: function (k, v) { put("__js_" + k, v); }, getJSEmbeddedData: function (k) { return get("__js_" + k); }
    },
    __e: function (name) { var v = get(name); return v === null ? "" : v; },
    __n: function (name) { var v = get(name); return v !== null && v !== "" && isFinite(Number(v)) ? Number(v) : v === null ? "" : v; },
    __start: function () { run(onload); run(onready); }
  };
})();
`;
}

/**
 * Can this question's Qualtrics JavaScript run in the survey's script sandbox as it is? If so, the script to run.
 * Static: nothing is executed here. The result still has to pass the survey-script check (`validateUxScript`)
 * against the finished survey before it is switched on — the caller does that, with the definition in hand.
 */
export function wrapQualtricsScript(raw: string, qid: string): QualtricsRuntimeResult {
  const reasons: string[] = [];
  const held = holdPipes(raw);
  const code = renameSelf(stripComments(held.code));
  /* a template literal's `${…}` expressions are code too */
  const flat = (xs: Tok[]): Tok[] => xs.flatMap((x) => (x.parts ? [x, ...x.parts.flatMap(flat)] : [x]));
  const t = flat(tokenize(code));
  const ids = new Set(t.filter((x) => x.k === "id").map((x) => x.v));
  if (!t.some((x) => x.v === "Qualtrics")) return { ok: false, reasons: ["does not use the Qualtrics api, so there is nothing for the survey to run"] };

  const page = PAGE.filter((n) => ids.has(n));
  if (page.length) reasons.push(`works on the page or a library (${page.slice(0, 4).join(", ")})`);
  const only = QUESTION_ONLY.filter((n) => ids.has(n));
  if (only.length) reasons.push(`uses the question's container, choices or navigation (${only.slice(0, 4).join(", ")})`);

  /* every member taken from Qualtrics.SurveyEngine, under its own name or an alias, is one the layer has */
  const aliases = engineAliases(t);
  const unknown = new Set<string>();
  const uses = new Set<string>();
  const fields = new Set<string>();
  let computedWrite = false;
  for (let i = 0; i < t.length; i++) {
    const direct = t[i].v === "Qualtrics" && t[i + 1]?.v === "." && t[i + 2]?.v === "SurveyEngine";
    const viaAlias = t[i].k === "id" && aliases.has(t[i].v) && t[i - 1]?.v !== "." && t[i + 1]?.v === ".";
    if (t[i].v === "Qualtrics" && t[i + 1]?.v === "." && t[i + 2]?.v !== "SurveyEngine" && !/^__/.test(t[i + 2]?.v ?? "")) unknown.add(`Qualtrics.${t[i + 2]?.v}`);
    if (!direct && !viaAlias) continue;
    const at = direct ? i + 3 : i + 1;
    if (t[at]?.v !== ".") { if (direct && !(t[i - 1]?.v === "=" )) unknown.add("Qualtrics.SurveyEngine passed as a value"); continue; }
    const member = t[at + 1]?.v ?? "";
    if (!ENGINE.has(member)) { unknown.add(`SurveyEngine.${member}`); continue; }
    uses.add(/^addOn/.test(member) ? (member === "addOnPageSubmit" ? "the page-submit hook" : member === "addOnUnload" ? "the unload hook" : "the load hooks") : /^set/.test(member) ? "embedded data writes" : "embedded data reads");
    if (/^set/.test(member)) {
      /* the name: a text, or texts joined with + ("FREQ" + "_POS_" + "T01"); anything else is worked out as the script runs */
      let name: string | null = t[at + 2]?.v === "(" ? "" : null, j = at + 3;
      for (; name !== null && j < t.length && t[j].v !== "," && t[j].v !== ")"; j++) { if (t[j].k === "str") name += t[j].v; else if (t[j].v !== "+") name = null; }
      if (name) fields.add(member === "setJSEmbeddedData" ? `__js_${name}` : name);
      else computedWrite = true;
    }
  }
  if (unknown.size) reasons.push(`calls a part of the Qualtrics api the survey does not have (${[...unknown].slice(0, 4).join(", ")})`);
  for (const f of fields) if (!/^[\w.-]{1,80}$/.test(f)) reasons.push(`writes an embedded field with a name the survey cannot store (“${f.slice(0, 30)}”)`);

  /* the question object: only what the layer's `this` has may be taken from `this` or a name bound to it */
  const selves = new Set<string>(["this"]);
  for (let i = 0; i + 2 < t.length; i++) if (t[i].k === "id" && t[i + 1].v === "=" && t[i + 2].v === "this" && [",", ";", ")", undefined].includes(t[i + 3]?.v)) selves.add(t[i].v);
  for (let i = 0; i + 2 < t.length; i++) {
    if (!selves.has(t[i].v) || t[i - 1]?.v === "." || t[i + 1].v !== ".") continue;
    const member = t[i + 2].v;
    if (!QUESTION.has(member)) reasons.push(`uses this.${member}, which the survey's question object does not have`);
    else if (member !== "questionId") uses.add("the Next button");
  }
  if (ids.has("setInterval")) reasons.push("uses setInterval, which survey scripts do not have");
  /* Next taken away and never given back: in Qualtrics that is the end of the respondent's way forward. It may be meant; it is not switched on unread. */
  const takes = t.some((x, i) => (x.v === "hideNextButton" || x.v === "disableNextButton") && t[i - 1]?.v === "."), gives = t.some((x, i) => (x.v === "showNextButton" || x.v === "enableNextButton") && t[i - 1]?.v === ".");
  if (takes && !gives) reasons.push("hides Next and nothing in it brings Next back, so a respondent it applies to could not continue; a person should confirm that is meant");

  const foreign = [...new Set(held.pipes.filter((p) => !(p.scheme.toLowerCase() === "e" && /^Field\/[\w.\- ]+$/.test(p.rest))).map((p) => `\${${p.scheme}://…}`))];
  if (foreign.length) reasons.push(`has piped text the script layer does not fill in (${foreign.slice(0, 3).join(", ")})`);
  if (held.pipes.length) uses.add("piped embedded data");
  if (reasons.length) return { ok: false, reasons: [...new Set(reasons)] };
  if (!uses.size) return { ok: false, reasons: ["registers nothing with the survey engine"] };
  const filled = fillPipes(code, held.pipes);

  const script = `${qualtricsLayer(qid)}/* ---- the question's own JavaScript, as written in Qualtrics ---- */\n${filled.trim()}\n/* ---- */\nQualtrics.__start();\n`;
  /* a survey script is at most 20,000 characters (schema); one script too long must not take the whole import with it */
  if (script.length > SCRIPT_MAX) return { ok: false, reasons: [`is ${raw.length.toLocaleString("en")} characters long; with the script layer it passes the ${SCRIPT_MAX.toLocaleString("en")} a survey script may have`] };
  return { ok: true, script, fields: [...fields], uses: [...uses], ...(computedWrite ? { computedFields: true } : {}) };
}
