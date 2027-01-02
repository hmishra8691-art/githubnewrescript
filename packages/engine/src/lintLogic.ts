import { missingAssetsIn } from "./missingAsset.js";
import type {
  ComparisonOperator,
  Condition,
  ListOperation,
  OptionLogic,
  Question,
  SetExpr,
  SurveyDefinition,
} from "@rescript/schema";
import { questionTypeRegistry, BUILTIN_QUESTION_TYPES } from "@rescript/schema";
import { lintDynamicLogic } from "./dynamicLogic.js";
import { lintProbeQuestion } from "./probe.js";
import type { ObjectKey } from "./dependencyIndex.js";
import {
  LIST_VALUE_OPERATORS,
  OPERATORS_BY_KIND,
  TWO_VALUE_OPERATORS,
  VALUELESS_OPERATORS,
  isOptionValueRef,
  isQuestionValueRef,
  isPipedValueRef,
  effectiveResponseModel,
  isMultiValuedQuestion,
  resolveVariant,
} from "@rescript/schema";
import { conditionDepth, forEachConditionRoot, stripVacuous } from "./conditionWalk.js";
import { MAX_CONDITION_DEPTH } from "./evaluate.js";
import { LOOP_BUILTIN_REFS, getQuestionByCodeOrVar } from "./state.js";
import { validateExpression } from "./calc.js";
import { PIPE_TOKEN_RE, parsePipeBody } from "./pipingTokens.js";
import { registerBareNameResolver, lintPipingTokens } from "./piping.js";
import { describeCycle, detectLogicCycles, orderIndex, unknownCalculationNames } from "./dependencies.js";
import { MAX_LOOP_DEPTH, MAX_LOOP_PRODUCT, loopNodes, loopVariableNames, maxLoopIterations, possibleLoopItems, questionIdsInLoop } from "./loops.js";
import { listFillVariableNames } from "./listFill.js";
import { lintListFills } from "./listFillLint.js";
import { buildVariableDictionary } from "./variables.js";
import { embeddedCatalog, isNamedEmbeddedField, embeddedFieldName, coerceEmbedded } from "./embedded.js";
import { gridAxes, gridScaleOptions } from "./gridAxes.js";
import { isCategoricalGrid, normalizeGridRule } from "./gridCell.js";
import { staleFields, shapeHasAxis } from "./questionShape.js";
import { questionIntegrity } from "./questionIntegrity.js";
import { carryForwardDestinations, normalizeCarryForwardInto } from "./carryForwardInto.js";
import { honoursColumns, drawsOptionImages, honoursOrientation } from "./rendererReads.js";
import { effectiveScale } from "./scale.js";
import { EMBEDDED_MEANINGLESS } from "./smartOperators.js";
import { containsReplacementFor } from "./containsOperator.js";
import { isServerResolvedExpression } from "./aiFunctions.js";
import { DEFAULT_NUMBER_LOCALE } from "./localization.js";

/**
 * Logic configuration linting (reqs §30–31).
 *
 * Runs entirely on the definition — no responses needed — so Studio can show
 * problems while the programmer types, and a release check can refuse to
 * deploy a survey whose logic references things that no longer exist.
 */

/**
 * THE QUESTION TYPES THAT RENDER FROM A DESIGN (`settings.designRef`). One
 * list for the design-reference lint and the loop warning, so a new choice
 * task cannot be wired into one and forgotten in the other (METHOD-13: ACBC
 * was). The registry-completeness test holds it to every `tasks`-model type.
 */
export const DESIGN_TASK_TYPES = ["conjoint_task", "maxdiff_task", "acbc_task"] as const;

export interface LogicIssue {
  level: "error" | "warning";
  /** where it was found */
  questionId?: string;
  questionCode?: string;
  optionCode?: string;
  /** dotted path inside the question, e.g. "options[3].logic.eligibleWhen" */
  path: string;
  message: string;
  /**
   * The survey object this issue belongs to, as `objectStatus` keys it —
   * `question:<id>`, `flowNode:<id>`, `displayRule:<id>` … Set when the
   * issue is about something that is not a question (a flow node, a named
   * rule); an issue with a `questionId` and no key belongs to that question.
   */
  objectKey?: ObjectKey;
}

/**
 * Which operator family a question's answers belong to.
 *
 * THE RESPONSE MODEL DECIDES, not a hand-written list of base types.
 *
 * The list this replaced named `image_select` as multi-valued — which is true
 * of one of its two variants and false of the other — and had no entry at all
 * for anything added since, so every newer type fell through to "any" and was
 * offered the union of every operator family: "ranked first" on an upload,
 * "contains" on a location. `effectiveResponseModel` is the platform's one
 * answer to "what shape is this answer", it honours the variant, and it was
 * added precisely because such lists drift.
 *
 * Two models span more than one vocabulary and need the base type to tell
 * them apart — `fields` (a text list is text, a numeric list is numbers) and
 * `per_row` (a Likert grid holds codes, a numeric grid holds numbers). Those
 * are the only places the type is consulted, and each is a genuine
 * distinction rather than a missing row in a table.
 */
export function sourceKindForQuestion(q: Question | undefined): keyof typeof OPERATORS_BY_KIND {
  if (!q) return "any";
  const model = effectiveResponseModel(q);
  switch (model) {
    case "single_choice": return "choice";
    case "multiple_choice": return "list";
    case "rank_order": return "ranking";
    case "numeric": case "allocation": return "numeric";
    case "text": return q.type === "date" || q.type === "time" ? "date" : "text";
    case "fields":
      return q.type === "numeric_list" ? "numeric" : "text";
    case "per_row":
      return q.type === "matrix_multi" ? "list"
        : q.type === "matrix_numeric" ? "numeric"
        : q.type === "matrix_text" ? "text"
        : "choice";
    /*
     * An interview's comparable value is its TRANSCRIPT, so it takes the
     * text operators: "contains", "matches", "is empty". Comparing against
     * the whole record would be comparing against an object, which no
     * operator does anything useful with.
     */
    case "interview": return "text";
    /* a cell grid, a set of tasks, a place, a file, a derived value: their
       answers are not one vocabulary, so nothing is narrowed */
    default: return "any";
  }
}

/**
 * How a value choice reads in a picker (OR-04): `3: Agree`, or just `1` when
 * the code and the label are the same thing — a rating grid's `1: 1 · 2: 2 …`
 * said everything twice.
 */
export function choiceDisplayText(o: { ref: string | number; label: string | number }): string {
  const ref = String(o.ref), label = String(o.label);
  return ref === label || !label ? ref : `${ref}: ${label}`;
}

/**
 * Which operator family one composite / custom-table COLUMN's cells belong to
 * (OR-05). A composite grid has no single answer type: each column carries its
 * own `responseType`, and a rule that names the column should be offered that
 * column's operators — "ranked first" and "matches" on a numeric column are
 * how a rule that can never be true gets written.
 */
export function sourceKindForColumn(col: { responseType?: string } | undefined): keyof typeof OPERATORS_BY_KIND {
  switch (col?.responseType) {
    case "single": case "dropdown": case "checkbox": return "choice";
    case "multi": case "multi_dropdown": return "list";
    case "numeric": case "slider": return "numeric";
    case "date": return "date";
    case "text": case "longtext": return "text";
    case "rank": return "ranking";
    /* time, none, an unknown type: only the operators that mean something for any value */
    default: return "any";
  }
}

/**
 * Operators that make sense for a source question (req §7). Naming a column of
 * a composite / custom table narrows them to that column's own type; with no
 * column ("any column") the question's whole vocabulary stays on offer.
 */
export function operatorsForQuestion(q: Question | undefined, columnId?: string | null): ComparisonOperator[] {
  if (q && columnId && (q.type === "composite" || q.type === "custom_table")) {
    const col = q.columns?.find((c) => String(c.id) === String(columnId));
    if (col) {
      return [...new Set<ComparisonOperator>([...OPERATORS_BY_KIND.any, ...(OPERATORS_BY_KIND[sourceKindForColumn(col)] ?? [])])];
    }
  }
  const kind = sourceKindForQuestion(q);
  const set = new Set<ComparisonOperator>([
    ...OPERATORS_BY_KIND.any,
    ...(OPERATORS_BY_KIND[kind] ?? []),
  ]);
  // an unknown / open question type shouldn't be artificially restricted
  if (kind === "any") for (const list of Object.values(OPERATORS_BY_KIND)) list.forEach((o) => set.add(o));
  /*
   * 2026-12-09: "was it displayed" is a question about ANY question — a number, a text, a text block. The evaluator
   * has always answered it for all of them; only a choice question was offered it here, so the same rule on a
   * numeric question was a blocking error at publish. (A column of a composite, above, is not a question.)
   */
  if (q) { set.add("displayed"); set.add("notDisplayed"); }
  return [...set];
}

/**
 * Every code this question's ANSWER can hold — the vocabulary a value is
 * compared against.
 *
 * Row codes used to be in here, so "Q4 = Apple" against a grid whose rows are
 * brands passed silently while never matching anything: a row code is not an
 * answer, it addresses one. They stay out; `rowCode` is validated on its own
 * axis above. Column options stay in, because on a composite grid the cell's
 * answer really is one of them.
 */
function optionCodes(q: Question): Set<string> {
  const s = new Set<string>();
  for (const o of gridScaleOptions(q)) s.add(String(o.code));
  for (const o of q.options ?? []) s.add(String(o.code));
  for (const c of q.columns ?? []) for (const o of c.options ?? []) s.add(String(o.code));
  return s;
}

interface Ctx {
  def: SurveyDefinition;
  /** the question the logic belongs to — a stand-in when it belongs to the flow, a quota or a rule */
  q: Question;
  /** false for logic that is not on a question: there is no "comes after" to check */
  ordered?: boolean;
  order: Record<string, number>;
  /** the option-level context is available (so `{ $option }` values are legal) */
  perOption: boolean;
  push(issue: Omit<LogicIssue, "questionId" | "questionCode">): void;
}

/**
 * The questions a SET expression reads.
 *
 * A set expression is not a Condition — it is keyed on `kind`, not `type` — so
 * `lintCondition` walks straight past one without looking at it. That is how a
 * punch reading a deleted question stayed invisible: the only check anywhere
 * near it was written for the wrong shape.
 */
function lintSetExpr(
  node: unknown,
  path: string,
  ctx: Ctx,
  depth = 0,
  /*
   * R9 — WHOSE CODES ARE THESE?
   *
   * A `{ kind: "codes" }` node is a bare list of option codes, and until now
   * nothing checked that any of them still existed. A mask reading
   * `codes: [4, 5]` after a resequence shows two entirely different options;
   * the survey renders, the mask resolves, and the wrong two options appear.
   * That is precisely the failure R9 is about, and it is invisible without
   * this check.
   *
   * `owner` is the question those literals belong to, supplied by the caller
   * because the expression cannot say: a mask's literals are the masked
   * question's own codes, a punch's `mapping[].to` are the punch's question's.
   * When the caller cannot tell — a punch source combining two questions —
   * it passes nothing and the literals are not checked, because a wrong
   * warning on a correct survey is how a lint gets ignored.
   */
  owner?: { question: Question; scope: "options" | "rows" },
): void {
  if (!node || typeof node !== "object" || depth > 12) return;
  if (Array.isArray(node)) { for (const x of node) lintSetExpr(x, path, ctx, depth + 1, owner); return; }
  const n = node as Record<string, unknown>;
  if (n.kind === "ref" && typeof n.questionId === "string") {
    const src = ctx.def.questions.find((x) => x.id === n.questionId)
      ?? getQuestionByCodeOrVar(ctx.def, n.questionId);
    if (!src) {
      ctx.push({ level: "error", path, message: `Punches from “${n.questionId}”, which does not exist in this survey.` });
    } else if (!(src.options ?? []).length && !(src.rows ?? []).length
      && !src.carryForward && !(src.listLogic ?? []).length && !(src.optionPipeline ?? []).length) {
      /* a question whose list is BUILT at runtime — carry-forward, list logic,
         a list operation — legitimately stores none, and `lintStructure` makes
         the same exemption for the empty-option-list error */
      ctx.push({
        level: "warning", path,
        message: `Punches from ${src.code}, which has no codes left to read — the rule writes nothing.`,
      });
    }
  }
  if (n.kind === "codes" && owner && Array.isArray(n.codes)) {
    const items = owner.scope === "rows" ? (owner.question.rows ?? []) : (owner.question.options ?? []);
    /* a list BUILT at runtime stores no codes of its own — the same exemption
       the reference check above makes, for the same reason */
    const dynamic = !items.length
      && (owner.question.carryForward || (owner.question.listLogic ?? []).length || (owner.question.optionPipeline ?? []).length);
    if (!dynamic) {
      const have = new Set(items.map((i) => String(i.code)));
      const missing = (n.codes as (string | number)[]).map(String).filter((c) => !have.has(c));
      if (missing.length) {
        ctx.push({
          level: "error", path,
          message:
            `Reads ${owner.scope === "rows" ? "row" : "option"} code${missing.length === 1 ? "" : "s"} `
            + `${missing.join(", ")} of ${owner.question.code}, which ${missing.length === 1 ? "does" : "do"} not exist. `
            + "A code list left behind by a renumber points at whichever option now holds that code.",
        });
      }
    }
  }
  for (const v of Object.values(n)) if (v && typeof v === "object") lintSetExpr(v, path, ctx, depth + 1, owner);
}

