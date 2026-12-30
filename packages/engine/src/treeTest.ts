import type { Question } from "@rescript/schema";
import { passageHash } from "./textHighlight.js";

/**
 * TREE TESTING (December 2026 audit, P2) — can people find things in a menu structure?
 *
 * The researcher gives a tree of labels with no design around it, and a task ("Where would you look for the
 * return policy?"). The respondent clicks down the tree and says "I'd find it here" — or gives up. What is learned
 * is whether they ended in a right place, whether they went straight there, where they started, and how long it
 * took.
 *
 * THE TREE is typed as indented lines, one label per line, two spaces (or a tab) per level:
 *
 *     Shop
 *       Clothing
 *       Shoes
 *     Help
 *       Returns
 *
 * A node's id is its position: "1" is Shop, "1.2" Shoes, "2.1" Returns. `settings.treeTargets` lists the ids that
 * are right answers.
 *
 * THE ANSWER:   { h, path: ["2", "1", "1.2", …], chosen: "2.1" | null, gaveUp?: true, t: seconds }
 *
 * `path` is every node the respondent opened or selected, in order — so a detour is visible. `h` is the hash of
 * the tree they saw; an answer given against an earlier tree is recognised (stale) and not read against this one.
 */

export interface TreeNode { id: string; label: string; depth: number; parent: string | null; children: string[] }
export interface Tree { nodes: TreeNode[]; byId: Map<string, TreeNode>; roots: string[]; hash: string }
export interface TreeAnswer { h: string; path: string[]; chosen: string | null; gaveUp?: boolean; t?: number }
export type TreeOutcome = "direct_success" | "indirect_success" | "direct_fail" | "indirect_fail" | "gave_up";

export const MAX_TREE_NODES = 500;
export const MAX_TREE_PATH = 200;
export const TREE_OUTCOME_LABELS: Record<TreeOutcome, string> = { direct_success: "Direct success", indirect_success: "Indirect success", direct_fail: "Direct failure", indirect_fail: "Indirect failure", gave_up: "Gave up" };

/** the tree, from its indented text; a line indented further than one level below the line above it is pulled up to that level */
export function parseTree(text: unknown): Tree {
  const raw = typeof text === "string" ? text.replace(/\r\n?/g, "\n") : "";
  const nodes: TreeNode[] = [];
  const stack: TreeNode[] = [];
  const counts = new Map<string, number>();
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const indent = line.match(/^[ \t]*/)![0].replace(/\t/g, "  ").length;
    const depth = Math.min(Math.floor(indent / 2), stack.length);
    stack.length = depth;
    const parent = stack[depth - 1] ?? null;
    const key = parent?.id ?? "";
    const n = (counts.get(key) ?? 0) + 1; counts.set(key, n);
    const node: TreeNode = { id: parent ? `${parent.id}.${n}` : String(n), label: line.trim().replace(/^[-*•]\s+/, "").slice(0, 120), depth, parent: parent?.id ?? null, children: [] };
    parent?.children.push(node.id);
    nodes.push(node); stack.push(node);
    if (nodes.length >= MAX_TREE_NODES) break;
  }
  return { nodes, byId: new Map(nodes.map((n) => [n.id, n])), roots: nodes.filter((n) => !n.parent).map((n) => n.id), hash: passageHash(nodes.map((n) => `${n.id}\t${n.label}`).join("\n")) };
}

/**
 * The question's tree. A TRANSLATED copy of the question (localization.ts) carries the translated labels in
 * `settings.tree` and the hash of the tree as the researcher wrote it in `settings.treeSourceHash`: the respondent
 * reads their own language, and the answer is still recognised as given against this tree.
 */
export const treeOf = (q: Pick<Question, "settings">): Tree => {
  const s = q.settings as { tree?: unknown; treeSourceHash?: unknown };
  const tree = parseTree(s.tree);
  return typeof s.treeSourceHash === "string" && s.treeSourceHash ? { ...tree, hash: s.treeSourceHash } : tree;
};
export const treeOf = (q: Pick<Question, "settings">): Tree => parseTree((q.settings as { tree?: unknown }).tree);
/** the right destinations the question names that exist in the tree */
export function treeTargetsOf(q: Pick<Question, "settings">, tree: Tree = treeOf(q)): string[] {
  const t = (q.settings as { treeTargets?: unknown }).treeTargets;
  return Array.isArray(t) ? [...new Set(t.map(String))].filter((id) => tree.byId.has(id)) : [];
}
/** the label of the give-up choice; "" = not offered */
export const treeGiveUpLabelOf = (q: Pick<Question, "settings">): string => { const v = (q.settings as { treeGiveUp?: unknown }).treeGiveUp; return v === false ? "" : typeof v === "string" && v.trim() ? v.trim() : "I can't find it"; };

