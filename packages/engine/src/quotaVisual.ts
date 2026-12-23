import { effectiveResponseModel, type Condition, type ConditionRule, type Question, type Quota, type QuotaCell, type SurveyDefinition } from "@rescript/schema";

/**
 * THE VISUAL QUOTA BUILDER — its logic, with no screen and no second engine (2026-12-22).
 *
 * A quota is, and stays, a list of cells, each with a condition. That is what the runtime counts and routes on,
 * and nothing here changes it. The visual builder is another way of WRITING those cells: pick questions, tick
 * options, nest one question under an option of another, cross a question with everything there is. This module
 * is the translation in both directions:
 *
 *   cells  ->  tree     `quotaToTree`: what the builder draws. Derived from the cells every time, never stored,
 *                       so the two modes cannot drift apart: there is only one thing to be in sync with.
 *   edit   ->  cells    `addOptions`, `crossWith`, `removeNode`, `setNodeCodes`: each returns a new list of cells.
 *
 * THE SHAPE. A cell the builder can draw is a PATH: "Gender is Female" AND "Age is 25–34" AND "Employed". Cells
 * that start the same way share their beginning, which makes a tree; every LEAF of the tree is one cell.
 *
 *   Gender = Female ─┬─ Age = 18–24      cell  "Female · 18–24"
 *                    └─ Age = 25–34      cell  "Female · 25–34"
 *   Gender = Male                        cell  "Male"
 *
 * A cross quota is the tree in which every branch is split the same way; a nested quota is one in which only some
 * are. A step may hold several options ("25–34 or 35–44"), which is how options are combined into one cell.
 *
 * A STEP IS ONE OF A FEW PLAIN SENTENCES about one question (extended 2026-12-23):
 *   options   "is one of these"   (the ordinary step)      "is none of these"      "chose all of these" (multi-select)
 *   a number  "from 18 to 24"     "65 or more"             "up to 17"              (both ends included)
 *   a date    "from … to …"       "on or after …"          "on or before …"
 *   text      "contains …"        "is exactly …"
 *
 * WHAT IT CANNOT DRAW IS KEPT, UNTOUCHED. A cell whose condition is anything else (an OR across two questions, a
 * NOT around a group, a strict "greater than", a grid row, a calculated value) is returned in `advanced` and shown
 * as a card that opens in the existing editor. No edit made here reads, rewrites or reorders such a cell.
 *
 * COUNTERS. Counts are kept per cell id. A cell whose meaning changes gets a NEW id, so it never inherits the
 * count of the cell it replaced ("Female" split into two age groups is two new cells starting at zero, and
 * "Recount from data" fills them). A cell that is only relabelled or re-limited keeps its id.
 */

export type VisualKind = "single" | "multi" | "number" | "date" | "text";

/**
 * A question the builder can use: one coded answer (single), a set of them (multi), one number, one date, or one
 * line of text. A grid, a ranking, a list of fields, a time of day: not here (one answer per row, or no plain
 * sentence to say about it).
 */
export function visualKind(q: Pick<Question, "type" | "variant" | "options"> | undefined | null): VisualKind | null {
  if (!q) return null;
  const model = effectiveResponseModel(q as { type: string; variant?: string | null });
  if (model === "single_choice") return q.options?.length ? "single" : null;
  if (model === "multiple_choice") return q.options?.length ? "multi" : null;
  if (model === "numeric") return "number";
  if (model === "text") return q.type === "date" ? "date" : q.type === "time" ? null : "text";
  return null;
}
const isChoice = (k: VisualKind | null): k is "single" | "multi" => k === "single" || k === "multi";

export interface VisualQuestion { id: string; code: string; text: string; kind: VisualKind; options: { code: string; label: string }[] }

/** The questions offered in the builder's panel, and the ones that are not, each with the reason. */
export function visualQuestions(def: Pick<SurveyDefinition, "questions">): { usable: VisualQuestion[]; unusable: { id: string; code: string; why: string }[] } {
  const usable: VisualQuestion[] = [], unusable: { id: string; code: string; why: string }[] = [];
  for (const q of def.questions) {
    const kind = visualKind(q);
    if (kind) {
      usable.push({ id: q.id, code: q.code, text: plain(q.text) || q.code, kind, options: (q.options ?? []).map((o) => ({ code: String(o.code), label: plain(o.label) || String(o.code) })) });
    } else if ((q.options?.length ?? 0) > 0 || /numeric|text|time|matrix|rank|grid|allocation|list/.test(String(q.type))) {
      unusable.push({ id: q.id, code: q.code, why: q.type === "time" ? "a time of day: write that condition in Advanced logic"
        : /matrix|grid|rank/.test(String(q.type)) ? "a grid or ranking: one answer per row, so there is no single answer to build on"
        : "it holds several answers at once, so there is no single answer to build on" });
    }
  }
  return { usable, unusable };
}
const plain = (s: unknown): string => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/* ------------------------------------------------------------ a step, and the rule it is */

