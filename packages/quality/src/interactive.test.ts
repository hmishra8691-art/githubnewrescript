import test from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { assess } from "./engine.js";
import { RULES } from "./catalogue.js";
import { chosenPositions } from "./rules/interactive.js";
import { passageTokens, parseTree, prototypeOf } from "@rescript/engine";
import type { ResponseRecord } from "./types.js";

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ code: String(i + 1), label: `Item ${i + 1}` }));
/* a conjoint design: 8 tasks × 3 alternatives, the third the none option; a one-version MaxDiff: 6 tasks × 4 items */
const cbcRows = Array.from({ length: 8 }, (_, t) => [1, 2, 3].map((alt) => ({ version: 1, task: t + 1, alt, none_option: alt === 3 ? 1 : 0 }))).flat();
const mdRows = Array.from({ length: 6 }, (_, t) => [0, 1, 2, 3].map((k) => ({ version: 1, task: t + 1, item_index: ((t + k) % 6) + 1 }))).flat();

const def = (strictness = "standard") => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  quality: { enabled: true, strictness },
  designs: [
    { id: "d_cbc", kind: "conjoint", name: "CBC", config: {}, file: { format: "json", columns: ["version", "task", "alt", "none_option"], rows: cbcRows } },
    { id: "d_md", kind: "maxdiff", name: "MD", config: {}, file: { format: "json", columns: ["version", "task", "item_index"], rows: mdRows } },
  ],
  questions: [
    { id: "r1", code: "R1", variableName: "R1", type: "ranking", text: "Rank", options: items(5) },
    { id: "r2", code: "R2", variableName: "R2", type: "ranking", text: "Rank", options: items(4) },
    { id: "r3", code: "R3", variableName: "R3", type: "ranking", text: "Rank (shuffled)", options: items(5), randomization: { enabled: true, scope: "options" } },
    { id: "a1", code: "A1", variableName: "A1", type: "allocation", text: "Share", options: items(4) },
    { id: "a2", code: "A2", variableName: "A2", type: "allocation", text: "Share", options: items(3) },
    { id: "cbc", code: "C1", variableName: "C1", type: "conjoint_task", text: "Choose", settings: { designRef: "d_cbc" } },
    { id: "md", code: "M1", variableName: "M1", type: "maxdiff_task", text: "Best / worst", settings: { designRef: "d_md" } },
    { id: "h1", code: "H1", variableName: "H1", type: "hotspot", text: "Click", settings: { maxSelections: 5 } },
    { id: "h2", code: "H2", variableName: "H2", type: "hotspot", text: "Click", settings: { maxSelections: 1 } },
    { id: "v1", code: "V1", variableName: "V1", type: "media_timeline", text: "React", options: [{ code: "like", label: "Like" }] },
    { id: "hl", code: "HL", variableName: "HL", type: "text_highlight", variant: "text.highlighter", text: "Mark", settings: { passage: "Our new oat bar is baked fresh every morning. It has 40% less sugar! Would you try it?" }, options: [{ code: "like", label: "Like" }] },
    { id: "dv", code: "DV", variableName: "DV", type: "media_timeline", text: "Dial", settings: { timelineMode: "dial" } },
    { id: "tt", code: "TT", variableName: "TT", type: "tree_test", variant: "experimental.tree_test", text: "Where?", settings: { tree: "Shop\n  Shoes\nHelp\n  Returns", treeTargets: ["2.1"] } },
    { id: "pt", code: "PT", variableName: "PT", type: "prototype_test", variant: "experimental.prototype_test", text: "Buy it", settings: { screens: [{ code: "a", name: "A", imageUrl: "https://x.test/a.png", links: [{ x: 10, y: 10, w: 20, h: 10, to: "b" }] }, { code: "b", name: "B", imageUrl: "https://x.test/b.png", links: [] }], protoGoals: ["b"] } },
    { id: "st", code: "ST", variableName: "ST", type: "site_task", variant: "experimental.site_task", text: "Find it", settings: { siteUrl: "https://www.example.org/" } },
    { id: "jm", code: "JM", variableName: "JM", type: "journey_map", variant: "experimental.journey_map", text: "Your journey", rows: items(6) },
    { id: "rec", code: "REC", variableName: "REC", type: "upload", variant: "media.video_recording", text: "Tell us" },
  ],
  flow: [{ type: "page", id: "p", questionIds: ["r1", "r2", "r3", "a1", "a2", "cbc", "md", "h1", "h2", "v1", "hl", "dv", "tt", "pt", "st", "jm", "rec"] }, { type: "end", id: "e", status: "complete" }],
});

