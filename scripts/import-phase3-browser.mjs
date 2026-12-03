/**
 * IMPORT, PHASE 3 (Level 5 roadmap I7–I11) — browser checks in the sandbox. Studio on :3000 with AI_API_URL=fake:.
 *   node scripts/import-phase3-browser.mjs        IMP_ONLY=i7|i8|i9|i10|i11 runs one section
 *
 *   I7   Tracker → Continuity with an earlier wave: an earlier wave whose scale ran the other way and whose brand
 *        variable had another name is uploaded; the report names the break, the fix is applied through the server
 *        and lands in the editor as one edit; the report then shows the trend continuing
 *   I8   /migrate: four files (two waves of one tracker, a copy, a file that is not a survey) assessed
 *        and planned; then the chosen ones imported as draft projects. The API needs an account, so the two
 *        portfolio calls are answered here by the real assessFile and planPortfolio, and the import and create
 *        calls by a stub that records what the page sent
 *   I9   Intelligent mode: a QSF with screening logic is imported in the sandbox; "Generate regression tests" lists
 *        the tests, each naming a rule of the source (run with --experimental-strip-types; see the section)
 *   I10  Export → For another platform: a Decipher XML and a QSF are written from the editor's survey (the route
 *        needs a project, so it is answered by the functions it calls),
 *        what is not in the file is listed before the download, and the read-back is reported
 *   I11  Intelligent mode: an import run for a workspace that has answered "how to shuffle" the same way twice
 *        and has usually re-typed one kind of question. The guided questions mark the usual answer without
 *        moving it, and the card points out the questions of that kind (answered by the importer's own functions)
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTabKey, switchMode } from "./lib/nav.mjs";
import { readFileSync } from "node:fs";
import { SurveyDefinition } from "../packages/schema/dist/index.js";
import { assessFile, planPortfolio, PORTFOLIO_RATES, exportSurvey, verifyExport, clarifications, advanceIntelligentImport, intelligenceView, typeHints, sourceTypeOf, choiceSignature, detectFormat, readSource, mapCanonical, buildReport, workload } from "../packages/import/dist/index.js";
import { qsfFixture } from "../packages/import/dist/fixtures.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const ONLY = process.env.IMP_ONLY ?? "";
const run = (k) => !ONLY || ONLY === k;
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const AGREE = ["Strongly disagree", "Disagree", "Neither", "Agree", "Strongly agree"];
const tracker = (o = {}) => SurveyDefinition.parse({
  meta: { id: "sandbox", code: "TRK", title: "Brand tracker", version: "1", schemaVersion: 1, status: "draft" },
  questions: [
    { id: "q1", code: "Q1", variableName: o.brandVar ?? "BRAND", type: "single_select", text: "Which brand do you use most often?", options: [{ code: 1, label: "Acme" }, { code: 2, label: "Bolt" }, { code: 3, label: "Corva" }] },
    { id: "q2", code: "Q2", variableName: "VALUE", type: "single_select", text: "How much do you agree that it is good value for money?", options: AGREE.map((label, i) => ({ code: o.flip ? 5 - i : i + 1, label })) },
    { id: "q3", code: "Q3", variableName: "AGE", type: "numeric", text: "How old are you?" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q1", "q2", "q3"] }, { type: "end", id: "e", status: "complete" }],
});

const browser = await chromium.launch();
const open = async (seed) => {
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  page.setDefaultTimeout(60_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  if (seed) await page.addInitScript((d) => { window.__rescriptSandboxSeed = d; }, seed);
  await page.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "networkidle" });
  await page.waitForSelector(".block-badge");
  await switchMode(page, "studio").catch(() => {});
  return { page, errors, text: (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim()) };
};

if (run("i7")) {
  console.log("\nI7 — tracker continuity");
  /* this wave: the scale's codes run 5..1 and the brand variable is MAIN_BRAND; the earlier wave is the original */
  const { page, errors, text } = await open(tracker({ flip: true, brandVar: "MAIN_BRAND" }));
  await openTabKey(page, "tracker");
  await page.waitForSelector('[data-testid="continuity"]');
  await page.setInputFiles('[data-testid="continuity-file"]', { name: "wave-1.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(tracker())) });
  await page.click('[data-testid="continuity-run"]');
  await page.waitForSelector('[data-testid="continuity-result"]');
  assert.match(await text('[data-testid="continuity-read"]'), /wave-1\.json: a questionnaire/);
  assert.match(await text('[data-testid="continuity-summary"]'), /Of 3 variables in the earlier wave, 1 continues unchanged, 1 needs a look, 1 would break the trend and 0 are not in this survey\. 2 can be put right here\./);
  assert.equal(await page.getAttribute('[data-testid="continuity-row"][data-name="VALUE"]', "data-verdict"), "break");
  assert.match(await text('[data-testid="continuity-row"][data-name="VALUE"]'), /“Strongly disagree” was 1, is 5/);
  assert.match(await text('[data-testid="continuity-row"][data-name="BRAND"]'), /MAIN_BRAND.*matched by label/);
  ok("the report names the scale whose codes moved as a break and the renamed variable as something to look at");

  await page.click('[data-testid="continuity-fix"]');
  await page.waitForSelector('[data-testid="continuity-applied"]');
  const applied = await text('[data-testid="continuity-applied"]');
  assert.match(applied, /MAIN_BRAND is now BRAND/);
  assert.match(applied, /Q2: .*“Strongly agree” 1 → 5/);
  assert.match(await text('[data-testid="continuity-summary"]'), /3 continue unchanged, 0 need a look, 0 would break the trend/);
  ok("both fixes are made by the server and the report, run again, shows every trend continuing");

  /* the edit is in the editor: comparing again sends the editor's survey, and one undo takes the fix back */
  await page.click('[data-testid="continuity-run"]');
  await page.waitForFunction(() => /3 continue unchanged/.test(document.querySelector('[data-testid="continuity-summary"]')?.textContent ?? "") && !document.querySelector('[data-testid="continuity-applied"]'));
  await page.keyboard.press("Control+z");
  await page.click('[data-testid="continuity-run"]');
  await page.waitForFunction(() => /1 would break the trend/.test(document.querySelector('[data-testid="continuity-summary"]')?.textContent ?? ""));
  ok("the fix is an edit in the editor (a new comparison sees it) and one undo takes it back");

  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="continuity-crosswalk"]')]);
  assert.equal(dl.suggestedFilename(), "wave-crosswalk.csv");
  assert.deepEqual(errors, []);
  ok("the crosswalk downloads as a CSV");
  await page.context().close();
}

