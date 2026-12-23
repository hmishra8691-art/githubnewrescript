import { hasIatBlocks, iatVariables } from "./iatScore.js";
import type { Condition, FlowNode, SurveyDefinition, Question, SkipRule } from "@rescript/schema";
import { gamificationVariables } from "./gamification.js";
import { isServerResolvedExpression } from "./aiFunctions.js";
import type { EvalContext } from "./evaluate.js";
import { evaluateCondition } from "./evaluate.js";
import type { LoopContext, ResponseState } from "./state.js";
import { getQuestion, answerKey, loopKeySuffix } from "./state.js";
import { syncOtherText } from "./otherSpecify.js";
import { syncDontKnow } from "./dontKnow.js";
import { pruneHiddenSelections } from "./visibility.js";
import { everyLoopContext, innermostLoopOf, loopContexts, loopVariables, registerIterationQuestionsResolver } from "./loops.js";
import { seededShuffle, subSeed } from "./random.js";
import { flattenVariables } from "./flatten.js";
import { evaluateExpression } from "./calc.js";
import { checkQuotas, type QuotaCounts } from "./quotas.js";
import { type EmbeddedField } from "./embedded.js";
import { applyEmbeddedFieldInFlow } from "./embeddedPiping.js";
import { prefillQuestions, maskingVariablesFor, applyPunches } from "./setExpression.js";
import { questionDependencies } from "./dependencies.js";
import { clearDerivedOnBack } from "./backClear.js";
import { applyDefaultValues } from "./defaultValue.js";
import { resolveUrlTemplate } from "./redirect.js";
import { resolveExit } from "./exitRules.js";
import { listFillHiddenDestinations } from "./listFill.js";
import { containerVisibleByRules, visibleByRules } from "./displayRules.js";
import { calcOptionsFor, noteCalcOutcome } from "./calcContext.js";
import { designSlot, designRowSlot, experimentArmSlot, randomizerSlot, seedWindow, type BalanceSlot } from "./exactBalance.js";
import { designRows, randomizerOrderKind, randomizerWeights, seededDesignRow } from "./randomizerDesign.js";
import { randomizerOrderVariable } from "./displayOrder.js";
import { applyForcedAnswers, forcedAndHidden } from "./singleOption.js";

/**
 * Survey Flow interpreter (requirement §7).
 *
 * The flow tree is compiled into a linear list of runtime steps given the
 * CURRENT response state — branches are resolved, randomizers use the
 * session seed, loops expand into iterations. Recompiling after every answer
 * keeps navigation correct even when the respondent goes back and changes
 * an earlier answer.
 */

export type RuntimeStep =
  | {
      kind: "page";
      pageId: string;
      title?: string;
      /** resolved: page → enclosing block → branding.layout.showBlockTitles */
      showTitle: boolean;
      /** block media, resolved page → enclosing block */
      mediaUrl?: string;
      questionIds: string[];
      loop?: LoopContext | null;
      sectionPath: string[];
      /** ids of every enclosing flow node — block, section, branch, loop … — outermost first */
      nodePath: string[];
      /**
       * Exact-balance slots (engine item #15) this page depends on, outermost
       * first: the exact randomizers it sits inside and the exact design
       * questions on it. Absent when there are none (every survey without the
       * setting). The Runner claims the unassigned ones before showing it.
       */
      balance?: string[];
      /**
       * S4c (RK-04): the display orders of the randomizers this page sits inside (outermost first) —
       * `ORDER_<ID>` = the children's ids in the order shown. Absent when none records (`recordOrder: false`).
       */
      orders?: { variable: string; value: string }[];
    }
  /** `loop`: the iteration the element runs in, so a piped value can read `{{loop.label}}` */
  | { kind: "embedded_data"; nodeId: string; fields: EmbeddedField[]; loop?: LoopContext | null }
  | { kind: "quota_check"; nodeId: string; quotaIds: string[]; onFull: { kind: string; url?: string } }
  | { kind: "redirect"; nodeId: string; url: string; newWindow?: boolean }
  | { kind: "end"; nodeId: string; status: "complete" | "screened" | "quota_full" | "terminated"; message?: string; redirectUrl?: string };

