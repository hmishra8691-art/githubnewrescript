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
