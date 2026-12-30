import { fixedAlternativeOfRow, fixedOtherKey, isFixedOtherKey } from "./conjointFixed.js";
import { maxdiffTaskOptOut } from "./maxdiffOptOut.js";
import { uiText } from "./localization.js";
import type { Question, ValidationRule, SurveyDefinition } from "@rescript/schema";
import { resolveVariant } from "@rescript/schema";
import { verificationOf, verificationTask, gradeVerification } from "./verification.js";
import type { EvalContext } from "./evaluate.js";
import { evaluateCondition, conditionFires } from "./evaluate.js";
import { effectiveQuestion } from "./carryforward.js";
import { answerKey, lookupAnswer } from "./state.js";
import { fieldIsRequired } from "./formFields.js";
import { selectedOtherCodes, otherTextFor, checkOtherText, isOtherRow, rowOtherCode, rowHasAnswer } from "./otherSpecify.js";
import { flattenVariables } from "./flatten.js";
import { evaluateExpression } from "./calc.js";
import { validateFieldValue, rangeEndKey } from "./fields.js";
import { createScriptCtx, runScript, type ScriptRunResult } from "./scripts.js";
import { resolvePiping } from "./piping.js";
import { geoAnswered, geoProblems } from "./geo.js";
import { acbcDone, isAcbcAnswer } from "./acbc.js";
import { conjointMethodOf, dualKey, DUAL_SUFFIX, isDualKey } from "./conjointSuite.js";
import { shapeHasAxis } from "./questionShape.js";
import { videoCompleted, interviewAnswered, interviewProblems, requiresAudioAnswer } from "./interview.js";
import { isEmptyAnswer } from "./answers.js";
import { highlightMarksOf, highlightNoneLabelOf, highlightNotesOf } from "./textHighlight.js";
import { sortModeOf, sortProblems } from "./cardSort.js";
import { treeResult, treeGiveUpLabelOf } from "./treeTest.js";
import { journeyProblems } from "./journeyMap.js";
import { protoResult, protoGiveUpLabelOf, siteProblems } from "./prototypeTest.js";
import { withoutDialSamples, isDialQuestion } from "./dialRating.js";
import { dontKnowEnabled, dontKnowKey } from "./dontKnow.js";
import { escapeHtml, sanitizeHtml } from "./html.js";
import { validationBounds } from "./scale.js";
import { checkPhone, checkPostal, checkUrl, isValidEmail, phoneCountryFor } from "./formats.js";
import { formatDuration, parseLocalDateTime } from "./dateFormat.js";
import { uploadAccept, uploadTypeAllowed } from "./uploadTypes.js";
import { bucketProblems, hasBucketRules } from "./bucketRules.js";
import { unfinishedClips } from "./videos.js";
import { designRowsFor } from "./designVersion.js";
import { isCascading, cascadeProblems, CASCADE_PARENT_SUFFIX } from "./cascade.js";
import { ladderAnswerValid } from "./priceLadder.js";

/**
 * Whether a failed check stops the respondent.
 *
 * Everything the engine raises is an "error" unless a rule asks to be a
 * "warning": the page still submits, the message is still shown. That
 * distinction lives here rather than in the runtime so the preview, the
 * inspector and the live interview cannot disagree about what blocks.
 */
export type ValidationSeverity = "error" | "warning";

export interface ValidationError {
  questionId: string;
  columnId?: string;
  rowCode?: string;
  message: string;
  /** absent means "error" — every caller that predates severity still blocks */
  severity?: ValidationSeverity;
  /**
   * WHICH ITERATION failed, when the question sits inside a loop (§28).
   *
   * Until this existed the iteration was identifiable only by which page the
   * error happened to appear on — fine for a respondent looking at that page,
   * useless everywhere else: a test-mode report, a data-quality review or a
   * scripted check saw ten identical "Rating must be 1-5" errors with nothing
   * to say which brand each belonged to. Absent for a question outside any
   * loop, so nothing that predates it changes.
   */
  loop?: { loopId: string; loopVar: string; itemCode: string; itemLabel: string; index: number };
  /**
   * `message` is markup and is to be rendered as such.
   *
   * Absent — which is every error this engine has ever produced and every one
   * it produces from its own default wording — means plain text. A renderer
   * that does not know about this field keeps escaping everything, which is
   * the safe direction for a field to be ignored in.
   */
  html?: boolean;
}

/**
 * A message on its way to becoming a `ValidationError`, carrying whether it
 * is markup.
 *
 * A bare string is plain text, so every `push("…")` in this file — and there
 * are around sixty of them, all engine-authored English — keeps its meaning
 * without being touched. Only an author's own message can arrive as markup,
 * and only when they asked for that.
 */
export type ValidationMessage = string | { text: string; html: true };

const messageText = (m: ValidationMessage): string => (typeof m === "string" ? m : m.text);
const messageIsHtml = (m: ValidationMessage): boolean => typeof m !== "string" && m.html;

/**
 * `<row label>: <message>` — the shape a per-row or per-cell failure takes.
 *
 * The label is a plain string (its tags are stripped by the caller), so when
 * the message is markup the label has to be escaped before the two are joined
 * — otherwise a perfectly ordinary row called "Under £10 <br> per week", or
 * just one with an ampersand in it, would be interpreted rather than shown.
 */
function prefixed(label: string, m: ValidationMessage): ValidationMessage {
  return messageIsHtml(m)
    ? { text: `${escapeHtml(label)}: ${messageText(m)}`, html: true }
    : `${label}: ${messageText(m)}`;
}

/** The checks that actually stop the page. */
export function blockingErrors(errors: ValidationError[]): ValidationError[] {
  return errors.filter((e) => (e.severity ?? "error") === "error");
}

/** The checks that are worth saying but must not stop anyone. */
export function warnings(errors: ValidationError[]): ValidationError[] {
  return errors.filter((e) => e.severity === "warning");
}

/*
 * Whitespace is not an answer. A respondent who types a space into a required
 * open end has told us nothing, and every research platform treats that as
 * blank — so `required` must reject it rather than accept a string that will
 * arrive in the data file as " ". Trimming here rather than at each call site
 * covers scalars, array members and grid cells at once, since every emptiness
 * question in this file comes through this one function.
 */
const isEmpty = isEmptyAnswer;

function ruleError(rule: ValidationRule, fallback: string): ValidationMessage {
  if (rule.message === undefined) return fallback;
  /*
   * The engine's own fallback is always plain text; only what the author
   * wrote can be markup, and only when the rule says so. Sniffing the string
   * for a `<` instead would reinterpret every message written before the
   * rich editor existed — "Please enter a value < 100" would lose everything
   * from the `<` onwards, silently, in field.
   */
  return rule.messageFormat === "html" ? { text: rule.message, html: true } : rule.message;
}

/**
 * True when this question is built from a set of items (options, rows or
 * columns) and the pipeline has left it with none of them — so there is
 * nothing on screen for the respondent to choose.
 *
 * Deliberately compares the EFFECTIVE view against the AUTHORED question: a
 * question that never had items (open text, numeric, date, upload) returns
 * false and keeps its ordinary requiredness. Only a question that had items
 * and lost them all — an empty mask, a carry-forward from an unanswered
 * source, a List Fill that allocated nothing — is treated as unanswerable.
 */
function hasNoAnswerableItems(q: Question, ctx: EvalContext): boolean {
  /*
   * Only a list this question's SHAPE reads can make it unanswerable. An open
   * end still carrying the options it had before its type was changed is not
   * a question whose choices ran out — it is a question with no choices, and
   * measuring it against them excused it from `required`, so a mandatory
   * open end could be left blank. The shape decides; the array length does
   * not (see `questionShape.ts`).
   */
  const reads = (axis: "options" | "rows" | "columns") =>
    shapeHasAxis(q, axis) ? q[axis].length : 0;
  const authoredItems = reads("options") + reads("rows");
  if (authoredItems === 0) return false;
  const view = effectiveQuestion(q, ctx);
  // A grid needs both axes; a flat list needs only its options.
  if (reads("rows") > 0 && view.rows.length === 0) return true;
  if (reads("options") > 0 && view.options.length === 0) return true;
  if (reads("columns") > 0 && view.columns.length === 0) return true;
  return false;
}

/** An ISO date, or the name of something in scope that holds one. */
function dateBound(raw: unknown, ctx: EvalContext, opts: { endOfDay?: boolean } = {}): number | null {
  if (raw == null || raw === "") return null;
  let text: unknown = raw;
  let t = asDate(raw);
  if (t == null) {
    const flat = flattenVariables(ctx.def, ctx.state);
    text = flat[String(raw)];
    if (text == null) return null;
    t = asDate(text);
  }
  /*
   * An upper bound written as a bare day ("on or before 2026-12-31") covers
   * that whole day: a Date & Time answer at 10:00 on the 31st is inside it.
   * A date-only answer is midnight, so it compares exactly as it always did.
   */
  if (t != null && opts.endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(String(text).trim())) return t + 86_399_999;
  return t;
}

/*
 * A zone-less "YYYY-MM-DDTHH:MM" (the Date & Time picker, a calendar slot) is
 * the respondent's wall clock. `Date.parse` reads it as LOCAL time but a
 * date-only bound as UTC midnight, so the same answer passed or failed a
 * bound depending on the server's zone. Both are read as naive UTC now (QT-12).
 */
