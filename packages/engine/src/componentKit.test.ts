import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition, type ComponentKit, type Question } from "@rescript/schema";
import {
  STARTER_KITS, describeKitAnswer, parseKit, checkKit, resolveKitProps, installKit, kitInstallState, kitFromQuestion, checkKitAnswer, kitColumns,
  propsReadBy, buildVariableDictionary, flattenVariables, createResponseState, scriptValueFor, withComponentBehaviors, codeGate,
} from "./index.js";

/** The custom question kit (P9). */
const kit = (id: string) => structuredClone(STARTER_KITS.find((k) => k.id === id)!) as ComponentKit;
const survey = (f?: (q: Question) => Question) => {
  const d = SurveyDefinition.parse({
    meta: { id: "s", code: "S", title: "Kits", version: "1" },
    questions: [{ id: "c1", code: "C1", variableName: "C1", type: "custom_component", text: "Rate it" }, { id: "q2", code: "Q2", variableName: "Q2", type: "numeric", text: "Age" }],
    flow: [{ type: "page", id: "p1", questionIds: ["c1", "q2"] }, { type: "end", id: "e", status: "complete" }],
  });
  if (f) d.questions[0] = f(d.questions[0]!);
  return SurveyDefinition.parse(d);
};
const put = (id: string, props: Record<string, unknown> = {}) => survey((q) => { const r = installKit(q, kit(id), props); assert.ok(r.ok, JSON.stringify(r)); return r.question; });

test("every starter kit passes its check with nothing to report, and its script passes the component code check", () => {
  assert.equal(STARTER_KITS.length, 4);
  for (const k of STARTER_KITS) {
    const c = checkKit(k);
    assert.deepEqual(c.problems, [], k.id);
    assert.equal(codeGate(k.js, "component").ok, true);
  }
});

test("a kit file is read back as the kit; something else says why it is not one", () => {
  const k = kit("star-rating");
  const r = parseKit(JSON.stringify(k));
  assert.ok(r.ok); assert.deepEqual(r.kit, k);
  assert.match((parseKit("{nope") as { problems: string[] }).problems[0]!, /not JSON/);
  assert.match((parseKit(JSON.stringify({ meta: {} })) as { problems: string[] }).problems[0]!, /format/);
  const bad = parseKit(JSON.stringify({ ...k, id: "Bad Id" }));
  assert.equal(bad.ok, false);
});

test("the check finds: a script that would be refused, an undeclared property, an unused one, a sample that does not fit, a script tag", () => {
  const msgs = (k: ComponentKit) => checkKit(k).problems.map((p) => `${p.level}: ${p.message}`).join("\n");
  const a = kit("star-rating"); a.js += "\nwindow.location = 'x';";
  assert.match(msgs(a), /error: The script would be refused/);
  const b = kit("star-rating"); b.js = b.js.replace("api.props.count", "api.props.howMany");
  assert.match(msgs(b), /api\.props\.howMany, which the kit does not declare/);
  const b2 = kit("thumbs"); b2.props.push({ key: "spare", label: "Spare", type: "text", default: "" });
  assert.match(msgs(b2), /warning: Property "spare" is declared and nothing uses it/);
  const c = kit("star-rating"); c.samples = [9];
  assert.match(msgs(c), /Sample answer 1 does not fit.*at most 5/);
  const d = kit("thumbs"); d.html += "<script>x()</script>";
  assert.match(msgs(d), /error: The markup contains a <script>/);
  const e = kit("thumbs"); e.answer.codes!.push({ code: 1, label: "Again" });
  assert.match(msgs(e), /declares the code 1 more than once/);
  const f = kit("stepper"); f.js = f.js.replace("api.setValue(next);", "");
  assert.match(msgs(f), /warning: The script never calls api\.setValue/);
  assert.equal(checkKit(f).ok, true, "a warning does not refuse the kit");
  const g = kit("stepper"); g.answer.max = "prop:unit";
  assert.match(msgs(g), /not a number property/);
});

test("the properties a script reads are found through an alias too", () => {
  assert.deepEqual(propsReadBy(kit("stepper").js).sort(), ["max", "min", "step", "unit"]);
  assert.deepEqual(propsReadBy(kit("star-rating").js), ["count"]);
});

