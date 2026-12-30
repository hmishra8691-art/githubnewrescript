import { autoNextKind } from "./autoNext.js";
import { variantRegistry, questionSettingField, UNIVERSAL_VALIDATIONS, type QuestionVariantDef } from "@rescript/schema";
import { DONT_KNOW_TYPES } from "./dontKnow.js";
import type { UX_SCRIPT_API, UX_SCRIPT_EVENTS } from "./ux.js";
import type { LOGIC_HELPERS } from "./codeGate.js";

/**
 * THE JAVASCRIPT CAPABILITY REGISTRY — layer 2 of the three (S2b, 2026-10-30; audit §6, D16/D18, AQ-16, IM-04/05).
 *
 * Layer 1 is the research capability registry (`capabilities.ts`: methodologies, question types, analysis). This is
 * the layer below it, the one Intelligent Mode consults before it writes a line of script: WHAT THE PLATFORM DOES
 * NATIVELY for a need, WHAT THE SCRIPT SANDBOX CAN DO, and WHAT IT CANNOT (each with the native route). It is DATA,
 * not prose, so it can be checked:
 *
 *   NATIVE_FEATURES       validation (kinds + severity), punch, calculation, default value, display / skip logic,
 *                         randomizer (rotate, exact balance), section navigation, timers, assessments, media, the
 *                         variants and their settings, logic scripts — each with the actions that reach it
 *   SANDBOX_API           every `rs.*` method with its effect (keyed by `UX_SCRIPT_API`: a method added there and not
 *                         here fails the type check and `capabilityRegistry.test.ts`)
 *   SANDBOX_EVENTS        every `rs.listen` event (keyed by `UX_SCRIPT_EVENTS`)
 *   SANDBOX_LIMITS        no network, no storage, no layout of its own, timers ≤ 60 s, the write scope rule
 *   NATIVE_ROUTES         what a script cannot do, and the native route — the uxScriptGuard refusals read their
 *                         route text from here, so a refusal and the guide can never disagree
 *   variantCatalogue()    the 173 variants: id, base type, one-line purpose, the settings an action may set (with
 *                         type and limits read from the question schema's own field)
 *
 *   nativeRouteFor(need)  the deterministic answer to "how is this done here?" — used by the gate's refusals and by
 *                         the script explanations (`scriptExplain.ts`)
 *   capabilityGuideText() / variantCatalogueText()  the compact renderings the copilot's guides carry
 *
 * Pure: no I/O, no model. Imports only the schema (and types from ux.ts), so the gate can import it without a cycle.
 */

/* ------------------------------------------------------------ what a script cannot do, and the native route */

export interface NativeRoute {
  id: string;
  /** what a request (or a refused script) says when it means this */
  need: RegExp;
  /** what the sandbox cannot do */
  cannot: string;
  /** the native way — the text the gate's refusal ends with */
  route: string;
  /** the actions the route names */
  actions: string[];
}

export const NATIVE_ROUTES: readonly NativeRoute[] = [
  {
    id: "press_next", need: /\b(?:click|press|trigger)\w*\b[^.]{0,40}\b(?:next|back|continue|submit)\b|\bauto-?advance\b|\bmove on (?:by itself|automatically)\b|\bcannot press next\b/i,
    cannot: "press Next or Back (.click() on the page's buttons does nothing — the script runs on a mirror of the page)",
    route: `call rs.goToPage("<page id>") or rs.goToSection("<block>"); for a page or question that moves on by itself when time runs out use the native timer (set_timer {"target": "Q5", "scope": "page", "limitSeconds": 30, "onTimeout": "advance"}); to stop the respondent use validation (set_validation)`,
    actions: ["update_question", "set_validation"],
  },
  {
    id: "choose_answer", need: /\b(?:click|tick|check|select)\w*\b[^.]{0,30}\b(?:option|radio|checkbox|input)\b|\bcannot choose an answer\b|\bfill (?:in )?(?:the |an )?answer\b|\bprefill\b|\bpre-?select\b/i,
    cannot: "choose or fill in an answer through the page (.click() / .value / .checked on the mirror change nothing)",
    route: "A starting answer is set_default_value; an answer that follows another answer is a punch rule (add_punch); a value only code can know is rs.setAnswer into a hidden variable",
    actions: ["set_default_value", "add_punch"],
  },
  {
    id: "stop_respondent", need: /\bpreventDefault\b|\b(?:disable|block|stop)\w*\b[^.]{0,30}\b(?:next|continu\w*|submit\w*|respondent)\b|\bcannot stop the respondent\b/i,
    cannot: "stop the respondent (preventDefault and a disabled Next are only looks — the script sees the event after it happened)",
    route: "give the question validation (set_validation) with its message: the survey refuses Next, shows it, and the server checks it again",
    actions: ["set_validation"],
  },
  {
    id: "inject_css", need: /<style>|document\.head|\bcannot add a? ?<(?:style|link|script)|\bkeyframes?\b[^.]{0,30}\bscript\b/i,
    cannot: "add <style>, <link> or <script> elements or write to document.head (the survey drops them)",
    route: "For CSS use create_style (scoped to the question; @keyframes allowed there); for motion use create_animation (presets: fade-in, fade-up, pop, pulse, shake, bounce, glow…) or rs.animate(target, preset); a script may still set inline styles and transitions on its own elements (el.style.transition / el.style.opacity)",
    actions: ["create_style", "create_animation"],
  },
  {
    id: "show_image", need: /\b(?:show|display|add|insert)\w*\b[^.]{0,40}\b(?:image|picture|photo|logo|video|audio|clip)\b|\bcannot show an image\b|<img\b/i,
    cannot: "create an <img> / <video> or set a src (any address set from code is dropped on the page)",
    route: `Show it natively: a content question holding the image with display logic (create_question type "descriptive", then set_question_media with the image and set_display_logic, e.g. "Q1 = 2"), the question's own stimulus (set_question_media items [{url, alt}]), or the option's own image (set_question_media options [{option, imageUrl}])`,
    actions: ["set_question_media", "create_question", "set_display_logic"],
  },
  {
    id: "watch_media", need: /\b(?:watch|play|listen)\w*\b[^.]{0,30}\b(?:to the end|fully|completely|before)\b|\bwatch[- ]to[- ]continue\b|\bforced exposure\b|\bmust (?:watch|see)\b/i,
    cannot: "know whether a video or audio stimulus was watched to the end",
    route: `set_question_media with "requireComplete": true on a stimulus question (the media variants also have "requireWatch" and "allowSeek": false)`,
    actions: ["set_question_media"],
  },
  {
    id: "network", need: /\b(?:fetch|xmlhttprequest|ajax|websocket|api call|call (?:an?|our|the) (?:api|endpoint|server|webhook)|webhook|send (?:the )?(?:data|answers?) to)\b/i,
    cannot: "send anything off the page (no fetch, XMLHttpRequest, WebSocket, beacon, image pixel or form post)",
    route: "keep what the script works out in the survey — rs.setEmbedded / rs.setCalc / rs.setAnswer into a hidden variable — and it leaves with the response (exports, the panel redirect's embedded data: connect_panel)",
    actions: ["create_embedded", "connect_panel"],
  },
  {
    id: "storage", need: /\b(?:localStorage|sessionStorage|indexedDB|cookies?|remember (?:it|this|the value) (?:between|across|for later))\b/i,
    cannot: "use cookies, localStorage, sessionStorage or IndexedDB",
    route: "keep a value for the rest of the survey with rs.setEmbedded (create_embedded first) or rs.setAnswer into a hidden question; a value that follows from answers is a calculation (create_calculation)",
    actions: ["create_embedded", "create_calculation"],
  },
  {
    id: "polling", need: /\bsetInterval\b|\bpoll(?:ing|s)?\b|\bkeep checking\b|\bevery \d+\s*(?:ms|milliseconds?|seconds?)\b/i,
    cannot: "poll the page (setInterval is not available; a timer that looks elements up again and again is refused)",
    route: "react to the page with rs.listen(\"answer\" | \"change\" | \"select\" | \"page\" …); a countdown re-schedules itself with rs.after(ms, fn) (at most 60 s each) and updates its own element",
    actions: [],
  },
  {
    id: "long_timer", need: /\b(?:\d{3,}|[6-9]\d)\s*(?:s|sec|secs|seconds?)\b|\b(?:\d+)\s*(?:min|mins|minutes?)\b[^.]{0,30}\b(?:timer|countdown|limit)\b|\btime limit\b/i,
    cannot: "wait more than 60 s in one step (rs.after is capped at 60,000 ms)",
    route: `the native timer: set_timer {target, scope question | page, limitSeconds 1–3600, show countdown | hidden, onTimeout advance | lock | message, warnAtSeconds, minSeconds} — one clock per page, no script`,
    actions: ["set_timer"],
  },
  {
    id: "layout", need: /\b(?:move|reorder|rearrange)\w*\b[^.]{0,30}\b(?:questions?|pages?|sections?)\b|\b(?:two|2|three|3) columns?\b|\bput (?:Q\w+|the questions?) (?:on|onto) (?:one|the same|a new) page\b/i,
    cannot: "move questions, pages or sections, or lay the page out (it may only style and show/hide what is there)",
    route: "move_question / page_break for the order and pages; update_question settings columnsLayout (1–4) for options in columns; create_style for spacing and widths",
    actions: ["move_question", "page_break", "update_question", "create_style"],
  },
  {
    id: "skip_terminate", need: /\b(?:terminate|screen out|disqualif\w*|end the survey|skip (?:to|over)|jump to)\b/i,
    cannot: "terminate or skip by hiding questions (hidden questions still count; a script cannot end the survey)",
    route: "add_skip (to a question, a block or \"end\" / terminate) or set_display_logic; rs.goToPage / rs.goToSection only move forward on the respondent's path",
    actions: ["add_skip", "set_display_logic"],
  },
  {
    id: "global_dom", need: /\bwindow\.|\bdocument\.cookie\b|\bparent\.|\btop\.|\bpostMessage\b|\bnavigator\./i,
    cannot: "reach the window, the parent page, cookies, the navigator or postMessage",
    route: "use the rs api (rs.getAnswer, rs.getEmbedded, rs.getQuestion …) and the survey's own document",
    actions: [],
  },
];

