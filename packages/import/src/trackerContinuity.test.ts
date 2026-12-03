import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { buildVariableDictionary } from "@rescript/engine";
import { applyContinuityFixes, continuityCrosswalk, continuityReport, waveBookOfDefinition, waveBookOfTable, wordSimilarity } from "./trackerContinuity.js";

/* I7 — the earlier wave beside the imported survey. */
const AGREE = [{ code: 1, label: "Strongly disagree" }, { code: 2, label: "Disagree" }, { code: 3, label: "Neither" }, { code: 4, label: "Agree" }, { code: 5, label: "Strongly agree" }];
const BRANDS = [{ code: 1, label: "Acme" }, { code: 2, label: "Bolt" }, { code: 3, label: "Corva" }];
const make = (over: { sat?: unknown[]; satText?: string; brands?: unknown[]; brandVar?: string; extra?: unknown[]; flow?: unknown[]; satType?: string } = {}) => SurveyDefinition.parse({
  meta: { id: "t", code: "T", title: "Brand tracker", version: "1", schemaVersion: 1, status: "draft" },
  questions: [
    { id: "q1", code: "Q1", variableName: over.brandVar ?? "BRAND", type: "single_select", text: "Which brand do you use most often?", options: over.brands ?? BRANDS },
    { id: "q2", code: "Q2", variableName: "SAT", type: over.satType ?? "single_select", text: over.satText ?? "How much do you agree that the brand you use most often is good value for money?", options: over.sat ?? AGREE },
    { id: "q3", code: "Q3", variableName: "AGE", type: "numeric", text: "How old are you?" },
    { id: "q4", code: "Q4", variableName: "WHY", type: "open_text", text: "Why?", displayLogic: { type: "rule", source: { kind: "question", ref: "q2" }, operator: "eq", value: 5 } },
    ...(over.extra ?? []),
  ],
  flow: over.flow ?? [{ type: "page", id: "p1", questionIds: ["q1", "q2", "q3"] }, { type: "page", id: "p2", questionIds: ["q4", ...((over.extra ?? []) as { id: string }[]).map((q) => q.id)] }, { type: "end", id: "e", status: "complete" }],
});
const item = (r: ReturnType<typeof continuityReport>, name: string) => r.items.find((i) => i.previous === name)!;

test("the same questionnaire continues, variable for variable", () => {
  const r = continuityReport(waveBookOfDefinition(make()), make());
  assert.equal(r.summary.tracked, r.items.length);
  assert.ok(r.items.length >= 4);
  assert.ok(r.items.every((i) => i.verdict === "continuous"), JSON.stringify(r.items.filter((i) => i.verdict !== "continuous")));
  assert.deepEqual(r.fixes, []);
  assert.match(r.summary.sentence, /0 would break the trend and 0 are not in this survey/);
});

test("a scale whose codes run the other way breaks the trend, and the fix is mechanical", () => {
  const flipped = AGREE.map((o, i) => ({ code: 5 - i, label: o.label }));
  const now = make({ sat: flipped });
  const r = continuityReport(waveBookOfDefinition(make()), now);
  const sat = item(r, "SAT");
  assert.equal(sat.verdict, "break");
  const d = sat.differences.find((x) => x.kind === "codes_moved")!;
  assert.equal(d.fixable, true);
  assert.match(d.sentence, /4 answers have a different code now/);
  assert.deepEqual(sat.recode, { "1": "5", "2": "4", "4": "2", "5": "1" });
  assert.equal(r.fixes.length, 1);
  /* applied through the engine: the options carry the earlier codes, and the rule that read code 5 follows its answer */
  const out = applyContinuityFixes(now, r.fixes);
  assert.deepEqual(out.refused, []);
  const q2 = out.def.questions.find((q) => q.id === "q2")!;
  assert.deepEqual(q2.options!.map((o) => [o.code, o.label]), AGREE.map((o) => [o.code, o.label]));
  assert.equal(q2.options!.find((o) => o.label === "Strongly agree")!.code, 5);
  /* before the fix "5" was Strongly disagree; the rule pointed at that answer and still does */
  const rule = out.def.questions.find((q) => q.id === "q4")!.displayLogic as { value: unknown };
  assert.equal(String(rule.value), "1");
  assert.equal(now.questions.find((q) => q.id === "q2")!.options![0]!.code, 5, "the input is not changed");
  const again = continuityReport(waveBookOfDefinition(make()), out.def);
  assert.ok(!item(again, "SAT").differences.some((x) => x.kind === "codes_moved"));
});

test("the same code with another answer is a break nobody can fix by renumbering", () => {
  const r = continuityReport(waveBookOfDefinition(make()), make({ brands: [{ code: 1, label: "Acme" }, { code: 2, label: "Dune" }, { code: 3, label: "Corva" }] }));
  const b = item(r, "BRAND");
  assert.equal(b.verdict, "break");
  assert.match(b.differences.find((x) => x.kind === "code_meaning")!.sentence, /Code 2 meant “Bolt” and now means “Dune”/);
  assert.equal(r.fixes.length, 0);
});

