/**
 * THE AUDIT'S P2 LIST, in the browser (December 2026).
 *
 *   Tree test      a menu tree set up in the Studio, walked by a respondent with mouse and keyboard, analysed
 *   Dial rating    a 0–100 dial moved while a real video plays; the trace recorded, then analysed
 *   Q-sort         piles with a fixed capacity that must be filled exactly
 *   MANOVA         run from the analysis builder
 *
 * Needs Studio on :3000 and the respondent app on :3001.   node scripts/p2-interactive-test.mjs
 * The dial section needs ffmpeg to make its six-second test clip; without it that section says NOT RUN.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHarness, assert } from "./lib/variantHarness.mjs";
import { openPreview } from "./lib/preview.mjs";
import { makeFakeAnalytics } from "./lib/fakeAnalytics.mjs";
import { axTab } from "./lib/axNav.mjs";
import { chromium } from "./lib/playwright.mjs";
import { flattenVariables, createResponseState, parseTree } from "../packages/engine/dist/index.js";
import { SurveyDefinition } from "../packages/schema/dist/index.js";

const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const SURVEY = "22222222-2222-4222-8222-222222222222";
const h = await openHarness();
const { page } = h;
let n = 0;
const notRun = [];
const ok = (m) => { n++; console.log(`  ok   ${m}`); };
const errors = [];
const shot = async (p, name) => { if (process.env.AX_SHOTS) await p.screenshot({ path: `${process.env.AX_SHOTS}/${name}.png` }); };

/* ============================================================ tree test */
console.log("\nTREE TEST — set up in the Studio");
const tq = await h.createFromPicker("experimental", "experimental.tree_test");
assert.equal(tq.type, "tree_test");
assert.ok(parseTree(tq.settings.tree).nodes.length >= 5, "a new tree test arrives with a tree");
ok("the library offers Tree Test under Experimental / Behavioral, and a new one arrives with a tree and a task");

const TREE = "Shop\n  Clothing\n  Shoes\nHelp\n  Returns\n  Contact us\nAbout";
await h.goTab("Questions");
await page.click(`[data-qid="${tq.id}"]`);
await page.waitForSelector('[data-testid="tree-settings"]');
/* the tree can be built row by row (p012-complete-test.mjs) or typed as text, as here */
await page.click('[data-testid="tree-mode-text"]');
await page.fill('[data-testid="tree-text"]', TREE);
await page.waitForTimeout(200);
assert.match(await page.textContent('[data-testid="tree-stats"]'), /7 items, 3 at the top level/);
await page.click('[data-testid="tree-mode-build"]');
/* typing a new tree drops ticks whose labels are gone; tick Returns */
if (await page.isChecked('[data-testid="tree-target-2.2"]')) await page.click('[data-testid="tree-target-2.2"]');
if (!(await page.isChecked('[data-testid="tree-target-2.1"]'))) await page.click('[data-testid="tree-target-2.1"]');
await page.fill('[data-testid="tree-text"]', TREE);
await page.waitForTimeout(200);
assert.match(await page.textContent('[data-testid="tree-stats"]'), /7 items, 3 at the top level/);
/* the default target (2.2) is "Contact us" in this tree: untick it, tick Returns */
if (await page.isChecked('[data-testid="tree-target-2.2"]')) await page.click('[data-testid="tree-target-2.2"]');
await page.click('[data-testid="tree-target-2.1"]');
await page.waitForTimeout(200);
let def = await h.readDef();
let T = def.questions.find((x) => x.id === tq.id);
assert.equal(T.settings.tree, TREE);
assert.deepEqual(T.settings.treeTargets, ["2.1"]);
ok("the tree is typed as indented lines; the Studio counts its items and stores the ticked destination");