const ROUTE_BY_ID = new Map(NATIVE_ROUTES.map((r) => [r.id, r]));
/** one route's text, by id — what uxScriptGuard's refusals end with */
export function nativeRoute(id: string): string {
  const r = ROUTE_BY_ID.get(id);
  if (!r) throw new Error(`no native route "${id}"`);
  return r.route;
}

/* ------------------------------------------------------------ native features */

export interface NativeFeature {
  id: string;
  name: string;
  /** what a request says when it needs this */
  need: RegExp;
  /** the actions that reach it (every one is in SURVEY_ACTION_OPS — checked by the test) */
  actions: string[];
  /** one line: what it does, its options and limits */
  summary: string;
}

/** every validation kind any variant offers, plus the universal four */
export function validationKinds(): string[] {
  const all = new Set<string>(UNIVERSAL_VALIDATIONS);
  for (const v of variantRegistry.all()) for (const k of v.validations) all.add(k);
  return [...all].sort();
}

export const NATIVE_FEATURES: readonly NativeFeature[] = [
  { id: "validation", name: "Validation", need: /\bvalidat\w*|\berror message\b|\bwarn(?:ing)?\b|\bmust be\b|\bat least\b|\bat most\b|\bmin(?:imum)?\b|\bmax(?:imum)?\b|\brequired\b|\bformat\b|\bexceeds?\b/i, actions: ["set_validation"],
    summary: `set_validation rules {kind, value, when, check, message, severity}: kinds ${"%KINDS%"}; severity "warning" shows the message and lets the respondent continue (soft), absent = blocking; the server re-checks every blocking rule` },
  { id: "punch", name: "Punch (auto-code)", need: /\bpunch\w*|\bauto-?(?:select|code|punch)\w*|\bcode (?:\w+ )?as\b|\bset (?:\w+ )?to \d|\bwhen\b[^.]{0,40}\bselect(?:ed)?\b[^.]{0,20}\bselect\b/i, actions: ["add_punch", "remove_punches"],
    summary: "add_punch {target, when, action select|deselect|set_value|clear, codes|value|expression, mode if|else_if|else, recompute once|always}: an answer that follows other answers — on hidden variables too" },
  { id: "calculation", name: "Calculation", need: /\bcalculat\w*|\bcompute\w*|\bsum of\b|\btotal of\b|\baverage\b|\bscore\b|\bderived?\b|\bcount (?:of|how many)\b/i, actions: ["create_calculation"],
    summary: "create_calculation {name, expression, dataType numeric|text|boolean}: the calc language (arithmetic, if(), count(), sum(), answers by code) — recomputed on every change" },
  { id: "default_value", name: "Default value / prefill", need: /\bdefault\b|\bprefill\w*|\bpre-?populat\w*|\bstart(?:ing)? (?:answer|value)\b|\burl param\w*/i, actions: ["set_default_value", "create_embedded"],
    summary: "set_default_value {target, value} — a constant or a piped \"{{name}}\" of a question, variable or embedded field (create_embedded source \"url\" for a URL parameter)" },
  { id: "display_logic", name: "Display logic", need: /\b(?:show|hide|display)\w*\b[^.]{0,40}\b(?:when|if|only|unless)\b|\bdisplay logic\b|\bvisible if\b/i, actions: ["set_display_logic", "update_option"],
    summary: "set_display_logic {target, expression} for a question; update_option visibleIf for one option; any nesting (AND / OR / NOT, counts, contains)" },
  { id: "skip_logic", name: "Skip / terminate", need: /\bskip\w*|\bterminat\w*|\bscreen out\b|\bjump\b|\bend the survey\b|\bdisqualif\w*/i, actions: ["add_skip", "clear_skips"],
    summary: "add_skip {from, when, to} — to a question, a block or end/terminate; clear_skips" },
  { id: "randomizer", name: "Randomizer", need: /\brandomi[sz]\w*|\bshuffle\w*|\brotat\w*|\bequally\b|\bevenly\b|\bbalanc\w*|\blatin square\b|\bshow (?:only )?\d+ of\b/i, actions: ["create_randomizer", "set_randomizer", "set_option_randomization", "update_question"],
    summary: "set_option_randomization {target, method shuffle|rotate|reverse_half} (rotate = each option in each position equally often); create_randomizer {blocks, show, weights, order, exact} / set_randomizer {randomizer, show, weights {child: n}, order random|rotation|latin_square|williams, exact, recordOrder}: weighted N-of-M (exact claim aims at weight/total), cyclic Latin square or Williams (carryover-balanced; respondent's ROW claimed exactly), the order shown stored in ORDER_<ID>; an A/B experiment question's arm claimed exactly (weighted by arm weights) at page entry: update_question settings {armBalance: {exact: true}} → <VAR>_ARM" },
  { id: "option_groups", name: "Option groups (headings, collapsible lists)", need: /\boption groups?\b|\bgroup(?:ed)? (?:the )?(?:options|choices|answers|rows)\b|\b(?:sub-?)?headings? (?:above|for|over) (?:the )?(?:options|choices|groups?)\b|\bcollaps\w+ (?:group|list|section|options)\b|\bexpandable (?:group|list|options)\b|\bnested options\b/i, actions: ["set_option_groups"],
    summary: "set_option_groups {target, scope options|rows|columns, groups [{name, label, display heading|collapsible|none, members [codes]}] | clear}: groups keep their members together under randomization; display heading draws the label above the members, collapsible a keyboard-accessible disclosure button (single, multi, dropdown as optgroup, matrix rows)" },
  { id: "cascading_dropdown", name: "Cascading dropdown", need: /\bcascad\w*|\bdependent (?:drop-?down|list|select)\w*|\b(?:country|state|region|brand)\b[^.]{0,30}\bthen\b[^.]{0,30}\b(?:state|city|district|model|sub-?\w+)\b|\bparent[- ]child (?:drop-?down|list)\b|\blinked drop-?downs?\b/i, actions: ["create_question"],
    summary: "create_question type \"single_select.cascading_dropdown\" settings {cascadeParents [{code, label}], cascadeParentLabel, cascadeChildLabel} options [{code, label, parent}] (parent = a cascadeParents code): two linked dropdowns; the answer is the child code, VAR_PARENT is derived; a child that does not belong to its parent is refused" },
  { id: "progress_indicator", name: "Progress indicator", need: /\bprogress (?:bar|indicator|dots?)\b|\bpage \d+ of\b|\bpage n of n\b|\bstep dots?\b|\bprogress (?:at|on) the bottom\b/i, actions: ["set_theme"],
    summary: "set_theme layout {progressBar top|bottom|none, progressStyle bar|percent|steps}: steps = \"Page n of N\" with step dots (up to 12 pages, then the text alone); bottom = after the page body and its buttons; n and N follow the logic-aware page path" },
  { id: "section_navigation", name: "Section navigation", need: /\bsection nav\w*|\bnavigat\w*|\btable of contents\b|\bjump between sections\b|\bunanswered\b|\bprogress\b/i, actions: ["set_navigation"],
    summary: "set_navigation {sectionNav off|visited|free, position top|side}: a built-in section navigator that highlights unanswered questions" },
  { id: "list_fill_custom", name: "List Fill — custom script method", need: /\blist[\s-]?fill\b.*\b(?:custom|script)\b|\b(?:custom|script)\b.*\blist[\s-]?fill\b/i, actions: ["create_list_fill", "update_list_fill", "create_logic_script"],
    summary: "S4c (D21): method custom — a logic script (create_logic_script, sandboxed) writes setCalc(\"LISTFILL_<NAME>_CUSTOM\" or customList, [codes]) and runs just before the List Fill decides; create_list_fill / update_list_fill {method: custom, script: <name>}: codes outside the eligible set dropped and logged, quotas / maximums still apply, no fill-to-count top-up; the script wrote nothing → priority + quota with a note (preview / test) and LISTFILL_<NAME>_CUSTOM_FALLBACK = 1" },
  { id: "timers", name: "Timers", need: /\btimers?\b|\bcountdown\b|\btime limit\b|\btimed\b|\bseconds?\b|\bbefore next\b/i, actions: ["set_timer", "update_question"],
    summary: "set_timer {target, scope question|page (or page: <page id>), limitSeconds 1–3600, show countdown|hidden, onTimeout advance|lock|message, warnAtSeconds, minSeconds (Next enabled after), message | clear}: a native timer on ANY question or page, one Runner clock per page; paradata TIMER_<REF>_ELAPSED / _TIMED_OUT; advance skips unanswered questions only. gamified.timed (update_question) stays the reaction-time single choice" },
  { id: "behaviour_conditions", name: "Behaviour conditions (time on page, elapsed, device, timed out)", need: /\btime on (?:the )?page\b|\belapsed\b|\bonly (?:on|for) (?:mobile|phones?|tablets?|desktops?)\b|\b(?:mobile|phone|tablet|desktop)[- ]only\b|\bdevice (?:is|=|type|class)\b|\btimed[\s-]?out\b/i, actions: ["set_display_logic", "add_skip", "set_validation"],
    summary: "any condition (display, skip, branch, validation when, punch when, UX when) may read time_on_page and elapsed (seconds), device (mobile | tablet | desktop) and timed_out / timed_out.<Q or page>: \"time_on_page > 5\", \"device = mobile\", \"timed_out.Q5\" — evaluated live; the server treats time as client-asserted and replays device from the stored class. SYSTEM_* quality metrics belong to custom quality rules only" },
  { id: "assessments", name: "Assessments", need: /\bquiz\w*|\bexam\w*|\btest scor\w*|\banswer key\b|\bcorrect answer\b|\bmarks?\b|\bgrad(?:e|ing)\b|\bpass mark\b/i, actions: ["set_answer_key", "set_assessment"],
    summary: "set_answer_key {target, correct, points} and set_assessment {passMark, feedback …}: scored tests computed by the engine, never written by a script; the instant-feedback quiz (type \"gamified.quiz\") reads the same key — no option meta" },
  { id: "review_page", name: "Review your answers", need: /\breview (?:your |the )?answers\b|\bcheck (?:your |their )?answers\b|\bsummary page\b|\bchange (?:links?|buttons?)\b/i, actions: ["set_review_page"],
    summary: "set_review_page {add: true | page, title, textLimit 20–2000, exclude [codes], clear}: a page listing the answers so far by section with Change buttons (back to visited pages through goToPage) and Return to review — hidden questions never listed" },
  { id: "gamification", name: "Points, badges and levels", need: /\bgamif\w*|\bpoints?\b[^.]{0,30}\b(?:badge|level|reward)|\bbadges?\b|\blevels? up\b|\bleaderboard\b|\bHUD\b/i, actions: ["set_gamification"],
    summary: "set_gamification {perAnswer, perCorrect (the answer key), customVariable, badges [{id, title, icon star|trophy|medal|rocket|fire|heart|lightbulb|target|crown|check, when \"POINTS >= 30\" | \"POINTS_CORRECT >= 3\" | a condition, or minPoints}], addBadges, removeBadges, levels [{name, minPoints}], hud {show, position top-right|top-left|bottom-right|bottom-left}, enabled, clear}: computed by the engine into calculated POINTS / POINTS_ANSWERED / POINTS_CORRECT / LEVEL / LEVEL_NAME / BADGES (exported); a badge is earned once and shown in the native popup — never a script" },
  { id: "media", name: "Question media (stimulus, option images)", need: /\b(?:image|picture|photo|logo|video|audio|clip|stimulus|media)\b/i, actions: ["set_question_media"],
    summary: "set_question_media {target, items [{url, alt, zoom}], layout horizontal|vertical, requireComplete, options [{code, imageUrl, imageAlt}], zoom off|click|hover-magnifier, clear}: https or the survey's media library (/api/media/…); zoom = the accessible lightbox on the question's images (paradata ZOOMED_<CODE>). 360° panoramas are NOT available (no viewer dependency) — a flat image with zoom, or a 360° provider video" },
  { id: "quality_settings", name: "Response quality settings and paradata", need: /\bquality (?:checks?|settings?|rules?|control)\b|\bspeeders?\b|\bstraight-?lin\w*|\btelemetry\b|\bparadata\b|\bflip-?flop\w*|\bidle\b|\binactiv\w*|\bstill there\b|\bscroll depth\b|\bvisibility\b/i, actions: ["set_quality_settings"],
    summary: "set_quality_settings {enabled, strictness relaxed|standard|strict|very_strict|custom, telemetry {timing, focus, clipboard, navigation, interaction, device, network, visibility, answerHistory, idle: bool; idleSeconds 10–3600, idlePrompt (the native \"Are you still there?\", off by default), idlePromptText, disclosure}, rules {\"timing.overall_speeding\": {enabled, severity, params {ratio: 0.4}}, …}}: built-in rule ids and threshold keys only; switching a category off skips the rules that need it. Scripts read timing with rs.getTiming() (read-only) — they never write paradata" },
  { id: "respondent_verification", name: "Verification questions, attention checks, bot and duplicate signals", need: /\bcaptchas?\b|\bbots?\b|\bhuman (?:verification|check)\b|\bnot a robot\b|\bfraud\w*|\bduplicate (?:respondents?|responses?|submissions?)\b|\battention[- ]checks?\b|\btrap questions?\b|\bverification questions?\b/i, actions: ["set_verification", "set_attention_check", "set_deployment"],
    summary: "set_verification {target (an open-text question), kind typed|count, onFail block|flag, on}: a verification question drawn here (type the word / count the shapes; no reCAPTCHA). set_attention_check {target, kind explicit|instruction|trap|reverse|repeat|knowledge, expected [codes], paired}. set_deployment {botChallenge, allowRetake}. Any condition may read the behaviour values human_score (0–1), fraud_score (0–130), duplicate, duplicate_score, verified, channel, language — the survey's own measures" },
  { id: "deployment_settings", name: "Access, fieldwork dates, retakes, anonymity, dictation", need: /\banonym\w*|\bpassword\b|\bunique links?\b|\binvitation[- ]only\b|\bretakes?\b|\bone response per\b|\b(?:open|close|closing|opening)\s+(?:the\s+)?(?:survey|link|fieldwork|date)\b|\bdictation\b|\bsave and resume\b/i, actions: ["set_deployment"],
    summary: "set_deployment {access open|password|unique_links|invitation, password (4–100 chars; null removes), allowRetake bool, activeFrom / activeUntil (YYYY-MM-DD or ISO; null removes; live links refuse outside them, test links never), speechInput bool, speechServer bool, anonymous bool (no IP or device hash, no cross-study linking; questions asking for an identifier are named as breaking it)}. Save and resume is always on (answers saved as they go, resume link ?r=) — never an action. The back button is set_theme buttons.showBack" },
  { id: "fieldwork_plan", name: "Fieldwork plan (timeline, daily targets, quota pacing, risks)", need: /\bfieldwork\s+plan\b|\bplan\s+the\s+fieldwork\b|\bdaily\s+(?:completes|targets?)\b|\bfield\s+(?:days|schedule|timeline)\b|\bsoft\s+launch\b/i, actions: ["set_fieldwork_plan"],
    summary: "set_fieldwork_plan {plan: {completes, startDate, endDate, fieldDays, softLaunch, dailyTarget, loiMinutes, incidence, invitations, cpi, budget, currency, cost, markets, milestones, risks, basis}}: the plan of record in research.fieldwork. The engine writes it from a brief (\"Plan the fieldwork: …\"); a cost only from a CPI or a budget given — vendor pricing is Recruitment → Plan" },
  { id: "method_templates", name: "Research-method templates (pricing, price ladder, sequential monadic, shelf, brand funnel, ad test)", need: /\bvan westendorp\b|\bpsm\b|\bprice sensitivity\b|\bnewton[\s–-]+miller|\bgabor[\s–-]+granger\b|\bprice ladder\b|\bsequential monadic\b|\bshelf test\b|\bbrand funnel\b|\bad test\b|\bcopy test\b|\bq[\s-]?sort\b|\bsentence completion\b|\bword association\b|\bprojective\b/i, actions: ["add_method_template"],
    summary: "add_method_template {template pricing_psm | price_ladder | sequential_monadic | iat | shelf_test | brand_funnel | ad_test | q_sort | sentence_completion | word_association, product, currency, nms (default true), vwCurves proxy|textbook, prices (price_ladder, 3–20), start middle|lowest|highest|random, concepts (sequential_monadic, 2–8), targets / attributes [2] + targetWords / attributeWords [[2–8],[2–8]] (iat), imageUrl (shelf_test, required — ask) + products [2–12] + secondPick, brands [2–15] (brand_funnel, ad_test — advertised brand first), videoUrl (ad_test), statements (q_sort) / stems (sentence_completion) / stimuli (word_association) — required, ask, prefix, plan}: a programmed block (pages, questions, piping) before the end screens plus the analysis-plan items that read it; fixed variable names (prefix for a second copy); the same fragments as the starter templates" },
    summary: "add_method_template {template pricing_psm | price_ladder | sequential_monadic | iat | shelf_test | brand_funnel | ad_test | kano | q_sort | sentence_completion | word_association, product, currency, nms (default true), vwCurves proxy|textbook, prices (price_ladder, 3–20), start middle|lowest|highest|random, concepts (sequential_monadic, 2–8), targets / attributes [2] + targetWords / attributeWords [[2–8],[2–8]] (iat), imageUrl (shelf_test, required — ask) + products [2–12] + secondPick, brands [2–15] (brand_funnel, ad_test — advertised brand first), videoUrl (ad_test), statements [5–60] + piles (odd 5–13) + lowLabel / highLabel (q_sort — statements required, ask), stems [2–15] (sentence_completion — required), stimuli [2–12] (word_association — required), prefix, plan}: a programmed block (pages, questions, piping) before the end screens plus the analysis-plan items that read it; fixed variable names (prefix for a second copy); the same fragments as the starter templates" },
  { id: "variants", name: "Question variants and their settings", need: /\bvariant\b|\bslider\b|\bnps\b|\bhotspot\b|\bheat ?map\b|\bswipe\b|\bcard sort\w*|\bdrag\w*|\branking\b|\bmap\b|\bsignature\b|\bannotat\w*|\bstar rating\b|\bmatrix\b/i, actions: ["create_question", "update_question"],
    summary: "create_question / update_question with type = a variant id and settings = the keys that variant declares (see the variant catalogue)" },
  { id: "embedded", name: "Embedded data / hidden variables", need: /\bembedded\b|\bhidden (?:variable|question|field)\b|\burl param\w*|\bpanel id\b/i, actions: ["create_embedded", "update_embedded", "remove_embedded"],
    summary: "create_embedded {name, source url|static|panel|expression, value}: a value that travels with the response" },
  { id: "loops", name: "Loops", need: /\bloop\w*|\brepeat (?:for|the questions)\b|\bfor each\b/i, actions: ["create_loop"],
    summary: "create_loop {from, to, over | items, loopVar}: the same questions asked for each item" },
  { id: "popups", name: "Popups and messages", need: /\bpop-?ups?\b|\bmodal\b|\btool-?tips?\b|\bmessage when\b/i, actions: ["create_behavior"],
    summary: "create_behavior effect show_popup / show_message on select_option (closes by itself), or rs.popup / rs.closePopup in a script" },
  { id: "logic_scripts", name: "Logic scripts (Scripts panel)", need: /\blogic script\b|\bscripts panel\b|\bon_(?:load|change|submit|validate|complete)\b/i, actions: ["create_logic_script", "update_logic_script", "remove_logic_script", "set_logic_script_enabled"],
    summary: "create_logic_script {name, scope survey|page|question, ref, event on_load|on_change|on_validate|on_submit|on_complete, code}: ctx get/set/getCalc/setCalc/getEmbedded/setEmbedded/flag — only for what native punch / calculation / validation cannot say (a computation across loop iterations, inspecting a loop)" },
];

