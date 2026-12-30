import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { prototypeOf, buildAnalysisFramework } from "@rescript/engine";
import { plannedAnalyses } from "../planBridge.js";
import { analysisReadiness } from "../planCheck.js";
import { buildDataset, variableMetadata, type AnalyticsRow } from "../dataset.js";
import { runAnalysis } from "./index.js";
import { adviseChart } from "../questionChart.js";
import type { AnalysisDefinition } from "../types.js";

/* December 2026 audit, P3: the prototype test, the journey map and the website task, on rows built from stored answers; every number below is worked by hand */

const spec = { environment: "LIVE" as const, dataset: "all" as const };
const D = (kind: AnalysisDefinition["kind"], variables: string[]): AnalysisDefinition => ({ name: kind, kind, dataset: spec, variables, options: {} });
const row = (i: number, answers: Record<string, unknown>): AnalyticsRow => ({ session_id: `s${i}`, status: "complete", is_test: false, answers, calculated: {}, embedded: {}, flags: [] } as never);
const SCREENS = [
  { code: "home", name: "Home", imageUrl: "https://cdn.test/home.png", links: [{ x: 10, y: 10, w: 30, h: 10, to: "basket" }, { x: 60, y: 10, w: 20, h: 10, to: "help" }] },
  { code: "basket", name: "Basket", imageUrl: "https://cdn.test/basket.png", links: [{ x: 50, y: 80, w: 40, h: 12, to: "paid" }] },
  { code: "help", name: "Help", imageUrl: "https://cdn.test/help.png", links: [{ x: 0, y: 0, w: 15, h: 8, to: "home" }] },
  { code: "paid", name: "Order placed", imageUrl: "https://cdn.test/paid.png", links: [] },
];
const def = SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "S", version: "1.0" },
  questions: [
    { id: "p", code: "P", variableName: "P", type: "prototype_test", variant: "experimental.prototype_test", text: "Place an order", settings: { screens: SCREENS, protoGoals: ["paid"] } },
    { id: "p2", code: "P2", variableName: "P2", type: "prototype_test", variant: "experimental.prototype_test", text: "Find help", settings: { screens: SCREENS, protoGoals: ["help"] } },
    { id: "j", code: "J", variableName: "J", type: "journey_map", variant: "experimental.journey_map", text: "Your order", rows: [{ code: "a", label: "Finding it" }, { code: "b", label: "Paying" }, { code: "c", label: "Delivery" }], options: [{ code: "web", label: "Website" }, { code: "app", label: "App" }] },
    { id: "w", code: "W", variableName: "W", type: "site_task", variant: "experimental.site_task", text: "Buy a ticket", settings: { siteUrl: "https://www.example.org/", siteAskUrl: true, siteSuccess: "/done" } },
  ],
  flow: [{ type: "page", id: "pg", questionIds: ["p", "p2", "j", "w"] }, { type: "end", id: "e", status: "complete" }],
});
const H = prototypeOf(def.questions[0]).hash, H2 = prototypeOf(def.questions[1]).hash;
const hit = (s: string, to: string) => ({ s, x: 20, y: 15, to }), miss = (s: string) => ({ s, x: 95, y: 95 });
const A = (path: string[], clicks: unknown[], t: number, end: Record<string, unknown> = { done: true }) => ({ h: H, path, clicks, t, ...end });
const table = (r: ReturnType<typeof runAnalysis>, id: string) => { const t = r.tables.find((x) => x.id === id); assert.ok(t, `no table ${id}: ${r.tables.map((x) => x.id).join(", ")} ${JSON.stringify(r.warnings)}`); return t!; };

const direct = (t: number) => A(["home", "basket", "paid"], [hit("home", "basket"), hit("basket", "paid")], t);
const protoRows = [
  row(1, { p: direct(5) }), row(2, { p: direct(6) }), row(3, { p: direct(7) }), row(4, { p: direct(8) }),
  row(5, { p: A(["home", "help", "home", "basket", "paid"], [hit("home", "help"), hit("help", "home"), hit("home", "basket"), hit("basket", "paid")], 20) }),
  row(6, { p: A(["home", "basket", "paid"], [miss("home"), miss("home"), hit("home", "basket"), hit("basket", "paid")], 15) }),
  row(7, { p: A(["home", "basket"], [hit("home", "basket")], 9) }),
  row(8, { p: A(["home", "help"], [hit("home", "help"), miss("help")], 12) }),
  row(9, { p: A(["home"], [miss("home"), miss("home"), miss("home")], 30, { gaveUp: true }) }),
  row(10, { p: A(["home"], [], 2, { gaveUp: true }) }),
  row(11, { p: { h: "0badc0de", path: ["home"], clicks: [], done: true, t: 3 } }),
  row(12, {}),
];

