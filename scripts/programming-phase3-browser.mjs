/**
 * PROGRAMMING, PHASE 3 (Level 5 roadmap P6–P10) — browser checks in the sandbox. Studio on :3000 with
 * AI_API_URL=fake:.   node scripts/programming-phase3-browser.mjs      PRG_ONLY=p6|p7|p8|p9|p10 runs one section
 *
 *   P8   Versions → Compare versions shows the difference between two versions in the questionnaire's terms;
 *        "Bring changes into the draft" merges what changed between two versions into the editor's survey, lists
 *        the one real conflict with both values, lets the other side be kept, and applies as one undoable edit.
 *        The sandbox has no stored versions, so the two version calls are answered with fixed definitions
 *   P6   Tracker → Waves of this questionnaire: start tracking, track questions, limit a question to a wave,
 *        start the next wave; then, on a survey whose tracked scale was recoded since the last wave, the check
 *        names the break and the codes are put back in one edit
 *   P7   a save refused as stale, with another editor's copy on the server (the sandbox's save seam plays the
 *        server): their changes come into the editor, this editor's stay, the clash keeps this editor's and is
 *        shown, and Undo takes back only this editor's own edit
 *   P10  Tests → Debugger: a respondent is walked through the draft; a question hidden by its own condition shows
 *        the condition with the value it saw; a block that was passed over says which condition kept it out; a
 *        stop on a question halts the walk there; "why was this not asked" answers and jumps to the step; after
 *        an edit to the draft the comparison names the step where the path changed
 *   P9   a Custom component's properties → Custom question kit: a starter kit is put in the question with its
 *        properties set, the panel says what it stores and which columns; a bad property is refused; replacing a
 *        kit says what changes; the component is saved as a kit file, and that file loads back as a new version;
 *        a file whose script would be refused, and a file that is not a kit, are refused
 *   P9r  (the runtime on :3001, RUNTIME_URL) the four starter kits on a respondent's page: taps store the declared
 *        answers, and a kit whose script tries to store a value outside its declaration is refused by the survey
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTabKey, switchMode } from "./lib/nav.mjs";
import { SurveyDefinition } from "../packages/schema/dist/index.js";
import { startTracking, startWave, setTracked, installKit, STARTER_KITS } from "../packages/engine/dist/index.js";
import { readFileSync } from "node:fs";
import { sendPreview } from "./lib/preview.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const ONLY = process.env.PRG_ONLY ?? "";
const run = (k) => !ONLY || ONLY === k;
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const survey = (f = () => {}) => {
  const d = {
    meta: { id: "sandbox", code: "BRD", title: "Brand study", version: "1.0", schemaVersion: 1, status: "draft" },
    questions: [
      { id: "q1", code: "Q1", variableName: "Q1", type: "single_select", text: "Do you own a car?", options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }] },
      { id: "q2", code: "Q2", variableName: "Q2", type: "multi_select", text: "Which brands do you know?", options: [{ code: 1, label: "Acme" }, { code: 2, label: "Bolt" }] },
      { id: "q3", code: "Q3", variableName: "Q3", type: "numeric", text: "How old are you?" },
    ],
    flow: [{ type: "page", id: "p1", questionIds: ["q1", "q2"] }, { type: "page", id: "p2", questionIds: ["q3"] }, { type: "end", id: "e", status: "complete" }],
  };
  f(d);
  return SurveyDefinition.parse(d);
};

const browser = await chromium.launch();
const open = async (seed) => {
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  page.setDefaultTimeout(Number(process.env.PRG_TIMEOUT ?? 60_000));
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  if (seed) await page.addInitScript((d) => { window.__rescriptSandboxSeed = d; }, seed);
  return { page, errors, text: (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim()), go: async () => { await page.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "networkidle" }); await page.waitForSelector(".block-badge"); await switchMode(page, "studio").catch(() => {}); } };
};
const json = (r, body) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

if (run("p8")) {
  console.log("\nP8 — semantic diff and merge");
  const v1 = survey();
  /* since v1, someone fixed the earlier wave: Q1 reworded, an answer added to Q2, Q3 made required */
  const v2 = survey((d) => { d.questions[0].text = "Is there a car in your household?"; d.questions[1].options.push({ code: 3, label: "Corva" }); d.questions[2].required = true; });
  /* the draft in the editor: Q1 reworded differently, and a new question */
  const draft = survey((d) => { d.questions[0].text = "Do you own or lease a car?"; d.questions.push({ id: "q4", code: "Q4", variableName: "Q4", type: "open_text", text: "Anything else?" }); d.flow[1].questionIds.push("q4"); });
  const { page, errors, text, go } = await open(draft);
  await page.route("**/api/surveys/sandbox/versions", (r) => json(r, { versions: [{ id: "v2", version: "1.1", label: null, notes: null, created_at: "2026-12-02T10:00:00Z" }, { id: "v1", version: "1.0", label: null, notes: null, created_at: "2026-12-01T10:00:00Z" }] }));
  await page.route("**/api/surveys/sandbox/versions/v1", (r) => json(r, { version: { definition: v1 } }));
  await page.route("**/api/surveys/sandbox/versions/v2", (r) => json(r, { version: { definition: v2 } }));
  await go();
  await openTabKey(page, "versions");
  await page.waitForSelector('[data-testid="version-compare"]');
  await page.waitForSelector('[data-testid="vc-a"] option[value="v1"]', { state: "attached" });
  await page.selectOption('[data-testid="vc-a"]', "v1");
  await page.selectOption('[data-testid="vc-b"]', "v2");
  await page.click('[data-testid="vc-compare"]');
  await page.waitForSelector('[data-testid="vc-lines"]');
  assert.match(await text('[data-testid="vc-summary"]'), /3 differences from v1\.0 to v1\.1\./);
  const rows = await page.$$eval('[data-testid="vc-lines-line"]', (trs) => trs.map((t) => [t.getAttribute("data-kind"), t.querySelector("th").textContent, t.querySelector("td:last-child").textContent]));
  assert.deepEqual(rows.map((r) => r.slice(0, 2)), [["changed", "Q1"], ["changed", "Q2"], ["changed", "Q3"]]);
  assert.match(rows[0][2], /^Text: Do you own a car\? → Is there a car in your household\?$/);
  assert.match(rows[1][2], /^Options: Acme \| Bolt → Acme \| Bolt \| Corva$/);
  ok("two versions are compared as three changes to named questions, not as lines of JSON");

  await page.selectOption('[data-testid="vm-from"]', "v1");
  await page.selectOption('[data-testid="vm-to"]', "v2");
  await page.click('[data-testid="vm-preview"]');
  await page.waitForSelector('[data-testid="vm-result"]');
  assert.match(await text('[data-testid="vm-summary"]'), /2 changes would come into the draft; 1 conflict\./);
  const conflict = await page.$$eval('[data-testid="vm-conflict"] th, [data-testid="vm-conflict"] td', (c) => c.map((x) => x.textContent));
  assert.deepEqual(conflict, ["Q1", "wording", "Do you own or lease a car?", "Is there a car in your household?", "the draft's"]);
  assert.deepEqual(await page.$$eval('[data-testid="vm-lines-line"] th', (t) => t.map((x) => x.textContent)), ["Q2", "Q3"]);
  ok("the merge preview brings in the new answer and the required setting, and lists the one wording both changed");

  await page.selectOption('[data-testid="vm-prefer"]', "theirs");
  await page.waitForFunction(() => /3 changes would come into the draft/.test(document.querySelector('[data-testid="vm-summary"]')?.textContent ?? ""));
  await page.selectOption('[data-testid="vm-prefer"]', "mine");
  await page.waitForFunction(() => /2 changes would come into the draft/.test(document.querySelector('[data-testid="vm-summary"]')?.textContent ?? ""));
  await page.click('[data-testid="vm-apply"]');
  await page.waitForSelector('[data-testid="vm-result"]', { state: "detached" });
  /* the draft now differs from v1.1 only by what was the draft's own: its wording of Q1 and its new question */
  await page.selectOption('[data-testid="vc-a"]', "v2");
  await page.selectOption('[data-testid="vc-b"]', "__draft");
  await page.click('[data-testid="vc-compare"]');
  await page.waitForSelector('[data-testid="vc-lines"]');
  const after = await page.$$eval('[data-testid="vc-lines-line"]', (trs) => trs.map((t) => [t.getAttribute("data-kind"), t.querySelector("th").textContent]));
  assert.deepEqual(after.sort(), [["added", "Q4"], ["changed", "Q1"]]);
  ok("applied, the draft holds both sides: against v1.1 only its own wording and its own new question differ");

  await page.keyboard.press("Control+z");
  await page.click('[data-testid="vc-compare"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="vc-lines-line"]').length === 4);
  assert.deepEqual(errors, []);
  ok("one undo takes the merge out again");
  await page.context().close();
}