/* ------------------------------------------------------------ the sandbox */

type ApiMethod = (typeof UX_SCRIPT_API)[number];
type ApiEvent = (typeof UX_SCRIPT_EVENTS)[number];

/** every rs method and its effect — a method added to UX_SCRIPT_API and not here is a type error and a failed test */
export const SANDBOX_API: Record<ApiMethod, { sig: string; effect: string; write?: boolean }> = {
  listen: { sig: "rs.listen(event, target?, fn)", effect: "rs.listen(event, target?, fn) — run fn on an event (see the events)" },
  getAnswer: { sig: "rs.getAnswer(code)", effect: "read an answer by code / variable" },
  getQuestion: { sig: "rs.getQuestion(code)", effect: "a question's card element (by code)" },
  getBlock: { sig: "rs.getBlock()", effect: "a block's element" },
  getPage: { sig: "rs.getPage()", effect: "the page element" },
  addClass: { sig: "rs.addClass(target, className)", effect: "add a CSS class to a target" },
  removeClass: { sig: "rs.removeClass(target, className)", effect: "remove a CSS class" },
  toggleClass: { sig: "rs.toggleClass(target, className)", effect: "toggle a CSS class" },
  animate: { sig: "rs.animate(target, preset, { duration }?)", effect: "play a motion preset (fade-in, pop, pulse, shake …)" },
  setStyle: { sig: "rs.setStyle(target, { property: value })", effect: "set inline styles on a target" },
  clearStyle: { sig: "rs.clearStyle(target)", effect: "clear the inline styles it set" },
  show: { sig: "rs.show(target)", effect: "show a target (look only — a hidden question still counts)" },
  hide: { sig: "rs.hide(target)", effect: "hide a target (look only — not display logic)" },
  showMessage: { sig: "rs.showMessage(target, text)", effect: "show a message under a target" },
  hideMessage: { sig: "rs.hideMessage(target)", effect: "remove that message" },
  scrollTo: { sig: "rs.scrollTo(target)", effect: "scroll to a target" },
  focus: { sig: "rs.focus(target)", effect: "focus a target" },
  after: { sig: "rs.after(ms, fn)", effect: "rs.after(ms, fn) — run fn later, at most 60,000 ms" },
  log: { sig: "rs.log(...values)", effect: "write to the preview's script log" },
  popup: { sig: "rs.popup(text, { title, placement, dismiss }?)", effect: "open the survey's own popup (title, placement center|anchored|top|inline)" },
  closePopup: { sig: "rs.closePopup()", effect: "close the survey's popup" },
  goToPage: { sig: "rs.goToPage(pageIdOrCode)", effect: "ask to move to a page (the engine's navigation rule decides)" },
  goToSection: { sig: "rs.goToSection(blockIdOrName)", effect: "ask to move to a block / section" },
  next: { sig: "rs.next()", effect: "press the page's own Next button, as the respondent would: validation and holds (a video still playing) apply, a disabled Next refuses, at most three presses per page" },
  getEmbedded: { sig: "rs.getEmbedded(name)", effect: "read an embedded field" },
  getCalc: { sig: "rs.getCalc(name)", effect: "read a calculated variable" },
  getTiming: { sig: "rs.getTiming()", effect: "READ-ONLY timing: {elapsedSeconds, pageSeconds, questionSeconds(code)} — null when the survey records no timing; there is no way to write paradata" },
  lock: { sig: "rs.lock(target)", effect: "make a question read-only on the page (its value stays; mouse, keyboard and assistive tech cannot change it) — refused on a required question with no answer yet" },
  unlock: { sig: "rs.unlock(target)", effect: "make a question locked by rs.lock editable again" },
  field: { sig: "rs.field(code)", effect: "one handle for one question: .value(), .set(v) (a write request, as rs.setAnswer), .show(), .hide(), .lock(), .unlock(), .message(text), .clearMessage(), .onChange(fn), .info()" },
  setAnswer: { sig: "rs.setAnswer(code, value)", effect: "REQUEST an answer write — checked like the respondent's own input, within the write scope", write: true },
  setEmbedded: { sig: "rs.setEmbedded(name, value)", effect: "REQUEST an embedded-field write", write: true },
  setCalc: { sig: "rs.setCalc(name, value)", effect: "REQUEST a calculated-variable write (refused when its expression recomputes it)", write: true },
  flag: { sig: "rs.flag(name)", effect: "REQUEST a session flag", write: true },
  error: { sig: "rs.error(message)", effect: "inside a \"validate\" handler: stop Next with this message" },
};

