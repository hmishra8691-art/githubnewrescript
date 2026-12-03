import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type TextFrame } from "@rescript/schema";
import { def as fixtureDef, synthRows, spec } from "./analyses/fixture.js";
import { buildDataset, numericColumn, categoricalColumn } from "./dataset.js";
import { runAnalysis } from "./analyses/index.js";
import { textVariableMetadata, words, codeAnswer, findItems, editDistance, readNumber, withTextVariables, computeFrame, checkFrame, frameProblems } from "./textToNumbers.js";

/** Open text to numbers (M9). */
const CODES = [
  { code: "PRICE", label: "Price", any: ["price*", "expensive", "cost*", "cheap", "value for money"], net: "MONEY" },
  { code: "SERVICE", label: "Service", any: ["service", "support", "staff", "helpful"], net: "PEOPLE" },
  { code: "QUALITY", label: "Quality", any: ["quality", "well made"], unlessNegated: true },
  { code: "ART", label: "Art", any: ["art"] },
  { code: "DELIVERY", label: "Delivery", any: ["deliver*", "shipping"], not: ["free delivery"] },
];

test("words: lower-cased, accents folded, punctuation gone, apostrophes kept inside a word", () => {
  assert.deepEqual(words("It’s TOO expensive — café, déjà-vu!"), ["it's", "too", "expensive", "cafe", "deja", "vu"]);
});

test("a code matches whole words, prefixes with *, phrases in order; not as a substring", () => {
  assert.deepEqual(codeAnswer("Smart design but pricey", CODES), ["PRICE"], "“art” is not in “smart”; price* matches pricey");
  assert.deepEqual(codeAnswer("I love art", CODES), ["ART"]);
  assert.deepEqual(codeAnswer("Good value for money and helpful staff", CODES), ["PRICE", "SERVICE"]);
  assert.deepEqual(codeAnswer("value, for what it is, money well spent", CODES), [], "a phrase needs its words in order and adjacent");
  assert.deepEqual(codeAnswer("COSTS too much", CODES), ["PRICE"]);
  assert.deepEqual(codeAnswer("", CODES), []);
});

test("unlessNegated withholds a code after not / no / never / n't; a plain code still counts a mention; `not` terms block", () => {
  assert.deepEqual(codeAnswer("great quality", CODES), ["QUALITY"]);
  assert.deepEqual(codeAnswer("not good quality", CODES), []);
  assert.deepEqual(codeAnswer("it isn't really quality", CODES), []);
  assert.deepEqual(codeAnswer("quality is not the issue, the build is quality", CODES), ["QUALITY"], "one un-negated mention is enough");
  assert.deepEqual(codeAnswer("not expensive", CODES), ["PRICE"], "a code without unlessNegated counts the mention");
  assert.deepEqual(codeAnswer("slow delivery", CODES), ["DELIVERY"]);
  assert.deepEqual(codeAnswer("free delivery was nice", CODES), []);
});

test("edit distance, with transpositions, stopping past the limit", () => {
  assert.equal(editDistance("adidas", "addidas"), 1); assert.equal(editDistance("nike", "niek"), 1);
  assert.equal(editDistance("samsung", "samsnug"), 1); assert.equal(editDistance("apple", "orange"), 3);
});

const BRANDS = [{ code: "COKE", label: "Coca-Cola", aliases: ["coke", "coca cola"] }, { code: "PEPSI", label: "Pepsi" }, { code: "FANTA", label: "Fanta" }, { code: "TAB", label: "Tab" }, { code: "SPRITE", label: "Sprite" }, { code: "SPRING", label: "Spring" }];

test("a list finds names, aliases, joined and misspelt forms, in the order written; short names are never guessed", () => {
  const got = (t: string, fuzzy = true) => findItems(t, BRANDS, fuzzy).map((m) => m.code);
  assert.deepEqual(got("pepsi, then coke and Fanta"), ["PEPSI", "COKE", "FANTA"]);
  assert.deepEqual(got("Coca Cola"), ["COKE"]); assert.deepEqual(got("cocacola"), ["COKE"]); assert.deepEqual(got("coca-cola!"), ["COKE"]);
  assert.deepEqual(got("pespi and fantaa"), ["PEPSI", "FANTA"], "one edit on a five-letter name");
  assert.deepEqual(got("pespi and fantaa", false), [], "with fuzzy off only exact names");
  assert.deepEqual(got("tap water, a tub"), [], "a three-letter name is matched exactly or not at all");
  assert.deepEqual(got("Tab"), ["TAB"]);
  assert.deepEqual(got("sprite"), ["SPRITE"], "an exact name is not also a near-miss of its neighbour");
  assert.deepEqual(got("spring"), ["SPRING"]);
  assert.deepEqual(got("coke coke COKE"), ["COKE"], "once per answer");
  const m = findItems("I drink pespi", BRANDS)[0]!;
  assert.equal(m.fuzzy, true); assert.equal(m.written, "pespi"); assert.equal(m.at, 2);
});

