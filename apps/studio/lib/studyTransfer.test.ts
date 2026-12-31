import { test } from "node:test";
import assert from "node:assert/strict";
import { STUDY_METHODOLOGIES, sampleInputsFor } from "@rescript/engine";
import { SurveyDefinition } from "@rescript/schema";
import { DESIGN_SAMPLES } from "@rescript/designs";
import { STUDY_FOR_DESIGN, fieldsFromInputs, inputsFromFields, planSampleAddition, studyStartFromDesign } from "./studyTransfer.ts";

const empty = () => SurveyDefinition.parse({ meta: { id: "t", code: "T", title: "T" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });

test("every method: the sample written into the boxes reads back as the same inputs", () => {
  for (const m of STUDY_METHODOLOGIES) {
    const sample = sampleInputsFor(m);
    const fields = fieldsFromInputs(m, sample);
    const back = inputsFromFields(m, fields) as Record<string, unknown>;
    for (const i of m.inputs) {
      const want = i.kind === "attributes" ? sample.attributes : (sample as Record<string, unknown>)[i.key];
      if (want == null || (Array.isArray(want) && !want.length) || String(want).trim() === "") { assert.equal(fields[i.key], undefined, `${m.id}.${i.key} has no sample, so no text`); continue; }
      assert.deepEqual(i.kind === "attributes" ? back.attributes : back[i.key], want, `${m.id}.${i.key}`);
    }
    for (const k of Object.keys(fields)) assert.ok(m.inputs.some((i) => i.key === k), `${m.id}: ${k} is one of the method's own boxes`);
  }
});

test("every method: its sample can be added to an empty survey, and to one that already holds it", () => {
  for (const m of STUDY_METHODOLOGIES) {
    const a = planSampleAddition(empty(), m, sampleInputsFor(m));
    assert.ok(a.ok, `${m.id}: ${a.errors.join(" ")}`);
    assert.ok(a.questions > 0 && a.codes.length === a.questions, `${m.id} adds questions`);
    assert.equal(a.next!.questions.length, a.questions);
    const again = planSampleAddition(a.next!, m, sampleInputsFor(m));
    if (again.ok) {
      const codes = again.next!.questions.map((q) => q.code);
      assert.equal(new Set(codes).size, codes.length, `${m.id}: a second copy does not reuse a question code`);
    } else assert.ok(again.errors.length > 0, `${m.id}: a refusal says why`);
  }
});

test("planning changes nothing", () => {
  const def = empty(), before = JSON.stringify(def);
  planSampleAddition(def, STUDY_METHODOLOGIES[0], sampleInputsFor(STUDY_METHODOLOGIES[0]));
  assert.equal(JSON.stringify(def), before);
});

test("a method given nothing it needs is refused with a reason, not added empty", () => {
  const m = STUDY_METHODOLOGIES.find((x) => x.id === "maxdiff")!;
  const a = planSampleAddition(empty(), m, {});
  if (a.ok) assert.ok(a.questions > 0); else { assert.equal(a.next, null); assert.ok(a.errors.length > 0); }
});

test("a choice design's sample becomes the inputs of its study method", () => {
  for (const [kind, methodId] of Object.entries(STUDY_FOR_DESIGN)) {
    const s = studyStartFromDesign(kind, DESIGN_SAMPLES[kind as keyof typeof DESIGN_SAMPLES].config);
    assert.ok(s, kind);
    assert.equal(s!.method.id, methodId);
    const inputs = inputsFromFields(s!.method, s!.fields);
    const a = planSampleAddition(empty(), s!.method, { ...sampleInputsFor(s!.method), ...inputs });
    assert.ok(a.ok, `${kind}: ${a.errors.join(" ")}`);
  }
  const acbc = studyStartFromDesign("acbc", DESIGN_SAMPLES.acbc.config)!;
  const price = inputsFromFields(acbc.method, acbc.fields).attributes!.find((x) => x.name === "Price")!;
  assert.deepEqual(price.levels, ["$699", "$899", "$1099", "$1299"], "a comma inside a level does not split it");
  const md = studyStartFromDesign("maxdiff", DESIGN_SAMPLES.maxdiff.config)!;
  assert.equal(inputsFromFields(md.method, md.fields).items!.length, 12);
});

test("designs with no study method of their own offer none", () => {
  assert.equal(studyStartFromDesign("experiment", DESIGN_SAMPLES.experiment.config), null);
  assert.equal(studyStartFromDesign("custom", DESIGN_SAMPLES.custom.config), null);
  assert.equal(studyStartFromDesign("conjoint", {}), null);
});