export function compileFlow(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts?: QuotaCounts,
  /** `onBalance`: told about every exact-balance slot on the path (exactBalance.ts) — absent, nothing changes */
  opts: { onBalance?: (slot: BalanceSlot) => void } = {},
): RuntimeStep[] {
  const steps: RuntimeStep[] = [];
  /* the exact-balance slots enclosing the node being walked (outermost first) */
  const balanceStack: string[] = [];
  /* S4c: the display orders of the randomizers enclosing the node being walked */
  const orderStack: { variable: string; value: string }[] = [];
  const ctxFor = (loop: LoopContext | null): EvalContext => ({
    def,
    state,
    loop,
    quotaCounts,
  });

  /**
   * `blockTitle` is the name of the enclosing block, if any.
   *
   * A block can hold several pages — that is how a page break inside a block
   * is expressed — and a named block shows its name as the respondent-facing
   * heading. Rather than copying that name onto every child page (state that
   * would drift the moment someone edits the JSON), an untitled page inherits
   * it here. A page with its own title still wins, so a block can name its
   * pages individually.
   */
  const surveyDefault = def.branding?.layout?.showBlockTitles ?? true;
  // the container nodes around the node being walked (see RuntimeStep.nodePath)
  const nodePath: string[] = [];
  const walk = (
    nodes: FlowNode[],
    loop: LoopContext | null,
    sectionPath: string[],
    blockTitle?: string,
    blockShowTitle?: boolean,
    blockMedia?: string,
  ): void => {
    for (const node of nodes) {
      if (node.type !== "page") nodePath.push(node.id);
      try {
      switch (node.type) {
        case "page": {
          if (!evaluateCondition(node.visibleIf, ctxFor(loop))) break;
          /*
           * The page's own `visibleIf` first, then the survey-level rules that
           * name it. Two layers on purpose: `visibleIf` belongs to the page and
           * travels with it, a named rule belongs to the survey and can be
           * added without editing the page — "hide the pricing pages in the
           * pilot" is one rule, not an edit to every page.
           */
          if (!containerVisibleByRules(def, node, ctxFor(loop))) break;
          /* exact-balance design questions on this page (#15) — only questions that ask for it */
          const pageBalance = [...balanceStack];
          for (const qid of node.questionIds) {
            const q = def.questions.find((x) => x.id === qid);
            /* S4c (RA-08): an experiment whose arm is balanced exactly — claimed at page entry by the Runner */
            if (q && q.type === "experiment" && (q.settings as { armBalance?: { exact?: boolean } } | undefined)?.armBalance?.exact) {
              const arm = experimentArmSlot(def, state, q, loop);
              if (arm) { opts.onBalance?.(arm); if (!pageBalance.includes(arm.key)) pageBalance.push(arm.key); }
              continue;
            }
            if (!q || !(q.settings as { versionBalance?: { exact?: boolean } } | undefined)?.versionBalance?.exact) continue;
            const slot = designSlot(def, state, q);
            if (!slot) continue;
            opts.onBalance?.(slot);
            if (!pageBalance.includes(slot.key)) pageBalance.push(slot.key);
          }
          steps.push({
            kind: "page",
            pageId: `${node.id}${loopKeySuffix(loop)}`,
            title: node.title ?? blockTitle,
            showTitle: node.showTitle ?? blockShowTitle ?? surveyDefault,
            mediaUrl: node.mediaUrl ?? blockMedia,
            questionIds: node.questionIds,
            loop,
            sectionPath,
            nodePath: [...nodePath],
            ...(pageBalance.length ? { balance: pageBalance } : {}),
            ...(orderStack.length ? { orders: orderStack.map((o) => ({ ...o })) } : {}),
          });
          break;
        }
        case "section":
        case "block": {
          if (!evaluateCondition(node.visibleIf, ctxFor(loop))) break;
          /*
           * Hiding a container hides everything inside it, including pages that
           * would have passed their own rules. That is the whole point of
           * naming a block — and it is why `unresolvableDisplayRules` reports a
           * rule whose `block` id is actually a section: the two read the same
           * in a rule list and behave very differently here.
           */
          if (!containerVisibleByRules(def, node, ctxFor(loop))) break;
          walk(
            node.children,
            loop,
            [...sectionPath, node.title ?? node.id],
            // a section groups pages for reporting; a block also names them
            node.type === "block" ? (node.title ?? blockTitle) : blockTitle,
            node.type === "block" ? (node.showTitle ?? blockShowTitle) : blockShowTitle,
            node.type === "block" ? (node.mediaUrl ?? blockMedia) : blockMedia,
          );
          break;
        }
        case "randomizer": {
          /*
           * Inside a loop the seed carries the iteration, the way option and
           * row randomization already do (`rand:<q>@<code>`): a randomizer in
           * a loop body draws afresh for Apple and for Google, and each draw
           * is stable for the respondent. Outside a loop the suffix is empty
           * and the seed is exactly what it was.
           */
          if (node.visibleIf && !evaluateCondition(node.visibleIf, ctxFor(loop))) break;
          const seed = subSeed(state.seed, `flow:${node.id}${loopKeySuffix(loop)}`);
          /*
           * "SHOW N OF M" PICKS FROM THE CHILDREN THAT CAN BE SHOWN. The slots
           * were drawn from every child and only then did each child's own
           * visibility apply — so a respondent for whom one concept was hidden
           * by its condition saw N − 1 concepts, not N. A child whose own
           * condition (or a display rule naming it) hides it now never takes
           * a slot. A survey with no conditional children draws exactly as
           * before.
           */
          const eligible = node.children.filter((c) => {
            const v = (c as { visibleIf?: Condition }).visibleIf;
            if (v && !evaluateCondition(v, ctxFor(loop))) return false;
            if ((c.type === "page" || c.type === "block" || c.type === "section") && !containerVisibleByRules(def, c, ctxFor(loop))) return false;
            return true;
          });
          /*
           * EVEN PRESENTATION.
           *
           * `show: N of M` with a plain shuffle gives each child an equal
           * chance per respondent, which is not the same thing as showing
           * each child equally often — over 100 respondents one concept can
           * appear 20 times and another 5, and a monadic design built on that
           * is unbalanced in exactly the way its author was trying to avoid.
           *
           * `evenPresentation` has been in the schema and the flow editor
           * since randomizers existed and `compileFlow` never read it: the
           * setting was accepted, stored, and silently ignored. It now
           * ROTATES the starting point through the children by respondent —
           * a Latin-square style offset — so consecutive respondents take
           * successive windows and, across the sample, every child is shown
           * about the same number of times. The offset comes from the seed,
           * so it is stable for a respondent and reproducible from the
           * stored response.
           *
           * (True counter-based balancing — "show whichever child has been
           * seen least" — needs the atomic server-side claim List Fill uses,
           * and belongs with the same machinery. This is the honest middle:
           * markedly more even than a shuffle, with no shared state.)
           */
          let children = seededShuffle(eligible, seed);
          const nodeKey = `${node.id}${loopKeySuffix(loop)}`;
          const orderKind = randomizerOrderKind(node);
          const rows = designRows(orderKind, node.children.length);
          /*
           * EXACT BALANCE (#15): the children were CLAIMED for this respondent
           * (least-filled, atomically, across the sample) and stored in
           * `RANDOMIZER_<ID>`. Shown in a seeded order, so position effects are
           * not baked in. Not claimed yet: the seed-derived window below stands
           * in — the Runner claims before any page of it is shown.
           *
           * S4c: a Latin square / Williams randomizer claims its ROW instead
           * (`RANDOMIZER_<ID>_ROW`); weighted children are claimed weighted.
           */
          let exactSlot: BalanceSlot | null = null;
          if (rows) {
            /* S4c (RA-06): the respondent's row of the design — claimed (exact) or seeded — gives order AND window */
            const fallbackRow = seededDesignRow(state.seed, nodeKey, rows.length);
            if (node.balance?.exact) {
              exactSlot = designRowSlot(def, state, node, rows.length, loop, fallbackRow);
              if (exactSlot) opts.onBalance?.(exactSlot);
            }
            const rowNo = Number(exactSlot?.assigned?.[0] ?? fallbackRow);
            const row = rows[(Number.isInteger(rowNo) && rowNo >= 1 && rowNo <= rows.length ? rowNo : fallbackRow) - 1]!;
            const ok = new Set(eligible.map((c) => c.id));
            const inRow = row.map((i) => node.children[i]!).filter((c) => ok.has(c.id));
            children = node.show != null && node.show < inRow.length ? inRow.slice(0, node.show) : inRow;
          } else {
            const weights = randomizerWeights(node, eligible.map((c) => c.id));
            if (node.balance?.exact) {
              const show = node.show ?? eligible.length;
              const fallbackIds = show < eligible.length ? seedWindow(eligible, show, state.seed, nodeKey, orderKind === "rotation", weights).map((c) => c.id) : [];
              exactSlot = randomizerSlot(def, state, node, eligible.map((c) => c.id), loop, fallbackIds, weights);
              if (exactSlot) opts.onBalance?.(exactSlot);
            }
            if (exactSlot?.assigned) {
              const chosen = new Set(exactSlot.assigned);
              /* a child the respondent can no longer see (Back + a changed answer) is not shown; nothing is re-claimed */
              children = seededShuffle(eligible.filter((c) => chosen.has(c.id)), seed);
            } else if (node.show != null && node.show < children.length) {
              if (weights) {
                /* S4c (RA-05): N of M in proportion to the weights, without replacement; then a seeded order */
                children = seededShuffle(seedWindow(eligible, node.show, state.seed, nodeKey, false, weights), seed);
              } else if (orderKind === "rotation") {
                const offset = Math.abs(subSeed(state.seed, `even:${node.id}${loopKeySuffix(loop)}`)) % eligible.length;
                const inOrder = eligible;
                children = Array.from({ length: node.show }, (_, i) => inOrder[(offset + i) % inOrder.length]);
                // the WINDOW is rotated for balance; the order within it is
                // still rolled, so position effects are not baked in
                children = seededShuffle(children, seed);
              } else {
                children = children.slice(0, node.show);
              }
            }
          }
          if (exactSlot) balanceStack.push(exactSlot.key);
          const recordsOrder = node.recordOrder !== false && children.length > 0;
          if (recordsOrder) orderStack.push({ variable: randomizerOrderVariable(node.id, loop), value: children.map((c) => c.id).join(",") });
          try { walk(children, loop, sectionPath, blockTitle); }
          finally { if (exactSlot) balanceStack.pop(); if (recordsOrder) orderStack.pop(); }
          break;
        }
        case "branch": {
          let matched = false;
          for (const b of node.branches) {
            if (evaluateCondition(b.when, ctxFor(loop))) {
              walk(b.children, loop, sectionPath, blockTitle);
              matched = true;
              break;
            }
          }
          if (!matched && node.otherwise) walk(node.otherwise, loop, sectionPath, blockTitle);
          break;
        }
        case "loop": {
          /*
           * Which items, in what order, how many, and what each knows about
           * itself is decided in ONE place — `loopContexts` in loops.ts — and
           * the Studio's simulator and the runtime inspector call the same
           * function. `loop` (the enclosing iteration, if this loop is nested)
           * becomes each context's `parent`, so the children below are walked
           * with the full stack rather than with the innermost item alone.
           *
           * Before this, an inner loop's context simply REPLACED the outer
           * one: every outer iteration wrote the inner loop's answers to the
           * same `q@<innerCode>` key and the last one won. The keys are now
           * the whole path, `q@<outer>@<inner>` (see `loopKeySuffix`), which a
           * single loop still spells `q@<code>` — so nothing already stored
           * moves.
           */
          const contexts = loopContexts(def, state, node, loop, quotaCounts);
          for (const iterLoop of contexts) {
            walk(node.children, iterLoop, sectionPath, blockTitle, blockShowTitle, blockMedia);
          }
          break;
        }
        case "embedded_data":
          steps.push({ kind: "embedded_data", nodeId: node.id, fields: node.fields, ...(loop ? { loop } : {}) });
          break;
        case "quota_check":
          // a check with a condition only applies to the respondents it names
          if (node.when && !evaluateCondition(node.when, ctxFor(loop))) break;
          steps.push({ kind: "quota_check", nodeId: node.id, quotaIds: node.quotaIds, onFull: node.onFull });
          break;
        case "redirect":
          if (evaluateCondition(node.when, ctxFor(loop))) {
            steps.push({
              kind: "redirect",
              nodeId: node.id,
              // tokens in the URL are resolved against the state that exists
              // when the respondent actually reaches this step
              url: resolveUrlTemplate(node.url, ctxFor(loop)),
              newWindow: node.newWindow,
            });
          }
          break;
        case "end":
          steps.push({
            kind: "end",
            nodeId: node.id,
            status: node.status,
            message: node.message,
            redirectUrl: node.redirectUrl,
          });
          break;
      }
      } finally {
        if (node.type !== "page") nodePath.pop();
      }
    }
  };

  walk(def.flow, null, []);
  // guarantee a final end step
  if (!steps.some((s) => s.kind === "end")) {
    steps.push({ kind: "end", nodeId: "__auto_end", status: "complete" });
  }
  return steps;
}