test("numbers: digits, separators, words, fixed words, none; vague amounts are not numbers", () => {
  const v = (t: string, o = {}) => readNumber(t, o).value;
  assert.equal(v("about 3"), 3); assert.equal(v("1,200 a year"), 1200); assert.equal(v("£5.50"), 5.5); assert.equal(v("5k"), 5000); assert.equal(v("50%"), 50);
  assert.equal(v("twenty five"), 25); assert.equal(v("a hundred and twenty"), 120); assert.equal(v("two thousand three hundred"), 2300); assert.equal(v("Thirty-five."), 35);
  assert.equal(v("twice a week"), 2); assert.equal(v("a couple"), 2); assert.equal(v("half a dozen"), 6); assert.equal(v("a dozen"), 12);
  assert.equal(v("none"), 0); assert.equal(v("never"), 0); assert.equal(v("never", { noneIsZero: false }), null);
  assert.equal(v("a few"), null); assert.equal(v("lots"), null); assert.equal(v("don't know"), null); assert.equal(v("5m"), null);
});

test("numbers: a range is a range (midpoint, low or high); several unrelated numbers take the first and say so", () => {
  assert.deepEqual(readNumber("2-3 times"), { value: 2.5, range: [2, 3] });
  assert.deepEqual(readNumber("3 or 4"), { value: 3.5, range: [3, 4] });
  assert.deepEqual(readNumber("between 10 and 20"), { value: 15, range: [10, 20] });
  assert.equal(readNumber("2 to 3", { range: "low" }).value, 2); assert.equal(readNumber("two to three", { range: "high" }).value, 3);
  assert.deepEqual(readNumber("2 kids and 3 dogs"), { value: 2, several: true }, "“and” is a range only after “between”");
  assert.deepEqual(readNumber("10 to 5"), { value: 10, several: true }, "a falling pair is not a range");
});

/* the fixture's comments: four positive and four negative phrases */
const def = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(fixtureDef)), questions: [...JSON.parse(JSON.stringify(fixtureDef)).questions, { id: "q_brand_open", code: "Q20", variableName: "BRANDS_OPEN", type: "open_text", text: "Which soft drinks come to mind?" }, { id: "q_cups", code: "Q21", variableName: "CUPS_OPEN", type: "open_text", text: "How many cups a day?" }], flow: [{ type: "page", id: "p1", questionIds: [...JSON.parse(JSON.stringify(fixtureDef)).questions.map((q: { id: string }) => q.id), "q_brand_open", "q_cups"] }, { type: "end", id: "e", status: "complete" }] });
const BRAND_TEXT = ["Coke and Pepsi", "pepsi", "fanta, coke", "", "water", "Pespi", "coca cola"], CUP_TEXT = ["2", "three", "2-3", "none", "", "lots", "about 40"];
const rows = synthRows(350).map((r, i) => ({ ...r, answers: { ...r.answers, q_brand_open: BRAND_TEXT[i % 7], q_cups: CUP_TEXT[i % 7] } }));
const ds = buildDataset(def, rows, { spec });
const FRAMES: TextFrame[] = [
  { id: "f_comments", variable: "TEXT", name: "WHY", kind: "codes", codes: [{ code: "PRICE", label: "Price", any: ["expensive", "value"], net: "MONEY" }, { code: "SERVICE", label: "Service", any: ["service", "support", "helpful"] }, { code: "DELIVERY", label: "Delivery", any: ["deliver*"] }], nets: [{ code: "MONEY", label: "Money" }] },
  { id: "f_brands", variable: "BRANDS_OPEN", name: "UNAIDED", kind: "list", items: BRANDS },
  { id: "f_cups", variable: "CUPS_OPEN", kind: "number", max: 20 },
  { id: "f_sent", variable: "TEXT", kind: "sentiment" },
];

