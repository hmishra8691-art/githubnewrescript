/**
 * RESULTS FOR THE INTERACTIVE QUESTION TYPES, in the browser (December 2026 audit, P0).
 *
 * Image Hotspot, Video Hotspot / Annotation and a card sort are each run through the real analysis builder and
 * read off the result page: the click map drawn on the image with its areas, the reaction timeline, the
 * similarity matrix and the dendrogram. The numbers are the hand-counted ones the unit suite asserts
 * (packages/analytics/src/analyses/interaction.test.ts) — here the point is that a researcher can reach them.
 *
 * Needs the Studio on :3000.   node scripts/interactive-results-test.mjs
 */
import { chromium } from "./lib/playwright.mjs";
import assert from "node:assert/strict";
import { SurveyDefinition } from "../packages/schema/dist/index.js";
import { makeFakeAnalytics } from "./lib/fakeAnalytics.mjs";
import { passageTokens } from "../packages/engine/dist/index.js";
import { axTab } from "./lib/axNav.mjs";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const SURVEY = "22222222-2222-4222-8222-222222222222";
let n = 0;
const ok = (m) => { n++; console.log(`  ok   ${m}`); };

/* a tiny picture served to the page, so the click map has a real image with real proportions (2:1) to draw on */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mNkYPhfz8DAwAAABQABAGmYpAAAAABJRU5ErkJggg==", "base64");
const IMG = `${STUDIO}/__test/ad.png`;

const PASSAGE = "Our new oat bar is baked fresh every morning. It has 40% less sugar! Would you try it?";
const def = SurveyDefinition.parse({
  meta: { id: "s", code: "INT", title: "Interactive study", version: "1.0" },
  questions: [
    { id: "g", code: "G", variableName: "G", type: "single_select", text: "Gender", options: [{ code: 1, label: "Men" }, { code: 2, label: "Women" }] },
    { id: "h", code: "H", variableName: "H", type: "hotspot", variant: "hotspot.click", text: "Click what you notice first",
      settings: { imageUrl: IMG, maxSelections: 3, clickTarget: "cta", areas: [{ code: "header", label: "Header", x: 0, y: 0, w: 100, h: 20 }, { code: "logo", label: "Logo", x: 5, y: 5, w: 10, h: 10 }, { code: "cta", label: "Buy button", x: 60, y: 70, w: 30, h: 15 }] } },
    { id: "v", code: "V", variableName: "V", type: "media_timeline", variant: "media.video_timeline", text: "React to the ad", options: [{ code: "like", label: "Like" }, { code: "dislike", label: "Dislike" }] },
    { id: "c", code: "C", variableName: "C", type: "matrix_single", variant: "card.sortable", text: "Sort the foods",
      rows: [{ code: "a", label: "Apples" }, { code: "b", label: "Bananas" }, { code: "k", label: "Kale" }, { code: "s", label: "Spinach" }], options: [{ code: 1, label: "Fruit" }, { code: 2, label: "Vegetables" }] },
    { id: "a", code: "A", variableName: "A", type: "annotation", variant: "hotspot.draw", text: "Mark what you notice", settings: { imageUrl: IMG, areas: [{ code: "cta", label: "Buy button", x: 60, y: 70, w: 30, h: 15 }] } },
    { id: "t", code: "T", variableName: "T", type: "text_highlight", variant: "text.highlighter", text: "Mark what stands out", settings: { passage: PASSAGE },
      options: [{ code: "like", label: "Like", meta: { valence: 1 } }, { code: "dislike", label: "Dislike", meta: { valence: -1 } }] },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["g", "h", "v", "c", "t", "a"] }, { type: "end", id: "e1", status: "complete" }],
});
const row = (i, answers) => ({ id: `r${i}`, session_id: `s${i}`, respondent_code: `R${i}`, status: "complete", is_test: false, started_at: "2026-12-01T10:00:00Z", completed_at: "2026-12-01T10:05:00Z", answers, calculated: {}, embedded: {}, flags: [] });
const rows = [
  row(1, { g: 1, h: [{ x: 10, y: 10 }], v: [{ t: 2, code: "like" }, { t: 3, code: "like" }], c: { a: 1, b: 1, k: 2, s: 2 } }),
  row(2, { g: 1, h: [{ x: 10, y: 10 }, { x: 70, y: 75 }], v: [{ t: 2, code: "like" }], c: { a: 1, b: 1, k: 2, s: 2 } }),
  row(3, { g: 1, h: [{ x: 50, y: 10 }], v: [{ t: 12, code: "dislike" }], c: { a: 1, b: 1, k: 2, s: 2 } }),
  row(4, { g: 1, h: [{ x: 50, y: 50 }], v: [], c: { a: 1, b: 2, k: 2, s: 2 } }),
  row(5, { g: 1, h: [{ x: 70, y: 75 }, { x: 72, y: 76 }, { x: 10, y: 10 }], v: [{ t: 2, code: "like" }, { t: 13, code: "dislike" }], c: { a: 1, b: 1, k: 1, s: 2 } }),
  row(6, { g: 2, h: [{ x: 70, y: 75 }], v: [{ t: 12, code: "dislike" }], c: { a: 1, b: 1, k: 2, s: 2 } }),
  row(7, { g: 2, h: [{ x: 70, y: 75 }], v: [], c: { a: 1, b: 1, k: 2, s: 2 } }),
  row(8, { g: 2, h: [{ x: 65, y: 72 }], v: [{ t: 2, code: "like" }], c: { a: 1, b: 1, k: 2 } }),
  row(9, { g: 2, h: [{ x: 61, y: 71 }], v: [{ t: 2, code: "like" }], c: { a: 2, b: 1, k: 2, s: 2 } }),
  row(10, { g: 2, v: [{ t: 3, code: "like" }] }),
];