if (run("p6")) {
  console.log("\nP6 — wave manager");
  {
    const { page, errors, text, go } = await open(survey());
    page.on("dialog", (d) => d.accept());
    await go();
    await openTabKey(page, "tracker");
    await page.waitForSelector('[data-testid="wave-manager"]');
    await page.fill('[data-testid="wave-label"]', "Wave 1");
    await page.fill('[data-testid="wave-period"]', "2026 Q4");
    await page.click('[data-testid="wave-start"]');
    await page.waitForSelector('[data-testid="wave-sentence"]');
    assert.match(await text('[data-testid="wave-sentence"]'), /^Wave 1 \(2026 Q4\) is wave 1 of 1\. It asks 3 questions; 0 are tracked \(the first wave/);
    assert.match(await text('[data-testid="wave-note"]'), /Every response now carries WAVE = W1\./);
    await page.click('[data-testid="wave-check"] summary');
    await page.check('[data-testid="wave-track-Q1"]');
    await page.check('[data-testid="wave-track-Q2"]');
    await page.waitForFunction(() => /2 are tracked/.test(document.querySelector('[data-testid="wave-sentence"]')?.textContent ?? ""));
    ok("the first wave is started and two questions are tracked; the survey says every response now carries WAVE");

    await page.click('[data-testid="wave-only"] summary');
    await page.selectOption('[data-testid="wave-only-pick"]', "q3");
    await page.check('[data-testid="wave-only-Q3-W1"]');
    await page.waitForFunction(() => /1 only in this wave/.test(document.querySelector('[data-testid="wave-row"]')?.textContent ?? ""));
    assert.equal(await page.locator('[data-testid="wave-only-pick"] option[value="q1"]').count(), 0, "a tracked question cannot be limited to some waves");
    await page.fill('[data-testid="wave-label"]', "Wave 2");
    await page.click('[data-testid="wave-start"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="wave-row"]').length === 2);
    assert.match(await text('[data-testid="wave-sentence"]'), /^Wave 2 is wave 2 of 2\. It asks 2 questions; 2 are tracked against Wave 1\. 1 is not asked this wave\.$/);
    assert.match(await text('[data-testid="wave-check"] summary'), /2 tracked; against Wave 1: \d+ continue, 0 to look at, 0 would break/);
    assert.deepEqual(await page.$$eval('[data-testid="wave-row"]', (r) => r.map((x) => x.getAttribute("data-current"))), ["false", "true"]);
    assert.deepEqual(errors, []);
    ok("Q3 is limited to wave 1; starting wave 2 stops asking it and sets the tracked questions against wave 1");
    await page.context().close();
  }
  {
    /* a survey in its second wave whose tracked scale was renumbered since the first */
    let d = startTracking(survey(), { id: "W1", label: "Wave 1" }).def;
    d = setTracked(d, ["q1", "q3"]).def;
    d = startWave(d, { id: "W2", label: "Wave 2" }).def;
    d.questions[0].options = [{ code: 2, label: "Yes" }, { code: 1, label: "No" }];
    d.questions[2].text = "How old are you today?";
    const { page, errors, text, go } = await open(SurveyDefinition.parse(d));
    await go();
    await openTabKey(page, "tracker");
    await page.waitForSelector('[data-testid="wave-check-table"]');
    const rows = await page.$$eval('[data-testid="wave-check-row"]', (trs) => trs.map((t) => [t.querySelector("th").textContent, t.getAttribute("data-verdict"), t.querySelector("td:last-child").textContent]));
    assert.deepEqual(rows.map((r) => r.slice(0, 2)), [["Q1", "break"], ["Q3", "review"]]);
    assert.match(rows[0][2], /2 answers have a different code now/);
    assert.match(rows[1][2], /The question is reworded/);
    ok("in wave 2 the check names the tracked scale whose codes moved as a break and the reworded question as one to look at");
    await page.click('[data-testid="wave-fix"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="wave-check-row"]').length === 1);
    assert.match(await text('[data-testid="wave-note"]'), /Put right: Q1: “Yes” 2 → 1, “No” 1 → 2\./);
    assert.equal(await page.getAttribute('[data-testid="wave-check-row"]', "data-verdict"), "review");
    assert.deepEqual(errors, []);
    ok("the codes are put back in one edit; the rewording stays for a person to decide");
    await page.context().close();
  }
}