export const SANDBOX_EVENTS: Record<ApiEvent, string> = {
  answer: "an answer changed (the target's, or any)",
  change: "an input changed",
  select: "an option was selected",
  deselect: "an option was deselected",
  click: "the target was clicked",
  hover: "the pointer entered the target",
  page: "the page opened",
  complete: "the survey was completed",
  validate: "Next was pressed and built-in validation passed — rs.error(message) stops Next",
  submit: "the page is being left (after validation)",
};

export const SANDBOX_LIMITS: readonly string[] = [
  "no network: fetch, XMLHttpRequest, WebSocket, beacons, image pixels and form posts are refused",
  "no storage: cookies, localStorage, sessionStorage, IndexedDB",
  "no layout of its own: it styles, shows and hides what is on the page; it cannot add <style>/<script>/<img>, move questions or change pages",
  "timers: rs.after only, at most 60 s per call (no setInterval); loops are bounded at run time",
  "writes are requests (rs.setAnswer / setEmbedded / setCalc / flag) the engine decides: hidden, calculated and embedded targets from any script; any question the respondent is not looking at; a question-scoped script also its own question — never another question on screen",
  "runs on a mirror of the page in a sandboxed frame: .click(), .value =, preventDefault on the real page do nothing",
];

/**
 * THE LOGIC SCRIPT HELPERS (Scripts panel, `def.scripts`) — each one the sandbox's `ctx` gives a logic script, with
 * its signature and effect (S3a: the code editor's completion reads these). Keyed by `LOGIC_HELPERS`: a helper added
 * there and not here is a type error.
 */