test("frames become variables on the dataset: flags, nets, uncoded, the multiple-choice variable; no text is missing, never 0", () => {
  const out = withTextVariables(def, ds, FRAMES);
  assert.deepEqual(out.warnings, []);
  const d = out.dataset;
  for (const n of ["WHY_PRICE", "WHY_SERVICE", "WHY_DELIVERY", "WHY_NET_MONEY", "WHY_UNCODED", "WHY_CODES", "UNAIDED_COKE", "UNAIDED_PEPSI", "UNAIDED_UNCODED", "UNAIDED_FIRST", "UNAIDED_N", "CUPS_OPEN_NUM", "TEXT_SENT"]) assert.ok(d.byName.has(n), n);
  assert.equal(ds.byName.has("WHY_PRICE"), false, "the dataset given is not changed");
  assert.equal(d.byName.get("WHY_PRICE")!.role, "categorical"); assert.equal(d.byName.get("WHY_CODES")!.role, "multi"); assert.equal(d.byName.get("UNAIDED_N")!.role, "numeric"); assert.equal(d.byName.get("TEXT_SENT")!.role, "scale");
  assert.equal(d.byName.get("WHY_PRICE")!.derived, true); assert.equal(d.byName.get("WHY_PRICE")!.questionCode, "Q11");
  /* brands: 50 respondents per text pattern */
  const coke = numericColumn(d, "UNAIDED_COKE"), first = categoricalColumn(d, "UNAIDED_FIRST"), n = numericColumn(d, "UNAIDED_N"), un = numericColumn(d, "UNAIDED_UNCODED");
  assert.equal(coke.filter((v) => v === 1).length, 150); assert.equal(coke.filter((v) => v === 0).length, 150); assert.equal(coke.filter((v) => v == null).length, 50, "no text is missing");
  assert.equal(first.filter((v) => v === "COKE").length, 100); assert.equal(first.filter((v) => v === "FANTA").length, 50); assert.equal(first.filter((v) => v === "PEPSI").length, 100);
  assert.equal(n.filter((v) => v === 2).length, 100); assert.equal(un.filter((v) => v === 1).length, 50, "“water” names nothing on the list");
  /* cups: 2, 3, 2.5, 0, missing, missing ("lots"), missing (40 is over the limit) */
  const cups = numericColumn(d, "CUPS_OPEN_NUM");
  assert.equal(cups.filter((v) => v != null).length, 200); assert.equal(cups.filter((v) => v === 2.5).length, 50); assert.equal(cups.filter((v) => v === 0).length, 50);
});

test("each frame's report: the base, what was coded, the uncoded answers to read and the words in them, what could not be read", () => {
  const out = withTextVariables(def, ds, FRAMES);
  const [why, brands, cups, sent] = out.reports;
  assert.equal(brands!.answered, 300); assert.equal(brands!.coded, 250); assert.equal(brands!.uncoded, 50);
  assert.deepEqual(brands!.uncodedSample, [{ text: "water", n: 50 }]);
  assert.deepEqual(brands!.fuzzyMatches, [{ written: "pespi", item: "Pepsi", n: 50 }]);
  assert.equal(brands!.counts.find((c) => c.name === "UNAIDED_PEPSI")!.n, 150);
  assert.equal(cups!.answered, 300); assert.equal(cups!.coded, 200); assert.equal(cups!.ranges, 50); assert.equal(cups!.outOfRange, 50);
  assert.deepEqual(cups!.uncodedSample.map((u) => u.text).sort(), ["about 40", "lots"]);
  assert.match(cups!.counts[0]!.label, /mean 1\.88, median 2, 0 to 3/);
  assert.ok(why!.answered > 0 && why!.coded + why!.uncoded === why!.answered);
  assert.ok(why!.uncodedSample.length > 0 && why!.candidates.length > 0, "the comments the frame misses, and their commonest words");
  assert.ok(why!.candidates.every((c) => !["expensive", "value", "service", "support", "helpful"].includes(c.word)));
  assert.equal(sent!.counts.reduce((s, c) => s + c.n, 0), sent!.answered);
});

test("the variables work in ordinary analyses: a crosstab of a code by gender, a mean of the number, the multiple-choice variable", () => {
  const d = withTextVariables(def, ds, FRAMES).dataset;
  const x = runAnalysis({ name: "x", kind: "crosstab", dataset: spec, variables: ["WHY_PRICE", "GENDER"], rows: ["WHY_PRICE"], columns: ["GENDER"], measure: "pct_col", options: { significance: true } }, d);
  assert.equal(x.error, undefined, x.warnings.join(" ")); assert.ok(x.tables[0]!.rows.length >= 2);
  const m = runAnalysis({ name: "m", kind: "descriptive", dataset: spec, variables: ["CUPS_OPEN_NUM"] }, d);
  assert.equal(m.tables[0]!.rows.find((r) => r.stat === "Mean")!.value, 1.88);
  assert.equal(m.base.n, 200, "the base is those whose answer was a number");
  const f = runAnalysis({ name: "f", kind: "descriptive", dataset: spec, variables: ["WHY_CODES", "UNAIDED_FIRST"] }, d);
  assert.equal(f.error, undefined); assert.ok(f.tables.length >= 2);
  const t = runAnalysis({ name: "t", kind: "test", dataset: spec, variables: ["SAT", "TEXT_SENT"], options: { test: "anova_one_way" } }, d);
  assert.equal(t.error, undefined);
  assert.ok(t.tests[0]!.p! < 0.001, "the fixture writes positive comments when satisfied");
});

