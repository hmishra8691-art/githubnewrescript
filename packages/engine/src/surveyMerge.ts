import { SurveyDefinition } from "@rescript/schema";
import { diffSurveys, type SurveyDiff } from "./surveyActions.js";

/**
 * SEMANTIC DIFF AND MERGE (Level 5 roadmap P8, Phase 3 — 2026-12-03).
 *
 * `diffSurveys` already says what changed between two questionnaires in a programmer's terms. Two things were
 * missing: the difference as lines a person can read down (the Versions panel compared the two definitions as
 * JSON, line by line), and a MERGE: two people's changes to one questionnaire brought together.
 *
 *   diffLines      a `SurveyDiff` as sentences, most consequential first: questions added, removed, moved, each
 *                  changed field of each changed question, then structure and settings
 *   mergeSurveys   three-way: the questionnaire both started from (base), mine, and theirs. Everything is merged at
 *                  the level a person edits at:
 *                    a question      field by field (text, type, logic, validation …)
 *                    its answers     option by option and row by row, by code; order merged as a list
 *                    the flow        node by node, by id; each list of children, and each page's questions,
 *                                    merged as a list (an insertion keeps its neighbour, a move is followed)
 *                    the rest        quotas, calculations, scripts, named expressions by id; other settings whole
 *                  A CONFLICT is the same thing changed two ways (or changed by one and removed by the other). It
 *                  is never resolved silently: the side named in `prefer` is kept and the conflict is listed with
 *                  both values.
 *
 * THE RESULT IS CHECKED before it is returned: it must parse as a survey, every question on a page must exist, and
 * no question may be on two pages. A merge that fails the check is not returned as a survey (`ok: false`), because
 * a merged questionnaire that cannot run is worse than no merge. Pure: no input is changed.
 */
export interface MergeConflict { where: string; what: string; mine: string; theirs: string; kept: "mine" | "theirs" }
export interface SurveyMerge {
  ok: boolean;
  /** the merged survey; null when the result failed its checks */
  def: SurveyDefinition | null;
  conflicts: MergeConflict[];
  /** what the merge brought into mine, as `diffSurveys(mine, merged)` */
  broughtIn: SurveyDiff | null;
  notes: string[];
  /** why there is no survey, when there is none */
  problem?: string;
}

type Json = unknown;
const same = (a: Json, b: Json) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const show = (v: Json): string => { if (v === undefined || v === null) return "(nothing)"; const s = typeof v === "string" ? v : JSON.stringify(v); const t = s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); return t.length > 140 ? `${t.slice(0, 137)}…` : t || "(empty)"; };
const clone = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/**
 * Three-way merge of a list of ids. Mine is the starting order. What theirs removed is removed (unless mine does
 * not have it anyway); what theirs added is inserted after the neighbour it follows in theirs; what theirs moved
 * (its predecessor among the shared ids changed, and mine left it alone) is moved to follow that neighbour.
 */
export function merge3List(base: readonly string[], mine: readonly string[], theirs: readonly string[]): string[] {
  const B = new Set(base), M = new Set(mine), T = new Set(theirs);
  const out = mine.filter((id) => !(B.has(id) && !T.has(id)));
  const prevIn = (list: readonly string[], id: string, within: Set<string>) => { for (let i = list.indexOf(id) - 1; i >= 0; i--) if (within.has(list[i]!)) return list[i]!; return null; };
  const placeAfter = (id: string, anchor: string | null) => {
    const at = out.indexOf(id);
    if (at >= 0) out.splice(at, 1);
    if (anchor === null) { out.unshift(id); return; }
    let i = out.indexOf(anchor);
    if (i < 0) { out.push(id); return; }
    /* after the anchor, and after anything else theirs already put behind the same anchor */
    while (i + 1 < out.length && !M.has(out[i + 1]!) && T.has(out[i + 1]!) && theirs.indexOf(out[i + 1]!) < theirs.indexOf(id)) i++;
    out.splice(i + 1, 0, id);
  };
  for (const id of theirs) {
    if (!B.has(id) && !M.has(id)) { placeAfter(id, prevIn(theirs, id, new Set(out))); continue; }
    if (!B.has(id) || !M.has(id)) continue;
    /* a move: among the ids all three share, its predecessor changed in theirs and not in mine */
    const shared = new Set(base.filter((x) => M.has(x) && T.has(x)));
    const pb = prevIn(base, id, shared), pm = prevIn(mine, id, shared), pt = prevIn(theirs, id, shared);
    if (pt !== pb && pm === pb) placeAfter(id, pt);
  }
  return out;
}

