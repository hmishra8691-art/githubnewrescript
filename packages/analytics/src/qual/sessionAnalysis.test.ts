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

/* ---- 2026-12-10: a researcher's edits, and the analysis as a document ---- */

import { editSessionAnalysis, sessionAnalysisBlocks, sessionAnalysisMarkdown, sessionAnalysisSections, type SessionAnalysis } from "./sessionAnalysis.js";

const kept = (): SessionAnalysis => readSessionAnalysis(reply({
  summary: { mainPoints: [c("Colours liked; opening and price not.", 2, 5)], conflicts: [c("Paying more divided the group.", 5, 6)], unexpected: [] },
  participants: [{ speaker: "P1", sentiment: "mixed", opinions: [c("Likes the colours.", 2)], experiences: [], concerns: [c("Price too high.", 5)], quotes: [{ turn: 5, quote: "not a penny more" }] }],
  themes: [{ name: "Freshness", kind: "unmet_need", sentiment: "positive", agreement: "agree", points: [c("Freshness is worth paying for.", 6, 7)], quotes: [{ turn: 7, quote: "freshness is the main thing" }] }],
  findings: [c("The pack is harder to open.", 2), c("Freshness is worth paying for.", 6, 7), c("Price is felt to be too high.", 5)],
  conclusions: [c("Benefits matter more than looks.", 3, 6)],
  recommendations: [{ text: "Fix the opening.", findings: [1] }, { text: "Lead with freshness; hold the price.", findings: [2, 3] }],
}), input());
const done = (r: ReturnType<typeof editSessionAnalysis>) => { assert.ok(r.ok, r.ok ? "" : r.error); return r as Extract<typeof r, { ok: true }>; };

