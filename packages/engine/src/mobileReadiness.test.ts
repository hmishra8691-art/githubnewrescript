import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type Question } from "@rescript/schema";
import { mobileReadiness } from "./mobileReadiness.js";

const base = (over: Partial<Question> & { id: string; type: Question["type"] }): Question => ({
  code: over.id.toUpperCase(), variableName: over.id.toUpperCase(), text: "Question", options: [], rows: [], columns: [], validation: [], required: false,
  settings: { readOnly: false, hidden: false }, skipLogic: [], ...over,
} as Question);
const opt = (n: number, extra: Record<string, unknown> = {}) => Array.from({ length: n }, (_, i) => ({ flags: [], code: i + 1, label: `Option ${i + 1}`, ...extra }));
const row = (n: number) => Array.from({ length: n }, (_, i) => ({ flags: [], validation: [], required: false, code: `r${i + 1}`, label: `Statement ${i + 1}` }));
const def = (questions: Question[]) => SurveyDefinition.parse({ meta: { id: "m", code: "M", title: "M", version: "1" }, questions, flow: [{ type: "page", id: "p", questionIds: questions.map((q) => q.id) }] });
const rules = (d: SurveyDefinition) => mobileReadiness(d).findings.map((f) => `${f.code}:${f.severity}:${f.rule}`);

test("a ten-point scale is reported as one point per row on a phone; a five-point one with no labels is not mentioned", () => {
  const d = def([
    base({ id: "q1", type: "nps", settings: { readOnly: false, hidden: false, minValue: 1, maxValue: 10, scalePointLabels: { "5": "Somewhat likely" } } as Question["settings"] }),
    base({ id: "q2", type: "nps", settings: { readOnly: false, hidden: false, minValue: 1, maxValue: 5 } as Question["settings"] }),
  ]);
  const r = mobileReadiness(d);
  assert.deepEqual(rules(d), ["Q1:info:scale-vertical"]);
  assert.match(r.findings[0]!.message, /10-point scale with 1 labelled point — on a phone it is drawn one point per row \(10 rows\)/);
});

test("grids: a small one is described, a 60-cell one is advice, a nine-point semantic differential is advice", () => {
  const d = def([
    base({ id: "g1", type: "matrix_single", variant: "matrix.likert", options: opt(5), rows: row(3) }),
    base({ id: "g2", type: "matrix_single", variant: "matrix.single", options: opt(5), rows: row(12) }),
    base({ id: "g3", type: "matrix_single", variant: "matrix.semantic", options: opt(9), rows: row(3) }),
    base({ id: "g4", type: "matrix_single", variant: "matrix.semantic", options: opt(7), rows: row(3) }),
  ]);
  assert.deepEqual(rules(d), ["G2:advice:grid-size", "G3:advice:semantic-points", "G1:info:grid-stacked", "G4:info:semantic-stacked"]);
  assert.match(mobileReadiness(d).findings[0]!.message, /12 rows × 5 points.*12 cards of 5 options/);
});

test("content that cannot fit: a fixed width wider than a phone is a problem; a missing hotspot image is a problem; a table is advice", () => {
  const d = def([
    base({ id: "a", type: "single_select", text: '<img src="x.png" width="640">Which?', options: opt(3) }),
    base({ id: "b", type: "single_select", text: '<div style="width: 200px">ok</div><table><tr><td>a</td></tr></table>', options: opt(3) }),
    base({ id: "c", type: "hotspot" }),
  ]);
  assert.deepEqual(rules(d), ["A:problem:fixed-width", "C:problem:image-missing", "B:advice:html-table"]);
  assert.deepEqual(mobileReadiness(d).counts, { problem: 2, advice: 1, info: 0 });
});

test("long lists, unlabelled option images, long rankings and large uploads", () => {
  const d = def([
    base({ id: "l", type: "single_select", variant: "single_select.radio", options: opt(20) }),
    base({ id: "s", type: "single_select", variant: "single_select.searchable_dropdown", options: opt(20) }),
    base({ id: "i", type: "single_select", options: [{ flags: [], code: 1, label: "", imageUrl: "https://x/a.png" }, { flags: [], code: 2, label: "Named", imageUrl: "https://x/b.png" }] as Question["options"] }),
    base({ id: "r", type: "ranking", options: opt(10) }),
    base({ id: "u", type: "upload", variant: "upload.photo", settings: { readOnly: false, hidden: false, maxSizeMb: 10 } as Question["settings"] }),
    base({ id: "v", type: "upload", variant: "upload.file", settings: { readOnly: false, hidden: false, maxSizeMb: 2 } as Question["settings"] }),
  ]);
  assert.deepEqual(rules(d), ["L:advice:long-list", "I:advice:image-alt", "R:advice:ranking-length", "U:info:upload-size"]);
});

test("a plain survey has nothing to report, and says how many questions were read", () => {
  const d = def([base({ id: "q1", type: "single_select", options: opt(4) }), base({ id: "q2", type: "text" })]);
  assert.deepEqual(mobileReadiness(d), { questions: 2, findings: [], counts: { problem: 0, advice: 0, info: 0 } });
});
