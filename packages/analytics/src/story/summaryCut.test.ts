import { test } from "node:test";
import assert from "node:assert/strict";
import { planStory } from "./fixture.js";
import { summaryCut, summaryCutFitted, trimNarration, type ClipOffer } from "./summaryCut.js";
import { voiceoverFor } from "./qa.js";
import { composeReport } from "./qa.js";
import { REPORT_FONTS, createMeasurer } from "./measure.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FONT_DIR = fileURLToPath(new URL("../../../../apps/studio/public/report-fonts/", import.meta.url));
const measurer = createMeasurer(REPORT_FONTS.map((f) => ({ family: f.family, weight: f.weight, data: readFileSync(FONT_DIR + f.file) })));

const story = planStory();
const numbersIn = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []);

test("narration is cut at sentence ends and the first sentence is always whole", () => {
  assert.deepEqual(trimNarration("One two three. Four five six seven. Eight.", 5), { text: "One two three.", trimmed: true });
  assert.deepEqual(trimNarration("One two three. Four five.", 5), { text: "One two three. Four five.", trimmed: false });
  assert.deepEqual(trimNarration("A very long first sentence that runs past the limit.", 3), { text: "A very long first sentence that runs past the limit.", trimmed: false });
  assert.equal(trimNarration("Up 4.5 points. Next.", 3).text, "Up 4.5 points.", "a decimal point is not a sentence end");
  assert.equal(trimNarration("Female highest (3.38), Male lowest (2.50). Female (3.38) vs. Male (2.50) is a strong effect. More.", 15).text, "Female highest (3.38), Male lowest (2.50). Female (3.38) vs. Male (2.50) is a strong effect.");
  assert.deepEqual(trimNarration("   ", 10), { text: "", trimmed: false });
});

test("a two-minute cut: fits the length, keeps title, summary and close, leaves method and sample out, says why", () => {
  const cut = summaryCut(story);
  assert.equal(cut.target, 120);
  assert.ok(cut.seconds <= 120, `${cut.seconds} s`);
  const kinds = cut.scenes.map((s) => s.kind);
  assert.equal(kinds[0], "title");
  assert.ok(kinds.includes("summary"));
  assert.ok(kinds.some((k) => k === "finding" || k === "comparison" || k === "statistic" || k === "hypotheses"), kinds.join());
  for (const k of ["method", "sample", "objective"]) assert.ok(!kinds.includes(k as never), `${k} is not in a summary`);
  const full = story.scenes.filter((s) => s.section === "main");
  assert.ok(cut.scenes.length < full.length);
  for (const s of full) assert.ok(cut.scenes.some((x) => x.sceneId === s.id) || cut.dropped.some((d) => d.sceneId === s.id) || s.kind === "title" || s.kind === "closing", `${s.kind} “${s.title}” is neither kept nor explained`);
  assert.ok(cut.dropped.some((d) => /a summary says what was found, not how/.test(d.why)));
  /* the order is the story's own */
  const idx = cut.scenes.map((s) => story.scenes.findIndex((x) => x.id === s.sceneId));
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b));
  assert.equal(cut.report.design.video.targetDurationSec, 120);
  assert.equal(cut.report.design.video.narration, true);
  assert.deepEqual(cut.report.outputs, { pptx: false, video: true });
});

test("nothing is reworded: every narration is a prefix of the scene's own words, so no number is new", () => {
  const cut = summaryCut(story);
  for (const s of cut.report.scenes) {
    const original = story.scenes.find((x) => x.id === s.id)!;
    const own = voiceoverFor(original).replace(/\s+/g, " ").trim();
    assert.ok(own.startsWith(s.voiceover!), `“${s.voiceover}” is not the start of “${own}”`);
    const allowed = new Set(numbersIn(own));
    for (const n of numbersIn(s.voiceover!)) assert.ok(allowed.has(n), `${n} is not in the scene`);
    /* the scene itself is untouched apart from what is said and for how long */
    const { voiceover: _v, duration: _d, ...rest } = s; const { voiceover: _ov, duration: _od, ...orig } = original;
    assert.deepEqual(rest, orig);
  }
});

test("a shorter length keeps fewer scenes, strongest evidence first", () => {
  const long = summaryCut(story, { seconds: 240 }), short = summaryCut(story, { seconds: 45 });
  assert.ok(short.scenes.length < long.scenes.length);
  assert.ok(short.seconds <= 45);
  assert.ok(short.dropped.some((d) => /over the 45 second length/.test(d.why)));
  assert.equal(summaryCut(story, { seconds: 5 }).target, 30, "the shortest summary is 30 seconds");
});

