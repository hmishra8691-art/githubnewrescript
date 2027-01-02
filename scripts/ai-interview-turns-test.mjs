/**
 * AI INTERVIEWS — TURN-TAKING, TWO TRANSCRIPTS AND NOTHING LOST (2027-01-01) — browser suite, runtime only.
 *
 * A real Chromium with a FAKE MICROPHONE (a generated WAV: synthetic voiced sound and silences of known lengths)
 * talks to the runtime's hands-free and tap-to-talk interviews. What the speech-to-text service "heard" for each
 * piece of audio comes from the fake provider's seam (`window.__aiSpeechScript`), so the words, their language and
 * a service failure are exact; everything else — the voice-activity detector, the answer-holding logic, the turn,
 * the English reading, the stored record — is the product's own code.
 *
 *   1  ROOT CAUSE: the first sentence's text comes back (2.6 s late) while the respondent is saying the second —
 *      ONE answer is sent, after they finish, holding both sentences. (Before: the first was sent mid-sentence.)
 *      The answer is Hindi in an English interview: while it is held the page shows the Hindi marked "not sent
 *      yet" with a provisional English reading; the sent turn shows both; the stored turn's text is the Hindi,
 *      its language is hi (detected), its English is separate and final.
 *   2  a piece the service cannot read (after one retry) is said on the page and counted on the stored turn —
 *      the rest of the answer is kept; "Stop the voice" stops the moderator without adding a turn or an interruption.
 *   3  an answer that cannot be sent goes into the box with a note; Send sends it; it is stored as spoken.
 *   4  words held and not yet sent survive a reload of the page: they are back in the box, and Send sends them.
 *   5  tap-to-talk: "Stop the voice" and "Listen again" do not move the interview; the speaking-language choice
 *      reaches speech-to-text; a respondent's correction keeps what speech-to-text first heard.
 *   6  a 63-second unbroken answer: the piece closed at the detector's 60-second limit is not trimmed (it ended on
 *      speech) and the whole answer is one turn of two pieces.
 *   7  no page errors
 *
 * Runtime on :3001 with AI_API_URL=fake: AI_STT_API_URL=fake: and no database (the sandbox store). `--only=1,5`
 * runs a subset; `--skip-long` leaves out step 6 (it takes 80 seconds).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "./lib/playwright.mjs";

const RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const only = (process.argv.find((a) => a.startsWith("--only=")) ?? "").slice(7).split(",").filter(Boolean).map(Number);
const skipLong = process.argv.includes("--skip-long");
const want = (n) => (only.length ? only.includes(n) : !(n === 6 && skipLong));
let passed = 0;
const ok = (m) => { passed++; console.log(`  ok   ${m}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUp(url) { for (let i = 0; i < 40; i++) { try { const r = await fetch(url); if (r.status < 500) return; } catch { /* restarting */ } await sleep(3000); } throw new Error(`${url} is not answering`); }
await waitUp(`${RUNTIME}/api/ai-interview/study?token=${"0".repeat(36)}`);

const dir = join(tmpdir(), `rescript-turns-${process.pid}`);
mkdirSync(dir, { recursive: true });
/** a WAV of silences and synthetic voiced "speech" (a pitched, syllable-shaped tone the detector hears as a voice) */
function wav(name, parts) {
  const sr = 16000;
  const total = Math.round(parts.reduce((a, [, s]) => a + s, 0) * sr);
  const pcm = new Int16Array(total);
  let i = 0, seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1; };
  for (const [kind, sec] of parts) {
    const n = Math.round(sec * sr);
    let phase = 0;
    for (let k = 0; k < n; k++, i++) {
      const t = k / sr;
      if (kind === "silence") { pcm[i] = Math.round(rnd() * 30); continue; }
      const f0 = 150 + 40 * Math.sin(2 * Math.PI * 1.3 * t);
      phase += (2 * Math.PI * f0) / sr;
      const syl = (t % 0.25) < 0.18 ? Math.sin(Math.PI * ((t % 0.25) / 0.18)) : 0.05;
      const v = Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.35 * Math.sin(3 * phase) + 0.2 * Math.sin(5 * phase) + 0.05 * rnd();
      pcm[i] = Math.round(Math.max(-1, Math.min(1, 0.45 * syl * v / 1.6)) * 32767);
    }
  }
  const buf = Buffer.alloc(44 + total * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + total * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(total * 2, 40);
  Buffer.from(pcm.buffer).copy(buf, 44);
  const f = join(dir, `${name}.wav`);
  writeFileSync(f, buf);
  return f;
}