/**
 * WHO IS LOOKING. `revealHidden` is the programmer's view (the Studio preview,
 * the runtime's test mode, a test link — see `revealsHiddenQuestions`): a
 * question set `settings.hidden` is then SHOWN, so it can be seen, tested and
 * its auto-punch result read, while everything else about it — its display
 * logic, the named rules, an empty List Fill — still applies. A respondent's
 * view (the default, and every live link) never shows it. Hidden-TYPE
 * questions (hidden variable, calculated, embedded data) are never drawn in
 * either view: they have nothing to draw.
 */
export interface VisibilityOptions {
  revealHidden?: boolean;
  /** keep the questions the engine answers itself (singleOption.ts) in the list — for the code that gives those answers */
  keepForced?: boolean;
}

/** Questions actually visible on a page step (display logic + displayRules). */
export function visibleQuestions(
  def: SurveyDefinition,
  step: Extract<RuntimeStep, { kind: "page" }>,
  state: ResponseState,
  quotaCounts?: QuotaCounts,
  opts: VisibilityOptions = {},
): Question[] {
  const ctx: EvalContext = { def, state, loop: step.loop, quotaCounts };
  // a List Fill destination that received no item, configured to disappear
  // (§17). Only the rules that REMOVE the question act here; `disable` and
  // `blank` leave it on the page and are the renderer's business.
  const unusedDestinations = listFillHiddenDestinations(def, state);
  return step.questionIds
    .map((id) => getQuestion(def, id))
    .filter((q): q is Question => !!q)
    .filter((q) => q.type !== "hidden" && q.type !== "calculated" && q.type !== "embedded_data" && (opts.revealHidden || !q.settings.hidden))
    .filter((q) => evaluateCondition(q.displayLogic, ctx))
    .filter((q) => !unusedDestinations.has(q.id))
    /*
     * The named survey-level rules (§6), now shared with pages, sections,
     * blocks and the item pipeline — see `displayRules.ts` for the precedence.
     * The semantics here are unchanged: HIDE beats SHOW, and the last SHOW
     * rule decides.
     */
    .filter((q) => visibleByRules(def, "question", q.id, ctx))
    /* the only answer there is (singleOption.ts): the engine gives it, the respondent is not asked — the programmer's view still shows it */
    .filter((q) => opts.revealHidden || opts.keepForced || !forcedAndHidden(q, ctx));
}

/** Run calculations whose trigger matches; write into state.calculated. */
export function runCalculations(
  def: SurveyDefinition,
  state: ResponseState,
  trigger: "on_change" | "on_page_submit" | "on_complete",
): void {
  /*
   * The loop variables first (§24): LOOP_<VAR>_COUNT, _ITEM_<n>, _ITEM_<n>_CODE
   * and one per reference column. They are a pure function of the answers and
   * the definition, recomputed here on every trigger so a calculation, a
   * condition or a script can read `LOOP_BRAND_COUNT` the moment Q2 is
   * answered — and so `flattenVariables` below can place each iteration's
   * answers in their positional export columns.
   */
  Object.assign(state.calculated, loopVariables(def, state));
  /*
   * `MASK_<CODE>_COUNT/_LIST/_ITEM_<n>/_SOURCE/_OPERATION` (§35) — a pure
   * function of the definition and the answers, same as loop variables just
   * above, so it is recomputed on every trigger rather than cached.
   */
  Object.assign(state.calculated, maskingVariablesFor(def, state, (q) => {
    const enclosing = innermostLoopOf(def, q.id);
    return enclosing ? everyLoopContext(def, state, enclosing.node, enclosing.ancestors) : null;
  }));
  /*
   * The resolver comes from `calcOptionsFor` rather than being built here, so
   * a calculation and an `expr` condition resolve names through literally the
   * same function. Two inline copies is how one language becomes two.
   */
  const flat = flattenVariables(def, state);
  const calcOpts = calcOptionsFor(def, state);
  for (const calc of def.calculations) {
    if (calc.trigger !== trigger && !(trigger === "on_page_submit" && calc.trigger === "on_change")) continue;
    if (!evaluateCondition(calc.when, { def, state })) continue;
    try {
      const v = evaluateExpression(calc.expression, calcOpts);
      state.calculated[calc.targetVariable] = Array.isArray(v) ? v.length : (v as any);
      flat[calc.targetVariable] = state.calculated[calc.targetVariable];
      noteCalcOutcome(state, calc.targetVariable);
    } catch (e) {
      state.calculated[calc.targetVariable] = null;
      noteCalcOutcome(state, calc.targetVariable, e);
    }
  }
  // calculated-type questions with expressions
  for (const q of def.questions) {
    if (q.type === "calculated" && q.settings.expression) {
      /*
       * An AI-derived variable is evaluated by the save route, not here: the
       * browser has neither the provider nor the key. Its answer is whatever
       * the server last wrote, and recomputing it to null on every trigger
       * would erase that. Skip, and keep.
       */
      if (isServerResolvedExpression(q.settings.expression)) continue;
      /*
       * A calculated question INSIDE a loop body is one value per iteration —
       * "the score for Apple", "the score for Google" — written under the
       * iteration's key, with the expression resolving the body's questions
       * as that iteration answered them. It used to be evaluated once against
       * the bare keys and written once: the last iteration's value, under a
       * key no iteration reads.
       */
      const enclosing = innermostLoopOf(def, q.id);
      if (enclosing) {
        for (const ctx of everyLoopContext(def, state, enclosing.node, enclosing.ancestors)) {
          try {
            const v = evaluateExpression(q.settings.expression, calcOptionsFor(def, state, ctx));
            state.answers[answerKey(q.id, ctx)] = v as any;
            noteCalcOutcome(state, q.variableName);
          } catch (e) {
            /* leave unset — and say why */
            noteCalcOutcome(state, q.variableName, e);
          }
        }
        continue;
      }
      try {
        const v = evaluateExpression(q.settings.expression, calcOpts);
        state.answers[q.id] = Array.isArray(v) ? (v as any) : (v as any);
        noteCalcOutcome(state, q.variableName);
      } catch (e) {
        /* leave unset — and say why */
        noteCalcOutcome(state, q.variableName, e);
      }
    }
  }
  /*
   * S5a (GA-06, GA-07): POINTS / LEVEL / BADGES — after the calculations, so a custom points variable is this pass's
   * value; here, so the Runner and the server replay compute them the same way (gamification.ts).
   */
  if (def.gamification) Object.assign(state.calculated, gamificationVariables(def, state));
  /* S5c (SM-18): the IAT D-score of the tagged reaction-time blocks — the same pass, so Runner and replay agree (iatScore.ts) */
  if (hasIatBlocks(def)) Object.assign(state.calculated, iatVariables(def, state));
}