if (run("p7")) {
  console.log("\nP7 — live co-editing");
  const base = survey();
  /* on the server, another editor has reworded Q1, added Q4, and put their own condition on Q3 */
  const theirs = survey((d) => {
    d.questions[0].text = "Is there a car in your household?";
    d.questions.push({ id: "q4", code: "Q4", variableName: "Q4", type: "open_text", text: "Anything else?" });
    d.flow[1].questionIds.push("q4");
    d.questions[2].displayLogic = { type: "rule", source: { kind: "question", ref: "q1" }, operator: "selected", value: 1 };
  });
  const { page, errors, text, go } = await open(base);
  page.on("dialog", (d) => d.accept());
  await page.route("**/api/surveys/sandbox/versions", (r) => json(r, { versions: [{ id: "v1", version: "1.0", label: null, notes: null, created_at: "2026-12-01T10:00:00Z" }] }));
  await page.route("**/api/surveys/sandbox/versions/v1", (r) => json(r, { version: { definition: base } }));
  await go();
  await openTabKey(page, "tracker");
  await page.waitForSelector('[data-testid="wave-manager"]');
  /* this editor's own work: start tracking waves, and limit Q3 to wave 1 (which writes display logic on Q3) */
  await page.click('[data-testid="wave-start"]');
  await page.waitForSelector('[data-testid="wave-sentence"]');
  await page.click('[data-testid="wave-only"] summary');
  await page.selectOption('[data-testid="wave-only-pick"]', "q3");
  /* the next save will be refused as stale, with the other editor's copy in hand */
  await page.evaluate((d) => window.__rescriptSaveFault("conflict", d), theirs);
  await page.check('[data-testid="wave-only-Q3-W1"]');
  await page.waitForSelector('[data-testid="coedit-notice"]', { timeout: 30_000 });
  const said = await text('[data-testid="coedit-notice-sentence"]');
  assert.match(said, /^2 changes from another editor's copy merged into yours \(Q4, Q1\)\. 1 thing was changed by both of you: yours is kept \(Q3 display logic\)\.$|^2 changes from another editor's copy merged into yours \(Q1, Q4\)\. 1 thing was changed by both of you: yours is kept \(Q3 display logic\)\.$/);
  assert.match(await text('[data-testid="coedit-notice-conflicts"]'), /Q3 display logic: yours “.*WAVE.*”, theirs “.*q1.*”/);
  assert.equal(await page.locator('[data-testid="save-conflict"], .save-state.conflict').count(), 0, "the editor is not stopped by the refusal");
  ok("a stale save is reconciled: the other editor's two changes come in, and the one clash keeps this editor's with both values shown");

  /* the editor now holds both: against the starting survey, their Q1 and Q4 and this editor's Q3 rule and waves */
  await page.click('[data-testid="coedit-notice-close"]');
  assert.match(await text('[data-testid="wave-sentence"]'), /is wave 1 of 1/);
  await openTabKey(page, "versions");
  await page.waitForSelector('[data-testid="vc-a"] option[value="v1"]', { state: "attached" });
  const compare = async () => { await page.selectOption('[data-testid="vc-a"]', "v1"); await page.selectOption('[data-testid="vc-b"]', "__draft"); await page.click('[data-testid="vc-compare"]'); await page.waitForSelector('[data-testid="vc-summary"]'); return page.$$eval('[data-testid="vc-lines-line"]', (trs) => trs.map((t) => `${t.getAttribute("data-kind")} ${t.querySelector("th").textContent}`)); };
  const both = await compare();
  assert.ok(both.includes("changed Q1") && both.includes("added Q4") && both.includes("changed Q3"), both.join(" | "));
  ok("the editor holds both people's work: their Q1 and Q4, and its own rule on Q3");

  /*
   * Undo takes back this editor's last edit (the limit on Q3). The other editor's work stays, and with this
   * editor's rule gone the rule THEY put on Q3 is what the question now has.
   */
  const q3 = async () => { await compare(); return page.$$eval('[data-testid="vc-lines-line"]', (trs) => trs.filter((t) => t.querySelector("th").textContent === "Q3").map((t) => t.querySelector("td:last-child").textContent).join(" ")); };
  assert.match(await q3(), /WAVE/);
  await page.keyboard.press("Control+z");
  await page.selectOption('[data-testid="vc-b"]', "v1");
  const after = await compare();
  assert.ok(after.includes("changed Q1") && after.includes("added Q4"), after.join(" | "));
  const rule = await q3();
  assert.ok(!/WAVE/.test(rule) && /Q1/.test(rule), rule);
  assert.deepEqual(errors, []);
  ok("Undo takes back this editor's own rule on Q3 and keeps the other editor's changes, including the rule they put there");
  await page.context().close();
}