export const LOGIC_HELPER_DOCS: Record<(typeof LOGIC_HELPERS)[number], { sig: string; effect: string; write?: boolean }> = {
  get: { sig: "get(ref)", effect: "read an answer by question id / code / variable name" },
  set: { sig: "set(ref, value)", effect: "REQUEST an answer write — applied after the script returns, checked like a respondent's answer", write: true },
  getCalc: { sig: "getCalc(name)", effect: "read a calculated variable" },
  setCalc: { sig: "setCalc(name, value)", effect: "REQUEST a calculated-variable write", write: true },
  getEmbedded: { sig: "getEmbedded(name)", effect: "read an embedded field" },
  setEmbedded: { sig: "setEmbedded(name, value)", effect: "REQUEST an embedded-field write", write: true },
  expr: { sig: "expr(\"Q1 + Q2\")", effect: "evaluate a calc-DSL expression (its text written out)" },
  pipe: { sig: "pipe(\"{{Q1}}\")", effect: "resolve piping tokens in a text (written out)" },
  flag: { sig: "flag(name)", effect: "REQUEST a session flag", write: true },
  loop: { sig: "loop", effect: "the current loop context ({ … , parent }) or null outside a loop" },
  log: { sig: "log(...values)", effect: "write to the preview inspector's log" },
  error: { sig: "error(message, ref?)", effect: "on_validate: register a validation error (stops Next)" },
  getCurrentLoopItem: { sig: "getCurrentLoopItem(scope?)", effect: "the current iteration { code, label, index, count, references } or null" },
  getCurrentLoopIndex: { sig: "getCurrentLoopIndex(scope?)", effect: "1-based iteration number, 0 outside a loop" },
  getLoopCount: { sig: "getLoopCount(scope?)", effect: "how many iterations this loop runs, 0 outside a loop" },
  getCurrentLoopReference: { sig: "getCurrentLoopReference(name, scope?)", effect: "the current item's value for a reference column" },
  getLoopItems: { sig: "getLoopItems(scope?)", effect: "every iteration of the current loop, in order" },
  getLoopAnswer: { sig: "getLoopAnswer(ref, itemCode, scope?)", effect: "another iteration's answer to a question" },
  getElement: { sig: "getElement(id)", effect: "a plain copy of any element by its stable id" },
  getQuestion: { sig: "getQuestion(ref)", effect: "a plain copy of a question (id / code / variable)" },
  getOption: { sig: "getOption(id)", effect: "a plain copy of an option" },
  getRow: { sig: "getRow(id)", effect: "a plain copy of a grid row" },
  getColumn: { sig: "getColumn(id)", effect: "a plain copy of a grid column" },
  getGroup: { sig: "getGroup(id)", effect: "a plain copy of a group" },
};

