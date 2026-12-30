/**
 * ARCHITECT MODE — survey map · workspace · inspector (Phase 2).
 *
 *   node scripts/architect-mode-test.mjs
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openTab, switchMode } from "./lib/nav.mjs";
import { buildMasterDemoSurvey } from "../packages/templates/dist/index.js";
import { listBlocks } from "../packages/engine/dist/index.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
let passed = 0;
const ok = (msg) => { passed++; console.log(`  ok   ${msg}`); };
const mod = process.platform === "darwin" ? "Meta" : "Control";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1700, height: 950 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => {
  if (m.type() !== "error") return;
  const t = m.text();
  if (/401|ERR_TUNNEL|Failed to load resource/.test(t)) return;
  pageErrors.push(t.slice(0, 400));
});

const goTab = async (name) => { await openTab(page, `${name}`); await page.waitForTimeout(150); };
const loadDef = async (def) => {
  await goTab("JSON");
  await page.waitForSelector("textarea.code");
  await page.click('button:has-text("edit")');
  await page.$eval("textarea.code", (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, JSON.stringify(def));
  await page.click('button:has-text("validate & apply")');
  await page.waitForTimeout(800);
  await goTab("Questions");
};
const readDef = async () => {
  await goTab("JSON");
  await page.waitForSelector("textarea.code");
  const json = await page.$eval("textarea.code", (e) => e.value);
  await goTab("Questions");
  await page.waitForSelector('[data-testid="architect-view"]');
  return JSON.parse(json);
};
const mapRow = (key) => page.$(`[data-testid="map-row"][data-key="${key}"]`);
const rowKeys = () => page.$$eval('[data-testid="map-row"]', (els) => els.map((e) => e.dataset.key));

await page.goto(`${STUDIO}/sandbox`, { waitUntil: "networkidle" });
await page.waitForSelector(".block-badge");
await loadDef(buildMasterDemoSurvey("sandbox"));

/* ----------------------------------------------------------- switch + panes */
{
  await switchMode(page, "architect");
  await page.waitForSelector('[data-testid="architect-view"]');
  ok("Architect renders in place — no reload");
  assert.match(page.url(), /mode=architect/);
  for (const t of ["survey-map", "workspace-overview", "inspector-empty"]) assert.ok(await page.$(`[data-testid="${t}"]`), t);
  ok("three panes: map, workspace (overview), inspector (empty state)");
  assert.equal(await page.$eval(".rightpanel", (e) => e.classList.contains("rp-hidden")), true);
  ok("the outer property panel steps aside — the inspector lives inside Architect");
  const stats = await page.$$eval(".aw-stat-n", (els) => els.map((e) => Number(e.textContent)));
  assert.equal(stats[0], 160);
  ok("the overview counts 160 questions");
}

