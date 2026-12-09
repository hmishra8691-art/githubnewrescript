/**
 * THE PARTICIPANT'S ROOM: CONTROLS, THE STAGE AND THE LIVE TRANSCRIPT — in a real browser (2026-12-10).
 *
 *   node scripts/live-room-page-test.mjs     (runtime on :3001; RUNTIME_URL to override)
 *
 * The real participant page (/live/<token>) with Chromium's fake camera and microphone. The room's API is answered
 * by this script — a recorded session that is live, with a moderator and another participant in it — because one
 * browser cannot be three people; the browser's speech recogniser is replaced by one that hears what the script
 * says. What is under test is the page: the consent and device steps, the controls and their marks, the stage's
 * layout controls, the captions it sends and when it must not send any, and the transcript it shows.
 *
 * NOT covered here: other people's video tiles (they need real peer connections; the full session test,
 * scripts/live-session-test.mjs, does that with four browsers and needs more memory than this environment has).
 */
import assert from "node:assert/strict";
import { chromium } from "./lib/playwright.mjs";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };

const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["camera", "microphone"] });
const page = await ctx.newPage();
const logs = [];
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
await page.addInitScript(() => {
  class Fake { constructor() { this.onresult = null; this.onerror = null; this.onend = null; }
    start() { window.__rec = this; window.__recStarts = (window.__recStarts ?? 0) + 1; }
    stop() { if (window.__rec === this) window.__rec = null; setTimeout(() => this.onend && this.onend(), 0); }
    abort() { if (window.__rec === this) window.__rec = null; } }
  window.SpeechRecognition = Fake; window.webkitSpeechRecognition = Fake;
  window.__say = (text, final = true) => { const r = window.__rec; if (!r) return false; const res = [{ transcript: text }]; res.isFinal = final; r.onresult && r.onresult({ resultIndex: 0, results: [res] }); return true; };
});

const started = Date.now() - 65_000;
const ME = "mem-p1", MOD = "mem-mod", P2 = "mem-p2";
const state = { media: { audio: true, video: true, screen: false }, rev: 1, captions: [], lines: [
  { id: "a", memberId: MOD, speaker: "Moderator", role: "moderator", start: 4, end: 9, text: "Welcome. What do you think of the new pack?", source: "recording" },
  { id: "b", memberId: P2, speaker: "P2", role: "participant", start: 14, end: 18, text: "I like the colours.", source: "live" },
] };
const view = () => ({
  room: { id: "room-1", title: "Pack test group", kind: "focus_group", status: "live", scheduledAt: null, startedAt: new Date(started).toISOString(), endedAt: null, durationMinutes: 60, record: true, recordVideo: false, chunkSeconds: 30, transport: "mesh" },
  me: { id: ME, role: "participant", handle: "P1", state: "admitted", mutedByModerator: false, media: state.media, recordingConsent: true },
  stage: { stimulus: null, spotlight: null },
  peers: [{ id: MOD, role: "moderator", handle: "Moderator", media: { audio: true, video: true, screen: false }, mutedByModerator: false, online: true, polite: false }, { id: P2, role: "participant", handle: "P2", media: { audio: false, video: true, screen: false }, mutedByModerator: false, online: true, polite: true }],
  counts: { participants: 2 }, message: null,
});
await page.route("**/api/live/media/**", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "no storage in this test" }) }));
await page.route("**/api/live", async (route) => {
  const b = JSON.parse(route.request().postData() ?? "{}");
  const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  if (b.action === "join" && !b.consent) return json({ role: "participant", title: "Pack test group", kind: "focus_group", status: "live", scheduledAt: null, timeZone: null, durationMinutes: 60, record: true, recordVideo: false, consent: { statement: "You agree to take part in a research discussion.", recordingDisclosure: "The session is recorded.", dataUse: "Used for research only." } });
  if (b.action === "join") return json({ token: "t".repeat(40), memberId: ME, role: "participant", handle: "P1", connection: { iceServers: [] } });
  if (b.action === "ice") return json({ ok: true, connection: { iceServers: [] } });
  if (b.action === "op") { if (b.op?.op === "media") { state.media = { ...state.media, ...("audio" in b.op ? { audio: b.op.audio } : {}), ...("video" in b.op ? { video: b.op.video } : {}) }; state.rev++; } return json({ ok: true }); }
  if (b.action === "signal") return json({ ok: true, sent: 0, refused: [] });
  if (b.action === "caption") {
    state.captions.push(b);
    state.lines.push({ id: `c${b.seq}`, memberId: ME, speaker: "P1", role: "participant", start: Math.round((b.startMs - started) / 1000), end: Math.round((b.endMs - started) / 1000), text: b.text, source: "live" });
    state.rev++;
    return json({ ok: true, kept: true });
  }
  if (b.action === "poll" || b.action === "view") {
    /* a long-poll: answer at once when something changed, else after a short wait */
    const t0 = Date.now();
    while (state.rev === b.rev && Date.now() - t0 < 1200) await new Promise((r) => setTimeout(r, 100));
    return json({ ok: true, view: view(), signals: [], cursor: b.after ?? 0, rev: state.rev, serverNow: new Date().toISOString(), transcript: state.lines });
  }
  return json({ ok: true });
});

