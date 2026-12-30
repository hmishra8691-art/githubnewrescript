import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { applySurveyActions } from "./surveyActions.js";
import { STUDY_METHODOLOGIES, recommendMethodology } from "./studyMethodology.js";
import { methodGuide } from "./methodGuides.js";
import { buildAnalysisFramework, reviewAnalysisPlan, requiredBase, explainPlanItem, inferQuestionAnalysis, primaryMethodsFor } from "./analysisFramework.js";
import { prototypeOf, lintPrototype, siteUrlOf, siteAsksUrl } from "./prototypeTest.js";
import { isScreenRecording } from "./videoRecording.js";

/* December 2026: the four P3 types in Study design, and the task types in the analysis plan */

const base = () => SurveyDefinition.parse({ meta: { id: "s", code: "S", title: "x" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });
const method = (id: string) => { const m = STUDY_METHODOLOGIES.find((x) => x.id === id); assert.ok(m, `no method ${id}`); return m!; };
const built = (id: string, inputs: Record<string, unknown>) => { const r = applySurveyActions(base(), method(id).build(inputs as never)); assert.ok(r.results.every((x) => x.ok), JSON.stringify(r.results.filter((x) => !x.ok))); return r.def; };

test("Study design builds a journey map from the stages and touchpoints given", () => {
  const def = built("journey_map", { items: ["Booking", "Check-in", "The stay", "Check-out"], product: "your last stay with us", brands: ["App", "Front desk"] });
  const q = def.questions[0];
  assert.equal(q.type, "journey_map"); assert.equal(q.code, "JOURNEY"); assert.equal(q.required, true);
  assert.equal(q.text, "Thinking about your last stay with us, how did each stage feel?");
  assert.deepEqual(q.rows!.map((r) => r.label), ["Booking", "Check-in", "The stay", "Check-out"]);
  assert.deepEqual(q.options.map((o) => o.label), ["App", "Front desk"]);
  assert.equal(built("journey_map", { items: Array.from({ length: 20 }, (_, i) => `Stage ${i + 1}`) }).questions[0].rows!.length, 12, "twelve stages at most");
  assert.equal(recommendMethodology("Map the customer journey and find the pain points at each touchpoint")?.recommended.id, "journey_map");
});

test("Study design builds a prototype test's screens from name | address lines; the links are still to draw, and it says so", () => {
  const def = built("prototype_test", { items: ["Home | https://cdn.test/home.png", "Basket | https://cdn.test/basket.png", "Done | not-an-address", "Thanks"], product: "place an order" });
  const q = def.questions[0], p = prototypeOf(q);
  assert.equal(q.type, "prototype_test"); assert.equal(q.text, "Using this design, how would you place an order?");
  assert.deepEqual(p.screens.map((s) => [s.code, s.name, s.imageUrl]), [["s1", "Home", "https://cdn.test/home.png"], ["s2", "Basket", "https://cdn.test/basket.png"], ["s3", "Done", ""], ["s4", "Thanks", ""]]);
  assert.deepEqual([p.start, p.goals], ["s1", ["s4"]], "the first screen starts the task and the last one is the goal");
  assert.match(lintPrototype(q).join(" | "), /no goal screen can be reached from the start/);
  assert.match(method("prototype_test").tradeoffs.join(" "), /links are drawn on each picture in Studio/);
  assert.equal(built("prototype_test", { items: ["Only one"], product: "x" }).questions[0].type, "prototype_test", "one screen given: a second is added so the question is valid");
  assert.equal(recommendMethodology("Run a prototype test of the new checkout wireframes")?.recommended.id, "prototype_test");
});

test("Study design builds a website task that asks for the address ended on, with a question on what was difficult", () => {
  const def = built("website_task", { organisation: "https://www.example.org/", product: "find out when the bins are collected" });
  const [q, why] = def.questions;
  assert.equal(q.type, "site_task"); assert.equal(siteUrlOf(q), "https://www.example.org/"); assert.equal(siteAsksUrl(q), true);
  assert.equal(q.text, "On this website, please find out when the bins are collected.");
  assert.equal(why.type, "long_text"); assert.equal(why.required, false);
  assert.equal(siteUrlOf(built("website_task", { organisation: "www.example.org", product: "x" }).questions[0]), "", "an address that is not https is not stored as one");
  assert.match(method("website_task").tradeoffs.join(" "), /success is what the respondent reports: a survey cannot see another website/);
  assert.equal(recommendMethodology("A live-site navigation test of our website")?.recommended.id, "website_task");
});

test("Study design builds a think-aloud screen recording", () => {
  const def = built("screen_recording", { product: "find a pair of running shoes and add them to the basket" });
  const q = def.questions[0];
  assert.equal(q.variant, "media.screen_recording"); assert.equal(isScreenRecording(q), true);
  assert.match(q.text, /^Please record your screen while you do this task, and say what you are thinking as you go: find a pair of running shoes/);
  assert.match(method("screen_recording").tradeoffs.join(" "), /desktop browsers only/);
  assert.equal(recommendMethodology("We want think-aloud screen recordings of people using the site")?.recommended.id, "screen_recording");
});

test("each of the four has a complete research guide, read from what its builder writes", () => {
  for (const id of ["journey_map", "prototype_test", "website_task", "screen_recording"]) {
    const g = methodGuide(method(id))!;
    for (const k of ["what", "when", "solves", "example"] as const) assert.ok(g[k].length > 40, `${id}.${k}`);
    assert.ok(g.outputs.length >= 3 && g.structure.length >= 1 && g.analysis.length >= 2, id);
  }
});

const withPlan = (def: SurveyDefinition, plan: unknown) => SurveyDefinition.parse({ ...def, research: { ...(def.research ?? {}), analysisPlan: plan } });
const study = () => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  questions: [
    { id: "g", code: "GENDER", variableName: "GENDER", type: "single_select", text: "Your gender", options: [{ code: 1, label: "Woman" }, { code: 2, label: "Man" }] },
    { id: "t1", code: "T1", variableName: "T1", type: "tree_test", variant: "experimental.tree_test", text: "Where?", settings: { tree: "Shop\n  Shoes\nHelp\n  Returns", treeTargets: ["2.1"] } },
    { id: "t2", code: "T2", variableName: "T2", type: "tree_test", variant: "experimental.tree_test", text: "Where else?", settings: { tree: "Shop\n  Shoes\nHelp\n  Returns", treeTargets: ["1.1"] } },
    { id: "p", code: "P1", variableName: "P1", type: "prototype_test", variant: "experimental.prototype_test", text: "Order", settings: { protoGoals: ["b"], screens: [{ code: "a", name: "A", imageUrl: "https://x.test/a.png", links: [{ x: 1, y: 1, w: 9, h: 9, to: "b" }] }, { code: "b", name: "B", imageUrl: "https://x.test/b.png", links: [] }] } },
    { id: "w", code: "W1", variableName: "W1", type: "site_task", variant: "experimental.site_task", text: "Find it", settings: { siteUrl: "https://www.example.org/" } },
    { id: "j", code: "J1", variableName: "J1", type: "journey_map", variant: "experimental.journey_map", text: "Your order", rows: [{ code: "a", label: "Buying" }, { code: "b", label: "Delivery" }], options: [{ code: "web", label: "Website" }] },
  ],
  flow: [{ type: "page", id: "pg", questionIds: ["g", "t1", "t2", "p", "w", "j"] }, { type: "end", id: "e", status: "complete" }],
});