function lintCondition(
  c: Condition | undefined | null,
  path: string,
  ctx: Ctx,
  depth = 0,
): void {
  if (!c) return;
  if (depth === 0) {
    const d = conditionDepth(c);
    if (d > MAX_CONDITION_DEPTH) {
      ctx.push({ level: "error", path, message: `This logic nests ${d} levels deep; the engine stops evaluating past ${MAX_CONDITION_DEPTH}. Flatten it, or move part into a named expression.` });
    } else if (d > 8) {
      ctx.push({ level: "warning", path, message: `This logic nests ${d} levels deep — hard to read and to check. Consider moving a part into a named expression.` });
    }
  }
  if (c.type === "group") {
    if (!c.children || c.children.length === 0) {
      /*
       * An empty list at the TOP of a logic tree is the normal starting state
       * of the builder — conditions are added first, and until then there is
       * simply no constraint. Reporting it made "1 logic note" appear the
       * moment a programmer opened the panel, which is the noise this counter
       * exists to avoid. A NESTED empty group is different: inside an OR it
       * would make the whole bracket pass, so it stays an issue.
       */
      if (depth > 0) {
        ctx.push({ level: "warning", path, message: "Empty condition group — it is ignored, so it constrains nothing. Add a condition to it or remove it." });
      }
      return;
    }
    c.children.forEach((child, i) => lintCondition(child, `${path}.${c.op}[${i}]`, ctx, depth + 1));
    return;
  }

  const { source, operator } = c;

  /*
   * A COUNT compares a NUMBER — how many items qualify — so it takes the
   * numeric operators whatever the counted question is, and its value is
   * never an option code. It was linted as an answer of the counted question:
   * `COUNT(Q1) >= 2` on a multi-select was an error ("gte cannot be used"),
   * and a threshold of 2 was "no option coded 2".
   */
  if (source.count) {
    const src = source.ref ? getQuestionByCodeOrVar(ctx.def, source.ref) : undefined;
    if (!src) {
      ctx.push({ level: "error", path, message: `COUNT reads “${source.ref}”, which does not exist in this survey.` });
    } else if (ctx.ordered !== false && (ctx.order[src.id] ?? 0) > (ctx.order[ctx.q.id] ?? 0)) {
      ctx.push({ level: "warning", path, message: `${src.code} comes after ${ctx.q.code} in the flow — the count will be 0 unless the respondent goes back.` });
    }
    const NUMERIC: string[] = ["eq", "ne", "gt", "gte", "lt", "lte", "between", "notBetween", "in", "notIn"];
    if (!NUMERIC.includes(operator)) {
      ctx.push({ level: "error", path, message: `A COUNT is a number, so “${operator}” cannot compare it — use =, ≠, >, ≥, <, ≤ or between.` });
    }
    if (c.value === undefined || c.value === "" || (typeof c.value !== "number" && !isQuestionValueRef(c.value) && !Array.isArray(c.value) && !Number.isFinite(Number(c.value)))) {
      ctx.push({ level: "warning", path, message: "A COUNT needs a number to compare with." });
    }
    /* the condition each counted item must meet is logic too — linted with the item in scope */
    if (source.count.where) lintCondition(source.count.where, `${path}.count.where`, { ...ctx, perOption: true }, depth + 1);
    return;
  }

  if (source.kind === "option" && !ctx.perOption) {
    ctx.push({
      level: "error",
      path,
      message: "“This option” can only be used in option-level logic or a filter operation.",
    });
  }
  if (isOptionValueRef(c.value) && !ctx.perOption) {
    ctx.push({
      level: "error",
      path,
      message: "“This option” can only be compared inside option-level logic or a filter.",
    });
  }

  /*
   * An embedded field is never ranked and is never "displayed": a ranking or
   * display operator on one is always false, whatever arrives. It is what a
   * rule copied from a question onto a field looks like, so it is called out
   * as needing an update rather than left to fail silently.
   */
  if (source.kind === "embedded" && EMBEDDED_MEANINGLESS.includes(operator)) {
    ctx.push({
      level: "error",
      path,
      message: `Operator “${operator}” cannot be used with the embedded field ${source.ref} — this condition needs updating: a field is never ranked or displayed.`,
    });
  }

  /* piped text as the value: its tokens must resolve, like any other piping */
  if (isPipedValueRef(c.value)) {
    for (const message of lintPipingTokens(ctx.def, c.value.$pipe)) ctx.push({ level: "warning", path: `${path}.value`, message });
  }

  let src: Question | undefined;
  if (source.kind === "question" || source.kind === "variable") {
    if (!source.ref) {
      ctx.push({ level: "error", path, message: "Condition has no source question selected." });
      return;
    }
    src = getQuestionByCodeOrVar(ctx.def, source.ref);
    const isNamedVariable =
      (ctx.def.calculations ?? []).some((x) => x.targetVariable === source.ref) ||
      embeddedNames(ctx.def).has(source.ref);
    if (!src && !isNamedVariable) {
      ctx.push({
        level: "error",
        path,
        message: `References “${source.ref}”, which does not exist in this survey.`,
      });
      return;
    }
    if (src) {
      const here = ctx.order[ctx.q.id] ?? 0;
      const there = ctx.order[src.id] ?? 0;
      if (ctx.ordered !== false && there > here) {
        ctx.push({
          level: "warning",
          path,
          message: `${src.code} comes after ${ctx.q.code} in the flow — it will be unanswered unless the respondent goes back.`,
        });
      }
      const allowed = operatorsForQuestion(src);
      if (!allowed.includes(operator)) {
        ctx.push({
          level: "error",
          path,
          /*
           * NEEDS UPDATE. Usually the source question's type changed under a
           * rule written for the old one. The rule is never rewritten for the
           * programmer — the builder marks it and offers this question's own
           * operators — and, being an error, it blocks deployment until chosen.
           */
          message: `Operator “${operator}” cannot be used with ${src.code} (${src.type}) — this condition needs updating: choose one of the operators ${src.code} offers.`,
        });
      } else {
        /*
         * "CONTAINS" ON A CHOICE QUESTION (2026-10-24, client items A46/A48).
         * A text operator where an operator with its own words exists:
         * `contains "2"` on a single select is `equals`, on a multi-select or
         * a grid `has selected`. It evaluates exactly as it always did, so
         * this is a WARNING that names the replacement — the builder offers
         * it with one click — not an error that stops deployment.
         */
        const rep = containsReplacementFor(src, operator, source.columnId);
        if (rep) {
          ctx.push({
            level: "warning",
            path,
            message: `Operator “${operator}” on ${src.code} (${src.type}) needs updating: it is a text operator — use “${rep.label}” (${rep.op}), which is what it means here. It evaluates as before until changed.`,
          });
        }
      }
      // deleted option codes
      if (!isOptionValueRef(c.value) && (src.options?.length ?? 0) > 0) {
        const codes = optionCodes(src);
        /* answers carried forward from another question are this question's answers too, under the codes they have there */
        for (let cf = src.carryForward, hop = 0; cf && cf.into !== "rows" && hop < 5; hop++) {
          const from = ctx.def.questions.find((x) => x.id === cf!.sourceQuestionId);
          if (!from) break;
          for (const k of optionCodes(from)) codes.add(k);
          /* 2026-12-10: a grid's answered ROWS can be what is carried (`answered_rows`) — they arrive under their row codes */
          if (cf.filter === "answered_rows") {
            for (const r of from.rows ?? []) codes.add(String(r.code));
            /* …and those rows may themselves be carried from a further question, whose items they are */
            for (let rf = from.carryForward, h2 = 0; rf && rf.into === "rows" && h2 < 5; h2++) {
              const f2 = ctx.def.questions.find((x) => x.id === rf!.sourceQuestionId);
              if (!f2) break;
              for (const k of optionCodes(f2)) codes.add(k);
              for (const r of f2.rows ?? []) codes.add(String(r.code));
              rf = f2.carryForward;
            }
          }
          cf = from.carryForward;
        }
        /* a right-hand question (`Q1 = Q6`) is compared by value at runtime, not against the code list */
        const values = (Array.isArray(c.value) ? c.value : [c.value]).filter((v) => !isQuestionValueRef(v) && !isPipedValueRef(v));
        const codeBased =
          ["selected", "notSelected", "eq", "ne", "in", "notIn", "contains", "notContains"].includes(
            operator,
          ) || LIST_VALUE_OPERATORS.includes(operator);
        if (codeBased && sourceKindForQuestion(src) !== "text") {
          for (const v of values) {
            if (v === "" || v === null || v === undefined) continue;
            if (!codes.has(String(v))) {
              /*
               * An ERROR, not a warning: a rule comparing with a code the
               * question no longer has can never be true, so whatever it
               * guards is silently never shown, never skipped, never counted
               * into its quota. The code was renamed or deleted without the
               * rule following it (the recode path now does that).
               */
              ctx.push({
                level: "error",
                path,
                message: `${src.code} has no option coded “${v}” — it may have been renamed or deleted.`,
              });
            }
          }
        }
      }
      /* rows carried forward from another question are that question's answers, under the codes they have there */
      const srcQ = src;
      const carriedRow = (): boolean => {
        for (let cf = srcQ.carryForward, hop = 0; cf && hop < 5; hop++) {
          const from = ctx.def.questions.find((x) => x.id === cf!.sourceQuestionId);
          if (!from) return false;
          if (optionCodes(from).has(String(source.rowCode)) || (from.rows ?? []).some((r) => String(r.code) === String(source.rowCode))) return true;
          cf = from.carryForward;
        }
        return false;
      };
      if (source.rowCode && src.type !== "maxdiff_task" && !gridAxes(src).rows.some((r) => r.ref === String(source.rowCode)) && !(src.rows ?? []).some((r) => String(r.code) === String(source.rowCode)) && !(src.carryForward?.into === "rows" && carriedRow())) {
        ctx.push({
          level: "warning",
          path,
          message: `${src.code} has no row “${source.rowCode}”.`,
        });
      }
      /*
       * `columnId` addresses the other axis — and what lives on that axis
       * depends on the question. On a composite grid it is a real column id;
       * on a Likert-style matrix the columns ARE the scale, so it is an
       * option code, which is what the evaluator has always resolved and
       * what the tests cover. Validating it against `q.columns` alone
       * reported every supported matrix reference as a mistake.
       */
      /* a MaxDiff answer is read by task (row) and `best` / `worst` (column) — not grid axes */
      if (source.columnId && !(src.type === "maxdiff_task" && (source.columnId === "best" || source.columnId === "worst"))) {
        const axes = gridAxes(src);
        const known = axes.columns.some((x) => x.ref === String(source.columnId));
        if (!known) {
          ctx.push({
            level: "warning",
            path,
            message: axes.columnMeaning === "option_code"
              ? `${src.code} has no scale point coded “${source.columnId}” — the columns of this grid are its answer scale.`
              : `${src.code} has no column “${source.columnId}”.`,
          });
        }
      }
      /*
       * A grid reference that names NEITHER axis reads every cell: a value
       * comparison is true when ANY cell satisfies it (and its negation when
       * none does). That is a legitimate rule — "any row rated 5" — but it is
       * rarely what was meant when a programmer simply forgot to pick a row,
       * so it is pointed out rather than left silent.
       */
      if (!source.rowCode && !source.columnId && !source.count && source.rowPosition == null && source.optionPosition == null) {
        const axes = gridAxes(src);
        const valueOp = ["selected", "notSelected", "eq", "ne", "in", "notIn", "contains", "notContains", "gt", "gte", "lt", "lte", "between", "notBetween"].includes(operator)
          || LIST_VALUE_OPERATORS.includes(operator);
        if (axes.isGrid && valueOp) {
          ctx.push({
            level: "warning",
            path,
            message: `${src.code} is a grid and this names no ${axes.rowLabel} or ${axes.columnLabel}, so “${operator}” reads EVERY cell — it holds when any cell matches${["ne", "notIn", "notContains", "notSelected", "notBetween"].includes(operator) ? " (for a negation: when no cell does)" : ""}. Pick a ${axes.rowLabel} (that ${axes.rowLabel}'s answer), a ${axes.columnLabel}, or both (one cell) if you meant one.`,
          });
        }
      }
    }
  }

  /*
   * A grid cell — row + answer column on a categorical grid — IS the answer it
   * names and has no value to set (see gridCell.ts). The rules that spell the
   * scale point twice are the ones worth a warning: the evaluator compared the
   * value, so a column that disagrees with it was never what ran.
   */
  const gridQ = c.source?.kind === "question" ? getQuestionByCodeOrVar(ctx.def, c.source.ref) : undefined;
  const isGridCell = !!gridQ && isCategoricalGrid(gridQ) && !c.source.count && c.source.columnId != null
    && (operator === "selected" || operator === "notSelected") && (c.value === undefined || c.value === "" || c.value === null);
  if (gridQ && isCategoricalGrid(gridQ) && !c.source.count) {
    const n = normalizeGridRule(gridQ, c);
    if (n.conflict) ctx.push({ level: "warning", path, message: `${gridQ.code}: ${n.conflict}` });
    if (c.source.rowCode != null && c.source.columnId != null && (operator === "answered" || operator === "unanswered")) {
      ctx.push({ level: "warning", path, message: `${gridQ.code} row “${c.source.rowCode}” “${operator}” ignores the column “${c.source.columnId}” — it only asks whether the row has an answer. Use “selected” on the column to ask about that answer.` });
    }
  }
  if (!isGridCell && !VALUELESS_OPERATORS.includes(operator) && (c.value === undefined || c.value === "")) {
    ctx.push({ level: "warning", path, message: `Operator “${operator}” has no value set.` });
  }
  if (TWO_VALUE_OPERATORS.includes(operator) && (c.value2 === undefined || c.value2 === "")) {
    ctx.push({ level: "warning", path, message: `Operator “${operator}” needs a second value.` });
  }
}