/**
 * One step of a path: a question and what is said about its answer. For a question with options, `codes` are the
 * options (kept sorted, so two steps compare by value) and `mode` says how: any of them (the default), none of
 * them, or all of them. For a number or a date, `range` (either end may be open; both are included). For text,
 * `text`. `codes` is empty for those.
 */
export interface VisualStep {
  questionId: string;
  codes: string[];
  mode?: "none" | "all";
  range?: { min?: string; max?: string };
  text?: { op: "contains" | "eq"; value: string };
}
/** What a caller hands in for one new cell: a list of option codes, or the rest of a step. */
export type StepInput = readonly string[] | Omit<VisualStep, "questionId" | "codes"> & { codes?: readonly string[] };

const norm = (codes: readonly (string | number)[]): string[] => [...new Set(codes.map(String))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
export const stepKey = (s: VisualStep) => `${s.questionId}${s.mode === "none" ? "!=" : s.mode === "all" ? "==" : "="}${s.codes.join("|")}${s.range ? `[${s.range.min ?? ""}..${s.range.max ?? ""}]` : ""}${s.text ? `~${s.text.op}:${s.text.value}` : ""}`;
const sameStep = (a: VisualStep, b: VisualStep) => stepKey(a) === stepKey(b);
const toStep = (questionId: string, input: StepInput): VisualStep => {
  if (Array.isArray(input)) return { questionId, codes: norm(input as string[]) };
  const i = input as Exclude<StepInput, readonly string[]>;
  const step: VisualStep = { questionId, codes: norm(i.codes ?? []) };
  if (i.mode === "none" || (i.mode === "all" && step.codes.length > 1)) step.mode = i.mode;
  if (i.range) { const min = clean(i.range.min), max = clean(i.range.max); step.range = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) }; }
  if (i.text) step.text = { op: i.text.op === "eq" ? "eq" : "contains", value: String(i.text.value ?? "").trim() };
  return step;
};
const clean = (v: unknown): string | undefined => { const t = v === null || v === undefined ? "" : String(v).trim(); return t === "" ? undefined : t; };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isNum = (v: string) => v !== "" && Number.isFinite(Number(v));
export const visualPathKey = (p: readonly VisualStep[]) => p.map(stepKey).join(" & ");

/**
 * The rule a step is. The operators are the ones the existing editor writes and the linter accepts for each kind:
 *   one option              "selected"     (single and multi alike: "Female is selected")
 *   several, single-select  "in"           (the one answer is one of these)
 *   several, multi-select   "containsAny"  (at least one of these is among the answers)
 */
export function stepToRule(step: VisualStep, kind: VisualKind): ConditionRule {
  const source = { kind: "question" as const, ref: step.questionId };
  const rule = (operator: string, value: unknown, value2?: unknown) => ({ type: "rule", source, operator, value, ...(value2 !== undefined ? { value2 } : {}) }) as ConditionRule;
  if (step.range) {
    /* a number is written as a number, a date as the day it is; both ends are included, as "between" has always been */
    const v = (x: string) => (kind === "number" ? Number(x) : x);
    const { min, max } = step.range;
    if (min !== undefined && max !== undefined) return rule("between", v(min), v(max));
    return min !== undefined ? rule("gte", v(min)) : rule("lte", v(max ?? ""));
  }
  if (step.text) return rule(step.text.op === "eq" ? "eq" : "contains", step.text.value);
  const codes = norm(step.codes);
  /*   none of these:  one option "is not selected"; several "is not one of" (single) / "chose none of" (multi)
   *   all of these:   "chose all of" (multi-select only; one option is simply "selected") */
  if (step.mode === "none") return codes.length === 1 ? rule("notSelected", codes[0]) : rule(kind === "multi" ? "containsNone" : "notIn", codes);
  if (step.mode === "all" && codes.length > 1) return rule("containsAll", codes);
  if (codes.length === 1) return rule("selected", codes[0]);
  return rule(kind === "multi" ? "containsAny" : "in", codes);
}