test("the analysis plan gives each task type its own analysis: tasks of a kind together, a journey on its own", () => {
  const def = study();
  const plan = buildAnalysisFramework(def, { now: "" });
  const mine = plan.tests.filter((t) => ["tree_test", "prototype_test", "site_task", "journey_map"].includes(t.method));
  assert.deepEqual(mine.map((t) => [t.method, t.variables]).sort(), [["journey_map", ["J1"]], ["prototype_test", ["P1"]], ["site_task", ["W1"]], ["tree_test", ["T1", "T2"]]]);
  assert.match(mine.find((t) => t.method === "tree_test")!.reason!, /T1, T2 are tree tests: success, directness, first click and time, task by task/);
  assert.match(mine.find((t) => t.method === "site_task")!.reason!, /self-reported/);
  /* a task question is never an outcome across the banner or a variable of another test: its head variable has nothing to tabulate */
  const taskVars = new Set(["T1", "T2", "P1", "W1", "J1"]);
  assert.deepEqual(plan.crosstabs.filter((x) => [...x.rows, ...x.columns].some((v) => taskVars.has(v))), []);
  assert.deepEqual(plan.tests.filter((t) => !mine.includes(t) && [t.outcome, t.groupBy, ...t.variables].some((v) => v && taskVars.has(v))), []);
  for (const q of def.questions.slice(1)) { const a = inferQuestionAnalysis(def, q); assert.equal(a.role, "descriptive", q.code); assert.deepEqual(a.primary, primaryMethodsFor(q)); assert.equal(a.primary.length, 1); assert.deepEqual(a.crosstabBy, []); }
  /* no problem is raised about the plan as built, beyond the reminder that a website task is self-reported */
  const issues = reviewAnalysisPlan(withPlan(def, plan)).filter((i) => /tree test|prototype|website|journey|T1|T2|P1|W1|J1/i.test(i.message));
  assert.deepEqual(issues.map((i) => i.level), ["suggestion"]);
  assert.match(issues[0].message, /Success on W1 is what respondents report/);
});

test("the plan explains each task analysis, states its base, and refuses one planned on a question of another kind", () => {
  const def = study();
  const plan = buildAnalysisFramework(def, { now: "" });
  const of = (m: string) => plan.tests.find((t) => t.method === m)!;
  assert.equal(requiredBase(def, of("prototype_test"), { plan }).minimum, 50);
  assert.match(requiredBase(def, of("journey_map"), { plan }).rule, /at least 50 scoring each stage/);
  const tree = explainPlanItem(def, of("tree_test"), plan), journey = explainPlanItem(def, of("journey_map"), plan);
  assert.match(JSON.stringify(tree), /are tree tests/); assert.match(JSON.stringify(tree), /one line per task/);
  assert.match(JSON.stringify(journey), /mean per stage with a 95% interval/);
  const wrong = { ...plan, tests: [{ ...of("journey_map"), variables: ["GENDER"] }] };
  const issues = reviewAnalysisPlan(withPlan(def, wrong));
  assert.ok(issues.some((i) => i.level === "critical" && /The journey map analysis is planned on GENDER, which is not a journey map/.test(i.message)), JSON.stringify(issues.map((i) => i.message)));
});
