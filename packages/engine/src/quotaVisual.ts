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
 * WHAT IT CANNOT DRAW IS KEPT, UNTOUCHED. A cell whose condition is anything else (an OR across two questions, a
 * NOT, a number range, a calculated value) is returned in `advanced` and shown as a card that opens in the
 * existing editor. No edit made here reads, rewrites or reorders such a cell.
 *
 * COUNTERS. Counts are kept per cell id. A cell whose meaning changes gets a NEW id, so it never inherits the
 * count of the cell it replaced ("Female" split into two age groups is two new cells starting at zero, and
 * "Recount from data" fills them). A cell that is only relabelled or re-limited keeps its id.
 */

export type VisualKind = "single" | "multi";

/** A question the builder can use: one with options and one coded answer (single) or a set of them (multi). */
export function visualKind(q: Pick<Question, "type" | "variant" | "options"> | undefined | null): VisualKind | null {
  if (!q || !(q.options?.length)) return null;
  const model = effectiveResponseModel(q as { type: string; variant?: string | null });
  return model === "single_choice" ? "single" : model === "multiple_choice" ? "multi" : null;
}

export interface VisualQuestion { id: string; code: string; text: string; kind: VisualKind; options: { code: string; label: string }[] }

/** The questions offered in the builder's panel, and the ones that are not, each with the reason. */
export function visualQuestions(def: Pick<SurveyDefinition, "questions">): { usable: VisualQuestion[]; unusable: { id: string; code: string; why: string }[] } {
  const usable: VisualQuestion[] = [], unusable: { id: string; code: string; why: string }[] = [];
  for (const q of def.questions) {
    const kind = visualKind(q);
    if (kind) {
      usable.push({ id: q.id, code: q.code, text: plain(q.text) || q.code, kind, options: (q.options ?? []).map((o) => ({ code: String(o.code), label: plain(o.label) || String(o.code) })) });
    } else if ((q.options?.length ?? 0) > 0 || /numeric|text|date|matrix|rank|slider|grid/.test(String(q.type))) {
      unusable.push({ id: q.id, code: q.code, why: (q.options?.length ?? 0) > 0 ? "a grid or ranking: one answer per row, so there is no single option to pick" : "a typed answer (a number, a date or text) has no options to pick" });
    }
  }
  return { usable, unusable };
}
const plain = (s: unknown): string => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/* ------------------------------------------------------------ a step, and the rule it is */

/** One step of a path: a question and the option codes that count. Codes are kept sorted, so two steps compare by value. */
export interface VisualStep { questionId: string; codes: string[] }

const norm = (codes: readonly (string | number)[]): string[] => [...new Set(codes.map(String))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const sameStep = (a: VisualStep, b: VisualStep) => a.questionId === b.questionId && a.codes.length === b.codes.length && a.codes.every((c, i) => c === b.codes[i]);
export const stepKey = (s: VisualStep) => `${s.questionId}=${s.codes.join("|")}`;
export const visualPathKey = (p: readonly VisualStep[]) => p.map(stepKey).join(" & ");

/**
 * The rule a step is. The operators are the ones the existing editor writes and the linter accepts for each kind:
 *   one option              "selected"     (single and multi alike: "Female is selected")
 *   several, single-select  "in"           (the one answer is one of these)
 *   several, multi-select   "containsAny"  (at least one of these is among the answers)
 */
export function stepToRule(step: VisualStep, kind: VisualKind): ConditionRule {
  const source = { kind: "question" as const, ref: step.questionId };
  const codes = norm(step.codes);
  if (codes.length === 1) return { type: "rule", source, operator: "selected", value: codes[0] } as ConditionRule;
  return { type: "rule", source, operator: kind === "multi" ? "containsAny" : "in", value: codes } as ConditionRule;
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
  const known = new Set((q.options ?? []).map((o) => String(o.code)));
  const take = (v: unknown): string[] | null => {
    const list = Array.isArray(v) ? v : [v];
    if (!list.length || list.some((x) => (typeof x !== "string" && typeof x !== "number") || !known.has(String(x)))) return null;
    return norm(list as (string | number)[]);
  };
  if ((rule as ConditionRule).value2 !== undefined && (rule as ConditionRule).value2 !== null) return null;
  const op = rule.operator;
  let codes: string[] | null = null;
  if (op === "selected" && !Array.isArray(rule.value)) codes = take(rule.value);
  else if (op === "in" && kind === "single" && Array.isArray(rule.value)) codes = take(rule.value);
  else if (op === "containsAny" && kind === "multi" && Array.isArray(rule.value)) codes = take(rule.value);
  return codes ? { questionId: q.id, codes } : null;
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
    return s.codes.map((c) => plain(q?.options?.find((o) => String(o.code) === c)?.label) || c).join(" / ");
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
function checkGroups(q: Question | undefined, groups: readonly (readonly string[])[]): string | null {
  if (!q || !visualKind(q)) return "That question cannot be used here: it needs options and one coded answer, or a set of them.";
  if (!groups.length || groups.some((g) => !g.length)) return "Tick at least one option.";
  const known = new Set((q.options ?? []).map((o) => String(o.code)));
  for (const g of groups) for (const c of g) if (!known.has(String(c))) return `${q.code} has no option "${c}".`;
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
export function addOptions(cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, parent: readonly VisualStep[], questionId: string, groups: readonly (readonly string[])[], o: EditOptions, everyoneCellId?: string): VisualEdit {
  const byId = index(def);
  const bad = checkGroups(byId.get(questionId), groups);
  if (bad) return fail(bad);
  if (parent.some((s) => s.questionId === questionId)) return fail(`${byId.get(questionId)!.code} is already part of this branch. A cell asks each question once.`);
  const tree = quotaToTree({ cells: [...cells] }, def);
  const steps = groups.map((g) => ({ questionId, codes: norm(g) }));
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
export function crossWith(cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, questionId: string, groups: readonly (readonly string[])[], o: EditOptions): VisualEdit & { skipped?: number } {
  const byId = index(def);
  const bad = checkGroups(byId.get(questionId), groups);
  if (bad) return fail(bad);
  const steps = groups.map((g) => ({ questionId, codes: norm(g) }));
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
export function setNodeCodes(cells: readonly QuotaCell[], def: Pick<SurveyDefinition, "questions">, path: readonly VisualStep[], codes: readonly string[], o: EditOptions): VisualEdit {
  const byId = index(def);
  const tree = quotaToTree({ cells: [...cells] }, def);
  const node = findNode(tree.nodes, path);
  if (!node) return fail("That is no longer there.");
  const bad = checkGroups(byId.get(node.step.questionId), [codes]);
  if (bad) return fail(bad);
  const next: VisualStep = { questionId: node.step.questionId, codes: norm(codes) };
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

/* ------------------------------------------------------------ what a researcher should know before fielding */

export interface VisualWarning { kind: "overlap" | "multi" | "uncovered"; text: string }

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
    for (const [qid, group] of byQ) {
      const q = byId.get(qid);
      if (!q) continue;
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