function lintOptionLogic(l: OptionLogic | undefined, path: string, ctx: Ctx): void {
  if (!l) return;
  /* an EMPTY condition is as unset as a missing one — the builder starts
   * there, and deleting the last condition leaves it there */
  if (l.visibility === "show_when" && stripVacuous(l.when) === null) {
    ctx.push({ level: "error", path: `${path}.when`, message: "“Show when” has no condition." });
  }
  if (l.visibility === "hide_when" && stripVacuous(l.when) === null) {
    ctx.push({ level: "error", path: `${path}.when`, message: "“Hide when” has no condition." });
  }
  if (l.visibility === "always_show" && l.excludeWhen) {
    ctx.push({
      level: "warning",
      path: `${path}.excludeWhen`,
      message: "“Always show” is overridden by this Exclude When rule.",
    });
  }
  lintCondition(l.when, `${path}.when`, ctx);
  lintCondition(l.eligibleWhen, `${path}.eligibleWhen`, ctx);
  lintCondition(l.excludeWhen, `${path}.excludeWhen`, ctx);
  lintCondition(l.prioritizeWhen, `${path}.prioritizeWhen`, ctx);
  lintCondition(l.deprioritizeWhen, `${path}.deprioritizeWhen`, ctx);
  lintCondition(l.randomizeWhen, `${path}.randomizeWhen`, ctx);

  for (const [name, rule] of [
    ["carryForward", l.carryForward],
    ["carryBack", l.carryBack],
  ] as const) {
    if (!rule) continue;
    const src = ctx.def.questions.find((x) => x.id === rule.sourceQuestionId);
    if (!src) {
      ctx.push({
        level: "error",
        path: `${path}.${name}`,
        message: `${name === "carryForward" ? "Carry forward" : "Carry back"} references a question that no longer exists.`,
      });
      continue;
    }
    const here = ctx.order[ctx.q.id] ?? 0;
    const there = ctx.order[src.id] ?? 0;
    if (name === "carryForward" && there > here) {
      ctx.push({
        level: "warning",
        path: `${path}.${name}`,
        message: `${src.code} comes after ${ctx.q.code} — use Carry Back for a later question.`,
      });
    }
    if (name === "carryBack" && there < here) {
      ctx.push({
        level: "warning",
        path: `${path}.${name}`,
        message: `${src.code} comes before ${ctx.q.code} — Carry Forward is the right rule here.`,
      });
    }
  }
}

function lintListOps(ops: ListOperation[] | undefined, ctx: Ctx): void {
  ops?.forEach((op, i) => {
    const path = `optionPipeline[${i}]`;
    const needsSources = [
      "carry_forward",
      "union",
      "intersect",
      "difference",
      "exclude",
      "remaining",
      "prioritize",
      "deprioritize",
    ].includes(op.kind);
    if (needsSources && (op.sources ?? []).length === 0) {
      ctx.push({
        level: "error",
        path,
        message: `“${op.kind.replace("_", " ")}” needs at least one source question.`,
      });
    }
    if (op.kind === "difference" && (op.sources ?? []).length < 2) {
      ctx.push({
        level: "warning",
        path,
        message: "Difference needs two or more lists to subtract anything.",
      });
    }
    if (op.kind === "filter" && !op.where) {
      ctx.push({ level: "error", path, message: "Filter operation has no condition." });
    }
    for (const s of op.sources ?? []) {
      if (!(ctx.def.questions ?? []).some((x) => x.id === s.questionId)) {
        ctx.push({
          level: "error",
          path,
          message: "Source question no longer exists.",
        });
      } else if ((ctx.order[s.questionId] ?? 0) > (ctx.order[ctx.q.id] ?? 0)) {
        const src = ctx.def.questions.find((x) => x.id === s.questionId)!;
        ctx.push({
          level: "warning",
          path,
          message: `${src.code} comes after ${ctx.q.code} in the flow.`,
        });
      }
    }
    lintCondition(op.when, `${path}.when`, ctx);
    // `where` is evaluated per option
    lintCondition(op.where, `${path}.where`, { ...ctx, perOption: true });
  });
}

/**
 * Can this set only ever produce ONE code?
 *
 * A literal list of one, a calculated expression (one value), and the current
 * loop item are singular by construction. An answer reference, a List Fill
 * allocation, a complement and any set operation can all produce several, so
 * they are treated as plural even when a particular respondent's answers
 * happen to narrow them to one — a lint reasons about the definition, not
 * about one session.
 */
function maskSetIsSingular(expr: SetExpr | undefined | null): boolean {
  if (!expr) return true;
  switch (expr.kind) {
    case "codes": return expr.codes.length <= 1;
    case "expr": return true;
    case "loopItem": return true;
    default: return false;
  }
}

/**
 * Names a bare `{{NAME}}` pipe can reach besides questions — see lintPiping.
 *
 * Exported because `lintPipingTokens` (piping.ts, which is what the Studio's
 * Properties panel calls while someone is typing) has to answer exactly the
 * same question. It used to answer it on its own, knowing only about
 * questions, and so reported every calculation, embedded field and
 * `LISTFILL_*` variable as an unknown reference — a red mark under a token
 * that pipes perfectly well at runtime. Two linters disagreeing about what
 * resolves is worse than either being strict.
 *
 * `q` is the question the text belongs to, when there is one. It only narrows
 * the loop check: a `{{brand}}` is the loop's variable for a question INSIDE
 * that loop. Without a question — a validation message, a lint of loose text
 * — any loop's variable is accepted, because there is nothing to place the
 * text against and a false "unknown" is the costlier mistake.
 */
/**
 * EVERY EMBEDDED NAME THE SURVEY ACTUALLY HAS.
 *
 * `def.embeddedData` is the survey-level registry — and the Studio has never
 * written to it. Every embedded variable a programmer creates is a field on an
 * Embedded Data node in the flow, which lives in `def.flow`. The linters read
 * only the registry, so a survey that captured `?source=` and piped
 * `{{e://source}}` was told, in red, that no such field existed: an error on a
 * token that resolves perfectly well at runtime.
 *
 * `embeddedCatalog` is the union the piping picker and the variable dictionary
 * already use. Using it here is what makes the three agree.
 */
function embeddedNames(def: SurveyDefinition): Set<string> {
  return new Set(embeddedCatalog(def).map((e) => e.name));
}

export function bareNameResolves(def: SurveyDefinition, q: Question | undefined, name: string): boolean {
  if ((def.calculations ?? []).some((c) => c.targetVariable === name)) return true;
  if (embeddedNames(def).has(name)) return true;
  if ((def.variables ?? []).some((v) => v.name === name)) return true;
  for (const lf of def.listFills ?? []) {
    if (listFillVariableNames(lf, def).some((v) => v.name === name)) return true;
  }
  for (const { node } of loopNodes(def)) {
    if (node.loopVar === name && (!q || questionIdsInLoop(node).includes(q.id))) return true;
    if (loopVariableNames(def, node).some((v) => v.name === name)) return true;
  }
  return false;
}

function lintPiping(text: string | undefined, path: string, ctx: Ctx): void {
  if (!text || !text.includes("{{")) return;
  for (const m of text.matchAll(PIPE_TOKEN_RE)) {
    const t = parsePipeBody(m[1], m[0]);
    if (!t) {
      ctx.push({ level: "error", path, message: `Malformed piping token ${m[0]}.` });
      continue;
    }
    if (t.kind === "calc") {
      if (!(ctx.def.calculations ?? []).some((c) => c.targetVariable === t.ref))
        ctx.push({ level: "warning", path, message: `No calculation named “${t.ref}”.` });
      continue;
    }
    if (t.kind === "embedded") {
      if (!embeddedNames(ctx.def).has(t.ref))
        ctx.push({ level: "warning", path, message: `No embedded data field named “${t.ref}”.` });
      continue;
    }
    if (t.kind !== "question") continue;
    const src = getQuestionByCodeOrVar(ctx.def, t.ref);
    if (!src) {
      /*
       * A bare {{NAME}} that is not a question still resolves at runtime when
       * NAME is something the flat variable map carries — a calculation, a
       * List Fill variable (LISTFILL_X_1), a loop variable (LOOP_BRAND_COUNT),
       * an embedded field — or when it is the loopVar of an enclosing loop
       * ({{brand.label}} inside a nested loop; lintLoops checks those). Only a
       * name that resolves nowhere is an error.
       */
      if (!bareNameResolves(ctx.def, ctx.q, t.ref)) {
        ctx.push({ level: "error", path, message: `Pipes from “${t.ref}”, which does not exist.` });
      }
      continue;
    }
    if ((ctx.order[src.id] ?? 0) > (ctx.order[ctx.q.id] ?? 0)) {
      ctx.push({
        level: "warning",
        path,
        message: `Pipes from ${src.code}, which is asked after ${ctx.q.code} — it will be blank.`,
      });
    }
    /*
     * For `.other` the bracket names an OPTION, not a row — the same slot
     * meaning the same thing it always did ("which part of this answer") for
     * a question whose parts are boxes rather than rows. Checking it against
     * the row list would report every correct token as wrong.
     */
    if (t.property === "other") {
      const flagged = (src.options ?? []).filter((o) => o.flags?.includes("other_specify"));
      if (!flagged.length) {
        ctx.push({ level: "warning", path, message: `${src.code} has no “Other, specify” option to pipe.` });
      } else if (t.rowCode && !flagged.some((o) => String(o.code) === String(t.rowCode))) {
        ctx.push({
          level: "warning",
          path,
          message: `${src.code} has no “Other, specify” option “${t.rowCode}” — it has ${flagged.map((o) => o.code).join(", ")}.`,
        });
      }
      continue;
    }
    if (t.rowCode && !(src.rows ?? []).some((r) => String(r.code) === String(t.rowCode))) {
      ctx.push({ level: "warning", path, message: `${src.code} has no row “${t.rowCode}”.` });
    }
  }
}