/** The step a rule is, or null when the rule is not one the builder writes. Read strictly: a rule it does not fully understand is not guessed at. */
export function ruleToStep(rule: Condition, byId: ReadonlyMap<string, Question>): VisualStep | null {
  if (!rule || rule.type !== "rule") return null;
  const src = rule.source as Record<string, unknown>;
  if (src.kind !== "question" || typeof src.ref !== "string") return null;
  /* anything beyond "this question": a row, a column, a loop, a count */
  for (const k of Object.keys(src)) if (k !== "kind" && k !== "ref" && src[k] !== undefined && src[k] !== null) return null;
  const q = byId.get(src.ref);
  const kind = visualKind(q);
  if (!q || !kind) return null;
  const r = rule as ConditionRule;
  const plain = (v: unknown): string | null => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" && v.trim() !== "" ? v.trim() : null);
  if (kind === "number" || kind === "date") {
    const fits = (v: string | null): v is string => v !== null && (kind === "number" ? isNum(v) : DAY.test(v));
    const a = plain(r.value), b = plain(r.value2);
    if ((r.operator === "between" || (kind === "date" && r.operator === "dateBetween")) && fits(a) && fits(b)) return { questionId: q.id, codes: [], range: { min: a, max: b } };
    if (r.value2 !== undefined && r.value2 !== null) return null;
    if (r.operator === "eq" && kind === "number" && fits(a)) return { questionId: q.id, codes: [], range: { min: a, max: a } };
    if (r.operator === "gte" && fits(a)) return { questionId: q.id, codes: [], range: { min: a } };
    if (r.operator === "lte" && fits(a)) return { questionId: q.id, codes: [], range: { max: a } };
    return null;
  }
  if (kind === "text") {
    if ((r.operator !== "contains" && r.operator !== "eq") || typeof r.value !== "string" || !r.value.trim() || (r.value2 !== undefined && r.value2 !== null)) return null;
    return { questionId: q.id, codes: [], text: { op: r.operator, value: r.value.trim() } };
  }
  const known = new Set((q.options ?? []).map((o) => String(o.code)));
  const take = (v: unknown): string[] | null => {
    const list = Array.isArray(v) ? v : [v];
    if (!list.length || list.some((x) => (typeof x !== "string" && typeof x !== "number") || !known.has(String(x)))) return null;
    return norm(list as (string | number)[]);
  };
  if ((rule as ConditionRule).value2 !== undefined && (rule as ConditionRule).value2 !== null) return null;
  const op = rule.operator;
  let codes: string[] | null = null;
  let mode: VisualStep["mode"];
  if (op === "selected" && !Array.isArray(rule.value)) codes = take(rule.value);
  else if (op === "in" && kind === "single" && Array.isArray(rule.value)) codes = take(rule.value);
  else if (op === "containsAny" && kind === "multi" && Array.isArray(rule.value)) codes = take(rule.value);
  else if (op === "notSelected" && !Array.isArray(rule.value)) { codes = take(rule.value); mode = "none"; }
  else if (op === "notIn" && kind === "single" && Array.isArray(rule.value)) { codes = take(rule.value); mode = "none"; }
  else if (op === "containsNone" && kind === "multi" && Array.isArray(rule.value)) { codes = take(rule.value); mode = "none"; }
  else if (op === "containsAll" && kind === "multi" && Array.isArray(rule.value) && rule.value.length > 1) { codes = take(rule.value); mode = "all"; }
  return codes ? { questionId: q.id, codes, ...(mode ? { mode } : {}) } : null;
}

/** The path a cell's condition is, or null when the builder cannot draw it. An empty AND is the empty path: a cell that counts everyone. */
export function pathOf(when: Condition | undefined | null, byId: ReadonlyMap<string, Question>): VisualStep[] | null {
  if (!when) return null;
  if (when.type === "rule") { const s = ruleToStep(when, byId); return s ? [s] : null; }
  if (when.op !== "and") return null;
  const out: VisualStep[] = [];
  for (const child of when.children) {
    const s = ruleToStep(child, byId);
    /* one step per question: "Age is 18–24 AND Age is 25–34" is not a path, it is a mistake the Advanced editor should show */
    if (!s || out.some((o) => o.questionId === s.questionId)) return null;
    out.push(s);
  }
  return out;
}

