import { test } from "node:test";
import assert from "node:assert/strict";
import { diffReport, mergeReport, stableText, type ReportLike } from "./reportMerge.js";

const blk = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, type: "chart", title, analysisId: `a-${id}`, ...extra });
const base: ReportLike = { title: "Q3 readout", subtitle: "Draft", mode: "live", blocks: [blk("a", "Awareness"), blk("b", "Satisfaction"), blk("c", "NPS")] };
const edit = (f: (d: ReportLike & { blocks: ReturnType<typeof blk>[] }) => void): ReportLike => { const d = structuredClone(base) as ReportLike & { blocks: ReturnType<typeof blk>[] }; f(d); return d; };
const ids = (d: ReportLike) => (d.blocks ?? d.widgets ?? []).map((x) => x.id);

test("a diff says what changed, block by block; key order is not a change", () => {
  assert.equal(stableText({ b: 1, a: [2, { d: 1, c: 2 }] }), stableText({ a: [2, { c: 2, d: 1 }], b: 1 }));
  assert.equal(diffReport(base, structuredClone(base)).summary, "No change.");
  const d = diffReport(base, edit((x) => { x.title = "Q3 final"; x.blocks[1].title = "Satisfaction by region"; x.blocks.push(blk("d", "Drivers")); x.blocks.shift(); }));
  assert.deepEqual(d.changes.map((c) => `${c.where}:${c.change}:${c.id ?? c.field ?? ""}`).sort(), ["field:edited:title", "item:added:d", "item:edited:b", "item:removed:a"]);
  assert.equal(d.summary, "Added chart “Drivers”; removed chart “Awareness”; edited chart “Satisfaction by region”; changed the title.");
  assert.match(diffReport(base, edit((x) => { x.blocks.reverse(); })).summary, /^Reordered the blocks\.$/);
});

test("edits to different blocks and different settings both survive", () => {
  const mine = edit((x) => { x.blocks[0].title = "Awareness, prompted"; x.subtitle = "Final"; });
  const theirs = edit((x) => { x.blocks[2].title = "NPS by segment"; x.title = "Q3 readout v2"; x.blocks.push(blk("d", "Drivers")); });
  const m = mergeReport(base, mine, theirs);
  assert.equal(m.clean, true);
  assert.equal(m.merged.title, "Q3 readout v2");
  assert.equal(m.merged.subtitle, "Final");
  assert.deepEqual((m.merged.blocks ?? []).map((b) => b.title), ["Awareness, prompted", "Satisfaction", "NPS by segment", "Drivers"]);
  assert.match(m.mine, /Edited chart “Awareness, prompted”; changed the subtitle\./);
  assert.match(m.theirs, /Added chart “Drivers”; edited chart “NPS by segment”; changed the title\./);
});

test("the same block edited by both is a conflict, named, and never settled silently", () => {
  const mine = edit((x) => { x.blocks[1].title = "Satisfaction (top 2)"; });
  const theirs = edit((x) => { x.blocks[1].title = "Satisfaction by region"; x.blocks[0].title = "Awareness, aided"; });
  const m = mergeReport(base, mine, theirs);
  assert.equal(m.clean, false);
  assert.deepEqual(m.conflicts.map((c) => [c.id, c.what]), [["b", "You both edited chart “Satisfaction (top 2)”."]]);
  assert.equal((m.merged.blocks ?? [])[1].title, "Satisfaction (top 2)");
  assert.equal((m.merged.blocks ?? [])[0].title, "Awareness, aided", "their other change is still merged");
  assert.equal((mergeReport(base, mine, theirs, "theirs").merged.blocks ?? [])[1].title, "Satisfaction by region");
  /* the same edit made twice is not a conflict */
  assert.equal(mergeReport(base, mine, structuredClone(mine)).clean, true);
});

test("removed by one and edited by the other is a conflict; removed by one alone is removed", () => {
  const removed = edit((x) => { x.blocks.splice(1, 1); });
  const edited = edit((x) => { x.blocks[1].title = "Satisfaction, weighted"; });
  const m = mergeReport(base, removed, edited);
  assert.match(m.conflicts[0].what, /You removed chart “Satisfaction, weighted”; the other person edited it\./);
  assert.deepEqual(ids(m.merged), ["a", "c"], "preferring mine keeps it removed");
  assert.deepEqual(ids(mergeReport(base, removed, edited, "theirs").merged), ["a", "b", "c"]);
  const clean = mergeReport(base, removed, edit((x) => { x.blocks[0].title = "Awareness!"; }));
  assert.equal(clean.clean, true);
  assert.deepEqual(ids(clean.merged), ["a", "c"]);
  assert.equal(mergeReport(base, removed, structuredClone(removed)).clean, true, "both removed it");
});

test("settings: one side's change is taken; both changing one setting differently is a conflict", () => {
  const m = mergeReport(base, edit((x) => { x.title = "Mine"; }), edit((x) => { x.title = "Theirs"; x.mode = "snapshot"; }));
  assert.deepEqual(m.conflicts.map((c) => c.field), ["title"]);
  assert.equal(m.merged.title, "Mine");
  assert.equal(m.merged.mode, "snapshot");
});

test("order: additions land after the block they followed; only my reorder is kept; both reordering is noted", () => {
  const mine = edit((x) => { x.blocks.splice(1, 0, blk("m", "Mine")); });
  const theirs = edit((x) => { x.blocks.push(blk("t", "Theirs")); });
  assert.deepEqual(ids(mergeReport(base, mine, theirs).merged), ["a", "m", "b", "c", "t"]);
  const iReordered = edit((x) => { x.blocks.reverse(); });
  assert.deepEqual(ids(mergeReport(base, iReordered, theirs).merged), ["c", "t", "b", "a"]);
  const both = mergeReport(base, iReordered, edit((x) => { const [a] = x.blocks.splice(0, 1); x.blocks.push(a); }));
  assert.equal(both.clean, true);
  assert.match(both.notes[0], /You both reordered the blocks; the order you set is kept\./);
  assert.deepEqual(ids(both.merged), ["c", "b", "a"]);
});

test("a dashboard merges by widget, positions included", () => {
  const dash: ReportLike = { title: "Live", widgets: [{ id: "w1", type: "kpi", title: "NPS", x: 0, y: 0, w: 3, h: 2 }, { id: "w2", type: "chart", title: "Trend", x: 3, y: 0, w: 6, h: 4 }] };
  const mine = structuredClone(dash); mine.widgets![0].w = 4;
  const theirs = structuredClone(dash); theirs.widgets![1].title = "Trend by wave";
  const m = mergeReport(dash, mine, theirs);
  assert.equal(m.clean, true);
  assert.equal(m.merged.widgets![0].w, 4);
  assert.equal(m.merged.widgets![1].title, "Trend by wave");
  assert.equal(m.merged.blocks, undefined);
  assert.match(m.mine, /Edited kpi “NPS”\./);
});
