import { test } from "node:test";
import assert from "node:assert/strict";
import { clickAreasOf, clickPointsOf, areaOfPoint, clickAreaColumns, clickGrid, lintClickAreas, OUTSIDE_AREA } from "./clickAreas.js";

const q = (areas: unknown) => ({ code: "Q1", settings: { areas } } as never);
const AREAS = [
  { code: "header", label: "Header", x: 0, y: 0, w: 100, h: 20 },
  { code: "logo", label: "Logo", x: 5, y: 5, w: 10, h: 10 },
  { code: "cta", label: "Buy button", x: 60, y: 70, w: 30, h: 15 },
];

test("usable areas: a clean code, a size, inside the image, once", () => {
  const got = clickAreasOf(q([...AREAS, { code: "logo", x: 1, y: 1, w: 5, h: 5 }, { code: "bad code", x: 1, y: 1, w: 5, h: 5 }, { code: "flat", x: 1, y: 1, w: 0, h: 5 }, { code: "outside", x: 1, y: 1, w: 5, h: 5 }, { code: "edge", x: 95, y: 95, w: 30, h: 30 }, null]));
  assert.deepEqual(got.map((a) => a.code), ["header", "logo", "cta", "edge"]);
  assert.deepEqual(got[3], { code: "edge", label: "edge", x: 95, y: 95, w: 5, h: 5 }, "an area running off the image is cut at its edge");
  assert.deepEqual(clickAreasOf(q(undefined)), []);
  assert.deepEqual(clickAreasOf(q("nonsense")), []);
});

test("clicks: only real points on the image are kept", () => {
  assert.deepEqual(clickPointsOf([{ x: 10, y: 20 }, { x: "30.5", y: 40 }, { x: 101, y: 5 }, { x: -1, y: 5 }, { x: "a", y: 1 }, null, { y: 3 }]), [{ x: 10, y: 20 }, { x: 30.5, y: 40 }]);
  assert.deepEqual(clickPointsOf("x"), []);
  assert.deepEqual(clickPointsOf(undefined), []);
});

test("a click belongs to the smallest area containing it", () => {
  const areas = clickAreasOf(q(AREAS));
  assert.equal(areaOfPoint(areas, { x: 10, y: 10 })!.code, "logo", "the logo sits inside the header");
  assert.equal(areaOfPoint(areas, { x: 50, y: 10 })!.code, "header");
  assert.equal(areaOfPoint(areas, { x: 60, y: 70 })!.code, "cta", "an edge counts as inside");
  assert.equal(areaOfPoint(areas, { x: 50, y: 50 }), null);
});

test("derived columns: a flag per area and the first click's area", () => {
  const areas = clickAreasOf(q(AREAS));
  assert.deepEqual(clickAreaColumns("Q1", areas, [{ x: 50, y: 50 }, { x: 10, y: 10 }, { x: 70, y: 75 }]), { Q1_A_header: 0, Q1_A_logo: 1, Q1_A_cta: 1, Q1_FIRST: OUTSIDE_AREA });
  assert.deepEqual(clickAreaColumns("Q1", areas, [{ x: 70, y: 75 }]), { Q1_A_header: 0, Q1_A_logo: 0, Q1_A_cta: 1, Q1_FIRST: "cta" });
  assert.deepEqual(clickAreaColumns("Q1", areas, []), {}, "no answer is missing, not zero");
  assert.deepEqual(clickAreaColumns("Q1", [], [{ x: 1, y: 1 }]), {}, "no areas, no columns");
});

test("the density grid counts clicks per cell, top row first, and keeps the right and bottom edges", () => {
  const g = clickGrid([{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 100, y: 100 }, { x: 50, y: 0 }], 10);
  assert.equal(g.length, 10); assert.equal(g[0].length, 10);
  assert.equal(g[0][0], 2); assert.equal(g[9][9], 1); assert.equal(g[0][5], 1);
  assert.equal(g.flat().reduce((a, b) => a + b, 0), 4);
  assert.equal(clickGrid([], 1).length, 2); assert.equal(clickGrid([], 500).length, 50);
});

test("lint names ignored and identical areas", () => {
  assert.deepEqual(lintClickAreas(q(AREAS)), []);
  assert.deepEqual(lintClickAreas(q([])), []);
  const out = lintClickAreas(q([AREAS[2], { ...AREAS[2], code: "cta2", label: "Again" }, { code: "", x: 1, y: 1, w: 2, h: 2 }]));
  assert.equal(out.length, 2);
  assert.match(out[0], /1 area\(s\) are ignored/);
  assert.match(out[1], /same rectangle/);
});

