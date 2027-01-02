import type { Question, SurveyDefinition } from "@rescript/schema";
import { effectiveResponseModel, resolveVariant } from "@rescript/schema";
import { gridAxes, gridScaleOptions } from "./gridAxes.js";

/**
 * IS EACH QUESTION WHAT IT SAYS IT IS? — CHECKED ON THE DEFINITION, BY RULE (2027-01-01).
 *
 * Two faults reached respondents because nothing compared a question's declared type with what it carried:
 *
 *   · a Numeric Matrix whose first column was a single-select column (a type change had moved the old scale into
 *     one "single" column), under a chip in the Studio that printed the grid's allowed type instead of the column's;
 *   · single-select grids showing "Option 1 · Option 2 · Option 3" across the top: a hidden column left by a type
 *     change held the starter options, and the respondent's grid read that column before the author's own scale.
 *
 * Both are now corrected where they arose (`migrateQuestionType`, the renderer's reading order). This module is
 * what keeps them from coming back unnoticed, from any source — an import, an older definition, an AI proposal,
 * a hand-edited JSON: it states, per question, every disagreement between identity and content that can be decided
 * without a browser. No model is asked anything.
 *
 * Each finding says what was expected, what is there, and what corrects it. `fixable` findings are the ones
 * `migrateQuestionType(q, its own type)` repairs — the same one-click correction the Studio's properties panel offers.
 */
export type IntegrityRule =
  | "variant-unknown" | "variant-type" | "column-type" | "scale-on-column" | "scale-shadowed" | "scale-missing"
  | "columns-missing" | "rows-missing" | "duplicate-code" | "duplicate-column" | "empty-label" | "starter-label";
export interface IntegrityFinding {
  questionId: string;
  code: string;
  /** what the question is declared to be, in the registry's words */
  questionType: string;
  severity: "error" | "warning" | "info";
  rule: IntegrityRule;
  expected: string;
  actual: string;
  message: string;
  correction: string;
  fixable: boolean;
}

