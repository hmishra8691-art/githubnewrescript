import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTree, treeChain, treeLabelPath, treeResult, treeColumns, treeTargetsOf, treeGiveUpLabelOf, lintTreeTest } from "./treeTest.js";

const TREE = "Shop\n  Clothing\n    Men\n    Women\n  Shoes\nHelp\n  Returns\n  Contact us\nAbout";
const q = (extra: Record<string, unknown> = {}) => ({ code: "T1", settings: { tree: TREE, treeTargets: ["2.1"], ...extra } } as never);
const tree = parseTree(TREE);
const A = (path: string[], chosen: string | null, extra: Record<string, unknown> = {}) => ({ h: tree.hash, path, chosen, t: 12.34, ...extra });

test("indented lines become a tree; ids are positions", () => {
  assert.deepEqual(tree.nodes.map((n) => `${n.id}=${n.label}`), ["1=Shop", "1.1=Clothing", "1.1.1=Men", "1.1.2=Women", "1.2=Shoes", "2=Help", "2.1=Returns", "2.2=Contact us", "3=About"]);
  assert.deepEqual(tree.roots, ["1", "2", "3"]);
  assert.deepEqual(tree.byId.get("1")!.children, ["1.1", "1.2"]);
  assert.deepEqual(treeChain(tree, "1.1.2"), ["1", "1.1", "1.1.2"]);
  assert.equal(treeLabelPath(tree, "2.1"), "Help > Returns");
  assert.equal(parseTree("A\n\tB\n\t\tC").byId.get("1.1.1")!.label, "C", "a tab is a level");
  assert.deepEqual(parseTree("A\n      B").nodes.map((n) => n.id), ["1", "1.1"], "a line indented too far sits one level down, not three");
  assert.deepEqual(parseTree("- A\n  * B").nodes.map((n) => n.label), ["A", "B"], "list bullets are dropped");
  assert.equal(parseTree(undefined).nodes.length, 0);
  assert.notEqual(parseTree(TREE).hash, parseTree(TREE.replace("Returns", "Refunds")).hash);
});

test("the five outcomes", () => {
  assert.equal(treeResult(q(), A(["2", "2.1"], "2.1")).outcome, "direct_success");
  assert.equal(treeResult(q(), A(["2"], "2.1")).outcome, "direct_success", "choosing a node without opening it first is still straight there");
  assert.equal(treeResult(q(), A(["1", "1.2", "2", "2.1"], "2.1")).outcome, "indirect_success");
  assert.equal(treeResult(q(), A(["2", "2.2"], "2.2")).outcome, "direct_fail");
  assert.equal(treeResult(q(), A(["1", "2", "2.2"], "2.2")).outcome, "indirect_fail");
  assert.equal(treeResult(q(), A(["1", "1.1"], null, { gaveUp: true })).outcome, "gave_up");
  assert.equal(treeResult(q(), A(["2", "2", "2.1"], "2.1")).outcome, "indirect_success", "opening the same node twice is not straight there");
});

test("first click, clicks, time; and what is not an answer", () => {
  const r = treeResult(q(), A(["1", "1.2", "2", "2.1"], "2.1"));
  assert.deepEqual([r.first, r.firstOk, r.clicks, r.seconds, r.success, r.direct], ["1", false, 4, 12.3, true, false]);
  assert.equal(treeResult(q(), A(["2", "2.2"], "2.2")).firstOk, true, "Help is on the way to Returns, whatever was chosen in the end");
  assert.equal(treeResult(q(), A(["2"], null)).answered, false, "nothing chosen and not given up");
  assert.equal(treeResult(q(), A(["2"], "9.9")).answered, false, "a node that is not in the tree");
  assert.equal(treeResult(q(), undefined).answered, false);
  assert.deepEqual(treeResult(q(), A(["2", "zzz", "2.1"], "2.1")).path, ["2", "2.1"], "visits to nodes that do not exist are dropped");
});

test("an answer given against an earlier tree is stale and not read against this one", () => {
  const r = treeResult(q({ tree: TREE + "\nBlog" }), A(["2", "2.1"], "2.1"));
  assert.deepEqual([r.answered, r.stale, r.outcome], [true, true, null]);
  assert.deepEqual(treeColumns(q({ tree: TREE + "\nBlog" }), "T1", A(["2", "2.1"], "2.1")), { T1_STALE: 1 });
});

test("the data file columns", () => {
  assert.deepEqual(treeColumns(q(), "T1", A(["1", "2", "2.1"], "2.1")), { T1_STALE: 0, T1_OUTCOME: "indirect_success", T1_SUCCESS: 1, T1_FIRST_OK: 0, T1_DIRECT: 0, T1_CHOSEN: "Help > Returns", T1_FIRST: "Shop", T1_CLICKS: 3, T1_SECONDS: 12.3, T1_PATH: "1 2 2.1" });
  assert.deepEqual(treeColumns(q(), "T1", A(["3"], null, { gaveUp: true, t: undefined })), { T1_STALE: 0, T1_OUTCOME: "gave_up", T1_SUCCESS: 0, T1_FIRST_OK: 0, T1_DIRECT: 0, T1_CHOSEN: "", T1_FIRST: "About", T1_CLICKS: 1, T1_SECONDS: "", T1_PATH: "3" });
  const open = treeColumns(q({ treeTargets: [] }), "T1", A(["2"], "2.1"));
  assert.equal(open.T1_SUCCESS, undefined, "with no right destination there is no success to report");
  assert.equal(open.T1_CHOSEN, "Help > Returns");
  assert.deepEqual(treeColumns(q(), "T1", undefined), {});
});

test("targets, the give-up label and lint", () => {
  assert.deepEqual(treeTargetsOf(q({ treeTargets: ["2.1", "9", "2.1", "1.2"] })), ["2.1", "1.2"]);
  assert.equal(treeGiveUpLabelOf(q()), "I can't find it"); assert.equal(treeGiveUpLabelOf(q({ treeGiveUp: false })), ""); assert.equal(treeGiveUpLabelOf(q({ treeGiveUp: "Skip" })), "Skip");
  assert.deepEqual(lintTreeTest(q()), []);
  assert.match(lintTreeTest(q({ tree: "A\nB" }))[0], /at least three lines/);
  assert.match(lintTreeTest(q({ tree: "A\nB\nC" })).join(" "), /nothing in the tree is indented/);
  assert.match(lintTreeTest(q({ treeTargets: [] }))[0], /no right destination is marked/);
  assert.match(lintTreeTest(q({ treeTargets: ["2.1", "7.7"] }))[0], /1 marked destination\(s\) are no longer in the tree/);
});
