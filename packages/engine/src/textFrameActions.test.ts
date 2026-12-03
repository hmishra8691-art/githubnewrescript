import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { applySurveyActions, coerceSurveyActions, isAnalysisOp } from "./index.js";

/** M9: the two plan actions that add and remove a text frame. */
const def = () => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "T", version: "1" },
  questions: [{ id: "q1", code: "Q1", variableName: "WHY", type: "open_text", text: "Why?" }, { id: "q2", code: "Q2", variableName: "SAT", type: "single_select", text: "Sat", options: [{ code: 1, label: "a" }, { code: 2, label: "b" }] }],
  flow: [{ type: "page", id: "p", questionIds: ["q1", "q2"] }, { type: "end", id: "e", status: "complete" }],
});
const frame = { id: "f1", variable: "Q1", name: "WHY", kind: "codes", codes: [{ code: "PRICE", label: "Price", any: ["price*"], net: "MONEY" }], nets: [{ code: "MONEY", label: "Money" }] };
const run = (d: ReturnType<typeof def>, raw: unknown[]) => { const { actions, rejected } = coerceSurveyActions(raw, 50); return { out: applySurveyActions(d, actions as never), rejected }; };

test("set_text_frame adds a frame to the plan (a question code becomes its variable), the same id replaces it, remove_text_frame takes it away", () => {
  assert.ok(isAnalysisOp("set_text_frame") && isAnalysisOp("remove_text_frame"));
  const a = run(def(), [{ op: "set_text_frame", frame }]);
  assert.deepEqual(a.rejected, []); assert.equal(a.out.results[0]!.ok, true, a.out.errors.join(" "));
  const f = a.out.def.research!.analysisPlan!.textFrames!;
  assert.equal(f.length, 1); assert.equal(f[0]!.variable, "WHY");
  assert.match(a.out.results[0]!.description, /Added the text frame on Q1 \(1 code\): variables WHY_…/);
  const b = run(a.out.def, [{ op: "set_text_frame", frame: { ...frame, codes: [...frame.codes, { code: "SERVICE", label: "Service", any: ["staff"] }] } }]);
  assert.equal(b.out.def.research!.analysisPlan!.textFrames!.length, 1); assert.equal(b.out.def.research!.analysisPlan!.textFrames![0]!.codes!.length, 2);
  assert.match(b.out.results[0]!.description, /Updated/);
  const c = run(b.out.def, [{ op: "remove_text_frame", id: "f1" }]);
  assert.deepEqual(c.out.def.research!.analysisPlan!.textFrames, []);
  assert.match(c.out.results[0]!.description, /Removed the text frame on WHY/);
  /* the definition with a frame parses back to itself */
  assert.deepEqual(SurveyDefinition.parse(JSON.parse(JSON.stringify(a.out.def))).research!.analysisPlan!.textFrames, f);
});

test("refused: a question that is not open text, an unknown question, no codes, a code with no words, an undeclared net, a second frame making the same names, a malformed frame, an unknown id", () => {
  const err = (raw: unknown, d = def()) => { const r = run(d, [raw]); return [...r.rejected.map((x) => x.reason), ...r.out.results.filter((x) => !x.ok).map((x) => x.error ?? ""), ...r.out.errors].join(" | "); };
  assert.match(err({ op: "set_text_frame", frame: { ...frame, variable: "SAT" } }), /single select question; a text frame reads an open-ended text question/);
  assert.match(err({ op: "set_text_frame", frame: { ...frame, variable: "NOPE" } }), /no question NOPE/);
  assert.match(err({ op: "set_text_frame", frame: { ...frame, codes: [] } }), /at least one code/);
  assert.match(err({ op: "set_text_frame", frame: { ...frame, codes: [{ code: "X", label: "X", any: [] }] } }), /code X has no words/);
  assert.match(err({ op: "set_text_frame", frame: { ...frame, nets: [] } }), /names the net MONEY/);
  assert.match(err({ op: "set_text_frame", frame: { ...frame, kind: "banana" } }), /set_text_frame needs a frame/);
  assert.match(err({ op: "set_text_frame", frame: { ...frame, codes: [{ code: "has space", label: "x", any: ["a"] }] } }), /set_text_frame needs a frame/);
  const one = run(def(), [{ op: "set_text_frame", frame }]).out.def;
  assert.match(err({ op: "set_text_frame", frame: { ...frame, id: "f2" } }, one), /frame f1 already makes WHY_… variables/);
  assert.match(err({ op: "remove_text_frame", id: "zz" }, one), /no text frame zz/);
  /* a second frame of another kind on the same question is fine */
  assert.equal(run(one, [{ op: "set_text_frame", frame: { id: "f3", variable: "WHY", kind: "sentiment" } }]).out.results[0]!.ok, true);
});
