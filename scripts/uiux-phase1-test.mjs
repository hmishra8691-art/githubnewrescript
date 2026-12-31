/**
 * UI/UX PHASE 1 (2026-12-31) — browser suite. Studio on :3000 (the sandbox; AI_API_URL=fake is enough).
 *
 *   1  Design Generators: the method groups fold — one open at a time, the open one closes on a second click, a search
 *      shows every match, a chosen method keeps its group open
 *   2  a choice design's sample → the guided set-up says where its values came from; "Start empty instead" clears them;
 *      the sample → Study design opens the study method built around that design with the sample's attributes
 *   3  a study method's sample → added to the survey only after a confirmation that says what is added; Cancel adds
 *      nothing; one Undo removes all of it; the sample → Study design arrives with its values in the boxes
 *   4  Study design: the wheel moves the page from over either column once that column has nothing more to scroll
 *      (it used to move nothing), at three window sizes
 *   5  Qualitative: nineteen tools in five stages, in order; a tool marks its stage; the address still names the tool
 *   6  the menubar: Research Tools holds the research methods, Survey Tools the survey's own tools
 *   7  no page errors
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTab, openMethod } from "./lib/nav.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const browser = await chromium.launch();
const errors = [];
const open = async (w = 1500, h = 1000) => {
  const p = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "load" });
  await p.waitForSelector(".block-badge", { timeout: 60000 });
  return p;
};
for (let i = 0; i < 20; i++) { try { const r = await fetch(`${STUDIO}/sandbox?mode=studio`); if (r.status < 500) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 2000)); }
const p = await open();
const T = (id) => `[data-testid="${id}"]`;
const openGroups = () => p.$$eval('[data-testid="design-workspace"] [data-testid^="method-group-"][data-open="1"]', (gs) => gs.map((g) => g.dataset.testid.replace("method-group-", "")));
/* the survey as it is saved: the JSON tab's own text */
const questionCount = async () => { await openTab(p, "JSON"); await p.waitForSelector("textarea.code"); return JSON.parse(await p.$eval("textarea.code", (e) => e.value)).questions.length; };

console.log("\n1 — Design Generators: the groups fold");
await openTab(p, "Design Generators");
await p.waitForSelector(T("design-workspace"));
const groups = await p.$$eval('[data-testid="design-workspace"] [data-testid^="method-group-toggle-"]', (bs) => bs.map((b) => ({ key: b.dataset.testid.replace("method-group-toggle-", ""), text: b.textContent, expanded: b.getAttribute("aria-expanded") })));
assert.ok(groups.length >= 5, `groups: ${groups.length}`);
assert.deepEqual(await openGroups(), ["designs"], "the first group is open when the screen opens, the rest are folded");
assert.ok(groups.every((g) => /^[+−]/.test(g.text.trim())), "every heading carries a plus or a minus");
const folded = await p.$eval(".dw-lib", (e) => e.scrollHeight);
ok(`${groups.length} groups, one open; the list is ${folded}px tall`);
const second = groups[1].key, third = groups[2].key;
await p.click(T(`method-group-toggle-${second}`));
assert.deepEqual(await openGroups(), [second], "opening one closes the other");
assert.equal(await p.getAttribute(T(`method-group-toggle-${second}`), "aria-expanded"), "true");
assert.equal(await p.getAttribute(T("method-group-toggle-designs"), "aria-expanded"), "false");
await p.click(T(`method-group-toggle-${third}`));
assert.deepEqual(await openGroups(), [third]);
ok("opening a group closes the one that was open");
await p.click(T(`method-group-toggle-${third}`));
assert.deepEqual(await openGroups(), [], "a second click folds it");
ok("clicking the open group folds it");
await p.focus(T(`method-group-toggle-${second}`));
await p.keyboard.press("Enter");
assert.deepEqual(await openGroups(), [second]);
ok("the headings work from the keyboard");
await p.fill('[data-testid="design-workspace"] .ml-search', "conjoint");
const found = await openGroups();
assert.ok(found.length >= 2 && found.includes("designs"), `a search shows every group with a match: ${found}`);
assert.ok(await p.$$eval('[data-testid="design-workspace"] .ml-item', (xs) => xs.length) >= 4);
await p.fill('[data-testid="design-workspace"] .ml-search', "");
assert.deepEqual(await openGroups(), [second], "clearing the search returns to the one open group");
ok("a search opens every group with a match, and clearing it folds them again");
await openMethod(p, "study:kano");
const kanoGroup = await p.$eval(T("method-study:kano"), (e) => e.closest("[data-testid^='method-group-']").dataset.testid.replace("method-group-", ""));
assert.deepEqual(await openGroups(), [kanoGroup]);
assert.equal(await p.getAttribute(T("method-study:kano"), "aria-selected"), "true");
ok("a chosen method's group stays open with the method marked");