/* the highlighter answers of the unit suite (highlight.test.ts): eight against the current text, two of them "nothing stands out" */
{
  const hh = passageTokens(def.questions.find((q) => q.id === "t")).hash;
  const L = (s, e, note) => ({ s, e, tag: "like", ...(note ? { note } : {}) }), X = (s, e, note) => ({ s, e, tag: "dislike", ...(note ? { note } : {}) });
  const marks = [[L(5, 6, "sounds real"), X(11, 13)], [L(5, 8)], [L(6, 6), L(12, 13)], [X(11, 13, "what does 40% of nothing mean")], [L(2, 3)], [L(12, 13), X(14, 17)], null, null];
  marks.forEach((m, i) => { rows[i].answers.t = m ? { h: hh, marks: m } : { h: hh, marks: [], none: true }; });
}
rows[0].answers.a = { pins: [{ x: 70, y: 75, comment: "too small" }, { x: 20, y: 30 }], strokes: [[{ x: 62, y: 72 }, { x: 80, y: 80 }, { x: 85, y: 82 }]] };
rows[1].answers.a = { pins: [{ x: 72, y: 76, comment: "hard to see" }], strokes: [] };
const fake = makeFakeAnalytics({ def, rows, survey: SURVEY });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
await ctx.addCookies([{ name: "rescript_session", value: "fake", url: STUDIO }]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await fake.attach(page);
await page.route("**/__test/ad.png", (r) => r.fulfill({ status: 200, contentType: "image/png", body: PNG }));
const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim());
const shot = async (name) => { if (process.env.AX_SHOTS) await page.screenshot({ path: `${process.env.AX_SHOTS}/${name}.png` }); };

await page.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="ax-workspace"]');

const run = async (kind, name, variable) => {
  await axTab(page, "home"); await page.click('[data-testid="ax-quick-analysis"]');
  await page.waitForSelector('[data-testid="ax-builder"]');
  await page.click(`[data-testid="ax-kind-${kind}"]`); await page.fill('[data-testid="ax-name"]', name);
  await page.click('[data-testid="ax-step-1"]');
  await page.click(`.ax-var:has-text("${variable}") input`);
  await page.click('[data-testid="ax-run"]'); await page.waitForSelector('[data-testid="ax-result"]');
};