/**
 * Lint one question's logic configuration.
 *
 * Never throws: Studio calls this during render, and a half-migrated or
 * hand-edited definition must surface as a reported problem rather than
 * taking the whole panel down.
 */
/**
 * Counts that cannot be what they say. The Studio's inputs refuse these now,
 * but a definition can arrive from JSON, an import or an older build, and
 * "select at least -5" must be reported rather than quietly treated as 0.
 */
function lintCounts(q: Question, push: (i: Omit<LogicIssue, "questionId" | "questionCode">) => void): void {
  const st = q.settings ?? {};
  const counts: [string, number | undefined, number][] = [
    ["minSelections", st.minSelections, 0],
    ["maxSelections", st.maxSelections, 1],
    ["listCount", st.listCount, 1],
    ["columnsLayout", st.columnsLayout, 1],
  ];
  for (const [name, v, floor] of counts) {
    if (v == null) continue;
    if (!Number.isFinite(v) || !Number.isInteger(v) || v < floor) {
      push({
        level: "error",
        path: `settings.${name}`,
        message: `${name} is ${v} — it must be a whole number of at least ${floor}.`,
      });
    }
  }
  if (st.minSelections != null && st.maxSelections != null && st.minSelections > st.maxSelections) {
    push({
      level: "error",
      path: "settings.minSelections",
      message: `minSelections (${st.minSelections}) is above maxSelections (${st.maxSelections}) — no answer can satisfy both.`,
    });
  }
  const pick = q.randomization?.pick;
  if (pick != null && (!Number.isInteger(pick) || pick < 1)) {
    push({ level: "error", path: "randomization.pick", message: `“show only” is ${pick} — it must be a whole number of at least 1.` });
  }
}

/**
 * SETTINGS THAT CANNOT TAKE EFFECT.
 *
 * The September 2026 review is, read as a whole, largely one complaint: a
 * control exists, the programmer sets it, and nothing happens. A column
 * layout on a renderer that draws no columns. A maximum of fifty on a scale
 * that can draw ten. A maximum selection of forty on a list of six options.
 * An image URL on a question whose renderer never looks at one. Each was
 * individually reported, and each was individually fixed — but the class will
 * come back the next time a variant is added, unless something checks.
 *
 * This is that something. It is a lint rather than a refusal because the
 * author is not wrong to have tried: they are being told the setting will not
 * do what it says, while the question goes on working.
 */
function lintInertSettings(q: Question, push: (i: Omit<LogicIssue, "questionId" | "questionCode">) => void): void {
  const st = q.settings ?? {};
  const variant = resolveVariant(q.variant ?? undefined);

  /* a column layout nothing will read */
  if (st.columnsLayout != null && !honoursColumns(variant?.renderer, q.type)) {
    push({
      level: "warning",
      path: "settings.columnsLayout",
      message: `A column layout is set, but ${variant?.name ?? q.type} does not lay its options out in columns — the setting has no effect.`,
    });
  }

  /* a horizontal arrangement on a renderer that has no row to arrange */
  if (st.optionOrientation && !honoursOrientation(variant?.renderer, q.type)) {
    push({
      level: "warning",
      path: "settings.optionOrientation",
      message: `A horizontal layout is set, but ${variant?.name ?? q.type} does not arrange its options in a row — the setting has no effect.`,
    });
  }

  /* a scale outside what its variant allows, and therefore outside what is drawn */
  const limit = variant?.scale;
  if (limit) {
    const shown = effectiveScale(q, { min: limit.min, max: limit.max });
    if (shown.clamped) {
      push({
        level: "warning",
        path: "settings.maxValue",
        message: limit.fixed
          ? `${variant!.name} has a fixed ${limit.min}–${limit.max} scale — the stored range is ignored and respondents see ${shown.min}–${shown.max}.`
          : `This scale can only be ${limit.min}–${limit.max}; respondents will see ${shown.min}–${shown.max}, not the range that is stored.`,
      });
    }
  }

  /* more selections demanded than there are options to select */
  /*
   * `optionPipeline` defaults to an empty ARRAY, so `!q.optionPipeline` is
   * always false and a guard written that way silently disables the check —
   * which is how this rule came not to fire at all the first time it was
   * written. Length, not truthiness.
   */
  const dynamicList = !!q.carryForward || !!q.optionPipeline?.length || !!q.listLogic?.length;
  const optionCount = shapeHasAxis(q, "options") ? q.options.length : 0;
  if (optionCount > 0 && st.maxSelections != null && st.maxSelections > optionCount && !dynamicList) {
    push({
      level: "warning",
      path: "settings.maxSelections",
      message: `Maximum selections is ${st.maxSelections} but there are only ${optionCount} options — the limit can never be reached.`,
    });
  }
  if (optionCount > 0 && st.minSelections != null && st.minSelections > optionCount && !dynamicList) {
    push({
      level: "error",
      path: "settings.minSelections",
      message: `Minimum selections is ${st.minSelections} but there are only ${optionCount} options — no answer can satisfy it.`,
    });
  }

  /* an option image no renderer will draw */
  if (shapeHasAxis(q, "options") && !drawsOptionImages(variant?.renderer, q.type)) {
    const withImages = q.options.filter((o) => o.imageUrl).length;
    if (withImages) {
      push({
        level: "warning",
        path: "options[].imageUrl",
        message: `${withImages} option image(s) are set, but ${variant?.name ?? q.type} does not show an image per option — they are stored and never drawn.`,
      });
    }
  }

  /* an option with no label is a blank row the respondent can still choose */
  if (shapeHasAxis(q, "options")) {
    const blank = q.options.filter((o) => !o.label.replace(/<[^>]*>/g, "").trim()).map((o) => String(o.code));
    if (blank.length) {
      push({
        level: "warning",
        path: "options[].label",
        message: `Option${blank.length === 1 ? "" : "s"} ${blank.join(", ")} ${blank.length === 1 ? "has" : "have"} no text — ${blank.length === 1 ? "it renders" : "they render"} as an empty row the respondent can still select.`,
      });
    }
  }

  /*
   * A COMPARISON THAT IS NOT BETWEEN TWO THINGS.
   *
   * A pairwise set stores its pairs as rows naming two option codes. Delete
   * or renumber an option and a pair can end up naming something that is no
   * longer there — the renderer refuses to draw a half-empty duel, and this
   * is where the author hears about it instead of a respondent.
   */
  if (variant?.renderer === "pairwiseset") {
    const codes = new Set(q.options.map((o) => String(o.code)));
    for (const [i, row] of (q.rows ?? []).entries()) {
      const left = String(row.meta?.left ?? "");
      const right = String(row.meta?.right ?? "");
      const gone = [left, right].filter((c) => !c || !codes.has(c));
      if (gone.length) {
        push({
          level: "error",
          path: `rows[${i}].meta`,
          message: `“${row.label || row.code}” does not name two choices that exist — a comparison needs both sides.`,
        });
      } else if (left === right) {
        push({
          level: "error",
          path: `rows[${i}].meta`,
          message: `“${row.label || row.code}” compares a choice with itself.`,
        });
      }
    }
  }

  /*
   * A PATTERN THAT CANNOT BE COMPILED.
   *
   * The validator used to swallow this — one stray bracket and the question
   * accepted anything, silently, for the life of the survey. It fails closed
   * now, which is the right runtime behaviour and the wrong thing to find out
   * from a respondent. This is where the author finds out instead.
   */
  for (const [i, rule] of (q.validation ?? []).entries()) {
    if (rule.kind !== "pattern") continue;
    const src = String(rule.value ?? "");
    if (!src) continue;
    try {
      new RegExp(src);
    } catch (err) {
      push({
        level: "error",
        path: `validation[${i}].value`,
        message: `This regular expression cannot be read (${(err as Error).message}), so the question cannot check anything against it.`,
      });
    }
  }
}

/**
 * `order` is the survey's `orderIndex`, and a caller linting every question
 * should pass one it computed once. Computing it here per question made the
 * whole-survey lint cubic in the question count: 70 ms at 160 questions,
 * half a second at 600, five and a half seconds at 1 000 — for a pass that
 * runs on every keystroke behind a status badge. Passing nothing still works
 * and still gives the same answer; it is only slower when called in a loop.
 */
export function lintQuestionLogic(def: SurveyDefinition, q: Question, order?: Record<string, number>): LogicIssue[] {
  try {
    return lintQuestionLogicUnsafe(def, q, order ?? orderIndex(def));
  } catch (err) {
    return [{
      level: "error",
      questionId: q?.id,
      questionCode: q?.code,
      path: "definition",
      message: `This question could not be analysed: ${(err as Error)?.message ?? err}`,
    }];
  }
}