export interface NavigationResult {
  steps: RuntimeStep[];
  stepIndex: number;
  done: boolean;
  endStatus?: "complete" | "screened" | "quota_full" | "terminated";
  redirectUrl?: string;
  /** The redirect asked to open in a new tab rather than replace the survey. */
  redirectNewWindow?: boolean;
  triggeredSkips: { questionId: string; ruleId: string }[];
  quotaFull?: string[];
  /** the redirect rule that decided `redirectUrl`, when one did (exitRules.ts) */
  exitRuleId?: string;
  /** set when `start()` was asked to begin at a block */
  startAt?: { blockId: string; found: boolean };
}

/**
 * Evaluate skip logic for questions on the submitted page.
 *
 * Only questions the respondent was actually SHOWN may route them. A question
 * hidden by display logic (or by a named rule, or by an unfilled List Fill
 * destination) never appeared, so it has no answer, and its rules would fire
 * on that emptiness: `Q2 unanswered -> screen out` would terminate every
 * respondent for whom Q2 was correctly hidden. Reusing `visibleQuestions`
 * rather than re-deriving visibility here is deliberate — display logic and
 * skip logic must agree about what "on the page" means, and two
 * implementations of that would drift.
 */
function firstTriggeredSkip(
  def: SurveyDefinition,
  step: Extract<RuntimeStep, { kind: "page" }>,
  state: ResponseState,
  quotaCounts?: QuotaCounts,
): { rule: SkipRule; questionId: string } | null {
  const ctx: EvalContext = { def, state, loop: step.loop, quotaCounts };
  for (const q of visibleQuestions(def, step, state, quotaCounts)) {
    for (const rule of q.skipLogic) {
      if (evaluateCondition(rule.when, ctx)) return { rule, questionId: q.id };
    }
  }
  return null;
}

function findStepIndexForTarget(
  steps: RuntimeStep[],
  target: SkipRule["target"],
  fromIndex: number,
): number {
  if (target.kind === "question") {
    for (let i = fromIndex + 1; i < steps.length; i++) {
      const s = steps[i];
      if (s.kind === "page" && s.questionIds.includes(target.ref ?? "")) return i;
    }
  }
  if (target.kind === "page") {
    for (let i = fromIndex + 1; i < steps.length; i++) {
      const s = steps[i];
      if (s.kind === "page" && (s.pageId === target.ref || s.pageId.split("@")[0] === target.ref)) return i;
    }
  }
  if (target.kind === "block" || target.kind === "section") {
    for (let i = fromIndex + 1; i < steps.length; i++) {
      const s = steps[i];
      // a block / section is addressed by id (nodePath); the title match is kept for rules written against it
      if (s.kind === "page" && (s.nodePath.includes(target.ref ?? "") || s.sectionPath.includes(target.ref ?? ""))) return i;
    }
  }
  if (target.kind === "end" || target.kind === "terminate") {
    for (let i = fromIndex + 1; i < steps.length; i++) {
      if (steps[i].kind === "end") return i;
    }
  }
  return -1;
}

/**
 * Advance from the current page. Handles: calculations, skip logic, quota
 * checks, embedded data capture, redirects, terminal steps.
 */
export function advance(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts = {},
  opts: { /** the pageId of the page being submitted, when the caller knows it */ fromPageId?: string } & VisibilityOptions = {},
): NavigationResult {
  /*
   * Know WHICH page is being left, not just its index. Submitting a page can
   * change the steps in front of it — a List Fill decided on this submit gives
   * a listFill-sourced loop its items, a calculation changes a loop's count —
   * and after that the old index points at a different page. The Runner passes
   * the page it showed; otherwise the page at the stored index is taken, which
   * is right whenever nothing has shifted yet. Either way the page is found
   * again by id, so "next" keeps meaning the page after THIS one.
   */
  const leaving = compileFlow(def, state, quotaCounts)[state.stepIndex];
  /* what an answer on this page brought into view is shown too, by the time the page is left */
  if (leaving?.kind === "page") markShownQuestions(state, visibleQuestions(def, leaving, state, quotaCounts).map((x) => x.id));
  const leavingPageId = opts.fromPageId ?? (leaving?.kind === "page" ? leaving.pageId : null);
  /* a question on this page whose list became one answer long while the respondent was on it (singleOption.ts) */
  { const page = leavingPageId ? compileFlow(def, state, quotaCounts).find((x) => x.kind === "page" && x.pageId === leavingPageId) : leaving;
    if (page?.kind === "page") { settleForcedAnswers(def, state, page, quotaCounts); recordEmptySelections(def, state, page, quotaCounts); } }
  runCalculations(def, state, "on_page_submit");
  let steps = compileFlow(def, state, quotaCounts);
  const relocated = leavingPageId ? steps.findIndex((s) => s.kind === "page" && s.pageId === leavingPageId) : -1;
  let idx = relocated >= 0 ? relocated : Math.min(state.stepIndex, steps.length - 1);
  const triggeredSkips: NavigationResult["triggeredSkips"] = [];

  const current = steps[idx];
  if (current?.kind === "page") {
    const skip = firstTriggeredSkip(def, current, state, quotaCounts);
    if (skip) {
      triggeredSkips.push({ questionId: skip.questionId, ruleId: skip.rule.id });
      if (skip.rule.target.kind === "url") {
        state.status = "complete";
        return { steps, stepIndex: idx, done: true, endStatus: "complete", redirectUrl: skip.rule.target.ref, triggeredSkips, quotaFull: [] };
      }
      if (skip.rule.target.kind === "end" || skip.rule.target.kind === "terminate") {
        const status = skip.rule.target.status ?? (skip.rule.target.kind === "terminate" ? "terminated" : "complete");
        state.status = status;
        return vendorExitOf(def, state, { steps, stepIndex: steps.length - 1, done: true, endStatus: status, triggeredSkips, quotaFull: [] });
      }
      const j = findStepIndexForTarget(steps, skip.rule.target, idx);
      if (j >= 0) {
        idx = j - 1; // will ++ below
      }
    }
  }

  const result = moveForward(def, state, quotaCounts, idx + 1, triggeredSkips, opts);
  /*
   * LOGIC-04: remember the page just left so Back can return to it. Back used
   * to walk the compiled order, so a respondent who skipped p2 and p3 landed
   * on p3 when they pressed Back from p4. Page ids (not indexes) because the
   * flow is recompiled as answers change and indexes shift.
   */
  if (leavingPageId && !result.done) {
    const landed = result.steps[result.stepIndex];
    if (landed?.kind === "page" && landed.pageId !== leavingPageId) pushVisited(state, leavingPageId);
  }
  return result;
}

const VISITED_KEY = "__visited";

function visitedStack(state: ResponseState): string[] {
  const v = state.meta?.[VISITED_KEY];
  return Array.isArray(v) ? (v as string[]) : [];
}

function pushVisited(state: ResponseState, pageId: string): void {
  const stack = visitedStack(state);
  if (stack[stack.length - 1] !== pageId) stack.push(pageId);
  (state.meta ??= {})[VISITED_KEY] = stack;
  markSeen(state, pageId);
}

/*
 * EVERY PAGE EVER SHOWN, unlike the trail above, which Back (and a backward
 * section jump) trims. Section navigation's "visited" means seen, not "on the
 * current Back trail": a respondent who jumps from Polity back to History has
 * still visited Polity.
 */
const SEEN_KEY = "__seen";

/*
 * THE QUESTIONS ACTUALLY SHOWN (2026-12-09). "Was Q7 displayed?" used to be answered from Q7's own display logic
 * alone, so a question in a branch the respondent never entered — no display logic of its own, simply never reached
 * — read as displayed. The flow walk knows better: it records each question it puts on a page the respondent lands
 * on (and, when the page is left, the ones an answer on that page brought into view). The operators read this
 * record, with the pages-seen trail above standing in for the part of an interview that came before a resume
 * (the trail is saved with the response; this record, like the rest of `meta`, is not).
 */
