/**
 * THE TASK TYPES IN A SECOND LANGUAGE, AND IN STUDY DESIGN (December 2026) — browser suite.
 *
 *   1  A survey with a tree test, a journey map, a prototype test, a website task and a screen recording, with Hindi
 *      translations of their interface words: the respondent chooses Hindi and the buttons, the status lines, the
 *      names read by screen readers and the validation messages are in Hindi. A word nobody translated stays English.
 *   2  Study design builds a journey map and a website task from what is typed, with the analysis plan naming their
 *      analyses; the questions arrive in the survey.
 *
 * Needs Studio on :3000 and the respondent app on :3001.   node scripts/p3-language-test.mjs
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";
import { openPreview } from "./lib/preview.mjs";
import { openTab, switchMode } from "./lib/nav.mjs";
import { SurveyDefinition } from "../packages/schema/dist/index.js";
import { translatableElements } from "../packages/engine/dist/index.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let n = 0;
const ok = (m) => { n++; console.log(`  ok   ${m}`); };
const errors = [];
const shot = async (p, name) => { if (process.env.AX_SHOTS) await p.screenshot({ path: `${process.env.AX_SHOTS}/${name}.png`, fullPage: true }); };

/* ============================================================ 1 — Hindi */
console.log("\n1 — the task types in Hindi");
const HI = {
  tree_here: "मुझे यह यहाँ मिलेगा", tree_status_start: "अंदर देखने के लिए कोई आइटम खोलें।", tree_status_open: "खुला है: {place}", tree_required_or: "कृपया चुनें कि आप कहाँ देखेंगे, या “{giveUp}”।",
  journey_skip: "मैं इस चरण से नहीं गुज़रा", journey_status_start: "हर चरण को नकारात्मक से सकारात्मक तक अंक दें।", journey_status_n: "{total} में से {n} चरणों को अंक दिए गए।", journey_5_neg2: "बहुत नकारात्मक", journey_5_pos2: "बहुत सकारात्मक", journey_note_low: "यहाँ क्या गड़बड़ हुई?",
  journey_required_all: "कृपया बताएँ कि हर चरण कैसा लगा।", journey_how: "“{stage}” कैसा लगा?",
  proto_done: "मेरा काम हो गया", proto_status_start: "डिज़ाइन में वैसे ही क्लिक करें जैसे आप असली चीज़ पर करते।", proto_required_or: "कृपया डिज़ाइन में काम आज़माएँ — या “{giveUp}” चुनें।",
  site_open: "वेबसाइट खोलें", site_done: "मैंने काम पूरा कर लिया", site_open_first: "पहले वेबसाइट खोलें — उसके बाद “{done}” उपलब्ध होगा।", site_new_tab: "यह एक नए टैब में खुलती है ({host})। वहाँ काम करें, फिर इस टैब पर लौटें।", site_required_or: "कृपया काम आज़माएँ, फिर बताएँ कि आपने उसे पूरा किया या नहीं — या “{giveUp}” चुनें।",
  rec_choose_share: "चुनें कि क्या साझा करना है", rec_upload_screen: "स्क्रीन रिकॉर्डिंग अपलोड करें", rec_or: "या", rec_consent_screen: "अपनी स्क्रीन साझा करना शुरू करने के लिए ऊपर सहमति वाले बॉक्स पर निशान लगाएँ।",
};
const source = SurveyDefinition.parse({
  meta: { id: "p3lang", code: "P3LANG", title: "Tasks", version: "1.0" },
  questions: [
    { id: "t", code: "T", variableName: "T", type: "tree_test", variant: "experimental.tree_test", text: "Where would you send an item back?", required: true, settings: { tree: "Shop\n  Shoes\nHelp\n  Returns", treeTargets: ["2.1"] } },
    { id: "j", code: "J", variableName: "J", type: "journey_map", variant: "experimental.journey_map", text: "How did each stage feel?", required: true, settings: { journeyNotes: "low" }, rows: [{ code: "buy", label: "Buying" }, { code: "deliver", label: "Delivery" }], options: [{ code: "web", label: "Website" }] },
    { id: "p", code: "P", variableName: "P", type: "prototype_test", variant: "experimental.prototype_test", text: "Place an order", required: true, settings: { protoGoals: ["b"], screens: [{ code: "a", name: "Home", imageUrl: "https://cdn.test/a.png", links: [{ x: 10, y: 10, w: 30, h: 10, to: "b" }] }, { code: "b", name: "Done", imageUrl: "https://cdn.test/b.png", links: [] }] } },
    { id: "w", code: "W", variableName: "W", type: "site_task", variant: "experimental.site_task", text: "Find the delivery price", required: true, settings: { siteUrl: "https://shop.test/" } },
    { id: "r", code: "R", variableName: "R", type: "upload", variant: "media.screen_recording", text: "Show us", settings: { recordSource: "screen", consentText: "I agree to record my screen.", allowFileUpload: true, maxAnswerSeconds: 60 } },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["t", "j", "p", "w", "r"] }, { type: "end", id: "e1", status: "complete" }],
  localization: { sourceLanguage: "en", languages: [{ code: "hi", status: "live" }], translations: { hi: Object.fromEntries(Object.entries(HI).map(([k, text]) => [`ui:${k}`, { text, status: "approved" }])) } },
});
{
  /* what a translator is handed: the words of the five types in this survey, and nothing for a type it does not have */
  const keys = translatableElements(source).filter((e) => e.key.startsWith("ui:")).map((e) => e.key.slice(3));
  for (const k of Object.keys(HI)) assert.ok(keys.includes(k), `${k} is not offered for translation`);
  ok(`the translation list offers the ${keys.filter((k) => /^(tree|journey|proto|site|rec)_/.test(k)).length} interface words of the five task types in this survey`);
}
const browser = await chromium.launch();
{
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
  await ctx.route("https://cdn.test/**", (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#eef"/><rect x="40" y="30" width="120" height="30" fill="#36c"/></svg>' }));
  const pv = await openPreview(ctx, RUNTIME, { definition: source });
  pv.on("pageerror", (e) => errors.push(String(e)));
  await pv.waitForSelector('[data-qid="t"] [data-testid="rs-tree"]');
  /* English first: the source language */
  assert.match(await pv.textContent('[data-qid="t"] [data-testid="rs-tree-status"]'), /Open an item to look inside it\./);
  assert.match(await pv.textContent('[data-qid="p"] [data-testid="rs-proto-done"]'), /I’m done/);
  await pv.selectOption('[data-testid="rs-language"]', "hi");
  await pv.waitForFunction(() => /अंदर देखने के लिए/.test(document.querySelector('[data-qid="t"] [data-testid="rs-tree-status"]')?.textContent ?? ""));
  ok("in English the screens read as before; choosing Hindi changes the tree test's status line");

  const T = (sel) => pv.textContent(sel);
  await pv.click('[data-qid="t"] [data-testid="rs-tree-item"][data-id="2"]');
  assert.equal(await T('[data-qid="t"] [data-testid="rs-tree-here"]'), HI.tree_here);
  assert.equal((await T('[data-qid="t"] [data-testid="rs-tree-status"]')).trim(), "खुला है: Help", "the place keeps the researcher's own wording inside the translated sentence");
  assert.equal((await T('[data-qid="j"] [data-testid="rs-journey-status"]')).trim(), HI.journey_status_start);
  assert.match(await T('[data-qid="j"] [data-testid="rs-journey-stage"][data-code="buy"]'), /मैं इस चरण से नहीं गुज़रा/);
  assert.equal(await pv.getAttribute('[data-qid="j"] [data-code="buy"] [data-testid="rs-journey-score"][data-score="-2"]', "aria-label"), "बहुत नकारात्मक");
  assert.equal(await pv.getAttribute('[data-qid="j"] [data-code="buy"] [role="radiogroup"]', "aria-label"), "“Buying” कैसा लगा?");
  assert.equal(await pv.getAttribute('[data-qid="j"] [data-code="buy"] [data-testid="rs-journey-score"][data-score="-1"]', "aria-label"), "Somewhat negative", "a word nobody translated stays English");
  await pv.click('[data-qid="j"] [data-code="buy"] [data-testid="rs-journey-score"][data-score="-2"]');
  await pv.waitForSelector('[data-qid="j"] [data-code="buy"] [data-testid="rs-journey-note"]');
  assert.match(await T('[data-qid="j"] [data-code="buy"] .rs-journey-note'), /यहाँ क्या गड़बड़ हुई\?/);
  assert.equal((await T('[data-qid="j"] [data-testid="rs-journey-status"]')).trim(), "2 में से 1 चरणों को अंक दिए गए।");
  assert.equal(await T('[data-qid="p"] [data-testid="rs-proto-done"]'), HI.proto_done);
  assert.equal((await T('[data-qid="p"] [data-testid="rs-proto-status"]')).trim(), HI.proto_status_start);
  assert.match(await T('[data-qid="w"] [data-testid="rs-site-open"]'), /वेबसाइट खोलें/);
  assert.equal(await T('[data-qid="w"] [data-testid="rs-site-done"]'), HI.site_done);
  assert.equal((await T('[data-qid="w"] [data-testid="rs-site-why"]')).trim(), "पहले वेबसाइट खोलें — उसके बाद “मैंने काम पूरा कर लिया” उपलब्ध होगा।");
  assert.match(await T('[data-qid="w"] .rs-site'), /यह एक नए टैब में खुलती है \(shop\.test\)/);
  assert.match(await T('[data-qid="r"] [data-testid="vrec-camera"]'), /चुनें कि क्या साझा करना है/);
  assert.equal(await T('[data-qid="r"] [data-testid="vrec-upload"]'), HI.rec_upload_screen);
  assert.match(await T('[data-qid="r"] [data-testid="vrec"]'), /अपनी स्क्रीन साझा करना शुरू करने के लिए/);
  await shot(pv, "p3-hindi");
  ok("buttons, status lines, notes and the names screen readers announce are in Hindi across the five types; an untranslated score name stays English; the researcher's own labels sit inside the translated sentences");

  await pv.click(".rs-nav .rs-btn:not(.secondary)");
  await pv.waitForTimeout(300);
  assert.match(await T('[data-qid="t"]'), /कृपया चुनें कि आप कहाँ देखेंगे, या “I can't find it”।/);
  assert.match(await T('[data-qid="p"]'), /कृपया डिज़ाइन में काम आज़माएँ — या “I can't do this” चुनें।/);
  assert.match(await T('[data-qid="w"]'), /कृपया काम आज़माएँ, फिर बताएँ कि आपने उसे पूरा किया या नहीं — या “I couldn't do it” चुनें।/);
  assert.match(await T('[data-qid="j"]'), /Please say how “Delivery” felt\./, "a validation sentence nobody translated stays English");
  await shot(pv, "p3-hindi-errors");
  ok("pressing Next shows the validation messages of the tree test, the prototype test and the website task in Hindi; an untranslated one stays English");
  await ctx.close();
}

/* ============================================================ 2 — Study design */
console.log("\n2 — Study design builds a journey map and a website task");
{
  const p = await (await browser.newContext({ viewport: { width: 1500, height: 1200 } })).newPage();
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("dialog", (d) => d.accept());
  await p.goto(`${STUDIO}/sandbox?mode=studio`, { waitUntil: "load" });
  await p.waitForSelector(".block-badge", { timeout: 60000 });
  await switchMode(p, "studio").catch(() => {});
  await openTab(p, "Study design");
  await p.waitForSelector('[data-testid="sd-objective"]', { timeout: 15000 });
  await p.fill('[data-testid="sd-objective"]', "Map the customer journey of an online order and find the pain points at each touchpoint");
  await p.click('[data-testid="sd-recommend"]');
  await p.waitForSelector('[data-testid="sd-rec"]');
  assert.match(await p.textContent('[data-testid="sd-rec"]'), /Journey map/);
  ok("an objective about a customer journey and its pain points is answered with the Journey map method");

  const build = async (method, inputs) => {
    await p.click(`[data-testid="sd-method"] [data-testid="method-${method}"]`);
    for (const [k, v] of Object.entries(inputs)) await p.fill(`[data-testid="sd-in-${k}"]`, v);
    await p.click('[data-testid="sd-preview"]');
    await p.waitForSelector('[data-testid="sd-result"]', { timeout: 30000 });
    const text = await p.textContent('[data-testid="sd-result"]');
    assert.equal(await p.getAttribute('[data-testid="sd-result"]', "data-ok"), "1", text);
    return text;
  };
  let res = await build("journey_map", { items: "Finding it\nPaying\nDelivery\nUsing it", product: "your last online order", brands: "Website\nApp" });
  if (process.env.AX_SHOTS) await p.screenshot({ path: `${process.env.AX_SHOTS}/p3-sd-journey.png`, fullPage: true });
  assert.match(res, /journey map/i);
  const planLine = res.replace(/\s+/g, " ").match(/Analysis plan[^]*?(?=Simulation|$)/)?.[0].trim() ?? "";
  assert.match(planLine, /journey_map/, `the analysis plan names the journey map analysis: ${planLine || res.replace(/\s+/g, " ").slice(0, 400)}`);
  await p.click('[data-testid="sd-add"]');
  await p.waitForSelector('[data-testid="sd-added"]');
  ok(`Journey map: built and checked from four stages and two touchpoints, then added — “${planLine.slice(0, 200)}”`);

  res = await build("website_task", { organisation: "https://www.example.org/", product: "find out how much delivery costs" });
  assert.match(res, /website task/i);
  await p.click('[data-testid="sd-add"]');
  await p.waitForSelector('[data-testid="sd-added"]');
  ok("Website task: built and checked from an address and a task, then added");

  await openTab(p, "JSON");
  await p.waitForSelector("textarea.code");
  const def = JSON.parse(await p.$eval("textarea.code", (e) => e.value));
  const J = def.questions.find((q) => q.type === "journey_map"), W = def.questions.find((q) => q.type === "site_task");
  assert.ok(J && W, "the questions are in the survey");
  assert.deepEqual(J.rows.map((r) => r.label), ["Finding it", "Paying", "Delivery", "Using it"]);
  assert.deepEqual(J.options.map((o) => o.label), ["Website", "App"]);
  assert.equal(J.text, "Thinking about your last online order, how did each stage feel?");
  assert.equal(W.settings.siteUrl, "https://www.example.org/"); assert.equal(W.settings.siteAskUrl, true);
  const methods = (def.research?.analysisPlan?.tests ?? []).map((t) => t.method);
  ok(`the survey holds the journey map with its four stages and the website task with its address${methods.length ? `; the stored analysis plan's methods: ${[...new Set(methods)].join(", ")}` : ""}`);
  await p.context().close();
}
await browser.close();
assert.deepEqual(errors, [], errors.join(" | "));
ok("no page errors");
console.log(`\np3-language-test: ${n} passed`);
