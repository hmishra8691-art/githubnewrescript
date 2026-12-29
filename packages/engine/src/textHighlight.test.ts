import { test } from "node:test";
import assert from "node:assert/strict";
import { passageTokens, passageText, passageHash, highlightTagsOf, highlightMarksOf, markText, marksFromWords, wordsFromMarks, highlightColumns, lintHighlighter, highlightUnitOf, highlightNotesOf, highlightNoneLabelOf } from "./textHighlight.js";

const PASSAGE = "Our new oat bar is baked fresh every morning. It has 40% less sugar! Would you try it?\nOnly $2.";
const q = (settings: Record<string, unknown> = {}, options: unknown[] = []) => ({ code: "T1", settings: { passage: PASSAGE, ...settings }, options } as never);
const TAGS = [{ code: "like", label: "Like", meta: { valence: 1 } }, { code: "dislike", label: "Dislike", meta: { valence: -1 } }, { code: "unclear", label: "Unclear" }];

test("the passage is cut into words and sentences the same way every time", () => {
  const p = passageTokens(q());
  assert.deepEqual(p.tokens.slice(0, 9).map((t) => t.text), ["Our", "new", "oat", "bar", "is", "baked", "fresh", "every", "morning"]);
  assert.equal(p.tokens.length, 20);
  assert.deepEqual(p.sentences.map((s) => s.text), ["Our new oat bar is baked fresh every morning", "It has 40% less sugar", "Would you try it", "Only $2"]);
  assert.deepEqual(p.sentences.map((s) => [s.from, s.to]), [[0, 8], [9, 13], [14, 17], [18, 19]]);
  assert.equal(p.tokens[11].text, "40", "a number is a word; its % sign is in the gap after it");
  assert.equal(p.tokens[11].gap, "% ");
  assert.deepEqual(passageTokens(q()), p);
  /* re-drawing the passage from its words and gaps gives the passage back, character for character */
  assert.equal(p.lead + p.tokens.map((t) => t.text + t.gap).join(""), passageText(q()));
});

test("markup is removed and the hash follows the text, not the markup", () => {
  const html = passageTokens(q({ passage: "<p>Our <b>new</b> oat&nbsp;bar.</p><p>Try   it!</p>" }));
  assert.deepEqual(html.tokens.map((t) => t.text), ["Our", "new", "oat", "bar", "Try", "it"]);
  assert.equal(html.sentences.length, 2);
  assert.equal(html.hash, passageHash("Our new oat bar.\nTry it!"));
  assert.notEqual(passageTokens(q()).hash, passageTokens(q({ passage: PASSAGE.replace("oat", "nut") })).hash);
  assert.equal(passageTokens(q({ passage: "" })).tokens.length, 0);
  assert.equal(passageTokens(q({ passage: undefined })).hash, passageHash(""));
});

test("words with apostrophes and hyphens stay whole; text without spaces is still cut into words", () => {
  assert.deepEqual(passageTokens(q({ passage: "It's sugar-free, isn’t it?" })).tokens.map((t) => t.text), ["It's", "sugar-free", "isn’t", "it"]);
  const ja = passageTokens(q({ passage: "新しいオーツバーです。毎朝焼きます。" }));
  assert.ok(ja.tokens.length >= 4, `Japanese text gave ${ja.tokens.length} words`);
  assert.equal(ja.sentences.length, 2);
  assert.equal(ja.lead + ja.tokens.map((t) => t.text + t.gap).join(""), "新しいオーツバーです。毎朝焼きます。");
});