try {
  await page.goto(`${RUNTIME}/live/${"k".repeat(40)}`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.waitForSelector('[data-testid="live-page"][data-step="consent"]', { timeout: 30000 });
  assert.equal(await page.locator('[data-testid="live-consent-continue"]').isDisabled(), true);
  await page.locator('[data-testid="live-consent-agree"]').check();
  await page.locator('[data-testid="live-consent-recording"]').check();
  await page.locator('[data-testid="live-consent-continue"]').click();
  await page.waitForSelector('[data-testid="live-page"][data-step="device"]');
  await page.waitForFunction(() => { const v = document.querySelector('[data-testid="live-self"] video'); return v && v.videoWidth > 0; }, null, { timeout: 20000 });
  await page.locator('[data-testid="live-join"]').click();
  await page.waitForSelector('[data-testid="live-room"][data-state="admitted"]', { timeout: 20000 });
  ok("consent → device check → the room, with the fake camera and microphone");

  /* the controls */
  const mic = page.locator('[data-testid="live-mic"]'), cam = page.locator('[data-testid="live-cam"]');
  const self = page.locator('[data-testid="live-video-stage"] [data-testid="live-self"]');
  await self.waitFor();
  assert.equal(await mic.getAttribute("data-on"), "true"); assert.match(await mic.innerText(), /Mute/);
  assert.equal(await mic.locator("svg").count(), 1, "the button has an icon");
  assert.equal(await self.getAttribute("data-mic"), "on");
  await mic.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="live-mic"]')?.getAttribute("data-on") === "false");
  assert.match(await mic.innerText(), /Unmute/);
  assert.match(await mic.getAttribute("class"), /off/, "a muted microphone's button is marked");
  assert.equal(await self.getAttribute("data-mic"), "off");
  assert.equal(await self.locator('[data-testid="live-mic-off"]').count(), 1, "the tile shows the muted mark");
  assert.equal(await page.evaluate(() => window.__rescriptLive.localStream.getAudioTracks()[0].enabled), false, "the microphone track is really off");
  ok("mute: the button changes, the tile shows the muted mark, the microphone track is off");
  await cam.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="live-cam"]')?.getAttribute("data-on") === "false");
  assert.equal(await self.getAttribute("data-cam"), "off");
  assert.equal(await self.locator('[data-testid="live-cam-off"]').count(), 1, "a camera-off card, not a black frame");
  await cam.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="live-cam"]')?.getAttribute("data-on") === "true");
  assert.equal(await self.locator('[data-testid="live-cam-off"]').count(), 0);
  ok("camera off shows a card with the person's initials; camera on brings the picture back");

  /* the stage */
  const stage = page.locator('[data-testid="live-video-stage"]');
  assert.equal(await stage.getAttribute("data-mode"), "gallery");
  const size = async () => (await self.boundingBox());
  const g = await size();
  assert.ok(g.width >= 600, `a lone tile fills the stage (${Math.round(g.width)} px wide; it was 240)`);
  await page.locator('[data-testid="live-layout-speaker"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="live-video-stage"]')?.getAttribute("data-mode") === "speaker");
  assert.equal(await self.getAttribute("data-main"), "true");
  await self.hover();
  await self.locator('[data-testid="live-minimise"]').click();
  await page.waitForSelector('[data-testid="live-restore"]');
  assert.equal(await page.locator('[data-testid="live-video-stage"] [data-testid="live-self"]').count(), 0, "the tile left the stage");
  assert.equal(await page.locator('[data-testid="live-hidden-tile"]').count(), 1, "and is kept, so its sound would still play");
  await page.locator('[data-testid="live-restore"]').click();
  await self.waitFor();
  await page.locator('[data-testid="live-layout-gallery"]').click();
  await self.hover();
  await self.locator('[data-testid="live-pin"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="live-video-stage"]')?.getAttribute("data-because") === "pinned");
  assert.match(await page.locator('[data-testid="live-main-why"]').innerText(), /You pinned/);
  /* the arrangement is this viewer's, kept for the tab */
  const kept = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("rs-live-stage-")).map((k) => JSON.parse(sessionStorage.getItem(k))));
  assert.equal(kept.length, 1); assert.ok(kept[0].pinned);
  await page.locator('[data-testid="live-unpin"]').click();
  ok("the stage: gallery and speaker view, minimise and restore, pin and unpin — kept for the tab");

  /* the transcript */
  const turns = page.locator('[data-testid="live-transcript-turn"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="live-transcript-turn"]').length >= 2);
  const first = await turns.evaluateAll((els) => els.map((e) => `${e.getAttribute("data-speaker")}|${e.getAttribute("data-source")}|${e.innerText.replace(/\s+/g, " ")}`));
  assert.match(first[0], /^Moderator\|recording\|Moderator ?0:04 Welcome\. What do you think of the new pack\?/);
  assert.match(first[1], /^P2\|live\|P2 ?0:14 I like the colours\./);
  ok("the transcript panel shows each line with its speaker and time, and whether it was heard live or is from the recording");

  /* muted: this person is not captioned */
  assert.equal(await mic.getAttribute("data-on"), "false");
  assert.equal(await page.evaluate(() => !!window.__rec), false, "no recogniser runs while the microphone is muted");
  assert.equal(state.captions.length, 0);
  await mic.click();
  await page.waitForFunction(() => !!window.__rec, null, { timeout: 8000 });
  assert.equal(await page.locator('[data-testid="live-transcript"]').getAttribute("data-captioning"), "listening");
  ok("captioning runs only while the microphone is on");
  await page.evaluate(() => window.__say("it is easier", false));
  await page.waitForSelector('[data-testid="live-transcript-interim"]');
  assert.match(await page.locator('[data-testid="live-transcript-interim"]').innerText(), /it is easier/);
  await page.evaluate(() => window.__say("It is easier to open than the old one.", true));
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="live-transcript-turn"]')].some((e) => /easier to open/.test(e.textContent)), null, { timeout: 8000 });
  assert.equal(state.captions.length, 1);
  const c = state.captions[0];
  assert.equal(c.text, "It is easier to open than the old one.");
  assert.ok(Number.isInteger(c.seq) && c.seq >= 0 && c.endMs >= c.startMs && Math.abs(c.endMs - Date.now()) < 15_000, JSON.stringify(c));
  const mine = await turns.last().evaluate((e) => `${e.getAttribute("data-speaker")}|${e.getAttribute("data-source")}|${e.innerText.replace(/\s+/g, " ")}`);
  assert.match(mine, /^P1\|live\|You \(P1\) ?1:\d\d It is easier to open than the old one\./);
  ok("what this person says is shown while they speak, sent to the room once with its times, and comes back as their line (“You (P1)”, the minute and second)");
  await mic.click();
  await page.waitForFunction(() => !window.__rec, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__say("this must not be sent")), false);
  await page.waitForTimeout(600);
  assert.equal(state.captions.length, 1);
  ok("muting stops the captions at once");

  if (process.env.SHOT) { await page.locator('[data-testid="live-mic"]').click(); await page.waitForTimeout(700); await page.screenshot({ path: process.env.SHOT }); await page.locator('[data-testid="live-mic"]').click(); await page.waitForTimeout(400); }
  /* a phone */
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, "no sideways scrolling on a phone");
  const b = await mic.boundingBox();
  assert.ok(b.height >= 44, "the controls are large enough to tap");
  ok("on a phone: nothing overflows sideways and the controls are large enough to tap");
  assert.deepEqual(logs, [], "no page error");
  ok("no page error");
} catch (e) { console.log(logs.slice(-10).join("\n")); throw e; } finally { await browser.close(); }
console.log(`\n${passed} checks passed`);