const resp = (answers: Record<string, unknown>): ResponseRecord => ({ sessionId: "s-1234567890abcdef", status: "complete", answers, startedAt: "2026-12-01T10:00:00Z", completedAt: "2026-12-01T10:20:00Z" });
const flagsOf = (answers: Record<string, unknown>, strictness?: string) => assess({ def: def(strictness), response: resp(answers), peers: [] }).flags;
const find = (answers: Record<string, unknown>, id: string, strictness?: string) => flagsOf(answers, strictness).find((f) => f.ruleId === id);

/* a careful respondent, used as the baseline every rule must stay quiet on */
const CAREFUL = {
  r1: ["3", "1", "5", "2", "4"], r2: ["2", "4", "1", "3"], r3: ["1", "2", "3", "4", "5"],
  a1: { 1: 40, 2: 30, 3: 20, 4: 10 }, a2: { 1: 50, 2: 30, 3: 20 },
  cbc: { 1: "1", 2: "2", 3: "1", 4: "3", 5: "2", 6: "1", 7: "2", 8: "2" },
  md: Object.fromEntries(Array.from({ length: 6 }, (_, t) => [t + 1, { best: String(((t + (t % 4)) % 6) + 1), worst: String(((t + ((t + 1) % 4)) % 6) + 1) }])),
  h1: [{ x: 12, y: 30 }, { x: 64, y: 71 }, { x: 40, y: 22 }], h2: [{ x: 80.3, y: 15.2 }],
  v1: [{ t: 2, code: "like" }, { t: 9, code: "like" }, { t: 21, code: "like" }],
  rec: [{ url: "x", name: "a.webm", size: 900_000, transcript: { text: "I liked the colours a lot.", source: "provider" } }],
};
const NEW = ["ranking.display_order", "allocation.lazy", "choice.same_position", "choice.always_none", "click.repeated_point", "click.dead_centre", "media.rapid_taps", "recording.empty", "highlight.everything", "media.flat_dial", "tree.gave_up_unopened", "proto.gave_up_unclicked", "site.finished_instantly", "journey.flat"];

test("the nine rules are in the catalogue, each with a description and its parameters", () => {
  for (const id of NEW) { const r = RULES.find((x) => x.id === id); assert.ok(r, `${id} is not in the catalogue`); assert.ok(r!.description.length > 30); }
  assert.equal(new Set(RULES.map((r) => r.id)).size, RULES.length, "a rule id is used twice");
});

test("a careful respondent raises none of them — including a shuffled ranking left in listed order", () => {
  const got = flagsOf(CAREFUL).map((f) => f.ruleId).filter((id) => NEW.includes(id));
  assert.deepEqual(got, []);
});

test("ranking: both rankings handed back as listed count; one of two is shown and does not", () => {
  const both = find({ ...CAREFUL, r1: ["1", "2", "3", "4", "5"], r2: ["1", "2", "3", "4"] }, "ranking.display_order")!;
  assert.ok(both, "not flagged");
  assert.notEqual(both.role, "informational");
  assert.deepEqual(both.questionIds, ["r1", "r2"]);
  const one = find({ ...CAREFUL, r1: ["1", "2", "3", "4", "5"] }, "ranking.display_order")!;
  assert.equal(one.role, "informational");
  assert.match(one.observed, /1 of 2 ranking questions/);
  assert.equal(find({ ...CAREFUL, r1: ["1", "2", "3"] }, "ranking.display_order"), undefined, "three ranked items is under the minimum of four");
});

test("ranking: a partial ranking in listed order is still listed order", () => {
  const f = find({ ...CAREFUL, r1: ["1", "3", "4", "5"], r2: ["1", "2", "3", "4"] }, "ranking.display_order");
  assert.deepEqual(f?.questionIds, ["r1", "r2"]);
});

test("allocation: everything on one item, or an exact even split, in every allocation", () => {
  const f = find({ ...CAREFUL, a1: { 1: 100, 2: 0, 3: 0, 4: 0 }, a2: { 1: 33, 2: 33, 3: 33 } }, "allocation.lazy")!;
  assert.match(f.observed, /A1: one item; A2: even split/);
  assert.notEqual(f.role, "informational");
  assert.equal(find({ ...CAREFUL, a1: { 1: 100, 2: 0, 3: 0, 4: 0 } }, "allocation.lazy")!.role, "informational");
  assert.equal(find({ ...CAREFUL, a1: { 1: 60, 2: 40, 3: 0, 4: 0 } }, "allocation.lazy"), undefined, "two items weighed is an answer");
});

