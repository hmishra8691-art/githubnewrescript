/**
 * THE ANALYSIS OF ONE SESSION (2026-12-10): what the model is sent, and — the point of the module — what is kept
 * of what it sends back. Each test gives the checker a reply a model could plausibly write and asserts what
 * survives: a statement with no turn behind it, a quote that is not in the turn, the moderator's words as evidence,
 * someone else's turn as one person's opinion, a head-count the evidence does not bear out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { analysisFingerprint, analysisWindows, fakeSessionAnalysis, locateSpokenQuote, quoteText, readSessionAnalysis, sessionAnalysisInput, sessionAnalysisPrompt, sessionCombinePrompt, type SessionSource } from "./sessionAnalysis.js";

const seg = (id: string, speaker: string, start: number, text: string) => ({ id, speaker, start, end: start + 5, text });
const SRC: SessionSource = {
  title: "Pack test group",
  objectives: ["Understand reactions to the new pack"],
  speakers: { Moderator: { role: "moderator" }, P1: { role: "participant" }, P2: { role: "participant" }, P3: { role: "participant" } },
  segments: [
    seg("l1", "Moderator", 4, "Welcome. What do you think of the new pack?"),
    seg("l2", "P1", 12, "I like the colours, but it is harder to open than the old one."),
    seg("l3", "P2", 20, "It's easier to recycle — that matters to me. Call me on 07700 900123 if you need."),
    seg("l4", "Moderator", 31, "Would you pay more for it?"),
    seg("l5", "P1", 36, "No, not a penny more. The price is already too high."),
    seg("l6", "P3", 44, "I would pay a little more if it kept the food fresh for longer."),
    seg("l7", "P2", 52, "I agree with P3, freshness is the main thing."),
    seg("l8", "P3", 60, ""),
  ],
};
const input = () => sessionAnalysisInput(SRC, { names: [] });
const c = (text: string, ...evidence: number[]) => ({ text, evidence });
const reply = (patch: Record<string, unknown> = {}) => ({ summary: { mainPoints: [], conflicts: [], unexpected: [] }, participants: [], themes: [], findings: [], conclusions: [], recommendations: [], ...patch });

test("what the model is sent: numbered turns, who is the moderator, the time, redacted, fenced; empty turns left out", () => {
  const i = input();
  assert.deepEqual(i.turns.map((t) => [t.n, t.id, t.speaker, t.role]), [[1, "l1", "Moderator", "moderator"], [2, "l2", "P1", "participant"], [3, "l3", "P2", "participant"], [4, "l4", "Moderator", "moderator"], [5, "l5", "P1", "participant"], [6, "l6", "P3", "participant"], [7, "l7", "P2", "participant"]]);
  assert.deepEqual(i.participants, ["P1", "P2", "P3"]);
  const p = sessionAnalysisPrompt(i, i.turns, { nonce: "abc123" });
  assert.match(p, /TRANSCRIPT-abc123\n1 \| Moderator \(moderator\) \| 0:04 \| Welcome\./);
  assert.match(p, /3 \| P2 \| 0:20 \| It's easier to recycle/);
  assert.ok(!p.includes("07700 900123"), "a phone number does not leave");
  assert.match(p, /Understand reactions to the new pack/);
  assert.equal((p.match(/TRANSCRIPT-abc123/g) ?? []).length, 3, "named once, then the two fence lines");
  /* a transcript with no speaker roles: a speaker called Moderator / Interviewer is still the moderator */
  assert.equal(sessionAnalysisInput({ title: "t", segments: [seg("a", "Interviewer", 0, "Why?"), seg("b", "Speaker 1", 3, "Because.")] }).turns[0].role, "moderator");
});

test("kept: a statement with participants' turns behind it — with who said it counted here, and each turn's speaker and time", () => {
  const a = readSessionAnalysis(reply({ findings: [c("Freshness matters more than price to some.", 6, 7, 4)], summary: { mainPoints: [c("The pack's colours were liked.", 2)], conflicts: [c("Willingness to pay more differs.", 5, 6)], unexpected: [] } }), input());
  assert.deepEqual(a.findings[0].evidence.map((e) => [e.n, e.turn, e.speaker, e.start]), [[6, "l6", "P3", 44], [7, "l7", "P2", 52]], "the moderator's turn is not evidence");
  assert.deepEqual(a.findings[0].speakers, ["P2", "P3"]);
  assert.deepEqual(a.summary.conflicts[0].speakers, ["P1", "P3"]);
  assert.deepEqual(a.heldBack, []);
  assert.deepEqual(a.counts, { turns: 7, participantTurns: 5, participants: 3, words: a.counts.words, durationSeconds: 48 });
});