const guide = (ai = {}) => ({
  kind: "interview", title: "Banking", durationMinutes: 15, objectives: ["Why people change bank"],
  consent: { statement: "Taking part is voluntary.", recordingDisclosure: "Audio may be recorded." },
  sections: [
    { id: "s1", title: "Intro", kind: "opening", script: "Thanks for joining." },
    { id: "s2", title: "Switching", questions: [{ id: "s2q1", text: "Why did you change your bank?" }, { id: "s2q2", text: "What do you like about the new one?" }, { id: "s2q3", text: "What would make you leave it?" }] },
    { id: "s3", title: "Close", kind: "closing", questions: [{ id: "s3q1", text: "Is there anything else you would like to add?" }] },
  ],
  aiModeration: { enabled: true, modes: ["text", "voice"], format: "hybrid", voiceStyles: ["conversation", "turn_based"], defaultProbing: "none", languages: ["en"], ...ai },
});
async function launch(ai = {}) {
  const r = await fetch(`${RUNTIME}/api/ai-interview/sandbox`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "launch", guide: guide(ai), title: "Banking", guideLanguage: "en" }) });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  return { link: `${RUNTIME}/i/${j.linkToken}`, key: j.observerKey };
}
const sandbox = async (key, body) => (await fetch(`${RUNTIME}/api/ai-interview/sandbox`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ observerKey: key, ...body }) })).json();
async function stored(key) {
  const list = await sandbox(key, { action: "list" });
  const id = list.interviews?.[0]?.id ?? list.view?.interviews?.[0]?.id;
  assert.ok(id, `an interview is listed: ${JSON.stringify(list).slice(0, 300)}`);
  return (await sandbox(key, { action: "interview", id })).turns;
}

/** the respondent's stored answer, once the server has recorded it (the page shows an answer the moment it is sent) */
async function storedAnswer(key) {
  for (let i = 0; i < 60; i++) { const mine = (await stored(key).catch(() => [])).find((t) => t.speaker === "participant"); if (mine) return mine; await sleep(500); }
  throw new Error("the answer was not recorded");
}