const SHOWN_Q_KEY = "__shownQ";
export function markShownQuestions(state: ResponseState, ids: string[]): void {
  if (!ids.length) return;
  const v = state.meta?.[SHOWN_Q_KEY];
  const have = Array.isArray(v) ? (v as string[]) : [];
  for (const id of ids) if (!have.includes(id)) have.push(id);
  (state.meta ??= {})[SHOWN_Q_KEY] = have.slice(-6000);
}

/** Pages the respondent has been shown and left (and those a section jump left), in first-seen order. */
export function seenPages(state: ResponseState): string[] {
  const v = state.meta?.[SEEN_KEY];
  return Array.isArray(v) ? [...(v as string[])] : [];
}

export function markSeen(state: ResponseState, pageId: string): void {
  const v = state.meta?.[SEEN_KEY];
  const seen = Array.isArray(v) ? (v as string[]) : [];
  if (!seen.includes(pageId)) seen.push(pageId);
  (state.meta ??= {})[SEEN_KEY] = seen.slice(-2000);
}

/**
 * The visited-page stack (LOGIC-04), read-only, oldest first — what Back pops.
 * Section navigation (sectionNav.ts) reads it to decide which pages count as
 * visited and rewrites it after a jump so Back afterwards behaves.
 */
export function visitedPages(state: ResponseState): string[] {
  return [...visitedStack(state)];
}

/** Replace the visited-page stack (section navigation after a jump; a resume restoring it). */
export function setVisitedPages(state: ResponseState, pageIds: string[]): void {
  (state.meta ??= {})[VISITED_KEY] = pageIds.filter((p) => typeof p === "string").slice(-2000);
}

/**
 * Land on the step at `idx` exactly as Next lands on a page: the non-page steps
 * from there are executed, and the arrival work (pruning, prefill, defaults)
 * runs on the page that is settled on. Section navigation's forward jump —
 * the caller has already decided the step is a reachable page.
 */
export function arriveAt(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts,
  idx: number,
  view: VisibilityOptions = {},
): NavigationResult {
  return moveForward(def, state, quotaCounts, idx, [], view);
}

/**
 * Walk forward from `idx` to the next page with something to show, executing
 * every non-page step on the way (embedded data, quota checks, redirects,
 * ends). Shared by `advance` and `start`.
 */
function moveForward(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts,
  idx: number,
  triggeredSkips: NavigationResult["triggeredSkips"],
  view: VisibilityOptions = {},
): NavigationResult {
  return vendorExitOf(def, state, walkForward(def, state, quotaCounts, idx, triggeredSkips, view), quotaCounts);
}

/**
 * A VENDOR'S RESPONDENT LEAVES BY THAT VENDOR'S LINK (2026-11-11, vendorSetup.ts).
 *
 * Applied to every finished navigation that is an exit — an end, a full quota, a terminating skip rule, running
 * off the end of the flow. A study with no vendors, and a respondent who came from none, get exactly what the
 * flow said. A redirect element (`redirectNewWindow` or a step of kind "redirect") and a skip rule that jumps to
 * an address are the survey's own routing and are returned as they are.
 */
function vendorExitOf(def: SurveyDefinition, state: ResponseState, r: NavigationResult, quotaCounts?: QuotaCounts): NavigationResult {
  if (!r.done || (!def.panels?.length && !def.exitRules?.length)) return r;
  if (r.steps[r.stepIndex]?.kind === "redirect" && r.endStatus === "complete" && r.redirectUrl) return r;
  /* 2026-12-25: the survey's redirect rules are read first, then the vendor's own link, then what the end said (exitRules.ts) */
  const exit = resolveExit(def, state, { status: r.endStatus ?? "complete", current: r.redirectUrl, quotaFull: r.quotaFull, quotaCounts });
  if (exit.url === r.redirectUrl && !exit.ruleId) return r;
  const { redirectUrl: _was, ...rest } = r;
  const next = exit.url ? { ...rest, redirectUrl: exit.url } : rest;
  return exit.ruleId ? { ...next, exitRuleId: exit.ruleId } : next;
}

/**
 * Leave a page nobody had to look at (every question on it was answered by the engine): what `advance` does for a
 * submitted page — page calculations, then the first skip rule that fires — without a visit being recorded, so
 * Back passes over it.
 */
/**
 * Give the engine's answers on a page until nothing more changes: one answer can reveal the next question, whose
 * list may again be one answer long (aware of one brand → considers it → has used it → it is the main brand).
 * Called wherever an answer on the page may have changed — arriving, leaving, and after each answer while the
 * respondent is on it — so the browser, the simulator and the server replay all hold the same answers.
 * Returns whether anything changed.
 */
export function settleForcedAnswers(def: SurveyDefinition, state: ResponseState, page: Extract<RuntimeStep, { kind: "page" }>, quotaCounts: QuotaCounts = {}): boolean {
  let changed = false;
  for (let pass = 0; pass <= page.questionIds.length; pass++) {
    const before = JSON.stringify(page.questionIds.map((id) => state.answers[answerKey(id, page.loop ?? null)] ?? null));
    applyForcedAnswers(def, visibleQuestions(def, page, state, quotaCounts, { keepForced: true }), { def, state, loop: page.loop, quotaCounts });
    if (JSON.stringify(page.questionIds.map((id) => state.answers[answerKey(id, page.loop ?? null)] ?? null)) === before) break;
    changed = true;
  }
  return changed;
}

/**
 * SHOWN, AND NOTHING TICKED (2026-12-11; platform audit STAT-1). A multi-select the respondent was shown and left
 * empty used to leave no trace in the answers, so the data could not tell "asked, chose none" from "never asked",
 * and tables had to base an optional multi-select on the people who ticked something. When a page is left, each
 * multi-select on it that is in view and has no answer gets an empty list. An empty list is not an answer —
 * `answered`, required and the selection operators read it as they read no answer — it is the record that the
 * question was put to this respondent, which is what a table's base and an export's 0/1 columns need.
 *
 * Only question types whose whole answer is a list of codes: a multi-select, a multi-select dropdown, and an image
 * select that allows more than one. A grid is not touched (its answer is a record per row). A question hidden by
 * its logic is not in view and gets nothing.
 */
const LIST_ANSWER_TYPES = new Set(["multi_select", "multi_dropdown"]);
export function answersWithAList(q: Question): boolean {
  return LIST_ANSWER_TYPES.has(q.type) || (q.type === "image_select" && Number((q.settings as { maxSelections?: number } | undefined)?.maxSelections ?? 1) > 1);
}
export function recordEmptySelections(def: SurveyDefinition, state: ResponseState, page: Extract<RuntimeStep, { kind: "page" }>, quotaCounts: QuotaCounts = {}): boolean {
  let changed = false;
  for (const q of visibleQuestions(def, page, state, quotaCounts)) {
    if (!answersWithAList(q)) continue;
    const key = answerKey(q.id, page.loop ?? null);
    if (state.answers[key] === undefined || state.answers[key] === null) { state.answers[key] = []; changed = true; }
  }
  return changed;
}

function leaveAnsweredPage(
  def: SurveyDefinition, state: ResponseState, quotaCounts: QuotaCounts, steps: RuntimeStep[], idx: number,
  triggeredSkips: NavigationResult["triggeredSkips"],
): { result?: NavigationResult; next: number } {
  const page = steps[idx];
  runCalculations(def, state, "on_page_submit");
  if (page?.kind !== "page") return { next: idx + 1 };
  const skip = firstTriggeredSkip(def, page, state, quotaCounts);
  if (!skip) return { next: idx + 1 };
  triggeredSkips.push({ questionId: skip.questionId, ruleId: skip.rule.id });
  if (skip.rule.target.kind === "url") { state.status = "complete"; return { next: idx, result: { steps, stepIndex: idx, done: true, endStatus: "complete", redirectUrl: skip.rule.target.ref, triggeredSkips, quotaFull: [] } }; }
  if (skip.rule.target.kind === "end" || skip.rule.target.kind === "terminate") {
    const status = skip.rule.target.status ?? (skip.rule.target.kind === "terminate" ? "terminated" : "complete");
    state.status = status;
    return { next: idx, result: { steps, stepIndex: steps.length - 1, done: true, endStatus: status, triggeredSkips, quotaFull: [] } };
  }
  const j = findStepIndexForTarget(steps, skip.rule.target, idx);
  /* only ever forward: a rule that points back at or before this page would answer and leave it again, for ever */
  return { next: j > idx ? j : idx + 1 };
}