test("quotes: footage only with recorded consent and a timed recording; otherwise an anonymised card, or left out", () => {
  const finding = story.scenes.find((s) => s.kind === "finding" || s.kind === "comparison")!;
  const offers: ClipOffer[] = [
    { excerptId: "e1", quote: "It was simply too expensive for me.", speaker: "Maria Lopez", consent: { recording: true }, timed: true, hasMedia: true, sceneId: finding.id },
    { excerptId: "e2", quote: "I would not recommend it.", speaker: "John Smith", consent: { recording: false }, timed: true, hasMedia: true },
    { excerptId: "e3", quote: "The service was friendly.", speaker: "Ana", consent: { recording: true }, timed: false, hasMedia: true },
    { excerptId: "e4", quote: " " },
    { excerptId: "e5", quote: Array.from({ length: 45 }, (_, i) => `w${i}`).join(" "), consent: { recording: true }, timed: true, hasMedia: true },
    { excerptId: "e6", quote: "One more.", consent: null },
  ];
  const cut = summaryCut(story, { clips: offers, seconds: 180 });
  const by = Object.fromEntries(cut.clips.map((c) => [c.excerptId, c]));
  assert.equal(by.e1.mode, "footage");
  assert.equal(by.e1.shownAs, "card");
  assert.equal(by.e1.afterSceneId, finding.id);
  assert.equal(by.e2.mode, "card");
  assert.match(by.e2.reason, /no recording consent is recorded/);
  assert.equal(by.e3.mode, "card");
  assert.match(by.e3.reason, /no time range/);
  assert.equal(by.e4.mode, "skip");
  assert.match(by.e5.reason, /over 40 words/);
  assert.match(by.e6.reason, /at most 3 quotes/);
  /* names never appear: speakers are Participant 1, 2… */
  const text = JSON.stringify(cut.report);
  for (const name of ["Maria Lopez", "John Smith", "Ana\""]) assert.ok(!text.includes(name), name);
  const quoteScenes = cut.report.scenes.filter((s) => s.id.startsWith("quote-"));
  assert.equal(quoteScenes.length, 3);
  assert.equal(cut.report.scenes[cut.report.scenes.findIndex((s) => s.id === finding.id) + 1].id, "quote-e1");
  assert.equal(quoteScenes[0].voiceover, "Participant 1 said: It was simply too expensive for me.");
  assert.ok(cut.notes.some((n) => /footage is cut by the highlight reel, not by this video/.test(n)));
  assert.ok(cut.seconds <= 180);
  /* leaving unconsented quotes out altogether */
  const strict = summaryCut(story, { clips: offers, withoutConsent: "skip", seconds: 180 });
  assert.equal(strict.clips.find((c) => c.excerptId === "e2")!.mode, "skip");
  assert.ok(!JSON.stringify(strict.report).includes("I would not recommend it."));
  /* a name is shown only when asked for AND consent is recorded */
  const named = summaryCut(story, { clips: offers.slice(0, 2), showSpeakers: true, seconds: 180 });
  assert.ok(JSON.stringify(named.report).includes("Maria Lopez said:"));
  assert.ok(!JSON.stringify(named.report).includes("John Smith"));
});

test("the cut lays out as a video with no critical layout problem, quote cards included", () => {
  const cut = summaryCut(story, { clips: [{ excerptId: "e1", quote: "It was simply too expensive for me, and nobody explained why the price had gone up.", consent: { recording: false } }] });
  const composed = composeReport(cut.report, measurer, "video");
  assert.equal(composed.pages.length >= cut.report.scenes.length, true);
  assert.deepEqual(composed.qa.critical.map((c) => c.message), []);
});

test("held to its length on screen: reading time counts, so the fitted cut is shorter than the cut by ear", () => {
  const byEar = summaryCut(story);
  const fitted = summaryCutFitted(story, measurer);
  assert.equal(fitted.target, 120);
  assert.equal(fitted.fitted, true);
  assert.ok(fitted.videoSeconds <= 120, `${fitted.videoSeconds} s`);
  assert.ok(fitted.scenes.length <= byEar.scenes.length);
  assert.equal(fitted.report.design.video.targetDurationSec, 120);
  assert.ok(fitted.dropped.every((d) => !/over the \d+ second length/.test(d.why) || /over the 120 second length/.test(d.why)), "the reason names the length asked for");
  assert.ok(fitted.notes.some((n) => /counts the time each scene needs to be read as well as said/.test(n)));
  /* a length nothing fits says so and does not pretend */
  const tiny = summaryCutFitted(story, measurer, { seconds: 30 });
  if (!tiny.fitted) assert.ok(tiny.notes.some((n) => /over the 30 asked for/.test(n)));
  assert.ok(tiny.videoSeconds > 0);
});