test("a frame that cannot be computed is not, and says why; the rest still are; a second pass adds nothing", () => {
  const bad: TextFrame[] = [
    { id: "a", variable: "NOPE", kind: "sentiment" }, { id: "b", variable: "SAT", kind: "sentiment" },
    { id: "c", variable: "TEXT", kind: "codes", codes: [] }, { id: "d", variable: "TEXT", name: "GENDER", kind: "codes", codes: [{ code: "X", label: "X", any: [] }, { code: "x", label: "again", any: ["a"], net: "N1" }] },
    { id: "e", variable: "TEXT", name: "P", kind: "number", min: 5, max: 1 }, { id: "f", variable: "TEXT", name: "L", kind: "list", items: [{ code: "FIRST", label: "First" }] },
    FRAMES[1]!,
  ];
  const out = withTextVariables(def, ds, bad);
  const w = out.warnings.join("\n");
  assert.match(w, /“a” \(NOPE\): NOPE is not a variable/); assert.match(w, /“b” \(SAT\): Overall satisfaction \(SAT\) is not an open-ended text question/);
  assert.match(w, /“c”.*no codes/); assert.match(w, /“d”.*Code X is declared more than once.*Code X has no words.*names the net N1/s);
  assert.match(w, /“e”.*lowest accepted number is above the highest/); assert.match(w, /“f”.*“FIRST” cannot be an item's code/);
  assert.ok(out.dataset.byName.has("UNAIDED_COKE"), "the good frame is computed");
  assert.equal(out.reports.length, 7);
  /* a name that is already a survey variable */
  const clash = withTextVariables(def, ds, [{ id: "g", variable: "TEXT", name: "ITEMS", kind: "codes", codes: [{ code: "a", label: "A", any: ["great"] }] }]);
  assert.match(clash.warnings[0]!, /already has ITEMS_a/);
  assert.equal(clash.dataset.byName.get("ITEMS_a")!.derived, false);
  const again = withTextVariables(def, out.dataset, [FRAMES[1]!]);
  assert.equal(again.dataset.variables.length, out.dataset.variables.length); assert.deepEqual(again.warnings, []);
  assert.deepEqual(frameProblems(FRAMES[0]!, (n) => ds.byName.get(n)), []);
  assert.deepEqual(withTextVariables(def, ds, []).dataset, ds);
});

test("the plan carries the frames: a survey definition with text frames parses, and the dataset reads them from it", () => {
  const withPlan = SurveyDefinition.parse({ ...JSON.parse(JSON.stringify(def)), research: { analysisPlan: { textFrames: FRAMES } } });
  assert.equal(withPlan.research!.analysisPlan!.textFrames!.length, 4);
  const out = withTextVariables(withPlan, buildDataset(withPlan, rows, { spec }));
  assert.equal(out.reports.length, 4); assert.ok(out.dataset.byName.has("UNAIDED_FIRST"));
  assert.deepEqual(computeFrame(ds, FRAMES[2]!).report.variables, ["CUPS_OPEN_NUM"]);
  /* the picker's metadata, made without data, is exactly what the dataset then carries */
  const meta = textVariableMetadata(withPlan, ds.variables);
  assert.deepEqual(meta.map((m) => m.name), out.reports.flatMap((r) => r.variables));
  for (const m of meta) assert.deepEqual(out.dataset.byName.get(m.name), m);
});

test("checkFrame: a code frame scored against a person's coding, per code, with the answers it got wrong", () => {
  const labelled = [
    { text: "too expensive", codes: ["PRICE"] }, { text: "pricey and slow delivery", codes: ["PRICE", "DELIVERY"] }, { text: "costs a fortune", codes: ["PRICE"] },
    { text: "it was dear", codes: ["PRICE"] }, { text: "the staff were rude", codes: ["SERVICE"] }, { text: "state of the art", codes: [] }, { text: "fine", codes: [] },
  ];
  const r = checkFrame(CODES, labelled);
  const price = r.perCode.find((c) => c.code === "PRICE")!, art = r.perCode.find((c) => c.code === "ART")!;
  assert.equal(price.truePositive, 3); assert.equal(price.falseNegative, 1); assert.deepEqual(price.misses, ["it was dear"]);
  assert.equal(price.precision, 1); assert.equal(price.recall, 0.75);
  assert.equal(art.falsePositive, 1); assert.deepEqual(art.wrong, ["state of the art"]); assert.equal(art.precision, 0); assert.equal(art.recall, null);
  assert.equal(r.n, 7); assert.equal(r.exact, 5);
});