test("conjoint: the same position in every task; the none option is not a position", () => {
  const same = Object.fromEntries(Array.from({ length: 8 }, (_, t) => [t + 1, "2"]));
  const f = find({ ...CAREFUL, cbc: same }, "choice.same_position")!;
  assert.match(f.observed, /position 2 chosen in 8 of 8 choice tasks of C1/);
  const mostly = { ...same, 8: "1" };
  assert.equal(find({ ...CAREFUL, cbc: mostly }, "choice.same_position"), undefined, "7 of 8 = 87.5%, under the standard 90%");
  assert.ok(find({ ...CAREFUL, cbc: mostly }, "choice.same_position", "strict"), "…and over the strict 85%");
  const none = Object.fromEntries(Array.from({ length: 8 }, (_, t) => [t + 1, "3"]));
  assert.equal(find({ ...CAREFUL, cbc: none }, "choice.same_position"), undefined);
  const an = find({ ...CAREFUL, cbc: none }, "choice.always_none")!;
  assert.match(an.observed, /“none” chosen in all 8 tasks/);
  assert.equal(an.role, "informational");
});

test("MaxDiff: position is recovered from a one-version design, and not guessed from a multi-version one", () => {
  const d = def();
  const md = d.questions.find((q) => q.id === "md")!;
  // always the first item shown in each task: task t shows items t, t+1, t+2, t+3 (mod 6)
  const first = Object.fromEntries(Array.from({ length: 6 }, (_, t) => [t + 1, { best: String((t % 6) + 1), worst: String(((t + 3) % 6) + 1) }]));
  assert.deepEqual(chosenPositions(d, md, first)!.positions, [1, 1, 1, 1, 1, 1]);
  assert.match(find({ ...CAREFUL, md: first }, "choice.same_position")!.observed, /position 1 chosen in 6 of 6 best-worst tasks of M1/);
  const multi = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(d)), designs: [d.designs[0], { ...d.designs[1], file: { ...(d.designs[1] as { file: object }).file, rows: [...mdRows, ...mdRows.map((r) => ({ ...r, version: 2 }))] } }] });
  assert.equal(chosenPositions(multi, md, first), null, "no version recorded on the response: not guessed");
  /* with the version the respondent was given stored on the response (M1_VERSION), position is read from THAT version */
  const reversed = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(d)), designs: [d.designs[0], { ...d.designs[1], file: { ...(d.designs[1] as { file: object }).file, rows: [...mdRows, ...Array.from({ length: 6 }, (_, t) => [3, 2, 1, 0].map((k) => ({ version: 2, task: t + 1, item_index: ((t + k) % 6) + 1 }))).flat()] } }] });
  const md2 = reversed.questions.find((q) => q.id === "md")!;
  assert.deepEqual(chosenPositions(reversed, md2, first, { M1_VERSION: 1 })!.positions, [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(chosenPositions(reversed, md2, first, { M1_VERSION: "2" })!.positions, [4, 4, 4, 4, 4, 4], "version 2 shows each task's items in the opposite order");
  assert.equal(chosenPositions(reversed, md2, first, { M1_VERSION: 9 }), null, "a version the design does not have is not read");
  const flagged = assess({ def: reversed, response: { ...resp({ ...CAREFUL, md: first }), calculated: { M1_VERSION: 2 } }, peers: [] }).flags.find((f) => f.ruleId === "choice.same_position");
  assert.match(flagged!.observed, /position 4 chosen in 6 of 6 best-worst tasks of M1/);
});

test("clicks: every click on one spot, and the same spot on two different images", () => {
  const spot = find({ ...CAREFUL, h1: [{ x: 30, y: 40 }, { x: 30.4, y: 40.2 }, { x: 29.8, y: 39.9 }] }, "click.repeated_point")!;
  assert.match(spot.observed, /all clicks on one spot in H1/);
  const across = find({ ...CAREFUL, h1: [{ x: 80.3, y: 15.2 }, { x: 10, y: 90 }, { x: 50, y: 60 }] }, "click.repeated_point")!;
  assert.match(across.observed, /the same spot \(80%, 15%\) clicked first on 2 different images/);
  assert.equal(find({ ...CAREFUL, h1: [{ x: 30, y: 40 }, { x: 30.4, y: 40.2 }] }, "click.repeated_point"), undefined, "two clicks are under the minimum of three");
});

