import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { methodProjectAnswer, methodProjectRequest, runMethodProject } from "./methodProjectRequest.ts";

/* A12: a method project asked for in words — the type, plan or build, and the inputs read from "key: value" parts only */
const empty = () => SurveyDefinition.parse({ meta: { id: "m", code: "M", title: "M", version: "1" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });

test("the sentence is read into a type, a mode and the inputs it states", () => {
  const r = methodProjectRequest("Plan a concept test project. Concepts: Oat latte; Cold brew; Chai. Objective: pick the concept to launch. Sample: 450")!;
  assert.equal(r.type, "concept_test");
  assert.equal(r.mode, "plan");
  assert.deepEqual(r.inputs.concepts, ["Oat latte", "Cold brew", "Chai"]);
  assert.equal(r.objective, "pick the concept to launch");
  assert.equal(r.inputs.sample, 450);
  const c = methodProjectRequest("Build the conjoint project. Attributes: Price: $9, $14, $19 | Storage: 50 GB, 200 GB | Support: Email, Chat. Objective: find what people pay for")!;
  assert.equal(c.type, "conjoint");
  assert.equal(c.mode, "build");
  assert.deepEqual(c.inputs.attributes, [{ name: "Price", levels: ["$9", "$14", "$19"] }, { name: "Storage", levels: ["50 GB", "200 GB"] }, { name: "Support", levels: ["Email", "Chat"] }]);
  const p = methodProjectRequest("set up a pricing project, product: the Aurora kettle, currency: €, prices: 20, 25, 30")!;
  assert.deepEqual([p.type, p.mode, p.inputs.product, p.inputs.currency, p.inputs.prices], ["pricing", "build", "the Aurora kettle", "€", [20, 25, 30]]);
  const b = methodProjectRequest("outline a brand tracker project end to end, brands: Alpha, Beta, Gamma")!;
  assert.deepEqual([b.mode, b.inputs.brands], ["plan", ["Alpha", "Beta", "Gamma"]]);
});

test("sentences that are not a method project are left to the other readers", () => {
  for (const s of ["create a conjoint with price and storage", "which method should I use for pricing?", "delete the conjoint project", "plan a project", "add an NPS question", "Change Q3. Objective: shorter"]) assert.equal(methodProjectRequest(s), null, s);
});

test("with inputs missing the answer asks for them; with them it is the plan, stage by stage, and names the sentence that builds it", () => {
  const need = runMethodProject(empty(), methodProjectRequest("plan a MaxDiff project")!);
  const a = methodProjectAnswer(need, "plan a MaxDiff project");
  assert.match(a.answer, /nothing is built yet/);
  assert.ok(a.sections[0].items.some((i) => /^items:/.test(i.label)) && a.sections[0].items.some((i) => /^objective:/.test(i.label)));
  const sentence = "Plan a concept test project. Concepts: A; B; C. Objective: pick one";
  const ready = runMethodProject(empty(), methodProjectRequest(sentence)!);
  const b = methodProjectAnswer(ready, sentence);
  assert.match(b.answer, /Nothing has been changed/);
  assert.match(b.answer, /“Build a concept test project/);
  for (const title of ["Design", "Programming", "Testing", "Soft launch", "Analysis", "The report"]) assert.ok(b.sections.some((x) => x.title === title), title);
  const soft = b.sections.find((x) => x.title === "Soft launch")!;
  assert.ok(soft.items.some((i) => /live link — waits for your approval/.test(i.label)));
  /* the build sentence it names is read back as a build of the same thing */
  const again = methodProjectRequest(/“([^”]+)”/.exec(b.answer)![1])!;
  assert.deepEqual([again.type, again.mode, again.inputs.concepts], ["concept_test", "build", ["A", "B", "C"]]);
});