/** a step's identity across recompiles: a page by its id (iteration included), anything else by its node and iteration */
function stepKey(s: RuntimeStep): string {
  if (s.kind === "page") return `page:${s.pageId}`;
  const loop = (s as { loop?: LoopContext | null }).loop;
  return `${s.kind}:${s.nodeId}${loop ? loopKeySuffix(loop) : ""}`;
}

/**
 * The cursor's place in `next`: right after the step it followed in `prev` — the one just run, or passed over. If a
 * branch switched arms, whatever now follows that step is next (a new arm is entered, not skipped). If that step
 * itself is gone (the "set once" element inside the branch it closes), the cursor goes after the last step before
 * it that is still there, so nothing after the collapsed branch is passed over.
 */
function relocateStep(prev: RuntimeStep[], idx: number, next: RuntimeStep[]): number {
  if (prev === next || idx <= 0) return idx;
  const before = Math.min(idx, prev.length) - 1;
  if (before < next.length && stepKey(next[before]) === stepKey(prev[before])) return idx;
  const where = new Map<string, number[]>();
  next.forEach((s, i) => { const k = stepKey(s); const at = where.get(k); if (at) at.push(i); else where.set(k, [i]); });
  for (let k = before; k >= 0; k--) {
    const at = where.get(stepKey(prev[k]));
    if (at?.length) return at.reduce((best, i) => (Math.abs(i - k) < Math.abs(best - k) ? i : best), at[0]) + 1 + Math.max(0, idx - prev.length);
  }
  return 0;
}

function walkForward(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts,
  idx: number,
  triggeredSkips: NavigationResult["triggeredSkips"],
  view: VisibilityOptions = {},
): NavigationResult {
  let steps = compileFlow(def, state, quotaCounts);
  let guard = 0;
  while (guard++ < 10000) {
    // derived variables are coded before the flow is resolved: a branch may read them
    punchDerivedQuestions(def, state, quotaCounts);
    /*
     * Re-resolve (answers / embedded data may change) — and keep pointing at the SAME step, not the same number.
     * A step run here can remove steps BEHIND the cursor: Qualtrics' "set once" pattern, a branch "if ED.X is
     * empty" whose own embedded-data element sets X, collapses that branch — its page included — the moment the
     * element runs, and the next index then pointed two pages further on. Respondents of such a survey were moved
     * past the pages after it (found by the import equivalence check, I2, 2026-11-27: Qualtrics' TQ4–TQ6).
     */
    const next = compileFlow(def, state, quotaCounts);
    idx = relocateStep(steps, idx, next);
    steps = next;
    if (idx >= steps.length) {
      state.status = "complete";
      return { steps, stepIndex: steps.length - 1, done: true, endStatus: "complete", triggeredSkips, quotaFull: [] };
    }
    const s = steps[idx];
    if (s.kind === "page") {
      /*
       * Questions with one answer to give are answered here, before anything asks what the page shows: the
       * answer may decide a display condition on this same page, and a page left with nothing to show is
       * left the way a submitted page is — its skip logic and page calculations run (leaveAnsweredPage).
       */
      settleForcedAnswers(def, state, s, quotaCounts);
      const auto = visibleQuestions(def, s, state, quotaCounts, { keepForced: true }).filter((x) => forcedAndHidden(x, { def, state, loop: s.loop, quotaCounts }));
      const visible = visibleQuestions(def, s, state, quotaCounts);
      if (auto.length && visible.length === 0 && !view.revealHidden) {
        const left = leaveAnsweredPage(def, state, quotaCounts, steps, idx, triggeredSkips);
        if (left.result) return vendorExitOf(def, state, left.result);
        idx = left.next;
        continue;
      }
      /*
       * "Is there anything to show?" is asked of the viewer. For a respondent
       * a page holding only hidden questions is empty and is passed over —
       * no empty space, no page break caused by them. For the programmer's
       * view the same page IS shown, so the hidden question on it can be
       * seen and its punch result read. Pruning, prefill and defaults below
       * still run on the RESPONDENT'S set only: a hidden question's answer
       * belongs to its punch rules (`punchDerivedQuestions`, just above),
       * and the programmer's view must change nothing about how it is filled.
       */
      const shown = view.revealHidden ? visibleQuestions(def, s, state, quotaCounts, view) : visible;
      if (shown.length === 0) { idx++; continue; }
      state.stepIndex = idx;
      /* "was displayed" (the displayed / notDisplayed operators): the questions the respondent is now shown */
      markShownQuestions(state, visible.map((x) => x.id));
      /*
       * An answer naming something no longer offered is not an answer. A
       * respondent picks Blue, goes back, changes the answer that offered
       * Blue, and returns: the option is gone from the screen and from the
       * validator's list of what is available, so it must be gone from the
       * response too — otherwise it still counts towards min/max selections,
       * still drives other questions' logic, still fills a quota cell and
       * still leaves on the export. Only VISIBLE questions are pruned; a
       * question the respondent cannot see has not been asked to change
       * anything. Before prefill, so auto-selection can refill what it wants.
       */
      pruneHiddenSelections(def, visible, { def, state, loop: s.loop, quotaCounts }, s.loop);
      /*
       * Auto-selection runs here — once per navigation, on the questions the
       * respondent is about to see, from state that already exists. Doing it
       * during render would recompute on every keystroke and fight the
       * respondent for control of the answer.
       */
      prefillQuestions(visible, { def, state, loop: s.loop, quotaCounts },
        (q) => answerKey(q.id, s.loop));
      // a question's default value is its starting answer — after prefill, so a punch or a preselect wins
      applyDefaultValues(visible, { def, state, loop: s.loop, quotaCounts }, (q) => answerKey(q.id, s.loop));
      return { steps, stepIndex: idx, done: false, triggeredSkips, quotaFull: [] };
    }
    if (s.kind === "embedded_data") {
      // one typed capture per field: source → default → declared type
      for (const f of s.fields) {
        // a field with a `when` is captured only while it holds — "store SOURCE = panel only for panel respondents"
        if (f.when && !evaluateCondition(f.when, { def, state, loop: null, quotaCounts })) continue;
        /*
         * A Fixed value may pipe (`{{ed.LOWCAL_1}}`, `Customer: {{ed.Name}}`):
         * resolved HERE, where the element runs — fields set earlier, even
         * earlier in this element, are already in `state` — and the resolved
         * value is what is stored (embeddedPiping.ts). Every other source
         * goes through `applyEmbeddedField` exactly as before. The `when`
         * above keeps reading outside the loop, as it always has.
         */
        applyEmbeddedFieldInFlow(def, state, f, { loop: s.loop ?? null, quotaCounts });
      }
      idx++; continue;
    }
    if (s.kind === "quota_check") {
      const full = checkQuotas(def, state, quotaCounts, s.quotaIds);
      if (full.length > 0) {
        if (s.onFull.kind === "terminate") {
          state.status = "quota_full";
          return { steps, stepIndex: idx, done: true, endStatus: "quota_full", triggeredSkips, quotaFull: full };
        }
        if (s.onFull.kind === "redirect") {
          state.status = "quota_full";
          /* the over-quota link takes tokens like every other redirect (`…?rid={{response.id}}`) — it was the one that sent them literally */
          const url = s.onFull.url && s.onFull.url.includes("{{")
            ? resolveUrlTemplate(s.onFull.url, { def, state, loop: null, quotaCounts })
            : s.onFull.url;
          return { steps, stepIndex: idx, done: true, endStatus: "quota_full", redirectUrl: url, triggeredSkips, quotaFull: full };
        }
        if (s.onFull.kind === "flag") state.flags.push(...full.map((f) => `quota_full:${f}`));
      }
      idx++; continue;
    }
    if (s.kind === "redirect") {
      state.status = "complete";
      return {
        steps, stepIndex: idx, done: true, endStatus: "complete",
        redirectUrl: s.url, redirectNewWindow: s.newWindow, triggeredSkips, quotaFull: [],
      };
    }
    if (s.kind === "end") {
      state.status = s.status;
      runCalculations(def, state, "on_complete");
      return {
        steps, stepIndex: idx, done: true, endStatus: s.status,
        // an end-of-survey URL takes tokens too, so a completion can carry the
        // respondent id or a score back to the panel
        redirectUrl: s.redirectUrl
          ? resolveUrlTemplate(s.redirectUrl, { def, state, loop: null, quotaCounts })
          : undefined,
        triggeredSkips, quotaFull: [],
      };
    }
    idx++;
  }
  throw new Error("Flow did not terminate (guard exceeded)");
}

