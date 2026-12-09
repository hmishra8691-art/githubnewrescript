import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_STAGE_PREFS, galleryColumns, nextSpeaker, readStagePrefs, stageLayout, type StageTile } from "../src/liveStageCore.ts";

const cam = (m: string, extra: Partial<StageTile> = {}): StageTile => ({ id: `${m}:camera`, memberId: m, kind: "camera", ...extra });
const tiles: StageTile[] = [cam("mod", { role: "moderator" }), cam("p1"), cam("p2"), cam("me", { self: true })];

test("gallery: everyone the same size, columns by count and width", () => {
  const l = stageLayout(tiles, DEFAULT_STAGE_PREFS, { width: 1200 });
  assert.equal(l.mode, "gallery"); assert.equal(l.main, null);
  assert.deepEqual(l.order, ["mod:camera", "p1:camera", "p2:camera", "me:camera"]);
  assert.equal(l.columns, 2);
  assert.deepEqual([1, 2, 3, 4, 5, 9, 10, 16].map((n) => galleryColumns(n, 1200)), [1, 2, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual([1, 2, 3, 6, 12].map((n) => galleryColumns(n, 400)), [1, 1, 2, 2, 2], "a phone never has more than two across");
  assert.equal(galleryColumns(9, 700), 3);
});

test("speaker view: the large tile is the pin, else a shared screen, else the spotlight, else who is speaking, else the first other person", () => {
  const sp = { ...DEFAULT_STAGE_PREFS, mode: "speaker" as const };
  assert.deepEqual([stageLayout(tiles, sp).main, stageLayout(tiles, sp).mainBecause], ["mod:camera", "first"]);
  assert.deepEqual([stageLayout(tiles, sp, { speaking: "p2" }).main, stageLayout(tiles, sp, { speaking: "p2" }).mainBecause], ["p2:camera", "speaking"]);
  assert.equal(stageLayout(tiles, sp, { speaking: "me" }).main, "mod:camera", "your own voice does not put you in front of yourself");
  assert.equal(stageLayout(tiles, sp, { speaking: "p2", spotlight: "p1" }).mainBecause, "spotlight");
  const withScreen = [...tiles, { id: "p1:screen", memberId: "p1", kind: "screen" as const }];
  assert.equal(stageLayout(withScreen, sp, { spotlight: "p2" }).main, "p1:screen");
  const pinned = stageLayout(withScreen, { ...sp, pinned: "p2:camera" }, { spotlight: "p1", speaking: "mod" });
  assert.deepEqual([pinned.main, pinned.mainBecause], ["p2:camera", "pinned"], "the viewer's own choice wins");
  assert.deepEqual(pinned.order[0], "p2:camera"); assert.equal(pinned.order.length, 5);
  assert.equal(stageLayout(tiles, { ...sp, followSpeaker: false }, { speaking: "p2" }).main, "mod:camera");
});

test("a pin, a shared screen or the spotlight makes one tile large even in the gallery; speaking does not move a gallery", () => {
  assert.equal(stageLayout(tiles, { ...DEFAULT_STAGE_PREFS, pinned: "p1:camera" }).mode, "speaker");
  assert.equal(stageLayout(tiles, DEFAULT_STAGE_PREFS, { spotlight: "p2" }).main, "p2:camera");
  assert.equal(stageLayout(tiles, DEFAULT_STAGE_PREFS, { speaking: "p2" }).mode, "gallery");
  assert.equal(stageLayout(tiles, { ...DEFAULT_STAGE_PREFS, pinned: "gone:camera" }).mode, "gallery", "a pinned person who left is forgotten");
});

test("minimised tiles and a hidden self view leave the stage but stay listed", () => {
  const l = stageLayout(tiles, { ...DEFAULT_STAGE_PREFS, minimized: ["p1:camera", "nobody"], hideSelf: true });
  assert.deepEqual(l.order, ["mod:camera", "p2:camera"]); assert.deepEqual(l.minimized, ["p1:camera"]);
  assert.equal(stageLayout(tiles, { ...DEFAULT_STAGE_PREFS, mode: "speaker", pinned: "p1:camera", minimized: ["p1:camera"] }).main, "mod:camera", "a minimised tile is not the large one");
  assert.equal(stageLayout([], DEFAULT_STAGE_PREFS).order.length, 0);
});

test("who is speaking: the loudest above a floor, held through a short pause, not stolen by a slightly louder voice", () => {
  let s = nextSpeaker({ a: 0.02, b: 0.3 }, { id: null, at: 0 }, 1000);
  assert.equal(s.id, "b");
  s = nextSpeaker({ a: 0.01, b: 0.01 }, s, 2000);
  assert.equal(s.id, "b", "a pause between words");
  s = nextSpeaker({ a: 0.01, b: 0.01 }, s, 2600);
  assert.equal(s.id, null, "silence for longer than the hold");
  s = nextSpeaker({ a: 0.3, b: 0.25 }, { id: "b", at: 5000 }, 5200);
  assert.equal(s.id, "b", "overlapping voices: the current speaker stays unless clearly beaten");
  s = nextSpeaker({ a: 0.6, b: 0.2 }, s, 5400);
  assert.equal(s.id, "a");
});

test("saved arrangement: read back safely", () => {
  assert.deepEqual(readStagePrefs(null), DEFAULT_STAGE_PREFS);
  assert.deepEqual(readStagePrefs({ mode: "speaker", pinned: "x", minimized: ["a", 3], hideSelf: true, followSpeaker: false }), { mode: "speaker", pinned: "x", minimized: ["a"], hideSelf: true, followSpeaker: false });
  assert.equal(readStagePrefs({ mode: "cinema" }).mode, "gallery");
});