if (run("p10")) {
  console.log("\nP10 — the debugger");
  const def = survey((d) => {
    d.questions.push({ id: "q4", code: "Q4", variableName: "Q4", type: "open_text", text: "Why so young?", displayLogic: { type: "rule", source: { kind: "question", ref: "q3" }, operator: "lt", value: 25 } });
    d.questions.push({ id: "q5", code: "Q5", variableName: "Q5", type: "open_text", text: "Which car?" });
    d.flow = [{ type: "page", id: "p1", questionIds: ["q1", "q2"] },
      { type: "block", id: "b_car", title: "Car owners", visibleIf: { type: "rule", source: { kind: "question", ref: "q1" }, operator: "eq", value: 1 }, children: [{ type: "page", id: "p_car", questionIds: ["q5"] }] },
      { type: "page", id: "p2", questionIds: ["q3", "q4"] }, { type: "end", id: "e", status: "complete" }];
  });
  const { page, errors, text, go } = await open(def);
  await go();
  await openTabKey(page, "tests");
  await page.waitForSelector('[data-testid="debugger"]');
  await page.fill('[data-testid="dbg-answers"]', "Q1=No, Q3=40, Nope=1");
  await page.fill('[data-testid="dbg-watch"]', "Q3");
  await page.click('[data-testid="dbg-run"]');
  await page.waitForSelector('[data-testid="dbg-result"]');
  assert.equal(await text('[data-testid="dbg-status"]'), "complete");
  assert.match(await text('[data-testid="dbg-unknown"]'), /Nope/);
  assert.equal((await page.$$('[data-testid="dbg-step-chip"]')).length, 2, "two pages: the car block is passed over");
  const over = await text('[data-testid="dbg-passed"]');
  assert.match(over, /Car owners/);
  assert.match(await page.$eval('[data-testid="dbg-question"][data-code="Q2"] [data-testid="dbg-answer-from"]', (e) => e.textContent), /filled in by the tool/);
  ok("a walk ends complete in two steps; the unknown answer is reported, the unanswered question is marked as filled in, and the passed-over block names its condition");

  await page.click('[data-testid="dbg-next"]');
  assert.equal(await page.getAttribute('[data-testid="dbg-question"][data-code="Q4"]', "data-shown"), "no");
  const trace = await page.$eval('[data-testid="dbg-question"][data-code="Q4"] [data-testid="dbg-trace"]', (e) => e.textContent);
  assert.match(trace, /40/, trace);
  assert.match(await text('[data-testid="dbg-watch-values"]'), /Q3 = 40/);
  assert.match(await page.$eval('[data-testid="dbg-question"][data-code="Q3"] [data-testid="dbg-answer-from"]', (e) => e.textContent), /your answer/);
  ok("stepping forward: Q4 is not shown and its condition carries the 40 it saw; the watched variable reads 40");

  await page.selectOption('[data-testid="dbg-why-pick"]', "q5");
  assert.match(await text('[data-testid="dbg-why"]'), /Q5's page was passed over after step 1.*Car owners/);
  await page.click('[data-testid="dbg-why-go"]');
  assert.match(await text('[data-testid="dbg-position"]'), /Step 1 of 2/);
  ok("“why was Q5 not asked” names the block condition and jumps to the step where it was passed over");

  await page.fill('[data-testid="dbg-answers"]', "Q1=Yes, Q3=40");
  await page.selectOption('[data-testid="dbg-stop-question"]', "q5");
  await page.click('[data-testid="dbg-run"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="dbg-status"]')?.textContent === "Stopped");
  assert.match(await text('[data-testid="dbg-stopped-at"]'), /Q5 is shown/);
  assert.match(await text('[data-testid="dbg-position"]'), /Step 2 of 2/);
  assert.match(await text('[data-testid="dbg-compare"]'), /part at step 2/);
  await page.click('[data-testid="dbg-run-through"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="dbg-status"]')?.textContent === "complete");
  assert.equal((await page.$$('[data-testid="dbg-step-chip"]')).length, 3);
  assert.deepEqual(errors, []);
  ok("with a different answer and a stop on Q5 the walk halts on step 2 and the comparison names where the two runs part; “Run to the end” finishes in three steps");
  await page.context().close();
}