if (run("i8")) {
  console.log("\nI8 — portfolio migration");
  const user = { userId: "u1", userCode: "U-0001", name: "Ana Lyst", email: "ana@example.com", platformRole: "user", isPlatformAdmin: false, sessionId: "s1", unread: 0, policies: { heartbeatSeconds: 600 } };
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await ctx.addCookies([{ name: "rescript_session", value: "fake", url: STUDIO }]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("dialog", (d) => d.accept());
  const json = (r, body, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  /* the files: a QSF, the same questionnaire under another name (a later wave), an exact copy, and noise */
  const base = qsfFixture();
  const wave2 = structuredClone(base);
  const flat = (v) => new TextEncoder().encode(JSON.stringify(v));
  const bytes = { "tracker-w1.qsf": flat(base), "tracker-w2.qsf": flat({ ...wave2, SurveyEntry: { ...wave2.SurveyEntry, SurveyName: "Tracker wave 2" } }), "tracker-w1 (copy).qsf": flat(base), "notes.bin": new Uint8Array([1, 2, 3, 250, 251, 252, 9]) };
  const sent = { portfolio: 0, analyze: [], created: [] };
  await page.route("**/api/auth/me", (r) => json(r, user));
  await page.route("**/api/auth/heartbeat**", (r) => json(r, { ok: true }));
  await page.route("**/api/notifications**", (r) => json(r, { items: [], unread: 0 }));
  await page.route("**/api/surveys", async (r) => {
    if (r.request().method() === "GET") return json(r, { surveys: [{ id: "11111111-1111-4111-8111-111111111111", title: "Migration budget" }], stats: {} });
    const body = r.request().postDataJSON();
    sent.created.push(body);
    return json(r, { id: `new-${sent.created.length}` });
  });
  await page.route("**/api/import/portfolio", async (r) => {
    sent.portfolio++;
    const req = r.request();
    if ((req.headers()["content-type"] ?? "").includes("application/json")) return json(r, { ok: true, plan: planPortfolio(req.postDataJSON().entries), rates: PORTFOLIO_RATES });
    /* the multipart body is not parsed here: the file names in it say which fixtures to assess */
    const raw = req.postDataBuffer().toString("latin1");
    const names = [...raw.matchAll(/filename="([^"]+)"/g)].map((m) => m[1]);
    return json(r, { ok: true, entries: await Promise.all(names.map((n) => assessFile(bytes[n], n))) });
  });
  await page.route("**/api/import/analyze", async (r) => {
    const raw = r.request().postDataBuffer().toString("latin1");
    const name = /filename="([^"]+)"/.exec(raw)?.[1];
    sent.analyze.push({ name, billTo: /name="surveyId"\r\n\r\n([^\r]+)/.exec(raw)?.[1], phase: /name="phase"\r\n\r\n([^\r]+)/.exec(raw)?.[1] });
    return json(r, { ok: true, definition: { meta: { title: `Imported ${name}` }, imports: [{ fingerprint: "fp" }] }, report: { created: { questions: 10 }, review: [] }, detection: { label: "Qualtrics QSF", format: "qsf", platform: "qualtrics" }, session: null });
  });
  await page.goto(`${STUDIO}/migrate`);
  await page.waitForSelector('[data-testid="pf-files"]', { state: "attached" });
  await page.setInputFiles('[data-testid="pf-files"]', Object.entries(bytes).map(([name, b]) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(b) })));
  await page.click('[data-testid="pf-assess"]');
  await page.waitForSelector('[data-testid="pf-plan"]');
  const sentence = await page.textContent('[data-testid="pf-sentence"]');
  assert.match(sentence, /3 surveys with \d+ questions \(1 duplicate file set aside\)/);
  assert.match(sentence, /1 unreadable/);
  assert.match(sentence, /1 family of versions or waves/);
  assert.match(await page.textContent('[data-testid="pf-duplicates"]'), /tracker-w1 \(copy\)\.qsf \(a copy of tracker-w1\.qsf\)/);
  assert.match(await page.textContent('[data-testid="pf-family"]'), /tracker-w1\.qsf, tracker-w2\.qsf/);
  assert.equal(await page.getAttribute('[data-testid="pf-row"][data-name="notes.bin"]', "data-tier"), "unreadable");
  assert.equal(await page.locator('[data-testid="pf-row"][data-name="notes.bin"] [data-testid="pf-choose"]').count(), 0);
  assert.match(await page.textContent('[data-testid="pf-rates"]'), /planning estimate, not a measurement/);
  ok("four files become three surveys: the copy is set aside, the two waves are one family, the noise is unreadable and cannot be chosen");

  /* nothing is imported until a project to charge is chosen; then only the chosen files go, one at a time */
  assert.equal(await page.isDisabled('[data-testid="pf-create-go"]'), true);
  assert.equal(sent.analyze.length, 0);
  for (const name of ["tracker-w1.qsf", "tracker-w2.qsf"]) { const box = page.locator(`[data-testid="pf-row"][data-name="${name}"] [data-testid="pf-choose"]`); if (!(await box.isChecked())) await box.check(); }
  await page.locator('[data-testid="pf-row"][data-name="tracker-w2.qsf"] [data-testid="pf-choose"]').uncheck();
  await page.selectOption('[data-testid="pf-billto"]', "11111111-1111-4111-8111-111111111111");
  await page.click('[data-testid="pf-create-go"]');
  await page.waitForSelector('[data-testid="pf-row"][data-name="tracker-w1.qsf"] [data-testid="pf-made"] a');
  assert.deepEqual(sent.analyze, [{ name: "tracker-w1.qsf", billTo: "11111111-1111-4111-8111-111111111111", phase: "run" }]);
  assert.equal(sent.created.length, 1);
  assert.equal(sent.created[0].strict, true);
  assert.equal(sent.created[0].import.fileName, "tracker-w1.qsf");
  assert.equal(await page.getAttribute('[data-testid="pf-row"][data-name="tracker-w1.qsf"] [data-testid="pf-made"] a', "href"), "/studio/new-1");
  assert.deepEqual(errors, []);
  ok("the chosen file goes through the ordinary import, charged to the chosen project, and becomes a draft project with a link; the others are untouched");
  await ctx.close();
}