test("held back: no evidence, evidence that does not exist, the moderator's words only — each with its reason", () => {
  const a = readSessionAnalysis(reply({ findings: [c("Everyone loved the brand."), c("People want a smaller size.", 99), c("The session was about the new pack.", 1, 4), c("Opening the pack is hard.", 2)] }), input());
  assert.deepEqual(a.findings.map((f) => f.text), ["Opening the pack is hard."]);
  assert.deepEqual(a.heldBack.map((h) => [h.section, h.reason]), [["findings", "it cites no turn of the transcript"], ["findings", "it cites no turn of the transcript"], ["findings", "it rests only on the moderator's words"]]);
  assert.equal(a.heldBack[0].text, "Everyone loved the brand.");
});

test("a head-count in a sentence is kept only when the evidence bears it out", () => {
  const a = readSessionAnalysis(reply({ findings: [c("Three participants would pay more.", 6, 7), c("Two participants put freshness first.", 6, 7), c("3 of 3 participants like the colours.", 2)] }), input());
  assert.deepEqual(a.findings.map((f) => f.text), ["Two participants put freshness first."]);
  assert.match(a.heldBack[0].reason, /says Three people but its evidence is from 2/);
  assert.match(a.heldBack[1].reason, /says 3 people but its evidence is from 1/);
});