/**
 * A CUSTOM COMPONENT'S API (`customJs`; `legacyScripts.ts` wrapComponentScript is the implementation): its element
 * and its answer. The code gate's component flavour allows these roots only.
 */
export const COMPONENT_API: Record<string, { sig: string; effect: string }> = {
  el: { sig: "el", effect: "the component's element (the Component HTML template, rendered)" },
  api: { sig: "api", effect: "the component's answer: getValue / setValue / onChange" },
  "api.getValue": { sig: "api.getValue()", effect: "the component's answer (its own last setValue until the survey confirms it)" },
  "api.setValue": { sig: "api.setValue(value)", effect: "REQUEST the answer — checked by the survey; resolves { ok, reason }" },
  "api.onChange": { sig: "api.onChange(fn)", effect: "fn(value) whenever the answer changes" },
  "api.question": { sig: "api.question", effect: "{ id, code } of this question" },
  "api.props": { sig: "api.props", effect: "the kit's property values for this question; {} when the component is not from a kit" },
};

/* ------------------------------------------------------------ the variants and their settings */

/**
 * The settings an action may set on a question of a variant (S2b item 2): the keys the variant declares in the
 * registry (`defaults.settings`), the keys its capabilities imply, its family's own presentation keys, and the
 * universal ones. Keys another action owns (hidden → update_question hidden, defaultValue → set_default_value,
 * expression → create_calculation, the stimulus → set_question_media, a design → the methods actions) are not
 * settings here.
 */