if (run("i9")) {
  console.log("\nI9 — an import's rules as regression tests");
  /*
   * In this container the dev server does not survive compiling the import route beside the sandbox page, so the
   * two calls are answered here by the same functions the routes call: the importer for the analysis, and the
   * Studio's own generator (loaded as TypeScript; run this script with --experimental-strip-types) for the tests.
   */
  const { importTestCases } = await import("../apps/studio/lib/import/importTests.ts");
  const file = readFileSync(new URL("../packages/import/corpus/qsf/02-screener-logic-quotas.qsf", import.meta.url));
  const analysis = async () => {
    const bytes = new Uint8Array(file);
    const detection = detectFormat(bytes, "screener.qsf");
    const read = await readSource(bytes, "screener.qsf");
    const result = mapCanonical(read.canonical, { surveyId: "import_preview" });
    return { canonical: read.canonical, result, detection, report: buildReport(detection, read.canonical, result, "full"), work: workload(read.canonical) };
  };
  const { page, errors, text } = await open();
  const json = (r, body) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  let asked = 0;
  await page.route("**/api/import/analyze", async (r) => {
    const a = await analysis();
    const phase = /name="phase"\r\n\r\nrun/.test(r.request().postDataBuffer().toString("latin1")) ? "run" : "estimate";
    const estimate = { import: { customerCharge: 0 }, deepAnalysis: { requests: 0, customerCharge: 0 }, currency: "USD" };
    if (phase === "estimate") return json(r, { ok: true, phase, detection: a.detection, workload: a.work, estimate, title: a.canonical.source.title ?? null });
    return json(r, { session: { id: "mem-test-1", expiresAt: new Date(Date.now() + 864e5).toISOString(), keepsSource: true, keepsPrior: false, store: "memory" }, features: { review: false }, ok: a.report.ok, phase, detection: a.detection, workload: a.work, estimate, actual: { customerCharge: 0, currency: "USD" }, title: a.canonical.source.title ?? null, definition: a.result.def, report: a.report, mapping: a.result.mapping, confidence: a.result.confidence, verification: null, custom: [] });
  });
  await page.route("**/api/import/sessions/mem-test-1/tests", async (r) => { asked++; const a = await analysis(); return json(r, { ok: true, ...importTestCases(a.canonical, a.result) }); });
  await switchMode(page, "intelligent");
  await page.waitForSelector('[data-testid="intelligent-view"]');
  await page.setInputFiles('[data-testid="iq-file"]', { name: "screener.qsf", mimeType: "application/octet-stream", buffer: file });
  const stage = (st) => page.waitForFunction((x) => { const els = document.querySelectorAll('[data-testid="iq-import"]'); return els.length && els[els.length - 1].getAttribute("data-stage") === x; }, st, { timeout: 90_000 });
  await stage("estimated");
  await page.click('[data-testid="iq-import"] [data-testid="iqi-run"]');
  await stage("ready");
  await page.waitForSelector('[data-testid="iqi-tests"]');
  assert.equal(asked, 0, "nothing is generated until asked");
  await page.click('[data-testid="iqi-tests-generate"]');
  await page.waitForSelector('[data-testid="iqi-tests-sentence"]');
  const sentence = await text('[data-testid="iqi-tests-sentence"]');
  assert.match(sentence, /^\d+ regression tests generated from \d+ rule checks that behave like the source/);
  const n = Number(sentence.match(/^\d+/)[0]);
  assert.ok(n >= 3, sentence);
  await page.click('[data-testid="iqi-tests"] summary');
  const names = await page.$$eval('[data-testid="iqi-test"]', (els) => els.map((e) => e.textContent));
  assert.equal(names.length, n);
  assert.ok(names.every((x) => /\(condition (met|not met)\) checks that /.test(x)), names[0]);
  assert.match(await text('[data-testid="iqi-tests-wait"]'), /once the project is created/);
  assert.equal(await page.locator('[data-testid="iqi-tests-store"]').count(), 0, "nothing to store into before a project exists");
  assert.deepEqual(errors, []);
  ok(`${n} tests are generated on request, each naming a rule of the source and what it checks; none is stored before a project exists`);
  await page.context().close();
}