console.log("\nCLICK MAP — Image Hotspot");
await page.click('[data-testid="ax-quick-analysis"]');
await page.waitForSelector('[data-testid="ax-builder"]');
for (const k of ["click_map", "reaction_timeline", "card_sort", "text_highlight"]) assert.ok(await page.$(`[data-testid="ax-kind-${k}"]`), `${k} is not offered in the builder`);
ok("the builder offers Click map, Reaction timeline, Card sort and Highlighted text");
await run("click_map", "Ad clicks", "H · ");
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="click_map"]');
ok("the result opens on the click map, not a bar chart");
await page.waitForSelector('[data-testid="click-map"] image');
assert.equal((await page.$$('[data-testid="click-point"]')).length, 12, "twelve clicks drawn");
assert.equal(await page.$$eval('[data-testid="click-point"]', (els) => els.filter((e) => e.getAttribute("stroke") !== "none").length), 9, "nine first clicks ringed");
assert.ok((await page.$$('[data-testid="click-cell"]')).length >= 4, "the density layer is drawn");
for (const a of ["header", "logo", "cta"]) assert.ok(await page.$(`[data-testid="click-area-${a}"]`), `area ${a} is outlined`);
assert.match(await text('[data-testid="click-area-cta"]'), /Buy button 66\.7%/);
assert.match(await text('[data-testid="click-map"]'), /12 clicks from 9 respondents/);
/* the picture is 2:1 — once it loads, the frame takes its proportions, so a click at 70%, 75% sits over the same spot of the image */
await page.waitForFunction(() => { const im = document.querySelector('[data-testid="click-map"] image'); return im && Math.abs(Number(im.getAttribute("width")) / Number(im.getAttribute("height")) - 2) < 0.02; });
const geo = await page.evaluate(() => {
  const im = document.querySelector('[data-testid="click-map"] image');
  const x0 = Number(im.getAttribute("x")), y0 = Number(im.getAttribute("y")), w = Number(im.getAttribute("width")), h = Number(im.getAttribute("height"));
  const cta = document.querySelector('[data-testid="click-area-cta"] rect');
  const inside = [...document.querySelectorAll('[data-testid="click-point"]')].filter((p) => { const x = Number(p.getAttribute("cx")), y = Number(p.getAttribute("cy")); const ax = Number(cta.getAttribute("x")), ay = Number(cta.getAttribute("y")); return x >= ax && x <= ax + Number(cta.getAttribute("width")) && y >= ay && y <= ay + Number(cta.getAttribute("height")); }).length;
  return { ctaLeft: (Number(cta.getAttribute("x")) - x0) / w, ctaTop: (Number(cta.getAttribute("y")) - y0) / h, inside };
});
assert.ok(Math.abs(geo.ctaLeft - 0.6) < 0.005 && Math.abs(geo.ctaTop - 0.7) < 0.005, `the Buy button area is drawn at ${JSON.stringify(geo)}, not at 60%, 70% of the image`);
assert.equal(geo.inside, 7, "seven of the drawn clicks fall inside the drawn Buy button area — the count in the table");
ok("the image keeps its 2:1 shape; 12 clicks, 9 first clicks ringed, three areas outlined in the right place with their share");
const tab = async (label) => { await page.click(`[data-testid="ax-result"] .ax-tab:has-text("${label}")`); await page.waitForTimeout(150); };
assert.equal((await text('[data-testid="ax-result"]')).match(/read with caution/g)?.length, 1, "the low-base caution is shown once");
await tab("Tables");
const tbl = await text('[data-testid="ax-result"]');
assert.match(tbl, /Clicks by area of interest/);
assert.match(tbl, /Buy button.*66\.7/);
assert.match(tbl, /Outside every area/);
assert.match(tbl, /First-click test/);
assert.match(tbl, /First click on “Buy button”/);
ok("the table by area is on the Tables tab, and the low-base caution appears once");
await tab("Chart");
await shot("click-map");
await page.click('[data-testid="ax-chart-bar_horizontal"]');
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="bar_horizontal"]');
ok("the same result can be read as bars by area");
await page.click('[data-testid="ax-save"]'); await page.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")');
ok("the click map saves like any analysis");

console.log("\nCROSSTAB — the area variables are ordinary variables");
await axTab(page, "home"); await page.click('[data-testid="ax-quick-crosstab"]');
await page.waitForSelector('[data-testid="ax-builder"]');
await page.fill('[data-testid="ax-name"]', "Buy button by gender");
await page.click('[data-testid="ax-step-1"]');
await page.click('.ax-var:has-text("H_A_cta") input');
await page.click('.ax-var:has-text("G · Categorical") input');
await page.click('[data-testid="ax-run"]'); await page.waitForSelector('[data-testid="ax-result"]');
const xt = await text('[data-testid="ax-result"]');
assert.match(xt, /Men/); assert.match(xt, /Women/); assert.match(xt, /Clicked/);
ok("“clicked the Buy button” crosses with gender in the ordinary crosstab");
await page.click('[data-testid="ax-save"]'); await page.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")');

console.log("\nREACTION TIMELINE — Video Hotspot / Annotation");
await run("reaction_timeline", "Ad reactions", "V · ");
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="line"]');
await tab("Tables");
const rt = await text('[data-testid="ax-result"]');
assert.match(rt, /Peak moment per reaction/);
assert.match(rt, /Like/); assert.match(rt, /Dislike/);
assert.match(rt, /Reactions over time/);
assert.match(rt, /length is taken as 0:13/);
ok("the timeline opens as a line per reaction, with the peak moments, and says how the video's length was taken");
await tab("Chart");
await shot("reaction-timeline");
await page.click('[data-testid="ax-save"]'); await page.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")');