test("clicks: the exact centre on two images counts, on one it is shown", () => {
  const two = find({ ...CAREFUL, h1: [{ x: 50, y: 50 }, { x: 20, y: 20 }, { x: 70, y: 30 }], h2: [{ x: 50.1, y: 49.9 }] }, "click.dead_centre")!;
  assert.notEqual(two.role, "informational");
  assert.deepEqual(two.questionIds, ["h1", "h2"]);
  assert.equal(find({ ...CAREFUL, h2: [{ x: 50, y: 50 }] }, "click.dead_centre")!.role, "informational");
  assert.equal(find({ ...CAREFUL, h2: [{ x: 51, y: 50 }] }, "click.dead_centre"), undefined, "one percent off the centre is a hand");
  assert.equal(find({ ...CAREFUL, h1: [{ x: 50, y: 50, k: 1 }, { x: 20, y: 20 }, { x: 70, y: 30 }], h2: [{ x: 50, y: 50, k: 1 }] }, "click.dead_centre"), undefined, "the keyboard's marker starts at the centre; a point placed with it is not a script");
});

test("video reactions: six inside a second is a burst; six over a minute is watching", () => {
  const burst = Array.from({ length: 6 }, (_, i) => ({ t: 10 + i * 0.15, code: "like" }));
  assert.match(find({ ...CAREFUL, v1: burst }, "media.rapid_taps")!.observed, /6 reactions within one second in V1/);
  const spread = Array.from({ length: 6 }, (_, i) => ({ t: i * 10, code: "like" }));
  assert.equal(find({ ...CAREFUL, v1: spread }, "media.rapid_taps"), undefined);
});

test("recordings: too small, or transcribed to nothing; a manual or missing transcript is left alone", () => {
  assert.match(find({ ...CAREFUL, rec: [{ url: "x", name: "a.webm", size: 3000 }] }, "recording.empty")!.observed, /REC: 3 KB/);
  assert.match(find({ ...CAREFUL, rec: [{ url: "x", name: "a.webm", size: 900_000, transcript: { text: "  ", source: "provider" } }] }, "recording.empty")!.observed, /nothing was said/);
  assert.equal(find({ ...CAREFUL, rec: [{ url: "x", name: "a.webm", size: 900_000, transcript: { text: "", source: "none" } }] }, "recording.empty"), undefined, "not transcribed is not silent");
  assert.equal(find({ ...CAREFUL, rec: [{ url: "x", name: "a.webm", size: 900_000 }] }, "recording.empty"), undefined);
  assert.equal(find({ ...CAREFUL, rec: undefined }, "recording.empty"), undefined, "no answer is not an empty recording");
});

test("highlighter: nearly the whole passage marked; a few phrases, “nothing stands out” and an answer to an earlier text are left alone", () => {
  const hq = def().questions.find((q) => q.id === "hl")!;
  const h = passageTokens(hq).hash;                      // 18 words
  assert.match(find({ ...CAREFUL, hl: { h, marks: [{ s: 0, e: 8, tag: "like" }, { s: 9, e: 13, tag: "like" }, { s: 14, e: 16, tag: "like" }] } }, "highlight.everything")!.observed, /94% of the text highlighted in HL/);
  assert.equal(find({ ...CAREFUL, hl: { h, marks: [{ s: 5, e: 6, tag: "like" }, { s: 11, e: 13, tag: "like" }] } }, "highlight.everything"), undefined);
  assert.equal(find({ ...CAREFUL, hl: { h, marks: [], none: true } }, "highlight.everything"), undefined);
  assert.equal(find({ ...CAREFUL, hl: { h: "0badc0de", marks: [{ s: 0, e: 17, tag: "like" }] } }, "highlight.everything"), undefined, "marks against an earlier text are not judged");
});

test("dial: a long trace that never moves counts; a short one, or one that moves, does not", () => {
  const flat = Array.from({ length: 25 }, (_, t) => ({ t, d: 50 }));
  assert.match(find({ ...CAREFUL, dv: flat }, "media.flat_dial")!.observed, /never moved over 25 recorded moments of DV/);
  assert.equal(find({ ...CAREFUL, dv: flat.slice(0, 12) }, "media.flat_dial"), undefined, "too short to judge at the standard level");
  assert.ok(find({ ...CAREFUL, dv: flat.slice(0, 12) }, "media.flat_dial", "very_strict"));
  assert.equal(find({ ...CAREFUL, dv: flat.map((s, i) => (i === 20 ? { ...s, d: 51 } : s)) }, "media.flat_dial"), undefined);
  /* reactions on a tap question are not a dial trace */
  assert.equal(find({ ...CAREFUL, v1: Array.from({ length: 25 }, (_, t) => ({ t: t * 3, code: "like" })) }, "media.flat_dial"), undefined);
});