export function pathToCondition(path: readonly VisualStep[], byId: ReadonlyMap<string, Question>): Condition {
  const rules = path.map((s) => stepToRule(s, visualKind(byId.get(s.questionId)) ?? "single"));
  return rules.length === 1 ? rules[0] : ({ type: "group", op: "and", children: rules } as Condition);
}

/* ------------------------------------------------------------ the tree the builder draws */

export interface VisualNode {
  step: VisualStep;
  /** every step from the root to this node */
  path: VisualStep[];
  /** set on a leaf: the cell this node is */
  cellId?: string;
  children: VisualNode[];
}
export interface VisualTree {
  nodes: VisualNode[];
  /** cells that count everyone (no condition yet): drawn as their own card, ready to have a question put under them */
  everyone: QuotaCell[];
  /** cells the builder cannot draw: kept exactly as they are and opened in the Advanced editor */
  advanced: QuotaCell[];
}

const index = (def: Pick<SurveyDefinition, "questions">) => new Map(def.questions.map((q) => [q.id, q] as const));

export function quotaToTree(quota: Pick<Quota, "cells">, def: Pick<SurveyDefinition, "questions">): VisualTree {
  const byId = index(def);
  const tree: VisualTree = { nodes: [], everyone: [], advanced: [] };
  for (const cell of quota.cells) {
    const path = pathOf(cell.when, byId);
    if (!path) { tree.advanced.push(cell); continue; }
    if (!path.length) { tree.everyone.push(cell); continue; }
    let level = tree.nodes;
    let ok = true;
    const made: VisualNode[] = [];
    for (let i = 0; i < path.length; i++) {
      let node = level.find((n) => sameStep(n.step, path[i]));
      if (!node) { node = { step: path[i], path: path.slice(0, i + 1), children: [] }; level.push(node); made.push(node); }
      /* a cell that stops where another goes on ("Female" beside "Female · 25–34"), or the same cell twice: the tree has one meaning per node */
      if ((i < path.length - 1 && node.cellId) || (i === path.length - 1 && (node.cellId || node.children.length))) { ok = false; break; }
      if (i === path.length - 1) node.cellId = cell.id;
      level = node.children;
    }
    if (!ok) {
      /* undo what this cell added, and hand it to the Advanced editor, where an overlap can be seen and fixed */
      for (const m of made.reverse()) prune(tree.nodes, m);
      tree.advanced.push(cell);
    }
  }
  return tree;
}
function prune(level: VisualNode[], target: VisualNode): boolean {
  const i = level.indexOf(target);
  if (i >= 0) { level.splice(i, 1); return true; }
  return level.some((n) => prune(n.children, target));
}

/** Can the whole quota be drawn? (No cell needs the Advanced editor.) */
export const isVisualQuota = (quota: Pick<Quota, "cells">, def: Pick<SurveyDefinition, "questions">) => quotaToTree(quota, def).advanced.length === 0;

export function leavesOf(nodes: readonly VisualNode[]): VisualNode[] {
  const out: VisualNode[] = [];
  const walk = (n: VisualNode) => { if (n.children.length) n.children.forEach(walk); else out.push(n); };
  nodes.forEach(walk);
  return out;
}
const startsWith = (path: readonly VisualStep[], prefix: readonly VisualStep[]) => prefix.length <= path.length && prefix.every((s, i) => sameStep(s, path[i]));
function findNode(nodes: readonly VisualNode[], path: readonly VisualStep[]): VisualNode | null {
  let level = nodes, node: VisualNode | null = null;
  for (const step of path) { node = level.find((n) => sameStep(n.step, step)) ?? null; if (!node) return null; level = node.children; }
  return node;
}

/* ------------------------------------------------------------ labels */