test("prototype test: outcomes, success with its interval, misclicks by screen, first click and paths", () => {
  const r = runAnalysis(D("prototype_test", ["P"]), buildDataset(def, protoRows, { spec }));
  const out = Object.fromEntries(table(r, "proto_outcomes").rows.map((x) => [x.outcome, [x.n, x.pct]]));
  assert.deepEqual(out, { "Direct success": [4, 40], "Indirect success": [2, 20], "Stopped elsewhere": [2, 20], "Gave up": [2, 20] });
  const sum = Object.fromEntries(table(r, "proto_summary").rows.map((x) => [String(x.measure).split(" — ")[0], x]));
  /* Wilson's interval for 6 of 10: 31.3% to 83.2% */
  assert.deepEqual([sum.Success.n, sum.Success.pct, sum.Success.low, sum.Success.high], [6, 60, 31.3, 83.2]);
  assert.equal(sum.Success.seconds, 7.5, "median of 5, 6, 7, 8, 15, 20");
  assert.equal(sum["Direct success"].n, 4, "a success with misclicks on the way is not direct");
  assert.equal(sum.Everyone.seconds, 8.5);
  const clicks = Object.fromEntries(table(r, "proto_clicks").rows.map((x) => [String(x.measure), x.value]));
  /* 22 clicks in all, 6 of them misclicks (2 + 1 + 3) */
  assert.equal(clicks["Clicks per respondent (mean)"], 2.2);
  assert.equal(clicks["Misclicks per respondent (mean)"], 0.6);
  assert.equal(clicks["Share of all clicks that were misclicks (%)"], 27.3);
  assert.equal(clicks["Respondents with at least one misclick (%)"], 30);
  const screens = Object.fromEntries(table(r, "proto_screens").rows.map((x) => [x.screen, [x.role, x.seen, x.endedN, x.misclicks]]));
  assert.deepEqual(screens, { Home: ["Start", 100, 2, 5], Basket: ["", 70, 1, 0], Help: ["", 20, 1, 1], "Order placed": ["Goal", 60, 6, 0] });
  const first = table(r, "proto_first").rows.map((x) => [x.item, x.n, x.right]);
  assert.deepEqual(first[0], ["Basket", 5, "Yes"]);
  assert.ok(first.some((x) => x[0] === "Help" && x[1] === 2 && x[2] === "No"));
  assert.ok(first.some((x) => String(x[0]).startsWith("A misclick") && x[1] === 2));
  assert.deepEqual(table(r, "proto_paths").rows[0], { path: "Home → Basket → Order placed", outcome: "Direct success", n: 4, pct: 40 });
  assert.equal(r.base.n, 10);
  assert.ok(r.warnings.some((w) => /1 answer\(s\) were given against an earlier version of the prototype/.test(w)));
  assert.match(r.insights[0], /60% completed the task \(n = 10\); 40% by the shortest way with no misclick, 20% gave up/);
  assert.match(r.insights.join(" "), /Most misclicks were on “Home” \(5 of 6\)/);
});

test("prototype test: several tasks side by side, each on its own base; a task nobody tried is named, not invented", () => {
  const rows = [...protoRows.slice(0, 4).map((r, i) => ({ ...r, answers: { ...r.answers, p2: { h: H2, path: ["home", "help"], clicks: [hit("home", "help")], done: true, t: 3 + i } } })), ...protoRows.slice(4)];
  const r = runAnalysis(D("prototype_test", ["P", "P2"]), buildDataset(def, rows, { spec }));
  const t = table(r, "proto_tasks").rows;
  assert.deepEqual(t.map((x) => [String(x.task).split(" — ")[0], x.n, x.success]), [["P", 10, 60], ["P2", 4, 100]]);
  assert.ok(r.tables.some((x) => x.id === "proto_summary_P") && r.tables.some((x) => x.id === "proto_summary_P2"));
  const none = runAnalysis(D("prototype_test", ["P2"]), buildDataset(def, protoRows, { spec }));
  assert.equal(none.tables.length, 0); assert.match(none.warnings.join(" "), /Nobody in this selection has answered/);
});

test("journey map: mean per stage with its interval, the low point, touchpoints, skipped stages and the comments", () => {
  const rows = [
    row(1, { j: { a: { s: 2, tp: ["web"] }, b: { s: -2, note: "The card was refused." }, c: { s: 1 } } }),
    row(2, { j: { a: { s: 1, tp: ["web", "app"] }, b: { s: -1, note: "Slow." }, c: { s: 2 } } }),
    row(3, { j: { a: { s: 2 }, b: { s: 0 }, c: { na: true } } }),
    row(4, { j: { a: { s: 0 }, b: { s: -2, note: "It asked twice." }, c: { s: 2 } } }),
    row(5, {}),
  ];
  const ds = buildDataset(def, rows, { spec });
  const r = runAnalysis(D("journey_map", ["J"]), ds);
  const st = Object.fromEntries(table(r, "journey_stages").rows.map((x) => [x.stage, x]));
  assert.deepEqual([st["Finding it"].n, st["Finding it"].mean, st.Paying.mean, st.Delivery.n, st.Delivery.mean], [4, 1.25, -1.25, 3, 1.67]);
  /* 2, 1, 2, 0: sd 0.957, t(3) 3.182 → ±1.52, held to the scale's +2 */
  assert.deepEqual([st["Finding it"].low, st["Finding it"].high], [-0.27, 2]);
  assert.deepEqual([st.Paying.negative, st.Paying.positive, st.Delivery.skipped, st.Paying.skipped], [75, 0, 25, 0]);
  const tp = Object.fromEntries(table(r, "journey_touchpoints").rows.map((x) => [x.stage, [x.tp_web, x.tp_app]]));
  assert.deepEqual(tp["Finding it"], [50, 25]); assert.deepEqual(tp.Paying, [0, 0]);
  assert.deepEqual(table(r, "journey_low").rows.map((x) => [x.stage, x.n, x.pct]), [["Finding it", 0, 0], ["Paying", 4, 100], ["Delivery", 0, 0]]);
  const notes = table(r, "journey_notes").rows;
  assert.equal(notes.length, 3); assert.deepEqual([notes[0].scoreLabel, notes[2].scoreLabel, notes[2].note], ["Very negative", "Somewhat negative", "Slow."]);
  assert.equal(r.base.n, 4, "the respondent who was not asked is not in the base");
  assert.match(r.insights[0], /low point of the journey is “Paying” \(mean −1\.25 on a scale of −2 to \+2, n = 4\); the high point is “Delivery” \(\+1\.67\)/);
  assert.deepEqual(r.chart.series![0].values, [1.25, -1.25, 1.67]);
  /* the stages are in order, so the journey is drawn as a line through them */
  assert.equal(adviseChart(D("journey_map", ["J"]), r, [...ds.byName.values()]).type, "line");
});