function lintQuestionLogicUnsafe(def: SurveyDefinition, q: Question, order: Record<string, number>): LogicIssue[] {
  const issues: LogicIssue[] = [];
  lintCounts(q, (i) => issues.push({ ...i, questionId: q.id, questionCode: q.code }));
  lintInertSettings(q, (i) => issues.push({ ...i, questionId: q.id, questionCode: q.code }));
  const base = (perOption: boolean): Ctx => ({
    def,
    q,
    order,
    perOption,
    push: (i) => issues.push({ ...i, questionId: q.id, questionCode: q.code }),
  });
  const ctx = base(false);
  const optCtx = base(true);

  /*
   * CONFIGURATION LEFT OVER FROM AN EARLIER QUESTION TYPE.
   *
   * Before type changes migrated the schema, changing a type wrote `q.type`
   * and left everything else in place — so surveys written until now carry
   * options, rows, masks and settings their current type cannot read. None of
   * it renders, so nothing on screen says it is there; all of it is in the
   * JSON, in the export and in front of anything that inspects the schema
   * rather than the screen.
   *
   * It is reported rather than removed. Deleting a programmer's list because
   * a lint pass thought it obsolete is exactly the silent behaviour this work
   * is undoing — so the survey says what it is carrying, and the Studio
   * offers to clear it in one click, with the list shown first.
   */
  for (const stale of staleFields(q)) {
    issues.push({
      level: "warning",
      questionId: q.id,
      questionCode: q.code,
      path: stale.field,
      /* 2027-01-01: a "transformed" entry is configuration that does not FIT the type (a single-select column in a
         Numeric Matrix, a grid whose scale sits on a hidden column) — it is read, and read wrongly, so it is not
         described as harmless */
      message: stale.kind === "transformed"
        ? `${stale.detail}. The question's configuration does not fit its type, so the builder and the respondent's screen can disagree; the Studio offers to correct it in one click.`
        : `${stale.detail}. Left over from an earlier question type: nothing reads it, but it is still in the survey JSON.`,
    });
  }

  /* 2027-01-01: a question drawn as one type and stored as another (questionIntegrity.ts) — the two the stale-field pass above cannot see */
  for (const f of questionIntegrity(q)) {
    if (f.rule !== "variant-type" && f.rule !== "variant-unknown") continue;
    issues.push({ level: "warning", questionId: q.id, questionCode: q.code, path: "variant", message: `${f.message} ${f.correction}` });
  }

  lintCondition(q.displayLogic, "displayLogic", ctx);
  /*
   * AN AUTO-PUNCH RULE IS LOGIC, AND IT WAS THE ONLY KIND NOBODY CHECKED.
   *
   * The word "punch" did not appear in this file. A punch names a question in
   * its `source` set expression and gates itself on a `when` condition, and
   * both could point at a question that had been deleted, retyped or emptied
   * of the codes they read — with `ignoreUnmatched` defaulting to true, so the
   * rule then wrote nothing at all, silently. The derived variable a quota or
   * a terminate depends on simply stops being filled, and the first sign of it
   * is the wrong people finishing the survey.
   */
  for (const [i, p] of (q.punches ?? []).entries()) {
    lintCondition(p.when, `punches[${i}].when`, ctx);
    /*
     * The source reads ANOTHER question, so its literals are not this
     * question's namespace — no `owner`, and the reference check alone
     * applies. The mapping's target side is this question's, and is checked
     * below where that is unambiguous.
     */
    lintSetExpr(p.source, `punches[${i}].source`, ctx);
    const targets = (p.mapping ?? []).map((m) => String(m.to));
    const have = new Set((q.options ?? []).map((o) => String(o.code)));
    const gone = have.size ? targets.filter((t) => !have.has(t)) : [];
    if (gone.length) {
      ctx.push({
        level: "error", path: `punches[${i}].mapping`,
        message: `Punches into option code${gone.length === 1 ? "" : "s"} ${[...new Set(gone)].join(", ")}, which ${gone.length === 1 ? "does" : "do"} not exist on ${q.code}.`,
      });
    }
  }
  /*
   * MASKS WERE NOT LINTED AT ALL.
   *
   * `lintSetExpr` existed and had exactly one caller — punches. A mask is the
   * same shape and the same risk, and a mask that resolves to the empty set
   * renders a page with NO OPTIONS on it, which is the case R10's gate was
   * built to stop reaching a respondent. It could not stop it while nothing
   * looked.
   */
  if (q.mask) lintSetExpr(q.mask.expr, "mask", ctx, 0, { question: q, scope: "options" });
  if ((q as { rowMask?: { expr: unknown } }).rowMask) {
    lintSetExpr((q as { rowMask: { expr: unknown } }).rowMask.expr, "rowMask", ctx, 0, { question: q, scope: "rows" });
  }
  /*
   * A follow-up probe is gated by ordinary Conditions, so they get the same
   * reference checks; its own shape rules (probe.ts) surface here as
   * warnings, with the other things about this question a programmer should
   * see before fielding.
   */
  if (q.probe) {
    lintCondition(q.probe.when, "probe.when", ctx);
    lintCondition(q.probe.stopWhen, "probe.stopWhen", ctx);
    for (const m of lintProbeQuestion(q)) {
      issues.push({ level: "warning", questionId: q.id, questionCode: q.code, path: "probe", message: m });
    }
  }
  (q.skipLogic ?? []).forEach((r, i) => {
    lintCondition(r.when, `skipLogic[${i}].when`, ctx);
    /*
     * A skip rule with no condition fires for EVERY respondent — that is what
     * an empty condition means everywhere ("no constraint"), and an
     * unconditional jump is a legitimate thing to want. But it is also the
     * state "+ skip rule" starts in, with "end" as the target, so a rule added
     * and not finished sent the whole sample to the end. Say so, loudly.
     */
    if (stripVacuous(r.when) === null) {
      const t = r.target as { kind?: string; ref?: string };
      const where = t.kind === "end" ? "the end" : t.kind === "terminate" ? "a terminate" : t.kind === "url" ? "an external URL" : t.ref ? (ctx.def.questions.find((x) => x.id === t.ref)?.code ?? t.ref) : "its target";
      issues.push({ level: "warning", questionId: q.id, questionCode: q.code, path: `skipLogic[${i}].when`, message: `Skip rule ${i + 1} has no condition, so it sends EVERY respondent to ${where}. Add a condition, or remove the rule if it was not meant to apply to everyone.` });
    }
    /* LOGIC-05: a backward, same-page or missing target is never found at run time */
    const bad = skipTargetProblem(ctx.def, q, (r.target ?? {}) as { kind?: string; ref?: string }, i);
    if (bad) issues.push({ level: "error", questionId: q.id, questionCode: q.code, path: `skipLogic[${i}].target`, message: bad });
  });
  (q.validation ?? []).forEach((v, i) => lintCondition(v.when, `validation[${i}].when`, ctx));
  (q.randomization?.rules ?? []).forEach((r, i) =>
    lintCondition(r.when, `randomization.rules[${i}].when`, ctx),
  );

  /*
   * A PRESELECT THAT PICKS FOR THE RESPONDENT.
   *
   * `applyMaskPreselect` writes `usable[0]` on a single-valued question — the
   * FIRST code the set produced. That is right when the set can only ever
   * hold one (a calculated band, the current loop item, a single literal
   * code) and is what the action is for. It is a quiet wrong answer when the
   * set can hold several: "display and preselect from Q2.Selected" on a
   * favourite-brand question pre-ticks whichever brand happens to come first,
   * and a respondent who agrees with the tick has been led there.
   *
   * A warning, not an error, and nothing is changed: the action is legitimate
   * and a programmer may know their set is singular in practice. But the
   * survey now says so, which is the only way anyone would find out short of
   * looking at a screenshot.
   */
  for (const [axis, mask] of [["mask", q.mask], ["rowMask", q.rowMask], ["columnMask", q.columnMask]] as const) {
    if (!mask) continue;
    if (mask.action !== "preselect" && mask.action !== "display_and_preselect") continue;
    if (isMultiValuedQuestion(q) || maskSetIsSingular(mask.expr)) continue;
    issues.push({
      level: "warning",
      questionId: q.id,
      questionCode: q.code,
      path: `${axis}.action`,
      message:
        `“${mask.action}” pre-ticks the FIRST code the set produces, and this set can hold more than one. ` +
        `On a single-answer question that answers it for the respondent. Use “display” unless the set is always one code.`,
    });
  }

  if (q.carryForward) {
    if (!def.questions.some((x) => x.id === q.carryForward!.sourceQuestionId)) {
      issues.push({
        level: "error",
        questionId: q.id,
        questionCode: q.code,
        path: "carryForward",
        message: "Carry-forward source question no longer exists.",
      });
    }
    /*
     * B47–B55 (23/10/2026): the destination must be one this type has. A
     * choice question carries into its answer list ("options"; the rows, as a
     * researcher says); a grid into its rows or columns. Anything else is read
     * as the nearest valid destination by the Studio, and said here.
     */
    const stored = q.carryForward.into ?? "options";
    const wanted = normalizeCarryForwardInto(q, stored);
    const allowed = carryForwardDestinations(q);
    if (allowed.length === 0) {
      issues.push({
        level: "warning",
        questionId: q.id,
        questionCode: q.code,
        path: "carryForward.into",
        message: `Carry-forward into ${stored}: a ${q.type} question has no answer list, rows or columns for the carried items to land in. Change the type, or remove the carry-forward.`,
      });
    } else if (!allowed.some((d) => d.value === stored)) {
      const to = allowed.find((d) => d.value === wanted)?.label.replace(/^→ /, "") ?? wanted;
      issues.push({
        level: "warning",
        questionId: q.id,
        questionCode: q.code,
        path: "carryForward.into",
        message: stored === "columns"
          ? `Carry-forward is saved as “into columns”, which the engine never applies at question level — the carried items currently land nowhere. Open Carry-forward and choose “${to}” (or carry forward on a column, for a column table).`
          : `Carry-forward is saved as “into ${stored}”, which is not offered for a ${q.type} question (it carries ${allowed.map((d) => d.label.replace(/^→ /, "")).join(" or ")}). Open Carry-forward and choose “${to}”.`,
      });
    }
    lintCondition(q.carryForward.where, "carryForward.where", optCtx);
  }
  (q.listLogic ?? []).forEach((r, i) => {
    if (!def.questions.some((x) => x.id === r.sourceQuestionId)) {
      issues.push({
        level: "error",
        questionId: q.id,
        questionCode: q.code,
        path: `listLogic[${i}]`,
        message: "List logic source question no longer exists.",
      });
    }
    lintCondition(r.when, `listLogic[${i}].when`, ctx);
  });

  lintListOps(q.optionPipeline, ctx);

  q.options?.forEach((o, i) => {
    const push = (issue: Omit<LogicIssue, "questionId" | "questionCode">) =>
      issues.push({ ...issue, questionId: q.id, questionCode: q.code, optionCode: String(o.code) });
    const oc: Ctx = { ...optCtx, push };
    lintCondition(o.visibleIf, `options[${i}].visibleIf`, oc);
    lintOptionLogic(o.logic, `options[${i}].logic`, oc);
    lintPiping(o.label, `options[${i}].label`, oc);
  });
  q.rows?.forEach((r, i) => {
    const push = (issue: Omit<LogicIssue, "questionId" | "questionCode">) =>
      issues.push({ ...issue, questionId: q.id, questionCode: q.code, optionCode: String(r.code) });
    const rc: Ctx = { ...optCtx, push };
    lintCondition(r.visibleIf, `rows[${i}].visibleIf`, rc);
    lintOptionLogic(r.logic, `rows[${i}].logic`, rc);
    lintPiping(r.label, `rows[${i}].label`, rc);
  });
  q.columns?.forEach((c, i) => {
    lintCondition(c.visibleIf, `columns[${i}].visibleIf`, ctx);
    /* column-level logic (always show / hide, show / hide when) is option logic on a column (2026-11-07) */
    if (c.logic) lintOptionLogic(c.logic, `columns[${i}].logic`, optCtx);
    c.options?.forEach((o, j) => lintOptionLogic(o.logic, `columns[${i}].options[${j}].logic`, optCtx));
  });

  lintPiping(q.text, "text", ctx);
  lintPiping(q.instruction, "instruction", ctx);
  lintPiping(q.description, "description", ctx);
  /* dynamic text / option set / option labels (ternary logic, dynamicLogic.ts) — the same check the editor shows */
  for (const p of lintDynamicLogic(ctx.def, q)) {
    ctx.push({ level: p.severity === "error" ? "error" : "warning", path: p.field === "text" ? "dynamicText" : p.field === "options" ? "dynamicOptions" : `options[${q.options.findIndex((o) => String(o.code) === p.code)}].labelExpression`, message: `${p.field === "text" ? "Dynamic text" : p.field === "options" ? "Dynamic option set" : `Dynamic label of option ${p.code}`}: ${p.message}` });
  }

  return issues;
}

/** Lint the whole survey, including circular dependencies (req §31). */
/**
 * THE LOGIC THAT IS NOT ON A QUESTION.
 *
 * Page / block / section visibility, branches, loop conditions, redirects,
 * display rules, calculations, quota cells, named expressions, list fills,
 * language routing, quality and AI rules are all conditions, and none of them
 * was linted — a branch naming a deleted question, or comparing a single
 * choice with a label, went to fieldwork unflagged. Every root not inside a
 * question is linted here with the same `lintCondition`; "comes after" is not
 * checked, because a flow node has no single position to compare with.
 */
function lintSurveyLevelConditions(def: SurveyDefinition, order: Record<string, number>): LogicIssue[] {
  const issues: LogicIssue[] = [];
  const stand: Question = { id: "", code: "", variableName: "", type: "text", text: "", options: [], rows: [], columns: [], validation: [], required: false, settings: {}, skipLogic: [], listLogic: [] } as unknown as Question;
  forEachConditionRoot(def, (c, loc) => {
    if (loc.questionId) return; // a question's own logic is linted with the question
    const perOption = /\.(where|eligibleWhen)$/.test(loc.path);
    lintCondition(c, loc.path, {
      def, q: stand, order, perOption, ordered: false,
      push: (i) => issues.push({ ...i, message: `${loc.where}: ${i.message}` }),
    });
  });
  return issues;
}

/* ================================================ skip targets (LOGIC-05) */

interface FlowPageAt { index: number; id: string; questionIds: string[]; ancestors: { id: string; type: string; title?: string }[] }

