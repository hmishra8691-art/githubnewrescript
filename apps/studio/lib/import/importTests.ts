import type { SupabaseClient } from "@supabase/supabase-js";
import type { SurveyDefinition } from "@rescript/schema";
import { runScenarios, type CanonicalSurvey, type MapResult } from "@rescript/import";
import { runTestCase, type TestCase, type TestExpectations } from "@rescript/templates";

/**
 * SCRIPT MIGRATION WITH TESTS (Level 5 roadmap I9, Phase 3 — 2026-12-03).
 *
 * A migrated survey used to arrive with a report: this rule was checked and behaved like the source. The report is
 * true on the day of the import and says nothing after the first edit. Here each rule the equivalence check could
 * drive AND found equivalent becomes a regression test in the project's own test suite (§55): the answers that
 * make the source's condition hold (or not), and what the SOURCE says must then happen. Run after any edit, it
 * says whether the survey still behaves as the platform it came from did.
 *
 *   what becomes a test    a scenario that passed, replayed to the end of the interview, whose expectation the
 *                          suite can state: this question is asked, this one is not, the interview ends this way
 *   what does not          a scenario that failed (the import report already says so; a test that starts red and
 *                          is "expected" teaches people to ignore red), one that could not be driven, one whose
 *                          only expectation is "does not end as X" (the suite states how an interview ends, not
 *                          how it does not), and one the suite's own runner does not reproduce
 *
 * EVERY TEST IS RUN ONCE HERE, with the suite's runner, before it is offered: a generated test that does not pass
 * on the survey it was generated from is dropped and counted, never shipped. No baseline is stored: the declared
 * expectation is the test, so a later rewording does not turn the suite amber.
 */
export const IMPORT_TESTS_MAX = 80;
export interface ImportTests {
  cases: TestCase[];
  summary: {
    scenarios: number; equivalent: number; generated: number;
    /** scenarios that passed and still gave no test, by reason */
    notGenerated: { noStatableExpectation: number; notReproduced: number; overLimit: number };
    failed: number; notTestable: number; notRun: number;
    sentence: string;
  };
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const ENDS = new Set(["complete", "screened", "quota_full", "terminated"]);

export function importTestCases(canonical: CanonicalSurvey, mapped: MapResult, opts: { max?: number; budgetMs?: number } = {}): ImportTests {
  const def = mapped.def as SurveyDefinition | null;
  const none = (sentence: string): ImportTests => ({ cases: [], summary: { scenarios: 0, equivalent: 0, generated: 0, notGenerated: { noStatableExpectation: 0, notReproduced: 0, overLimit: 0 }, failed: 0, notTestable: 0, notRun: 0, sentence } });
  if (!def) return none("No survey was built, so there is nothing to test.");
  const max = opts.max ?? IMPORT_TESTS_MAX;
  const report = runScenarios(canonical, mapped, { replay: true, budgetMs: opts.budgetMs ?? 15_000, max: 200 });
  const cases: TestCase[] = [];
  const names = new Set<string>();
  const not = { noStatableExpectation: 0, notReproduced: 0, overLimit: 0 };
  for (const sc of report.scenarios) {
    if (sc.result !== "pass") continue;
    const r = sc.replay;
    const expectations: TestExpectations = {};
    if (r?.shown) expectations.asks = [r.shown];
    if (r?.hidden) expectations.skips = [r.hidden];
    if (r?.end && ENDS.has(r.end)) expectations.endStatus = r.end as TestExpectations["endStatus"];
    if (!r || !Object.keys(expectations).length) { not.noStatableExpectation++; continue; }
    if (cases.length >= max) { not.overLimit++; continue; }
    let name = `Import: ${sc.rule.length > 150 ? `${sc.rule.slice(0, 147)}…` : sc.rule} (${sc.met ? "condition met" : "condition not met"})`;
    if (names.has(name)) name = `${name.slice(0, 190)} #${hash(sc.id)}`;
    const tc: TestCase = {
      id: `import_${hash(sc.id)}`, name, enabled: true,
      notes: `Generated at import from the source's own logic. ${sc.given.length ? `Given: ${sc.given.join("; ")}. ` : ""}The source says: ${[r.shown ? "the question is asked" : "", r.hidden ? "the question is not asked" : "", expectations.endStatus ? `the interview ends ${expectations.endStatus}` : ""].filter(Boolean).join(" and ")}.`.slice(0, 2000),
      input: { answers: r.answers, ...(Object.keys(r.embedded).length ? { embedded: r.embedded } : {}), seed: r.seed },
      expectations, baseline: null,
    };
    /* the suite's runner answers a page its own way: only a test it reproduces is kept */
    let ok = false;
    try { ok = runTestCase(def, tc).verdict === "pass"; } catch { ok = false; }
    if (!ok) { not.notReproduced++; continue; }
    names.add(name);
    cases.push(tc);
  }
  const n = cases.length;
  const sentence = report.scenarios.length === 0 ? "The source has no display logic, skips or branches to test."
    : `${n} regression test${n === 1 ? "" : "s"} generated from ${report.passed} rule check${report.passed === 1 ? "" : "s"} that behave like the source${report.failed ? `; ${report.failed} ${report.failed === 1 ? "behaves differently and is" : "behave differently and are"} in the import report, not in the suite` : ""}${report.notTestable ? `; ${report.notTestable} could not be driven by answers` : ""}${not.notReproduced ? `; ${not.notReproduced} could not be reproduced by the test runner` : ""}.`;
  return { cases, summary: { scenarios: report.scenarios.length, equivalent: report.passed, generated: n, notGenerated: not, failed: report.failed, notTestable: report.notTestable, notRun: report.notRun, sentence } };
}

/** the cases as the test-suite route stores them: field by field, bounded */
export function readImportedCases(raw: unknown): { name: string; notes: string | null; input: TestCase["input"]; expectations: TestExpectations }[] | { error: string } {
  if (!Array.isArray(raw) || !raw.length) return { error: "cases must be a list of test cases." };
  if (raw.length > IMPORT_TESTS_MAX) return { error: `At most ${IMPORT_TESTS_MAX} test cases can be added at once.` };
  const out = [];
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50).map((x) => x.slice(0, 120)) : undefined);
  for (const c of raw as Record<string, unknown>[]) {
    const name = typeof c?.name === "string" ? c.name.trim().slice(0, 200) : "";
    const input = c?.input as Record<string, unknown> | undefined;
    if (!name || !input || typeof input !== "object" || !input.answers || typeof input.answers !== "object") return { error: "A test case needs a name and its answers." };
    const e = (c.expectations ?? {}) as Record<string, unknown>;
    const expectations: TestExpectations = {};
    if (typeof e.endStatus === "string" && ENDS.has(e.endStatus)) expectations.endStatus = e.endStatus as TestExpectations["endStatus"];
    const asks = ids(e.asks), skips = ids(e.skips);
    if (asks?.length) expectations.asks = asks;
    if (skips?.length) expectations.skips = skips;
    if (!Object.keys(expectations).length) return { error: `“${name}” declares nothing to check.` };
    out.push({ name, notes: typeof c.notes === "string" ? c.notes.slice(0, 2000) : null, expectations,
      input: { answers: input.answers as Record<string, unknown>, ...(input.embedded && typeof input.embedded === "object" ? { embedded: input.embedded as Record<string, string> } : {}), seed: typeof input.seed === "number" && Number.isFinite(input.seed) ? Math.round(input.seed) : 1 } });
  }
  return out;
}