const pageErrors = [];
/** one browser per microphone recording (the fake device plays one file) */
async function withMic(file, fn) {
  const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${file}%noloop`, "--autoplay-policy=no-user-gesture-required"] });
  try { await fn(browser); } finally { await browser.close(); }
}
/** a respondent page; `quietVoice` replaces the browser's speech synthesis with one that keeps "speaking" until it is stopped */
async function respondent(browser, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["microphone"], locale: "en-US" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => pageErrors.push(String(e)));
  await p.addInitScript(({ speech, listen, quietVoice }) => {
    window.__aiSpeechScript = speech; window.__aiListenScript = listen;
    if (quietVoice) {
      window.__spoken = [];
      const synth = { speak(u) { window.__spoken.push(u.text); }, cancel() { window.__cancelled = (window.__cancelled ?? 0) + 1; }, getVoices: () => [], addEventListener() {}, removeEventListener() {} };
      try { Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true }); } catch { /* not replaceable here */ }
    }
  }, { speech: o.speech ?? [], listen: o.listen ?? [], quietVoice: !!o.quietVoice });
  const answers = [];
  p.on("request", (r) => { if (/\/api\/ai-interview\/turn$/.test(r.url())) { try { const b = JSON.parse(r.postData() ?? "{}"); if (b.input?.kind === "answer") answers.push(b); } catch { /* not json */ } } });
  return { ctx, p, answers };
}
async function start(p, link, mode) {
  await p.goto(link);
  await p.waitForSelector('[data-testid="ai-consent"]');
  await p.check('[data-testid="ai-agree"]');
  await p.check(`[data-testid="ai-mode-${mode}"]`);
  await p.click('[data-testid="ai-start"]');
  await p.waitForSelector('[data-testid="ai-chat"]', { timeout: 20000 });
}
const participantTurns = (p) => p.$$eval('[data-testid="ai-turn-participant"]:not(.pending)', (els) => els.map((e) => ({ words: e.querySelector('[data-testid="ai-turn-words"]')?.textContent ?? "", english: e.querySelector('[data-testid="ai-turn-english"]')?.textContent ?? "" })));

const HI_1 = "मैंने अपना बैंक इसलिए बदला क्योंकि charges बहुत ज़्यादा थे और हर महीने बढ़ते जा रहे थे।";
const HI_2 = "और branch में किसी ने ठीक से बताया भी नहीं कि ऐसा क्यों हो रहा है।";

if (want(1)) {
  console.log("\n1 — a late transcript while the respondent is speaking again does not end the answer; Hindi and English side by side");
  const { link, key } = await launch({ spokenLanguage: "detect" });
  await withMic(wav("two", [["silence", 9], ["speech", 2.0], ["silence", 1.5], ["speech", 2.4], ["silence", 60]]), async (browser) => {
    const { ctx, p, answers } = await respondent(browser, { speech: [{ text: HI_1, language: "hindi" }, { text: HI_2, language: "hindi" }], listen: ["complete", "complete"] });
    /* speech-to-text takes 2.6 s: the first sentence's words arrive while the second is being spoken */
    const heardAt = [];
    await p.route("**/api/ai-interview/transcribe", async (route) => { heardAt.push(Date.now()); await sleep(2600); await route.continue(); });
    await start(p, link, "conversation");
    await p.waitForSelector('[data-testid="ai-conv"]', { timeout: 20000 });
    await p.waitForSelector('[data-testid="ai-held"]', { timeout: 40000 });
    const firstHeld = Date.now();
    assert.equal(answers.length, 0, "nothing was sent when the first sentence's words arrived");
    assert.match(await p.textContent('[data-testid="ai-held-tag"]'), /Not sent yet/);
    assert.ok((await p.textContent('[data-testid="ai-held-words"]')).includes("charges बहुत ज़्यादा थे"), "the respondent's own words, as said");
    await p.waitForSelector('[data-testid="ai-held-english"]', { timeout: 15000 });
    assert.match(await p.textContent('[data-testid="ai-held-english"]'), /In English/);
    ok("the held answer shows the Hindi as said, marked “Not sent yet”, with a provisional English reading beside it");
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="ai-turn-participant"]:not(.pending)').length >= 1, null, { timeout: 40000 });
    await p.waitForTimeout(2500);
    assert.equal(answers.length, 1, `one answer, not one per sentence: ${JSON.stringify(answers.map((a) => a.input.text))}`);
    assert.ok(answers[0].input.text.includes("charges बहुत ज़्यादा थे") && answers[0].input.text.includes("branch में किसी ने"), "both sentences are in it");
    assert.ok(heardAt.length >= 2 && heardAt[1] - heardAt[0] < 6000, "the second sentence really was spoken while the first was being read");
    assert.deepEqual(answers[0].spoken, { language: "hi", from: "detected", unread: 0 });
    ok(`ROOT CAUSE fixed: the first sentence's words came back mid-speech (${firstHeld - heardAt[0]} ms after its audio) and ONE answer with both sentences was sent after the respondent finished`);
    const shown = await participantTurns(p);
    assert.equal(shown.length, 1);
    assert.ok(shown[0].words.includes("charges बहुत ज़्यादा थे"), "the sent turn is the Hindi");
    assert.match(shown[0].english, /^In English/); assert.ok(shown[0].english.length > 30);
    ok("the sent turn shows the respondent's Hindi and, separately, its English reading");
    const mine = await storedAnswer(key);
    assert.ok(mine.text.startsWith("मैंने अपना बैंक"), "the stored answer is the original language");
    const tr = mine.decision.transcript;
    assert.deepEqual({ source: tr.source, language: tr.language, from: tr.languageFrom, status: tr.englishStatus }, { source: "speech", language: "hi", from: "detected", status: "final" });
    assert.ok(tr.english && tr.english !== mine.text, "the English is a separate field");
    assert.equal(mine.translation ?? null, null);
    ok("stored: text = the Hindi; language hi (detected by speech-to-text); English kept separately, status final");
    await ctx.close();
  });
}