/* ----------------------------------------------------------- the map */
{
  const keys = await rowKeys();
  assert.ok(keys.length > 100, `${keys.length} rows`);
  assert.ok(keys.some((k) => k.startsWith("flowNode:")) && keys.some((k) => k.startsWith("question:")), "containers and questions");
  assert.ok(keys.includes("section:rules") && keys.includes("section:calculations") && keys.includes("section:quotas"));
  ok("the map lists flow containers, questions, and the rules / calculations / quotas sections");
  const branch = await mapRow("flowNode:br_use_type");
  assert.ok(branch, "the Consumer/Business/Both branch is a row");
  const branchKind = await branch.getAttribute("data-kind");
  assert.equal(branchKind, "branch");
  const arms = await page.$$('[data-testid="map-row"][data-kind="arm"]');
  assert.equal(arms.length, 2, `${arms.length} arms — the demo branch has Consumer and Business`);
  assert.ok(await page.$('[data-testid="map-row"][data-kind="otherwise"]'), "and an Otherwise");
  const armDetail = await page.$eval('[data-testid="map-row"][data-kind="arm"] .am-detail', (e) => e.textContent);
  assert.match(armDetail, /^IF /);
  ok("a branch shows its arms and its otherwise as children, each arm with its IF");
  // collapse the branch: its arms disappear
  await (await branch.$('[data-testid="map-disclosure"]')).click();
  await page.waitForTimeout(150);
  const after = (await page.$$('[data-testid="map-row"][data-kind="arm"]')).length;
  assert.ok(after < arms.length, "arms hidden after collapsing the branch");
  ok("the disclosure collapses a container");
  await (await (await mapRow("flowNode:br_use_type")).$('[data-testid="map-disclosure"]')).click();
  await page.waitForTimeout(150);
  await page.click('[data-testid="map-collapse-all"]');
  await page.waitForTimeout(150);
  const collapsedKeys = await rowKeys();
  assert.ok(!collapsedKeys.some((k) => k.startsWith("question:")), "no questions visible when everything is collapsed");
  ok("collapse all hides every question");
  await page.click('[data-testid="map-expand-all"]');
  await page.waitForTimeout(150);
  assert.ok((await rowKeys()).some((k) => k.startsWith("question:")));
  ok("expand all brings them back");
  await page.fill('[data-testid="map-search"]', "employment");
  await page.waitForTimeout(200);
  const found = await rowKeys();
  assert.ok(found.includes("question:q_employment"), found.join(","));
  assert.ok(found.length < 40, `search narrows to ${found.length} rows including the path to each match`);
  ok("map search keeps matches and the path to them");
  await page.fill('[data-testid="map-search"]', "");
  await page.waitForTimeout(200);
}

/* ----------------------------------------------------------- selection → workspace + inspector */
{
  await (await mapRow("question:q_employment")).click();
  await page.waitForSelector('[data-testid="workspace-question"]');
  assert.equal(await page.$eval('[data-testid="workspace-question"] input[value="Q10"]', (e) => e.value), "Q10");
  ok("selecting a question opens the Studio's own question editor in the workspace");
  await page.waitForSelector('[data-testid="inspector"][data-kind="question"]');
  const usedBy = await page.$$eval('[data-testid="dep-used-by"] [data-testid="dep-link"]', (els) => els.map((e) => e.dataset.key));
  assert.ok(usedBy.length >= 5, `Q10 (EMPLOYMENT) is read by a rule, a branch, a skip and several questions: ${usedBy.join(",")}`);
  assert.ok(usedBy.includes("displayRule:dr_show_work_page"), "the named rule that reads it is listed");
  assert.ok(usedBy.includes("flowNode:br_use_type") || usedBy.some((k) => k.startsWith("flowNode:")), "the branch that reads it is listed");
  ok(`the inspector's USED BY lists ${usedBy.length} readers, across object kinds — from the dependency index`);
  assert.ok(await page.$(".ai-props"), "the property panel sections follow");
  ok("the question's property panel (all its sections) sits below the dependencies");
  // follow a dependency link: the display rule
  await page.click('[data-testid="dep-link"][data-key="displayRule:dr_show_work_page"]');
  await page.waitForSelector('[data-testid="workspace-rule"]');
  assert.equal(await page.$eval('[data-testid="inspector"]', (e) => e.dataset.kind), "displayRule");
  ok("clicking a dependency selects that object: the rule opens in the workspace, the inspector describes it");
  assert.ok(await page.$('[data-testid="inspector-summary"]'), "the rule's definition is summarised");
  const dependsOn = await page.$$eval('[data-testid="dep-depends-on"] [data-testid="dep-link"]', (els) => els.map((e) => e.dataset.key));
  assert.ok(dependsOn.includes("question:q_employment"), `the rule depends on Q10: ${dependsOn.join(",")}`);
  ok("and the rule's DEPENDS ON points back at Q10 — the same edge, both directions");
  // the map expanded the path to the rule and marks it primary
  assert.equal(await page.$eval('[data-testid="map-row"][data-key="displayRule:dr_show_work_page"]', (e) => e.classList.contains("primary")), true);
  ok("the map follows: the rule's row is the primary");
}