/** every page of the flow in the order the runtime linearises it, with the containers around it */
function flowPageList(def: SurveyDefinition): FlowPageAt[] {
  const out: FlowPageAt[] = [];
  type N = { id?: string; type?: string; title?: string; questionIds?: string[]; children?: N[]; branches?: { children?: N[] }[]; otherwise?: N[] };
  const walk = (nodes: N[] | undefined, anc: FlowPageAt["ancestors"]): void => {
    for (const n of nodes ?? []) {
      if (!n) continue;
      if (n.type === "page") { out.push({ index: out.length, id: String(n.id ?? ""), questionIds: n.questionIds ?? [], ancestors: anc }); continue; }
      const next = [...anc, { id: String(n.id ?? ""), type: String(n.type ?? ""), title: n.title }];
      walk(n.children, next);
      for (const b of n.branches ?? []) walk(b.children, next);
      walk(n.otherwise, next);
    }
  };
  walk(def.flow as unknown as N[], []);
  return out;
}

/**
 * A SKIP THAT CANNOT LAND.
 *
 * The runtime looks for a skip's target only AFTER the current page; a target
 * before it, on the same page, or one that does not exist is never found, and
 * the respondent silently falls through to the next page while the trace says
 * the skip fired. Pages inside a shared loop or randomizer are left alone —
 * their order is only decided at run time.
 */
export function skipTargetProblem(def: SurveyDefinition, q: Question, target: { kind?: string; ref?: string }, ruleIndex: number): string | null {
  const kind = target.kind ?? "";
  if (!["question", "page", "block", "section"].includes(kind)) return null;
  const pages = flowPageList(def);
  const from = pages.filter((p) => p.questionIds.includes(q.id));
  const ref = String(target.ref ?? "");
  const fallThrough = `skip rule ${ruleIndex + 1} on ${q.code} falls through to the next page`;
  if (!ref) return `Skip rule ${ruleIndex + 1} on ${q.code} has no target ${kind} — choose where it goes; until then it falls through to the next page.`;
  let to: FlowPageAt[];
  let name = ref;
  if (kind === "question") {
    const tq = def.questions.find((x) => x.id === ref);
    if (!tq) return `Skip target ${ref} does not exist — ${fallThrough}. Choose another target.`;
    name = tq.code;
    to = pages.filter((p) => p.questionIds.includes(ref));
    if (!to.length) return `Skip target ${name} is not on any page — ${fallThrough}. Place ${name} on a page after ${q.code}, or choose another target.`;
  } else if (kind === "page") {
    to = pages.filter((p) => p.id === ref || p.id.split("@")[0] === ref);
    if (!to.length) return `Skip target page ${ref} does not exist — ${fallThrough}. Choose another target.`;
  } else {
    to = pages.filter((p) => p.ancestors.some((a) => a.id === ref || a.title === ref));
    const node = pages.flatMap((p) => p.ancestors).find((a) => a.id === ref || a.title === ref);
    if (node?.title) name = node.title;
    if (!to.length) return `Skip target ${kind} ${ref} does not exist${node ? " or holds no page" : ""} — ${fallThrough}. Choose another target.`;
  }
  if (!from.length) return null; // an unplaced source is never asked; the structure lint says so
  const reordered = (p: FlowPageAt) => new Set(p.ancestors.filter((a) => a.type === "loop" || a.type === "randomizer").map((a) => a.id));
  if (from.some((f) => { const s = reordered(f); return to.some((t) => t.ancestors.some((a) => s.has(a.id))); })) return null;
  const minFrom = Math.min(...from.map((p) => p.index));
  const maxTo = Math.max(...to.map((p) => p.index));
  if (maxTo > minFrom) return null;
  return maxTo === minFrom
    ? `Skip from ${q.code} goes to ${name} on its own page — skips can only move forward to a later page; this one falls through.`
    : `Skip from ${q.code} goes back to ${name} — skips can only move forward; this one falls through to the next page.`;
}

/** survey-level checks contributed by other modules (registered once, from index.ts) */
const EXTRA_SURVEY_LINTS: ((def: SurveyDefinition) => LogicIssue[])[] = [];
export function registerSurveyLint(fn: (def: SurveyDefinition) => LogicIssue[]): void {
  if (!EXTRA_SURVEY_LINTS.includes(fn)) EXTRA_SURVEY_LINTS.push(fn);
}

export function lintSurveyLogic(def: SurveyDefinition): LogicIssue[] {
  const issues: LogicIssue[] = [];
  const order = orderIndex(def); // once, not once per question — see lintQuestionLogic
  for (const q of def.questions ?? []) issues.push(...lintQuestionLogic(def, q, order));
  issues.push(...lintSurveyLevelConditions(def, order));
  issues.push(...lintLoops(def));
  issues.push(...lintListFills(def)); // circular / dangling / duplicate List Fills (2026-10-17)
  /* checks registered by modules that lintLogic cannot import without changing the package's module load order (e.g. piped Embedded Data values, 2026-10-17 — registered in index.ts) */
  for (const extra of EXTRA_SURVEY_LINTS) {
    try { issues.push(...extra(def)); } catch { /* a registered check never breaks the survey's own check */ }
  }
  issues.push(...lintStructure(def));
  /* 2026-11-10: a stimulus the imported questionnaire referred to but did not include is still a placeholder */
  for (const q of def.questions ?? []) {
    const where: [string, unknown][] = [["text", q.text], ...(q.options ?? []).map((o, i): [string, unknown] => [`options[${i}].label`, o.label]), ...(q.rows ?? []).map((r, i): [string, unknown] => [`rows[${i}].label`, (r as { label?: unknown }).label])];
    for (const [path, text] of where) for (const a of missingAssetsIn(text)) {
      issues.push({ level: "warning", questionId: q.id, questionCode: q.code, path, message: `${q.code} still shows a placeholder for ${/^[aeiou]/.test(a.kind) ? "an" : "a"} ${a.kind} that is not in the survey${a.name ? ` (${a.name})` : ""}. Add the file in Assets and put it in the question, or remove the placeholder, before fielding.` });
    }
  }
  /* a calculation reading a name nothing defines is null for every respondent, silently — an error, like a pipe from nowhere */
  for (const u of unknownCalculationNames(def)) {
    issues.push({ level: "error", questionCode: "Calc", path: `calculations[${u.index}].expression`, message: u.message });
  }
  try {
    for (const cycle of detectLogicCycles(def)) {
      issues.push({
        level: "error",
        questionId: cycle[0],
        questionCode: def.questions.find((q) => q.id === cycle[0])?.code,
        path: "dependencies",
        message: describeCycle(def, cycle),
      });
    }
  } catch {
    /* an unanalysable graph is already reported per question */
  }
  return issues;
}

/* ======================================================= structure */

/**
 * THE CHECKS THAT ARE NOT ABOUT LOGIC.
 *
 * Everything above asks "does this rule make sense?". These ask the questions
 * a programmer asks before a release — is anything stranded, is anything
 * unanswerable, does everything a quota or a design refers to still exist —
 * and they were the gap that let a survey deploy with a question nobody could
 * ever be shown.
 */
