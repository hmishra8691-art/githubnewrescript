import { lexJs, tokenize, composeQualtricsScript, type Tok, type QualtricsCompatConfig } from "@rescript/engine";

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
const ENGINE = new Set(["addOnload", "addOnReady", "addOnUnload", "addOnPageSubmit", "setEmbeddedData", "getEmbeddedData", "setJSEmbeddedData", "getJSEmbeddedData", "QuestionInfo", "getInstance", "registry"]);
/** the members of the question object (`this` in a hook) the layer provides, by the part of the layer that has them */
const Q_CORE = ["questionId", "hideNextButton", "showNextButton", "disableNextButton", "enableNextButton", "addOnload", "addOnReady", "addOnUnload", "addOnPageSubmit"];
const Q_PAGE = ["getQuestionContainer", "getQuestionTextContainer", "getChoiceContainer", "questionContainer"];
const Q_ANSWER = ["getChoices", "getSelectedChoices", "getChoiceValue", "getTextValue", "getChoiceRecodeValue", "getChoiceDisplayed", "setChoiceValue", "setChoiceValueByRecodeValue", "clickNextButton"];
/** Qualtrics question-object members the layer does NOT have; any one of them, anywhere, and the script is left alone */
const QUESTION_ONLY = ["questionclick", "getQuestionInfo", "getQuestionDisplayed", "getPostTag", "setChoiceValueByVariableName", "setChoiceAnswerValue", "getChoiceAnswerValue", "getChoiceVariableName",
  "getAnswers", "getSelectedAnswers", "getSelectedAnswerValue", "getUnselectedChoices", "getChoicesFromRecodeValue", "getChoicesFromVariableName", "getInput",
  "clickPreviousButton", "hidePreviousButton", "showPreviousButton", "disablePreviousButton", "enablePreviousButton", "hideChoices", "getQuestionHeight", "getAnswerPosition", "displayErrorMsg", "displayErrorMessage"];
/** names that mean a browser facility a survey script does not have */
/* 2026-12-09: Event, CustomEvent, MutationObserver, requestAnimationFrame and getComputedStyle work on the page the script sees (the frame's mirror) and are no longer here */
const BROWSER = ["alert", "confirm", "prompt", "IntersectionObserver", "ResizeObserver", "YT", "Vimeo", "Image", "Audio", "FileReader", "Notification"];
const JQUERY = ["jQuery", "$", "$j"];
/** members of a page element, which is what `this` is inside an event handler */
const ELEMENT_MEMBERS = new Set(["value", "checked", "id", "name", "type", "style", "classList", "className", "dataset", "disabled", "hidden", "selected", "selectedIndex", "options", "files", "textContent", "innerText", "innerHTML", "parentNode", "parentElement",
  "children", "childNodes", "firstChild", "firstElementChild", "lastElementChild", "nextElementSibling", "previousElementSibling", "tagName", "nodeName", "getAttribute", "setAttribute", "removeAttribute", "hasAttribute", "querySelector", "querySelectorAll",
  "closest", "matches", "contains", "appendChild", "removeChild", "insertBefore", "addEventListener", "removeEventListener", "focus", "blur", "click", "length", "maxLength", "placeholder", "offsetWidth", "offsetHeight", "scrollTop", "getBoundingClientRect"]);
/** the elements a script may add to the page (renderer uxDom.ts CREATE_TAGS); a <style> it writes becomes a style of the survey, scoped to the question */
const MAKEABLE = new Set(["div", "span", "p", "b", "i", "u", "em", "strong", "small", "sub", "sup", "br", "hr", "ul", "ol", "li", "a", "button", "label", "h1", "h2", "h3", "h4", "h5", "h6", "code", "pre", "blockquote", "section", "header", "footer", "nav", "aside", "mark", "kbd", "abbr",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col", "style",
  /* 2026-12-09: a small drawing (renderer uxDom.ts SVG_TAGS) */
  "svg", "g", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "title"]);
/** the kinds of question whose answer the layer can read and set through the choices calls */
export type LayerKind = QualtricsCompatConfig["kind"];

export type LayerConfig = QualtricsCompatConfig;
interface Needs { page: boolean; jquery: boolean; answers: boolean; pipedAnswers: boolean }