/** Step backwards to the previous visible page. */
export function goBack(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts = {},
  view: VisibilityOptions = {},
): NavigationResult {
  const steps = compileFlow(def, state, quotaCounts);
  /*
   * The visited-page stack first: Back returns to the page the respondent
   * actually came from, which is not the previous page in compiled order when
   * skip logic jumped over some. Entries that no longer exist or have nothing
   * to show (the answers that made them visible changed) are dropped; an empty
   * stack — a resumed session, a first page — falls back to compiled order.
   */
  const stack = visitedStack(state);
  const here = steps[state.stepIndex];
  const leavingPageId = here?.kind === "page" ? here.pageId : null;
  /*
   * WHAT BACK TAKES BACK (backClear.ts, 2026-11-05): once the landing page is known, everything derived on or
   * after it — punched hidden answers whose rules read the pages ahead, and every value a script wrote from
   * those pages — is cleared, so the way forward derives it again from whatever the respondent now answers.
   */
  const land = (at: number): NavigationResult => {
    clearDerivedOnBack(def, state, steps, at, leavingPageId);
    state.stepIndex = at;
    return { steps, stepIndex: at, done: false, triggeredSkips: [], quotaFull: [] };
  };
  while (stack.length > 0) {
    const pageId = stack.pop()!;
    if (here?.kind === "page" && here.pageId === pageId) continue;
    const at = steps.findIndex((s) => s.kind === "page" && s.pageId === pageId);
    const s = at >= 0 ? steps[at] : undefined;
    if (s?.kind === "page" && visibleQuestions(def, s, state, quotaCounts, view).length > 0) return land(at);
  }
  let idx = Math.min(state.stepIndex, steps.length - 1) - 1;
  while (idx >= 0) {
    const s = steps[idx];
    if (s.kind === "page" && visibleQuestions(def, s, state, quotaCounts, view).length > 0) return land(idx);
    idx--;
  }
  /*
   * NOTHING TO GO BACK TO: stay put. This used to jump to step 0, which is
   * only a page when the flow begins with one — a flow that opens with an
   * Embedded Data element (the ordinary way to capture URL parameters, and
   * every block preview that carries the embedded data on the way to its
   * block) put the respondent on a step the Runner cannot draw, a dead end
   * with "There is no page to show". The first page is the first page; Back
   * from it goes nowhere.
   */
  const stay = Math.max(0, Math.min(state.stepIndex, steps.length - 1));
  state.stepIndex = stay;
  return { steps, stepIndex: stay, done: false, triggeredSkips: [], quotaFull: [] };
}

/**
 * Is there a page before the current one that Back could reach? What the
 * Runner asks before drawing a Back button — a button that leads nowhere is
 * worse than none (block preview A44: the first page of the block must not
 * offer a Back that leaves it, or that lands on nothing).
 */
export function hasPreviousPage(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts = {},
  view: VisibilityOptions = {},
): boolean {
  const steps = compileFlow(def, state, quotaCounts);
  for (const pageId of visitedStack(state)) {
    const here = steps[state.stepIndex];
    if (here?.kind === "page" && here.pageId === pageId) continue;
    const s = steps.find((x) => x.kind === "page" && x.pageId === pageId);
    if (s?.kind === "page" && visibleQuestions(def, s, state, quotaCounts, view).length > 0) return true;
  }
  for (let idx = Math.min(state.stepIndex, steps.length - 1) - 1; idx >= 0; idx--) {
    const s = steps[idx];
    if (s.kind === "page" && visibleQuestions(def, s, state, quotaCounts, view).length > 0) return true;
  }
  return false;
}

/** First visible page for a fresh session. */
export function start(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts = {},
  opts: StartOptions = {},
): NavigationResult {
  state.stepIndex = -1;
  if (state.meta && VISITED_KEY in state.meta) delete state.meta[VISITED_KEY];
  if (state.meta && SEEN_KEY in state.meta) delete state.meta[SEEN_KEY];
  if (opts.startAt) {
    // seeded answers stand for pages already submitted, so the values those
    // submits would have derived (calculations, loop variables) exist too
    runCalculations(def, state, "on_page_submit");
    const at = findBlockStart(def, state, quotaCounts, opts.startAt);
    if (at < 0) {
      return {
        ...moveForward(def, state, quotaCounts, 0, [], opts),
        startAt: { blockId: opts.startAt, found: false },
      };
    }
    // no page precedes the start: nothing to run skip logic for, so step
    // straight into the block's first page, running whatever embedded-data or
    // quota steps sit inside the block before it
    return { ...moveForward(def, state, quotaCounts, at, [], opts), startAt: { blockId: opts.startAt, found: true } };
  }
  return advanceFrom(def, state, quotaCounts, -1, opts);
}

/**
 * PUT A RESUMING RESPONDENT BACK, ON A STEP THAT CAN ACTUALLY BE DRAWN.
 *
 * A saved `step_index` is a number, and a number is not a position: the flow
 * is recompiled against the restored answers, and the step that number now
 * names may be an `embedded_data` node, a `quota_check`, a page whose last
 * visible question has just been hidden, or nothing at all because the survey
 * got shorter. The Runner can only render a page, so an index that lands
 * anywhere else is a dead end — and it looked like a loading screen, because
 * "no page to show" and "no page YET" were the same state.
 *
 * That was the P0: the demo survey's flow begins with `ed_capture`, an
 * `embedded_data` node, so step 0 is not a page. A test session that was
 * opened and closed without answering anything saved `step_index = 0`, and
 * every later visit resumed onto it. `start()` never had the problem because
 * it walks from -1 through `moveForward`; resume restored the raw index and
 * skipped the walk entirely.
 *
 * So resume goes through the same walker as everything else. If the saved step
 * is a renderable page, that is where the respondent was and that is where
 * they stay. Otherwise `moveForward` settles from there, EXECUTING the
 * non-page steps it passes rather than jumping over them — which is why the
 * embedded data is captured on the way through instead of arriving unset and
 * making every piping reference render empty.
 *
 * There is deliberately no "resume backwards". A respondent resumes where they
 * were or later, never earlier: walking back could re-ask a page they have
 * already submitted, and a quota check they already passed.
 */
export function resumeAt(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts,
  savedIndex: number | null | undefined,
  view: VisibilityOptions = {},
): NavigationResult {
  const steps = compileFlow(def, state, quotaCounts);

  /*
   * A missing, negative or corrupt index is a fresh start, not index 0.
   * `Math.max(0, …)` used to turn -1 and NaN into "the first step", which on
   * this flow is the embedded-data node — the deadlock, arrived at from a
   * second direction.
   */
  const wanted = Number.isFinite(savedIndex as number) ? Math.trunc(savedIndex as number) : -1;
  if (wanted < 0) return advanceFrom(def, state, quotaCounts, -1, view);

  const target = Math.min(wanted, steps.length - 1);
  const at = target >= 0 ? steps[target] : undefined;
  if (at?.kind === "page" && visibleQuestions(def, at, state, quotaCounts, view).length > 0) {
    state.stepIndex = target;
    return { steps, stepIndex: target, done: false, triggeredSkips: [], quotaFull: [] };
  }

  /*
   * Not renderable. Settle forward from here — not from the beginning, which
   * would re-run quota checks the respondent has already passed and re-ask
   * pages they have already answered.
   */
  return moveForward(def, state, quotaCounts, Math.max(0, target), [], view);
}