/** put `id` back into `out` after the nearest thing that precedes it in `mine` and is still there */
function reinsert(out: string[], mine: readonly string[], id: string): void {
  if (out.includes(id)) return;
  for (let i = mine.indexOf(id) - 1; i >= 0; i--) { const at = out.indexOf(mine[i]!); if (at >= 0) { out.splice(at + 1, 0, id); return; } }
  out.unshift(id);
}

interface Ctx { conflicts: MergeConflict[]; prefer: "mine" | "theirs" }

/** one value three ways: unchanged by one side → the other side's; changed the same → that; changed two ways → a conflict */
function pick(ctx: Ctx, where: string, what: string, b: Json, m: Json, t: Json): Json {
  if (same(m, t)) return m;
  if (same(b, m)) return t;
  if (same(b, t)) return m;
  ctx.conflicts.push({ where, what, mine: show(m), theirs: show(t), kept: ctx.prefer });
  return ctx.prefer === "mine" ? m : t;
}

/** an object's fields, each three ways; `special` handles the fields that are merged more finely */
function mergeFields(ctx: Ctx, where: string, b: Record<string, Json> | undefined, m: Record<string, Json>, t: Record<string, Json>, special: Record<string, (b: Json, m: Json, t: Json) => Json> = {}, label: (k: string) => string = (k) => k): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const k of new Set([...Object.keys(m), ...Object.keys(t)])) {
    const v = special[k] ? special[k]!(b?.[k], m[k], t[k]) : pick(ctx, where, label(k), b?.[k], m[k], t[k]);
    if (v !== undefined) out[k] = clone(v);
  }
  return out;
}

/** a list of items with a key (options by code, quotas by id): item by item, order merged as a list */
function mergeKeyed(ctx: Ctx, where: string, noun: string, key: string, b: Json, m: Json, t: Json, nameOf: (x: Record<string, Json>) => string, inner?: (w: string, b: Record<string, Json> | undefined, m: Record<string, Json>, t: Record<string, Json>) => Record<string, Json>): Json {
  if (m === undefined && t === undefined) return undefined;
  const arr = (v: Json) => (Array.isArray(v) ? (v as Record<string, Json>[]) : []);
  const B = arr(b), M = arr(m), T = arr(t);
  const k = (x: Record<string, Json>) => String(x?.[key]);
  /* without a usable key on every item the list is one value */
  const keyed = (xs: Record<string, Json>[]) => xs.every((x) => x && typeof x === "object" && x[key] !== undefined) && new Set(xs.map(k)).size === xs.length;
  if (!keyed(B) || !keyed(M) || !keyed(T)) return pick(ctx, where, `${noun}s`, b, m, t);
  const bm = new Map(B.map((x) => [k(x), x])), mm = new Map(M.map((x) => [k(x), x])), tm = new Map(T.map((x) => [k(x), x]));
  const order = merge3List(B.map(k), M.map(k), T.map(k));
  /* removed by theirs and changed by mine: a conflict; kept, it goes back where mine has it */
  for (const [id, mi] of mm) {
    const bi = bm.get(id);
    if (tm.has(id) || !bi || same(bi, mi)) continue;
    ctx.conflicts.push({ where, what: `${noun} “${nameOf(mi)}”`, mine: "changed", theirs: "removed", kept: ctx.prefer });
    if (ctx.prefer === "mine") reinsert(order, M.map(k), id);
  }
  const out: Record<string, Json>[] = [];
  for (const id of order) {
    const bi = bm.get(id), mi = mm.get(id), ti = tm.get(id);
    if (mi && ti) out.push(same(mi, ti) ? clone(mi) : inner ? inner(`${where}, ${noun} “${nameOf(mi)}”`, bi, mi, ti) : (pick(ctx, where, `${noun} “${nameOf(mi)}”`, bi, mi, ti) as Record<string, Json>));
    else if (mi) out.push(clone(mi));
    else if (ti) out.push(clone(ti));
  }
  /* removed by mine, changed by theirs */
  for (const [id, ti] of tm) {
    const bi = bm.get(id);
    if (!mm.has(id) && bi && !same(bi, ti)) {
      ctx.conflicts.push({ where, what: `${noun} “${nameOf(ti)}”`, mine: "removed", theirs: "changed", kept: ctx.prefer });
      if (ctx.prefer === "mine") { const at = out.findIndex((x) => k(x) === id); if (at >= 0) out.splice(at, 1); }
    } else if (!mm.has(id) && bi) { const at = out.findIndex((x) => k(x) === id); if (at >= 0) out.splice(at, 1); }
  }
  return out;
}