test("participant-wise: a statement about one person must rest on that person's own turns; someone the model invents is not listed", () => {
  const a = readSessionAnalysis(reply({ participants: [
    { speaker: "P1", sentiment: "mixed", opinions: [c("Likes the colours.", 2), c("Thinks freshness is the main thing.", 7)], experiences: [], concerns: [c("Finds the pack harder to open; says the price is too high.", 2, 5, 6)], quotes: [{ turn: 5, quote: "not a penny more" }, { turn: 6, quote: "I would pay a little more" }] },
    { speaker: "P9", sentiment: "positive", opinions: [c("Loves it.", 2)], experiences: [], concerns: [], quotes: [] },
  ] }), input());
  const p1 = a.participants.find((p) => p.speaker === "P1")!;
  assert.deepEqual(p1.opinions.map((o) => o.text), ["Likes the colours."]);
  assert.deepEqual(p1.concerns[0].evidence.map((e) => e.n), [2, 5], "P3's turn is dropped from P1's evidence");
  assert.equal(p1.quotes.length, 1);
  assert.equal(p1.sentiment, "mixed");
  assert.deepEqual([p1.turns, p1.words > 15], [2, true]);
  assert.ok(a.heldBack.some((h) => /about P1 but cites only other people's turns/.test(h.reason)));
  assert.ok(a.heldBack.some((h) => /given as P1's words but the turn is P3's/.test(h.reason)));
  assert.ok(a.heldBack.some((h) => h.section === "participants" && h.text === "P9"));
  /* everyone who spoke is listed, with what is counted; nothing is interpreted for those the model left out */
  assert.deepEqual(a.participants.map((p) => p.speaker), ["P1", "P2", "P3"]);
  const p3 = a.participants.find((p) => p.speaker === "P3")!;
  assert.deepEqual([p3.opinions.length, p3.turns], [0, 1]);
  assert.equal(Math.round(a.participants.reduce((n, p) => n + p.shareOfTalk, 0)), 100);
});

test("a quote is the words of the turn, found whatever the quote marks and spacing — or it is held back, never repaired", () => {
  assert.deepEqual(locateSpokenQuote("It's easier to recycle — that matters to me.", "it’s  easier to recycle - that matters"), { start: 0, end: 37 });
  assert.deepEqual(locateSpokenQuote("Far too high. Really.", "far too high"), { start: 0, end: 13 }, "the full stop that closes it comes with it");
  assert.equal(locateSpokenQuote("It is harder to open.", "It is much harder to open"), null, "a word added");
  assert.equal(locateSpokenQuote("Yes.", "Yes"), null, "too short to be a quote");
  const a = readSessionAnalysis(reply({ themes: [{ name: "Price", kind: "pain_point", sentiment: "negative", agreement: "agree", points: [c("The price is felt to be too high.", 5)], quotes: [{ turn: 5, quote: "The price is already too high." }, { turn: 5, quote: "The price is far too high for what you get." }, { turn: 4, quote: "Would you pay more for it?" }, { turn: 3, quote: "Call me on [phone] if you need" }] }] }), input());
  const t = a.themes[0];
  assert.equal(t.quotes.length, 2);
  assert.equal(quoteText(t.quotes[0], SRC.segments), "The price is already too high.");
  /* a quote that runs through a redaction points at the original: shown whole to someone who may see it, redacted to someone who may not */
  assert.equal(quoteText(t.quotes[1], SRC.segments), "Call me on 07700 900123 if you need.");
  assert.ok(!quoteText(t.quotes[1], SRC.segments, { redact: true }).includes("07700"));
  assert.deepEqual(a.heldBack.map((h) => h.reason), ["these words are not in turn 5", "it quotes the moderator"]);
});

test("themes: who is in a theme is counted from its evidence; one voice is not agreement; a theme with nothing behind it is dropped", () => {
  const a = readSessionAnalysis(reply({ themes: [
    { name: "Freshness", kind: "unmet_need", sentiment: "positive", agreement: "agree", points: [c("Keeping food fresh for longer is worth paying for.", 6, 7)], quotes: [{ turn: 7, quote: "freshness is the main thing" }] },
    { name: "Opening", kind: "pain_point", sentiment: "negative", agreement: "agree", points: [c("The pack is harder to open.", 2)], quotes: [] },
    { name: "Brand love", kind: "positive", sentiment: "positive", agreement: "agree", points: [c("Everyone loves the brand.")], quotes: [] },
  ] }), input());
  assert.deepEqual(a.themes.map((t) => [t.name, t.speakers.join(","), t.agreement]), [["Freshness", "P2,P3", "agree"], ["Opening", "P1", "one_voice"]]);
  assert.ok(a.heldBack.some((h) => h.section === "themes" && h.text === "Brand love"));
});

test("a recommendation stands only on findings that were kept, and carries their evidence", () => {
  const a = readSessionAnalysis(reply({ findings: [c("Nobody likes it."), c("The pack is harder to open.", 2), c("Freshness is worth paying for.", 6, 7)], recommendations: [{ text: "Fix the opening.", findings: [2] }, { text: "Rebrand.", findings: [1] }, { text: "Lead with freshness.", findings: [3, 9] }, { text: "Do something.", findings: [] }] }), input());
  assert.deepEqual(a.findings.length, 2);
  assert.deepEqual(a.recommendations.map((r) => [r.text, r.findings, r.evidence.map((e) => e.n)]), [["Fix the opening.", [1], [2]], ["Lead with freshness.", [2], [6, 7]]]);
  assert.equal(a.heldBack.filter((h) => h.section === "recommendations").length, 2);
});

test("anything that is not the shape asked for yields an empty analysis, not an error", () => {
  for (const raw of [null, "sorry", [], { summary: "x", participants: "y", themes: [null, 3], findings: [{ text: 5 }], recommendations: {} }]) {
    const a = readSessionAnalysis(raw, input());
    assert.deepEqual([a.findings.length, a.themes.length, a.recommendations.length, a.participants.length], [0, 0, 0, 3]);
  }
});

test("a long session is read in parts, cut between turns, and the parts are combined without the transcript", () => {
  const long: SessionSource = { title: "Long", segments: Array.from({ length: 300 }, (_, i) => seg(`l${i + 1}`, i % 3 === 0 ? "Moderator" : `P${(i % 2) + 1}`, i * 10, `Turn ${i + 1} ${"word ".repeat(60)}`)) };
  const i = sessionAnalysisInput(long);
  const w = analysisWindows(i, 20_000);
  assert.ok(w.length >= 4);
  assert.deepEqual(w.flat().map((t) => t.n), i.turns.map((t) => t.n), "every turn is in exactly one part, in order");
  assert.ok(w.every((part) => part.reduce((n, t) => n + t.red.text.length + 24, 0) <= 20_000 + 400));
  assert.equal(analysisWindows(input()).length, 1);
  const part = sessionAnalysisPrompt(i, w[1], { nonce: "n", part: { index: 2, of: w.length } });
  assert.match(part, /part 2 of/); assert.match(part, new RegExp(`\\n${w[1][0].n} \\| `));
  const combine = sessionCombinePrompt(i, [reply(), reply()], { nonce: "n" });
  assert.match(combine, /you do not have the transcript/); assert.ok(!combine.includes("word word"));
});

test("the stand-in model's output passes the same check, and a changed transcript has a different fingerprint", () => {
  const i = input();
  const a = readSessionAnalysis(fakeSessionAnalysis(i), i);
  assert.deepEqual(a.heldBack, []);
  assert.ok(a.participants.every((p) => p.opinions.length >= 1 && p.quotes.length === 1) && a.themes.length === 1 && a.findings.length === 1 && a.recommendations.length === 1);
  const f = analysisFingerprint(SRC.segments);
  assert.equal(f, analysisFingerprint(SRC.segments.map((s) => ({ ...s }))));
  assert.notEqual(f, analysisFingerprint(SRC.segments.map((s) => (s.id === "l5" ? { ...s, text: "Yes, gladly." } : s))));
});