test("website task: what was said, what the pasted address confirms, and that it is self-reported", () => {
  const rows = [
    row(1, { w: { opened: 1, away: 40, outcome: "done", url: "https://www.example.org/order/DONE" } }),
    row(2, { w: { opened: 2, away: 60, outcome: "done", url: "https://www.example.org/cart" } }),
    row(3, { w: { opened: 1, away: 50, outcome: "done" } }),
    row(4, { w: { opened: 1, away: 20, outcome: "gave_up" } }),
    row(5, { w: { opened: 0, away: 0, outcome: "gave_up" } }),
    row(6, {}),
  ];
  const r = runAnalysis(D("site_task", ["W"]), buildDataset(def, rows, { spec }));
  const sum = Object.fromEntries(table(r, "site_summary").rows.map((x) => [String(x.measure), [x.n, x.pct, x.away]]));
  assert.deepEqual(sum["Said they finished the task"], [3, 60, 50]);
  assert.deepEqual(sum["…and the address they pasted confirms it"], [1, 20, 40]);
  assert.deepEqual(sum["…but the address they pasted does not"], [2, 40, 55]);
  assert.deepEqual(sum["Said they could not do it"], [2, 40, 10]);
  assert.deepEqual(sum["Opened the website more than once"], [1, 20, 60]);
  assert.deepEqual(sum["Never opened the website from the question"], [1, 20, 0]);
  assert.deepEqual(sum.Everyone, [5, 100, 40]);
  assert.match(r.insights[0], /60% said they finished the task and 40% said they could not \(n = 5\); this is self-reported, and the pasted address confirms it for 20% of respondents/);
  assert.ok(r.warnings.some((w) => /1 respondent\(s\) who said they finished did not paste an address/.test(w)));
  assert.match(table(r, "site_summary").notes!.join(" "), /where the survey cannot see/);
});

test("each analysis refuses a question of another kind", () => {
  const ds = buildDataset(def, protoRows, { spec });
  assert.match(runAnalysis(D("journey_map", ["P"]), ds).warnings.join(" "), /needs a Journey Map question/);
  assert.match(runAnalysis(D("prototype_test", ["J"]), ds).warnings.join(" "), /needs a Prototype Test question/);
  assert.match(runAnalysis(D("site_task", ["P"]), ds).warnings.join(" "), /needs a Website Task question/);
});

test("the analysis plan's task methods become runnable analyses of the same name, on the task questions", () => {
  const plan = buildAnalysisFramework(def, { now: "" });
  const planned = plannedAnalyses(def, spec, { plan }).filter((p) => ["prototype_test", "site_task", "journey_map"].includes(p.definition.kind));
  assert.deepEqual(planned.map((p) => [p.definition.kind, p.definition.variables]).sort(), [["journey_map", ["J"]], ["prototype_test", ["P", "P2"]], ["site_task", ["W"]]]);
  const ds = buildDataset(def, protoRows, { spec });
  const proto = runAnalysis(planned.find((p) => p.definition.kind === "prototype_test")!.definition, ds);
  /* P has ten answers; nobody tried P2, which is said and not invented */
  assert.equal(proto.tables.find((t) => t.id === "proto_tasks")!.rows.length, 1);
  assert.match(proto.warnings.join(" "), /P2: Nobody in this selection has answered/);
  /* the rule the server applies before creating a planned analysis finds nothing missing in any of them */
  for (const p of planned) assert.deepEqual(analysisReadiness(p.definition, variableMetadata(def), { checkNames: true }).missing, [], p.definition.kind);
  const item = planned.find((p) => p.definition.kind === "prototype_test")!;
  assert.equal(item.source.kind, "test"); assert.equal(item.definition.options?.planned, (item.source as { id: string }).id, "the analysis is tied to its plan item");
});