const FIELD_WORDS: Record<string, string> = { text: "wording", displayLogic: "display logic", skipLogic: "skip rules", variableName: "variable name", customJs: "custom JavaScript", customCss: "custom CSS", customHtml: "custom HTML", rowMask: "row mask", columnMask: "column mask" };
const words = (k: string) => FIELD_WORDS[k] ?? k.replace(/([A-Z])/g, " $1").toLowerCase();

type Q = Record<string, Json> & { id: string; code?: string };
function mergeQuestion(ctx: Ctx, b: Q | undefined, m: Q, t: Q): Q {
  const where = String(m.code ?? m.id);
  const label = (x: Record<string, Json>) => String(x.label ?? x.code ?? "");
  const item = (w: string, bi: Record<string, Json> | undefined, mi: Record<string, Json>, ti: Record<string, Json>) => mergeFields(ctx, w, bi, mi, ti, {}, words);
  return mergeFields(ctx, where, b, m, t, {
    options: (bo, mo, to) => mergeKeyed(ctx, where, "answer", "code", bo, mo, to, label, item),
    rows: (bo, mo, to) => mergeKeyed(ctx, where, "row", "code", bo, mo, to, label, item),
    columns: (bo, mo, to) => mergeKeyed(ctx, where, "column", "id", bo, mo, to, label, item),
  }, words) as Q;
}

/* ------------------------------------------------------------------ the flow */

type Node = Record<string, Json> & { id?: string; type?: string };
const CHILD_KEYS = ["children", "otherwise"] as const;

/** every node of a flow by id (branch arms included, as nodes of their own) */
function indexFlow(flow: Json, into = new Map<string, Node>()): Map<string, Node> {
  const walk = (ns: Json) => { for (const n of (Array.isArray(ns) ? ns : []) as Node[]) { if (n && typeof n === "object") { if (typeof n.id === "string") into.set(n.id, n); for (const k of CHILD_KEYS) walk(n[k]); for (const arm of (Array.isArray(n.branches) ? n.branches : []) as Node[]) { if (typeof arm.id === "string") into.set(arm.id, arm); walk(arm.children); } } } };
  walk(flow);
  return into;
}
const ids = (ns: Json): string[] => (Array.isArray(ns) ? (ns as Node[]).map((n) => String(n?.id ?? "")) : []);
const hasIds = (ns: Json) => Array.isArray(ns) && (ns as Node[]).every((n) => n && typeof n.id === "string" && n.id) && new Set(ids(ns)).size === (ns as Node[]).length;