/* ----------------------------------------------------------- editing non-question objects */
{
  // rule label, through the shared DisplayRuleCard
  const labelInput = await page.$('[data-testid="workspace-rule"] input[placeholder="rule label"]');
  await labelInput.fill("Work page — employed only");
  await page.waitForTimeout(250);
  let def = await readDef();
  assert.equal(def.displayRules.find((r) => r.id === "dr_show_work_page").label, "Work page — employed only");
  ok("editing a rule in the workspace writes to the definition (the Logic panel's own card)");
  // calculation
  await (await mapRow("calculation:calc_n_used")).click();
  await page.waitForSelector('[data-testid="workspace-calculation"]');
  const expr = await page.$('[data-testid="workspace-calculation"] input.mono.grow');
  await expr.fill("count(BRANDS_USED) + 0");
  await page.waitForTimeout(250);
  def = await readDef();
  assert.equal(def.calculations.find((c) => c.id === "calc_n_used").expression, "count(BRANDS_USED) + 0");
  ok("editing a calculation's expression in the workspace writes to the definition");
  // a branch: NodeEditor
  await (await mapRow("flowNode:br_use_type")).click();
  await page.waitForSelector('[data-testid="workspace-flow"]');
  assert.equal(await page.$eval('[data-testid="inspector"]', (e) => e.dataset.kind), "flowNode");
  const title = await page.$('[data-testid="workspace-node-title"]');
  await title.fill("Consumer / Business / Both (renamed)");
  await page.waitForTimeout(250);
  def = await readDef();
  const findNode = (nodes) => { for (const n of nodes) { if (n.id === "br_use_type") return n; for (const kids of [n.children, n.otherwise, ...(n.branches ?? []).map((b) => b.children)]) { if (kids) { const hit = findNode(kids); if (hit) return hit; } } } return null; };
  assert.equal(findNode(def.flow).title, "Consumer / Business / Both (renamed)");
  ok("renaming a branch in the workspace lands on the right node in the flow (replaceFlowNode)");
  const dl = await page.$$eval('[data-testid="inspector-summary"] dt', (els) => els.map((e) => e.textContent));
  assert.ok(dl.some((t) => /Consumer|Business|Path/.test(t)), `the inspector lists the branch's paths: ${dl.join(" | ")}`);
  ok("the inspector summarises each path of the branch with its condition");
}

/* ----------------------------------------------------------- editing a question in the workspace */
{
  await (await mapRow("question:q_city")).click();
  await page.waitForSelector('[data-testid="workspace-question"]');
  // the question editor's rich text field — type into the visible editor
  const editor = await page.$('[data-testid="workspace-question"] [contenteditable="true"]');
  assert.ok(editor, "the rich text editor is there");
  await editor.click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type("Which city do you call home?");
  await page.waitForTimeout(400);
  const def = await readDef();
  assert.match(def.questions.find((q) => q.id === "q_city").text, /Which city do you call home\?/);
  ok("typing in the workspace's question editor edits the survey — it is the Studio's editor");
}