if (run("p9")) {
  console.log("\nP9 — the custom question kit (Studio)");
  const def = survey((d) => { d.questions.push({ id: "c1", code: "C1", variableName: "C1", type: "custom_component", text: "Rate the service" }); d.flow[1].questionIds.push("c1"); });
  const { page, errors, text, go } = await open(def);
  await go();
  for (let i = 0; i < 3 && !(await page.$('[data-testid="psec-head-component-code"]')); i++) {
    await page.click('.qcard:has-text("C1")', { force: i > 0 }).catch(() => {});
    await page.waitForSelector('[data-testid="psec-head-component-code"]', { timeout: 8000 }).catch(() => {});
  }
  if (!(await page.$('[data-testid="psec-body-component-code"]'))) await page.click('[data-testid="psec-head-component-code"]');
  await page.waitForSelector('[data-testid="kit-pick"]');
  await page.selectOption('[data-testid="kit-pick"]', "star-rating");
  await page.fill('[data-testid="kit-prop-count"]', "20");
  await page.click('[data-testid="kit-put"]');
  assert.match(await text('[data-testid="kit-problems"]'), /at most 10/);
  assert.equal(await page.$('[data-testid="kit-current"]'), null);
  await page.fill('[data-testid="kit-prop-count"]', "7");
  assert.match(await text('[data-testid="kit-will-store"]'), /whole number from 1 to 7/);
  await page.click('[data-testid="kit-put"]');
  await page.waitForSelector('[data-testid="kit-current"][data-kit="star-rating"][data-state="as_installed"]');
  assert.match(await text('[data-testid="kit-stores"]'), /whole number from 1 to 7/);
  assert.match(await text('[data-testid="kit-columns"]'), /Data columns: C1$/);
  ok("a starter kit is refused with 20 stars (the property's own limit), and with 7 it is put in: the panel says it stores a whole number from 1 to 7 in column C1");

  await page.selectOption('[data-testid="kit-pick"]', "before-after");
  await page.click('[data-testid="kit-put"]');
  await page.waitForSelector('[data-testid="kit-current"][data-kit="before-after"]');
  assert.match(await text('[data-testid="kit-columns"]'), /C1_before, C1_after/);
  assert.match(await text('[data-testid="kit-notes"]'), /Star rating is replaced by Before and after.*data columns change/);
  ok("replacing it with another kit says which kit replaced which and that the data columns change (C1_before, C1_after)");

  const [dl] = await Promise.all([page.waitForEvent("download"), (async () => { await page.click('[data-testid="kit-save-as"]'); await page.fill('[data-testid="kit-save-name"]', "My before after"); await page.click('[data-testid="kit-save-go"]'); })()]);
  assert.equal(dl.suggestedFilename(), "my-before-after.kit.json");
  const saved = JSON.parse(readFileSync(await dl.path(), "utf8"));
  assert.equal(saved.format, "rescript.component-kit"); assert.equal(saved.id, "my-before-after"); assert.equal(saved.props.length, 2); assert.equal(saved.answer.kind, "record");
  /* the saved file, with a new version, loads back and offers the update */
  await page.setInputFiles('[data-testid="kit-file"]', { name: "k.kit.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...saved, id: "before-after", version: "1.1" })) });
  await page.waitForFunction(() => /Update to version 1\.1/.test(document.querySelector('[data-testid="kit-put"]')?.textContent ?? ""));
  await page.click('[data-testid="kit-put"]');
  await page.waitForFunction(() => /1\.1/.test(document.querySelector('[data-testid="kit-current"]')?.textContent ?? ""));
  await page.setInputFiles('[data-testid="kit-file"]', { name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...saved, js: "fetch('https://x.example')" })) });
  await page.waitForSelector('[data-testid="kit-check"]');
  assert.match(await text('[data-testid="kit-check"]'), /cannot be used.*would be refused/);
  assert.equal(await page.$('[data-testid="kit-put"]'), null);
  await page.setInputFiles('[data-testid="kit-file"]', { name: "no.json", mimeType: "application/json", buffer: Buffer.from("{\"hello\":1}") });
  assert.match(await text('[data-testid="kit-file-problems"]'), /not a kit file/);
  assert.deepEqual(errors, []);
  ok("the component is saved as a kit file with its properties and answer; the file loads back as version 1.1 and updates the question; a file whose script would be refused cannot be put in; a file that is not a kit is refused");
  await page.context().close();
}