function mergeFlow(ctx: Ctx, base: Json, mine: Json, theirs: Json): { flow: Json; whole: boolean } {
  if (same(mine, theirs) || same(base, theirs)) return { flow: clone(mine), whole: true };
  if (same(base, mine)) return { flow: clone(theirs), whole: true };
  const bi = indexFlow(base), mi = indexFlow(mine), ti = indexFlow(theirs);
  let structural = true;
  const list = (where: string, b: Json, m: Json, t: Json): Json => {
    if (m === undefined && t === undefined) return undefined;
    if (!hasIds(b ?? []) || !hasIds(m ?? []) || !hasIds(t ?? [])) { structural = false; return pick(ctx, where, "contents", b, m, t); }
    return merge3List(ids(b), ids(m), ids(t)).map((id) => node(id)).filter((n): n is Node => !!n);
  };
  const seen = new Set<string>();
  const node = (id: string): Node | null => {
    /* a node placed twice (moved one way by each side) is kept where it is met first */
    if (seen.has(id)) return null;
    seen.add(id);
    const b = bi.get(id), m = mi.get(id), t = ti.get(id);
    if (m && !t) return clone(m);
    if (t && !m) return clone(t);
    if (!m || !t) return null;
    const where = `Flow, ${m.type ?? "element"} ${m.title ? `“${String(m.title)}”` : id}`;
    return mergeFields(ctx, where, b, m, t, {
      children: (bc, mc, tc) => list(where, bc, mc, tc),
      otherwise: (bc, mc, tc) => list(where, bc, mc, tc),
      branches: (bc, mc, tc) => list(where, bc, mc, tc),
      questionIds: (bq, mq, tq) => (mq === undefined && tq === undefined ? undefined : merge3List((bq ?? []) as string[], (mq ?? []) as string[], (tq ?? []) as string[])),
    }, words) as Node;
  };
  const flow = list("Flow", base, mine, theirs);
  return { flow, whole: !structural };
}

/** pages' questions: drop ids that no longer exist, and keep a question on the first page that has it */
function tidyFlow(flow: Json, questions: Set<string>, notes: string[]): void {
  const placed = new Set<string>();
  const walk = (ns: Json) => { for (const n of (Array.isArray(ns) ? ns : []) as Node[]) {
    if (Array.isArray(n.questionIds)) {
      const kept: string[] = [];
      for (const q of n.questionIds as string[]) {
        if (!questions.has(q)) continue;
        if (placed.has(q)) { notes.push(`A question was on two pages after the merge; it is kept on the first.`); continue; }
        placed.add(q); kept.push(q);
      }
      n.questionIds = kept;
    }
    for (const k of CHILD_KEYS) walk(n[k]);
    for (const arm of (Array.isArray(n.branches) ? n.branches : []) as Node[]) walk(arm.children);
  } };
  walk(flow);
}

const TOP_KEYED: Record<string, [key: string, noun: string]> = { quotas: ["id", "quota"], calculations: ["targetVariable", "calculation"], scripts: ["id", "script"], namedExpressions: ["id", "named expression"], embeddedData: ["name", "embedded field"] };