if (want(2)) {
  console.log("\n2 — unreadable speech is said and counted, not dropped; “Stop the voice” does not move the interview");
  const { link, key } = await launch();
  await withMic(wav("unread", [["silence", 14], ["speech", 2.0], ["silence", 2.2], ["speech", 2.0], ["silence", 60]]), async (browser) => {
    /* piece 1: the service fails twice (the page retries once); piece 2 is read */
    const { ctx, p, answers } = await respondent(browser, { quietVoice: true, speech: [{ fail: true }, { fail: true }, { text: "The fees went up twice in one year and nobody explained why. That's all." }] });
    await start(p, link, "conversation");
    await p.waitForSelector('[data-testid="ai-conv"][data-phase="speaking"]', { timeout: 20000 });
    const before = await p.$$eval('[data-testid^="ai-turn-"]', (e) => e.length);
    await p.click('[data-testid="ai-stop-voice"]');
    await p.waitForSelector('[data-testid="ai-conv"][data-phase="listening"]', { timeout: 5000 });
    assert.equal(await p.$$eval('[data-testid^="ai-turn-"]', (e) => e.length), before, "no turn was added");
    assert.equal(await p.getAttribute('[data-testid="ai-conv"]', "data-interruptions"), "0", "stopping the voice is not recorded as the respondent interrupting");
    assert.match(await p.textContent('[data-testid="ai-voice-note"]'), /Answer when you are ready/);
    assert.equal(answers.length, 0);
    ok("“Stop the voice”: the moderator stops, the question stays on the page, nothing is sent and no interruption is recorded");
    await p.waitForFunction(() => /could not be turned into text/.test(document.querySelector('[data-testid="ai-voice-note"]')?.textContent ?? ""), null, { timeout: 40000 });
    ok("the page says a part of what was said could not be turned into text");
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="ai-turn-participant"]:not(.pending)').length >= 1, null, { timeout: 40000 });
    assert.equal(answers.length, 1);
    assert.equal(answers[0].spoken.unread, 1);
    const mine = await storedAnswer(key);
    assert.equal(mine.decision.transcript.unreadPieces, 1);
    assert.match(mine.text, /fees went up twice/);
    ok("the part that was read is the answer; the stored turn records 1 piece of speech that could not be read");
    await ctx.close();
  });
}

if (want(3)) {
  console.log("\n3 — an answer that cannot be sent is kept in the box, and Send sends it");
  const { link, key } = await launch();
  await withMic(wav("kept", [["silence", 9], ["speech", 2.0], ["silence", 90]]), async (browser) => {
    const { ctx, p } = await respondent(browser, { speech: [{ text: "Mostly the charges, and the app was slow. That's all." }] });
    let blocked = 0;
    await p.route("**/api/ai-interview/turn", async (route) => { const b = JSON.parse(route.request().postData() ?? "{}"); if (b.input?.kind === "answer" && blocked < 2) { blocked++; await route.abort("connectionreset"); } else await route.continue(); });
    await start(p, link, "conversation");
    await p.waitForFunction(() => /could not be sent/.test(document.querySelector('[data-testid="ai-voice-note"]')?.textContent ?? ""), null, { timeout: 60000 });
    assert.equal(blocked, 2, "the page tried twice");
    assert.equal(await p.inputValue('[data-testid="ai-input"]'), "Mostly the charges, and the app was slow. That's all.");
    assert.equal((await stored(key)).filter((t) => t.speaker === "participant").length, 0);
    ok("the connection failed twice: the words are in the box with “could not be sent — press Send to try again”");
    await p.click('[data-testid="ai-send"]');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="ai-turn-participant"]:not(.pending)').length >= 1, null, { timeout: 20000 });
    const mine = await storedAnswer(key);
    assert.equal(mine.text, "Mostly the charges, and the app was slow. That's all.");
    assert.equal(mine.decision.transcript.source, "speech");
    ok("Send sent it; it is stored once, as a spoken answer");
    await ctx.close();
  });
}