/** "Female · 25–34", from the options' own labels; several options in one step read "25–34 / 35–44". */
export function autoLabel(path: readonly VisualStep[], byId: ReadonlyMap<string, Question>): string {
  return path.map((s) => {
    const q = byId.get(s.questionId);
    if (s.range) {
      const { min, max } = s.range;
      if (min !== undefined && max !== undefined) return min === max ? `${q?.code ?? ""} ${min}`.trim() : `${q?.code ?? ""} ${min}–${max}`.trim();
      const date = visualKind(q) === "date";
      return `${q?.code ?? ""} ${min !== undefined ? (date ? `from ${min}` : `${min}+`) : date ? `to ${max}` : `up to ${max}`}`.trim();
    }
    if (s.text) return `${q?.code ?? ""} ${s.text.op === "eq" ? "is" : "contains"} “${s.text.value}”`.trim();
    const names = s.codes.map((c) => plain(q?.options?.find((o) => String(o.code) === c)?.label) || c);
    return s.mode === "none" ? `not ${names.join(" / ")}` : s.mode === "all" ? names.join(" + ") : names.join(" / ");
  }).join(" · ") || "Everyone";
}
/** A label nobody typed: the automatic one for the cell's old meaning, or the "Cell 3" a new cell starts with. Only such labels are rewritten. */
const isAuto = (cell: QuotaCell, oldPath: readonly VisualStep[] | null, byId: ReadonlyMap<string, Question>) =>
  !cell.label || /^Cell \d+$/.test(cell.label) || (!!oldPath && cell.label === autoLabel(oldPath, byId));

/* ------------------------------------------------------------ edits: cells in, cells out */

export type VisualEdit = { ok: true; cells: QuotaCell[]; added: number; removed: number } | { ok: false; error: string };
export interface EditOptions { newId: () => string; limit?: number }
const fail = (error: string): VisualEdit => ({ ok: false, error });

function makeCell(path: VisualStep[], byId: ReadonlyMap<string, Question>, o: EditOptions, like?: QuotaCell): QuotaCell {
  return { id: o.newId(), label: autoLabel(path, byId), when: pathToCondition(path, byId), limit: like?.limit ?? o.limit ?? 50, limitType: like?.limitType ?? "count" } as QuotaCell;
}
function checkGroups(q: Question | undefined, groups: readonly StepInput[]): string | null {
  const kind = visualKind(q);
  if (!q || !kind) return "That question cannot be used here: it needs one answer (an option, a number, a date or a line of text), or a set of options.";
  if (!groups.length) return isChoice(kind) ? "Tick at least one option." : "Nothing was given.";
  const known = new Set((q.options ?? []).map((o) => String(o.code)));
  for (const g of groups) {
    const s = toStep(q.id, g);
    if (isChoice(kind)) {
      if (s.range || s.text) return `${q.code} has options: tick the ones that count.`;
      if (!s.codes.length) return "Tick at least one option.";
      for (const c of s.codes) if (!known.has(c)) return `${q.code} has no option "${c}".`;
      if (s.mode === "all" && kind !== "multi") return `${q.code} takes one answer, so nobody can have chosen all of several options.`;
      if (s.mode === "none" && s.codes.length === known.size) return `Not any option of ${q.code} leaves nobody who answered it.`;
    } else if (kind === "text") {
      if (!s.text?.value) return "Type the text to look for.";
    } else {
      const { min, max } = s.range ?? {};
      if (min === undefined && max === undefined) return kind === "number" ? "Give a lowest number, a highest number, or both." : "Give a first day, a last day, or both.";
      for (const v of [min, max]) if (v !== undefined && !(kind === "number" ? isNum(v) : DAY.test(v))) return kind === "number" ? `"${v}" is not a number.` : `"${v}" is not a day (use YYYY-MM-DD).`;
      if (min !== undefined && max !== undefined && (kind === "number" ? Number(min) > Number(max) : min > max)) return `The range runs backwards: ${min} is after ${max}.`;
    }
  }
  return null;
}

/**
 * Put options of a question at one place in the tree. `groups`: each becomes one cell (one option each, or several
 * combined into one cell).
 *   parent = []            new top-level cells
 *   parent = a leaf        that cell is SPLIT: it is replaced by one cell per group (nesting)
 *   parent = a branch      more options beside the ones already under it; the question must be the one it is split by
 * A cell that counts everyone (`everyoneCellId`) can be split the same way.
 */