test("property values: defaults are filled, types and ranges are checked, unknown names are refused", () => {
  const k = kit("star-rating");
  assert.deepEqual(resolveKitProps(k, {}).props, { count: 5, lowLabel: "Poor", highLabel: "Excellent" });
  assert.equal(resolveKitProps(k, { count: "7" }).props.count, 7);
  assert.match(resolveKitProps(k, { count: 20 }).problems[0]!, /at most 10/);
  assert.match(resolveKitProps(k, { count: "many" }).problems[0]!, /must be a number/);
  assert.match(resolveKitProps(k, { stars: 4 }).problems[0]!, /no property called "stars"/);
});

test("installing a kit: code, properties, the answer with its limit resolved, text in the markup escaped", () => {
  const def = put("star-rating", { count: 7, lowLabel: "<b>Bad</b>" });
  const q = def.questions[0]!;
  assert.equal(q.kit!.props.count, 7);
  assert.deepEqual(q.kit!.answer, { kind: "number", integer: true, min: 1, max: 7 });
  assert.match(q.customHtml!, /&lt;b&gt;Bad&lt;\/b&gt;/);
  assert.equal(q.customJs, kit("star-rating").js, "the script is the kit's, unchanged");
  assert.ok(q.customCss);
  assert.equal(kitInstallState(q), "as_installed");
  assert.equal(kitInstallState({ ...q, customJs: `${q.customJs}\n// mine` }), "edited");
  assert.equal(kitInstallState(survey().questions[0]!), "none");
  /* the survey with a kit in it parses back to itself */
  assert.deepEqual(SurveyDefinition.parse(JSON.parse(JSON.stringify(def))).questions[0]!.kit, q.kit);
});

