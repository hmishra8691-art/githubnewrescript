import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { QualStudy } from "@rescript/schema";
import { transcriptInfoOf, ENGLISH_RULES } from "@rescript/engine";
import { memoryStore, resetMemoryStore } from "./memoryStore.ts";
import { begin, provisionalEnglish, resume, turn, AiInterviewError, type Deps, type ModelCaller } from "./service.ts";

/*
 * TWO TRANSCRIPTS OF ONE ANSWER (2027-01-01), without Next or a database: the respondent's own words are what is
 * stored as the answer; the English reading is made beside them, says its status, is shown to the respondent only
 * when the study says so, and is never what the moderator is given as the answer.
 */

let clock = Date.parse("2027-01-01T10:00:00Z");
const guide = (ai: Record<string, unknown> = {}, language = "en") => QualStudy.parse({
  kind: "interview", title: "Banking", durationMinutes: 15, objectives: ["Why people switch banks"],
  consent: { statement: "Taking part is voluntary." },
  sections: [
    { id: "s1", title: "Intro", kind: "opening", script: "Thanks for joining." },
    { id: "s2", title: "Switching", questions: [{ id: "s2q1", text: "Why did you change your bank?" }, { id: "s2q2", text: "What do you like about the new one?" }] },
    { id: "s3", title: "Close", kind: "closing", questions: [{ id: "s3q1", text: "Anything else?" }] },
  ],
  aiModeration: { modes: ["text", "voice"], languages: [language, "hi"], ...ai },
});

const calls: { system: string[]; user: string }[] = [];
const model = (over: { english?: string | "fail" | "hang" } = {}): ModelCaller => async (req, o) => {
  calls.push({ system: [...req.system], user: req.user });
  if (req.system[0] === ENGLISH_RULES) {
    if (over.english === "fail") return { failed: "503" };
    if (over.english === "hang") return new Promise(() => {});
    return { value: { english: over.english ?? "I changed my bank because the charges were too high." }, costUsd: 0.002 };
  }
  return { value: o.fake(), costUsd: 0.01 };
};
function deps(m: ModelCaller | null = model()): Deps & { store: ReturnType<typeof memoryStore> } {
  return { store: memoryStore(() => clock), model: m, now: () => clock, newToken: () => randomBytes(32).toString("hex"), hash: async (t) => createHash("sha256").update(t).digest("hex") };
}
beforeEach(() => { resetMemoryStore(); calls.length = 0; clock = Date.parse("2027-01-01T10:00:00Z"); });
const start = async (d: ReturnType<typeof deps>, g = guide(), mode = "voice", language = "en") => {
  const st = d.store.launch(g, { title: "Banking" }).study;
  const b = await begin(d, { token: st.linkToken, consent: { agreed: true }, screener: {}, mode, language });
  assert.equal(b.kind, "started");
  return { st, token: (b as { sessionToken: string }).sessionToken, lastSeq: (b as { interview: { lastSeq: number } }).interview.lastSeq };
};
const HINDI = "मैंने अपना बैंक इसलिए बदला क्योंकि charges बहुत ज़्यादा थे।";
const participantTurn = async (d: ReturnType<typeof deps>, st: { id: string }) => {
  const s = d.store.sessionsOf(st.id)[0];
  return (await d.store.turns(s.id)).filter((t) => t.speaker === "participant").at(-1)!;
};