export interface StartOptions extends VisibilityOptions {
  /**
   * Begin at the first page of this block / section (a flow node id) instead
   * of the survey's first page — "Preview block". The rest of the survey runs
   * exactly as it would have: the same compiled flow, the same logic, piping,
   * masking, page breaks and punching, just entered later. Answers to earlier
   * questions may be seeded into `state.answers` beforehand.
   */
  startAt?: string;
}

/**
 * Index of the first step inside `blockId`, with the flow compiled against the
 * current answers; -1 when the block is not reachable — hidden by its own
 * display logic, inside a branch that does not match, or simply not a node.
 */
export function findBlockStart(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts,
  blockId: string,
): number {
  const steps = compileFlow(def, state, quotaCounts);
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.kind === "page" && (s.nodePath.includes(blockId) || s.pageId === blockId || s.pageId.startsWith(`${blockId}@`))) return i;
  }
  return -1;
}

function advanceFrom(
  def: SurveyDefinition,
  state: ResponseState,
  quotaCounts: QuotaCounts,
  fromIndex: number,
  view: VisibilityOptions = {},
): NavigationResult {
  state.stepIndex = fromIndex;
  return advance(def, state, quotaCounts, view);
}

export function setAnswer(
  def: SurveyDefinition,
  state: ResponseState,
  questionId: string,
  value: unknown,
  loop?: LoopContext | null,
): void {
  state.answers[answerKey(questionId, loop ?? null)] = value as any;
  /*
   * "Other, specify" text belongs to the selection that opened the box. A
   * respondent who unticks Other and picks Blue instead used to leave their
   * abandoned text in the response for ever — exported, analysed, and shown
   * again on the way back. One door in, one place to tidy up.
   */
  const q = getQuestion(def, questionId);
  if (q) syncOtherText(state, q, loop ?? null);
  /* "I don't know" and an answer are never stored together: a value clears the choice beside it (dontKnow.ts) */
  if (q) syncDontKnow(state, q, loop ?? null);
  runCalculations(def, state, "on_change");
}

/*
 * Tell the loop simulator how to decide which questions an iteration shows
 * (§39). Registered rather than imported, because `loops.ts` is imported by
 * this module and importing back would close the cycle — the same reason
 * `carryforward.ts` registers its resolvers with `piping.ts`.
 *
 * `visibleQuestions` is the runtime's own function, so what the simulator
 * lists and what the respondent is shown cannot drift apart.
 */
registerIterationQuestionsResolver((def, state, questionIds, loop) =>
  visibleQuestions(
    def,
    { kind: "page", pageId: "__sim", showTitle: false, questionIds, loop, sectionPath: [], nodePath: [] },
    state,
  ).map((q) => ({ id: q.id, code: q.code })),
);


/**
 * CODING DERIVED VARIABLES. A hidden variable — "if Q3 = 1 code SEGMENT as 2"
 * — is never on a page, so the page-arrival prefill (which only reaches the
 * questions a respondent is shown) never ran its punch rules and it stayed
 * empty. Every navigation step now runs the rules of the questions nobody is
 * asked (hidden variables, calculated questions, anything set hidden), from
 * the answers so far, before the flow is resolved and before completion.
 * Loop-scoped copies are the page prefill's to fill.
 */
export function punchDerivedQuestions(def: SurveyDefinition, state: ResponseState, quotaCounts: QuotaCounts = {}): string[] {
  const derived = def.questions.filter((q) => q.punches?.length && (q.type === "hidden" || q.type === "calculated" || q.settings?.hidden));
  if (!derived.length) return [];
  return prefillQuestions(derived, { def, state, loop: null, quotaCounts }, (q) => answerKey(q.id, null));
}


const isDerivedQuestion = (q: Question) => q.type === "hidden" || q.type === "calculated" || !!q.settings?.hidden;

/**
 * A SAME-PAGE ANSWER CHANGE, AND EVERYTHING DOWNSTREAM OF IT.
 *
 * "Q32 is 2–3 → SEGMENT (hidden) = Medium" and "SEGMENT = Medium → punch
 * Q33.Medium", with Q32 and Q33 on one page: the respondent types 2 and
 * Medium must be ticked. The page handler recomputed only the punches of
 * questions ON THE PAGE that read the answered question DIRECTLY — the hidden
 * SEGMENT is not on the page and Q33 does not read Q32, so nothing happened
 * until the next page arrival (the 30-09 report: the option shows, by display
 * logic, but is never punched).
 *
 * Now a change propagates: every punched question — the page's, and every
 * derived (hidden / calculated) question in the survey — whose dependencies
 * include something that just changed is recomputed, and anything whose
 * answer that changes becomes a change in turn, until nothing moves. The
 * number of passes is bounded by the number of punched questions, so a cycle
 * the linter would have reported cannot spin.
 *
 * Returns the questions whose answer it changed.
 */
export function recomputePunchesAfterChange(
  def: SurveyDefinition,
  state: ResponseState,
  changedId: string,
  pageQuestions: Question[],
  ctx: EvalContext,
  pageLoop: LoopContext | null = null,
): string[] {
  const touched = repunchAfterChange(def, state, changedId, pageQuestions, ctx, pageLoop);
  /* the answer just given may have left another question on this page with one answer to give (singleOption.ts) */
  const page = compileFlow(def, state, ctx.quotaCounts ?? {})[state.stepIndex];
  if (page?.kind === "page" && page.questionIds.includes(changedId)) {
    const before = new Map(page.questionIds.map((id) => [id, JSON.stringify(state.answers[answerKey(id, pageLoop)] ?? null)]));
    if (settleForcedAnswers(def, state, page, ctx.quotaCounts ?? {})) {
      for (const id of page.questionIds) if (id !== changedId && JSON.stringify(state.answers[answerKey(id, pageLoop)] ?? null) !== before.get(id)) { touched.push(id); touched.push(...repunchAfterChange(def, state, id, pageQuestions, ctx, pageLoop)); }
    }
  }
  return [...new Set(touched)];
}

function repunchAfterChange(
  def: SurveyDefinition,
  state: ResponseState,
  changedId: string,
  pageQuestions: Question[],
  ctx: EvalContext,
  pageLoop: LoopContext | null = null,
): string[] {
  const onPage = new Set(pageQuestions.map((q) => q.id));
  const candidates = [
    ...pageQuestions.filter((q) => q.punches?.length),
    ...def.questions.filter((q) => q.punches?.length && isDerivedQuestion(q) && !onPage.has(q.id)),
  ];
  if (!candidates.length) return [];
  const deps = new Map(candidates.map((q) => [q.id, questionDependencies(def, q)]));
  const touched: string[] = [];
  let changed = new Set([changedId]);
  for (let pass = 0; pass <= candidates.length && changed.size; pass++) {
    const next = new Set<string>();
    for (const q of candidates) {
      if (q.id === changedId) continue; // never re-punch the answer the respondent is giving
      const d = deps.get(q.id)!;
      if (![...changed].some((id) => d.has(id))) continue;
      const loop = onPage.has(q.id) ? pageLoop : null;
      const key = answerKey(q.id, loop);
      const before = JSON.stringify(state.answers[key] ?? null);
      applyPunches(q, onPage.has(q.id) ? ctx : { ...ctx, loop: null }, (qq) => answerKey(qq.id, loop));
      if (JSON.stringify(state.answers[key] ?? null) !== before) { next.add(q.id); touched.push(q.id); }
    }
    changed = next;
  }
  return [...new Set(touched)];
}