test("installing is refused on another question type, with a bad property, and with a kit that fails its check; notes say what changes", () => {
  const def = survey();
  assert.match((installKit(def.questions[1]!, kit("stepper")) as { problems: string[] }).problems[0]!, /not a Custom component/);
  assert.match((installKit(def.questions[0]!, kit("star-rating"), { count: 2 }) as { problems: string[] }).problems[0]!, /at least 3/);
  const broken = kit("stepper"); broken.js = "fetch('x')";
  assert.equal(installKit(def.questions[0]!, broken).ok, false);
  const stars = put("star-rating").questions[0]!;
  const again = installKit(stars, kit("thumbs"));
  assert.ok(again.ok);
  assert.match(again.notes.join(" "), /Star rating is replaced by Thumbs up or down/);
  assert.match(again.notes.join(" "), /data columns change/);
  const v2 = kit("star-rating"); v2.version = "1.1";
  const up = installKit(stars, v2);
  assert.ok(up.ok); assert.match(up.notes.join(" "), /from version 1\.0 to 1\.1/);
  const hand = installKit({ ...def.questions[0]!, customJs: "el.classList.add('x');" }, kit("stepper"));
  assert.ok(hand.ok); assert.match(hand.notes[0]!, /replaced by the kit's/);
});

test("a stored value must fit what the kit declared", () => {
  const stars = put("star-rating", { count: 7 }).questions[0]!.kit!.answer;
  assert.equal(checkKitAnswer(stars, 7).ok, true);
  assert.equal(checkKitAnswer(stars, null).ok, true);
  for (const bad of [8, 0, 2.5, "3", [3]]) assert.equal(checkKitAnswer(stars, bad).ok, false, JSON.stringify(bad));
  const thumbs = kit("thumbs").answer;
  assert.equal(checkKitAnswer(thumbs, 2).ok, true); assert.equal(checkKitAnswer(thumbs, 3).ok, false);
  const ba = kit("before-after").answer;
  assert.equal(checkKitAnswer(ba, { before: 1, after: 5 }).ok, true);
  assert.equal(checkKitAnswer(ba, { before: 1 }).ok, true, "a field not yet answered is taken");
  assert.match((checkKitAnswer(ba, { before: 6 }) as { reason: string }).reason, /"before" must be at most 5/);
  assert.match((checkKitAnswer(ba, { before: 1, extra: 2 }) as { reason: string }).reason, /does not declare/);
  assert.equal(describeKitAnswer(stars), "A whole number from 1 to 7.");
  assert.match(describeKitAnswer(ba), /before \(number from 1 to 5\), after/);
  const multi = { kind: "choices" as const, codes: [{ code: "a", label: "A" }, { code: "b", label: "B" }] };
  assert.equal(checkKitAnswer(multi, ["a", "b"]).ok, true);
  assert.equal(checkKitAnswer(multi, ["a", "a"]).ok, false);
  assert.equal(checkKitAnswer(multi, ["c"]).ok, false);
  assert.equal(checkKitAnswer({ kind: "text", maxLength: 3 }, "abcd").ok, false);
});

test("the engine's write channel refuses what does not fit, and still takes anything from a component with no kit", () => {
  const def = put("star-rating");
  const state = createResponseState(def, { seed: 1 });
  const q = def.questions[0]!;
  assert.deepEqual(scriptValueFor(def, state, q, 4, null), { value: 4 });
  assert.match(scriptValueFor(def, state, q, 9, null) as string, /C1 \(Star rating\) cannot store that: the answer must be at most 5/);
  assert.deepEqual(scriptValueFor(def, state, q, "", null), { value: null });
  const plain = survey();
  assert.deepEqual(scriptValueFor(plain, createResponseState(plain, { seed: 1 }), plain.questions[0]!, { anything: [1, 2] }, null), { value: { anything: [1, 2] } });
});

test("the data: the dictionary declares the columns the answer implies, and the flattened response fills exactly those", () => {
  const cols = (def: ReturnType<typeof survey>) => buildVariableDictionary(def).filter((v) => v.name.startsWith("C1"));
  const flat = (def: ReturnType<typeof survey>, value: unknown) => { const s = createResponseState(def, { seed: 1 }); s.answers.c1 = value as never; const f = flattenVariables(def, s) as Record<string, unknown>; return Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith("C1"))); };

  const stars = put("star-rating");
  assert.deepEqual(cols(stars).map((v) => [v.name, v.dataType]), [["C1", "numeric"]]);
  assert.deepEqual(flat(stars, 4), { C1: 4 });

  const thumbs = put("thumbs");
  const t = cols(thumbs)[0]!;
  assert.equal(t.dataType, "numeric"); assert.deepEqual(t.valueCodes, [1, 2]); assert.deepEqual(t.valueLabels, { "1": "Up", "2": "Down" });

  const ba = put("before-after");
  assert.deepEqual(cols(ba).map((v) => [v.name, v.dataType, v.label]), [["C1_before", "numeric", "C1 — Before"], ["C1_after", "numeric", "C1 — After"]]);
  assert.deepEqual(flat(ba, { before: 2, after: 5 }), { C1_before: 2, C1_after: 5 });
  assert.deepEqual(Object.keys(flat(ba, { before: 2 })).sort(), cols(ba).map((v) => v.name).sort(), "written columns are the declared ones");

  assert.deepEqual(kitColumns({ kind: "choices", codes: [{ code: "a b", label: "A" }, { code: 2, label: "B" }] }).map((c) => c.suffix), ["_a_b", "_2"]);
  /* without a kit: one text column, as before */
  assert.deepEqual(cols(survey()).map((v) => [v.name, v.dataType]), [["C1", "text"]]);
});

test("the script gets its properties as api.props; a component with no kit gets an empty object", () => {
  const withKit = withComponentBehaviors(put("stepper", { max: 20, unit: "</script>" }));
  const script = withKit.ux!.behaviors.find((b) => b.id.startsWith("uxb_component_"))!.script!;
  assert.match(script, /props: \{"min":0,"max":20,"step":1,"unit":"\\u003c\/script>"\}/);
  const plain = withComponentBehaviors(survey((q) => ({ ...q, customJs: "el.classList.add('x');" })));
  assert.match(plain.ux!.behaviors[0]!.script!, /props: \{\}/);
});

test("a hand-written component becomes a kit file that installs again", () => {
  const def = survey((q) => ({ ...q, customHtml: "<button type=\"button\" class=\"go\">Seven</button>", customJs: "el.querySelector('.go').addEventListener('click', function () { api.setValue(7); });" }));
  const made = kitFromQuestion(def.questions[0]!, { id: "seven", name: "Seven", answer: { kind: "number", min: 7, max: 7 } });
  const read = parseKit(JSON.stringify(made));
  assert.ok(read.ok);
  assert.equal(checkKit(read.kit).ok, true);
  const again = installKit(survey().questions[0]!, read.kit);
  assert.ok(again.ok); assert.equal(again.question.customJs, def.questions[0]!.customJs);
});