/** a node's ancestors from the top, then the node: ["1", "1.2", "1.2.3"] */
export function treeChain(tree: Tree, id: string): string[] {
  const out: string[] = [];
  for (let n = tree.byId.get(id); n; n = n.parent ? tree.byId.get(n.parent) : undefined) out.unshift(n.id);
  return out;
}
/** "Help > Returns" */
export const treeLabelPath = (tree: Tree, id: string): string => treeChain(tree, id).map((x) => tree.byId.get(x)!.label).join(" > ");

/**
 * What one stored answer amounts to. `direct` = the nodes visited are exactly the way down to the chosen node, with
 * no step anywhere else (a give-up is never direct). `firstOk` = the first node clicked is on the way to a right
 * destination.
 */
export function treeResult(q: Pick<Question, "settings">, value: unknown, tree: Tree = treeOf(q)): { answered: boolean; stale: boolean; outcome: TreeOutcome | null; success: boolean; direct: boolean; chosen: string | null; first: string | null; firstOk: boolean; clicks: number; seconds: number | null; path: string[] } {
  const none = { answered: false, stale: false, outcome: null, success: false, direct: false, chosen: null, first: null, firstOk: false, clicks: 0, seconds: null, path: [] as string[] };
  if (!value || typeof value !== "object" || Array.isArray(value)) return none;
  const v = value as { h?: unknown; path?: unknown; chosen?: unknown; gaveUp?: unknown; t?: unknown };
  const gaveUp = v.gaveUp === true;
  const chosenRaw = v.chosen == null || v.chosen === "" ? null : String(v.chosen);
  if (!gaveUp && !chosenRaw) return none;
  if (typeof v.h === "string" && v.h !== tree.hash) return { ...none, answered: true, stale: true };
  const path = (Array.isArray(v.path) ? v.path.map(String) : []).filter((id) => tree.byId.has(id)).slice(0, MAX_TREE_PATH);
  const chosen = chosenRaw && tree.byId.has(chosenRaw) ? chosenRaw : null;
  if (!gaveUp && !chosen) return none;
  const targets = treeTargetsOf(q, tree);
  const t = Number(v.t);
  const seconds = Number.isFinite(t) && t >= 0 && t < 86400 ? Math.round(t * 10) / 10 : null;
  const first = path[0] ?? chosen;
  const firstTop = first ? treeChain(tree, first)[0] : null;
  const firstOk = !!first && targets.some((tg) => treeChain(tree, tg).includes(first));
  if (gaveUp) return { answered: true, stale: false, outcome: "gave_up", success: false, direct: false, chosen: null, first: firstTop, firstOk, clicks: path.length, seconds, path };
  const success = targets.includes(chosen!);
  const chain = treeChain(tree, chosen!);
  /* straight there: every visit is a step of the chain, in order, never repeated — the final node may or may not have been "opened" before it was chosen */
  const visits = path[path.length - 1] === chosen ? path : [...path, chosen!];
  const direct = visits.length === chain.length && visits.every((id, i) => id === chain[i]);
  const outcome: TreeOutcome = success ? (direct ? "direct_success" : "indirect_success") : direct ? "direct_fail" : "indirect_fail";
  return { answered: true, stale: false, outcome, success, direct, chosen, first: firstTop, firstOk, clicks: path.length, seconds, path };
}