test("tags come from the options, with a direction and a colour", () => {
  const t = highlightTagsOf(q({}, [...TAGS, { code: "x", label: "<b>Mine</b>", meta: { color: "#123456", valence: "5" } }]));
  assert.deepEqual(t.map((x) => [x.code, x.label, x.valence]), [["like", "Like", 1], ["dislike", "Dislike", -1], ["unclear", "Unclear", 0], ["x", "Mine", 1]]);
  assert.equal(t[3].color, "#123456");
  assert.match(t[0].color, /^#[0-9a-f]{6}$/);
  assert.deepEqual(highlightTagsOf(q()), []);
  assert.equal(highlightTagsOf(q({}, Array.from({ length: 12 }, (_, i) => ({ code: `t${i}`, label: "x" })))).length, 8);
});

test("settings default to words and no comments", () => {
  assert.equal(highlightUnitOf(q()), "word"); assert.equal(highlightUnitOf(q({ highlightUnit: "sentence" })), "sentence"); assert.equal(highlightUnitOf(q({ highlightUnit: "page" })), "word");
  assert.equal(highlightNoneLabelOf(q()), "Nothing stands out"); assert.equal(highlightNoneLabelOf(q({ highlightNone: false })), ""); assert.equal(highlightNoneLabelOf(q({ highlightNone: " None of it " })), "None of it");
  assert.equal(highlightNotesOf(q()), "off"); assert.equal(highlightNotesOf(q({ highlightNotes: "required" })), "required"); assert.equal(highlightNotesOf(q({ highlightNotes: 1 })), "off");
});

test("stored marks: only real ones are kept — inside the passage, a known tag, no overlap, in order", () => {
  const h = passageTokens(q()).hash;
  const got = highlightMarksOf(q({}, TAGS), { h, marks: [
    { s: 9, e: 13, tag: "dislike", note: "  too sweet anyway  " },
    { s: 2, e: 3, tag: "like" },
    { s: 3, e: 5, tag: "like" },            // overlaps the one before it
    { s: 18, e: 25, tag: "like" },          // runs past the end
    { s: 14, e: 15, tag: "nope" },          // not a tag of this question
    { s: 16, e: 16 },                       // untagged, and this question has tags
    { s: "x", e: 2, tag: "like" }, null,
  ] });
  assert.deepEqual(got, { marks: [{ s: 2, e: 3, tag: "like" }, { s: 9, e: 13, tag: "dislike", note: "too sweet anyway" }], stale: false, answered: true });
  assert.deepEqual(highlightMarksOf(q(), { h, marks: [{ s: 0, e: 1 }, { s: 4, e: 4, tag: "like" }] }).marks, [{ s: 0, e: 1 }], "with no tags defined, a tagged mark is not one of this question's");
  assert.deepEqual(highlightMarksOf(q(), { h, marks: [], none: true }), { marks: [], stale: false, answered: true }, "“nothing stands out” is an answer");
  assert.equal(highlightMarksOf(q(), { h, marks: [] }).answered, false, "no marks and no “nothing stands out” is no answer");
  assert.equal(highlightMarksOf(q(), { h, marks: [{ s: 99, e: 120 }] }).answered, false, "marks that are all unusable are no answer");
  assert.equal(highlightMarksOf(q(), undefined).answered, false);
  assert.equal(highlightMarksOf(q(), [{ s: 0, e: 1 }]).answered, false);
});

test("an answer given against an earlier passage is recognised and not moved onto other words", () => {
  const old = passageTokens(q()).hash;
  const edited = q({ passage: "Brand new! " + PASSAGE });
  assert.deepEqual(highlightMarksOf(edited, { h: old, marks: [{ s: 2, e: 3 }] }), { marks: [], stale: true, answered: true });
  assert.equal(highlightColumns(edited, "T1", { h: old, marks: [{ s: 2, e: 3 }] }).T1_STALE, 1);
  assert.equal(highlightColumns(edited, "T1", { h: old, marks: [{ s: 2, e: 3 }] }).T1_S1, undefined, "no sentence flags for a stale answer");
});

test("the words of a mark are read back from the passage", () => {
  const p = passageTokens(q());
  assert.equal(markText(p, { s: 2, e: 3 }), "oat bar");
  assert.equal(markText(p, { s: 10, e: 13 }), "has 40% less sugar");
  assert.equal(markText(p, { s: 19, e: 19 }), "2");
});

test("per-word state and marks convert both ways; a run does not cross a sentence or a change of tag", () => {
  const p = passageTokens(q());
  const words: (string | undefined)[] = new Array(p.tokens.length).fill(undefined);
  words[2] = "like"; words[3] = "like"; words[8] = "like"; words[9] = "like"; words[12] = "dislike"; words[13] = "like";
  const marks = marksFromWords(p, words, { 2: " crunchy ", 12: "" });
  assert.deepEqual(marks, [{ s: 2, e: 3, tag: "like", note: "crunchy" }, { s: 8, e: 8, tag: "like" }, { s: 9, e: 9, tag: "like" }, { s: 12, e: 12, tag: "dislike" }, { s: 13, e: 13, tag: "like" }]);
  assert.deepEqual(wordsFromMarks(p, marks), words);
  const plain = marksFromWords(p, wordsFromMarks(p, [{ s: 0, e: 4 }]));
  assert.deepEqual(plain, [{ s: 0, e: 4 }], "an untagged run is one mark");
});

test("the data file gets counts, the highlighted words, the comments, and a flag per sentence", () => {
  const h = passageTokens(q()).hash;
  const cols = highlightColumns(q({}, TAGS), "T1", { h, marks: [{ s: 2, e: 3, tag: "like", note: "crunchy" }, { s: 10, e: 13, tag: "dislike" }] });
  assert.deepEqual(cols, {
    T1_N: 2, T1_WORDS: 6, T1_TEXT: "oat bar | has 40% less sugar", T1_NOTES: "oat bar: crunchy",
    T1_JSON: JSON.stringify([{ s: 2, e: 3, tag: "like", note: "crunchy" }, { s: 10, e: 13, tag: "dislike" }]), T1_STALE: 0,
    T1_like_N: 1, T1_dislike_N: 1, T1_unclear_N: 0, T1_S1: 1, T1_S2: 1, T1_S3: 0, T1_S4: 0,
  });
  assert.deepEqual(highlightColumns(q(), "T1", undefined), {}, "not answered writes nothing");
  assert.equal(highlightColumns(q(), "T1", { h, marks: [], none: true }).T1_N, 0);
  assert.equal(highlightColumns(q(), "T1", { h, marks: [], none: true }).T1_S1, 0, "in the base, with no sentence highlighted");
  assert.deepEqual(highlightColumns(q(), "T1", { h, marks: [] }), {});
});

test("lint: no passage, too many tags, a tag code that cannot be a variable name", () => {
  assert.deepEqual(lintHighlighter(q({}, TAGS)), []);
  assert.match(lintHighlighter(q({ passage: " " }))[0], /needs the passage/);
  assert.match(lintHighlighter(q({}, [{ code: "very good", label: "x" }]))[0], /tag's code/);
  assert.match(lintHighlighter(q({}, Array.from({ length: 9 }, (_, i) => ({ code: `t${i}`, label: "x" }))))[0], /first 8 tags/);
});