export function addOptions(cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, parent: readonly VisualStep[], questionId: string, groups: readonly StepInput[], o: EditOptions, everyoneCellId?: string): VisualEdit {
  const byId = index(def);
  const bad = checkGroups(byId.get(questionId), groups);
  if (bad) return fail(bad);
  if (parent.some((s) => s.questionId === questionId)) return fail(`${byId.get(questionId)!.code} is already part of this branch. A cell asks each question once.`);
  const tree = quotaToTree({ cells: [...cells] }, def);
  const steps = groups.map((g) => toStep(questionId, g));
  if (new Set(steps.map(stepKey)).size !== steps.length) return fail("The same options were given twice.");

  let siblings: VisualNode[];
  let replace: string | null = null;
  if (everyoneCellId) {
    if (!tree.everyone.some((c) => c.id === everyoneCellId)) return fail("That cell is no longer there.");
    siblings = tree.nodes; replace = everyoneCellId;
  } else if (!parent.length) siblings = tree.nodes;
  else {
    const node = findNode(tree.nodes, parent);
    if (!node) return fail("That place in the quota is no longer there.");
    siblings = node.children;
    if (node.cellId) replace = node.cellId;
  }
  const other = siblings.find((n) => n.step.questionId !== questionId);
  if (other && parent.length) return fail(`This branch is already split by ${byId.get(other.step.questionId)?.code ?? "another question"}. Add ${byId.get(questionId)!.code} under one of its options, or cross it with every cell.`);
  for (const s of steps) if (siblings.some((n) => sameStep(n.step, s))) return fail(`${autoLabel([s], byId)} is already there.`);

  const like = replace ? cells.find((c) => c.id === replace) : undefined;
  const fresh = steps.map((s) => makeCell([...parent, s], byId, o, like));
  const out: QuotaCell[] = [];
  let placed = false;
  for (const c of cells) {
    if (c.id === replace) { out.push(...fresh); placed = true; continue; }
    out.push(c);
  }
  if (!placed) {
    /* beside its siblings when it has any, so the list reads in the tree's order; otherwise at the end */
    const under = parent.length ? leavesOf([findNode(tree.nodes, parent)!]).map((l) => l.cellId) : [];
    const last = under.length ? out.map((c) => c.id).lastIndexOf(under[under.length - 1]!) : -1;
    if (last >= 0) out.splice(last + 1, 0, ...fresh); else out.push(...fresh);
  }
  return { ok: true, cells: out, added: fresh.length, removed: replace ? 1 : 0 };
}

/**
 * A CROSS QUOTA: split EVERY cell the builder can draw by the same question. Two cells by four age groups is
 * eight cells. With no cells yet it is the same as adding the options at the top. Cells the builder cannot draw
 * are left alone and counted in the answer, so nobody believes they were crossed.
 */
export function crossWith(cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, questionId: string, groups: readonly StepInput[], o: EditOptions): VisualEdit & { skipped?: number } {
  const byId = index(def);
  const bad = checkGroups(byId.get(questionId), groups);
  if (bad) return fail(bad);
  const steps = groups.map((g) => toStep(questionId, g));
  if (new Set(steps.map(stepKey)).size !== steps.length) return fail("The same options were given twice.");
  const tree = quotaToTree({ cells: [...cells] }, def);
  const leaves = leavesOf(tree.nodes);
  if (!leaves.length && !tree.everyone.length) return addOptions(cells, def, [], questionId, groups, o);
  const clash = leaves.find((l) => l.path.some((s) => s.questionId === questionId));
  if (clash) return fail(`${byId.get(questionId)!.code} is already part of "${autoLabel(clash.path, byId)}". A cell asks each question once.`);
  const total = (leaves.length + tree.everyone.length) * steps.length;
  if (total > MAX_CELLS) return fail(`That would make ${total} cells. A quota this fine is rarely fillable; the builder stops at ${MAX_CELLS}. Combine some options into one cell, or cross fewer questions.`);
  const pathById = new Map(leaves.map((l) => [l.cellId!, l.path] as const));
  for (const c of tree.everyone) pathById.set(c.id, []);
  const out: QuotaCell[] = [];
  let added = 0, removed = 0;
  for (const c of cells) {
    const p = pathById.get(c.id);
    if (!p) { out.push(c); continue; }
    for (const s of steps) { out.push(makeCell([...p, s], byId, o, c)); added++; }
    removed++;
  }
  return { ok: true, cells: out, added, removed, skipped: tree.advanced.length };
}
/** More cells than this in one quota is a sign of a mistake, not a design. */
export const MAX_CELLS = 400;

/**
 * Remove a node and everything under it. If that leaves its parent with nothing under it, the parent becomes a
 * cell again ("Female · 25–34" removed, and it was the only one: "Female" is a cell once more), so removing the
 * last split undoes the split and does not silently drop the branch.
 */