/* ------------------------------------------------------------ December 2026, P1: time, tags, first-click target, image marks */
import { clickDetailColumns, clickTagsOf, clickTargetOf, imageMarksOf, isSortQuestion, hasInteractionQuestions, timelineReactionsOf } from "./clickAreas.js";

test("a click keeps its time, its tag and that it came from the keyboard; nonsense in those is dropped, the click is not", () => {
  assert.deepEqual(clickPointsOf([{ x: 10, y: 20, t: 3.456, tag: "like", k: 1 }, { x: 1, y: 2, t: -4, tag: "" }, { x: 3, y: 4, t: "abc" }]), [{ x: 10, y: 20, t: 3.5, tag: "like", k: 1 }, { x: 1, y: 2 }, { x: 3, y: 4 }]);
});

test("the detail columns: time and tag per click, time to the first, a count per tag, and the first-click hit", () => {
  const qq = { code: "Q1", settings: { areas: AREAS, clickTarget: "cta" }, options: [{ code: "like", label: "Like" }, { code: "odd", label: "<b>Odd</b>" }] } as never;
  assert.deepEqual(clickTagsOf(qq), [{ code: "like", label: "Like" }, { code: "odd", label: "Odd" }]);
  assert.equal(clickTargetOf(qq)!.code, "cta");
  assert.deepEqual(clickDetailColumns(qq, "Q1", [{ x: 70, y: 75, t: 2.4, tag: "like" }, { x: 10, y: 10, t: 5, tag: "odd" }, { x: 50, y: 50, tag: "gone" }]),
    { Q1_1_T: 2.4, Q1_1_TAG: "like", Q1_2_T: 5, Q1_2_TAG: "odd", Q1_FIRST_T: 2.4, Q1_TAG_like_N: 1, Q1_TAG_odd_N: 1, Q1_HIT: 1 });
  assert.equal(clickDetailColumns(qq, "Q1", [{ x: 10, y: 10 }]).Q1_HIT, 0, "the first click missed the target");
  assert.deepEqual(clickDetailColumns(qq, "Q1", []), {}, "no answer writes nothing");
  const plain = { code: "Q1", settings: {}, options: [] } as never;
  assert.deepEqual(clickDetailColumns(plain, "Q1", [{ x: 1, y: 1 }]), {}, "an old answer with no time, on a question with no tags or target, adds no columns");
  assert.equal(clickTargetOf({ settings: { areas: AREAS, clickTarget: "nowhere" } } as never), null, "a target that is not an area is no target");
});

test("image marks are read from the object or its JSON; pins off the image and one-point strokes are dropped", () => {
  const v = { pins: [{ x: 10, y: 10, comment: " too busy " }, { x: 120, y: 5 }, { x: 5, y: 5 }], strokes: [[{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 300, y: 2 }], [{ x: 9, y: 9 }], { points: [{ x: 4, y: 4 }, { x: 5, y: 5 }] }] };
  const want = { pins: [{ x: 10, y: 10, comment: "too busy" }, { x: 5, y: 5 }], strokes: [[{ x: 1, y: 1 }, { x: 2, y: 2 }], [{ x: 4, y: 4 }, { x: 5, y: 5 }]] };
  assert.deepEqual(imageMarksOf(v), want);
  assert.deepEqual(imageMarksOf(JSON.stringify(v)), want);
  assert.deepEqual(imageMarksOf("not json"), { pins: [], strokes: [] });
  assert.deepEqual(imageMarksOf(undefined), { pins: [], strokes: [] });
});

test("which questions are interactive", () => {
  assert.equal(isSortQuestion({ type: "matrix_single", variant: "card.sortable" } as never), true);
  assert.equal(isSortQuestion({ type: "matrix_single", variant: "matrix.single" } as never), false);
  assert.equal(hasInteractionQuestions({ questions: [{ type: "single_select" }, { type: "text_highlight" }] as never }), true);
  assert.equal(hasInteractionQuestions({ questions: [{ type: "single_select" }, { type: "matrix_single", variant: "matrix.likert" }] as never }), false);
  assert.deepEqual(timelineReactionsOf('[{"t":5,"code":"a"},{"t":2}]'), [{ t: 2, code: "1" }, { t: 5, code: "a" }]);
});