if (want(4)) {
  console.log("\n4 — words not sent yet survive a reload");
  const { link, key } = await launch();
  await withMic(wav("reload", [["silence", 9], ["speech", 2.0], ["silence", 90]]), async (browser) => {
    /* an unfinished clause: the moderator waits (5 s or more) — the page is reloaded inside that wait */
    const { ctx, p, answers } = await respondent(browser, { speech: [{ text: "I changed my bank mainly because" }], listen: ["continuing"] });
    await start(p, link, "conversation");
    await p.waitForSelector('[data-testid="ai-held"]', { timeout: 40000 });
    await p.waitForTimeout(300);
    await p.reload();
    await p.waitForSelector('[data-testid="ai-chat"]', { timeout: 20000 });
    await p.waitForFunction(() => document.querySelector('[data-testid="ai-input"]')?.value === "I changed my bank mainly because", null, { timeout: 10000 });
    assert.match(await p.textContent('[data-testid="ai-voice-note"]'), /had not been sent yet/);
    assert.equal(answers.length, 0);
    ok("after the reload the held words are in the box, with a note that they had not been sent");
    await p.fill('[data-testid="ai-input"]', "I changed my bank mainly because of the charges.");
    await p.click('[data-testid="ai-send"]');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="ai-turn-participant"]:not(.pending)').length >= 1, null, { timeout: 20000 });
    const mine = await storedAnswer(key);
    assert.equal(mine.text, "I changed my bank mainly because of the charges.");
    assert.equal(mine.originalText, "I changed my bank mainly because", "what speech-to-text heard is kept beside the respondent's correction");
    assert.equal(mine.decision.transcript.corrected, true);
    await p.reload();
    await p.waitForSelector('[data-testid="ai-chat"]', { timeout: 20000 });
    await p.waitForTimeout(500);
    assert.equal(await p.inputValue('[data-testid="ai-input"]'), "", "once sent, nothing is kept in the browser");
    ok("the respondent finished the sentence and sent it; the speech-to-text original is stored beside the correction; nothing lingers after sending");
    await ctx.close();
  });
}