console.log("\nCARD SORT");
await run("card_sort", "Food sort", "C · ");
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="dendrogram"]');
const dg = await text('[data-testid="ax-chart"] svg');
for (const c of ["Apples", "Bananas", "Kale", "Spinach"]) assert.match(dg, new RegExp(c), `the dendrogram does not name ${c}`);
ok("the sort opens on the dendrogram, with its cards named");
await shot("card-sort-dendrogram");
await tab("Tables");
const cs = await text('[data-testid="ax-result"]');
assert.match(cs, /Similarity matrix/);
assert.match(cs, /Suggested grouping \(2 groups\)/);
assert.match(cs, /Apples, Bananas/); assert.match(cs, /Kale, Spinach/);
ok("the tables give cards by pile, the similarity matrix and a grouping that separates fruit from vegetables");
await tab("Chart");
await page.click('[data-testid="ax-chart-heatmap"]');
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="heatmap"]');
assert.match(await text('[data-testid="ax-chart"] svg'), /Kale22%22%100%88%/);
ok("the similarity matrix is one click away as a heat map");
await shot("card-sort-matrix");
await page.click('[data-testid="ax-chart-bar_stacked_100"]');
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="bar_stacked_100"]');
ok("and the cards-by-pile view is a stacked bar");

await page.click('[data-testid="ax-save"]'); await page.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")');

console.log("\nHIGHLIGHTED TEXT — Text Highlighter");
await run("text_highlight", "Concept text", "T · ");
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="text_map"]');
await page.waitForSelector('[data-testid="text-map"]');
const drawn = await page.$$eval('[data-testid="text-map-word"]', (els) => els.map((e) => ({ t: e.querySelector("text").textContent, pct: Number(e.getAttribute("data-pct")), fill: e.querySelector("rect")?.getAttribute("fill") ?? null })));
assert.equal(drawn.length, 18, "every word of the passage is drawn");
assert.equal(drawn.map((d) => d.t).join(" "), "Our new oat bar is baked fresh every morning It has 40 less sugar Would you try it");
const at = (w) => drawn.find((d) => d.t === w);
assert.equal(at("fresh").pct, 37.5); assert.equal(at("sugar").pct, 50); assert.equal(at("Our").pct, 0);
assert.equal(at("Our").fill, null, "a word nobody marked is shaded");
assert.match(at("fresh").fill, /^rgba\(22,163,74/, "“fresh”, liked only, is not green");
assert.match(at("try").fill, /^rgba\(220,38,38/, "“try”, disliked only, is not red");
assert.match(at("sugar").fill, /^rgba\(107,114,128/, "“sugar”, liked and disliked equally, is not grey");
assert.match(await text('[data-testid="text-map-legend"]'), /n = 8 · most marked word 50%/);
ok("the result opens on the passage itself: 18 words, liked words green, disliked red, contested grey, unmarked plain");
await shot("text-map");
await tab("Tables");
const ht = await text('[data-testid="ax-result"]');
assert.match(ht, /Highlights by sentence/);
assert.match(ht, /Net \(liked − disliked\)/);
assert.match(ht, /Most highlighted words/);
assert.match(ht, /what does 40% of nothing mean/);
assert.match(ht, /Comments on highlights/);
ok("the tables give sentences with net, the most highlighted words, and the comments with the words they are about");
await tab("Chart");
await page.click('[data-testid="ax-chart-bar_horizontal"]');
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="bar_horizontal"]');
ok("the same result reads as bars by sentence");

await page.click('[data-testid="ax-save"]'); await page.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")');

console.log("\nIMAGE MARKS — Draw-on-Image");
await run("image_marks", "Ad marks", "A · ");
await page.waitForSelector('[data-testid="ax-chart"][data-chart-type="click_map"]');
await page.waitForSelector('[data-testid="click-map"]');
assert.equal((await page.$$('[data-testid="click-point"]')).length, 3, "three pins drawn");
assert.equal((await page.$$('[data-testid="click-stroke"]')).length, 1, "one stroke drawn");
assert.match(await text('[data-testid="click-map"]'), /3 pins and 1 stroke from 2 respondents/);
assert.match(await text('[data-testid="click-area-cta"]'), /Buy button 100%/);
await tab("Tables");
const mt = await text('[data-testid="ax-result"]');
assert.match(mt, /Marks by area of interest/); assert.match(mt, /too small/); assert.match(mt, /hard to see/);
ok("the marks are drawn on the image — pins and the stroke — with the comments listed by area");
await tab("Chart");
await shot("image-marks");

assert.deepEqual(errors, [], "the page raised errors");
ok("no page errors");
await browser.close();
console.log(`\n${n} checks passed`);