console.log("\n2 — a choice design's sample, into the guided set-up and into a study");
await openMethod(p, "design:conjoint");
await p.waitForSelector(T("dm-sample"));
assert.equal(await p.$$eval('[data-testid="dm-steps"] li', (l) => l.length), 4, "the four steps from the sample to the study");
await p.click(T("dm-use-sample"));
await p.waitForSelector(T("dm-origin"));
assert.match(await p.textContent(T("dm-origin")), /Started from the sample “Streaming subscription”/);
const guidedText = await p.$eval(T("dm-guided"), (e) => [...e.querySelectorAll("input, textarea")].map((i) => i.value).join(" | "));
assert.match(guidedText, /Monthly price/, "the sample's attributes are in the form");
ok("the guided set-up opens with the sample's values and says they are the sample's");
await p.click(T("dm-start-empty"));
await p.waitForSelector(T("dm-origin"), { state: "detached" });
const emptyText = await p.$eval(T("dm-guided"), (e) => [...e.querySelectorAll("input, textarea")].map((i) => i.value).join(" | "));
assert.doesNotMatch(emptyText, /Monthly price/, "Start empty clears the sample");
ok("Start empty instead clears them");
await p.click(T("dm-tab-sample"));
await p.click(T("dm-sample-study"));
await p.waitForSelector(T("sd-from-sample"));
assert.equal(await p.getAttribute(T("sd-detail"), "data-method"), "conjoint_pricing");
assert.match(await p.inputValue(T("sd-in-attributes")), /Monthly price: \$8\.99, \$12\.99, \$16\.99/);
assert.match(await p.textContent(T("sd-from-sample")), /Started from the sample “Streaming subscription”/);
assert.ok(await p.$eval(T("sd-in-attributes"), (e) => { const d = e.closest('[data-testid="sd-detail"]').getBoundingClientRect(), r = e.getBoundingClientRect(); return r.top >= d.top && r.top < d.bottom; }), "the set-up is what is on screen");
ok("the sample opens Study design on the CBC study with its attributes in the boxes");

console.log("\n3 — a study method's sample, into the survey");
await openTab(p, "Design Generators");
await openMethod(p, "study:van_westendorp");
await p.waitForSelector(T("dm-next"));
const n0 = await questionCount();
await openTab(p, "Design Generators");
await openMethod(p, "study:van_westendorp");
await p.click(T("dm-add-sample"));
await p.waitForSelector(T("dm-add-confirm"));
const confirmText = await p.textContent(T("dm-add-confirm"));
const adds = Number(/It adds (\d+) question/.exec(confirmText)?.[1]);
assert.ok(adds >= 4, confirmText);
assert.match(confirmText, n0 > 0 ? /Nothing already in the survey is changed, and Undo removes all of it in one step/ : /Undo removes all of it in one step/);
assert.match(confirmText, /the sample's, not yours/);
await p.click(T("dm-add-sample-cancel"));
await p.waitForSelector(T("dm-add-confirm"), { state: "detached" });
assert.equal(await questionCount(), n0, "Cancel adds nothing");
ok(`the confirmation says what is added (${adds} questions); Cancel adds nothing`);
await openTab(p, "Design Generators");
await openMethod(p, "study:van_westendorp");
await p.click(T("dm-add-sample"));
await p.click(T("dm-add-sample-confirm"));
await p.waitForSelector(T("dm-added"));
assert.match(await p.textContent(T("dm-added")), new RegExp(`${adds} questions?`));
assert.equal(await questionCount(), n0 + adds);
ok(`confirmed: the survey has ${adds} more questions`);
await openTab(p, "Questions");
await p.waitForSelector(".block-badge");
await p.keyboard.press("Control+z");
await p.waitForTimeout(400);
assert.equal(await questionCount(), n0, "one Undo removes every question the sample added");
ok("one Undo removes all of it");
await openTab(p, "Design Generators");
await openMethod(p, "study:van_westendorp");
await p.click(T("dm-sample-to-study"));
await p.waitForSelector(T("sd-from-sample"));
assert.equal(await p.getAttribute(T("sd-detail"), "data-method"), "van_westendorp");
const filled = await p.$$eval('[data-testid^="sd-in-"]', (xs) => xs.filter((x) => x.value.trim()).length);
assert.ok(filled >= 1, "the sample's values are in the boxes");
await p.click(T("sd-clear-sample"));
await p.waitForSelector(T("sd-from-sample"), { state: "detached" });
assert.equal(await p.$$eval('[data-testid^="sd-in-"]', (xs) => xs.filter((x) => x.value.trim()).length), 0);
ok(`the sample opens Study design with ${filled} box${filled === 1 ? "" : "es"} filled; Start empty instead clears them`);
await openTab(p, "Design Generators");
await openMethod(p, "study:van_westendorp");
await p.click(T("dm-open-study"));
await p.waitForSelector(T("sd-detail"));
assert.equal(await p.$(T("sd-from-sample")), null);
ok("Configure it from empty still opens Study design with nothing filled in");

console.log("\n4 — Study design scrolls from anywhere");
for (const [w, h] of [[1500, 900], [1280, 720], [1920, 1080]]) {
  const q = await open(w, h);
  await openTab(q, "Study design");
  await q.waitForSelector(T("sd-detail"));
  const pageTop = () => q.evaluate(() => { let e = document.querySelector('[data-testid="study-design"]').parentElement, t = scrollY; while (e) { t += e.scrollTop; e = e.parentElement; } return t; });
  const reset = () => q.evaluate(() => { document.querySelectorAll(".sd-list, .sd-detail").forEach((e) => (e.scrollTop = 0)); let e = document.querySelector('[data-testid="study-design"]'); while (e) { e.scrollTop = 0; e = e.parentElement; } });
  for (const sel of [".sd-list", T("sd-detail")]) {
    await reset();
    const at = await q.$eval(sel, (e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: Math.min(innerHeight - 40, b.y + Math.min(b.height, innerHeight - b.y) / 2) }; });
    await q.mouse.move(at.x, at.y);
    for (let i = 0; i < 40; i++) { await q.mouse.wheel(0, 400); await q.waitForTimeout(20); }
    await q.waitForTimeout(250);
    const col = await q.$eval(sel, (e) => ({ top: e.scrollTop, max: e.scrollHeight - e.clientHeight }));
    assert.ok(col.top >= col.max - 2, `${w}×${h} ${sel}: the column itself scrolled to its end (${col.top}/${col.max})`);
    assert.ok(await pageTop() > 0, `${w}×${h}: the wheel over ${sel} moved the page once the column ended`);
  }
  await reset();
  const head = await q.$eval(T("sd-objective"), (e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y - 30 }; });
  await q.mouse.move(head.x, Math.max(120, head.y));
  await q.mouse.wheel(0, 300); await q.waitForTimeout(250);
  assert.ok(await pageTop() > 0, `${w}×${h}: the wheel over the top of the page moves it`);
  await q.close();
  ok(`${w}×${h}: the page moves from over the method list, the details and the top`);
}