const OWNED_ELSEWHERE = new Set(["hidden", "readOnly", "defaultValue", "expression", "designRef", "versionBalance", "adaptive", "mediaUrl", "mediaItems", "mediaDisplay", "imageUrl", "interviewVideo", "videos", "accessibility", "mapCenter", "swipeDirections", "scalePointLabels"]);
const UNIVERSAL_SETTINGS = ["validationPosition"];
const CAPABILITY_SETTINGS: Record<string, string[]> = {
  layout_columns: ["columnsLayout"],
  min_max_selections: ["minSelections", "maxSelections"],
  numeric_bounds: ["minValue", "maxValue", "step"],
  sum: ["sumTarget", "sumUnit"],
  search: ["optionSearch"],
  other_specify: ["otherSpecifyOptional"],
  speech_input: ["speechInput", "speechLang"],
  geo_settings: ["geoMode", "mapZoom", "allowGeolocation", "radiusMinM", "radiusMaxM", "radiusDefaultM"],
};
/** settings that belong to ONE type and are not in its starting values (December 2026: the tree test, the dial, the Q-sort, open card sorts, first-click and timed stimulus) */
const VARIANT_SETTINGS: Record<string, string[]> = {
  "experimental.tree_test": ["treeGiveUp"],
  "media.video_timeline": ["dialStepSeconds", "sliderLeftLabel", "sliderRightLabel"],
  "dragdrop.buckets": ["bucketExact", "bucketMode", "bucketFull", "bucketMax", "bucketMin", "allowEmptyBuckets"],
  "card.sortable": ["sortMode"],
  "hotspot.click": ["clickTarget"],
  "hotspot.draw": ["imageFrom"], "image.annotation": ["imageFrom"],
};
const FAMILY_SETTINGS: Record<string, string[]> = {
  text: ["placeholder"],
  numeric: ["decimalPlaces", "numberSign", "placeholder"],
  swipe: ["swipeButtons", "swipeResponse", "cardImagePosition", "cardAspect", "cardSize"],
  card: ["cardImagePosition", "cardAspect", "cardSize", "cardAlign"],
  carousel: ["cardImagePosition", "cardAspect"],
  datetime: ["minDate", "maxDate", "dateFormat", "minYear", "maxYear"],
  upload: ["minFiles", "maxTotalMb", "maxFiles", "maxSizeMb", "accept"],
  media: ["playerControls", "allowFullscreen", "allowVolume", "allowComment", "commentPrompt", "requireComplete"],
  hotspot: ["multiRegion", "maxSelections"],
  image: ["maxSelections"],
  conversational: ["chatDelayMs"],
  gamified: ["showFeedback", "pointsPerCorrect"],
  maxdiff: ["showItemLabels"],
  conjoint: ["showItemLabels"],
  content: ["mediaLayout"],
  /* S4c (RA-08): an experiment's arm claimed exactly — update_question settings {"armBalance":{"exact":true}} */
  experimental: ["armBalance"],
};
/** bounds the schema field itself does not state */
export const SETTING_BOUNDS: Record<string, [number, number]> = {
  timeLimitSeconds: [1, 3600], columnsLayout: [1, 4], minSelections: [0, 1000], maxSelections: [0, 1000], step: [0, 1_000_000],
  maxFiles: [1, 50], minFiles: [0, 50], maxSizeMb: [1, 500], maxTotalMb: [1, 2000], minRepeats: [0, 200], maxRepeats: [1, 200],
  pointsPerCorrect: [0, 1000], chatDelayMs: [0, 10_000], decimalPlaces: [0, 10], mapZoom: [1, 20], penWidth: [1, 40],
  maxRetakes: [0, 20], minAnswerSeconds: [0, 3600], maxAnswerSeconds: [1, 3600], radiusMinM: [0, 1_000_000], radiusMaxM: [0, 1_000_000], radiusDefaultM: [0, 1_000_000],
};

export interface SettingSpec { key: string; type: string; limits?: string }

/** a schema field described in a few words: its type and the limits it states */
function describeField(key: string): SettingSpec | null {
  let f = questionSettingField(key) as unknown as { _def: Record<string, unknown> } | undefined;
  if (!f) return null;
  for (let i = 0; i < 6 && f && (f._def.innerType || (f._def.typeName === "ZodEffects" && f._def.schema)); i++) f = (f._def.innerType ?? f._def.schema) as typeof f;
  const def = f!._def as { typeName?: string; values?: unknown; checks?: { kind: string; value?: number }[]; options?: { _def: { typeName?: string; values?: unknown } }[]; type?: { _def: { typeName?: string; values?: unknown } } };
  const tn = String(def.typeName ?? "").replace(/^Zod/, "").toLowerCase();
  const b = SETTING_BOUNDS[key];
  if (tn === "number") {
    const min = def.checks?.find((c) => c.kind === "min")?.value, max = def.checks?.find((c) => c.kind === "max")?.value;
    const int = def.checks?.some((c) => c.kind === "int");
    const lo = b ? b[0] : min, hi = b ? b[1] : max;
    return { key, type: int ? "integer" : "number", ...(lo !== undefined || hi !== undefined ? { limits: `${lo ?? "…"}–${hi ?? "…"}` } : {}) };
  }
  if (tn === "enum") return { key, type: "enum", limits: (def.values as string[]).join("|") };
  if (tn === "array") {
    const inner = def.type?._def;
    return { key, type: "list", ...(inner?.typeName === "ZodEnum" ? { limits: (inner.values as string[]).join("|") } : {}) };
  }
  if (tn === "union") return { key, type: "value", limits: (def.options ?? []).map((o) => (o._def.typeName === "ZodEnum" ? (o._def.values as string[]).join("|") : String(o._def.typeName ?? "").replace(/^Zod/, "").toLowerCase())).join(" or ") };
  return { key, type: tn || "value" };
}

/** the settings an action may set on a question of this variant (none for an unknown variant: universal only) */
export function settableSettings(variantId: string | null | undefined, baseType?: string): string[] {
  const v = variantId ? variantRegistry.get(variantId) : undefined;
  const keys = new Set<string>();
  /* "I don't know" (dontKnow.ts) belongs to the BASE type — open text, long text, a number — whatever the variant, or none */
  const base = baseType ?? (v as { baseType?: string } | undefined)?.baseType;
  if (base && DONT_KNOW_TYPES.has(base)) { keys.add("dontKnow"); keys.add("dontKnowLabel"); }
  if (v) {
    for (const k of Object.keys((v.defaults as { settings?: Record<string, unknown> } | undefined)?.settings ?? {})) keys.add(k);
    for (const c of v.capabilities) for (const k of CAPABILITY_SETTINGS[c] ?? []) keys.add(k);
    for (const k of FAMILY_SETTINGS[v.family] ?? []) keys.add(k);
    for (const k of VARIANT_SETTINGS[v.id] ?? []) keys.add(k);
  }
  for (const k of UNIVERSAL_SETTINGS) keys.add(k);
  return [...keys].filter((k) => !OWNED_ELSEWHERE.has(k) && questionSettingField(k));
}

/**
 * ONE SETTING, CHECKED (the gate's rule for update_question / create_question settings): the key must be settable on
 * this variant, the value must fit the schema's own field and the registry's bounds. Returns the reason, or null.
 */