/** the columns one answer writes to the data file */
export function treeColumns(q: Pick<Question, "settings">, varName: string, value: unknown): Record<string, number | string> {
  const tree = treeOf(q);
  const r = treeResult(q, value, tree);
  if (!r.answered) return {};
  if (r.stale) return { [`${varName}_STALE`]: 1 };
  const hasTargets = treeTargetsOf(q, tree).length > 0;
  return {
    [`${varName}_STALE`]: 0,
    [`${varName}_OUTCOME`]: hasTargets ? r.outcome! : r.outcome === "gave_up" ? "gave_up" : "",
    ...(hasTargets ? { [`${varName}_SUCCESS`]: r.success ? 1 : 0, [`${varName}_FIRST_OK`]: r.firstOk ? 1 : 0 } : {}),
    [`${varName}_DIRECT`]: r.direct ? 1 : 0,
    [`${varName}_CHOSEN`]: r.chosen ? treeLabelPath(tree, r.chosen) : "",
    [`${varName}_CHOSEN_ID`]: r.chosen ?? "",
    [`${varName}_FIRST`]: r.first ? tree.byId.get(r.first)!.label : "",
    [`${varName}_CLICKS`]: r.clicks,
    [`${varName}_SECONDS`]: r.seconds ?? "",
    [`${varName}_PATH`]: r.path.join(" "),
  };
}

/** what is wrong with the question as set up */
export function lintTreeTest(q: Pick<Question, "settings" | "code">): string[] {
  const tree = treeOf(q);
  const out: string[] = [];
  if (tree.nodes.length < 3) out.push(`${q.code}: a tree test needs a tree — at least three lines, indented to show what sits under what`);
  if (!tree.nodes.some((n) => n.children.length)) out.push(`${q.code}: nothing in the tree is indented under anything — indent the lines that belong inside another by two spaces`);
  const asked = (q.settings as { treeTargets?: unknown }).treeTargets;
  const named = Array.isArray(asked) ? asked.length : 0;
  const ok = treeTargetsOf(q, tree).length;
  if (!ok) out.push(`${q.code}: no right destination is marked — without one there is no success rate, only where people went`);
  else if (ok < named) out.push(`${q.code}: ${named - ok} marked destination(s) are no longer in the tree`);
  return out;
}

/* ============================================================ building and editing a tree */

/**
 * THE TREE AS A THING TO EDIT (the Studio's tree builder, the Grid's cell editor and Intelligent Mode all go
 * through here, so a tree built in one is the tree the others see).
 *
 * A node's id is its position, so adding a line above a right destination would silently move the tick to its
 * neighbour. Every edit therefore carries the destinations with it: the tree is lifted into nodes that hold their
 * own tick, changed, and written back as text with the ids the ticks now have.
 */
export interface TreeDraft { label: string; target: boolean; children: TreeDraft[] }

export function treeDraft(text: unknown, targets: readonly string[] = []): TreeDraft[] {
  const tree = parseTree(text);
  const want = new Set(targets.map(String));
  const build = (id: string): TreeDraft => { const n = tree.byId.get(id)!; return { label: n.label, target: want.has(id), children: n.children.map(build) }; };
  return tree.roots.map(build);
}

/** the draft as indented text, with the ids its ticked nodes have there */
export function draftToTree(draft: readonly TreeDraft[]): { text: string; targets: string[] } {
  const lines: string[] = [], targets: string[] = [];
  const walk = (nodes: readonly TreeDraft[], depth: number, prefix: string) => nodes.forEach((n, i) => {
    const id = prefix ? `${prefix}.${i + 1}` : String(i + 1);
    lines.push(`${"  ".repeat(depth)}${n.label.replace(/[\r\n]+/g, " ").trim() || "Untitled"}`);
    if (n.target) targets.push(id);
    walk(n.children, depth + 1, id);
  });
  walk(draft, 0, "");
  return { text: lines.join("\n"), targets };
}

export type TreeEdit =
  | { kind: "add_root"; label?: string }
  | { kind: "add_child" | "add_after"; id: string; label?: string }
  | { kind: "rename"; id: string; label: string }
  | { kind: "remove" | "up" | "down" | "indent" | "outdent" | "toggle_target"; id: string };

const NEW_LABEL = "New item";

/**
 * One edit. Returns the new text, the destinations as they are numbered now, and the id of the node the edit
 * leaves the editor on (`focus`). An edit that cannot be made — moving the first item up, indenting an item with
 * nothing above it, an id that is not in the tree, a tree already at its size limit — returns the tree unchanged
 * with `refused` saying why.
 */