export function removeNode(cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, path: readonly VisualStep[], o: EditOptions): VisualEdit {
  const byId = index(def);
  const tree = quotaToTree({ cells: [...cells] }, def);
  const node = findNode(tree.nodes, path);
  if (!node) return fail("That is no longer there.");
  const gone = new Set(leavesOf([node]).map((l) => l.cellId!));
  const parentPath = path.slice(0, -1);
  const parent = parentPath.length ? findNode(tree.nodes, parentPath) : null;
  const collapse = !!parent && parent.children.length === 1;
  const out: QuotaCell[] = [];
  let put = false;
  for (const c of cells) {
    if (!gone.has(c.id)) { out.push(c); continue; }
    if (collapse && !put) { out.push(makeCell([...parentPath], byId, o, c)); put = true; }
  }
  return { ok: true, cells: out, added: put ? 1 : 0, removed: gone.size };
}

/**
 * Change which options a node stands for ("25–34" becomes "25–34 / 35–44"). Every cell under it changes meaning,
 * so every one gets a new id; limits and hand-written labels are kept.
 */
export const setNodeCodes = (cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, path: readonly VisualStep[], codes: readonly string[], o: EditOptions): VisualEdit => setNodeStep(cells, def, path, codes, o);

/** The same for any step: other options, "none of" instead of "any of", another range, other text. */
export function setNodeStep(cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, path: readonly VisualStep[], input: StepInput, o: EditOptions): VisualEdit {
  const byId = index(def);
  const tree = quotaToTree({ cells: [...cells] }, def);
  const node = findNode(tree.nodes, path);
  if (!node) return fail("That is no longer there.");
  const bad = checkGroups(byId.get(node.step.questionId), [input]);
  if (bad) return fail(bad);
  const next: VisualStep = toStep(node.step.questionId, input);
  if (sameStep(next, node.step)) return { ok: true, cells: [...cells], added: 0, removed: 0 };
  const parentPath = path.slice(0, -1);
  const siblings = parentPath.length ? findNode(tree.nodes, parentPath)!.children : tree.nodes;
  if (siblings.some((n) => n !== node && sameStep(n.step, next))) return fail(`${autoLabel([next], byId)} is already there.`);
  const at = path.length - 1;
  const moved = new Map(leavesOf([node]).map((l) => [l.cellId!, l.path] as const));
  const out = cells.map((c) => {
    const old = moved.get(c.id);
    if (!old) return c;
    const p = old.map((s, i) => (i === at ? next : s));
    return { ...c, id: o.newId(), when: pathToCondition(p, byId), label: isAuto(c, old, byId) ? autoLabel(p, byId) : c.label, carried: undefined } as QuotaCell;
  });
  return { ok: true, cells: out, added: moved.size, removed: moved.size };
}

/**
 * Put a node, with everything under it, before one of its siblings (or last, with `before` null). ORDER ONLY: no
 * cell's condition, id, limit or count changes, which is why a branch can be moved among its siblings and not to
 * another parent (that would change what its cells mean). Cells the builder cannot draw keep their places
 * relative to the cells that did not move.
 */
export function moveNode(cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, path: readonly VisualStep[], before: readonly VisualStep[] | null): VisualEdit {
  const tree = quotaToTree({ cells: [...cells] }, def);
  const node = findNode(tree.nodes, path);
  if (!node) return fail("That is no longer there.");
  const parentPath = path.slice(0, -1);
  const siblings = parentPath.length ? findNode(tree.nodes, parentPath)!.children : tree.nodes;
  const target = before ? findNode(tree.nodes, before) : null;
  if (before && (!target || !siblings.includes(target) || before.length !== path.length)) return fail("A cell can be moved among the cells beside it. To put it under another branch, remove it and add it there.");
  if (target === node) return { ok: true, cells: [...cells], added: 0, removed: 0 };
  const block = new Set(leavesOf([node]).map((l) => l.cellId!));
  const moving = cells.filter((c) => block.has(c.id));
  const rest = cells.filter((c) => !block.has(c.id));
  let at: number;
  if (target) at = rest.findIndex((c) => c.id === leavesOf([target])[0].cellId);
  else {
    const others = siblings.filter((n) => n !== node).flatMap((n) => leavesOf([n]).map((l) => l.cellId!));
    at = others.length ? rest.map((c) => c.id).lastIndexOf(others[others.length - 1]) + 1 : rest.length;
  }
  rest.splice(at < 0 ? rest.length : at, 0, ...moving);
  return { ok: true, cells: rest, added: 0, removed: 0 };
}

