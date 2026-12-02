/**
 * QUALITATIVE, PHASE 3 (Level 5 roadmap Q8–Q12) — browser checks in the sandbox's Qualitative workspace.
 * Studio on :3000.   node scripts/qual-phase3-browser.mjs
 *
 *   Q8   the Board tab: themes by standing as interviews are coded, open questions, what each interview added,
 *        and what changed since the last look
 *   Q9   From the survey: groups found in the results with their numbers, a draft guide placed in the editor,
 *        invitations handed to scheduling for those who agreed, and the respondent code on a session participant
 *   Q11  captions under each turn of a transcript in the reader's language (the fake translation provider through
 *        the real /api/ai/translate), sent once; the by-language theme table once transcripts have languages
 *   Q12  an open transcript has a Delivery signals card with its note; an imported transcript (no word timings)
 *        says nothing can be measured rather than showing numbers
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTab, switchMode } from "./lib/nav.mjs";
import { SurveyDefinition } from "../packages/schema/dist/index.js";
import { buildDataset, proposeSegments, segmentMembers, draftSegmentGuide, outcomeCandidates, recontactVariable } from "../packages/analytics/dist/index.js";
import { def as baseDef, synthRows } from "../packages/analytics/dist/analyses/fixture.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const TRANSCRIPT = `[00:00:05] Moderator: What made you think about switching provider?
[00:00:12] Anna: Honestly the price went up twice in one year and nobody told me why.
[00:00:31] Moderator: And what did you do then?
[00:00:36] Anna: I called them, waited forty minutes, and then I started looking at other offers.
[00:01:02] Moderator: Ben, how about you?
[00:01:06] Ben: For me it was the app. It kept logging me out, so paying a bill took three tries.`;

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim());
const openQual = async (tab) => { await switchMode(page, "studio").catch(() => {}); await openTab(page, "Qualitative"); await page.waitForSelector('[data-testid="qual-panel"]'); await page.click(`[data-testid="qual-tab-${tab}"]`); };
await page.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "networkidle" });
await page.waitForSelector(".block-badge");

console.log("\nQ12 — delivery signals");
await openQual("transcripts");
await page.fill('[data-testid="qual-import-title"]', "IDI pair: Anna and Ben");
await page.fill('[data-testid="qual-import-text"]', TRANSCRIPT);
await page.click('[data-testid="qual-import-submit"]');
await page.waitForSelector('[data-testid="qual-transcript"]');
await page.click('[data-testid="qual-transcript-open"]');
await page.waitForSelector('[data-testid="qual-delivery"]');
await page.click('[data-testid="qual-delivery-open"]');
await page.waitForSelector('[data-testid="qual-delivery-report"]');
assert.match(await text('[data-testid="qual-delivery-note"]'), /They are not a reading of emotion, confidence or truthfulness/);
assert.match(await text('[data-testid="qual-delivery-measured"]'), /^0 of 3 participant turns measured \(0%\)\. 0 observations\.$/);
assert.match(await text('[data-testid="qual-delivery-caveats"]'), /no word timings, so nothing can be measured/);
assert.equal(await page.locator('[data-testid="qual-delivery-observation"]').count(), 0);
ok("the card states what it is and is not; a transcript without word timings is not measured, and says why");

console.log("\nQ8 — the live synthesis board");
const code = async (reply, onlySource) => {
  await openQual("coding");
  if (onlySource) await page.check(`[data-testid="qual-ai"] label.chip:has-text("${onlySource}") input`);
  await page.evaluate((r) => { window.__rescriptQualFake = [r]; }, reply);
  const [res] = await Promise.all([page.waitForResponse((r) => r.url().includes("/api/surveys/sandbox/qual/coding")), page.click('[data-testid="qual-ai-code"]')]);
  assert.equal(res.status(), 200, JSON.stringify(await res.json()));
  await page.waitForSelector('[data-testid="qual-ai-report"]');
};
await code({ themes: [{ name: "Money" }, { name: "The app" }], codes: [{ name: "Price rise", definition: "the price went up", theme: "Money" }, { name: "App logs out", definition: "the app signs the user out", theme: "The app" }],
  excerpts: [{ segment: "S2", code: "Price rise", quote: "the price went up twice in one year" }, { segment: "S6", code: "App logs out", quote: "It kept logging me out" }] });
await page.click('[data-testid="qual-tab-board"]');
await page.waitForSelector('[data-testid="qual-board-theme"]');
assert.match(await text('[data-testid="qual-board-note"]'), /Frequency is not importance/);
assert.match(await text('[data-testid="qual-board-summary"]'), /^1 of 1 source coded\. 1 interview coded: too few to say/);
assert.deepEqual(await page.$$eval('[data-testid="qual-board-theme"]', (es) => es.map((e) => `${e.dataset.name}:${e.dataset.standing}`).sort()), ["Money:not_reviewed", "The app:not_reviewed"]);
assert.equal(await page.locator('[data-testid="qual-board-question"][data-kind="not_reviewed"]').count(), 2);
assert.equal(await page.locator('[data-testid="qual-board-changes"]').count(), 0, "nothing to compare with on the first look");
ok("one interview coded by the model: both themes shown as not reviewed, each an open question; too few interviews to speak of saturation");

await page.click('[data-testid="qual-tab-coding"]');
await page.click('[data-testid="qual-theme"][data-name="Money"] button:has-text("Accept")');
await page.click('[data-testid="qual-tab-board"]');
await page.waitForSelector('[data-testid="qual-board-theme"][data-name="Money"][data-standing="single_source"]');
await page.waitForSelector('[data-testid="qual-board-changes"]');
assert.match(await text('[data-testid="qual-board-changes"]'), /Money: not reviewed → one interview only\./);
assert.match(await text('[data-testid="qual-board-question"][data-kind="single_source"]'), /“Money” rests on one interview \(IDI pair: Anna and Ben\)\. Probe it in the next, or let it go\./);
ok("a reviewed theme heard in one interview is “one interview only”, and the last change to the board is listed");

await page.click('[data-testid="qual-tab-transcripts"]');
await page.fill('[data-testid="qual-import-title"]', "IDI: Chidi");
await page.fill('[data-testid="qual-import-text"]', `[00:00:04] Moderator: What made you think about switching provider?
[00:00:10] Chidi: The price doubled and the bill is never the same twice.
[00:00:25] Chidi: The app is fine for me, I never had trouble with it.`);
await page.click('[data-testid="qual-import-submit"]');
await page.waitForFunction(() => document.querySelectorAll('[data-testid="qual-transcript"]').length === 2);
await code({ themes: [{ name: "Money" }], codes: [{ name: "Price rise", definition: "the price went up", theme: "Money" }], excerpts: [{ segment: "S2", code: "Price rise", quote: "The price doubled" }] }, "IDI: Chidi");
await page.click('[data-testid="qual-tab-board"]');
await page.waitForSelector('[data-testid="qual-board-theme"][data-name="Money"][data-standing="established"]');
assert.match(await text('[data-testid="qual-board-theme"][data-name="Money"]'), /Raised in 2 of 2 interviews, first in IDI pair: Anna and Ben and most recently in IDI: Chidi\./);
assert.match(await text('[data-testid="qual-board-latest"]'), /^Latest: IDI: Chidi added more evidence for Money\.$/);
await page.waitForFunction(() => /1 interview more coded/.test(document.querySelector('[data-testid="qual-board-changes"]')?.textContent ?? ""));
const changes = await text('[data-testid="qual-board-changes"]');
assert.match(changes, /1 interview more coded\./);
assert.match(changes, /Money: one interview only → established\./);
assert.deepEqual(await page.$$eval('[data-testid="qual-board-step"]', (rs) => rs.map((r) => r.children[1].textContent + " | " + r.children[3].textContent)), ["IDI pair: Anna and Ben | Price rise, App logs out", "IDI: Chidi | none"]);
ok("the second interview is coded and the board moves with it: Money is established (2 of 2), the step table shows it added no new code");

console.log("\nQ9 — from the survey's results to interviews");
{
  /* the route needs a database: it is answered here by the functions it calls, over the synthetic study */
  const def = SurveyDefinition.parse({ ...structuredClone(baseDef), questions: [...structuredClone(baseDef.questions), { id: "q_recontact", code: "Q20", variableName: "RECONTACT", type: "single_select", text: "May we contact you again for a follow-up interview?", options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }] }] });
  const ds = buildDataset(def, synthRows(400).map((r, i) => ({ ...r, answers: { ...r.answers, q_recontact: i % 3 === 0 ? 1 : 2 } })), { spec: { environment: "LIVE", dataset: "all" } });
  const invites = [];
  await page.route("**/api/surveys/sandbox/qual/quant-to-qual", (route) => {
    const req = route.request();
    const json = (b, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(b) });
    if (req.method() === "GET") { const rc = recontactVariable(ds); return json({ ok: true, completes: ds.cases.length, outcomes: outcomeCandidates(ds).map((v) => ({ name: v.name, label: v.label })), recontact: rc && { name: rc.name, label: rc.label }, join: { linked: 0, themes: 0, variables: [], unlinkedSources: 0, unknownCodes: [] } }); }
    const body = JSON.parse(req.postData() || "{}");
    const p = proposeSegments(ds, { outcome: body.outcome });
    if (body.action === "segments") return json({ ok: true, outcome: p.outcome, notes: p.notes, segments: p.segments.map((x) => { const m = segmentMembers(ds, x); return { ...x, invitable: m.invitable.length, consent: m.consent, members: m.sentence }; }) });
    const seg = p.segments.find((x) => x.id === body.segmentId);
    if (!seg) return json({ error: "That group is not one of the groups proposed for this rating. Load the groups again." }, 404);
    if (body.action === "members") { const m = segmentMembers(ds, seg); return json({ ok: true, sentence: m.sentence, respondentIds: m.invitable.map((_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`) }); }
    return json({ ok: true, guide: draftSegmentGuide(seg, { outcomeLabel: p.outcome.label, related: ["Quality", "Value"], minutes: 30 }) });
  });
  await page.route("**/api/surveys/sandbox/qual/scheduling", (route) => { const b = JSON.parse(route.request().postData() || "{}"); invites.push(b); return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, sent: b.respondentIds.length, skipped: [], failed: [] }) }); });
  page.on("dialog", (d) => d.accept());

  await page.click('[data-testid="qual-tab-fromsurvey"]');
  await page.waitForSelector('[data-testid="qual-fromsurvey-outcome"] option', { state: "attached" });
  assert.match(await text('[data-testid="qual-fromsurvey-consent"]'), /Permission to contact again: “May we contact you again for a follow-up interview\?” \(RECONTACT\)\./);
  assert.match(await text('[data-testid="qual-fromsurvey-join"]'), /No interviewed person is linked to a survey response yet/);
  await page.selectOption('[data-testid="qual-fromsurvey-outcome"]', "SAT");
  await page.click('[data-testid="qual-fromsurvey-find"]');
  await page.waitForSelector('[data-testid="qual-fromsurvey-segment"]');
  const rows = await page.$$eval('[data-testid="qual-fromsurvey-segment"]', (rs) => rs.map((r) => ({ kind: r.dataset.kind, cells: [...r.children].map((c) => c.textContent) })));
  const expected = proposeSegments(ds, { outcome: "SAT" }).segments;
  assert.deepEqual(rows.map((r) => r.kind), expected.map((x) => x.kind));
  const low = rows.find((r) => r.kind === "low"), lowSeg = expected.find((x) => x.kind === "low"), lowInvitable = segmentMembers(ds, lowSeg).invitable.length;
  assert.equal(low.cells[1], `${lowSeg.n} (${lowSeg.share}%)`);
  assert.equal(low.cells[2], lowSeg.why);
  assert.equal(low.cells[3], String(lowInvitable));
  assert.ok(lowInvitable < lowSeg.n, "only those who agreed to be contacted");
  assert.match(rows.find((r) => r.kind === "lowest_group").cells[0], /^Gender: Male$/);
  ok(`${rows.length} groups found in the results, each with its count, its reason and how many can be invited (${lowInvitable} of ${lowSeg.n} low scorers)`);

  await page.click('[data-testid="qual-fromsurvey-segment"][data-kind="low"] [data-testid="qual-fromsurvey-draft"]');
  await page.waitForSelector('[data-testid="qual-fromsurvey-guide"]');
  assert.match(await text('[data-testid="qual-fromsurvey-guide"]'), /Follow-up interviews: Low on Overall satisfaction.*draft.*30 minutes · 6 sections/);
  await page.click('[data-testid="qual-fromsurvey-use"]');
  assert.match(await text('[data-testid="qual-fromsurvey-note"]'), /The draft guide for “Low on Overall satisfaction” is in the editor \(Guide tab\)\. It is not saved until you save the survey\./);
  await page.click('[data-testid="qual-tab-guide"]');
  await page.waitForFunction(() => /Follow-up interviews: Low on Overall satisfaction/.test(document.querySelector('[data-testid="qual-panel"]')?.textContent ?? "") || [...document.querySelectorAll('[data-testid="qual-panel"] input')].some((i) => /Follow-up interviews/.test(i.value)));
  ok("the draft guide is shown before it is used, then placed in the editor as an unsaved change");

  await page.click('[data-testid="qual-tab-fromsurvey"]');
  await page.waitForSelector('[data-testid="qual-fromsurvey-outcome"] option', { state: "attached" });
  await page.selectOption('[data-testid="qual-fromsurvey-outcome"]', "SAT");
  await page.click('[data-testid="qual-fromsurvey-find"]');
  await page.waitForSelector('[data-testid="qual-fromsurvey-segment"]');
  await page.click('[data-testid="qual-fromsurvey-segment"][data-kind="low"] [data-testid="qual-fromsurvey-invite"]');
  await page.waitForFunction(() => /invitations? sent/.test(document.querySelector('[data-testid="qual-fromsurvey-note"]')?.textContent ?? ""));
  assert.equal(invites.length, 1);
  assert.equal(invites[0].action, "invite");
  assert.equal(invites[0].respondentIds.length, lowInvitable, "only the people who agreed are handed to the invitation");
  assert.equal(invites[0].minutes, 30, "the booking length is the guide's");
  ok(`Invite hands the scheduling route ${lowInvitable} respondent ids and nothing else`);

  await page.click('[data-testid="qual-tab-sessions"]');
  await page.fill('[data-testid="qual-session-title"]', "Follow-up 1");
  await page.fill('[data-testid="qual-session-participants"]', "P1: Detractors #LIVE_42\nP2: Detractors");
  await page.click('[data-testid="qual-session-save"]');
  await page.waitForSelector('[data-testid="qual-participant"][data-case="LIVE_42"]');
  assert.deepEqual(await page.$$eval('[data-testid="qual-participant"]', (cs) => cs.map((c) => `${c.textContent}|${c.dataset.case}`)), ["P1 · Detractors · survey LIVE_42|LIVE_42", "P2 · Detractors|"]);
  ok("a session participant carries the respondent code that joins the interview to the survey response");
}

console.log("\nQ11 — captions in the reader's language, and themes across languages");
{
  await openQual("transcripts");
  const card = (title) => `[data-testid="qual-transcript"][data-title="${title}"]`;
  const A = card("IDI pair: Anna and Ben"), B = card("IDI: Chidi");
  if (!(await page.$(`${A} [data-testid="qual-captions"]`))) await page.click(`${A} [data-testid="qual-transcript-open"]`);
  await page.waitForSelector(`${A} [data-testid="qual-captions"]`);
  const sent = [];
  page.on("request", (r) => { if (r.url().endsWith("/api/ai/translate")) sent.push(JSON.parse(r.postData() || "{}")); });
  await page.selectOption(`${A} [data-testid="qual-captions-target"]`, "es");
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [data-testid="qual-caption"][data-state="translated"]`).length === 6, A);
  const rows = await page.$$eval(`${A} [data-testid="qual-segment"]`, (rs) => rs.map((r) => ({ original: (() => { const el = r.querySelector('[data-testid="qual-segment-text"]').cloneNode(true); el.querySelectorAll("button, .badge").forEach((b) => b.remove()); return el.textContent; })(), caption: r.querySelector('[data-testid="qual-caption"]')?.textContent ?? null })));
  assert.equal(rows.length, 6);
  for (const r of rows) { assert.ok(r.original.length > 5, "the original stays on the row"); assert.equal(r.caption, `[es] ${r.original.trim()}`); }
  assert.match(await text(`${A} [data-testid="qual-captions-note"]`), /The record is what the participant said, in their own words/);
  assert.equal(sent.length, 1, "one batch for the six turns");
  assert.equal(sent[0].targetLanguage, "es");
  assert.equal(sent[0].items.length, 6);
  /* switching off and on again does not translate (or bill) the same turns twice */
  await page.selectOption(`${A} [data-testid="qual-captions-target"]`, "");
  await page.selectOption(`${A} [data-testid="qual-captions-target"]`, "es");
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [data-testid="qual-caption"][data-state="translated"]`).length === 6, A);
  assert.equal(sent.length, 1);
  ok("every turn shows its caption under the original; six turns went in one batch, and were not sent a second time");

  /* the two transcripts are given their languages; the themes are then set beside each */
  await page.selectOption(`${A} [data-testid="qual-captions-source"]`, "de");
  await page.selectOption(`${A} [data-testid="qual-captions-source"]`, "en");
  await page.waitForTimeout(300);
  if (!(await page.$(`${B} [data-testid="qual-captions"]`))) await page.click(`${B} [data-testid="qual-transcript-open"]`);
  await page.waitForSelector(`${B} [data-testid="qual-captions"]`);
  await page.selectOption(`${B} [data-testid="qual-captions-source"]`, "fr");
  await page.waitForTimeout(300);
  await page.click('[data-testid="qual-tab-themes"]');
  await page.waitForSelector('[data-testid="qual-themes-language"]');
  const head = await page.$$eval('[data-testid="qual-themes-language"] thead th', (ths) => ths.map((t) => t.textContent));
  assert.deepEqual(head.slice(1).sort(), ["en (1 sources)", "fr (1 sources)"]);
  const money = await page.$$eval('[data-testid="qual-language-row"][data-name="Money"] td', (tds) => tds.map((t) => t.textContent));
  assert.equal(money.length, 3);
  assert.ok(money.slice(1).every((c) => /^1 src/.test(c)), money.join(" | "));
  assert.match(await text('[data-testid="qual-themes-language"]'), /Coding was done on each transcript in its own language/);
  ok("with a language on each transcript, the Themes tab sets each theme beside the English and the French sources");
}

assert.deepEqual(errors, []);
await browser.close();
console.log(`\n${passed} passed`);