test("tree test: giving up without opening anything counts; giving up after looking, or answering, does not", () => {
  const h = parseTree("Shop\n  Shoes\nHelp\n  Returns").hash;
  assert.match(find({ ...CAREFUL, tt: { h, path: [], chosen: null, gaveUp: true } }, "tree.gave_up_unopened", "strict")!.observed, /without opening any item in TT/);
  assert.equal(find({ ...CAREFUL, tt: { h, path: [], chosen: null, gaveUp: true } }, "tree.gave_up_unopened"), undefined, "one tree test is below the standard threshold of two");
  assert.equal(find({ ...CAREFUL, tt: { h, path: ["1", "2"], chosen: null, gaveUp: true } }, "tree.gave_up_unopened", "strict"), undefined);
  assert.equal(find({ ...CAREFUL, tt: { h, path: ["2"], chosen: "2.1" } }, "tree.gave_up_unopened", "strict"), undefined);
  assert.equal(find({ ...CAREFUL, tt: { h: "0badc0de", path: [], chosen: null, gaveUp: true } }, "tree.gave_up_unopened", "strict"), undefined, "an answer against an earlier tree is not judged");
});

test("each rule can be switched off, and none runs when quality is off", () => {
  const lazy = { ...CAREFUL, r1: ["1", "2", "3", "4", "5"], r2: ["1", "2", "3", "4"] };
  const off = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def())), quality: { enabled: true, strictness: "standard", rules: { "ranking.display_order": { enabled: false } } } });
  assert.equal(assess({ def: off, response: resp(lazy), peers: [] }).flags.find((f) => f.ruleId === "ranking.display_order"), undefined);
  const none = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def())), quality: { enabled: false } });
  assert.deepEqual(assess({ def: none, response: resp(lazy), peers: [] }).flags.filter((f) => NEW.includes(f.ruleId)), []);
});

test("P3 tasks: a prototype given up unclicked, a website task finished in no time, a flat journey — and their honest twins", () => {
  const pt = def().questions.find((q) => q.id === "pt")!, h = prototypeOf(pt).hash;
  assert.match(find({ ...CAREFUL, pt: { h, path: ["a"], clicks: [], gaveUp: true } }, "proto.gave_up_unclicked", "strict")!.observed, /without clicking anywhere in PT/);
  assert.equal(find({ ...CAREFUL, pt: { h, path: ["a"], clicks: [], gaveUp: true } }, "proto.gave_up_unclicked"), undefined, "one prototype is below the standard threshold of two");
  assert.equal(find({ ...CAREFUL, pt: { h, path: ["a"], clicks: [{ s: "a", x: 80, y: 80 }], gaveUp: true } }, "proto.gave_up_unclicked", "strict"), undefined, "they tried");
  assert.equal(find({ ...CAREFUL, pt: { h: "0badc0de", path: ["a"], clicks: [], gaveUp: true } }, "proto.gave_up_unclicked", "strict"), undefined, "an answer against an earlier prototype is not judged");

  assert.match(find({ ...CAREFUL, st: { opened: 1, away: 2.4, outcome: "done" } }, "site.finished_instantly")!.observed, /ST was finished after 2 second/);
  assert.equal(find({ ...CAREFUL, st: { opened: 1, away: 41, outcome: "done" } }, "site.finished_instantly"), undefined);
  assert.equal(find({ ...CAREFUL, st: { opened: 1, away: 1, outcome: "gave_up" } }, "site.finished_instantly"), undefined, "giving up quickly is an answer");

  const flat = (n: number, s = 1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { s }]));
  assert.match(find({ ...CAREFUL, jm: flat(6) }, "journey.flat")!.observed, /every stage of JM/);
  assert.equal(find({ ...CAREFUL, jm: flat(5) }, "journey.flat"), undefined, "five stages is below the standard six");
  assert.equal(find({ ...CAREFUL, jm: { ...flat(6), 3: { s: -1, note: "slow" } } }, "journey.flat"), undefined);
  assert.equal(find({ ...CAREFUL, jm: { ...flat(5), 6: { na: true } } }, "journey.flat"), undefined, "a skipped stage is not a score");
});