export function editTree(text: unknown, targets: readonly string[], edit: TreeEdit): { text: string; targets: string[]; focus?: string; refused?: string } {
  const draft = treeDraft(text, targets);
  const count = (ns: readonly TreeDraft[]): number => ns.reduce((t, n) => t + 1 + count(n.children), 0);
  const same = (refused: string) => ({ ...draftToTree(draft), refused });
  const fresh = (label?: string): TreeDraft => ({ label: (label ?? "").trim() || NEW_LABEL, target: false, children: [] });
  const done = (focusNode?: TreeDraft) => {
    const out = draftToTree(draft);
    if (!focusNode) return out;
    let focus: string | undefined;
    const find = (ns: readonly TreeDraft[], prefix: string) => ns.forEach((n, i) => { const id = prefix ? `${prefix}.${i + 1}` : String(i + 1); if (n === focusNode) focus = id; find(n.children, id); });
    find(draft, "");
    return { ...out, ...(focus ? { focus } : {}) };
  };
  if (edit.kind === "add_root") {
    if (count(draft) >= MAX_TREE_NODES) return same(`A tree holds at most ${MAX_TREE_NODES} items.`);
    const n = fresh(edit.label); draft.push(n); return done(n);
  }
  /* find the node, its siblings and its parent's siblings */
  const idx = String(edit.id).split(".").map((x) => Number(x) - 1);
  let siblings = draft, parent: TreeDraft | null = null, parentSiblings: TreeDraft[] | null = null;
  for (let d = 0; d < idx.length - 1; d++) {
    const next = siblings[idx[d]];
    if (!next) return same("That item is no longer in the tree.");
    parentSiblings = siblings; parent = next; siblings = next.children;
  }
  const at = idx[idx.length - 1];
  const node = siblings[at];
  if (!node || !Number.isInteger(at)) return same("That item is no longer in the tree.");
  switch (edit.kind) {
    case "rename": node.label = edit.label.replace(/[\r\n]+/g, " ").slice(0, 120); return done(node);
    case "toggle_target": node.target = !node.target; return done(node);
    case "add_child": {
      if (count(draft) >= MAX_TREE_NODES) return same(`A tree holds at most ${MAX_TREE_NODES} items.`);
      const n = fresh(edit.label); node.children.push(n); return done(n);
    }
    case "add_after": {
      if (count(draft) >= MAX_TREE_NODES) return same(`A tree holds at most ${MAX_TREE_NODES} items.`);
      const n = fresh(edit.label); siblings.splice(at + 1, 0, n); return done(n);
    }
    case "remove": {
      siblings.splice(at, 1);
      return done(siblings[at] ?? siblings[at - 1] ?? parent ?? undefined);
    }
    case "up": if (at === 0) return same("It is already the first item at its level."); [siblings[at - 1], siblings[at]] = [siblings[at], siblings[at - 1]]; return done(node);
    case "down": if (at >= siblings.length - 1) return same("It is already the last item at its level."); [siblings[at + 1], siblings[at]] = [siblings[at], siblings[at + 1]]; return done(node);
    case "indent": {
      if (at === 0) return same("There is no item above it at this level to put it inside.");
      siblings.splice(at, 1); siblings[at - 1].children.push(node); return done(node);
    }
    case "outdent": {
      if (!parent || !parentSiblings) return same("It is already at the top level.");
      /* it leaves its parent and takes the items that followed it there along, as a text outdent would */
      const after = siblings.splice(at + 1);
      siblings.splice(at, 1);
      node.children.push(...after);
      parentSiblings.splice(parentSiblings.indexOf(parent) + 1, 0, node);
      return done(node);
    }
  }
}

/**
 * The destinations after the tree's TEXT was edited by hand: each ticked place is looked for again by its labels
 * ("Help > Returns"); where two places share those labels, the one in the same position among them is taken. A
 * place that was renamed or removed loses its tick — it is returned in `lost` so the editor can say so.
 */