await h.setQuestion(tq.id, (x) => { x.settings.treeTargets = ["2.1", "9.9"]; });
await h.goTab("Questions");
await page.click(`[data-qid="${tq.id}"]`);
await page.waitForSelector('[data-testid="tree-problems"]');
assert.match(await page.textContent('[data-testid="tree-problems"]'), /1 marked destination\(s\) are no longer in the tree/);
await h.setQuestion(tq.id, (x) => { x.settings.treeTargets = ["2.1"]; x.required = true; x.text = "Where would you look to send an item back?"; });
ok("a destination that is no longer in the tree is named as a problem");

console.log("\nTREE TEST — the respondent");
const Q = `[data-qid="${tq.id}"]`;
const item = (id) => `${Q} [data-testid="rs-tree-item"][data-id="${id}"]`;
let pv = await h.preview([tq.id]);
pv.on("pageerror", (e) => errors.push(String(e)));
await pv.waitForSelector(`${Q} [data-testid="rs-tree"]`);
assert.equal(await pv.$(item("1.1")), null, "the second level is closed to begin with");
assert.equal((await pv.$$(`${Q} [data-testid="rs-tree-item"]`)).length, 3);
await h.next(pv);
assert.match(await pv.textContent(Q), /choose where you would look, or “I can't find it”/);
ok("only the top level shows at first; Next without an answer asks for a place or the give-up choice");

await pv.waitForTimeout(1100);
await pv.click(item("1"));
assert.ok(await pv.$(item("1.1")), "opening Shop shows what is under it");
await pv.click(item("2"));
assert.equal(await pv.$(item("1.1")), null, "opening Help closes Shop");
await pv.click(item("2.1"));
await pv.click(`${Q} [data-testid="rs-tree-here"]`);
await pv.waitForTimeout(150);
let a = await h.answerOf(pv, tq.id);
assert.deepEqual(a.path, ["1", "2", "2.1"]); assert.equal(a.chosen, "2.1");
assert.ok(a.t >= 1 && a.t < 60, `the time taken is ${a.t}s`);
assert.match(await pv.textContent(`${Q} [data-testid="rs-tree-status"]`), /Your answer: Help > Returns/);
await shot(pv, "p2-tree-answered");
ok(`a detour through Shop, then Help > Returns: every item opened is recorded in order, with the time (${a.t}s)`);

{
  const d = SurveyDefinition.parse(await h.readDef());
  const state = createResponseState(d, { sessionId: "s-1234567890abcdef" }); state.answers[tq.id] = a;
  const row = flattenVariables(d, state);
  const v = d.questions.find((x) => x.id === tq.id).variableName;
  assert.equal(row[`${v}_OUTCOME`], "indirect_success"); assert.equal(row[`${v}_SUCCESS`], 1); assert.equal(row[`${v}_DIRECT`], 0);
  assert.equal(row[`${v}_FIRST`], "Shop"); assert.equal(row[`${v}_FIRST_OK`], 0); assert.equal(row[`${v}_CHOSEN`], "Help > Returns");
}
ok("that answer reaches the data file as an indirect success whose first click was the wrong branch");

await pv.click(item("3"));
await pv.waitForTimeout(150);
assert.equal(await h.answerOf(pv, tq.id), undefined, "looking further withdraws the answer");
await pv.click(`${Q} [data-testid="rs-tree-giveup"]`);
await pv.waitForTimeout(150);
a = await h.answerOf(pv, tq.id);
assert.equal(a.gaveUp, true); assert.equal(a.chosen, null); assert.deepEqual(a.path, ["1", "2", "2.1", "3"]);
ok("opening another item withdraws the answer; giving up is recorded as giving up, with the path so far");

/* keyboard only: Tab to an item, Enter opens it, Enter on "I'd find it here" answers */
await pv.focus(item("2"));
await pv.keyboard.press("Enter");
await pv.focus(item("2.1"));
await pv.keyboard.press("Enter");
await pv.focus(`${Q} [data-testid="rs-tree-here"]`);
await pv.keyboard.press("Enter");
await pv.waitForTimeout(150);
a = await h.answerOf(pv, tq.id);
assert.equal(a.chosen, "2.1");
assert.equal(await pv.getAttribute(`${Q} li:has(> [data-id="2"])`, "aria-expanded"), "true");
ok("the whole task can be done from the keyboard, and the open branch is announced as expanded");
await pv.close();

{
  const phone = await h.browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const d = await h.readDef();
  d.flow = [{ type: "page", id: "p1", questionIds: [tq.id] }, { type: "end", id: "e1", status: "complete" }];
  pv = await openPreview(phone, RUNTIME, { definition: d });
  pv.on("pageerror", (e) => errors.push(String(e)));
  await pv.waitForSelector(`${Q} [data-testid="rs-tree"]`);
  await pv.tap(item("2")); await pv.tap(item("2.2"));
  const box = await (await pv.$(item("2.2"))).boundingBox();
  const here = await (await pv.$(`${Q} [data-testid="rs-tree-here"]`)).boundingBox();
  const whole = await (await pv.$(`${Q} [data-testid="rs-tree"]`)).boundingBox();
  assert.ok(box.height >= 44 && here.height >= 44, `targets are ${box.height}px and ${here.height}px tall`);
  assert.ok(whole.x >= 0 && whole.x + whole.width <= 390 && here.x + here.width <= 390, "the tree overflows a phone-width screen");
  await pv.tap(`${Q} [data-testid="rs-tree-here"]`);
  await pv.waitForTimeout(150);
  assert.equal((await h.answerOf(pv, tq.id)).chosen, "2.2");
  await shot(pv, "p2-tree-phone");
  ok("on a 390-pixel touch screen the items and the answer button are 44px tall and nothing overflows");
  await pv.close(); await phone.close();
}

/* ============================================================ dial rating */
console.log("\nDIAL RATING — set up in the Studio");
const vq = await h.createFromPicker("media", "media.video_timeline");
await h.goTab("Questions");
await page.click(`[data-qid="${vq.id}"]`);
await page.waitForSelector('[data-testid="timeline-mode"]');
assert.equal(await page.$('[data-testid="dial-settings"]'), null);
await page.selectOption('[data-testid="timeline-mode"]', "dial");
await page.waitForSelector('[data-testid="dial-settings"]');
await page.fill('[data-testid="dial-min-label"]', "Boring");
await page.fill('[data-testid="dial-max-label"]', "Exciting");
await page.waitForTimeout(200);
def = await h.readDef();
let V = def.questions.find((x) => x.id === vq.id);
assert.equal(V.settings.timelineMode, "dial"); assert.equal(V.settings.sliderLeftLabel, "Boring"); assert.equal(V.settings.sliderRightLabel, "Exciting");
assert.match(V.instruction, /move the dial as it plays/, "the instruction still talks about tapping reactions");
ok("Video Hotspot / Annotation has a Dial mode, with its two end labels and recording step");

console.log("\nDIAL RATING — the respondent, on a real six-second clip");
let clip = null;
try {
  const dir = mkdtempSync(join(tmpdir(), "dial-"));
  const file = join(dir, "clip.webm");
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=6:size=160x90:rate=10", "-c:v", "libvpx", "-b:v", "60k", "-an", file], { stdio: "pipe" });
  if (existsSync(file)) clip = readFileSync(file);
} catch { clip = null; }
if (!clip) {
  notRun.push("dial rating in the respondent's browser (no ffmpeg to make the test clip)");
  console.log("  NOT RUN  no ffmpeg here, so there is no clip to play");
} else {
  const CLIP = `${RUNTIME}/__test/dial.webm`;
  await h.setQuestion(vq.id, (x) => { x.settings.mediaUrl = CLIP; x.settings.videos = [{ url: CLIP }]; x.options = []; });
  const D = `[data-qid="${vq.id}"]`;
  pv = await h.preview([vq.id]);
  pv.on("pageerror", (e) => errors.push(String(e)));
  await pv.waitForSelector(`${D} [data-testid="dial"]`);
  /* the clip is served to the preview page by the test; the player is told to fetch it again now that it can */
  await pv.route("**/__test/dial.webm", (r) => r.fulfill({ status: 200, contentType: "video/webm", body: clip }));
  await pv.evaluate((sel) => { const v = document.querySelector(`${sel} video`); v.autoplay = false; v.load(); }, D);
  await pv.waitForFunction((sel) => { const v = document.querySelector(`${sel} video`); return v && (v.readyState >= 1 || v.error); }, D, { timeout: 10000 }).catch(() => {});
  assert.equal(await pv.$(`${D} [data-testid="timeline-react"]`), null, "dial mode has no reaction buttons");
  assert.match(await pv.textContent(`${D} .rs-dial-row`), /Boring.*Exciting/);
  assert.equal(await pv.inputValue(`${D} [data-testid="dial-input"]`), "50");
  assert.equal(await h.answerOf(pv, vq.id), undefined, "nothing is recorded before the video plays");
  /* moving the dial while the video is paused records nothing */
  await pv.focus(`${D} [data-testid="dial-input"]`);
  await pv.keyboard.press("ArrowRight");
  await pv.waitForTimeout(200);
  assert.equal(await h.answerOf(pv, vq.id), undefined, "a paused video records nothing");
  const playing = await pv.evaluate(async (sel) => { const v = document.querySelector(`${sel} video`); if (!v) return "no video element"; v.muted = true; try { await v.play(); return "ok"; } catch (e) { return String(e); } }, D);
  if (playing !== "ok") {
    notRun.push(`dial rating while a video plays (the test browser would not play the clip: ${playing})`);
    console.log(`  NOT RUN  the test browser would not play the clip: ${playing}`);
  } else {
    await pv.waitForTimeout(1300);
    for (let i = 0; i < 20; i++) await pv.keyboard.press("ArrowRight");      // 51 → 71
    await pv.waitForTimeout(1500);
    for (let i = 0; i < 45; i++) await pv.keyboard.press("ArrowLeft");       // 71 → 26
    await pv.waitForFunction((sel) => { const v = document.querySelector(`${sel} video`); return v && (v.ended || v.currentTime >= 5.5); }, D, { timeout: 15000 });
    await pv.waitForTimeout(400);
    a = await h.answerOf(pv, vq.id);
    assert.ok(Array.isArray(a) && a.length >= 5 && a.length <= 7, `a six-second clip recorded ${a?.length} positions`);
    assert.ok(a.every((s) => typeof s.d === "number" && s.d >= 0 && s.d <= 100 && Number.isInteger(s.t)), JSON.stringify(a));
    assert.deepEqual(a.map((s) => s.t), [...new Set(a.map((s) => s.t))].sort((x, y) => x - y), "one position per second, in order");
    assert.equal(a[0].d, 51, "the first second carries where the dial was when play began");
    assert.ok(a.some((s) => s.d === 71), `the dial's high position is in the trace: ${a.map((s) => s.d)}`);
    assert.equal(a[a.length - 1].d, 26, "the last second carries where the dial ended");
    assert.ok(await pv.$(`${D} [data-testid="dial-trace"]`), "the respondent's own trace is drawn");
    assert.equal(await pv.$(`${D} [data-testid="media-broken"]`), null, "a clip that played is still called unplayable");
    assert.match(await pv.textContent(D), /move the dial as it plays/);
    assert.match(await pv.textContent(`${D} [data-testid="dial-status"]`), new RegExp(`Recorded ${a.length} moments`));
    await shot(pv, "p2-dial");
    ok(`while the clip plays the dial's position is recorded once a second (${a.map((s) => s.d).join(", ")}); the respondent sees the trace`);
    const d = SurveyDefinition.parse(await h.readDef());
    const state = createResponseState(d, { sessionId: "s-1234567890abcdef" }); state.answers[vq.id] = a;
    const row = flattenVariables(d, state);
    const v = d.questions.find((x) => x.id === vq.id).variableName;
    assert.equal(row[`${v}_DIAL_N`], a.length); assert.equal(row[`${v}_DIAL_MIN`], 26); assert.equal(row[`${v}_DIAL_MAX`], 71); assert.equal(row[`${v}_N`], 0);
    assert.ok(row[`${v}_DIAL_MOVES`] >= 2);
    ok("the data file has the number of positions, the mean, the lowest and highest, and how often the dial changed");
  }
  await pv.close();
}

/* ============================================================ Q-sort */
console.log("\nQ-SORT — set up in the Studio");
const bq = await h.createFromPicker("dragdrop", "dragdrop.buckets");
await h.setQuestion(bq.id, (x) => {
  x.rows = ["a", "b", "c", "d", "e"].map((c, i) => ({ code: c, label: `Statement ${i + 1}` }));
  x.options = [{ code: -1, label: "Disagree", flags: [] }, { code: 0, label: "Neutral", flags: [] }, { code: 1, label: "Agree", flags: [] }];
  x.required = false; delete x.settings.bucketMax; delete x.settings.bucketExact;
});
await h.goTab("Questions");
await page.click(`[data-qid="${bq.id}"]`);
await page.waitForSelector('[data-testid="qsort-rules"]');
assert.match(await page.textContent('[data-testid="qsort-bell"]'), /\(1 3 1\)/);
await page.click('[data-testid="qsort-bell"]');
await page.click('[data-testid="qsort-exact"]');
await page.waitForTimeout(200);
def = await h.readDef();
let B = def.questions.find((x) => x.id === bq.id);
assert.deepEqual(B.options.map((o) => o.meta?.capacity), [1, 3, 1]);
assert.equal(B.settings.bucketExact, true); assert.equal(B.required, true);
await h.goTab("Questions");
await page.click(`[data-qid="${bq.id}"]`);
await page.waitForSelector('[data-testid="qsort-sum"]');
assert.match(await page.textContent('[data-testid="qsort-sum"]'), /hold 5; there are 5 items/);
assert.equal(await page.$('[data-testid="qsort-problem"]'), null);
/* a capacity that no longer adds up is said so */
await page.fill('[data-testid="bucket-cap-1"]', "2");
await page.keyboard.press("Tab");
await page.waitForSelector('[data-testid="qsort-problem"]');
assert.match(await page.textContent('[data-testid="qsort-problem"]'), /hold 4 in all but there are 5 statements/);
await page.fill('[data-testid="bucket-cap-1"]', "3");
await page.keyboard.press("Tab");
await page.waitForTimeout(200);
assert.equal(await page.$('[data-testid="qsort-problem"]'), null);
ok("Bucket rules has a capacity per bucket, offers the bell-shaped distribution (1 3 1 for five statements), and says when the capacities do not add up");

console.log("\nQ-SORT — the respondent");
const S = `[data-qid="${bq.id}"]`;
pv = await h.preview([bq.id]);
pv.on("pageerror", (e) => errors.push(String(e)));
await pv.waitForSelector(`${S} [data-testid="dragbuckets"]`);
assert.match(await pv.textContent(`${S} [data-testid="bucket-count--1"]`), /0 \/ 1/);
assert.match(await pv.textContent(`${S} [data-testid="bucket-count-0"]`), /0 \/ 3/);
const put = async (rowCode, bucket) => { await pv.click(`${S} .rs-dd-chip[data-row="${rowCode}"]`); await pv.click(`${S} .rs-dd-bucket[data-code="${bucket}"] .rs-dd-bucket-head`); await pv.waitForTimeout(80); };
await put("a", -1); await put("b", 0); await put("c", 0); await put("d", 1);
await put("e", 1);
assert.match(await pv.textContent(`${S} [data-testid="bucket-refusal"]`), /already has an item/);
await h.next(pv);
assert.match(await pv.textContent(S), /“Neutral” needs exactly 3 items — it has 2/);
ok("each pile shows how many it takes; a full pile refuses another; Next is held until every pile has exactly its number");
await put("e", 0);
a = await h.answerOf(pv, bq.id);
assert.deepEqual(a, { a: -1, b: 0, c: 0, d: 1, e: 0 });
await h.next(pv);
await pv.waitForTimeout(300);
assert.equal(await pv.$(`${S} [data-testid="dragbuckets"]`), null, "the completed sort did not let the respondent on");
await shot(pv, "p2-qsort-done");
ok("with every pile exactly full the respondent goes on, and each statement carries its pile score");
await pv.close();

assert.deepEqual(errors, [], "a respondent page threw");
ok("no respondent page raised an error");
await h.close();

/* ============================================================ analysis */
console.log("\nANALYSIS — tree test, dial trace, MANOVA");
{
  const TH = parseTree(TREE).hash;
  const adef = SurveyDefinition.parse({
    meta: { id: "s", code: "P2", title: "P2 study", version: "1.0" },
    questions: [
      { id: "g", code: "G", variableName: "G", type: "single_select", text: "Cell", options: [{ code: 1, label: "A" }, { code: 2, label: "B" }, { code: 3, label: "C" }, { code: 4, label: "D" }] },
      { id: "t", code: "T", variableName: "T", type: "tree_test", variant: "experimental.tree_test", text: "Where would you send an item back?", settings: { tree: TREE, treeTargets: ["2.1"] } },
      { id: "v", code: "V", variableName: "V", type: "media_timeline", variant: "media.video_timeline", text: "Move the dial", settings: { timelineMode: "dial" } },
      { id: "y1", code: "Y1", variableName: "Y1", type: "numeric", text: "Liking" },
      { id: "y2", code: "Y2", variableName: "Y2", type: "numeric", text: "Relevance" },
      { id: "y3", code: "Y3", variableName: "Y3", type: "numeric", text: "Intent" },
    ],
    flow: [{ type: "page", id: "p1", questionIds: ["g", "t", "v", "y1", "y2", "y3"] }, { type: "end", id: "e1", status: "complete" }],
  });
  const paths = [[["2", "2.1"], "2.1", 4], [["2", "2.1"], "2.1", 6], [["2"], "2.1", 5], [["2", "2.1"], "2.1", 8], [["1", "1.2", "2", "2.1"], "2.1", 20], [["1", "2", "2.1"], "2.1", 16], [["2", "2.2"], "2.2", 7], [["1", "1.1"], "1.1", 9], [["1", "3", "2", "2.2"], "2.2", 30], [["1", "2", "3"], null, 40]];
  const dial = [[50, 60, 70, 80, 60, 40], [50, 50, 60, 90, 50, 30], [50, 50, 50, 50, 50, 50]];
  const rows = Array.from({ length: 61 }, (_, i) => {
    const k = i % 4, y1 = k * 0.8 + Math.sin(i * 1.3) * 2;
    const answers = { g: k + 1, y1, y2: -0.5 * k + Math.cos(i * 0.7) * 1.5 + 0.3 * y1, y3: Math.sin(i * 2.1) + 0.05 * (i % 7) };
    if (i < paths.length) answers.t = { h: TH, path: paths[i][0], chosen: paths[i][1], t: paths[i][2], ...(paths[i][1] ? {} : { gaveUp: true }) };
    if (i < dial.length) answers.v = dial[i].map((d, t) => ({ t, d }));
    return { id: `r${i}`, session_id: `s${i}`, respondent_code: `R${i}`, status: "complete", is_test: false, started_at: "2026-12-01T10:00:00Z", completed_at: "2026-12-01T10:05:00Z", answers, calculated: {}, embedded: {}, flags: [] };
  });
  const fake = makeFakeAnalytics({ def: adef, rows, survey: SURVEY });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  await ctx.addCookies([{ name: "rescript_session", value: "fake", url: STUDIO }]);
  const ap = await ctx.newPage();
  const aerr = [];
  ap.on("pageerror", (e) => aerr.push(e.message));
  await fake.attach(ap);
  const text = (sel) => ap.$eval(sel, (e) => e.textContent.replace(/\s+/g, " ").trim());
  await ap.goto(`${STUDIO}/analytics`, { waitUntil: "networkidle" });
  await ap.waitForSelector('[data-testid="ax-workspace"]');
  const open = async (kind, name) => {
    await axTab(ap, "home"); await ap.click('[data-testid="ax-quick-analysis"]');
    await ap.waitForSelector('[data-testid="ax-builder"]');
    await ap.click(`[data-testid="ax-kind-${kind}"]`); await ap.fill('[data-testid="ax-name"]', name);
    await ap.click('[data-testid="ax-step-1"]');
  };
  const run = async () => { await ap.click('[data-testid="ax-run"]'); await ap.waitForSelector('[data-testid="ax-result"]'); };
  const tab = async (label) => { await ap.click(`[data-testid="ax-result"] .ax-tab:has-text("${label}")`); await ap.waitForTimeout(150); };

  await open("tree_test", "Returns task");
  await ap.click('.ax-var:has-text("T · ") input');
  await run();
  await tab("Tables");
  let t = await text('[data-testid="ax-result"]');
  assert.match(t, /Success — ended in a right place\s*6\s*60(\.0)?%\s*31\.3%\s*83\.2%/);
  assert.match(t, /Direct success\s*4\s*40/); assert.match(t, /Gave up\s*1\s*10/);
  assert.match(t, /Help > Contact us\s*2\s*20(\.0)?%\s*No/);
  if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/p2-ax-tree.png` });
  ok("Tree test analysis: 60% success with its 95% interval (31.3–83.2), the five outcomes, and the wrong places people chose");

  await ap.click('[data-testid="ax-save"]'); await ap.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")');
  await open("reaction_timeline", "Dial trace");
  await ap.click('.ax-var:has-text("V · ") input');
  await run();
  await ap.waitForSelector('[data-testid="ax-chart"][data-chart-type="line"]');
  await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Mean dial position over time/);
  assert.match(t, /0:03\s*3\s*73\.3/);
  assert.match(t, /Highest moment\s*0:03 — 73\.3/);
  assert.match(t, /1 respondent\(s\) never moved the dial/);
  if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/p2-ax-dial.png` });
  ok("Reaction timeline on a dial question draws the mean position per second as a line, names the highest moment and the respondent who never moved the dial");

  await ap.click('[data-testid="ax-save"]'); await ap.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")');
  await open("manova", "Cells on three measures");
  for (const v of ["Y1 · ", "Y2 · ", "Y3 · "]) await ap.click(`.ax-var:has-text("${v}") input`);
  /* the grouping variable is an option of the analysis, not one of its outcomes */
  await ap.click('[data-testid="ax-step-4"]');
  const by = ap.locator('label.ax-field:has-text("Groups") select');
  await by.selectOption("G");
  await run();
  await tab("Tables");
  t = await text('[data-testid="ax-result"]');
  assert.match(t, /Pillai's trace\s*0\.4719\s*3\.547\s*9, 171/);
  assert.match(t, /Wilks' lambda\s*0\.5287\s*4\.457/);
  assert.match(t, /Follow-up: one-way ANOVA per outcome/);
  await tab("Insights");
  assert.match(await text('[data-testid="ax-result"]'), /Taken together, the 3 outcomes differ significantly between the 4 groups of Cell/);
  if (process.env.AX_SHOTS) await ap.screenshot({ path: `${process.env.AX_SHOTS}/p2-ax-manova.png` });
  ok("MANOVA from the builder: three outcomes by cell — Pillai's trace 0.4719, F(9, 171) = 3.547, the reference values — with the per-outcome follow-up");

  await ap.click('[data-testid="ax-save"]'); await ap.waitForSelector('[data-testid="ax-msg"]:has-text("Analysis saved")');
  ok("the MANOVA saves like any analysis");
  assert.deepEqual(aerr, [], "the analytics page threw");
  await browser.close();
}

console.log(`\n${n} checks passed${notRun.length ? `; NOT RUN: ${notRun.join("; ")}` : ""}`);
