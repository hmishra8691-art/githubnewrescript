import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { pretestSurvey } from "./pretest.js";

/* A13 (2026-12-02): the cognitive pre-test over simulated respondents' paths. */
const scale = [1, 2, 3, 4, 5].map((c) => ({ code: String(c), label: `Point ${c}` }));
const vague = ["Never", "Rarely", "Sometimes", "Often", "Very often"].map((l, i) => ({ code: String(i + 1), label: l }));
const q = (id: string, type: string, text: string, extra: Record<string, unknown> = {}) => ({ id, code: id.toUpperCase(), variableName: id.toUpperCase(), type, text, required: true, ...extra });
const def = (questions: Record<string, unknown>[], pages: string[][]) => SurveyDefinition.parse({
  meta: { id: "pt", code: "PT", title: "Pre-test", version: "1" },
  questions,
  flow: [...pages.map((ids, i) => ({ type: "page", id: `p${i}`, questionIds: ids })), { type: "end", id: "e", status: "complete" }],
});

test("ambiguity: vague frequency answers, a behaviour question with no time frame, an abbreviation never spelled out, a double negative", () => {
  const d = def([
    q("freq", "single_select", "How often do you shop online?", { options: vague }),
    q("bought", "single_select", "Have you bought a laptop?", { options: [{ code: "1", label: "Yes" }, { code: "2", label: "No" }] }),
    q("nps", "single_select", "Rate your satisfaction with the CRM.", { options: scale }),
    q("neg", "single_select", "Do you not disagree that the service is unreliable?", { options: scale }),
    q("ok", "single_select", "In the past 3 months, how many times did you visit a store?", { options: [{ code: "1", label: "None" }, { code: "2", label: "1 to 2 times" }, { code: "3", label: "3 or more times" }] }),
  ], [["freq"], ["bought"], ["nps"], ["neg"], ["ok"]]);
  const r = pretestSurvey(d, { respondents: 20 });
  const rules = (id: string) => r.findings.filter((f) => f.questionIds.includes(id)).map((f) => f.rule);
  assert.ok(rules("freq").includes("vague_frequency"));
  assert.ok(rules("bought").includes("no_time_frame"));
  assert.ok(rules("nps").includes("undefined_abbreviation"));
  assert.ok(rules("neg").includes("double_negative"));
  assert.deepEqual(rules("ok"), [], "a time frame and numbered answers are not ambiguous");
  for (const f of r.findings) assert.ok(f.respondents > 0 && f.respondents <= r.paths.respondents);
  assert.equal(r.simulatedRespondents, true);
  assert.match(r.label, /never data/);
});

test("an abbreviation the survey spells out somewhere is not flagged", () => {
  const d = def([
    q("intro", "single_select", "Do you use customer relationship management (CRM) software?", { options: [{ code: "1", label: "Yes" }, { code: "2", label: "No" }] }),
    q("crm", "single_select", "How satisfied are you with your CRM?", { options: scale }),
  ], [["intro"], ["crm"]]);
  const r = pretestSurvey(d, { respondents: 10 });
  assert.ok(!r.findings.some((f) => f.rule === "undefined_abbreviation"), JSON.stringify(r.findings));
});

test("a finding counts only the simulated respondents who were shown the question; one nobody reaches is not judged", () => {
  const d = def([
    q("own", "single_select", "Do you own a car?", { options: [{ code: "y", label: "Yes" }, { code: "n", label: "No" }] }),
    q("drive", "single_select", "How often do you drive?", { options: vague, displayLogic: { type: "rule", source: { kind: "question", ref: "own" }, operator: "selected", value: "y" } }),
    q("never", "single_select", "How often do you sail?", { options: vague, displayLogic: { type: "rule", source: { kind: "question", ref: "own" }, operator: "selected", value: "zzz" } }),
  ], [["own"], ["drive"], ["never"]]);
  const r = pretestSurvey(d, { respondents: 40 });
  const drive = r.findings.find((f) => f.questionIds.includes("drive"));
  assert.ok(drive && drive.respondents < r.paths.respondents && drive.respondents > 0, JSON.stringify(drive));
  assert.ok(!r.findings.some((f) => f.questionIds.includes("never")), "never shown, never judged");
});

test("burden: minutes per route from the planning rates, grids in a row, long grids and many open answers", () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({ code: `r${i}`, label: `Statement ${i}` }));
  const grids = ["g1", "g2", "g3", "g4"].map((id) => q(id, "matrix_single", `Rate these (${id})`, { rows, options: scale }));
  const opens = ["o1", "o2", "o3", "o4", "o5"].map((id) => q(id, "long_text", `Tell us more (${id})`));
  const d = def([...grids, ...opens], [["g1"], ["g2"], ["g3"], ["g4"], ...opens.map((o) => [o.id])]);
  const r = pretestSurvey(d, { respondents: 10, maxMinutes: 5 });
  const rules = r.findings.map((f) => f.rule);
  for (const want of ["long_path", "grids_in_a_row", "long_grid", "many_open_ends"]) assert.ok(rules.includes(want), want);
  assert.ok(r.paths.medianMinutes > 5, String(r.paths.medianMinutes));
  assert.equal(r.paths.longest?.gridRun, 4);
  assert.equal(r.paths.longest?.openEnds, 5);
});