if (run("i10")) {
  console.log("\nI10 — export for another platform");
  const seed = tracker();
  seed.questions.push({ ...seed.questions[0], id: "q9", code: "Q9", variableName: "RANK", type: "ranking", text: "Rank the brands" });
  seed.flow[0].questionIds.push("q9");
  seed.questions[2].displayLogic = { type: "rule", source: { kind: "question", ref: "q1" }, operator: "selected", value: 2 };
  const { page, errors, text } = await open(SurveyDefinition.parse(seed));
  /* the route needs a project (as the Word export beside it does); it is answered here by the functions it calls */
  await page.route("**/api/surveys/sandbox/export/platform", async (r) => {
    const body = r.request().postDataJSON();
    const def = SurveyDefinition.parse(body.definition);
    const out = exportSurvey(def, body.format);
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, export: out, check: await verifyExport(def, out) }) });
  });
  await page.click('button[aria-label="Export"]');
  await page.waitForSelector('[data-testid="export-dialog"]');
  await page.click('[data-testid="fmt-decipher"]');
  await page.waitForSelector('[data-testid="export-platform"]');
  assert.equal(await page.locator('[data-testid="preset-spec"]').count(), 0, "the Word and JSON field choices do not apply to another platform's format");
  await page.click('[data-testid="do-export"]');
  await page.waitForSelector('[data-testid="export-platform-result"]', { timeout: 120_000 });
  assert.match(await text('[data-testid="export-platform-sentence"]'), /Decipher survey XML: 3 questions written with 1 rule, 1 as a placeholder\. 1 thing is NOT in the file\. It has not been loaded into the other platform\./);
  assert.match(await text('[data-testid="export-platform-losses"]'), /RANK.*“ranking” question has no counterpart/);
  assert.match(await text('[data-testid="export-platform-check"]'), /Read back with this platform's importer: \d of 4 questions found, 3 identical/);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="export-platform-download"]')]);
  assert.equal(dl.suggestedFilename(), "TRK.xml");
  const xmlText = readFileSync(await dl.path(), "utf8");
  assert.match(xmlText, /<number label="AGE"[^>]*cond="BRAND\.r2">/);
  ok("Decipher: the loss list and the read-back are shown before the download; the file carries the condition");

  await page.click('[data-testid="fmt-qsf"]');
  await page.waitForSelector('[data-testid="export-platform-result"]', { state: "detached" });
  await page.click('[data-testid="do-export"]');
  await page.waitForSelector('[data-testid="export-platform-result"]', { timeout: 120_000 });
  assert.match(await text('[data-testid="export-platform-sentence"]'), /^Qualtrics survey file \(QSF\): 3 questions written with 1 rule/);
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.click('[data-testid="export-platform-download"]')]);
  const qsf = JSON.parse(readFileSync(await dl2.path(), "utf8"));
  assert.equal(qsf.SurveyEntry.SurveyName, "Brand tracker");
  assert.equal(qsf.SurveyElements.filter((e) => e.Element === "SQ").length, 4);
  assert.deepEqual(errors, []);
  ok("QSF: changing the format clears the earlier result; the new file downloads with its four questions");
  await page.context().close();
}

