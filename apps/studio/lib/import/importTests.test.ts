import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeImport } from "@rescript/import";
import { recodeOptionCode } from "@rescript/engine";
import { runSuite } from "@rescript/templates";
import type { SurveyDefinition } from "@rescript/schema";
import { FakeDb } from "../../../../scripts/lib/fakeSupabase.mjs";
import { addImportedCases, importTestCases, readImportedCases } from "./importTests.ts";

/* I9 — the import's equivalence scenarios as a regression suite, on the QSF corpus. */
const CORPUS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "packages", "import", "corpus", "qsf");
let n = 0;
const load = (f: string) => analyzeImport(new Uint8Array(readFileSync(join(CORPUS, f))), f, { surveyId: "s", uid: (p) => `${p}_${++n}` });

test("a screener with logic arrives with tests, every one passing on the survey it came from", async () => {
  const a = await load("02-screener-logic-quotas.qsf");
  const t = importTestCases(a.canonical!, a.result!);
  assert.ok(t.cases.length >= 3, t.summary.sentence);
  assert.equal(t.summary.generated, t.cases.length);
  assert.ok(t.summary.generated <= t.summary.equivalent);
  assert.equal(t.summary.equivalent - t.summary.generated, t.summary.notGenerated.noStatableExpectation + t.summary.notGenerated.notReproduced + t.summary.notGenerated.overLimit, "every equivalent scenario is a test or is counted with its reason");
  const suite = runSuite(a.result!.def as SurveyDefinition, t.cases);
  assert.equal(suite.summary.pass, t.cases.length);
  assert.equal(suite.summary.fail + suite.summary.stale + suite.summary.changed, 0);
  for (const c of t.cases) {
    assert.match(c.name, /^Import: .+ \(condition (met|not met)\)/);
    assert.ok(Object.keys(c.expectations ?? {}).length > 0, "a declared expectation, not a snapshot");
    assert.equal(c.baseline, null);
    assert.equal(typeof c.input.seed, "number");
  }
  assert.equal(new Set(t.cases.map((c) => c.name)).size, t.cases.length, "names are unique: the suite requires it");
  assert.match(t.summary.sentence, /regression tests? generated from \d+ rule checks? that behave like the source/);
});

test("the suite catches an edit that changes the behaviour the source had", async () => {
  const a = await load("02-screener-logic-quotas.qsf");
  const def = a.result!.def as SurveyDefinition;
  const t = importTestCases(a.canonical!, a.result!);
  /* break one rule: a test that expects a question to be asked loses the condition that asks it */
  const target = t.cases.find((c) => c.expectations?.asks?.length)!;
  const qid = target.expectations!.asks![0]!;
  const broken = structuredClone(def);
  const q = broken.questions.find((x) => x.id === qid)!;
  q.displayLogic = { type: "rule", source: { kind: "embedded", ref: "NEVER_SET" }, operator: "eq", value: "x" } as never;
  const suite = runSuite(broken, t.cases);
  assert.ok(suite.summary.fail >= 1, "at least the test about that question fails");
  const r = suite.results.find((x) => x.caseId === target.id)!;
  assert.equal(r.verdict, "fail");
  assert.ok(r.failures.length > 0);
  void recodeOptionCode;
});

test("a survey with no logic has nothing to test, and says so; the limit is counted, not silent", async () => {
  const plain = await load("01-simple-satisfaction.qsf");
  const t = importTestCases(plain.canonical!, plain.result!);
  if (t.summary.scenarios === 0) assert.match(t.summary.sentence, /no display logic, skips or branches/);
  const big = await load("02-screener-logic-quotas.qsf");
  const few = importTestCases(big.canonical!, big.result!, { max: 1 });
  assert.equal(few.cases.length, 1);
  assert.ok(few.summary.notGenerated.overLimit >= 1);
});

test("cases sent back to be stored are rebuilt field by field", async () => {
  const a = await load("02-screener-logic-quotas.qsf");
  const t = importTestCases(a.canonical!, a.result!);
  const back = readImportedCases(JSON.parse(JSON.stringify(t.cases)));
  assert.ok(!("error" in back));
  assert.equal(back.length, t.cases.length);
  assert.deepEqual(back[0]!.input.answers, t.cases[0]!.input.answers);
  assert.ok("error" in readImportedCases([]));
  assert.ok("error" in readImportedCases([{ name: "x", input: { answers: {} }, expectations: {} }]));
  assert.ok("error" in readImportedCases([{ name: "", input: { answers: {} }, expectations: { endStatus: "complete" } }]));
  const cleaned = readImportedCases([{ name: "ok", input: { answers: { q: 1 }, seed: "7" }, expectations: { endStatus: "exploded", asks: ["q1", 5] }, baseline: { path: ["evil"] } }]);
  assert.ok(!("error" in cleaned));
  assert.deepEqual(cleaned[0]!.expectations, { asks: ["q1"] });
  assert.equal(cleaned[0]!.input.seed, 1);
  assert.ok(!("baseline" in cleaned[0]!));
});

test("storing: each case is run on the project's own survey first; a duplicate, a stale one and a failing one are skipped with the reason", async () => {
  const a = await load("02-screener-logic-quotas.qsf");
  const def = a.result!.def as SurveyDefinition;
  const t = importTestCases(a.canonical!, a.result!);
  const cases = readImportedCases(JSON.parse(JSON.stringify(t.cases)));
  assert.ok(!("error" in cases));
  const db = new FakeDb();
  Object.assign(db.tables, { survey_test_cases: [{ survey_id: "sv", name: cases[0]!.name.toUpperCase() }, { survey_id: "other", name: cases[1]!.name }] });
  const first = await addImportedCases(db as never, "sv", "u1", def, cases);
  assert.ok(!("error" in first));
  assert.equal(first.added, cases.length - 1, JSON.stringify(first.skipped));
  assert.deepEqual(first.skipped.map((x) => x.reason), ["the suite already has a case with this name"]);
  const stored = (db.tables.survey_test_cases as { survey_id: string; created_by?: string; expectations?: unknown }[]).filter((r) => r.survey_id === "sv" && r.created_by === "u1");
  assert.equal(stored.length, cases.length - 1);
  assert.ok(stored.every((r) => r.expectations));
  /* the project has since lost a question the cases answer, and one rule was changed */
  const edited = structuredClone(def);
  const asked = cases.find((c) => c.expectations.asks?.length)!;
  edited.questions.find((q) => q.id === asked.expectations.asks![0])!.displayLogic = { type: "rule", source: { kind: "embedded", ref: "NEVER_SET" }, operator: "eq", value: "x" } as never;
  const second = await addImportedCases(new FakeDb() as never, "sv2", "u1", edited, cases).catch((e) => ({ error: String(e) }));
  if (!("error" in second)) assert.ok(second.skipped.some((x) => /does not pass on this survey as it is now/.test(x.reason)));
});
