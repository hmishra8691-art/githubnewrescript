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

/* ------------------------------------------------------------ marking up a respondent's own upload */
import { ownImageOf, lintOwnImage, inArea } from "./clickAreas.js";

test("a Draw-on-Image question can take its picture from what the respondent uploaded earlier", () => {
  const def = { questions: [{ id: "u1", code: "PHOTO", type: "upload" }, { id: "n1", code: "AGE", type: "numeric" }, { id: "a1", code: "MARK", type: "annotation" }] } as never;
  const q = { id: "a1", code: "MARK", settings: { imageFrom: "u1" } } as never;
  assert.equal(ownImageOf(def, { settings: {} } as never, {}), null, "not set: the question keeps its own image");
  assert.deepEqual(ownImageOf(def, q, {}), { source: { id: "u1", code: "PHOTO", type: "upload" }, url: null, name: null }, "nothing uploaded yet");
  /* the first IMAGE among the files: a PDF before it is passed over */
  const files = [{ url: "/api/media/11111111-1111-4111-8111-111111111111", name: "notes.pdf", type: "application/pdf" }, { url: "/api/media/22222222-2222-4222-8222-222222222222", name: "shelf.JPG", type: "image/jpeg" }];
  assert.equal(ownImageOf(def, q, { u1: files })!.url, "/api/media/22222222-2222-4222-8222-222222222222");
  assert.equal(ownImageOf(def, q, { u1: { url: "blob:x", name: "a.png" } })!.url, "blob:x", "a single file, known by its name");
  assert.equal(ownImageOf(def, q, { u1: [files[0]] })!.url, null, "only a PDF: no picture");
  assert.equal(ownImageOf(def, { settings: { imageFrom: "PHOTO" } } as never, { u1: files })!.source!.id, "u1", "the upload question may be named by its code");
  assert.equal(ownImageOf(def, { settings: { imageFrom: "gone" } } as never, {})!.source, null);
  /* set-up: an upload question, placed before */
  assert.deepEqual(lintOwnImage(def, q, ["u1", "n1", "a1"]), []);
  assert.match(lintOwnImage(def, q, ["a1", "u1"])[0], /PHOTO comes after it/);
  assert.match(lintOwnImage(def, { id: "a1", code: "MARK", settings: { imageFrom: "n1" } } as never, ["u1", "n1", "a1"])[0], /AGE is not an upload question/);
  assert.match(lintOwnImage(def, { id: "a1", code: "MARK", settings: { imageFrom: "gone" } } as never, [])[0], /no longer exists/);
});

test("an oval area holds the points inside the oval, not the corners of its box", () => {
  const q = { settings: { areas: [{ code: "face", label: "Face", x: 20, y: 20, w: 40, h: 20, shape: "ellipse" }, { code: "box", label: "Box", x: 20, y: 20, w: 40, h: 20 }] } } as never;
  const [oval, box] = clickAreasOf(q);
  assert.equal(oval.shape, "ellipse"); assert.equal(box.shape, undefined);
  assert.ok(inArea(oval, { x: 40, y: 30 }), "the centre");
  assert.ok(inArea(oval, { x: 20, y: 30 }) && inArea(oval, { x: 40, y: 20 }), "the ends of its axes are on the edge");
  assert.ok(!inArea(oval, { x: 21, y: 21 }), "the box's corner is outside the oval");
  assert.ok(inArea(box, { x: 21, y: 21 }));
  /* where both hold a point the smaller one wins: the oval is π/4 of its box */
  assert.equal(areaOfPoint([box, oval], { x: 40, y: 30 })!.code, "face");
  assert.equal(areaOfPoint([box, oval], { x: 21, y: 21 })!.code, "box");
  assert.equal(areaOfPoint([oval], { x: 21, y: 21 }), null);
  /* an unknown shape is a box */
  assert.equal(clickAreasOf({ settings: { areas: [{ code: "a", label: "A", x: 0, y: 0, w: 10, h: 10, shape: "star" }] } } as never)[0].shape, undefined);
});