if (run("i11")) {
  console.log("\nI11 — learning from corrections");
  const file = readFileSync(new URL("../packages/import/corpus/brand-instructions.txt", import.meta.url));
  const read = await readSource(new Uint8Array(file), "brand-spec.txt");
  const asks = clarifications(read.canonical);
  const rnd = asks.find((a) => a.kind === "randomize_scope");
  const platform = read.detection.platform;
  const plain = advanceIntelligentImport({ version: 1, detection: read.detection, canonical: read.canonical, answers: [], scope: "full", surveyId: "import_preview" });
  const q0 = plain.result.def.questions.find((q) => q.type === "single_select") ?? plain.result.def.questions[0];
  /* what the workspace "knows": the second shuffle option chosen twice, and one kind of question re-typed 3 of 3 times */
  const lessons = [
    { key: `clarification:randomize_scope:${platform}`, kind: "clarification", choices: { [choiceSignature(rnd.alternatives[0].decision)]: 2 }, seen: 2 },
    { key: `type:${platform}:${sourceTypeOf(q0)}:${q0.type}`, kind: "type_change", choices: { "to:dropdown": 3 }, seen: 3 },
  ];
  const { page, errors, text } = await open();
  const json = (r, body) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/import/analyze", async (r) => {
    const phase = /name="phase"\r\n\r\nrun/.test(r.request().postDataBuffer().toString("latin1")) ? "run" : "estimate";
    const estimate = { import: { customerCharge: 0 }, deepAnalysis: { requests: 0, customerCharge: 0 }, currency: "USD" };
    if (phase === "estimate") return json(r, { ok: true, phase, detection: read.detection, workload: workload(read.canonical), estimate, title: null });
    const runL = advanceIntelligentImport({ version: 1, detection: read.detection, canonical: read.canonical, answers: [], scope: "full", surveyId: "import_preview", lessons });
    return json(r, { session: { id: "mem-test-2", expiresAt: new Date(Date.now() + 864e5).toISOString(), keepsSource: true, keepsPrior: false, store: "memory" }, features: { review: false }, intelligence: intelligenceView(runL),
      learned: { available: true, lessons: lessons.length, usedOnQuestions: 0, hints: typeHints(runL.result.def, lessons, platform) },
      ok: runL.report.ok, phase, detection: read.detection, workload: workload(read.canonical), estimate, actual: { customerCharge: 0, currency: "USD" }, title: null, definition: runL.result.def, report: runL.report, mapping: runL.result.mapping, confidence: runL.result.confidence, verification: runL.verification, custom: [] });
  });
  await switchMode(page, "intelligent");
  await page.waitForSelector('[data-testid="intelligent-view"]');
  await page.setInputFiles('[data-testid="iq-file"]', { name: "brand-spec.txt", mimeType: "text/plain", buffer: file });
  const stage = (st) => page.waitForFunction((x) => { const els = document.querySelectorAll('[data-testid="iq-import"]'); return els.length && els[els.length - 1].getAttribute("data-stage") === x; }, st, { timeout: 90_000 });
  await stage("estimated");
  await page.click('[data-testid="iq-import"] [data-testid="iqi-run"]');
  await stage("ready");
  await page.waitForSelector('[data-testid="iqi-learned"]');
  const hint = await text('[data-testid="iqi-learned-hint"]');
  assert.match(hint, /On earlier imports you changed 3 of 3 such questions to dropdown: check /);
  assert.match(await text('[data-testid="iqi-learned"]'), /Nothing was changed for you/);
  ok("the card points out the questions of a kind this workspace has usually re-typed, and changes nothing");

  await page.waitForSelector('[data-testid="iqx-usual"]');
  const marks = await page.$$eval('[data-testid="iqx-usual"]', (els) => els.map((e) => e.textContent));
  assert.deepEqual(marks, [" · your usual answer (2 of 2 earlier imports)"]);
  /* the usual answer is the SECOND option of its question, where the importer put it; the first is still "suggested" */
  const order = await page.$$eval('[data-testid="iqx-usual"]', (els) => els.map((e) => { const label = e.closest("label"); const all = [...label.parentElement.querySelectorAll("label.iqx-ask-opt")]; return [all.indexOf(label), /suggested/.test(all[0].textContent), label.querySelector("input").checked]; }));
  assert.deepEqual(order, [[1, true, false]]);
  assert.deepEqual(errors, []);
  ok("the guided question marks the usual answer in place: not moved, not pre-selected, and the importer's suggestion stays");
  await page.context().close();
}

await browser.close();
console.log(`\n${passed} passed`);