if (want(5)) {
  console.log("\n5 — tap-to-talk: stop the voice, listen again, the speaking language, a correction");
  const { link, key } = await launch();
  await withMic(wav("tap", [["silence", 2], ["speech", 40], ["silence", 60]]), async (browser) => {
    const { ctx, p, answers } = await respondent(browser, { quietVoice: true, speech: [{ text: "Maine bank badla kyunki charges zyada the" }] });
    const hints = [];
    p.on("request", (r) => { if (/\/api\/ai-interview\/transcribe$/.test(r.url())) hints.push(r.headers()["x-speech-language"] ?? ""); });
    /* no study voice here: the question is read by the browser's own voice (the stand-in above records what it is given) */
    await p.route("**/api/ai-interview/speak", (route) => route.fulfill({ status: 501, contentType: "application/json", body: "{}" }));
    await start(p, link, "voice");
    await p.waitForSelector('[data-testid="ai-stop-voice"]', { timeout: 15000 });
    await p.waitForFunction(() => window.__spoken.length >= 1, null, { timeout: 10000 });
    const spokenBefore = await p.evaluate(() => window.__spoken.length);
    assert.ok(spokenBefore >= 1, "the question was read aloud");
    const turnsBefore = await p.$$eval('[data-testid^="ai-turn-"]', (e) => e.length);
    await p.click('[data-testid="ai-stop-voice"]');
    await p.waitForSelector('[data-testid="ai-stop-voice"]', { state: "detached", timeout: 5000 });
    assert.ok(await p.evaluate(() => (window.__cancelled ?? 0) >= 1), "the voice was stopped");
    assert.equal(await p.$$eval('[data-testid^="ai-turn-"]', (e) => e.length), turnsBefore);
    assert.equal(answers.length, 0);
    ok("“Stop the voice” stops the reading; the question stays and the interview does not move");
    await p.click('[data-testid="ai-listen-again"]');
    await p.waitForSelector('[data-testid="ai-stop-voice"]', { timeout: 5000 });
    assert.equal(await p.evaluate(() => window.__spoken.length), spokenBefore + 1, "the same question is read again");
    assert.equal(await p.$$eval('[data-testid^="ai-turn-"]', (e) => e.length), turnsBefore);
    ok("“Listen again” reads the same question again; still no new turn");
    await p.click('[data-testid="ai-stop-voice"]');
    await p.selectOption('[data-testid="ai-speech-language"]', "hi");
    await p.click('[data-testid="ai-rec-start"]');
    await p.waitForSelector('[data-testid="ai-rec-stop"]', { timeout: 10000 });
    await p.waitForTimeout(2500);
    await p.click('[data-testid="ai-rec-stop"]');
    await p.waitForFunction(() => (document.querySelector('[data-testid="ai-input"]')?.value ?? "").includes("Maine bank badla"), null, { timeout: 20000 });
    assert.deepEqual(hints, ["hi"], "speech-to-text was told the language the respondent chose");
    await p.fill('[data-testid="ai-input"]', "Maine bank badla kyunki charges bahut zyada the");
    await p.click('[data-testid="ai-send"]');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="ai-turn-participant"]:not(.pending)').length >= 1, null, { timeout: 20000 });
    const mine = await storedAnswer(key);
    assert.equal(mine.text, "Maine bank badla kyunki charges bahut zyada the");
    assert.equal(mine.originalText, "Maine bank badla kyunki charges zyada the");
    const tr = mine.decision.transcript;
    assert.deepEqual({ language: tr.language, from: tr.languageFrom, corrected: tr.corrected, status: tr.englishStatus }, { language: "hi", from: "chosen", corrected: true, status: "final" });
    const shown = await participantTurns(p);
    assert.ok(shown[0].english.length > 20, "romanised Hindi the respondent said was Hindi is read into English too");
    ok("the respondent chose Hindi: speech-to-text was told so, the corrected words are the answer, the first hearing is kept, the English is beside it");
    await ctx.close();
  });
}

if (want(6)) {
  console.log("\n6 — a 63-second unbroken answer (takes about 80 seconds)");
  const { link, key } = await launch();
  await withMic(wav("long", [["silence", 9], ["speech", 63], ["silence", 60]]), async (browser) => {
    const { ctx, p, answers } = await respondent(browser, { speech: [{ text: "First minute of a long answer about fees, branches and the app," }, { text: "and the last few seconds of it. That's all." }] });
    const durations = [];
    p.on("request", (r) => { if (/\/api\/ai-interview\/transcribe$/.test(r.url())) durations.push(Number(r.headers()["x-duration-ms"])); });
    await start(p, link, "conversation");
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="ai-turn-participant"]:not(.pending)').length >= 1, null, { timeout: 110000 });
    assert.equal(durations.length, 2, `two pieces of audio: ${durations}`);
    assert.ok(durations[0] >= 60_000, `the piece closed at the 60 s limit kept all of its audio (${durations[0]} ms; it was cut to about 59.6 s before)`);
    assert.equal(answers.length, 1);
    assert.match(answers[0].input.text, /^First minute.*That's all\.$/);
    await storedAnswer(key);
    assert.equal((await stored(key)).filter((t) => t.speaker === "participant").length, 1);
    ok(`one answer of two pieces; the first piece is ${durations[0]} ms long — nothing trimmed where the detector cut a voice that was still going`);
    await ctx.close();
  });
}

assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(" | ")}`);
ok("no page errors");
console.log(`\n${passed} checks passed`);