export function mergeSurveys(base: SurveyDefinition, mine: SurveyDefinition, theirs: SurveyDefinition, opts: { prefer?: "mine" | "theirs" } = {}): SurveyMerge {
  const ctx: Ctx = { conflicts: [], prefer: opts.prefer ?? "mine" };
  const notes: string[] = [];
  const B = base as unknown as Record<string, Json>, M = mine as unknown as Record<string, Json>, T = theirs as unknown as Record<string, Json>;
  if (same(mine, theirs) || same(base, theirs)) return { ok: true, def: mine, conflicts: [], broughtIn: diffSurveys(mine, mine), notes: ["There was nothing to bring in."] };

  /* the questions */
  const bq = new Map(base.questions.map((q) => [q.id, q as unknown as Q])), mq = new Map(mine.questions.map((q) => [q.id, q as unknown as Q])), tq = new Map(theirs.questions.map((q) => [q.id, q as unknown as Q]));
  const order = merge3List(base.questions.map((q) => q.id), mine.questions.map((q) => q.id), theirs.questions.map((q) => q.id));
  /* removed by theirs and changed by mine: a conflict; kept, it stays in the survey and (below) on its page */
  const keptOverRemoval: string[] = [];
  for (const [id, m] of mq) {
    const b = bq.get(id);
    if (tq.has(id) || !b || same(b, m)) continue;
    ctx.conflicts.push({ where: String(m.code ?? id), what: "the question", mine: "changed", theirs: "removed", kept: ctx.prefer });
    if (ctx.prefer === "mine") { reinsert(order, mine.questions.map((q) => q.id), id); keptOverRemoval.push(id); }
  }
  const questions: Q[] = [];
  for (const id of order) {
    const b = bq.get(id), m = mq.get(id), t = tq.get(id);
    if (m && t) questions.push(same(m, t) ? clone(m) : mergeQuestion(ctx, b, m, t));
    else if (m) questions.push(clone(m));
    else if (t) questions.push(clone(t));
  }
  for (const [id, t] of tq) {
    const b = bq.get(id);
    if (mq.has(id) || !b) continue;
    const at = questions.findIndex((q) => q.id === id);
    if (!same(b, t)) { ctx.conflicts.push({ where: String(t.code ?? id), what: "the question", mine: "removed", theirs: "changed", kept: ctx.prefer }); if (ctx.prefer === "mine" && at >= 0) questions.splice(at, 1); }
    else if (at >= 0) questions.splice(at, 1);
  }

  /* the flow */
  const f = mergeFlow(ctx, B.flow, M.flow, T.flow);
  const flow = f.flow;
  /* a question kept over its removal goes back on the page mine has it on, after the question it follows there */
  if (keptOverRemoval.length) {
    const minePages = indexFlow(M.flow), merged = indexFlow(flow);
    for (const id of keptOverRemoval) for (const [pid, n] of minePages) {
      if (!Array.isArray(n.questionIds) || !(n.questionIds as string[]).includes(id)) continue;
      const target = merged.get(pid);
      if (target && Array.isArray(target.questionIds)) reinsert(target.questionIds as string[], n.questionIds as string[], id);
    }
  }
  tidyFlow(flow, new Set(questions.map((q) => q.id)), notes);

  /* everything else */
  const out: Record<string, Json> = {};
  for (const k of new Set([...Object.keys(M), ...Object.keys(T)])) {
    if (k === "questions") out.questions = questions;
    else if (k === "flow") out.flow = flow;
    else if (k === "meta") out.meta = { ...(M.meta as Record<string, Json>), title: pick(ctx, "Survey", "title", (B.meta as Record<string, Json> | undefined)?.title, (M.meta as Record<string, Json>).title, (T.meta as Record<string, Json> | undefined)?.title) };
    else if (TOP_KEYED[k]) { const v = mergeKeyed(ctx, "Survey", TOP_KEYED[k]![1], TOP_KEYED[k]![0], B[k], M[k], T[k], (x) => String(x.name ?? x.label ?? x.targetVariable ?? x.id ?? "")); if (v !== undefined) out[k] = v; }
    else { const v = pick(ctx, "Survey", words(k), B[k], M[k], T[k]); if (v !== undefined) out[k] = clone(v); }
  }

  /* the checks: it must be a survey, and its pages must hold only questions that exist, each once */
  const parsed = SurveyDefinition.safeParse(out);
  if (!parsed.success) return { ok: false, def: null, conflicts: ctx.conflicts, broughtIn: null, notes, problem: `The merged survey is not valid (${parsed.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}), so nothing was merged.` };
  const def = parsed.data;
  const placed = new Set<string>();
  const walk = (ns: Json) => { for (const n of (Array.isArray(ns) ? ns : []) as Node[]) { for (const q of (Array.isArray(n.questionIds) ? n.questionIds : []) as string[]) placed.add(q); for (const k of CHILD_KEYS) walk(n[k]); for (const arm of (Array.isArray(n.branches) ? n.branches : []) as Node[]) walk(arm.children); } };
  walk(def.flow);
  const wasPlaced = new Set<string>();
  const walkMine = (ns: Json) => { for (const n of (Array.isArray(ns) ? ns : []) as Node[]) { for (const q of (Array.isArray(n.questionIds) ? n.questionIds : []) as string[]) wasPlaced.add(q); for (const k of CHILD_KEYS) walkMine(n[k]); for (const arm of (Array.isArray(n.branches) ? n.branches : []) as Node[]) walkMine(arm.children); } };
  walkMine(M.flow); walkMine(T.flow);
  const lost = def.questions.filter((q) => wasPlaced.has(q.id) && !placed.has(q.id));
  if (lost.length) return { ok: false, def: null, conflicts: ctx.conflicts, broughtIn: null, notes, problem: `The two sets of changes move pages in ways that leave ${lost.length === 1 ? `question ${lost[0]!.code}` : `${lost.length} questions`} on no page, so nothing was merged. Merge the structure by hand.` };
  if (f.whole && !same(M.flow, T.flow) && !same(B.flow, M.flow) && !same(B.flow, T.flow)) notes.push("Part of the flow has elements without ids, so that part was taken whole from one side.");
  return { ok: true, def, conflicts: ctx.conflicts, broughtIn: diffSurveys(mine, def), notes };
}