test("rewording a statement keeps its evidence and marks it edited; a quote cannot be reworded", () => {
  const a = kept();
  const r = done(editSessionAnalysis(a, { op: "text", path: "findings.0", text: "  Opening the new pack is  harder than before. " }));
  assert.deepEqual([r.analysis.findings[0].text, r.analysis.findings[0].edited, r.analysis.findings[0].evidence.map((e) => e.n)], ["Opening the new pack is harder than before.", true, [2]]);
  assert.equal(a.findings[0].edited, undefined, "the stored analysis is not changed in place");
  assert.equal(done(editSessionAnalysis(a, { op: "text", path: "findings.0", text: a.findings[0].text })).analysis.findings[0].edited, undefined, "the same words are not an edit");
  assert.equal(done(editSessionAnalysis(a, { op: "text", path: "participants.P1.concerns.0", text: "Finds it too dear." })).analysis.participants.find((p) => p.speaker === "P1")!.concerns[0].text, "Finds it too dear.");
  assert.equal(done(editSessionAnalysis(a, { op: "text", path: "themes.0.name", text: "Keeping food fresh" })).analysis.themes[0].name, "Keeping food fresh");
  assert.equal(done(editSessionAnalysis(a, { op: "text", path: "themes.0.points.0", text: "Longer freshness justifies a higher price." })).analysis.themes[0].points[0].edited, true);
  const q = editSessionAnalysis(a, { op: "text", path: "participants.P1.quotes.0", text: "not a single penny more" });
  assert.ok(!q.ok && /participant's own words/.test(q.error));
  for (const path of ["findings.9", "nowhere.0", "participants.P9.opinions.0", "themes.4.points.0"]) assert.equal(editSessionAnalysis(a, { op: "text", path, text: "x" }).ok, false, path);
  assert.equal(editSessionAnalysis(a, { op: "text", path: "findings.0", text: "   " }).ok, false);
});

test("removing a finding renumbers the rest; a recommendation that rested only on it goes too, and that is said", () => {
  const a = kept();
  const r = done(editSessionAnalysis(a, { op: "remove", path: "findings.0" }));
  assert.deepEqual(r.analysis.findings.map((f) => f.text), ["Freshness is worth paying for.", "Price is felt to be too high."]);
  assert.deepEqual(r.analysis.recommendations.map((x) => [x.text, x.findings]), [["Lead with freshness; hold the price.", [1, 2]]]);
  assert.match(r.note!, /1 recommendation rested only on that finding/);
  const r2 = done(editSessionAnalysis(a, { op: "remove", path: "findings.1" }));
  assert.deepEqual(r2.analysis.recommendations.map((x) => [x.findings, x.evidence.map((e) => e.n)]), [[[1], [2]], [[2], [5]]], "the evidence follows the findings that are left");
  assert.equal(r2.note, undefined);
  assert.equal(done(editSessionAnalysis(a, { op: "remove", path: "themes.0" })).analysis.themes.length, 0);
  assert.equal(done(editSessionAnalysis(a, { op: "remove", path: "participants.P1.quotes.0" })).analysis.participants.find((p) => p.speaker === "P1")!.quotes.length, 0);
  assert.equal(done(editSessionAnalysis(a, { op: "remove", path: "summary.conflicts.0" })).analysis.summary.conflicts.length, 0);
});

test("a researcher's own statement is marked as theirs; turns it cites must be participants' turns of this transcript", () => {
  const a = kept(), i = input();
  const plain = done(editSessionAnalysis(a, { op: "add", path: "conclusions", text: "The client should hear the freshness point first." }, i));
  assert.deepEqual([plain.analysis.conclusions[1].added, plain.analysis.conclusions[1].evidence.length], [true, 0]);
  const cited = done(editSessionAnalysis(a, { op: "add", path: "findings", text: "Recycling matters to one buyer.", evidence: ["l3", "l1", "nope"] }, i));
  assert.deepEqual([cited.analysis.findings[3].evidence.map((e) => e.n), cited.analysis.findings[3].speakers], [[3], ["P2"]], "the moderator's turn and a turn that does not exist are not its evidence");
  const none = editSessionAnalysis(a, { op: "add", path: "findings", text: "x", evidence: ["l1"] }, i);
  assert.ok(!none.ok && /participant's turn/.test(none.error));
  const rec = done(editSessionAnalysis(a, { op: "add", path: "recommendations", text: "Run a second group with older buyers." }, i));
  assert.deepEqual([rec.analysis.recommendations[2].added, rec.analysis.recommendations[2].findings], [true, []]);
  /* removing every finding does not take a researcher's own recommendation with it */
  let b = rec.analysis; for (let k = 0; k < 3; k++) b = done(editSessionAnalysis(b, { op: "remove", path: "findings.0" })).analysis;
  assert.deepEqual(b.recommendations.map((x) => x.text), ["Run a second group with older buyers."]);
  assert.equal(done(editSessionAnalysis(plain.analysis, { op: "text", path: "conclusions.1", text: "Lead with freshness." }, i)).analysis.conclusions[1].edited, undefined, "their own statement reworded is still just theirs");
});

test("the analysis as a document: every line with who and when, a researcher's hand marked; the same content as report blocks", () => {
  const i = input();
  let a = done(editSessionAnalysis(kept(), { op: "text", path: "findings.0", text: "Opening is harder." }, i)).analysis;
  a = done(editSessionAnalysis(a, { op: "add", path: "conclusions", text: "Hear the freshness point first." }, i)).analysis;
  const sections = sessionAnalysisSections(a, (q) => quoteText(q, SRC.segments));
  assert.deepEqual(sections.map((s) => s.heading), ["Summary of the discussion", "Key findings", "Themes", "Participant by participant", "Conclusions", "Recommendations"]);
  const md = sessionAnalysisMarkdown(sections);
  assert.match(md, /## Key findings\n\n1\. Opening is harder\. \(P1 0:12\) \[reworded by the researcher\]\n2\. Freshness is worth paying for\. \(P3 0:44; P2 0:52\)/);
  assert.match(md, /### Freshness\n\n_Unmet need · people agreed · 2 of 3: P2, P3_\n\n- Freshness is worth paying for\. \(P3 0:44; P2 0:52\)\n\n> “freshness is the main thing\.” — P2, 0:52/);
  assert.match(md, /### P1\n\n_2 turns, [\d.]+% of what participants said_\n\n- Opinion: Likes the colours\. \(P1 0:12\)\n- Concern: Price too high\. \(P1 0:36\)\n\n> “not a penny more\.” — P1, 0:36/);
  assert.match(md, /- Hear the freshness point first\. \[researcher's note\]/);
  assert.match(md, /- Lead with freshness; hold the price\. \(from findings 2, 3\)/);
  /* a participant the AI wrote nothing about is still listed, with what is counted */
  assert.match(md, /### P3\n\n_1 turn, /);
  const blocks = sessionAnalysisBlocks("Pack test group", a, (q) => quoteText(q, SRC.segments), { id: "t1", at: "2026-12-10T09:00:00Z", edited: true });
  assert.deepEqual(blocks.map((b) => [b.type, b.title ?? ""]), [["section", "Qualitative: Pack test group"], ["text", ""], ["text", "Summary of the discussion"], ["text", "Key findings"], ["text", "Themes"], ["text", "Participant by participant"], ["text", "Conclusions"], ["text", "Recommendations"]]);
  assert.match(blocks[1].markdown!, /3 participants, 5 participant turns\. Written by AI from the session's transcript on 2026-12-10, then edited by the researcher/);
  assert.match(blocks[1].markdown!, /not measurements of a population/);
  assert.ok(blocks[3].markdown!.startsWith("- 1. Opening is harder."), blocks[3].markdown);
  /* the report's text block reads #, bold, italic and - lists only: a theme is a ### heading, its note italic, its quote a list line */
  assert.match(blocks[4].markdown!, /### Freshness\n\n\*Unmet need · people agreed · 2 of 3: P2, P3\*\n\n- Freshness is worth paying for\. \(P3 0:44; P2 0:52\)\n\n- “freshness is the main thing\.” — P2, 0:52/);
  assert.ok(blocks.every((b) => !/^>|_\w/m.test(b.markdown ?? "")), "nothing the report's renderer would print raw");
  assert.equal(new Set(blocks.map((b) => b.id)).size, blocks.length);
});
