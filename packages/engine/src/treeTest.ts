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