/* ------------------------------------------------------------------ the diff, as lines */

export interface DiffLine { kind: "added" | "removed" | "changed" | "moved" | "info"; where: string; text: string }

/** a `SurveyDiff` as sentences a person reads down: questions first, then structure and settings */
export function diffLines(d: SurveyDiff): DiffLine[] {
  const out: DiffLine[] = [];
  for (const q of d.questionsAdded) out.push({ kind: "added", where: q.code, text: `New ${q.type.toLowerCase()} question${q.block ? ` in “${q.block}”` : ""}: ${q.text}` });
  for (const q of d.questionsRemoved) out.push({ kind: "removed", where: q.code, text: `Removed: ${q.text}` });
  for (const q of d.questionsModified) for (const c of q.changes) {
    if (c.field === "block") continue; /* a change of block is listed as a move */
    out.push({ kind: "changed", where: q.code, text: !c.from ? `${cap(c.field)} added: ${c.to}` : !c.to ? `${cap(c.field)} removed (was: ${c.from})` : `${cap(c.field)}: ${c.from} → ${c.to}` });
  }
  for (const q of d.questionsMoved) out.push({ kind: "moved", where: q.code, text: `Moved from ${q.from} to ${q.to}` });
  for (const b of d.blocksAdded) out.push({ kind: "added", where: "Blocks", text: `New block “${b.title}” with ${b.questions} question${b.questions === 1 ? "" : "s"}` });
  for (const b of d.blocksRemoved) out.push({ kind: "removed", where: "Blocks", text: `Block “${b.title}” removed` });
  for (const b of d.blocksRenamed) out.push({ kind: "changed", where: "Blocks", text: `Block renamed: ${b.from || "(untitled)"} → ${b.to || "(untitled)"}` });
  if (d.pages.before !== d.pages.after) out.push({ kind: "info", where: "Pages", text: `${d.pages.before} page${d.pages.before === 1 ? "" : "s"} before, ${d.pages.after} after` });
  for (const n of d.embeddedAdded) out.push({ kind: "added", where: "Embedded data", text: n });
  for (const n of d.calculationsAdded) out.push({ kind: "added", where: "Calculations", text: n });
  for (const n of d.quotasAdded) out.push({ kind: "added", where: "Quotas", text: n });
  for (const [k, list] of Object.entries(d.qualGuide)) for (const id of list) out.push({ kind: k === "added" ? "added" : k === "removed" ? "removed" : "changed", where: "Interview guide", text: `Section ${id} ${k}` });
  for (const t of d.theme) out.push({ kind: "changed", where: "Theme", text: t });
  if (d.researchChanged) out.push({ kind: "changed", where: "Research design", text: "The research design changed" });
  /* anything the summary names that no line above covers (quotas edited, languages, analysis plan …) */
  const covered = out.length;
  if (!d.empty && covered === 0) for (const s of d.summary) out.push({ kind: "info", where: "Survey", text: s });
  return out;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