/**
 * SETTINGS JUDGED HERE ALONE (like auto-next): what may answer or leave a question by itself, and how a choice
 * exercise pages its tasks. They are one paragraph in the flow guide, not a key on every line of the variant
 * catalogue (which is sent with every build).
 */
export const OFF_CATALOGUE_SETTINGS: ReadonlySet<string> = new Set(["autoNext", "consent", "singleOption", "taskPaging", "taskAutoNext"]);
const TASK_BASES = new Set(["conjoint_task", "maxdiff_task"]);

export function settingProblem(variantId: string | null | undefined, key: string, value: unknown, baseType?: string): string | null {
  if (key === "consent") return typeof value === "boolean" ? null : "consent must be true or false";
  if (key === "singleOption") return value === "skip" || value === "select" || value === "ask" ? null : "singleOption must be skip, select or ask";
  if (key === "taskPaging" || key === "taskAutoNext") {
    const base = baseType ?? (variantId ? variantRegistry.get(variantId)?.baseType : undefined);
    if (!base || !TASK_BASES.has(base)) return `has no ${key} — only a choice exercise (MaxDiff, conjoint) shows tasks`;
    if (key === "taskPaging") return value === "one" || value === "all" ? null : "taskPaging must be one or all";
    return typeof value === "boolean" ? null : "taskAutoNext must be true or false";
  }
  /* auto-next (autoNext.ts): on any question that takes ONE answer — kept out of the per-variant catalogue (it is one line in the flow guide) */
  if (key === "autoNext") {
    const base = baseType ?? (variantId ? variantRegistry.get(variantId)?.baseType : undefined);
    if (!base || !autoNextKind({ type: base, variant: variantId ?? undefined, settings: {} } as never)) return "has no auto-next — only a question that takes one answer (single choice, a single-choice grid) moves the page on";
    return typeof value === "boolean" ? null : "autoNext must be true or false";
  }
  const allowed = settableSettings(variantId, baseType);
  if (!allowed.includes(key)) return `has no setting ${key} an action can set — its settings are ${allowed.join(", ")}`;
  const v = variantId ? variantRegistry.get(variantId) : undefined;
  const declared = (v?.defaults as { settings?: Record<string, unknown> } | undefined)?.settings?.[key];
  if (typeof declared === "number" && typeof value !== "number") return `${key} must be a number`;
  if (typeof declared === "boolean" && typeof value !== "boolean") return `${key} must be true or false`;
  const b = SETTING_BOUNDS[key];
  if (b && typeof value === "number" && (value < b[0] || value > b[1])) return `${key} must be between ${b[0]} and ${b[1]}`;
  const field = questionSettingField(key);
  if (field && !field.safeParse(value).success) {
    const d = describeField(key);
    return `${JSON.stringify(value)} is not a valid ${key}${d ? ` (${d.type}${d.limits ? ` ${d.limits}` : ""})` : ""}`;
  }
  return null;
}

export interface VariantEntry { id: string; family: string; baseType: string; name: string; purpose: string; settings: SettingSpec[] }

const firstSentence = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); const m = t.match(/^(.{20,140}?[.!?])(?:\s|$)/); return (m ? m[1] : t.slice(0, 140)).replace(/\.$/, ""); };

/** every registered variant: id, base type, one-line purpose and the settings an action may set (type, limits) */
export function variantCatalogue(): VariantEntry[] {
  return variantRegistry.all().map((v: QuestionVariantDef) => ({
    id: v.id, family: v.family, baseType: v.baseType, name: v.name, purpose: firstSentence(v.description),
    settings: settableSettings(v.id).map((k) => describeField(k) ?? { key: k, type: "value" }),
  }));
}

/* ------------------------------------------------------------ the answer to "how is this done here?" */

export interface RouteAnswer {
  /** "native" = a native feature does it; "cannot" = a script cannot, and this is the native route */
  kind: "native" | "cannot";
  id: string;
  /** the sentence to show / append */
  route: string;
  actions: string[];
}

/**
 * THE NATIVE ROUTE FOR A NEED — deterministic: a sentence (a request, or a script refusal's text) → what does it
 * natively. A "cannot" route wins over a feature (a refusal that says "a script cannot press Next" gets the press
 * route, not "timers"). null when nothing matches.
 */
export function nativeRouteFor(need: string): RouteAnswer | null {
  const text = String(need ?? "").slice(0, 2000);
  if (!text.trim()) return null;
  const r = NATIVE_ROUTES.find((x) => x.need.test(text));
  if (r) return { kind: "cannot", id: r.id, route: `A script cannot ${r.cannot}. ${r.route.charAt(0).toUpperCase()}${r.route.slice(1)}.`, actions: r.actions };
  const f = NATIVE_FEATURES.find((x) => x.need.test(text));
  if (f) return { kind: "native", id: f.id, route: `${f.name} is native: ${featureSummary(f)}.`, actions: f.actions };
  return null;
}

const featureSummary = (f: NativeFeature) => f.summary.replace("%KINDS%", validationKinds().join(", "));

/* ------------------------------------------------------------ the renderings the guides carry */

/** the compact layer-2 text: native first, the sandbox's api, events and limits, and the routes for what it cannot */
export function capabilityGuideText(): string {
  const lines: string[] = [];
  lines.push("NATIVE FIRST — these need no script:");
  for (const f of NATIVE_FEATURES) lines.push(`- ${f.name}: ${featureSummary(f)}`);
  lines.push(`SCRIPT SANDBOX (behaviour scripts, rs.*): ${Object.entries(SANDBOX_API).map(([k, v]) => `rs.${k}${v.write ? " (write request)" : ""}`).join(", ")}.`);
  lines.push(`Events: ${Object.entries(SANDBOX_EVENTS).map(([k, v]) => `"${k}" ${v}`).join("; ")}.`);
  lines.push(`Limits: ${SANDBOX_LIMITS.join("; ")}.`);
  lines.push("A SCRIPT CANNOT — and the native route:");
  for (const r of NATIVE_ROUTES) lines.push(`- ${r.cannot} → ${r.route}`);
  return lines.join("\n");
}

/** the variant catalogue as guide text: one line per variant — id (base) purpose [settings] — optionally only some families */
export function variantCatalogueText(opts: { families?: readonly string[]; max?: number } = {}): string {
  const fam = opts.families?.length ? new Set(opts.families) : null;
  const rows = variantCatalogue().filter((v) => !fam || fam.has(v.family));
  const out = rows.slice(0, opts.max ?? rows.length).map((v) => `${v.id} (${v.baseType}) ${v.purpose}${v.settings.length ? ` [${v.settings.map((s) => `${s.key}:${s.type}${s.limits ? ` ${s.limits}` : ""}`).join("; ")}]` : ""}`);
  return out.join("\n");
}