function asDate(value: unknown): number | null {
  const local = parseLocalDateTime(value);
  if (local) return local.ms;
  const t = Date.parse(String(value));
  return Number.isNaN(t) ? null : t;
}

/** A bound for a message: the date, and the time when it has one. */
function boundText(ms: number): string {
  const iso = new Date(ms).toISOString();
  return iso.slice(11, 16) === "00:00" ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

/** The Duration variant stores seconds; its messages speak hours and minutes. */
function isDurationQuestion(q: Pick<Question, "variant"> | undefined | null): boolean {
  return !!q && resolveVariant(q.variant ?? undefined)?.id === "numeric.duration";
}
function numberText(q: Question | undefined | null, n: unknown): string {
  return isDurationQuestion(q) ? formatDuration(n, q!.settings.durationParts) : String(n);
}

/*
 * The loose phone check moved to `formats.ts` as `looksLikeAnyPhone`, beside
 * the per-country ones it is now the fallback for. Its reasoning is unchanged
 * and is written out there: anything narrower, applied to everybody, rejects
 * a legitimate foreign number, which is worse than accepting a bad one. What
 * is new is that a question may say which country it means.
 */

/**
 * How many things this answer selects, or null when the answer is not a
 * selection at all (a grid's record, a geo pin). A bare code counts as one:
 * it is one selection stored without its array, which is exactly the shape
 * that used to slip past the selection rules unchecked.
 */
function selectionCount(value: unknown): number | null {
  if (Array.isArray(value)) return value.length;
  if (value == null || value === "") return 0;
  if (typeof value === "object") return null;
  return 1;
}

/**
 * One item's validation rules against one value.
 *
 * Exported because count conditions ask the same question of a single grid
 * row or column cell ("how many rows hold an answer that fails their own
 * validation?"). Two implementations of "does this rule accept this value"
 * would drift, and the one that drifted would be the one nobody was looking
 * at.
 */
export function checkScalarRules(
  rules: ValidationRule[],
  value: unknown,
  ctx: EvalContext,
  /*
   * Takes a `ValidationMessage` rather than a string so an author's markup
   * survives the trip out through the per-row and per-cell callers, which
   * wrap it in a label. A caller that only cares whether something failed
   * (see `countCondition.ts`) ignores the argument entirely, as before.
   */
  push: (msg: ValidationMessage, severity: ValidationSeverity) => void,
): void {
  for (const rule of rules) {
    if (rule.when && !evaluateCondition(rule.when, ctx)) continue;
    const sev: ValidationSeverity = rule.severity ?? "error";
    const fail = (m: ValidationMessage) => push(m, sev);
    switch (rule.kind) {
      case "required":
        if (isEmpty(value)) fail(ruleError(rule, "This question is required."));
        break;
      case "min_value":
        if (!isEmpty(value) && Number(value) < Number(rule.value))
          fail(ruleError(rule, `Value must be at least ${numberText(ctx.question, rule.value)}.`));
        break;
      case "max_value":
        if (!isEmpty(value) && Number(value) > Number(rule.value))
          fail(ruleError(rule, `Value must be at most ${numberText(ctx.question, rule.value)}.`));
        break;
      case "min_length":
        if (!isEmpty(value) && String(value).length < Number(rule.value))
          fail(ruleError(rule, `Please enter at least ${rule.value} characters.`));
        break;
      case "max_length":
        if (!isEmpty(value) && String(value).length > Number(rule.value))
          fail(ruleError(rule, `Please enter at most ${rule.value} characters.`));
        break;
      /*
       * `selectionCount` rather than `Array.isArray(value) &&`. The guard was
       * a silent skip: a multi-select whose answer arrived as a bare code
       * rather than a one-element array — which happens on a resumed session,
       * on a question whose type was changed, and on any posted save — passed
       * a "select at least 2" rule without being looked at. Counting instead
       * of type-testing means an answer that is present is always measured.
       */
      case "min_selections": {
        const n = selectionCount(value);
        if (n != null && n < Number(rule.value) && !isEmpty(value))
          fail(ruleError(rule, `Select at least ${rule.value}.`));
        break;
      }
      case "max_selections": {
        const n = selectionCount(value);
        if (n != null && n > Number(rule.value))
          fail(ruleError(rule, `Select at most ${rule.value}.`));
        break;
      }
      case "pattern":
        /*
         * AN UNPARSEABLE PATTERN IS AN AUTHORING ERROR, NOT A PASS.
         *
         * This used to be `catch { /* ignore * / }`, so a regex with a stray
         * bracket made the question accept literally anything, silently, for
         * the life of the survey. The review reported the symptom ("the regex
         * validation is not working properly") without being able to see the
         * cause. It is reported to the author by the lint now, and here the
         * rule fails closed with a message rather than passing everything.
         */
        try {
          if (!isEmpty(value) && !new RegExp(String(rule.value)).test(String(value)))
            fail(ruleError(rule, "Invalid format."));
        } catch {
          if (!isEmpty(value)) fail(ruleError(rule, "This answer cannot be checked — the question's pattern is not valid."));
        }
        break;
      case "email":
        if (!isEmpty(value) && !isValidEmail(String(value)))
          fail(ruleError(rule, "Please enter a valid email address."));
        break;
      /*
       * `ctx.question` carries the question these rules belong to, so a
       * phone or postal check can read its country. It is optional: a rule
       * checked outside a question (a grid cell's own rules, a count
       * condition) falls back to the loose, region-agnostic check that has
       * always been the platform's only one.
       */
      case "phone": {
        if (isEmpty(value)) break;
        const problem = checkPhone(String(value), phoneCountryFor(ctx.question?.settings.phoneCountry, String(value)));
        if (problem) fail(ruleError(rule, problem));
        break;
      }
      case "url": {
        if (isEmpty(value)) break;
        const problem = checkUrl(String(value));
        if (problem) fail(ruleError(rule, problem));
        break;
      }
      case "zip": {
        if (isEmpty(value)) break;
        const problem = checkPostal(String(value), ctx.question?.settings.postalCountry);
        if (problem) fail(ruleError(rule, problem));
        break;
      }
      case "us_state":
        if (!isEmpty(value) && !isUsState(String(value))) fail(ruleError(rule, "Please enter a US state (name or two-letter abbreviation)."));
        break;
      case "date_format": {
        if (isEmpty(value)) break;
        const fmt = typeof rule.value === "string" && rule.value.trim() ? rule.value.trim().toUpperCase() : "MM/DD/YYYY";
        if (!matchesDateFormat(String(value).trim(), fmt)) fail(ruleError(rule, `Please enter a date as ${fmt}.`));
        break;
      }
      case "number_only":
        if (!isEmpty(value) && !/^[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(String(value).trim().replace(/(?<=\d)[ ,](?=\d{3}\b)/g, ""))) fail(ruleError(rule, "Please enter a number."));
        break;
      case "text_only":
        if (!isEmpty(value) && !/^[\p{L}\p{M}\s.,'’\-]+$/u.test(String(value))) fail(ruleError(rule, "Please use letters only — no numbers or symbols."));
        break;
      case "length_range": {
        if (isEmpty(value)) break;
        const r = (rule.value ?? {}) as { min?: unknown; max?: unknown };
        const n = String(value).length, lo = Number(r.min), hi = Number(r.max);
        if ((Number.isFinite(lo) && n < lo) || (Number.isFinite(hi) && n > hi))
          fail(ruleError(rule, Number.isFinite(lo) && Number.isFinite(hi) ? `Please enter between ${lo} and ${hi} characters.` : Number.isFinite(lo) ? `Please enter at least ${lo} characters.` : `Please enter at most ${hi} characters.`));
        break;
      }
      case "date_min": {
        const bound = dateBound(rule.value, ctx);
        const got = isEmpty(value) ? null : asDate(value);
        if (bound != null && got != null && got < bound)
          fail(ruleError(rule, `Please choose a date on or after ${boundText(bound)}.`));
        break;
      }
      case "date_max": {
        const bound = dateBound(rule.value, ctx, { endOfDay: true });
        const got = isEmpty(value) ? null : asDate(value);
        if (bound != null && got != null && got > bound)
          fail(ruleError(rule, `Please choose a date on or before ${boundText(dateBound(rule.value, ctx)!)}.`));
        break;
      }
      case "integer":
        if (!isEmpty(value) && !Number.isInteger(Number(value)))
          fail(ruleError(rule, "Please enter a whole number."));
        break;
      case "custom_expression": {
        const flat = flattenVariables(ctx.def, ctx.state);
        try {
          const ok = evaluateExpression(String(rule.value), {
            resolver: (n) => (n === "value" ? value : flat[n]),
            names: () => Object.keys(flat),
          });
          if (!ok) fail(ruleError(rule, "Invalid answer."));
        } catch { /* invalid expression — skip */ }
        break;
      }
      case "custom_script": {
        /*
         * The rule names a script in `def.scripts`; the script decides. It
         * reads the answer under test as `value` and reports by calling
         * `ctx.error(...)` — the same call an on_validate script makes, so a
         * programmer writes one kind of validation script, not two.
         *
         * Until this existed the kind was accepted by the schema, asserted in
         * a unit test, and fell through `default: break` — so the rule always
         * passed. That is why it is implemented here rather than lint-warned.
         */
        const ref = String(rule.value ?? "");
        const script = ctx.def.scripts.find((s) => s.id === ref || s.name === ref);
        // a disabled script is off everywhere — the browser too (D1)
        if (!script || script.enabled === false) break;
        /*
         * THE SERVER NEVER RUNS AUTHOR CODE (audit 2026-10-30 D1). The save
         * replay passes `scripts: "skip"`: the rule is recorded and graded
         * client-only there; it ran in the browser before the page was left.
         * `runScript` is `new Function` in the host realm — on the server it
         * reached `process`, and an endless loop hung the save route.
         */
        if (ctx.scripts === "skip") {
          ctx.skippedScripts?.push({ questionId: ctx.question?.id, script: ref, value, severity: sev, failMessage: ruleError(rule, "This answer could not be checked.") });
          break;
        }
        const run: ScriptRunResult = { logs: [], errors: [] };
        const sctx = createScriptCtx(ctx.def, ctx.state, ctx.loop ?? null, run);
        const outcome = runScript(script.code, { ...sctx, value } as never, run);
        // refused by the code gate (S0b D3): it did not run, and a script nobody can run must not hold the respondent
        if (outcome.refused) break;
        for (const e of run.errors) fail(e.message);
        if (outcome.failed) fail(ruleError(rule, "This answer could not be checked."));
        break;
      }
      case "condition": {
        /*
         * The Universal Logic Engine's Condition tree, evaluated as the
         * check itself (condition TRUE => fails), not a gate — `rule.when`
         * above already covers "only run this rule when X." Reuses the
         * exact evaluator every other feature's condition tree goes
         * through, so cross-question, matrix-cell (via a source's
         * rowCode/columnId), COUNT-based, and loop-scoped checks all work
         * here for free — nothing new to evaluate.
         */
        // a trigger: an EMPTY check (the builder emptied) is unset, not "always invalid"
        if (conditionFires(rule.check, ctx)) fail(ruleError(rule, "Invalid answer."));
        break;
      }
      default:
        break;
    }
  }
}

/** Validate the answer of one question against all its rules. */
export function validateQuestion(
  def: SurveyDefinition,
  q: Question,
  value: unknown,
  outerCtx: EvalContext,
): ValidationError[] {
  const errors: ValidationError[] = [];
  /*
   * Every rule checked below belongs to THIS question, so the question
   * travels with the context. A format rule needs it: a Phone check reads
   * `settings.phoneCountry` and a ZIP check reads `settings.postalCountry`,
   * and neither could see them from a bare rule. Nothing else reads it, and a
   * caller that evaluates a rule outside a question still gets `undefined`
   * and the region-agnostic fallback.
   */
  const ctx: EvalContext = { ...outerCtx, question: q };
  /*
   * A rule's message is a plain string until it reaches a respondent — piped
   * here, once, the same way question text already is (`resolvePiping`), so
   * "You selected {{Q2.count}} brands" resolves for every rule kind, not
   * just kind:"condition". A message with no `{{` is returned unchanged, so
   * this is a no-op for the vast majority of existing, un-piped messages.
   */
  /*
   * The iteration this check is running in, attached to every error the
   * question raises. Taken from `ctx.loop` — the innermost enclosing
   * iteration, which is the one the question is actually being asked in —
   * rather than from anything the rule itself has to declare, so every rule
   * kind gets it for free and none of them had to change.
   */
  const iteration: ValidationError["loop"] | undefined = ctx.loop
    ? {
        loopId: ctx.loop.loopId ?? "",
        loopVar: ctx.loop.loopVar,
        itemCode: ctx.loop.code,
        itemLabel: ctx.loop.label,
        index: ctx.loop.index,
      }
    : undefined;
  /*
   * THE ONE PLACE A MESSAGE BECOMES AN ERROR.
   *
   * Piping first, then sanitising, and the order is the whole safety
   * argument. `resolvePiping` escapes every respondent-derived value it
   * substitutes, so a respondent who types `<script>` into Q1 and is quoted
   * back in a message arrives here as harmless text. Sanitising afterwards
   * then covers what the AUTHOR wrote — a different threat, and the only one
   * left once piping has handled the first.
   *
   * Doing it here rather than in the renderer means a message is safe
   * wherever it is read: the live runtime, the Studio canvas, a test-mode
   * report, an export. The renderer sanitises again on the way to the DOM,
   * which is not redundancy for its own sake — it is the rule that nothing
   * reaches `dangerouslySetInnerHTML` without passing a sanitiser on the
   * same side of the wire as the DOM it is going into.
   */
  const push = (message: ValidationMessage, extra?: Partial<ValidationError>) => {
    const piped = resolvePiping(messageText(message), ctx);
    const html = messageIsHtml(message);
    errors.push({
      questionId: q.id,
      message: html ? sanitizeHtml(piped) : piped,
      ...(html ? { html: true } : {}),
      ...(iteration ? { loop: iteration } : {}),
      ...extra,
    });
  };

  /*
   * A VERIFICATION QUESTION (verification.ts) set to hold the page: it must be answered, and answered right — that
   * is the whole of what it is for. One set to "flag" never stops anyone here; its result is read elsewhere.
   */
  {
    const vo = verificationOf(q), task = vo && ctx.state ? verificationTask(q, ctx.state.seed) : null;
    if (vo?.onFail === "block" && task) {
      if (isEmpty(value)) { push(task.kind === "count" ? "Please type the number to continue." : "Please type the word to continue."); return errors; }
      if (!gradeVerification(task, value)) { push(task.kind === "count" ? "That is not the number of shapes in the picture. Please look again." : "That does not match the word in the picture. Please try again."); return errors; }
    }
  }

  /*
   * "I DON'T KNOW" (dontKnow.ts). Chosen with no answer, it IS the answer: required is met, and the value checks
   * (minimum, maximum, integer, decimals, length, format) have nothing to check. Chosen WITH an answer — which no
   * engine writer produces, so only a crafted submission or an old client — is refused: the two are exclusive.
   * Off (or not offered on this type), the stored key is ignored and the question validates as it always did.
   */
  if (dontKnowEnabled(q) && ctx.state) {
    const dk = (ctx.state.answers as Record<string, unknown>)[dontKnowKey(q.id, ctx.loop ?? null)] === true;
    if (dk && isEmpty(value)) return errors;
    if (dk) push(uiText(ctx.ui, "dont_know_conflict"));
  }

  /*
   * Implicit required — but never on a question the respondent cannot answer.
   *
   * A mask, a carry-forward or a List Fill that resolves to nothing leaves an
   * option-bearing question on the page with an empty list. Requiring an
   * answer there is an unanswerable blocking page: the respondent is told to
   * answer, and has nothing to answer with. The three masking cases (§M156-158
   * — empty source, zero rows, zero columns) all land here, so the guard is on
   * the *effective* item collection rather than on any one mask field.
   *
   * `hasNoAnswerableItems` is false for types that legitimately have no items
   * (open text, numeric, date), so requiredness on those is untouched.
   */
  /* a Text Highlighter decides for itself what an answer is (marks, or "nothing stands out") and says how to give one — further down */
  if (q.required && q.type !== "text_highlight" && q.type !== "tree_test" && q.type !== "journey_map" && q.type !== "prototype_test" && q.type !== "site_task" && isEmpty(value) && !hasNoAnswerableItems(q, ctx)) {
    push(uiText(ctx.ui, "required"));
  }

  /*
   * ANCHORED MAXDIFF: the follow-up is part of the answer (§17).
   *
   * A set the respondent chose best and worst in, but skipped the anchor on,
   * looks complete — `isEmpty` recurses into the object and finds two values.
   * The anchor would then be missing for that task and the utility scale
   * would be identified by however many respondents happened to answer it,
   * with nothing on screen to say so.
   *
   * Only for a task the respondent actually engaged with: nagging about the
   * anchor on a set they have not touched would put the follow-up before the
   * question it follows. And only for anchored designs, which are new — no
   * existing survey's validation changes.
   */
  if (q.type === "maxdiff_task" && !isEmpty(value) && typeof value === "object") {
    const design = def.designs?.find((d) => d.id === q.settings.designRef);
    if ((design?.config as { anchored?: boolean } | undefined)?.anchored) {
      const tasks = value as Record<string, { best?: unknown; worst?: unknown; anchor?: unknown }>;
      const missing = Object.entries(tasks)
        .filter(([, t]) => t && typeof t === "object" && (t.best != null || t.worst != null) && isEmpty(t.anchor))
        .map(([taskId]) => taskId);
      if (missing.length) {
        push(
          missing.length === 1
            ? `Please also answer the follow-up question for set ${missing[0]}.`
            : `Please also answer the follow-up question for sets ${missing.join(", ")}.`,
        );
      }
    }
  }

  /*
   * Other (specify): selecting it is not an answer until the respondent says
   * what "other" is. Enforced here in the engine, so the runtime, the preview
   * and the inspector agree, and so every renderer that shows a box gets it
   * without its own check.
   *
   * PER BOX. This used to be `chosen.some(...)` against one shared text: tick
   * three "Other" options, fill in one, and the other two passed validation
   * with nothing in them — which is the same shared-value bug that let one
   * box's text appear in another, seen from the validator's side.
   */
  if (!q.settings.otherSpecifyOptional && !isEmpty(value) && Array.isArray(q.options)) {
    const unfilled = selectedOtherCodes(q, value)
      .filter((code) => !otherTextFor(ctx.state, q, code, ctx.loop).trim());
    if (unfilled.length) push(uiText(ctx.ui, "other_required"));
  }
  /*
   * AND WHAT WAS TYPED INTO IT. Emptiness was the only thing ever checked
   * here; a box asking which other brand could come back holding a phone
   * number. A question that names no format still accepts anything, so this
   * cannot start rejecting answers in a survey already in field.
   */
  if (q.settings.otherSpecifyFormat && !isEmpty(value) && Array.isArray(q.options)) {
    for (const code of selectedOtherCodes(q, value)) {
      const text = otherTextFor(ctx.state, q, code, ctx.loop);
      const problem = checkOtherText(q.settings.otherSpecifyFormat, text);
      if (problem) {
        const label = (q.options.find((o) => String(o.code) === code)?.label ?? "").replace(/<[^>]*>/g, "").trim();
        push(label ? `${label}: ${problem}` : problem);
      }
    }
  }

  /*
   * A GRID ROW'S "OTHER, PLEASE SPECIFY" (07-10 review) — the pair rule, see
   * `otherRows`. Rows the respondent was shown only: a masked row cannot ask.
   */
  if ((q.rows ?? []).some(isOtherRow)) {
    const cells = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
    for (const row of effectiveQuestion(q, ctx).rows.filter(isOtherRow)) {
      const rc = String(row.code);
      const text = otherTextFor(ctx.state, q, rowOtherCode(rc), ctx.loop).trim();
      const answered = rowHasAnswer(cells[rc]);
      const label = row.label.replace(/<[^>]*>/g, "").trim();
      if (answered && !text && !q.settings.otherSpecifyOptional) {
        push(`${label}: ${uiText(ctx.ui, "other_required")}`, { rowCode: rc });
      } else if (text && !answered) {
        // a required grid already asks for every row it is owed, this one included
        if (q.required && (q.type.startsWith("matrix") || q.settings.rowSum)) continue;
        push(uiText(ctx.ui, "row_required", { row: label }), { rowCode: rc });
      } else if (text && q.settings.otherSpecifyFormat) {
        const problem = checkOtherText(q.settings.otherSpecifyFormat, text);
        if (problem) push(`${label}: ${problem}`, { rowCode: rc });
      }
    }
  }

  /*
   * IS IT A NUMBER AT ALL (audit 2026-10-16, QT-03). Every bound below
   * compares `Number(value)`, and NaN compares false with everything, so
   * "abc" sailed past min/max; "1e2" parsed as 100. The browser's number
   * field rarely lets either through, but a posted or resumed payload can,
   * and the server replay now checks what the browser checked. A numeric
   * answer is a plain decimal: optional sign, digits, optional fraction —
   * no exponent, no hex, no whitespace inside.
   */
  if (!isEmpty(value) && (q.type === "numeric" || q.type === "slider" || q.type === "nps")) {
    const text = typeof value === "number" ? String(value) : String(value).trim();
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(text)) {
      push(uiText(ctx.ui, "not_a_number"));
      return errors; // the bounds below would only repeat the complaint against NaN
    }
  }
  // bounds from settings
  if (!isEmpty(value) && (q.type === "numeric" || q.type === "slider" || q.type === "nps")) {
    /*
     * Through `validationBounds` rather than straight off the settings, so
     * the numbers checked here are the numbers the respondent was shown. A
     * rating variant declares the range its scale may take; a question whose
     * stored settings fall outside it (authored before the bound existed, or
     * edited through the API) is validated against the range that was
     * actually drawn, not against the impossible one it holds.
     */
    const bounds = validationBounds(q);
    // a Duration's bounds are seconds, and are said as "1 h 30 min" (QT-12)
    if (bounds.min != null && Number(value) < bounds.min)
      push(uiText(ctx.ui, "min_value", { min: numberText(q, bounds.min) }));
    if (bounds.max != null && Number(value) > bounds.max)
      push(uiText(ctx.ui, "max_value", { max: numberText(q, bounds.max) }));
    /*
     * FORMAT AND SIGN (October 2026 review: "decimal/whole-number settings,
     * positive/negative number options"). Whole numbers are the `integer`
     * rule, checked with the other rules; what is checked here is what the
     * rule could not say. Counted on the number as typed, so "2.50" with two
     * places allowed passes and "2.505" does not.
     */
    if (q.type === "numeric") {
      const places = q.settings.decimalPlaces;
      if (places != null) {
        const frac = /\.(\d+)$/.exec(String(value).trim())?.[1] ?? "";
        if (frac.length > places)
          push(places === 0 ? uiText(ctx.ui, "whole_number") : uiText(ctx.ui, "decimal_places", { n: places }));
      }
      const n = Number(value);
      if (q.settings.numberSign === "positive" && Number.isFinite(n) && n < 0)
        push(uiText(ctx.ui, "number_positive"));
      if (q.settings.numberSign === "negative" && Number.isFinite(n) && n > 0)
        push(uiText(ctx.ui, "number_negative"));
    }
  }
  /*
   * DATE BOUNDS FROM SETTINGS.
   *
   * `minDate` / `maxDate` / `disabledWeekdays` were enforced only by the date
   * picker, so going Back, resuming a session or posting a crafted save wrote
   * an out-of-range date that every later calculation then trusted. The
   * renderer still narrows what is easy to pick; this is what makes it true.
   */
  /*
   * (This tested `q.type === "datetime"` too — a type that never existed. A
   * date and a time together is the `datetime.datetime` VARIANT of `date`
   * (QT-12), so it is checked here as the date it is, and must be one whole
   * "YYYY-MM-DDTHH:MM": a date with no time, or a time with no date, is half
   * an answer to "when?".)
   */
  if (!isEmpty(value) && q.type === "date") {
    if (resolveVariant(q.variant)?.id === "datetime.datetime" && !parseLocalDateTime(value)) {
      push(uiText(ctx.ui, "datetime_invalid", undefined, "Please enter a date and a time."));
      return errors;
    }
    const got = asDate(value);
    const lo = dateBound(q.settings.minDate, ctx);
    const hi = dateBound(q.settings.maxDate, ctx, { endOfDay: true });
    if (got != null && lo != null && got < lo)
      push(uiText(ctx.ui, "date_min", { date: boundText(lo) }));
    if (got != null && hi != null && got > hi)
      push(uiText(ctx.ui, "date_max", { date: boundText(dateBound(q.settings.maxDate, ctx)!) }));
    const blocked = q.settings.disabledWeekdays;
    if (got != null && blocked?.length && blocked.includes(new Date(got).getUTCDay()))
      push(uiText(ctx.ui, "date_weekday"));
  }

  if (Array.isArray(value)) {
    /* a dial trace on a video is not a number of selections (dialRating.ts) */
    const picked = q.type === "media_timeline" ? withoutDialSamples(value).length : value.length;
    if (q.settings.minSelections != null && picked < q.settings.minSelections && !isEmpty(value) && !isDialQuestion(q))
      push(uiText(ctx.ui, "min_selections", { n: q.settings.minSelections }));
    if (q.settings.maxSelections != null && picked > q.settings.maxSelections)
      push(uiText(ctx.ui, "max_selections", { n: q.settings.maxSelections }));
    /*
     * EXCLUSIVITY, CHECKED WHERE IT CANNOT BE BYPASSED.
     *
     * It lived entirely in the renderer's `toggleMultiValue` — grep for
     * `exclusive` in this file before this commit and there were no matches.
     * That was survivable only while every renderer remembered to call it,
     * and one did not: Image Multi-Select pushed and filtered by hand, so an
     * exclusive option could be held alongside others (the review reported
     * exactly that). A value that arrives from a resumed session, a Back
     * button or a posted save was never re-checked at all.
     *
     * So the rule is stated once, here, where every path meets.
     */
    if (value.length > 1 && Array.isArray(q.options)) {
      const excl = q.options.filter((o) => o.flags?.includes("exclusive")).map((o) => String(o.code));
      const chosen = value.map((v) => String(v));
      const hit = excl.find((c) => chosen.includes(c));
      if (hit) {
        const label = (q.options.find((o) => String(o.code) === hit)?.label ?? "").replace(/<[^>]*>/g, "").trim();
        push(uiText(ctx.ui, "exclusive_option", { label }, `“${label}” cannot be selected together with other answers.`));
      }
    }
  }

  // a from–to pair (numeric range, dual slider, date range): the order has to hold,
  // compared as the fields' type — dates as dates, times as times (see `rangeEndKey`)
  const isRange = q.settings.rangePair || resolveVariant(q.variant)?.id === "datetime.date_range";
  if (isRange && value && typeof value === "object" && !Array.isArray(value)) {
    const v = value as Record<string, unknown>;
    const rows = q.rows ?? [];
    const codes = rows.map((r) => String(r.code));
    const lo = v[codes[0] ?? "from"], hi = v[codes[1] ?? "to"];
    if (!isEmpty(lo) && !isEmpty(hi)) {
      const t = rows[0]?.fieldType ?? (q.type === "numeric_list" ? "number" : undefined);
      const a = rangeEndKey(t, lo), b = rangeEndKey(rows[1]?.fieldType ?? t, hi);
      if (a != null && b != null && typeof a === typeof b && a > b) push(uiText(ctx.ui, "range_order"));
    }
  }

  // repeating group: how many entries, and each entry's required fields
  if (q.type === "repeating_group") {
    const entries = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
    const filled = entries.filter((e) => e && Object.values(e).some((x) => !isEmpty(x)));
    const min = q.settings.minRepeats ?? (q.required ? 1 : 0);
    if (filled.length < min) push(`Please add at least ${min} ${min === 1 ? "entry" : "entries"}.`);
    if (q.settings.maxRepeats != null && filled.length > q.settings.maxRepeats)
      push(`Please keep to at most ${q.settings.maxRepeats} entries.`);
    /*
     * EVERY FIELD OF EVERY ENTRY, CHECKED THE WAY THE SAME FIELD WOULD BE
     * CHECKED ANYWHERE ELSE.
     *
     * This loop used to test `r.required` and nothing else, so a Repeating /
     * Nested Form ignored both the field's TYPE and its own validation rules:
     * "I applied Short Text validation to the Name field and Email validation
     * to the Email field. However, even when I enter an invalid value in the
     * Name field (for example, numbers instead of a name) and enter an
     * invalid or incomplete email address, the form still allows submission
     * without showing any validation error."
     *
     * It now runs exactly what the form-style lists run a few blocks down —
     * `validateFieldValue` for the declared field type, then
     * `checkScalarRules` for the author's rules — so a rule means the same
     * thing in a repeating form as it does in a flat one, and any rule kind
     * added later works here without being taught to.
     */
    const rgView = effectiveQuestion(q, ctx);
    filled.forEach((e, i) => {
      for (const r of rgView.rows ?? []) {
        const rc = String(r.code);
        const v = e[rc];
        const label = `Entry ${i + 1}: ${r.label.replace(/<[^>]*>/g, "")}`;
        if (r.required && isEmpty(v)) {
          push(`${label} is required.`, { rowCode: rc });
          continue;
        }
        if (!isEmpty(v)) {
          const typeErr = validateFieldValue(r.fieldType ?? "text", v, q.settings);
          if (typeErr) push(`${label}: ${typeErr}`, { rowCode: rc });
        }
        checkScalarRules(r.validation ?? [], v, ctx, (m, sev) =>
          push(prefixed(label, m), { rowCode: rc, severity: sev }),
        );
      }
    });
  }

  /*
   * DESIGN TASKS — one answer per task of the design. `required` means every
   * task answered: a chosen alternative (CBC), a best AND a worst (MaxDiff),
   * or a menu decision (MBC — a non-empty set of items, or the explicit
   * "nothing"). Menu tasks also honour the design's min/max selections.
   */
  /*
   * CBC (conjoint audit 2026-10-17): a stored choice must be an alternative
   * of THAT task in the respondent's own design version — required or not.
   * The answer names the design alternative (`alt`), so a value that is not
   * one (a forged or stale payload, an alternative of another version) would
   * be exported and analysed as a choice of a concept that was never shown.
   */
  if (q.type === "conjoint_task" && value && typeof value === "object" && !Array.isArray(value)) {
    const design = def.designs.find((d) => d.id === q.settings.designRef);
    const allRows = (design?.file?.rows ?? []) as Record<string, unknown>[];
    if (design?.kind !== "menu" && design?.kind !== "cva" && allRows.length && allRows.every((r) => r.alt != null)) {
      const mine = designRowsFor(q, allRows, ctx.state.seed, ctx.state.calculated);
      /* F4 2026-10-22: a dual-response design stores "would you buy it?" beside the choice, under <task>_buy */
      const dual = (design?.config as { dualResponseNone?: boolean } | undefined)?.dualResponseNone === true;
      const bad = Object.entries(value as Record<string, unknown>).filter(([t, v]) =>
        v != null && v !== "" && !(dual && isDualKey(t)) && !isFixedOtherKey(t) && !mine.some((r) => String(r.task) === t && String(r.alt) === String(v)));
      if (bad.length) push(`Task ${bad[0][0]}: that choice is not one of the options shown.`);
      /* 2026-11-10: a fixed alternative with "specify" is not an answer until the respondent says what it is */
      for (const [t, v] of Object.entries(value as Record<string, unknown>)) {
        if (v == null || v === "" || isFixedOtherKey(t) || (dual && isDualKey(t))) continue;
        const row = mine.find((r) => String(r.task) === t && String(r.alt) === String(v));
        const fx = row ? fixedAlternativeOfRow(design?.config, row) : null;
        if (fx?.specify && !String((value as Record<string, unknown>)[fixedOtherKey(t)] ?? "").trim()) { push(`Task ${t}: please say what “${fx.label}” is.`); break; }
      }
      if (dual) {
        const badBuy = Object.entries(value as Record<string, unknown>).filter(([t, v]) => isDualKey(t) && v != null && v !== "" && v !== "yes" && v !== "no");
        if (badBuy.length) push(`Task ${badBuy[0][0].slice(0, -DUAL_SUFFIX.length)}: please answer whether you would buy it with yes or no.`);
      }
    }
    /* F4 2026-10-22: a rating-based (CVA) answer is a number on the design's scale, for a task of this version */
    if (design?.kind === "cva" && allRows.length) {
      const info = conjointMethodOf(def, q);
      const lo = info?.cva?.min ?? 0, hi = info?.cva?.max ?? 10;
      const mine = new Set(designRowsFor(q, allRows, ctx.state.seed, ctx.state.calculated).map((r) => String(r.task)));
      const bad = Object.entries(value as Record<string, unknown>).filter(([t, v]) => v != null && v !== "" && (!mine.has(t) || !Number.isFinite(Number(v)) || Number(v) < lo || Number(v) > hi));
      if (bad.length) push(`Task ${bad[0][0]}: please give a rating from ${lo} to ${hi}.`);
    }
    /* F4 2026-10-22: a menu with exclusive sections — at most one item of each section per task */
    if (design?.kind === "menu" && allRows.some((r) => r.group)) {
      const mine = designRowsFor(q, allRows, ctx.state.seed, ctx.state.calculated);
      for (const [t, v] of Object.entries(value as Record<string, unknown>)) {
        if (!Array.isArray(v)) continue;
        const picked = mine.filter((r) => String(r.task) === t && r.group && v.map(String).includes(String(r.item)));
        const byGroup = new Map<string, number>();
        for (const r of picked) byGroup.set(String(r.group), (byGroup.get(String(r.group)) ?? 0) + 1);
        const over = [...byGroup.entries()].find(([, n]) => n > 1);
        if (over) { push(`Task ${t}: choose at most one item from “${over[0]}”.`); break; }
      }
    }
  }
  if (q.type === "conjoint_task" && q.required && !hasNoAnswerableItems(q, ctx)) {
    const design = def.designs.find((d) => d.id === q.settings.designRef);
    const rows = (design?.file?.rows ?? []) as Record<string, unknown>[];
    if (rows.length) {
      const tasks = [...new Set(rows.map((r) => String(r.task)))];
      const vals = (value ?? {}) as Record<string, unknown>;
      // a menu with a required base: an empty tick-list is "just the base", a decision; without one it is no decision
      const requiredOn = (t: string) => rows.filter((r) => String(r.task) === t && Number(r.required) === 1).length;
      const dual = design?.kind === "conjoint" && (design?.config as { dualResponseNone?: boolean } | undefined)?.dualResponseNone === true;
      const missing = tasks.filter((t) => {
        const v = vals[t];
        if (design?.kind === "menu") return !Array.isArray(v) || (v.length === 0 && requiredOn(t) === 0);
        /* F4 2026-10-22: a dual-response task is answered when the choice AND the buy question are */
        if (dual) return v == null || v === "" || (vals[dualKey(t)] !== "yes" && vals[dualKey(t)] !== "no");
        return v == null || v === "";
      });
      if (missing.length && !isEmpty(value)) {
        const onlyBuy = dual && missing.every((t) => vals[t] != null && vals[t] !== "");
        push(onlyBuy ? `Please say whether you would buy the option you chose${missing.length === 1 ? ` in task ${missing[0]}` : " in every task"}.` : `Please answer ${missing.length === 1 ? `task ${missing[0]}` : `every task (${missing.length} left)`}.`);
      }
      if (design?.kind === "menu") {
        const cfg = (design.config ?? {}) as { minSelections?: number; maxSelections?: number };
        for (const t of tasks) {
          const v = vals[t];
          if (!Array.isArray(v) || v.includes("none")) continue;
          // the limits count the whole bundle, required items included — the same count the renderer shows
          const picked = v.filter((x) => x !== "none").length + requiredOn(t);
          if (cfg.minSelections && picked < cfg.minSelections) push(`Task ${t}: please pick at least ${cfg.minSelections} item${cfg.minSelections === 1 ? "" : "s"}.`);
          if (cfg.maxSelections && picked > cfg.maxSelections) push(`Task ${t}: please pick at most ${cfg.maxSelections} item${cfg.maxSelections === 1 ? "" : "s"}.`);
        }
      }
    }
  }

  /*
   * MaxDiff: `required` means every task of the respondent's design VERSION
   * has a best and a worst, they are different items, and both are items of
   * that task's set. The version is derived from the seed exactly as the
   * renderer derives the rows it shows (designVersion.ts), so a respondent is
   * only held to the tasks they actually saw. Before this, the block above
   * covered CBC only and a required MaxDiff accepted best == worst, untouched
   * tasks and codes outside the set (METHOD-01).
   */
  /*
   * MD-P1: the same-item check now applies to ANY answered MaxDiff, not only
   * a required one — an optional question that stores best == worst is just
   * as unanalysable. `required` adds completeness and the set check. A
   * best-only design (config.responseMode) needs only a best per task, and a
   * practice task (rows with practice = 1) is named as such.
   */
  if (q.type === "maxdiff_task" && (q.required || !isEmpty(value)) && !hasNoAnswerableItems(q, ctx)) {
    const design = def.designs.find((d) => d.id === q.settings.designRef);
    const allRows = (design?.file?.rows ?? []) as Record<string, unknown>[];
    const rows = allRows.length ? designRowsFor(q, allRows, ctx.state.seed, ctx.state.calculated) : [];
    if (rows.length) {
      const bestOnly = (design?.config as { responseMode?: string } | undefined)?.responseMode === "best_only";
      const practice = new Set(rows.filter((r) => Number(r.practice) === 1).map((r) => String(r.task)));
      const name = (t: string) => (practice.has(t) ? "the practice task" : `task ${t}`);
      const Name = (t: string) => (practice.has(t) ? "The practice task" : `Task ${t}`);
      const tasks = [...new Set(rows.map((r) => String(r.task)))];
      const vals = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
      const taskOf = (t: string) => (vals[t] && typeof vals[t] === "object" ? (vals[t] as { best?: unknown; worst?: unknown }) : {});
      const itemsOf = (t: string) => new Set(rows.filter((r) => String(r.task) === t).map((r) => String(r.item_index)));
      /* 2026-11-10: a set answered with one of the design's opt-outs (None of these / No preference / I cannot choose) is answered */
      const optedOut = (t: string) => maxdiffTaskOptOut(design?.config, vals[t]) !== null;
      const missing = q.required
        ? tasks.filter((t) => { if (optedOut(t)) return false; const bw = taskOf(t); return isEmpty(bw.best) || (!bestOnly && isEmpty(bw.worst)); })
        : [];
      const same = tasks.filter((t) => { const bw = taskOf(t); return !isEmpty(bw.best) && !isEmpty(bw.worst) && String(bw.best) === String(bw.worst); });
      /* a code outside the set can only come from a tampered or stale answer: checked when required, as before */
      const outside = !q.required ? [] : tasks.filter((t) => {
        const bw = taskOf(t), items = itemsOf(t);
        return (!isEmpty(bw.best) && !items.has(String(bw.best))) || (!isEmpty(bw.worst) && !items.has(String(bw.worst)));
      });
      const what = bestOnly ? "a best" : "a best and a worst";
      // nothing at all is the generic required message above; a partial answer names what is left
      if (missing.length && !isEmpty(value)) push(missing.length === 1 ? `Please choose ${what} for ${name(missing[0])}.` : `Please choose ${what} for every task.`);
      if (same.length) push(same.length === 1 ? `${Name(same[0])}: best and worst cannot be the same item.` : "Best and worst cannot be the same item.");
      if (outside.length) push(outside.length === 1 ? `${Name(outside[0])}: please choose items from this task.` : "Please choose items from each task.");
    }
  }

  // ACBC: required means the whole exercise — BYO, screens, tournament — is complete
  if (q.type === "acbc_task" && q.required && !isEmpty(value) && !acbcDone(value) && !hasNoAnswerableItems(q, ctx)) {
    const stage = isAcbcAnswer(value) ? value.stage : "byo";
    push(stage === "byo" ? "Please build your preferred product first."
      : stage === "screen" ? "Please say for each alternative whether it could work for you."
      : stage === "rule" ? "Please answer the question about your preferences."
      : "Please finish choosing between the alternatives.");
  }

  // geo: "answered" depends on the mode (geo.ts); then radius bounds and coordinate sanity
  if (q.type === "geo") {
    if (q.required && !geoAnswered(q, value) && !hasNoAnswerableItems(q, ctx)) {
      if (isEmpty(value)) { /* the generic required message above already fired */ }
      else push(q.settings.geoMode === "address" ? "Please enter or choose an address." : "Please place the pin on the map.");
    }
    for (const m of geoProblems(q, value)) push(m);
  }

  /*
   * VIDEO INTERVIEW. Three gates, each with its own sentence, because
   * "please answer this question" tells a respondent staring at a locked
   * microphone nothing at all. The `required` flag is not consulted for the
   * watch gate: a question configured to require complete playback requires
   * it whether or not an answer was compulsory, since the point of the type
   * is that the question was heard before it was answered.
   */
  if (q.type === "video_interview") {
    if (!videoCompleted(q, value)) {
      push("Please watch the whole clip before answering.");
    } else if (q.required && requiresAudioAnswer(q) && !interviewAnswered(q, value)) {
      push("Please record your answer.");
    }
    for (const m of interviewProblems(q, value)) push(m);
  }

  /*
   * UPLOADS: type, then count, then size (October 2026 review: "The validation
   * should check: File Type → File Count → File Size → Required Response").
   * The type rule is `uploadAccept` — the same one the respondent's picker
   * refuses with — so a file of the wrong kind cannot arrive by any route.
   */
  if (q.type === "upload" && !isEmpty(value)) {
    const files = (Array.isArray(value) ? value : [value]) as { size?: number; name?: string; type?: string }[];
    const acc = uploadAccept(q);
    if (acc && files.some((f) => !uploadTypeAllowed(acc, f ?? {})))
      push(uiText(ctx.ui, "upload_type", { wanted: acc.wanted }));
    const max = q.settings.maxFiles ?? 1;
    if (files.length > max) push(max === 1 ? uiText(ctx.ui, "upload_max_file") : uiText(ctx.ui, "upload_max_files", { n: max }));
    const min = q.settings.minFiles;
    if (min != null && min > 1 && files.length < min) push(uiText(ctx.ui, "upload_min_files", { n: min }));
    const cap = q.settings.maxSizeMb;
    if (cap != null && files.some((f) => (f?.size ?? 0) > cap * 1024 * 1024))
      push(uiText(ctx.ui, "upload_size", { mb: cap }));
    const total = q.settings.maxTotalMb;
    if (total != null && files.reduce((a, f) => a + (f?.size ?? 0), 0) > total * 1024 * 1024)
      push(uiText(ctx.ui, "upload_total", { mb: total }));
  }

  // media timeline / annotation: the count rules are the min/max selections
  if ((q.type === "media_timeline" || q.type === "annotation") && !isEmpty(value)) {
    const n = q.type === "media_timeline"
      ? (Array.isArray(value) ? withoutDialSamples(value).length : 0)
      : (((value as { pins?: unknown[] }).pins?.length ?? 0) + ((value as { strokes?: unknown[] }).strokes?.length ?? 0));
    if (q.settings.minSelections != null && n < q.settings.minSelections && !isDialQuestion(q))
      push(`Please add at least ${q.settings.minSelections}.`);
    if (q.settings.maxSelections != null && n > q.settings.maxSelections)
      push(`Please add at most ${q.settings.maxSelections}.`);
  }

  /*
   * TEXT HIGHLIGHTER (textHighlight.ts). The answer counts as given when something is marked or "nothing stands
   * out" was chosen — an object with a hash and no marks is not an answer, whatever `isEmpty` makes of it. The
   * count rules are the min / max selections; a comment is asked for per mark when the question says so.
   */
  if (q.type === "text_highlight") {
    const { marks, answered } = highlightMarksOf(q, value);
    const none = !!(value && typeof value === "object" && (value as { none?: unknown }).none === true) && marks.length === 0;
    if (q.required && !answered) push(highlightNoneLabelOf(q) ? `Please highlight at least one part of the text, or choose “${highlightNoneLabelOf(q)}”.` : "Please highlight at least one part of the text.");
    if (answered && !none) {
      if (q.settings.minSelections != null && marks.length < q.settings.minSelections) push(`Please highlight at least ${q.settings.minSelections} parts of the text.`);
      if (q.settings.maxSelections != null && marks.length > q.settings.maxSelections) push(`Please highlight at most ${q.settings.maxSelections} parts of the text.`);
      if (highlightNotesOf(q) === "required" && marks.some((m) => !m.note)) push("Please add a comment to each part you highlighted.");
    }
  }

  /* the P3 tasks (journeyMap.ts, prototypeTest.ts): each says in its own words what is still missing */
  if (q.type === "journey_map") for (const m of journeyProblems(q, value, ctx.ui)) push(m);
  if (q.type === "prototype_test" && q.required && !protoResult(q, value).answered) push(protoGiveUpLabelOf(q) ? uiText(ctx.ui, "proto_required_or", { giveUp: protoGiveUpLabelOf(q) }) : uiText(ctx.ui, "proto_required"));
  if (q.type === "site_task") for (const m of siteProblems(q, value, ctx.ui)) push(m);
  /* a TREE TEST is answered by choosing a place in the tree, or by giving up (treeTest.ts) */
  if (q.type === "tree_test" && q.required && !treeResult(q, value).answered) push(treeGiveUpLabelOf(q) ? uiText(ctx.ui, "tree_required_or", { giveUp: treeGiveUpLabelOf(q) }) : uiText(ctx.ui, "tree_required"));

  /* an open or hybrid card sort: every pile the respondent made has a name, and every card sits in a pile that exists (cardSort.ts) */
  if (q.type === "matrix_single" && sortModeOf(q) !== "closed") for (const m of sortProblems(q, value)) push(m);

  // allocation sum
  if (q.type === "allocation" && q.settings.sumTarget != null && !isEmpty(value)) {
    const total = Object.values((value as Record<string, unknown>) ?? {}).reduce(
      (a: number, b) => a + (Number(b) || 0),
      0,
    );
    if (total !== q.settings.sumTarget)
      push(uiText(ctx.ui, "sum_target", { target: `${q.settings.sumTarget}${q.settings.sumUnit ?? ""}`, total }));
  }

  // sum_* rules for allocation-like values
  for (const rule of q.validation) {
    if (rule.when && !evaluateCondition(rule.when, ctx)) continue;
    const severity = rule.severity ?? "error";
    if (["sum_equals", "sum_max", "sum_min"].includes(rule.kind) && value && typeof value === "object" && !Array.isArray(value)) {
      const total = Object.values(value as Record<string, unknown>).reduce(
        (a: number, b) => a + (Number(b) || 0),
        0,
      );
      if (rule.kind === "sum_equals" && total !== Number(rule.value))
        push(ruleError(rule, `Total must equal ${rule.value}.`), { severity });
      if (rule.kind === "sum_max" && total > Number(rule.value))
        push(ruleError(rule, `Total must be at most ${rule.value}.`), { severity });
      if (rule.kind === "sum_min" && total < Number(rule.value))
        push(ruleError(rule, `Total must be at least ${rule.value}.`), { severity });
    }

    /*
     * COLUMN TOTALS — the counterpart of `settings.rowSum`.
     *
     * A grid that allocates down a column ("split 100 points across these
     * brands, for each of these occasions") had no rule: the engine could
     * total a row and nothing else, so the check was written by hand in a
     * custom expression or not at all. `ref` names one column; without it
     * every editable column is held to the same total.
     */
    if (rule.kind.startsWith("column_sum") && (q.type === "composite" || q.type === "custom_table")) {
      /*
       * A grid nobody has touched is not a failed total — it is an unanswered
       * optional question, and telling a respondent their empty columns do not
       * add up is the same mistake the row-sum rule already avoids.
       */
      if (isEmpty(value) && !q.required) continue;
      const view = effectiveQuestion(q, ctx);
      const cells = (value ?? {}) as Record<string, Record<string, unknown>>;
      const cols = view.columns.filter((c) => !c.readOnly && !c.expression && (!rule.ref || c.id === rule.ref));
      for (const col of cols) {
        const total = view.rows.reduce((a, r) => a + (Number(cells?.[String(r.code)]?.[col.id]) || 0), 0);
        const label = col.label.replace(/<[^>]*>/g, "");
        const target = Number(rule.value);
        if (rule.kind === "column_sum_equals" && total !== target)
          push(ruleError(rule, `“${label}” must total ${target} (currently ${total}).`), { columnId: col.id, severity });
        if (rule.kind === "column_sum_max" && total > target)
          push(ruleError(rule, `“${label}” must total at most ${target} (currently ${total}).`), { columnId: col.id, severity });
        if (rule.kind === "column_sum_min" && total < target)
          push(ruleError(rule, `“${label}” must total at least ${target} (currently ${total}).`), { columnId: col.id, severity });
      }
    }
  }

  // ---- text / numeric+slider families (variant batch) ----
  // Rich Text stores sanitized HTML in an ordinary `long_text` answer, so the
  // length rules must measure what the respondent actually wrote:
  // "<b>Hi</b>" is two characters to them, not nine. A plain long-text answer
  // holds no tags and is measured exactly as before.
  const LENGTH_KINDS = ["min_length", "max_length"];
  const richTextValue =
    q.type === "long_text" && typeof value === "string" && /<[a-z][\s\S]*>/i.test(value)
      ? htmlToText(value)
      : null;
  if (richTextValue != null) {
    checkScalarRules(
      q.validation.filter((r) => LENGTH_KINDS.includes(r.kind)),
      richTextValue, ctx, (m, sev) => push(m, { severity: sev }),
    );
  }
  // A from–to pair (Numeric Range, Dual / Range Slider) declares the
  // numeric_bounds capability, but its answer is an object, so the scalar
  // bounds check above never reaches it. Hold each side to the same bounds.
  if (q.settings.rangePair && value && typeof value === "object" && !Array.isArray(value)) {
    const v = value as Record<string, unknown>;
    for (const row of q.rows ?? []) {
      const side = v[String(row.code)];
      if (isEmpty(side)) continue;
      const label = row.label.replace(/<[^>]*>/g, "");
      if (q.settings.minValue != null && Number(side) < q.settings.minValue)
        push(`${label}: must be at least ${q.settings.minValue}.`, { rowCode: String(row.code) });
      if (q.settings.maxValue != null && Number(side) > q.settings.maxValue)
        push(`${label}: must be at most ${q.settings.maxValue}.`, { rowCode: String(row.code) });
    }
  }
  // ---- end variant batch ----

  checkScalarRules(
    q.validation.filter(
      (r) => !["sum_equals", "sum_max", "sum_min"].includes(r.kind)
        // measured above, against the text rather than the markup
        && !(richTextValue != null && LENGTH_KINDS.includes(r.kind)),
    ),
    /* a dial trace is not a number of reactions (dialRating.ts) */
    q.type === "media_timeline" && Array.isArray(value) ? withoutDialSamples(value) : value,
    ctx,
    (m, sev) => push(m, { severity: sev }),
  );

  // composite: per-column validation over visible rows
  if ((q.type === "composite" || q.type === "custom_table") && q.columns.length) {
    const view = effectiveQuestion(q, ctx);
    const cells = (value ?? {}) as Record<string, Record<string, unknown>>;
    for (const row of view.rows) {
      for (const col of view.columns) {
        const cellValue = cells?.[String(row.code)]?.[col.id];
        if (col.readOnly || col.expression) continue;
        checkScalarRules(col.validation, cellValue, ctx, (m, sev) =>
          push(prefixed(`${row.label} — ${col.label}`, m), { rowCode: String(row.code), columnId: col.id, severity: sev }),
        );
        if (col.min != null && !isEmpty(cellValue) && Number(cellValue) < col.min)
          push(`${row.label} — ${col.label}: minimum ${col.min}.`, { rowCode: String(row.code), columnId: col.id });
        if (col.max != null && !isEmpty(cellValue) && Number(cellValue) > col.max)
          push(`${row.label} — ${col.label}: maximum ${col.max}.`, { rowCode: String(row.code), columnId: col.id });
      }
    }
  }

  // form-style lists: per-field type + validation (reqs §3–5)
  if ((q.type === "text_list" || q.type === "numeric_list") && q.rows.length > 0) {
    const view = effectiveQuestion(q, ctx);
    const vals = (value ?? {}) as Record<string, unknown>;
    for (const row of view.rows) {
      const rc = String(row.code);
      const v = typeof vals === "object" && !Array.isArray(vals) ? vals[rc] : undefined;
      const label = row.label.replace(/<[^>]*>/g, "");
      if (fieldIsRequired(q, row) && isEmpty(v)) {
        push(`${label}: this field is required.`, { rowCode: rc });
        continue;
      }
      if (!isEmpty(v)) {
        const ft = row.fieldType ?? (q.type === "numeric_list" ? "number" : "text");
        /* a phone field may name its own country (`row.meta.phoneCountry`), over the question's */
        const rowCountry = typeof row.meta?.phoneCountry === "string" ? row.meta.phoneCountry : undefined;
        const typeErr = validateFieldValue(ft, v, rowCountry ? { ...q.settings, phoneCountry: rowCountry } : q.settings);
        if (typeErr) push(`${label}: ${typeErr}`, { rowCode: rc });
      }
      checkScalarRules(row.validation ?? [], v, ctx, (m, sev) =>
        push(prefixed(label, m), { rowCode: rc, severity: sev }),
      );
    }
  }

  // bucket sorts (Drag into Buckets, Image Categorization): capacity, minimum, empty buckets
  if (hasBucketRules(resolveVariant(q.variant)?.renderer)) {
    /* the buckets as the respondent saw them — masked ones are not judged */
    for (const m of bucketProblems({ ...q, options: effectiveQuestion(q, ctx).options }, value, ctx.ui)) push(m);
  }

  // matrix: required means every visible row answered
  if (q.required && q.type.startsWith("matrix")) {
    const view = effectiveQuestion(q, ctx);
    const rowsAnswered = (value ?? {}) as Record<string, unknown>;
    for (const row of view.rows) {
      // an "Other, please specify" row nobody named is not owed an answer (see `otherRows`)
      if (isOtherRow(row) && !otherTextFor(ctx.state, q, rowOtherCode(row.code), ctx.loop).trim()) continue;
      if (isEmpty(rowsAnswered[String(row.code)]))
        push(uiText(ctx.ui, "row_required", { row: row.label }), { rowCode: String(row.code) });
    }
  }

  /*
   * MATRIX: per-row rules, and the question's own scalar rules applied per
   * cell (§V092 "each rating must be 1-5", §V094 required cell, §V098).
   *
   * A matrix answer is an object keyed by row, so a rule like `min_value`
   * written at question level was handed that whole object, `Number({...})`
   * gave NaN, and the rule silently passed — while the properties panel went
   * on offering min/max for `matrix_numeric` as though it worked. Per-row
   * rules had the same fate from the other direction: the canvas wrote
   * `row.validation` for any matrix, and only `text_list`/`numeric_list` ever
   * read it back.
   *
   * Both are answered here by running the SAME `checkScalarRules` per cell
   * that every other shape already uses — no matrix-specific rule engine, so
   * a kind added anywhere works here too. Rows come from `effectiveQuestion`,
   * so a masked-away row is exempt, which is what §V099 asks for.
   */
  if (q.type.startsWith("matrix") && q.rows.length > 0) {
    const view = effectiveQuestion(q, ctx);
    const cells = (value ?? {}) as Record<string, unknown>;
    /*
     * Cell-scoped kinds only. `required` is handled per row just above, and
     * the selection-count and aggregate kinds are about the answer as a
     * whole — running those per cell would report the same failure once per
     * row.
     */
    const cellKinds = q.validation.filter((r) =>
      !["required", "min_selections", "max_selections", "sum_equals", "sum_max", "sum_min",
        "column_sum_equals", "column_sum_max", "column_sum_min",
        /* 2026-12-08: a condition rule reads its own sources, not the cell it is handed — per cell it is the same
           verdict once per row, so the respondent saw one failure three times on a three-row grid */
        "condition"].includes(r.kind));
    for (const row of view.rows) {
      const rc = String(row.code);
      const cell = cells?.[rc];
      const label = row.label.replace(/<[^>]*>/g, "");
      if (cellKinds.length && !isEmpty(cell)) {
        checkScalarRules(cellKinds, cell, ctx, (m, sev) =>
          push(prefixed(label, m), { rowCode: rc, severity: sev }),
        );
      }
      checkScalarRules(row.validation ?? [], cell, ctx, (m, sev) =>
        push(prefixed(label, m), { rowCode: rc, severity: sev }),
      );
    }
  }

  // ranking completeness when required — what "complete" means depends on the
  // ranking mode, so Rank-Top-N isn't held to "rank everything" (which no
  // respondent could ever satisfy)
  if (q.required && (q.type === "ranking" || q.type === "image_ranking") && Array.isArray(value)) {
    const view = effectiveQuestion(q, ctx);
    const mode = q.settings.rankMode ?? "all";
    const target =
      mode === "top_n"
        ? Math.min(q.settings.maxSelections ?? view.options.length, view.options.length)
        : mode === "click"
          ? Math.min(q.settings.minSelections ?? 1, view.options.length)
          : view.options.length;
    if (value.length < target) {
      push(
        mode === "top_n"
          ? `Please rank your top ${target}.`
          : mode === "click"
            ? `Please rank at least ${target} item${target === 1 ? "" : "s"}.`
            : "Please rank all items.",
      );
    }
  }

  // ---- matrix family (variant batch) ----
  /**
   * Constant-sum grid: `settings.rowSum` says every ROW of a cell question
   * allocates `settings.sumTarget` across its columns. Keyed on the setting
   * rather than on a variant id, so the rule belongs to the question, not to
   * one presentation of it.
   *
   * A row nobody has touched is only an error when the question is required
   * — otherwise a respondent who skips an optional grid would be told their
   * empty rows do not add up.
   */
  if (
    (q.type === "composite" || q.type === "custom_table") &&
    q.settings.rowSum &&
    q.settings.sumTarget != null
  ) {
    const view = effectiveQuestion(q, ctx);
    const cells = (value ?? {}) as Record<string, Record<string, unknown>>;
    const cols = view.columns.filter((c) => !c.readOnly && !c.expression);
    const target = q.settings.sumTarget;
    const unit = q.settings.sumUnit ?? "";
    /* 2026-11-13: the calculation method — rows (default, as before), columns, or both, each checked on its own */
    const axis = (q.settings as { sumAxis?: string }).sumAxis ?? "row";
    if (axis === "column" || axis === "both") {
      const colTarget = (q.settings as { columnSumTarget?: number }).columnSumTarget ?? target;
      /* an untouched optional grid is not a failed total (the same rule the rows follow) */
      if (!(isEmpty(value) && !q.required)) {
        for (const col of cols) {
          const vals = view.rows.map((r) => cells?.[String(r.code)]?.[col.id]);
          const filled = vals.filter((v) => !isEmpty(v));
          const label = col.label.replace(/<[^>]*>/g, "");
          if (!filled.length && !q.required) continue;
          const total = vals.reduce((a: number, b) => a + (Number(b) || 0), 0);
          if (total !== colTarget) push(`Column “${label}” must total ${colTarget}${unit} (currently ${total}${unit}).`, { columnId: col.id });
        }
      }
    }
    for (const row of axis === "column" ? [] : view.rows) {
      const rc = String(row.code);
      const label = row.label.replace(/<[^>]*>/g, "");
      const vals = cols.map((c) => cells?.[rc]?.[c.id]);
      const filled = vals.filter((v) => !isEmpty(v));
      const complete = cols.length > 0 && filled.length === cols.length;
      if (!complete) {
        // an unused "Other, please specify" row (no text, no numbers) is not owed a total
        const unusedOther = isOtherRow(row) && !filled.length
          && !otherTextFor(ctx.state, q, rowOtherCode(rc), ctx.loop).trim();
        if (q.required && !unusedOther) push(`Row “${label}” must total ${target}${unit}.`, { rowCode: rc });
        continue;
      }
      const total = vals.reduce((a: number, b) => a + (Number(b) || 0), 0);
      if (total !== target) push(`Row “${label}” must total ${target}${unit}.`, { rowCode: rc });
    }
  }

  // ---- media family (variant batch) ----
  /*
   * Watch-Time Tracking (media.watch_time) stores its telemetry as
   * `numeric_list` fields, one of which is `completed`. With
   * `settings.requireComplete` the survey is saying "you may not continue
   * until the clip has finished", and that has to be an engine rule: the
   * renderer could otherwise be bypassed by going Back, and the preview and
   * the inspector would disagree with the live interview about whether the
   * page is answerable. Keyed on the setting AND on a `completed` row, so no
   * ordinary numeric list is affected.
   */
  if (
    q.type === "numeric_list" &&
    q.settings.requireComplete &&
    (q.rows ?? []).some((r) => String(r.code) === "completed")
  ) {
    /* every clip (October 2026 review: Watch-Time Tracking may hold several), named when there are several */
    const left = unfinishedClips(q, value);
    const several = (q.rows ?? []).some((r) => /^completed_\d+$/.test(String(r.code)));
    for (const i of left) push(several ? uiText(ctx.ui, "watch_clip_n", { n: i + 1 }) : uiText(ctx.ui, "watch_clip"));
  }

  // ---- S5c price ladder: the answer is 0 or one of the ladder's own prices (priceLadder.ts) ----
  if (q.variant === "numeric.price_ladder" && value != null && value !== "" && !ladderAnswerValid(q, value)) push("Please answer the price questions shown.");

  // ---- AQ-08 cascading dropdown: the child must exist and belong to its parent (cascade.ts) ----
  if (isCascading(q)) {
    const posted = (ctx.state?.answers as Record<string, unknown> | undefined)?.[`${answerKey(q.id, ctx.loop ?? null)}${CASCADE_PARENT_SUFFIX}`];
    for (const m of cascadeProblems(q, value, posted)) push(m);
  }

  return errors;
}

// ---- text family (variant batch) ----
/**
 * The visible text of a formatted answer, for length measurement only:
 * block ends become spaces so "<p>a</p><p>b</p>" is not measured as "ab",
 * tags are dropped and the handful of entities a rich-text surface produces
 * are decoded back to the one character they stand for.
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}
// ---- end variant batch ----

/** Validate all visible questions on a page. */
export function validatePage(
  def: SurveyDefinition,
  questions: Question[],
  ctx: EvalContext,
): ValidationError[] {
  const errors: ValidationError[] = [];
  for (const q of questions) {
    const value = lookupAnswer(ctx.state.answers, q.id, ctx.loop);
    errors.push(...validateQuestion(def, q, value, ctx));
  }
  return errors;
}

/* ------------------------------------------------------------ open-end content types (2026-11-07) */

const US_STATES: [string, string][] = [
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"],
  ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"],
  ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"],
  ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"],
  ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"],
  ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
  ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"],
  ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"], ["PR", "Puerto Rico"], ["GU", "Guam"],
  ["VI", "U.S. Virgin Islands"], ["AS", "American Samoa"], ["MP", "Northern Mariana Islands"],
];
const STATE_KEYS = new Set(US_STATES.flatMap(([a, n]) => [a.toLowerCase(), n.toLowerCase(), n.toLowerCase().replace(/\./g, "")]));
export function isUsState(v: string): boolean {
  return STATE_KEYS.has(v.trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, ""));
}

/** does `v` read as a real date in `fmt` (tokens YYYY, MM, DD, any separator)? */
export function matchesDateFormat(v: string, fmt: string): boolean {
  const order: string[] = [];
  const re = new RegExp("^" + fmt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/YYYY|MM|DD/g, (t) => { order.push(t); return t === "YYYY" ? "(\\d{4})" : "(\\d{1,2})"; }) + "$");
  const m = re.exec(v);
  if (!m || order.length !== 3) return false;
  const get = (t: string) => Number(m[order.indexOf(t) + 1]);
  const y = get("YYYY"), mo = get("MM"), d = get("DD");
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}
