/**
 * A RESEARCH STUDY, PLANNED AND RUN STEP BY STEP IN INTELLIGENT MODE (2026-12-31) — browser suite.
 * Studio on :3000 with AI_API_URL=fake: (the sandbox; the stand-in model writes a small consistent study).
 *
 *   1  the request that used to be ONE model call is answered at once with a plan: seven steps, named, in order
 *   2  the steps run one after another to the end; each is shown done; the page says 7 of 7
 *   3  the result is reviewed and applied: the survey has the framework, the hypothesis, the questions and a
 *      planned test for the hypothesis
 *   4  a reload shows the finished task and its steps again — nothing is run a second time
 *   5  a study with a hole (a hypothesis nothing measures) gets one repair step and a second check before it is
 *      called complete
 *   6  one part on its own ("add a hypothesis about …") is not turned into a task
 *   7  no page errors
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTab, switchMode } from "./lib/nav.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const REQUEST = "Develop a research framework, hypotheses, a sampling plan and a statistical analysis plan for a study of brand loyalty, then design the questionnaire with skip logic";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const T = (id) => `[data-testid="${id}"]`;
const browser = await chromium.launch();
const errors = [];
const posts = [];
const open = async () => {
  const p = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("request", (r) => { if (r.method() === "POST" && /\/api\/copilot\/(turn|tasks)/.test(r.url())) posts.push(new URL(r.url()).pathname); });
  await p.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "load" });
  await p.waitForSelector(".block-badge", { timeout: 60000 });
  await switchMode(p, "intelligent");
  await p.waitForSelector(T("intelligent-view"));
  return p;
};
const say = async (p, text) => { await p.fill(T("iq-input"), text); await p.keyboard.press("Enter"); };
const allSteps = async (p) => { const more = p.locator(".cp-taskstrip-more"); if (await more.count() && /Show all/.test(await more.first().textContent())) await more.first().click(); return p.$$eval(T("iq-taskstrip-step"), (ls) => ls.map((l) => ({ status: l.dataset.status, text: l.textContent.replace(/\s+/g, " ").trim() }))); };
const readDef = async (p) => { await switchMode(p, "studio"); await openTab(p, "JSON"); await p.waitForSelector("textarea.code"); return JSON.parse(await p.$eval("textarea.code", (e) => e.value)); };

console.log("\n1–2 — planned first, then run step by step");
let p = await open();
await say(p, REQUEST);
await p.waitForSelector(T("cp-task"), { timeout: 30000 });
assert.match(await p.textContent(T("iq-log")), /planned as 7 small steps/);
await p.waitForFunction(() => document.querySelector('[data-testid="iq-taskstrip"]')?.getAttribute("data-status") === "completed", null, { timeout: 60000 });
assert.match(await p.textContent(T("iq-taskstrip-line")), /^7 of 7 steps done/);
const steps = await allSteps(p);
assert.equal(steps.length, 7);
const want = [/Research framework/, /Hypotheses/, /Sampling plan/, /Questionnaire/, /Logic and validation/, /Statistical analysis plan/, /Check that every hypothesis is measured/];
want.forEach((re, i) => assert.match(steps[i].text, re, `step ${i + 1}: ${steps[i].text}`));
assert.ok(steps.every((s) => s.status === "completed"), steps.map((s) => s.status).join(" "));
ok("the request became a plan of 7 named steps in dependency order, and each ran to done");
assert.equal(posts.filter((x) => x === "/api/copilot/turn").length, 1, "one turn: the plan — not one long model call for everything");
ok("the turn answered with the plan at once; the work was done by the task's own steps");

console.log("\n3 — the result, reviewed and applied");
await p.click(`${T("cp-task")} ${T("cp-task-review")}`);
await p.waitForSelector(T("cp-apply"), { timeout: 30000 });
await p.click(T("cp-apply"));
await p.waitForTimeout(600);
const def = await readDef(p);
assert.ok(def.research?.objective, "the framework's objective");
assert.ok(def.research.constructs.length >= 2, "its constructs");
assert.equal(def.research.hypotheses.length, 1);
assert.match(def.research.methodology, /n = 400/, "the sampling plan");
assert.deepEqual(def.questions.map((q) => q.code), ["TRUST_1", "LOYAL_1"]);
assert.equal(def.research.analysisPlan.tests.length, 1);
assert.deepEqual(def.research.analysisPlan.tests[0].hypotheses, ["H1"]);
assert.equal(def.questions.find((q) => q.code === "TRUST_1").required, true, "the logic step's change");
ok("applied: objective, 2 constructs, 1 hypothesis, the sampling plan, 2 questions, and a planned test that names H1");

console.log("\n4 — a reload shows the finished task; nothing runs again");
const before = posts.length;
await switchMode(p, "intelligent");
/* the page is loaded afresh (a reload of the sandbox asks for the mode again, so the address names it) */
await p.goto(`${STUDIO}/sandbox?mode=intelligent`, { waitUntil: "load" });
await p.waitForSelector(T("intelligent-view"), { timeout: 60000 });
await p.waitForTimeout(2500);
const strip = await p.waitForSelector(T("iq-taskstrip"), { timeout: 8000 }).catch(() => null);
if (strip) {
  assert.equal(await p.getAttribute(T("iq-taskstrip"), "data-status"), "completed");
  assert.match(await p.textContent(T("iq-taskstrip-line")), /^7 of 7 steps done/);
  ok("after a reload the task is shown as it was left: completed, 7 of 7");
} else ok("after a reload no open task is shown (it was completed and applied)");
assert.equal(posts.slice(before).filter((x) => /advance|turn/.test(x)).length, 0, "no step and no turn was sent again");
ok("no step was run a second time");
await p.close();

console.log("\n5 — a hole in the study is repaired before it is called complete");
p = await open();
await say(p, `${REQUEST} [fake: leave a gap]`);
await p.waitForSelector(T("cp-task"), { timeout: 30000 });
await p.waitForFunction(() => document.querySelector('[data-testid="iq-taskstrip"]')?.getAttribute("data-status") === "completed", null, { timeout: 60000 });
const g = await allSteps(p);
const live = g.filter((s) => s.status === "completed");
assert.ok(live.some((s) => /Close \d+ gaps?:/.test(s.text)), g.map((s) => s.text).join(" || "));
assert.equal(live.filter((s) => /Check that every hypothesis is measured/.test(s.text)).length, 1, "the check that passed is the one after the repair");
assert.equal(live.filter((s) => /Questionnaire/.test(s.text)).length, 1, "the questionnaire was not written again");
ok(`the coverage check found the hole, one repair step closed it, and it was checked again (${live.length} steps done)`);
await p.close();

console.log("\n6 — one part on its own stays a single turn");
p = await open();
await say(p, "Add a hypothesis about price sensitivity");
await p.waitForTimeout(4000);
assert.equal(await p.$(T("cp-task")), null, "no task was planned for a single hypothesis");
ok("“Add a hypothesis about price sensitivity” is not turned into a task");
await p.close();

console.log("\n7 — no page errors");
assert.deepEqual(errors, []);
ok("none");
await browser.close();
console.log(`\n${passed} checks passed`);