console.log("\n5 — Qualitative as a study's lifecycle");
await openTab(p, "Qualitative");
await p.waitForSelector(T("qual-stages"));
const stages = await p.$$eval('[data-testid^="qual-stage-open-"]', (bs) => bs.map((b) => b.textContent.trim()));
assert.deepEqual(stages, ["1Planning", "2Discussion guides", "3Participants & booking", "4Interviews & sessions", "5Transcripts & analysis"]);
assert.equal(await p.$$eval('[data-testid^="qual-tab-"]', (xs) => xs.length), 19, "every tool is still there");
assert.equal(await p.$$eval('[data-testid^="qual-tab-"]', (xs) => xs.filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length), 19, "and visible");
ok("five stages in order, nineteen tools");
await p.click(T("qual-tab-live"));
assert.equal(await p.getAttribute(T("qual-stages"), "data-stage"), "sessions");
assert.match(await p.getAttribute(T("qual-stage-sessions"), "class"), /\bon\b/);
assert.match(await p.textContent(T("qual-stage-hint")), /^Interviews & sessions\./);
assert.match(p.url(), /[?&]qual=live\b/);
ok("a tool marks its stage, says what the stage is for, and is named in the address");
await p.click(T("qual-stage-open-analysis"));
assert.equal(await p.getAttribute(T("qual-tab-transcripts"), "aria-selected"), "true");
assert.equal(await p.getAttribute(T("qual-stages"), "data-stage"), "analysis");
ok("a stage's heading opens its first tool");
await p.click(T("qual-tab-fromsurvey"));
assert.equal(await p.getAttribute(T("qual-stages"), "data-stage"), "planning");
ok("From the survey (what the survey's results say to explore) is part of Planning");
const narrow = await open(1100, 800);
await openTab(narrow, "Qualitative");
await narrow.waitForSelector(T("qual-stages"));
assert.ok(await narrow.$eval(T("qual-stages"), (e) => e.scrollWidth <= e.clientWidth + 1), "the stages wrap instead of running off a narrow window");
await narrow.close();
ok("at 1100px wide the stages wrap, nothing runs off the side");

console.log("\n6 — the menubar");
const menu = await p.$$eval(".menubar [data-group-button][data-nav-items]", (bs) => Object.fromEntries(bs.map((b) => [b.dataset.groupButton, b.dataset.navItems.split(" ").map((x) => x.replace(/_/g, " "))])));
assert.deepEqual(menu.research, ["Study design", "Design Generators", "Qualitative"]);
assert.deepEqual(menu["survey-tools"], ["Branding", "Assets", "Translation", "Scripts", "All code", "Tests"]);
for (const t of ["Branding", "Tests", "Translation"]) { await openTab(p, t); }
ok("Research Tools: Study design, Design Generators, Qualitative. Survey Tools: Branding, Assets, Translation, Scripts, All code, Tests — each opens");

console.log("\n7 — no page errors");
assert.deepEqual(errors, []);
ok("none");
await browser.close();
console.log(`\n${passed} checks passed`);