test("a Hindi answer in an English interview: the Hindi is the stored answer; the English is beside it, final, with the language and how it is known", async () => {
  const d = deps();
  const { st, token, lastSeq } = await start(d);
  const out = await turn(d, { sessionToken: token, afterSeq: lastSeq, input: { kind: "answer", text: HINDI }, original: HINDI, spoken: { language: "hi", from: "detected" } });
  const stored = await participantTurn(d, st);
  assert.equal(stored.text, HINDI, "the respondent's own words are the answer");
  assert.equal(stored.language, "hi", "the turn's language is the language spoken, not the interview's");
  assert.equal(stored.translation ?? null, null, "the guide-language translation field is not borrowed for this");
  const info = transcriptInfoOf(stored.decision)!;
  assert.deepEqual({ source: info.source, language: info.language, from: info.languageFrom, status: info.englishStatus }, { source: "speech", language: "hi", from: "detected", status: "final" });
  assert.equal(info.english, "I changed my bank because the charges were too high.");
  /* the respondent sees both (the study shows the English by default) */
  const shown = out.interview.turns.find((t) => t.speaker === "participant")!;
  assert.equal(shown.text, HINDI); assert.equal(shown.english, info.english); assert.equal(shown.language, "hi");
  /* the moderator was given the Hindi, and the translation call was separate and carried nothing but the answer */
  const english = calls.find((c) => c.system[0] === ENGLISH_RULES)!;
  assert.ok(english.user.includes("charges"), "the answer is what is translated");
  assert.ok(!english.system.join(" ").includes("Why people switch banks"), "the study's guide is not sent with a translation");
  const moderator = calls.find((c) => c.system[0] !== ENGLISH_RULES);
  assert.ok(!moderator || !moderator.user.includes("I changed my bank because"), "the English reading is never fed to the moderator as the answer");
  /* a reload shows the same two transcripts */
  const again = await resume(d, token);
  assert.equal(again.interview.turns.find((t) => t.speaker === "participant")!.english, info.english);
});

test("the study's choice: record keeps the English for the team and does not show it; off makes none and calls nothing", async () => {
  const d = deps();
  const a = await start(d, guide({ englishTranslation: "record" }));
  const out = await turn(d, { sessionToken: a.token, afterSeq: a.lastSeq, input: { kind: "answer", text: HINDI }, original: HINDI, spoken: { language: "hi", from: "chosen" } });
  assert.equal(out.interview.turns.find((t) => t.speaker === "participant")!.english, undefined, "not shown to the respondent");
  const info = transcriptInfoOf((await participantTurn(d, a.st)).decision)!;
  assert.equal(info.englishStatus, "final"); assert.equal(info.languageFrom, "chosen"); assert.ok(info.english);
  await assert.rejects(provisionalEnglish(d, { sessionToken: a.token, text: HINDI, language: "hi" }), (e: AiInterviewError) => e.code === "english_off");

  resetMemoryStore(); calls.length = 0;
  const d2 = deps();
  const b = await start(d2, guide({ englishTranslation: "off" }));
  await turn(d2, { sessionToken: b.token, afterSeq: b.lastSeq, input: { kind: "answer", text: HINDI }, original: HINDI, spoken: { language: "hi" } });
  const off = transcriptInfoOf((await participantTurn(d2, b.st)).decision)!;
  assert.equal(off.englishStatus, "off"); assert.equal(off.english, undefined);
  assert.equal(calls.filter((c) => c.system[0] === ENGLISH_RULES).length, 0);
});

test("an English answer needs no reading; a typed one says typed; a corrected transcript keeps what speech-to-text heard", async () => {
  const d = deps();
  const { st, token, lastSeq } = await start(d);
  const o1 = await turn(d, { sessionToken: token, afterSeq: lastSeq, input: { kind: "answer", text: "The fees were too high and the app kept crashing on me." }, original: "The fees were two high and the app kept crashing on me.", spoken: { language: "en", from: "detected", unread: 1 } });
  const t1 = await participantTurn(d, st);
  const i1 = transcriptInfoOf(t1.decision)!;
  assert.deepEqual({ status: i1.englishStatus, corrected: i1.corrected, unread: i1.unreadPieces, source: i1.source }, { status: "not_needed", corrected: true, unread: 1, source: "speech" });
  assert.equal(t1.originalText, "The fees were two high and the app kept crashing on me.");
  assert.equal(calls.filter((c) => c.system[0] === ENGLISH_RULES).length, 0, "no translation call for English");
  assert.equal(o1.interview.turns.find((t) => t.speaker === "participant")!.unread, 1);
  await turn(d, { sessionToken: token, afterSeq: o1.interview.lastSeq, input: { kind: "answer", text: "It is simple to use." } });
  const i2 = transcriptInfoOf((await participantTurn(d, st)).decision)!;
  assert.deepEqual({ source: i2.source, from: i2.languageFrom, status: i2.englishStatus }, { source: "typed", from: "interview", status: "not_needed" });
});