export function lintStructure(def: SurveyDefinition): LogicIssue[] {
  const issues: LogicIssue[] = [];

  /* --- a question type nothing here can run (OR-01) ------------------ */
  /*
   * The schema keeps `type` an open string so that plugins can register new
   * types, which means `constant_sum` or a typo parses cleanly — and the
   * renderer, having no component for it, fell through to a text box that
   * collected free text for a question that was meant to be something else.
   * Checked against the registry (built-ins and any plugin registered by now),
   * so a survey that cannot run is stopped here, not found by a respondent.
   */
  for (const q of def.questions ?? []) {
    if (!questionTypeRegistry.has(q.type) && !(BUILTIN_QUESTION_TYPES as readonly string[]).includes(q.type)) {
      issues.push({
        level: "error", questionId: q.id, questionCode: q.code, path: "type",
        message: `Unknown question type “${q.type}” — this survey cannot run. Change it to a supported type (Allocation / constant sum is “allocation”).`,
      });
    }
  }

  /* --- an embedded-data row nobody has named ------------------------ */
  /*
   * The Studio creates an Embedded Data node already holding one empty row,
   * so the programmer has somewhere to type. An unnamed row is therefore an
   * edit in progress, not an error — the runtime simply does not create a
   * variable for it (see `embeddedFieldName`). But a row left unnamed at
   * release time is a variable somebody meant to capture and did not, and
   * `?utm_source=` arriving at a survey that never declared it looks exactly
   * like the survey working. So it is a warning, which is what a warning is
   * for: harmless now, almost certainly not what was intended.
   */
  const walkEmbedded = (nodes: any[]) => {
    for (const n of nodes ?? []) {
      if (n?.type === "embedded_data") {
        const blank = (n.fields ?? []).filter((f: any) => !isNamedEmbeddedField(f)).length;
        /*
         * A FIXED VALUE OR DEFAULT ITS OWN TYPE CANNOT READ (October 2026
         * review: "reject clearly malformed URLs"). A URL field whose fixed
         * value is `example.com/x` would capture nothing for every
         * respondent; an Integer whose default is "abc" likewise. That is
         * known before anyone answers, so it blocks release, said in the
         * type's own words — the same reading the runtime applies.
         */
        for (const f of n.fields ?? []) {
          if (!isNamedEmbeddedField(f) || !f.dataType) continue;
          const checks: [string, unknown][] = [];
          /* a fixed value with a pipe in it is filled in where the flow sets the field (embeddedPiping.ts) — the text of the pipe is not the value */
          if (f.source === "static" && f.value && !/\{\{[^}]*\}\}/.test(String(f.value))) checks.push(["fixed value", f.value]);
          if (f.source !== "static" && f.defaultValue) checks.push(["default value", f.defaultValue]);
          for (const [what, raw] of checks) {
            const r = coerceEmbedded(f.dataType, raw);
            if (r.error && r.value === null) {
              issues.push({ level: "error", path: "flow", message: `Embedded data “${embeddedFieldName(f)}”: its ${what} ${r.error.replace(/^"[^"]*" /, "")} (declared type: ${f.dataType}).` });
            }
          }
        }
        if (blank) {
          issues.push({
            level: "warning", path: "flow",
            message: blank === 1
              ? "An Embedded Data field has no name, so it captures nothing. Name it or remove the row."
              : `${blank} Embedded Data fields have no name, so they capture nothing. Name them or remove the rows.`,
          });
        }
      }
      if (n?.children) walkEmbedded(n.children);
      if (n?.branches) for (const b of n.branches) walkEmbedded(b.children);
      if (n?.otherwise) walkEmbedded(n.otherwise);
    }
  };
  walkEmbedded(def.flow as any[]);

  /* --- a question that is in the survey but on no page -------------- */
  const placed = new Set<string>();
  const walk = (nodes: any[]) => {
    for (const n of nodes ?? []) {
      if (n?.type === "page") for (const id of n.questionIds ?? []) placed.add(id);
      if (n?.children) walk(n.children);
      if (n?.branches) for (const b of n.branches) walk(b.children);
      if (n?.otherwise) walk(n.otherwise);
    }
  };
  walk(def.flow as any[]);
  for (const q of def.questions ?? []) {
    if (placed.has(q.id)) continue;
    /*
     * A hidden or calculated question is not asked, so it does not need a
     * page — it is filled by the engine. Every other type on no page is
     * unreachable: it exports a column that can never hold an answer, and
     * anything piping from it resolves to nothing, for every respondent.
     */
    if (["hidden", "calculated", "embedded_data"].includes(q.type)) continue;
    issues.push({
      level: "error", questionId: q.id, questionCode: q.code, path: "flow",
      message: `${q.code} is not on any page, so no respondent can ever be asked it. Move it into a block or delete it.`,
    });
  }

  /* --- a question that asks for a choice and offers none ------------ */
  const NEEDS_OPTIONS = [
    "single_select", "multi_select", "dropdown", "multi_dropdown",
    "image_select", "image_ranking", "ranking", "allocation",
  ];
  const NEEDS_ROWS = ["matrix_single", "matrix_multi", "matrix_numeric", "matrix_text", "matrix_dropdown"];
  for (const q of def.questions ?? []) {
    const supplied = !!q.carryForward || (q.listLogic?.length ?? 0) > 0 || (q.optionPipeline?.length ?? 0) > 0;
    if (NEEDS_OPTIONS.includes(q.type) && q.options.length === 0 && !supplied) {
      issues.push({
        level: "error", questionId: q.id, questionCode: q.code, path: "options",
        message: `${q.code} is a ${q.type.replace(/_/g, " ")} with no options, and nothing supplies them. A respondent would see an empty question.`,
      });
    }
    if (NEEDS_ROWS.includes(q.type) && q.rows.length === 0 && !q.carryForward) {
      issues.push({
        level: "error", questionId: q.id, questionCode: q.code, path: "rows",
        message: `${q.code} is a grid with no rows, and nothing supplies them.`,
      });
    }
    /* audit 2026-11-07: a single / multi / dropdown grid with rows but no scale drew rows with nothing to click */
    if (["matrix_single", "matrix_multi", "matrix_dropdown"].includes(q.type) && q.options.length === 0 && !q.carryForward && !(q.columns ?? []).length) {
      issues.push({
        level: "error", questionId: q.id, questionCode: q.code, path: "options",
        message: `${q.code} is a grid with no scale points (columns), so its rows have nothing to choose. Add the scale.`,
      });
    }
    if ((q.type === "composite" || q.type === "custom_table") && !(q.columns ?? []).length) {
      issues.push({
        level: "error", questionId: q.id, questionCode: q.code, path: "columns",
        message: `${q.code} is a cell grid with no columns, so a respondent has nothing to fill in. Add a column.`,
      });
    }
    const blank = q.options.filter((o) => !String(o.label ?? "").replace(/<[^>]*>/g, "").trim());
    if (blank.length) {
      issues.push({
        level: "warning", questionId: q.id, questionCode: q.code,
        optionCode: String(blank[0].code), path: "options",
        message: `${q.code} has ${blank.length} option${blank.length === 1 ? "" : "s"} with no label — ${blank.map((o) => o.code).join(", ")}.`,
      });
    }
  }

  /* --- quotas that cannot do what they say -------------------------- */
  for (const quota of def.quotas ?? []) {
    if (!quota.cells.length) {
      issues.push({
        level: "warning", path: `quotas.${quota.id}`,
        message: `Quota “${quota.name}” has no cells, so it can never fill or route anyone.`,
      });
      continue;
    }
    const zero = quota.cells.filter((c) => !(c.limit > 0));
    if (zero.length) {
      issues.push({
        level: "error", path: `quotas.${quota.id}`,
        message: `Quota “${quota.name}”: ${zero.length} cell${zero.length === 1 ? " has" : "s have"} a limit of zero, so ${zero.length === 1 ? "it is" : "they are"} full before fielding starts.`,
      });
    }
    /* percentage limits are per cell, and they need a base to be a percentage of */
    const pct = quota.cells.filter((c) => c.limitType === "percent");
    if (pct.length) {
      const total = pct.reduce((a, c) => a + (c.limit ?? 0), 0);
      if (total > 100.5) {
        issues.push({
          level: "warning", path: `quotas.${quota.id}`,
          message: `Quota “${quota.name}” allocates ${Math.round(total)}% across its cells — more than the whole sample.`,
        });
      }
      if (quota.targetTotal == null) {
        issues.push({
          level: "error", path: `quotas.${quota.id}`,
          message: `Quota “${quota.name}” uses percentage limits but has no total sample size, so a percentage has nothing to be a percentage of.`,
        });
      }
    }
    const seen = new Map<string, string>();
    for (const c of quota.cells) {
      const key = JSON.stringify(c.when);
      const first = seen.get(key);
      if (first) {
        issues.push({
          level: "warning", path: `quotas.${quota.id}`,
          message: `Quota “${quota.name}”: cells “${first}” and “${c.label}” have identical conditions, so every respondent counts against both.`,
        });
      } else seen.set(key, c.label);
    }
  }

  /* --- a design a question renders, that the survey does not have ---- */
  const designIds = new Set((def.designs ?? []).map((d: any) => d.id));
  for (const q of def.questions ?? []) {
    if (!(DESIGN_TASK_TYPES as readonly string[]).includes(q.type)) continue;
    const ref = (q.settings as any)?.designRef;
    if (!ref) {
      issues.push({
        level: "error", questionId: q.id, questionCode: q.code, path: "settings.designId",
        message: `${q.code} renders tasks from a design file, but no design is selected.`,
      });
      continue;
    }
    if (!designIds.has(ref)) {
      issues.push({
        level: "error", questionId: q.id, questionCode: q.code, path: "settings.designRef",
        message: `${q.code} refers to design “${ref}”, which is not in this survey. Generate it again or point the question at an existing design.`,
      });
      continue;
    }
    /* METHOD-13: the ACBC renderer refuses any design that is not an ACBC one — say so before a respondent sees the error */
    const kind = (def.designs ?? []).find((d: any) => d.id === ref)?.kind;
    if (q.type === "acbc_task" && kind && kind !== "acbc") {
      issues.push({
        level: "error", questionId: q.id, questionCode: q.code, path: "settings.designRef",
        message: `${q.code} is an adaptive conjoint (ACBC) question but design “${ref}” is a ${kind} design. Create an ACBC design in Design Generators and pick it here.`,
      });
    }
    /* F4 2026-10-22: the conjoint suite — a rating-based question needs a CVA design; an ACBC design needs an ACBC question; dual-response and an in-task None do not mix */
    if (q.type === "conjoint_task" && kind === "acbc") {
      issues.push({ level: "error", questionId: q.id, questionCode: q.code, path: "settings.designRef", message: `${q.code} points at the ACBC design “${ref}”, but ACBC runs in an Adaptive CBC (ACBC) question. Change the question type to Adaptive CBC, or pick a CBC / menu / rating-based design.` });
    }
    if (q.type === "conjoint_task" && q.variant === "conjoint.cva" && kind && kind !== "cva") {
      issues.push({ level: "error", questionId: q.id, questionCode: q.code, path: "settings.designRef", message: `${q.code} is a rating-based conjoint (CVA) question but design “${ref}” is a ${kind} design — respondents would be asked to choose, not rate. Create a Rating-based conjoint (CVA) design and pick it here.` });
    }
    const dcfg = ((def.designs ?? []).find((d: any) => d.id === ref)?.config ?? {}) as { dualResponseNone?: boolean; noneOption?: boolean };
    if (q.type === "conjoint_task" && kind === "conjoint" && dcfg.dualResponseNone === true && dcfg.noneOption === true) {
      issues.push({ level: "warning", questionId: q.id, questionCode: q.code, path: "settings.designRef", message: `${q.code}'s design has both a None alternative and the dual-response question — respondents are asked about “none” twice. Regenerate it with one of them.` });
    }
  }

  /*
   * --- variables nothing ever reads ---------------------------------
   *
   * A name here that the survey does not PRODUCE is a different problem —
   * a stale override — and `lintVariables` says so precisely. Reporting it
   * twice, once inaccurately ("nothing reads it"), sends the programmer
   * looking for a reader instead of a rename.
   */
  const produced = new Set(buildVariableDictionary(def).map((v) => v.name));
  const spoken = JSON.stringify({
    q: def.questions, f: def.flow, c: def.calculations, ql: def.quotas,
    s: def.scripts, dr: def.displayRules, lf: def.listFills,
  });
  for (const v of def.variables ?? []) {
    if (!v.name || spoken.includes(v.name) || !produced.has(v.name)) continue;
    issues.push({
      level: "warning", path: `variables.${v.name}`,
      message: `Variable ${v.name} is declared but nothing reads it — no logic, piping, calculation, quota or script mentions it.`,
    });
  }

  return issues;
}

/* ============================================================ loops */

/**
 * LOOP LINT (§34's "debug before deployment", from the definition alone).
 *
 * The mistakes a loop can carry that nothing at runtime would ever announce:
 * a reference name that a token or rule spells but the loop does not declare
 * (renders empty, silently — the failure this lint exists for); a required
 * column with a hole in it; a source question asked AFTER the loop that
 * iterates over it; two nested loops with one name; a fixed count larger than
 * the source can ever supply. Errors block a release; warnings are shown.
 */