const plain = (s: unknown): string => String(s ?? "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
/** the labels a freshly created question is seeded with; a survey about to be fielded should have none left */
const STARTER = /^(?:option|column|row|choice|statement|item|attribute)\s+\d+$/i;

export function questionIntegrity(q: Question): IntegrityFinding[] {
  const out: IntegrityFinding[] = [];
  const variant = resolveVariant(q.variant ?? undefined);
  const typeName = variant ? `${variant.name} (${q.type})` : q.type;
  const add = (f: Omit<IntegrityFinding, "questionId" | "code" | "questionType">) => out.push({ questionId: q.id, code: q.code, questionType: typeName, ...f });

  /* --- identity: the variant decides the component drawn, the type decides how the answer is stored, checked and analysed */
  if (q.variant && !variant) {
    add({ severity: "warning", rule: "variant-unknown", expected: "a variant this platform knows", actual: `variant "${q.variant}"`, fixable: false,
      message: `${q.code} names the variant "${q.variant}", which this platform does not know; it is drawn as a plain ${q.type} question.`,
      correction: "Choose the question's type again from the type picker." });
  } else if (variant && variant.baseType !== q.type && !(variant.altBaseTypes ?? []).includes(q.type)) {
    add({ severity: "warning", rule: "variant-type", expected: `${variant.name} stored as ${[variant.baseType, ...(variant.altBaseTypes ?? [])].join(" or ")}`, actual: `stored as ${q.type}`, fixable: false,
      message: `${q.code} is drawn as ${variant.name} but stored as ${q.type}: the respondent's control and the stored answer (its validation, analysis and export) follow different types.`,
      correction: `Choose the type again from the type picker — ${variant.name} to keep the control, or the plain ${q.type} type to keep the data shape.` });
  }

  const model = effectiveResponseModel(q);
  const axes = gridAxes(q);
  const cols = q.columns ?? [];
  const categorical = model === "per_row" && (q.type === "matrix_single" || q.type === "matrix_multi");

  /* --- a cell grid: every column is of a type the grid allows, and there is at least one */
  if (model === "cells") {
    const allowed = variant?.columnTypes;
    for (const c of cols) {
      if (allowed?.length && !allowed.includes(String(c.responseType))) {
        add({ severity: "error", rule: "column-type", expected: `${allowed.join(" / ")} columns`, actual: `column “${plain(c.label) || c.id}” is ${c.responseType}`, fixable: true,
          message: `${q.code} is a ${variant!.name}, but its column “${plain(c.label) || c.id}” is a ${c.responseType} column: respondents get a ${c.responseType} control there, and its answers are stored and analysed as ${c.responseType}, not ${allowed[0]}.`,
          correction: `Make the column ${allowed[0]} (Properties → “Apply this correction”, or “Make it ${allowed[0]}” beside the column).` });
      }
    }
    if (!cols.length && variant?.renderer !== "summatrix" && variant?.renderer !== "spreadsheet") {
      add({ severity: "error", rule: "columns-missing", expected: "at least one column", actual: "no columns", fixable: false,
        message: `${q.code} is a ${variant?.name ?? "cell grid"} with no columns: there is nothing to answer.`, correction: "Add a column." });
    }
    const seen = new Set<string>();
    for (const c of cols) { if (seen.has(c.id)) add({ severity: "error", rule: "duplicate-column", expected: "every column id once", actual: `two columns with the id "${c.id}"`, fixable: false, message: `${q.code} has two columns with the id "${c.id}": their answers overwrite each other.`, correction: "Remove one of the columns and add it again." }); seen.add(c.id); }
  }

  /* --- a single- / multi-select grid: its scale is `options`; a column holds nothing it reads */
  if (categorical) {
    const own = q.options ?? [];
    const onColumn = cols[0]?.options ?? [];
    if (!own.length && onColumn.length) {
      add({ severity: "warning", rule: "scale-on-column", expected: "the scale in the question's options", actual: `the scale (${onColumn.length} points) on a hidden column`, fixable: true,
        message: `${q.code} keeps its ${onColumn.length}-point scale on a hidden column rather than in its options; the option editor shows an empty scale although respondents see ${onColumn.length} points.`,
        correction: "Properties → “Apply this correction” moves the scale into the options; nothing a respondent sees changes." });
    } else if (own.length && cols.length) {
      const differs = onColumn.length > 0 && JSON.stringify(onColumn.map((o) => [String(o.code), plain(o.label)])) !== JSON.stringify(own.map((o) => [String(o.code), plain(o.label)]));
      add({ severity: differs ? "warning" : "info", rule: "scale-shadowed", expected: "one scale", actual: `${own.length} options and ${cols.length} leftover column${cols.length === 1 ? "" : "s"}${differs ? ` holding a different list (${onColumn.map((o) => plain(o.label)).slice(0, 4).join(", ")}${onColumn.length > 4 ? ", …" : ""})` : ""}`, fixable: true,
        message: `${q.code} carries ${cols.length} column${cols.length === 1 ? "" : "s"} left by an earlier question type${differs ? `, holding a different list from its scale. Respondents now see the ${own.length} options; before 1 January 2027 they saw the column's list` : ""}.`,
        correction: "Properties → “Remove leftover fields”." });
    } else if (!own.length && !q.carryForward) {
      add({ severity: "error", rule: "scale-missing", expected: "a scale of at least two points", actual: "no options", fixable: false,
        message: `${q.code} is a ${variant?.name ?? "grid"} with no scale: each row has nothing to choose.`, correction: "Add the scale's points as options." });
    }
  }
  if ((model === "per_row" || model === "cells") && axes.isGrid && !(q.rows ?? []).length && !(q as { rowSource?: unknown }).rowSource && !q.carryForward && variant?.renderer !== "spreadsheet") {
    add({ severity: "warning", rule: "rows-missing", expected: "at least one row", actual: "no rows", fixable: false,
      message: `${q.code} is a grid with no rows of its own${q.rowMask ? " (its rows may be filled from another question at run time)" : ""}.`, correction: "Add rows, or check where its rows come from." });
  }

  /* --- every list: codes once, labels present, starter labels replaced */
  const lists: [string, { key: string; label: unknown }[]][] = [
    [categorical ? "scale point" : "option", (categorical ? gridScaleOptions(q) : (q.options ?? [])).map((o) => ({ key: String(o.code), label: o.label }))],
    ["row", (q.rows ?? []).map((r) => ({ key: String(r.code), label: r.label }))],
    ["column", model === "cells" ? cols.map((c) => ({ key: c.id, label: c.label })) : []],
  ];
  for (const [what, items] of lists) {
    const seen = new Set<string>(); const dup = new Set<string>();
    for (const it of items) { if (seen.has(it.key)) dup.add(it.key); seen.add(it.key); }
    if (dup.size && what !== "column") {
      add({ severity: "error", rule: "duplicate-code", expected: `every ${what} code once`, actual: `code ${[...dup].join(", ")} used more than once`, fixable: false,
        message: `${q.code} has ${what}s sharing a code (${[...dup].join(", ")}): their answers cannot be told apart in the data.`, correction: `Give each ${what} its own code.` });
    }
    const blank = items.filter((it) => !plain(it.label)).length;
    if (blank && !(what === "option" && !items.length)) {
      add({ severity: "warning", rule: "empty-label", expected: `a label on every ${what}`, actual: `${blank} ${what}${blank === 1 ? "" : "s"} with no label`, fixable: false,
        message: `${q.code}: ${blank} ${what}${blank === 1 ? " has" : "s have"} no label; respondents see a control with nothing beside it.`, correction: `Label the ${what}${blank === 1 ? "" : "s"}.` });
    }
    const starter = items.filter((it) => STARTER.test(plain(it.label)));
    if (starter.length && starter.length === items.length && items.length > 0) {
      add({ severity: "info", rule: "starter-label", expected: `${what} labels written for this study`, actual: `all ${items.length} still the starter labels (${plain(starter[0]!.label)}, …)`, fixable: false,
        message: `${q.code}: its ${what}s are still the labels it was created with (${starter.slice(0, 3).map((x) => plain(x.label)).join(", ")}${starter.length > 3 ? ", …" : ""}).`, correction: `Replace them before fielding, if they are not meant.` });
    }
  }
  return out;
}

export interface SurveyIntegrity { questions: number; findings: IntegrityFinding[]; counts: { error: number; warning: number; info: number } }
export function surveyIntegrity(def: SurveyDefinition): SurveyIntegrity {
  const findings = def.questions.flatMap((q) => questionIntegrity(q));
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  const order = ["error", "warning", "info"];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { questions: def.questions.length, findings, counts };
}