if (ONLY === "p9r") {
  console.log("\nP9r — the starter kits on a respondent's page");
  const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const bad = structuredClone(STARTER_KITS.find((k) => k.id === "star-rating")); bad.id = "bad-stars"; bad.name = "Bad stars"; bad.js = bad.js.replace("api.setValue(v);", "api.setValue(v + 100);");
  const kits = [["c_star", "star-rating", { count: 7 }], ["c_step", "stepper", { min: 2, max: 4, unit: "cups" }], ["c_thumb", "thumbs", {}], ["c_ba", "before-after", {}], ["c_bad", bad, {}]];
  const base = { meta: { id: "kits", code: "KITS", title: "Kits", version: "1" }, questions: kits.map(([id]) => ({ id, code: id.toUpperCase(), variableName: id.toUpperCase(), type: "custom_component", text: `Kit ${id}` })), flow: [{ type: "page", id: "p1", questionIds: kits.map(([id]) => id) }, { type: "end", id: "e", status: "complete" }] };
  const def = SurveyDefinition.parse(base);
  def.questions = def.questions.map((q, i) => { const k = kits[i][1]; const r = installKit(q, typeof k === "string" ? STARTER_KITS.find((x) => x.id === k) : k, kits[i][2]); assert.ok(r.ok, JSON.stringify(r)); return r.question; });
  const pv = await browser.newPage({ viewport: { width: 1100, height: 1300 } });
  const lines = []; pv.on("console", (m) => lines.push(m.text()));
  for (let i = 0; ; i++) { try { await pv.goto(`${RUNTIME}/preview`, { waitUntil: "networkidle", timeout: 120000 }); break; } catch (e) { if (i >= 3) throw e; await sleep(6000); } }
  await sendPreview(pv, { definition: JSON.parse(JSON.stringify(def)) });
  const st = () => pv.evaluate(() => JSON.parse(JSON.stringify(window.__rescriptState?.answers ?? {})));
  const until = async (fn, what) => { for (let i = 0; i < 80; i++) { if (fn(await st())) return; await sleep(100); } throw new Error(`timed out: ${what} — ${JSON.stringify(await st())}\n${lines.filter((l) => /component|script|refus|cannot/i.test(l)).slice(-8).join("\n")}`); };
  const tap = async (sel, fn, what) => { await pv.waitForSelector(sel, { timeout: 30000 }); for (let i = 0; ; i++) { await pv.click(sel); try { await until(fn, what); return; } catch (e) { if (i >= 2) throw e; } } };
  await pv.waitForSelector('[data-rs-component="c_star"] .rk-star', { timeout: 60000 });
  await sleep(600);
  assert.equal((await pv.$$('[data-rs-component="c_star"] .rk-star')).length, 7);
  await tap('[data-rs-component="c_star"] .rk-star[data-value="6"]', (a) => a.c_star === 6, "six stars");
  assert.equal((await pv.$$('[data-rs-component="c_star"] .rk-star.rk-on')).length, 6);
  assert.equal(await pv.$eval('[data-rs-component="c_star"] .rk-star.rk-on', (e) => getComputedStyle(e).color), "rgb(245, 166, 35)", "the kit's own style reaches the page");
  ok("star rating with the property count = 7 draws seven stars; tapping the sixth stores 6 and lights six");
  await tap('[data-rs-component="c_step"] [data-step="up"]', (a) => a.c_step === 2, "stepper starts at its minimum");
  await tap('[data-rs-component="c_step"] [data-step="up"]', (a) => a.c_step >= 3, "stepper goes up");
  for (let i = 0; i < 4; i++) { await pv.click('[data-rs-component="c_step"] [data-step="up"]'); await sleep(150); }
  await until((a) => a.c_step === 4, "stepper stops at its maximum");
  assert.match(await pv.textContent('[data-rs-component="c_step"] .rk-step-value'), /4 cups/);
  ok("stepper with min 2, max 4 and the unit “cups”: starts at 2, stops at 4, shows “4 cups”");
  await tap('[data-rs-component="c_thumb"] .rk-thumb[data-code="2"]', (a) => a.c_thumb === 2, "thumbs down");
  await tap('[data-rs-component="c_ba"] [data-field="before"][data-value="2"]', (a) => a.c_ba?.before === 2, "before");
  await tap('[data-rs-component="c_ba"] [data-field="after"][data-value="5"]', (a) => a.c_ba?.before === 2 && a.c_ba?.after === 5, "after");
  ok("thumbs stores the code 2; before and after stores the record { before: 2, after: 5 }");
  await pv.waitForSelector('[data-rs-component="c_bad"] .rk-star[data-value="3"]');
  await pv.click('[data-rs-component="c_bad"] .rk-star[data-value="3"]');
  await sleep(1500);
  const a = await st();
  assert.ok(a.c_bad === undefined || a.c_bad === null, `the out-of-range write was stored: ${JSON.stringify(a.c_bad)}`);
  ok("a kit whose script asks to store 103 where it declared 1 to 5 stores nothing: the survey refuses the write");
  await pv.close();
}

await browser.close();
console.log(`\n${passed} passed`);