/* ------------------------------------------------------------ what a researcher should know before fielding */

export interface VisualWarning { kind: "overlap" | "multi" | "uncovered"; text: string }
/** Notes someone has read and set aside. A note is known by its words, so when the situation changes the new note is shown. */
export const withoutDismissed = (warnings: readonly VisualWarning[], dismissed: readonly string[]) => warnings.filter((w) => !dismissed.includes(w.text));

/**
 * Things the tree shows that a list of conditions hides.
 *   overlap     two cells side by side share an option: one respondent counts in both
 *   multi       cells side by side on a multi-select question: a respondent who ticks two options counts in both
 *   uncovered   a split leaves some of the question's options in no cell: those respondents count nowhere in this
 *               quota (which may be exactly what is wanted, so it is said, not refused). Not said at all when the
 *               quota also holds cells this module cannot read, because one of those may count them.
 */
export function visualWarnings(tree: VisualTree, def: Pick<SurveyDefinition, "questions">): VisualWarning[] {
  const byId = index(def);
  const out: VisualWarning[] = [];
  const seen = new Set<string>();
  const say = (w: VisualWarning) => { if (!seen.has(w.text)) { seen.add(w.text); out.push(w); } };
  const level = (nodes: VisualNode[], where: string) => {
    const byQ = new Map<string, VisualNode[]>();
    for (const n of nodes) byQ.set(n.step.questionId, [...(byQ.get(n.step.questionId) ?? []), n]);
    for (const [qid, all] of byQ) {
      const q = byId.get(qid);
      if (!q) continue;
      const kind = visualKind(q);
      if (kind === "number" || kind === "date") {
        /* two ranges side by side that share a value: both ends are included, so 18–25 and 25–34 both count a 25 */
        const val = (v: string | undefined, open: number) => (v === undefined ? open : kind === "number" ? Number(v) : Date.parse(v));
        const r = all.filter((n) => n.step.range).map((n) => ({ n, lo: val(n.step.range!.min, -Infinity), hi: val(n.step.range!.max, Infinity) }));
        for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (r[i].lo <= r[j].hi && r[j].lo <= r[i].hi)
          say({ kind: "overlap", text: `${q.code}${where}: ${autoLabel([r[i].n.step], byId)} and ${autoLabel([r[j].n.step], byId)} share at least one value (both ends of a range are included), so the same respondent counts in each.` });
        continue;
      }
      /* "none of" and "all of" cells, and text, overlap by design or cannot be compared: the notes below are about plain "is one of" cells */
      const group = all.filter((n) => !n.step.mode && !n.step.text && !n.step.range);
      if (!group.length || group.length !== all.length) continue;
      const used = new Map<string, number>();
      for (const n of group) for (const c of n.step.codes) used.set(c, (used.get(c) ?? 0) + 1);
      const twice = [...used].filter(([, n]) => n > 1).map(([c]) => autoLabel([{ questionId: qid, codes: [c] }], byId));
      if (twice.length) say({ kind: "overlap", text: `${q.code}${where}: ${twice.join(", ")} ${twice.length === 1 ? "is" : "are"} in more than one cell, so the same respondent counts in each.` });
      if (visualKind(q) === "multi" && group.length > 1) say({ kind: "multi", text: `${q.code}${where} lets a respondent choose several options. Someone who chooses two of these counts in both cells.` });
      /* with cells written in Advanced logic in the quota, an answer missing from the tree may be counted by one of them: say nothing rather than something false */
      const missing = tree.advanced.length ? [] : (q.options ?? []).map((o) => String(o.code)).filter((c) => !used.has(c));
      if (missing.length && group.length > 0) say({ kind: "uncovered", text: `${q.code}${where}: ${missing.map((c) => autoLabel([{ questionId: qid, codes: [c] }], byId)).join(", ")} ${missing.length === 1 ? "is" : "are"} in no cell here, so ${missing.length === 1 ? "that answer counts" : "those answers count"} towards nothing in this quota.` });
    }
    for (const n of nodes) if (n.children.length) level(n.children, ` under ${autoLabel(n.path, byId)}`);
  };
  level(tree.nodes, "");
  return out;
}