export function lintLoops(def: SurveyDefinition): LogicIssue[] {
  const issues: LogicIssue[] = [];
  const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const BUILTIN = new Set<string>(LOOP_BUILTIN_REFS);
  const questionIndex = new Map<string, number>();
  const seen: string[] = [];
  const positionOf = (nodes: (typeof def.flow)[number][]) => {
    for (const n of nodes) {
      if (n.type === "page") for (const id of n.questionIds) { if (!questionIndex.has(id)) questionIndex.set(id, seen.push(id) - 1); }
      else if ("children" in n && Array.isArray((n as any).children)) positionOf((n as any).children);
      else if (n.type === "branch") { for (const b of n.branches) positionOf(b.children); if (n.otherwise) positionOf(n.otherwise); }
    }
  };
  positionOf(def.flow);

  const walk = (nodes: (typeof def.flow)[number][], ancestors: Extract<(typeof def.flow)[number], { type: "loop" }>[]) => {
    for (const n of nodes) {
      if (n.type === "loop") {
        const at = `flow.${n.id}`;
        const push = (level: LogicIssue["level"], path: string, message: string) => issues.push({ level, path: `${at}.${path}`, message });
        const columns = n.references?.columns ?? [];
        const names = new Set(columns.map((c) => c.name));

        if (!IDENT.test(n.loopVar)) push("error", "loopVar", `Loop "${n.id}": the name "${n.loopVar}" must be an identifier — it prefixes LOOP_… variables and can be piped as {{${n.loopVar}.label}}.`);
        if (ancestors.some((a) => a.loopVar === n.loopVar)) push("error", "loopVar", `Loop "${n.loopVar}" is nested inside another loop with the same name — {{${n.loopVar}.label}} could mean either.`);
        /*
         * Nesting depth (§42). Iterations multiply, so five levels of a
         * ten-item loop is already 100 000 pages. The runtime caps each
         * loop's own item count; this is where the author finds out, because
         * a survey this shape is a mistake rather than a large survey.
         */
        if (ancestors.length + 1 > MAX_LOOP_DEPTH) {
          push("error", "nesting", `Loop "${n.loopVar}" is nested ${ancestors.length + 1} deep — at most ${MAX_LOOP_DEPTH} levels are allowed, because iterations multiply.`);
        }
        /*
         * The nest's size, from the definition alone: this loop's largest
         * possible count times each ancestor's. Unbounded sources (a count
         * from a variable) cannot be sized here and are left to the runtime
         * cap; a bounded nest that already exceeds the product cap is told
         * so, because the runtime will trim the innermost loop and the
         * author would rather know now.
         */
        if (ancestors.length) {
          const sizes = [...ancestors, n].map((l) => maxLoopIterations(def, l));
          if (sizes.every((s): s is number => typeof s === "number")) {
            const product = sizes.reduce((a, b) => a * b, 1);
            if (product > MAX_LOOP_PRODUCT) push("warning", "nesting", `Loop "${n.loopVar}" and the loops around it can produce up to ${product.toLocaleString(DEFAULT_NUMBER_LOCALE)} iterations together — the runtime stops at ${MAX_LOOP_PRODUCT.toLocaleString(DEFAULT_NUMBER_LOCALE)} and trims the innermost loop.`);
          }
        }

        // column names
        const dup = columns.map((c) => c.name).filter((c, i, a) => a.indexOf(c) !== i);
        for (const d of [...new Set(dup)]) push("error", "references.columns", `Loop "${n.loopVar}": reference column "${d}" is declared twice.`);
        for (const c of columns) {
          if (!IDENT.test(c.name)) push("error", "references.columns", `Loop "${n.loopVar}": "${c.name}" cannot be a reference column name — use letters, digits and underscores.`);
          if (BUILTIN.has(c.name)) push("error", "references.columns", `Loop "${n.loopVar}": "${c.name}" is what the item itself is called; a column cannot shadow it.`);
        }

        /* dynamic references (2026-11-10): the source must point at something that exists */
        for (const c of columns) {
          const src = c.source;
          if (!src || src.kind === "static") continue;
          if (src.kind === "answer" && !getQuestionByCodeOrVar(def, src.question)) push("error", `references.columns.${c.name}`, `Loop "${n.loopVar}": reference "${c.name}" reads the answer to "${src.question}", which is not a question in this survey.`);
          if (src.kind === "text" && !src.text.trim()) push("warning", `references.columns.${c.name}`, `Loop "${n.loopVar}": reference "${c.name}" has no text yet.`);
          if (src.kind === "calculation") {
            if (!src.expr.trim()) push("warning", `references.columns.${c.name}`, `Loop "${n.loopVar}": reference "${c.name}" has no calculation yet.`);
            else { const bad = validateExpression(src.expr); if (bad) push("error", `references.columns.${c.name}`, `Loop "${n.loopVar}": reference "${c.name}" — the calculation does not parse: ${bad}`); }
          }
          if (src.kind === "item" && (src.part === "other" || src.part === "displayed") && n.source.kind !== "question") push("warning", `references.columns.${c.name}`, `Loop "${n.loopVar}": reference "${c.name}" reads the item's Other text, but this loop's items do not come from a question — it will be ${src.part === "other" ? "empty" : "the label"}.`);
          if (src.kind === "variable" && !src.name.trim()) push("warning", `references.columns.${c.name}`, `Loop "${n.loopVar}": reference "${c.name}" names no variable.`);
        }

        // required values present for every item the source can produce
        const items = possibleLoopItems(def, n);
        if (items) {
          /* a dynamic column has no typed values — its value is resolved for each respondent */
          for (const c of columns.filter((c) => c.required && !(c.source && c.source.kind !== "static"))) {
            const missing = items.filter((it) => { const v = n.references?.values?.[it.code]?.[c.name]; return v === undefined || v === null || v === ""; });
            if (missing.length) push("warning", `references.values.${c.name}`, `Loop "${n.loopVar}": required column "${c.name}" has no value for ${missing.length === items.length ? "any item" : missing.map((m) => m.label || m.code).join(", ")}.`);
          }
          // values for codes the source cannot produce are not wrong (the source may grow) but worth a word
          const known = new Set(items.map((i) => i.code));
          const stray = Object.keys(n.references?.values ?? {}).filter((c) => !known.has(c));
          if (stray.length && n.source.kind !== "variable") push("warning", "references.values", `Loop "${n.loopVar}": reference rows for ${stray.join(", ")} match no item the source produces.`);
        } else if (maxLoopIterations(def, n) === null && (n.source.kind === "variable" || (n.source.kind === "count" && typeof n.source.count !== "number"))) {
          // a literal `count: { mode: "max" }` bounds an open-ended source, and the dictionary declares that many columns
          push("warning", "source", `Loop "${n.loopVar}": its size is not known from the definition, so no positional export columns (Q_1, Q_2, …) can be declared for questions inside it; their answers are stored per iteration and reachable by code.`);
        }

        // the source question must be asked before the loop
        if (n.source.kind === "question") {
          const q = def.questions.find((x) => x.id === (n.source as { questionId: string }).questionId);
          if (!q) push("error", "source", `Loop "${n.loopVar}" iterates over a question that does not exist.`);
          else {
            const firstInside = questionIdsInLoop(n).map((id) => questionIndex.get(id) ?? Infinity).reduce((a, b) => Math.min(a, b), Infinity);
            const srcAt = questionIndex.get(q.id);
            if (srcAt != null && srcAt > firstInside) push("error", "source", `Loop "${n.loopVar}" iterates over ${q.code}, which is asked after the loop — it will have no answer yet.`);
            if (["selected", "notSelected"].includes(n.source.filter ?? "selected") && !q.options.length && !q.carryForward) push("warning", "source", `Loop "${n.loopVar}" filters ${q.code} by selection, but ${q.code} has no options.`); /* a carried-forward list IS its options at runtime (loops.ts reads effectiveQuestion) */
          }
        }
        if (n.source.kind === "listFill" && !def.listFills.some((l) => l.id === (n.source as { listFillId: string }).listFillId)) push("error", "source", `Loop "${n.loopVar}" iterates over a List Fill that does not exist.`);

        // count vs what the source can supply
        const count = n.count ?? (n.maxIterations != null ? { mode: "max" as const, value: n.maxIterations } : undefined);
        if (count && typeof count.value === "number" && items && (count.mode === "exact" || count.mode === "min") && count.value > items.length) {
          push("warning", "count", `Loop "${n.loopVar}" wants ${count.mode === "exact" ? "exactly" : "at least"} ${count.value} iterations but the source has ${items.length} items.`);
        }
        if (n.order && (n.order.kind === "priority" || n.order.kind === "weightedRandom")) {
          if (!n.order.column) push("error", "order", `Loop "${n.loopVar}": ordering by a reference column needs a column.`);
          else if (!names.has(n.order.column)) push("error", "order", `Loop "${n.loopVar}" orders by "${n.order.column}", which is not one of its reference columns.`);
        }

        // rules and tokens inside the loop that name a column the loop lacks
        const inScope = [n, ...ancestors];
        const checkRef = (source: { kind?: string; ref: string; scope?: string }, where: string) => {
          if (source.kind !== "loop") return;
          const target = source.scope ? inScope.find((l) => l.loopVar === source.scope) : n;
          if (source.scope && !target) return push("error", where, `"${source.scope}.${source.ref}" names a loop this is not inside of.`);
          const cols = new Set((target!.references?.columns ?? []).map((c) => c.name));
          if (!BUILTIN.has(source.ref) && !cols.has(source.ref)) {
            push("error", where, `"${source.scope ?? "loop"}.${source.ref}" — loop "${target!.loopVar}" has no reference column "${source.ref}"${cols.size ? ` (it has ${[...cols].join(", ")})` : ""}. It would read as empty.`);
          }
        };
        const walkCond = (c: Condition | undefined, where: string) => {
          if (!c) return;
          if (c.type === "rule") checkRef(c.source as never, where);
          else for (const ch of c.children) walkCond(ch, where);
        };
        walkCond(n.eligibleIf, "eligibleIf");
        walkCond(n.invalidIf, "invalidIf");
        walkCond(n.skipIf, "skipIf");
        walkCond(n.breakIf, "breakIf");

        /*
         * Aggregates are variables: the name must be an identifier, unique
         * among the loop's aggregates, and over a question the loop body
         * actually asks — a typo here is a column of blanks in the export.
         */
        const aggNames = new Set<string>();
        for (const agg of n.aggregates ?? []) {
          if (!IDENT.test(agg.name)) push("error", "aggregates", `Loop "${n.loopVar}": aggregate name "${agg.name}" must be an identifier.`);
          if (aggNames.has(agg.name)) push("error", "aggregates", `Loop "${n.loopVar}": two aggregates are named "${agg.name}".`);
          aggNames.add(agg.name);
          const q = def.questions.find((x) => x.id === agg.questionRef) ?? getQuestionByCodeOrVar(def, agg.questionRef);
          if (!q) push("error", "aggregates", `Loop "${n.loopVar}": aggregate "${agg.name}" is over a question that does not exist.`);
          else if (!questionIdsInLoop(n).includes(q.id)) push("warning", "aggregates", `Loop "${n.loopVar}": aggregate "${agg.name}" is over ${q.code}, which is not inside this loop — it will only ever see one value.`);
        }

        /*
         * A List Fill runs ONCE per respondent, when its trigger is answered,
         * and reads and writes the plain answer keys. A question inside a
         * loop body is answered once per iteration under iteration keys, so
         * a List Fill that reads one as its source or count sees nothing, and
         * one that writes a destination inside the loop writes a value no
         * iteration reads. The construct for "a list per iteration" is a loop
         * whose source is the List Fill, or a loop over the question itself.
         */
        const bodyIds = new Set(questionIdsInLoop(n));
        for (const lf of def.listFills ?? []) {
          const reads: string[] = [];
          if (lf.source.kind === "question" && bodyIds.has(lf.source.questionId)) reads.push("source");
          if (lf.selection.count.kind === "question" && bodyIds.has(lf.selection.count.questionId)) reads.push("count");
          if (reads.length) push("warning", "listFill", `List Fill "${lf.name}" takes its ${reads.join(" and ")} from a question inside loop "${n.loopVar}" — a List Fill runs once per respondent and cannot see per-iteration answers. Loop over the List Fill instead, or move the question out of the loop.`);
          const dests = lf.destinations.filter((d) => bodyIds.has(d.questionId));
          if (dests.length) push("warning", "listFill", `List Fill "${lf.name}" writes ${dests.length === 1 ? "a destination" : `${dests.length} destinations`} inside loop "${n.loopVar}" — the value is written once and no iteration reads it.`);
        }

        for (const qid of questionIdsInLoop(n)) {
          const q = def.questions.find((x) => x.id === qid);
          if (!q) continue;
          /*
           * Two per-respondent mechanisms that are not per-iteration, said
           * plainly rather than discovered in the data: an AI follow-up's
           * transcript lives beside the question's plain key, so inside a
           * loop the probes asked for Apple count against Google's limit;
           * and an AI-derived variable is resolved by the server from the
           * plain answer, once.
           */
          if (q.probe) push("warning", `${q.code}.probe`, `${q.code} has an AI follow-up and sits inside loop "${n.loopVar}" — follow-ups are counted per respondent, not per iteration, so later iterations get fewer or none.`);
          if ((DESIGN_TASK_TYPES as readonly string[]).includes(q.type)) push("warning", `${q.code}.design`, `${q.code} is a design-based task inside loop "${n.loopVar}" — one design version is drawn per respondent and shown in every iteration, and the export carries one ${q.variableName}_VERSION.`);
          if (q.type === "calculated" && q.settings.expression && isServerResolvedExpression(q.settings.expression)) push("warning", `${q.code}.expression`, `${q.code} is an AI-derived variable inside loop "${n.loopVar}" — it is resolved once from the plain answer, not once per iteration.`);
          walkCond(q.displayLogic as Condition | undefined, `${q.code}.displayLogic`);
          for (const text of [q.text, q.instruction ?? ""]) {
            for (const m of text.matchAll(PIPE_TOKEN_RE)) {
              const t = parsePipeBody(m[1]);
              if (!t) continue;
              if (t.kind === "loop") checkRef({ kind: "loop", ref: t.ref, scope: t.scope }, `${q.code}.text`);
              else if (t.kind === "question" && !getQuestionByCodeOrVar(def, t.ref) && inScope.some((l) => l.loopVar === t.ref)) {
                checkRef({ kind: "loop", ref: String(t.property), scope: t.ref }, `${q.code}.text`);
              }
            }
          }
        }

        walk(n.children, [...ancestors, n]);
      } else if ("children" in n && Array.isArray((n as any).children)) {
        walk((n as any).children, ancestors);
      } else if (n.type === "branch") {
        for (const b of n.branches) walk(b.children, ancestors);
        if (n.otherwise) walk(n.otherwise, ancestors);
      }
    }
  };
  walk(def.flow, []);

  // a loop token OUTSIDE every loop renders empty — say so where it is written
  const inside = new Set(loopNodes(def).flatMap((l) => questionIdsInLoop(l.node)));
  for (const q of def.questions) {
    if (inside.has(q.id)) continue;
    for (const m of `${q.text} ${q.instruction ?? ""}`.matchAll(PIPE_TOKEN_RE)) {
      const t = parsePipeBody(m[1]);
      if (t?.kind === "loop") issues.push({ level: "warning", questionId: q.id, questionCode: q.code, path: "text", message: `${q.code} pipes ${m[0]} but is not inside a loop, so it will render empty.` });
    }
  }
  return issues;
}

/*
 * Teach `lintPipingTokens` (piping.ts) what a bare `{{NAME}}` can reach, so
 * the Studio's live, as-you-type lint and this one cannot disagree. A hook
 * rather than an import, because piping.ts sits below this file in the
 * package's load order — see `registerBareNameResolver`.
 */
registerBareNameResolver((def, name, q) => bareNameResolves(def, q, name));