test("an answer added, dropped or reworded is something to review, not a break", () => {
  const r = continuityReport(waveBookOfDefinition(make()), make({ brands: [{ code: 1, label: "Acme" }, { code: 2, label: "Bolt Ltd" }, { code: 4, label: "Dune" }] }));
  const b = item(r, "BRAND");
  assert.equal(b.verdict, "review");
  assert.deepEqual(b.differences.map((d) => d.kind).sort(), ["answer_added", "answer_removed", "answer_reworded"]);
});

test("a scale of another length is a break; the opposite order is a review", () => {
  const seven = ["Strongly disagree", "Disagree", "Somewhat disagree", "Neither", "Somewhat agree", "Agree", "Strongly agree"].map((label, i) => ({ code: i + 1, label }));
  const longer = continuityReport(waveBookOfDefinition(make()), make({ sat: seven }));
  assert.ok(item(longer, "SAT").differences.some((d) => d.kind === "scale_length" && d.verdict === "break"));
  const shownBackwards = continuityReport(waveBookOfDefinition(make()), make({ sat: [...AGREE].reverse() }));
  const s = item(shownBackwards, "SAT");
  assert.deepEqual(s.differences.map((d) => d.kind), ["order_reversed"]);
  assert.equal(s.verdict, "review");
});

test("wording: a small rewording is reviewed, a different question is a break, with both texts shown", () => {
  assert.equal(wordSimilarity("How old are you?", "how old are you"), 1);
  const small = continuityReport(waveBookOfDefinition(make()), make({ satText: "How much do you agree that the brand you use most often is very good value for money?" }));
  const d1 = item(small, "SAT").differences[0]!;
  assert.equal(d1.kind, "wording"); assert.equal(d1.verdict, "review");
  const other = continuityReport(waveBookOfDefinition(make()), make({ satText: "Would you recommend it to a friend?" }));
  const d2 = item(other, "SAT").differences[0]!;
  assert.equal(d2.verdict, "break");
  assert.match(d2.sentence, /Was: “how much do you agree/);
});

test("a variable under another name is matched by its label and can be renamed back; one that is gone is a break; a new one is listed", () => {
  const now = make({ brandVar: "MAIN_BRAND", extra: [{ id: "q9", code: "Q9", variableName: "NPS", type: "numeric", text: "How likely are you to recommend it?" }] });
  const prev = waveBookOfDefinition(make({ extra: [{ id: "q8", code: "Q8", variableName: "CHURN", type: "numeric", text: "How many months until you switch?" }] }));
  const r = continuityReport(prev, now);
  const b = item(r, "BRAND");
  assert.equal(b.current, "MAIN_BRAND"); assert.equal(b.matchedBy, "label");
  assert.deepEqual(r.fixes, [{ type: "rename_variable", from: "MAIN_BRAND", to: "BRAND" }]);
  assert.equal(item(r, "CHURN").current, null);
  assert.equal(r.summary.missing, 1);
  assert.deepEqual(r.added.map((a) => a.name), ["NPS"]);
  const out = applyContinuityFixes(now, r.fixes);
  assert.deepEqual(out.refused, []);
  assert.ok(buildVariableDictionary(out.def).some((v) => v.name === "BRAND"));
});

test("against a data file: codes by value label, a code the survey no longer has, and labels only ever 'to check'", () => {
  const table = {
    header: ["respid", "BRAND", "SAT", "AGE", "weight", "OLDQ"],
    rows: [["1", "1", "9", "34", "1.1", "x"], ["2", "3", "4", "51", "0.9", "y"]],
    labels: { BRAND: "Brand used most", SAT: "Good value", AGE: "Completely different label about holidays abroad" },
    valueLabels: { BRAND: [["1", "Acme"], ["2", "Corva"], ["3", "Bolt"]] as [string, string][] },
  };
  const book = waveBookOfTable(table);
  assert.deepEqual(book.variables.map((v) => v.name), ["BRAND", "SAT", "AGE", "OLDQ"]);
  const r = continuityReport(book, make());
  assert.deepEqual(item(r, "BRAND").recode, { "2": "3", "3": "2" });
  assert.match(item(r, "SAT").differences.find((d) => d.kind === "orphan_code")!.sentence, /holds the value 9/);
  const age = item(r, "AGE");
  assert.deepEqual(age.differences.map((d) => [d.kind, d.verdict]), [["wording_check", "review"]]);
  assert.equal(item(r, "OLDQ").current, null);
  const rows = continuityCrosswalk(r);
  assert.deepEqual(rows[0], ["earlier_variable", "current_variable", "verdict", "earlier_code", "current_code"]);
  assert.ok(rows.some((x) => x.join(",") === "BRAND,BRAND,break,2,3"));
});

test("a fix the engine refuses is reported and nothing is forced", () => {
  const now = make();
  const out = applyContinuityFixes(now, [{ type: "recode_options", questionId: "q1", questionCode: "Q1", codes: [{ label: "Acme", from: "1", to: "2" }] }, { type: "rename_variable", from: "BRAND", to: "SAT" }]);
  assert.equal(out.applied.length, 0);
  assert.equal(out.refused.length, 2);
  assert.match(out.refused[0]!.reason, /code 2 is already used/);
  assert.equal(out.def, now);
});