export function retargetTree(oldText: unknown, oldTargets: readonly string[], newText: unknown): { targets: string[]; lost: string[] } {
  const before = parseTree(oldText), after = parseTree(newText);
  const keyOf = (t: Tree, id: string) => treeLabelPath(t, id).toLowerCase();
  const index = (t: Tree) => { const m = new Map<string, string[]>(); for (const n of t.nodes) { const k = keyOf(t, n.id); (m.get(k) ?? m.set(k, []).get(k)!).push(n.id); } return m; };
  const was = index(before), now = index(after);
  const targets: string[] = [], lost: string[] = [];
  for (const id of oldTargets) {
    if (!before.byId.has(id)) continue;
    const k = keyOf(before, id);
    const nth = was.get(k)!.indexOf(id);
    const hit = now.get(k)?.[nth] ?? (now.get(k)?.length === 1 ? now.get(k)![0] : undefined);
    if (hit) targets.push(hit); else lost.push(treeLabelPath(before, id));
  }
  return { targets: [...new Set(targets)], lost };
}

/**
 * A tree given as STRUCTURE — what a model or an import writes more naturally than indented text:
 *   ["Shop", ["Clothing", "Shoes"], "Help", ["Returns"]]            a list, where a list after a label is its children
 *   [{ label: "Shop", children: [{ label: "Shoes" }] }, …]           objects (label | name | title; children | items)
 * Returns the indented text, or null when the value is neither that nor text.
 */
export function treeTextFrom(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return null;
  const lines: string[] = [];
  const label = (x: unknown): string | null => {
    if (typeof x === "string" || typeof x === "number") return String(x).trim() || null;
    if (x && typeof x === "object" && !Array.isArray(x)) { const o = x as Record<string, unknown>; const l = o.label ?? o.name ?? o.title ?? o.text; return typeof l === "string" && l.trim() ? l.trim() : null; }
    return null;
  };
  const walk = (items: unknown[], depth: number): boolean => {
    for (const x of items) {
      if (lines.length > MAX_TREE_NODES) return false;
      if (Array.isArray(x)) { if (!lines.length || !walk(x, depth + 1)) return false; continue; }
      const l = label(x);
      if (l == null) return false;
      lines.push(`${"  ".repeat(depth)}${l.replace(/[\r\n]+/g, " ").slice(0, 120)}`);
      const kids = x && typeof x === "object" ? ((x as Record<string, unknown>).children ?? (x as Record<string, unknown>).items) : undefined;
      if (Array.isArray(kids) && !walk(kids, depth + 1)) return false;
    }
    return true;
  };
  return walk(value, 0) && lines.length ? lines.join("\n") : null;
}

/**
 * Right destinations named as a person names them — an id ("2.1"), a path ("Help > Returns", "Help / Returns") or
 * a label that only one place has ("Returns") — as ids. What matches no place, or more than one, is in `unknown`.
 */
export function resolveTreeTargets(tree: Tree, values: readonly unknown[]): { ids: string[]; unknown: string[] } {
  const ids: string[] = [], unknown: string[] = [];
  const norm = (s: string) => s.toLowerCase().replace(/\s*(?:>|\/|›|→)\s*/g, " > ").replace(/\s+/g, " ").trim();
  for (const v of values) {
    const raw = String(v ?? "").trim();
    if (!raw) continue;
    if (tree.byId.has(raw)) { ids.push(raw); continue; }
    const want = norm(raw);
    const byPath = tree.nodes.filter((n) => norm(treeLabelPath(tree, n.id)) === want);
    const hits = byPath.length ? byPath : tree.nodes.filter((n) => norm(n.label) === want);
    if (hits.length === 1) ids.push(hits[0].id); else unknown.push(raw);
  }
  return { ids: [...new Set(ids)], unknown };
}

/**
 * A tree from PATHS — one place per line, its levels separated by ">" ("Help > Returns"); a line with no ">" is a
 * top-level item. Parents are made as they are first named, in the order the lines come. Lines that are already
 * indented text are taken as they are.
 */
export function treeTextFromPaths(lines: readonly string[]): string {
  const clean = lines.map((l) => String(l ?? "")).filter((l) => l.trim());
  if (!clean.some((l) => /[>›→]/.test(l))) return clean.map((l) => l.replace(/\s+$/, "")).join("\n");
  const roots: TreeDraft[] = [];
  for (const line of clean) {
    let level = roots;
    for (const part of line.split(/\s*[>›→]\s*/).map((p) => p.trim()).filter(Boolean)) {
      let node = level.find((n) => n.label.toLowerCase() === part.toLowerCase());
      if (!node) { node = { label: part.slice(0, 120), target: false, children: [] }; level.push(node); }
      level = node.children;
    }
  }
  return draftToTree(roots).text;
}