export interface QualtricsRuntimeResult {
  ok: boolean;
  /** ok: the author's code as the behaviour stores it (piped text filled in, nothing else changed) */
  body?: string;
  /** ok: what the frame would run for it with the configuration given — the layer, the code, the start (for checks and tests) */
  script?: string;
  /** ok: the source questions the code names, so the caller can supply their ids and codes */
  names?: string[];
  /** ok: the embedded fields the code writes, by the name they are stored under */
  fields?: string[];
  /** ok: what the script uses, for the report ("the page-submit hook, embedded data writes") */
  uses?: string[];
  /** ok: the CSS the code adds to the page in <style> elements, to become styles of the survey scoped to the question */
  styles?: string[];
  /** ok: it also writes fields whose NAME is worked out as it runs — those cannot be declared ahead, and one the survey does not declare is not stored */
  computedFields?: boolean;
  /** not ok, and nothing lost: the text has no Qualtrics call in it at all (a stray word, a leftover) — there is nothing a page would run */
  nothing?: boolean;
  /** ok: it can take Next away and nothing in it gives Next back (a guard, as in Qualtrics) — said in the report */
  strands?: boolean;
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
/** a piped answer the layer can fill in as the script runs: the text typed, the labels or codes chosen, how many, one row's value */
function answerPipe(rest: string): { kind: "text" | "labels" | "codes" | "count" | "row"; arg?: string } | null {
  const m = /^QID\d+\/(.+)$/.exec(rest);
  if (!m) return null;
  const tail = m[1];
  if (tail === "ChoiceTextEntryValue") return { kind: "text" };
  if (/^(ChoiceGroup\/)?SelectedChoices(TextEntry)?$/.test(tail)) return { kind: "labels" };
  if (/^(ChoiceGroup\/)?SelectedChoicesRecode$/.test(tail)) return { kind: "codes" };
  if (tail === "ChoiceGroup/SelectedChoicesCount") return { kind: "count" };
  const row = /^(?:SelectedAnswerRecode|ChoiceNumericEntryValue|ChoiceTextEntryValue)\/(x?\w+)$/.exec(tail);
  if (row) return { kind: "row", arg: row[1] };
  return null;
}
function fillPipes(code: string, pipes: Pipe[]): string {
  const { strings } = lexJs(code);
  return code.replace(HOLD, (_w, n: string, at: number) => {
    const p = pipes[Number(n)];
    const answer = p.scheme.toLowerCase() === "q";
    const name = JSON.stringify(answer ? /^(QID\d+)\//.exec(p.rest)![1] : /^Field\/(.+)$/.exec(p.rest)![1]);
    const ap = answer ? answerPipe(p.rest) : null;
    const call = answer ? (ap && ap.kind !== "text" ? `Qualtrics.__p(${JSON.stringify(ap.kind)}, ${name}${ap.arg !== undefined ? `, ${JSON.stringify(ap.arg)}` : ""})` : `Qualtrics.__a(${name})`) : `Qualtrics.__e(${name})`;
    const inside = strings.find((st) => at > st.start && at < st.end);
    if (!inside) return answer ? call : `Qualtrics.__n(${name})`;
    const q = code[inside.start];
    return q === "`" ? `\${${call}}` : `${q} + ${call} + ${q}`;
  });
}

/** `self` is a global the script check refuses; a script that declares its own (`var self = this`) gets it under another name */
function renameSelf(code: string): string {
  let out = code;
  /* 2026-12-09: `parent`, `top` and `frames` are globals the check refuses too, and just as ordinary as names of a script's own variables (`var parent = el.parentNode`) or parameters */
  for (const name of ["self", "parent", "top", "frames"]) {
    const t = tokenize(out);
    const declared = t.some((x, i) => x.v === name && t[i - 1]?.v !== "." && ((t[i + 1]?.v === "=" && t[i + 2]?.v !== "=") || ["var", "let", "const"].includes(t[i - 1]?.v ?? "") || (["(", ","].includes(t[i - 1]?.v ?? "") && [")", ","].includes(t[i + 1]?.v ?? "") && isParam(t, i))));
    if (!declared) continue;
    for (const x of [...t].reverse()) { const i = t.indexOf(x); if (x.k === "id" && x.v === name && t[i - 1]?.v !== "." && !(t[i + 1]?.v === ":" && ["{", ","].includes(t[i - 1]?.v ?? ""))) out = `${out.slice(0, x.pos)}_${name}${out.slice(x.pos + name.length)}`; }
  }
  return out;
}
/** is token i inside the parameter list of a function (`function (a, parent) {` or `(a, parent) =>`)? */
function isParam(t: Tok[], i: number): boolean {
  let open = i; let depth = 0;
  for (; open >= 0; open--) { if (t[open].v === ")") depth++; else if (t[open].v === "(") { if (depth === 0) break; depth--; } }
  let close = i; depth = 0;
  for (; close < t.length; close++) { if (t[close].v === "(") depth++; else if (t[close].v === ")") { if (depth === 0) break; depth--; } }
  if (open < 0 || close >= t.length) return false;
  return t[open - 1]?.v === "function" || t[open - 2]?.v === "function" || t[close + 1]?.v === "=>" || t[close + 1]?.v === "=";
}

/** the names bound to `Qualtrics.SurveyEngine` (`var E = Qualtrics.SurveyEngine`), besides the full spelling */
function engineAliases(t: Tok[]): Set<string> {
  const names = new Set<string>();
  for (let i = 0; i + 4 < t.length; i++) {
    if (t[i].k === "id" && t[i + 1].v === "=" && t[i + 2].v === "Qualtrics" && t[i + 3].v === "." && t[i + 4].v === "SurveyEngine" && t[i + 5]?.v !== ".") names.add(t[i].v);
  }
  return names;
}


const defaults = (c: Partial<LayerConfig> & { qid: string }): LayerConfig => ({ id: c.qid, code: c.qid, kind: "other", choices: [], ids: {}, codes: {}, ...c });

/**
 * Can this question's Qualtrics JavaScript run in the survey's script sandbox as it is? If so, the script to run.
 * Static: nothing is executed here. The result still has to pass the survey-script check (`validateUxScript`)
 * against the finished survey before it is switched on — the caller does that, with the definition in hand.
 */
export function wrapQualtricsScript(raw: string, config: string | (Partial<LayerConfig> & { qid: string })): QualtricsRuntimeResult {
  const cfg0 = defaults(typeof config === "string" ? { qid: config } : config);
  const reasons: string[] = [];
  const held = holdPipes(raw);
  const code = renameSelf(stripComments(held.code));
  /* a template literal's `${…}` expressions are code too */
  const flat = (xs: Tok[]): Tok[] => xs.flatMap((x) => (x.parts ? [x, ...x.parts.flatMap(flat)] : [x]));
  const t = flat(tokenize(code));
  const ids = new Set(t.filter((x) => x.k === "id").map((x) => x.v));
  const strs = t.filter((x) => x.k === "str" || x.k === "tpl").map((x) => x.v);
  const member = (names: string[]) => t.some((x, i) => names.includes(x.v) && t[i - 1]?.v === ".");
  if (!t.some((x) => x.v === "Qualtrics")) return { ok: false, nothing: true, reasons: ["does not use the Qualtrics api, so there is nothing for the survey to run"] };

  const browser = BROWSER.filter((n) => ids.has(n));
  if (browser.length) reasons.push(`uses a browser facility a survey script does not have (${browser.slice(0, 4).join(", ")})`);
  const only = QUESTION_ONLY.filter((n) => ids.has(n));
  if (only.length) reasons.push(`uses a part of the Qualtrics question the survey does not have (${only.slice(0, 4).join(", ")})`);
  /* a media element: the script's copy of the page has the element but none of its state and none of its events */
  /* 2026-12-09: a LOOKUP of a media element (a selector, a tag name), not a word — "Audio" in a list of product attributes is not one */
  if (["currentTime", "playbackRate", "paused"].some((n) => ids.has(n)) || member(["play", "pause"]) || strs.some((s) => /^(ended|timeupdate|seeking|seeked|loadedmetadata|canplay|playing)$/.test(s.trim())) || strs.some((s) => /^(video|audio)(?:$|[\s.#\[>:,])/.test(s.trim()) && !/^(video|audio)\s+[a-z]+\s+[a-z]/i.test(s.trim())))
    reasons.push("works on a video or audio element, which a survey script cannot observe (a script that only waits for the video to end becomes the question's own “watch to the end” setting)");
  /*
   * 2026-12-09: stopping paste, copy, cut, drop or the context menu is asked of the page (the frame asks the handler
   * what it would do and the host stops the event there). Cancelling a KEY or a CLICK still cannot be done: by the
   * time a script hears of one it has happened.
   */
  const blocks = strs.some((s) => /\b(paste|copy|cut|drop|contextmenu|selectstart|dragstart)\b/.test(s) && s.length < 60);
  const keyed = strs.some((s) => /\b(keydown|keypress|keyup|click|mousedown|submit|beforeinput|wheel)\b/.test(s) && s.length < 60) || member(["keydown", "keypress", "keyup"]);
  if (member(["preventDefault"]) && (!blocks || keyed)) reasons.push("cancels a key press or a click (preventDefault), which a survey script cannot do — the event has already happened when the script hears of it");
  /*
   * 2026-12-09: a field changed through the page (`checked = true`, `.click()`, `value = …`), Qualtrics' own field
   * names (QR~QID1~2, .ChoiceStructure, :checked) and a typing limit (maxLength) used to stop a script here. The
   * page the script sees now carries Qualtrics' names, and what the script does to a field becomes the answer
   * request the survey checks (engine qualtricsCompat.ts, "THE SKIN"); a typing limit is an attribute the page takes.
   * What still has no counterpart: the parts of Qualtrics' page that are not a question (its skin, its language menu).
   */
  if (strs.some((x) => /\.Skin\b|\.JFE|#Questions\b|#SkinContent|#Header\b|#Footer\b|\.LanguageSelector|#ProgressBar|\.ProgressBar/.test(x)))
    reasons.push("works on Qualtrics' own page frame (its skin, header or progress bar), which this survey's page does not have");
  /* the elements it builds: written as HTML in a text, or made one by one */
  const texts: string[] = [];
  for (let i = 0; i < t.length; i++) { if (t[i].k !== "str" && t[i].k !== "tpl") continue; let run = t[i].v, j = i; while (t[j + 1]?.v === "+" && (t[j + 2]?.k === "str" || t[j + 2]?.k === "tpl")) { run += t[j + 2].v; j += 2; } texts.push(run); i = j; }
  const made = new Set<string>();
  for (const x of texts) for (const m of x.matchAll(/<\s*([a-z][a-z0-9]*)\b/gi)) made.add(m[1].toLowerCase());
  for (let i = 0; i + 2 < t.length; i++) if (t[i].v === "createElement" && t[i + 1].v === "(" && t[i + 2].k === "str") made.add(t[i + 2].v.trim().toLowerCase());
  const cannot = [...made].filter((x) => !MAKEABLE.has(x));
  if (cannot.length) reasons.push(`adds an element to the page that a survey script may not create (${cannot.slice(0, 4).map((x) => `<${x}>`).join(", ")})`);
  /* a <style> written out in full is CSS the survey can carry itself; one assembled from values is not */
  const styles = texts.flatMap((x) => [...x.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1].trim())).filter(Boolean);
  /* 2026-12-09: a <style> assembled from values as the script runs is handed to the survey's CSS gate when it is added (UxLayer "css") — no longer a reason to leave the script off */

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
    if (t[at]?.v !== ".") { if (direct && !(t[i - 1]?.v === "=")) unknown.add("Qualtrics.SurveyEngine passed as a value"); continue; }
    const m = t[at + 1]?.v ?? "";
    if (!ENGINE.has(m)) { unknown.add(`SurveyEngine.${m}`); continue; }
    uses.add(/^addOn/.test(m) ? (m === "addOnPageSubmit" ? "the page-submit hook" : m === "addOnUnload" ? "the unload hook" : "the load hooks") : /^set/.test(m) ? "embedded data writes" : "embedded data reads");
    if (/^set/.test(m)) {
      /* the name: a text, or texts joined with + ("FREQ" + "_POS_" + "T01"); anything else is worked out as the script runs */
      let name: string | null = t[at + 2]?.v === "(" ? "" : null, j = at + 3;
      for (; name !== null && j < t.length && t[j].v !== "," && t[j].v !== ")"; j++) { if (t[j].k === "str") name += t[j].v; else if (t[j].v !== "+") name = null; }
      if (name) fields.add(m === "setJSEmbeddedData" ? `__js_${name}` : name);
      else computedWrite = true;
    }
  }
  /* what the script keeps in sessionStorage / localStorage is kept in one field of the survey (engine qualtricsCompat.ts) */
  if (ids.has("sessionStorage") || ids.has("localStorage")) { fields.add("__js_storage"); uses.add("values kept between pages"); }
  if (unknown.size) reasons.push(`calls a part of the Qualtrics api the survey does not have (${[...unknown].slice(0, 4).join(", ")})`);
  for (const f of fields) if (!/^[\w.-]{1,80}$/.test(f)) reasons.push(`writes an embedded field with a name the survey cannot store (“${f.slice(0, 30)}”)`);

  /* the question object: only what the layer's `this` has may be taken from `this` or a name bound to it */
  const needs: Needs = { page: ids.has("document"), jquery: JQUERY.some((n) => ids.has(n)), answers: false, pipedAnswers: false };
  const selves = new Set<string>(["this"]);
  for (let i = 0; i + 2 < t.length; i++) if (t[i].k === "id" && t[i + 1].v === "=" && t[i + 2].v === "this" && [",", ";", ")", undefined].includes(t[i + 3]?.v)) selves.add(t[i].v);
  for (let i = 0; i + 2 < t.length; i++) {
    if (!selves.has(t[i].v) || t[i - 1]?.v === "." || t[i + 1].v !== ".") continue;
    const m = t[i + 2].v;
    if (Q_PAGE.includes(m)) { needs.page = true; uses.add("the question's place on the page"); }
    else if (Q_ANSWER.includes(m)) { needs.answers = true; uses.add(m === "clickNextButton" ? "pressing Next" : /^set/.test(m) ? "setting the question's answer" : "reading the question's answer"); }
    /* inside an event handler `this` is the ELEMENT (jQuery(box).on("input", function () { this.value … })): an element's own members are not the question's */
    else if (ELEMENT_MEMBERS.has(m)) { needs.page = true; }
    else if (!Q_CORE.includes(m)) { if (!QUESTION_ONLY.includes(m)) reasons.push(`uses this.${m}, which the survey's question object does not have`); }
    else if (m !== "questionId") uses.add("the Next button");
  }
  /* the same members reached another way (a helper that is handed the question, `q.getSelectedChoices()`) */
  if (!needs.page && Q_PAGE.some((n) => ids.has(n))) { needs.page = true; uses.add("the question's place on the page"); }
  if (!needs.answers && Q_ANSWER.some((n) => ids.has(n))) { needs.answers = true; uses.add("the question's answer"); }
  if (needs.page) uses.add("the page");
  if (needs.jquery) uses.add("jQuery");
  /* setting and reading an answer is done for the kinds whose answer is one choice, several, or a text */
  const answerCalls = Q_ANSWER.filter((n) => n !== "clickNextButton" && ids.has(n));
  if (answerCalls.length && !["single", "multi", "text"].includes(cfg0.kind)) reasons.push(`reads or sets its answer (${answerCalls.slice(0, 3).join(", ")}) on a kind of question the layer does not do that for (it does single choice, multiple choice and text)`);
  if (ids.has("setInterval")) reasons.push("uses setInterval, which survey scripts do not have");
  /* Next taken away and never given back: in Qualtrics that is the end of the respondent's way forward. It may be meant; it is not switched on unread. */
  const takes = member(["hideNextButton", "disableNextButton"]), gives = member(["showNextButton", "enableNextButton", "clickNextButton"]);
  /* 2026-12-09: no longer a refusal — it is what the script does in Qualtrics too (usually a guard for broken data). The import says so on the question. */
  const strands = takes && !gives;

  /* piped text: embedded data anywhere; the text typed into another question */
  const names = new Set<string>(code.match(/QID\d+/g) ?? []);
  const fillable = (p: Pipe) => (p.scheme.toLowerCase() === "e" && /^Field\/[\w.\- ]+$/.test(p.rest)) || (p.scheme.toLowerCase() === "q" && answerPipe(p.rest) !== null);
  for (const p of held.pipes) { const q = /^(QID\d+)\//.exec(p.rest); if (p.scheme.toLowerCase() === "q" && q) { names.add(q[1]); if (fillable(p)) needs.pipedAnswers = true; } }
  const foreign = [...new Set(held.pipes.filter((p) => !fillable(p)).map((p) => `\${${p.scheme}://${p.scheme.toLowerCase() === "q" ? p.rest.replace(/^QID\d+\//, "…/") : "…"}}`))];
  if (foreign.length) reasons.push(`has piped text the script layer does not fill in (${foreign.slice(0, 3).join(", ")})`);
  if (held.pipes.length) uses.add("piped text");
  if (reasons.length) return { ok: false, reasons: [...new Set(reasons)] };
  if (!uses.size) return { ok: false, reasons: ["registers nothing with the survey engine"] };
  const filled = fillPipes(code, held.pipes).trim();

  /* the author's code is what a behaviour stores, and a survey script is at most 20,000 characters (schema) */
  if (filled.length > SCRIPT_MAX) return { ok: false, reasons: [`is ${raw.length.toLocaleString("en")} characters long, more than the ${SCRIPT_MAX.toLocaleString("en")} a survey script may have`] };
  void needs;
  return { ok: true, body: filled, script: composeQualtricsScript(cfg0, filled), names: [...names], fields: [...fields], uses: [...uses], ...(styles.length ? { styles } : {}), ...(computedWrite ? { computedFields: true } : {}), ...(strands ? { strands: true } : {}) };
}

/**
 * "HIDE NEXT UNTIL THE VIDEO HAS ENDED" — the second commonest thing a Qualtrics question script does.
 *
 * It cannot run in the script sandbox (a script there has no media element to listen to) and does not need to:
 * the survey holds Next for a `<video>` in a question's text itself, when the question says `requireComplete`,
 * and returns a respondent who seeks ahead when it says `allowSeek: false` (renderer `useInlineMediaHold`).
 *
 * This says whether a script is that and nothing more. It is read from the tokens, not matched against one
 * spelling, because the scripts differ in everything but what they do (plain DOM or jQuery, arrow functions or
 * not, with or without logging and a seek guard). The test is what the script touches:
 *
 *   · it takes Next away and gives it back, and listens for "ended";
 *   · every element it looks up is the video, its source, or the Next button;
 *   · it writes no embedded data, sets no answer, presses nothing, and reaches no network or address.
 *
 * A script that also records something (that the video was watched, how far) is not "nothing more": it is left
 * for the script layer, which says why it cannot run.
 */
export function videoGateOf(raw: string): { seekGuard: boolean; resumesOnPause: boolean } | null {
  const flat = (xs: Tok[]): Tok[] => xs.flatMap((x) => (x.parts ? [x, ...x.parts.flatMap(flat)] : [x]));
  const t = flat(tokenize(stripComments(holdPipes(raw).code)));
  const member = (names: string[]) => t.some((x, i) => names.includes(x.v) && t[i - 1]?.v === ".");
  const strs = t.filter((x) => x.k === "str").map((x) => x.v.trim());
  if (!member(["hideNextButton", "disableNextButton"]) || !member(["showNextButton", "enableNextButton"])) return null;
  if (!strs.includes("ended")) return null;
  const LOOKUPS = new Set(["querySelector", "querySelectorAll", "jQuery", "$", "$j", "getElementsByTagName", "getElementById", "getElementsByClassName", "find", "closest", "children"]);
  const looked = t.flatMap((x, i) => (LOOKUPS.has(x.v) && t[i + 1]?.v === "(" && t[i + 2]?.k === "str" ? [t[i + 2].v.trim()] : []));
  if (!looked.some((s) => /^video\b/i.test(s))) return null;
  if (!looked.every((s) => /^(video|audio)(\s+source)?$|^source$|^#NextButton$/i.test(s))) return null;
  const ids = new Set(t.filter((x) => x.k === "id").map((x) => x.v));
  for (const n of ["setEmbeddedData", "setJSEmbeddedData", "setChoiceValue", "setChoiceValueByRecodeValue", "clickNextButton", "fetch", "XMLHttpRequest", "location", "localStorage", "sessionStorage"]) if (ids.has(n)) return null;
  const setsTime = t.some((x, i) => x.v === "currentTime" && t[i - 1]?.v === "." && t[i + 1]?.v === "=" && t[i + 2]?.v !== "=");
  /* some also start the video again when it is paused; the survey does not take the pause button away, and the import says so */
  return { seekGuard: setsTime || strs.includes("seeking"), resumesOnPause: strs.includes("pause") && member(["play"]) };
}