/**
 * Store an import's cases in a project's suite. Each is run against THIS project's questionnaire first: the cases
 * were generated from an import's model, and if the project is not that survey any more (blocks left out,
 * questions edited since), a case that names a question it does not have, or that no longer passes, is not stored
 * and is said so. A name the suite already has is left alone (names are unique per survey, ignoring case).
 */
export async function addImportedCases(db: SupabaseClient, surveyId: string, userId: string, def: SurveyDefinition, cases: NonNullable<Exclude<ReturnType<typeof readImportedCases>, { error: string }>>): Promise<{ added: number; skipped: { name: string; reason: string }[] } | { error: string }> {
  const { data: have, error: e0 } = await db.from("survey_test_cases").select("name").eq("survey_id", surveyId);
  if (e0) return { error: e0.message };
  const taken = new Set((have ?? []).map((r) => String((r as { name: unknown }).name).toLowerCase()));
  const rows: Record<string, unknown>[] = [];
  const skipped: { name: string; reason: string }[] = [];
  for (const c of cases) {
    if (taken.has(c.name.toLowerCase())) { skipped.push({ name: c.name, reason: "the suite already has a case with this name" }); continue; }
    const r = runTestCase(def, { id: "candidate", name: c.name, input: c.input, expectations: c.expectations, baseline: null });
    if (r.verdict === "stale") { skipped.push({ name: c.name, reason: "it answers a question this survey does not have" }); continue; }
    if (r.verdict !== "pass") { skipped.push({ name: c.name, reason: `it does not pass on this survey as it is now (${r.failures[0] ?? "the outcome differs"})` }); continue; }
    taken.add(c.name.toLowerCase());
    rows.push({ survey_id: surveyId, created_by: userId, updated_by: userId, name: c.name, notes: c.notes, input: c.input, expectations: c.expectations });
  }
  if (rows.length) { const { error } = await db.from("survey_test_cases").insert(rows); if (error) return { error: error.message }; }
  return { added: rows.length, skipped };
}