/* ----------------------------------------------------------- focus mode */
{
  await (await mapRow("question:q_employment")).click();
  await page.waitForTimeout(200);
  const total = (await page.$$('[data-testid="map-row"]')).length;
  assert.equal((await page.$$(".am-row.dim")).length, 0, "nothing dimmed before focus");
  await page.click('[data-testid="focus-toggle"]');
  await page.waitForSelector('[data-testid="focus-bar"]');
  assert.match(await page.$eval('[data-testid="focus-bar"]', (e) => e.textContent), /FOCUSING ON\s*Q10/);
  ok("Focus shows 'FOCUSING ON Q10'");
  const dim = (await page.$$(".am-row.dim")).length;
  assert.ok(dim > total / 2 && dim < total, `${dim} of ${total} rows dimmed`);
  ok(`focus dims what is outside Q10's dependency neighbourhood (${dim} of ${total} rows)`);
  assert.equal(await page.$eval('[data-testid="map-row"][data-key="question:q_employment"]', (e) => e.classList.contains("dim")), false);
  assert.equal(await page.$eval('[data-testid="map-row"][data-key="displayRule:dr_show_work_page"]', (e) => e.classList.contains("dim")), false);
  ok("the selection and the rule that reads it stay bright");
  await page.click("main.center .ar-work-body", { position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press(`${mod}+Shift+f`);
  await page.waitForSelector('[data-testid="focus-bar"]', { state: "detached" });
  assert.equal((await page.$$(".am-row.dim")).length, 0);
  ok(`${mod}+Shift+F toggles focus off — the command registry`);
}

/* ----------------------------------------------------------- keyboard in the map */
{
  await (await mapRow("question:q_age")).click();
  await page.focus('[data-testid="map-list"]');
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(150);
  assert.equal(await page.$eval('[data-testid="inspector"] .ai-title', (e) => e.textContent), "Q4");
  ok("↓ in the map moves the selection to the next row (Q3 → Q4), and the inspector follows");
  // ← on a question goes to its parent block; ← again collapses it
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(100);
  const primaryKey = await page.$eval(".am-row.primary", (e) => e.dataset.key);
  assert.ok(primaryKey.startsWith("flowNode:"), `← from a question selects its block: ${primaryKey}`);
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(100);
  assert.equal(await page.$eval(`[data-testid="map-row"][data-key="${primaryKey}"]`, (e) => e.getAttribute("aria-expanded")), "false");
  ok("← on a block collapses it; → would expand it again");
}

/* ----------------------------------------------------------- resizing */
{
  const before = await page.$eval(".ar-map", (e) => e.getBoundingClientRect().width);
  const divider = await page.$('[data-testid="ar-divider-map"]');
  const box = await divider.boundingBox();
  await page.mouse.move(box.x + 3, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 200, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const after = await page.$eval(".ar-map", (e) => e.getBoundingClientRect().width);
  assert.ok(after > before + 80, `map grew ${before} → ${after}`);
  ok("dragging the divider resizes the map pane");
}

/* ----------------------------------------------------------- the selection is shared across modes */
{
  await page.click('[data-testid="map-expand-all"]');   // the keyboard check collapsed Q5's block
  await page.waitForTimeout(150);
  await (await mapRow("question:q_region")).click();
  await page.waitForTimeout(150);
  await switchMode(page, "grid");
  await page.waitForSelector('[data-testid="grid-view"]');
  const sel = await page.$$eval('[data-testid="grid-row"][aria-selected="true"]', (els) => els.map((e) => e.dataset.code));
  assert.deepEqual(sel, ["Q5"]);
  ok("switching to Grid, Q5 is the selected row — one selection across environments");
  await switchMode(page, "architect");
  await page.waitForSelector('[data-testid="architect-view"]');
  assert.equal(await page.$eval(".am-row.primary", (e) => e.dataset.key), "question:q_region");
  ok("and back in Architect it is the primary in the map");
  await switchMode(page, "studio");
  await page.waitForSelector(".block-badge");
  assert.equal(await page.$eval(".rightpanel", (e) => e.classList.contains("rp-hidden")), false);
  assert.match(await page.$eval(".rightpanel h2", (e) => e.textContent), /Q5/);
  ok("and in Studio the property panel shows Q5 — the outer panel returns when Architect leaves");
}

/* ----------------------------------------------------------- structural editing (round 2, §2–3) */
{
  await switchMode(page, "architect");
  await page.waitForSelector('[data-testid="architect-view"]');
  const before = await readDef();
  // a question into the selected page
  const firstPage = (function find(nodes) { for (const n of nodes) { if (n.type === "page") return n; if (n.children) { const r = find(n.children); if (r) return r; } } return null; })(before.flow);
  const pageRow = await mapRow(`flowNode:${firstPage.id}`);
  if (!pageRow) { await page.click('[data-testid="map-expand-all"]').catch(() => {}); }
  await (await mapRow(`flowNode:${firstPage.id}`)).click();
  await page.waitForSelector('[data-testid="workspace-page-questions"]');
  await page.click('[data-testid="ar-add-question"]');
  await page.waitForTimeout(400);
  const after = await readDef();
  assert.equal(after.questions.length, before.questions.length + 1);
  const added = after.questions.find((q) => !before.questions.some((b) => b.id === q.id));
  const pageAfter = (function find(nodes) { for (const n of nodes) { if (n.type === "page" && n.id === firstPage.id) return n; if (n.children) { const r = find(n.children); if (r) return r; } } return null; })(after.flow);
  assert.equal(pageAfter.questionIds[pageAfter.questionIds.length - 1], added.id, "…at the end of the selected page");
  ok(`+ Question with a page selected adds ${added.code} to that page, through the engine's addQuestion`);
  assert.equal(await page.$eval(".am-row.primary", (e) => e.dataset.key), `question:${added.id}`);
  await page.waitForSelector('[data-testid="workspace-question"]');
  ok("the new question is selected and its editor opens in the workspace (type, text, options, properties)");
  // it is the same question in Studio
  await switchMode(page, "studio");
  await page.waitForSelector(`[data-testid="qcard"][data-qid="${added.id}"]`);
  ok("Studio shows the question Architect created — one model");
  await switchMode(page, "architect");
  await page.waitForSelector('[data-testid="architect-view"]');
  // a block, and a flow element
  const b0 = (await readDef()).flow.length;
  await page.click('[data-testid="ar-add-block"]');
  await page.waitForTimeout(300);
  const d1 = await readDef();
  assert.equal(d1.flow.length, b0 + 1);
  ok("+ Block adds a block to the flow");
  await page.click('[data-testid="ar-add-element"]');
  await page.waitForSelector('[data-testid="ar-add-menu"]');
  await page.click('[data-testid="ar-add-randomizer"]');
  await page.waitForTimeout(300);
  const d2 = await readDef();
  assert.equal(d2.flow.filter((n) => n.type === "randomizer").length, d1.flow.filter((n) => n.type === "randomizer").length + 1);
  ok("+ Element → Randomizer inserts through the same command the palette runs");
  // remove the question we added
  await (await mapRow(`question:${added.id}`)).click();
  await page.click('[data-testid="ar-delete"]');
  await page.waitForSelector('[data-testid="delete-question-confirm"]');
  await page.click('[data-testid="delete-question-confirm"]');
  await page.waitForTimeout(400);
  const d3 = await readDef();
  assert.ok(!d3.questions.some((q) => q.id === added.id));
  ok("Delete removes the question (with the references dialog) — Studio no longer has it either");
}

/* ----------------------------------------------------------- the structure, made visible (UI upgrade §4–§8) */
{
  await page.click('[data-testid="map-expand-all"]').catch(() => {});
  // nothing selected: the overview draws the whole structure
  await page.keyboard.press("Escape");
  const sel = await page.$(".am-row.primary");
  if (sel) { await page.click('[data-testid="architect-view"] .ar-pane-title'); }
  await page.evaluate(() => document.querySelector('[data-testid="map-list"]')?.focus());
  await page.keyboard.press("Escape");
  const d0 = await readDef();
  await page.waitForSelector('[data-testid="architect-view"]');
  // the loop block in the Master Demo has three pages: the structure shows them, with the breaks between
  const loopBlock = (function find(ns) { for (const n of ns) { if (n.type === "block" && n.children.filter((c) => c.type === "page").length >= 3) return n; for (const k of ["children", "otherwise"]) if (n[k]) { const r = find(n[k]); if (r) return r; } if (n.branches) for (const b of n.branches) { const r = find(b.children); if (r) return r; } } return null; })(d0.flow);
  assert.ok(loopBlock, "a multi-page block in the demo");
  await (await mapRow(`flowNode:${loopBlock.id}`)).click();
  await page.waitForSelector(`[data-testid="structure-block"][data-key="flowNode:${loopBlock.id}"]`);
  const pages = await page.$$eval(`[data-testid="structure-block"][data-key="flowNode:${loopBlock.id}"] [data-testid="structure-page"]`, (els) => els.map((e) => e.dataset.page));
  const breaks = await page.$$(`[data-testid="structure-block"][data-key="flowNode:${loopBlock.id}"] [data-testid="structure-page-break"]`);
  assert.deepEqual(pages, ["1", "2", "3"]); assert.equal(breaks.length, 2);
  ok("a block with three pages is drawn as three pages with a PAGE BREAK between each — which questions share a page is obvious");
  const mapBreaks = await page.$$eval('[data-testid="map-row"][data-kind="pageBreak"]', (e) => e.length);
  assert.ok(mapBreaks >= 2, `${mapBreaks} page-break rows in the map`);
  ok("the survey map draws the same page breaks as rows");
  // add a break between two questions on one page, then remove it
  const p1 = loopBlock.children[0];
  const firstQ = p1.questionIds[0];
  await page.hover(`[data-testid="structure-gap"][data-after="${firstQ}"]`);
  await page.click(`[data-testid="structure-gap"][data-after="${firstQ}"] [data-testid="structure-break-add"]`);
  await page.waitForTimeout(300);
  const d1 = await readDef();
  const b1 = (function find(ns) { for (const n of ns) { if (n.id === loopBlock.id) return n; for (const k of ["children", "otherwise"]) if (n[k]) { const r = find(n[k]); if (r) return r; } if (n.branches) for (const b of n.branches) { const r = find(b.children); if (r) return r; } } return null; })(d1.flow);
  assert.equal(b1.children.filter((c) => c.type === "page").length, 4);
  assert.deepEqual(b1.children[0].questionIds, [firstQ]);
  ok("“+ page break here” between two questions splits the page — through the engine, same block, one more page");
  await page.waitForSelector('[data-testid="architect-view"]');
  await page.click(`[data-testid="structure-page-break"][data-after="${firstQ}"] [data-testid="structure-break-remove"]`);
  await page.waitForTimeout(300);
  const d2 = await readDef();
  const b2 = (function find(ns) { for (const n of ns) { if (n.id === loopBlock.id) return n; for (const k of ["children", "otherwise"]) if (n[k]) { const r = find(n[k]); if (r) return r; } if (n.branches) for (const b of n.branches) { const r = find(b.children); if (r) return r; } } return null; })(d2.flow);
  assert.deepEqual(b2.children.map((c) => c.questionIds ?? c.type), loopBlock.children.map((c) => c.questionIds ?? c.type));
  ok("the break's “remove” joins the pages back exactly");
  await page.waitForSelector('[data-testid="architect-view"]');
  // a question: where it sits, its logic as chips, a chip opens its section
  const q9 = d0.questions.find((q) => q.code === "Q9");
  await (await mapRow(`question:${q9.id}`)).click();
  await page.waitForSelector('[data-testid="workspace-place"]');
  const place = await page.$eval('[data-testid="workspace-place"]', (e) => e.textContent);
  /*
   * WHICH BLOCK is read from the survey, not written here. This was a fixed "Block 3"; in the demo survey as it is
   * built today Q9's block (Contact details) is the fourth, so the check failed on a correct screen. The engine's
   * own list of blocks, on the definition as it stands, says the number and the title the workspace must show —
   * so the check follows the demo survey when it changes and still catches a workspace that names the wrong block.
   */
  const blocksNow = listBlocks(d2.flow);
  const q9At = blocksNow.findIndex((b) => b.pages.some((pg) => pg.node.questionIds.includes(q9.id)));
  assert.ok(q9At >= 0, "Q9 is in a block");
  const q9Page = blocksNow[q9At].pages.find((pg) => pg.node.questionIds.includes(q9.id)).node;
  assert.ok(place.includes(`Block ${q9At + 1}`), `the workspace says “${place}”, the engine says Block ${q9At + 1}`);
  if (blocksNow[q9At].title) assert.ok(place.includes(blocksNow[q9At].title), `the block's title “${blocksNow[q9At].title}” is shown`);
  const nth = q9Page.questionIds.indexOf(q9.id) + 1, of = q9Page.questionIds.length;
  assert.ok(place.includes(`${nth} of ${of}`), `Q9 is question ${nth} of ${of} on its page: “${place}”`);
  assert.equal(/ends the block/.test(place), nth === of && blocksNow[q9At].pages.at(-1).node.id === q9Page.id, "“ends the block” is said exactly when Q9 is the last question of the block's last page");
  ok(`the workspace says where Q9 sits: ${place.replace(/\s+/g, " ").trim().slice(0, 70)}`);
  const chips = await page.$$eval('[data-testid="workspace-chips"] [data-testid="structure-chip"]', (e) => e.map((x) => x.dataset.chip));
  assert.ok(chips.includes("display") && chips.includes("validation"), chips.join(","));
  await page.click('[data-testid="workspace-chips"] [data-chip="display"]');
  await page.waitForTimeout(250);
  assert.equal(await page.$eval('.ar-inspector [data-testid="psec-display-logic"]', (e) => e.classList.contains("collapsed")), false);
  ok("Q9's logic is chips (display, validation…); the display chip opens Display logic in the inspector");
  // object tags
  const tags = await page.$$eval('[data-testid="map-tag"]', (e) => [...new Set(e.map((x) => x.dataset.tag))]);
  assert.ok(tags.includes("hidden") && tags.includes("screening"), tags.join(","));
  ok(`the map badges the special objects: ${tags.join(", ")}`);
  // the Add menu says where and what
  const q3 = d0.questions.find((q) => q.code === "Q3");
  await (await mapRow(`question:${q3.id}`)).click();
  await page.click('[data-testid="ar-add-element"]');
  await page.waitForSelector('[data-testid="ar-add-menu"]');
  assert.match(await page.$eval('[data-testid="ar-add-where"]', (e) => e.textContent), /after Q3/);
  const secs = await page.$$eval('.ar-add-sec', (e) => e.map((x) => x.textContent.split(" ")[0]));
  assert.deepEqual(secs.map((x) => x.replace(/[^A-Za-z]/g, "").slice(0, 9)), ["Structure", "Flow", "Data"]);
  ok("the Add menu is structured — WHERE (after Q3), then Structure · Flow · Data");
  await page.click('[data-testid="ar-add-page_break"]');
  await page.waitForTimeout(300);
  const d3 = await readDef();
  const aboutBlock = d3.flow.flatMap((n) => n.type === "section" ? n.children : [n]).find((n) => n.type === "block" && n.children.some((p) => p.questionIds?.includes(q3.id)));
  assert.ok(aboutBlock && aboutBlock.children[0].questionIds.at(-1) === q3.id, "the break is after Q3");
  ok("Add → Page break splits Q3's page after Q3");
  await page.waitForSelector('[data-testid="architect-view"]');
  await (await mapRow(`question:${q3.id}`)).click();
  await page.waitForSelector('[data-testid="workspace-break-remove"]');
  await page.click('[data-testid="workspace-break-remove"]');
  await page.waitForTimeout(300);
  await page.click('[data-testid="ar-add-element"]');
  await page.click('[data-testid="ar-add-hidden"]');
  await page.waitForTimeout(300);
  const d4 = await readDef();
  const h = d4.questions.find((x) => !d0.questions.some((y) => y.id === x.id) && x.type === "hidden");
  assert.ok(h, "a hidden variable was added");
  const pg = (function find(ns) { for (const n of ns) { if (n.type === "page" && n.questionIds.includes(h.id)) return n; for (const k of ["children", "otherwise"]) if (n[k]) { const r = find(n[k]); if (r) return r; } } return null; })(d4.flow);
  assert.equal(pg.questionIds[pg.questionIds.indexOf(q3.id) + 1], h.id, "right after Q3");
  ok("Add → Hidden variable places a hidden question right after the selection, tagged H in the map");
  await page.waitForSelector('[data-testid="architect-view"]');
  assert.ok(await page.$(`[data-testid="map-row"][data-key="question:${h.id}"] [data-testid="map-tag"][data-tag="hidden"]`));
}

assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("\n")}`);
ok("no uncaught errors or React warnings through any of it");

await browser.close();
console.log(`\nALL ARCHITECT MODE CHECKS PASSED (${passed})`);
