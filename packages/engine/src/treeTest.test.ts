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
  assert.deepEqual(treeColumns(q(), "T1", A(["1", "2", "2.1"], "2.1")), { T1_STALE: 0, T1_OUTCOME: "indirect_success", T1_SUCCESS: 1, T1_FIRST_OK: 0, T1_DIRECT: 0, T1_CHOSEN: "Help > Returns", T1_CHOSEN_ID: "2.1", T1_FIRST: "Shop", T1_CLICKS: 3, T1_SECONDS: 12.3, T1_PATH: "1 2 2.1" });
  assert.deepEqual(treeColumns(q(), "T1", A(["3"], null, { gaveUp: true, t: undefined })), { T1_STALE: 0, T1_OUTCOME: "gave_up", T1_SUCCESS: 0, T1_FIRST_OK: 0, T1_DIRECT: 0, T1_CHOSEN: "", T1_CHOSEN_ID: "", T1_FIRST: "About", T1_CLICKS: 1, T1_SECONDS: "", T1_PATH: "3" });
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

/* ------------------------------------------------------------ editing (the tree builder) */
import { editTree, treeDraft, draftToTree, retargetTree, treeTextFrom, resolveTreeTargets } from "./treeTest.js";

const labelsOf = (text: string, ids: string[]) => { const t = parseTree(text); return ids.map((id) => treeLabelPath(t, id)); };

test("a tree lifts into nodes and writes back as the same text", () => {
  const d = treeDraft(TREE, ["2.1", "1.1.2"]);
  assert.equal(d.length, 3); assert.equal(d[0].children[0].children[1].target, true);
  assert.deepEqual(draftToTree(d), { text: TREE, targets: ["1.1.2", "2.1"] });
});

test("every edit carries the right destinations with it", () => {
  /* a new item above Help moves Help from 2 to 3: the tick stays on Returns */
  let r = editTree(TREE, ["2.1"], { kind: "add_after", id: "1", label: "Offers" });
  assert.deepEqual(labelsOf(r.text, r.targets), ["Help > Returns"]); assert.deepEqual(r.targets, ["3.1"]); assert.equal(r.focus, "2");
  r = editTree(TREE, ["2.1"], { kind: "up", id: "2" });
  assert.deepEqual(r.targets, ["1.1"]); assert.equal(parseTree(r.text).byId.get("1")!.label, "Help"); assert.equal(r.focus, "1");
  r = editTree(TREE, ["2.1"], { kind: "down", id: "2.1" });
  assert.deepEqual(labelsOf(r.text, r.targets), ["Help > Returns"]); assert.deepEqual(r.targets, ["2.2"]);
  r = editTree(TREE, ["2.1"], { kind: "rename", id: "2.1", label: "Send something back" });
  assert.deepEqual(labelsOf(r.text, r.targets), ["Help > Send something back"]);
  r = editTree(TREE, ["2.1"], { kind: "remove", id: "1" });
  assert.deepEqual(r.targets, ["1.1"]); assert.equal(parseTree(r.text).nodes.length, 4);
  r = editTree(TREE, ["2.1"], { kind: "remove", id: "2.1" });
  assert.deepEqual(r.targets, [], "a removed destination is no longer a destination");
  r = editTree(TREE, ["2.1"], { kind: "toggle_target", id: "3" });
  assert.deepEqual(r.targets, ["2.1", "3"]);
  assert.deepEqual(editTree(TREE, ["2.1"], { kind: "toggle_target", id: "2.1" }).targets, []);
});

test("indent puts an item inside the one above; outdent takes it out, with what followed it", () => {
  let r = editTree(TREE, ["2.1"], { kind: "indent", id: "3" });
  assert.equal(treeLabelPath(parseTree(r.text), "2.3"), "Help > About"); assert.equal(r.focus, "2.3"); assert.deepEqual(r.targets, ["2.1"]);
  r = editTree(TREE, ["2.2"], { kind: "outdent", id: "2.1" });
  const t = parseTree(r.text);
  assert.deepEqual(t.roots.map((id) => t.byId.get(id)!.label), ["Shop", "Help", "Returns", "About"]);
  assert.equal(treeLabelPath(t, r.targets[0]), "Returns > Contact us", "the item that followed it goes with it, as outdenting a line of text would do");
  r = editTree(TREE, [], { kind: "add_child", id: "3" });
  assert.equal(treeLabelPath(parseTree(r.text), r.focus!), "About > New item");
  r = editTree("", [], { kind: "add_root", label: "Home" });
  assert.deepEqual([r.text, r.focus], ["Home", "1"]);
});

test("an edit that cannot be made leaves the tree as it was and says why", () => {
  for (const [e, why] of [[{ kind: "up", id: "1" }, /already the first/], [{ kind: "down", id: "3" }, /already the last/], [{ kind: "indent", id: "1" }, /no item above/], [{ kind: "outdent", id: "2" }, /already at the top/], [{ kind: "remove", id: "9.9" }, /no longer in the tree/]] as const) {
    const r = editTree(TREE, ["2.1"], e as never);
    assert.match(r.refused ?? "", why); assert.equal(r.text, TREE); assert.deepEqual(r.targets, ["2.1"]);
  }
  const big = Array.from({ length: 500 }, (_, i) => `Item ${i}`).join("\n");
  assert.match(editTree(big, [], { kind: "add_root" }).refused ?? "", /at most 500 items/);
});

test("after the text is edited by hand, the ticks are found again by their labels", () => {
  const edited = "Offers\n" + TREE;
  assert.deepEqual(retargetTree(TREE, ["2.1", "1.1.2"], edited), { targets: ["3.1", "2.1.2"], lost: [] });
  assert.deepEqual(retargetTree(TREE, ["2.1"], TREE.replace("Returns", "Refunds")), { targets: [], lost: ["Help > Returns"] });
  /* two places with the same labels: the one in the same position among them */
  const twin = "A\n  X\nA\n  X";
  assert.deepEqual(retargetTree(twin, ["2.1"], "Z\n" + twin).targets, ["3.1"]);
});

test("a tree written as structure becomes the same text", () => {
  assert.equal(treeTextFrom(["Shop", ["Clothing", ["Men", "Women"], "Shoes"], "Help", ["Returns", "Contact us"], "About"]), TREE);
  assert.equal(treeTextFrom([{ label: "Shop", children: [{ label: "Clothing", children: [{ name: "Men" }, { title: "Women" }] }, { label: "Shoes" }] }, { label: "Help", items: ["Returns", "Contact us"] }, "About"]), TREE);
  assert.equal(treeTextFrom(TREE), TREE);
  assert.equal(treeTextFrom([["orphan"]]), null, "children with no item above them are not a tree");
  assert.equal(treeTextFrom([{ nothing: 1 }]), null); assert.equal(treeTextFrom(7), null); assert.equal(treeTextFrom([]), null);
});

test("destinations can be named by id, by path or by a label only one place has", () => {
  assert.deepEqual(resolveTreeTargets(tree, ["2.1", "help > contact us", "Shop / Clothing / Women", "Shoes"]), { ids: ["2.1", "2.2", "1.1.2", "1.2"], unknown: [] });
  assert.deepEqual(resolveTreeTargets(parseTree("A\n  X\nB\n  X"), ["X", "B > X", "Nowhere"]), { ids: ["2.1"], unknown: ["X", "Nowhere"] });
});