test("a translation that fails or never answers does not hold the answer back: the turn is recorded, and says the English was not made", async () => {
  for (const mode of ["fail", "hang"] as const) {
    resetMemoryStore();
    const d = deps(model({ english: mode }));
    const { st, token, lastSeq } = await start(d);
    const timers: (() => void)[] = [];
    const real = globalThis.setTimeout;
    /* the budget's timer fires at once in the "hang" case (nothing else in a turn uses a timer) */
    if (mode === "hang") (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void) => { timers.push(fn); queueMicrotask(fn); return 0; }) as never;
    let out;
    try { out = await turn(d, { sessionToken: token, afterSeq: lastSeq, input: { kind: "answer", text: HINDI }, original: HINDI, spoken: { language: "hi", from: "detected" } }); }
    finally { globalThis.setTimeout = real; }
    const stored = await participantTurn(d, st);
    assert.equal(stored.text, HINDI);
    assert.equal(transcriptInfoOf(stored.decision)!.englishStatus, "failed", mode);
    const shown = out.interview.turns.find((t) => t.speaker === "participant")!;
    assert.equal(shown.english, undefined); assert.equal(shown.englishStatus, "failed");
    assert.ok(out.interview.turns.at(-1)!.speaker === "moderator", "the interview went on");
  }
});

test("the provisional reading of a held piece: made for words in another language, not for English, and nothing is written", async () => {
  const d = deps();
  const { st, token } = await start(d);
  const before = (await d.store.turns(d.store.sessionsOf(st.id)[0].id)).length;
  assert.deepEqual(await provisionalEnglish(d, { sessionToken: token, text: "charges बहुत ज़्यादा थे", language: "hi" }), { status: "ok", english: "I changed my bank because the charges were too high." });
  assert.deepEqual(await provisionalEnglish(d, { sessionToken: token, text: "The charges were too high", language: "en" }), { status: "not_needed" });
  assert.deepEqual(await provisionalEnglish(d, { sessionToken: token, text: "   " }), { status: "not_needed" });
  assert.equal((await d.store.turns(d.store.sessionsOf(st.id)[0].id)).length, before);
  const none = deps(null);
  const s2 = await start(none);
  assert.deepEqual(await provisionalEnglish(none, { sessionToken: s2.token, text: HINDI, language: "hi" }), { status: "unavailable" });
});

test("a Devanagari answer typed in an English interview is read into English too — the script says what the tag does not", async () => {
  const d = deps();
  const { st, token, lastSeq } = await start(d, guide(), "text");
  await turn(d, { sessionToken: token, afterSeq: lastSeq, input: { kind: "answer", text: HINDI } });
  const info = transcriptInfoOf((await participantTurn(d, st)).decision)!;
  assert.deepEqual({ source: info.source, status: info.englishStatus }, { source: "typed", status: "final" });
});

test("an interview held in Hindi with an English guide: one English reading, whichever call made it — the moderator's own translation is reused, not paid for twice", async () => {
  const d = deps();
  const { st, token, lastSeq } = await start(d, guide(), "voice", "hi");
  await turn(d, { sessionToken: token, afterSeq: lastSeq, input: { kind: "answer", text: HINDI }, original: HINDI, spoken: { language: "hi", from: "chosen" } });
  const stored = await participantTurn(d, st);
  const info = transcriptInfoOf(stored.decision)!;
  assert.equal(info.englishStatus, "final");
  const separate = calls.filter((c) => c.system[0] === ENGLISH_RULES).length;
  if (stored.translation) { assert.equal(info.english, stored.translation); assert.equal(separate, 0); }
  else assert.equal(separate, 1);
});
