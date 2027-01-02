import { test } from "node:test";
import assert from "node:assert/strict";
import { TurnHold, type Verdict } from "./turnHold.ts";

/** a virtual clock: timers fire only when the test advances time */
function clock() {
  let t = 0; let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => { const k = ++id; timers.set(k, { at: t + ms, fn }); return k; },
    clearTimer: (k: unknown) => { timers.delete(k as number); },
    advance(ms: number) { const end = t + ms; for (;;) { const next = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; t = next[1].at; timers.delete(next[0]); next[1].fn(); } t = end; },
  };
}

const setup = (o: { consult?: (s: string) => Promise<Verdict>; question?: string } = {}) => {
  const c = clock();
  const sent: { text: string; pieces: number; reason: string }[] = [];
  const h = new TurnHold({ question: () => o.question ?? "Why did you choose this bank?", commit: (text, i) => sent.push({ text, pieces: i.pieces, reason: i.reason }), ...(o.consult ? { consult: o.consult } : {}), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  return { c, h, sent };
};

test("a thinking pause is not the end of the answer: pieces are joined and sent once, after the participant has finished", () => {
  const { c, h, sent } = setup();
  h.piece("Hmm, let me think", 1200, c.now());
  c.advance(2500);
  assert.equal(sent.length, 0, "the AI does not cut in 2.5 s into a thinking pause");
  h.speechStart();
  c.advance(4000);
  h.piece("Mainly the fees, and the app crashed a lot when I tried to pay bills on Fridays.", 4000, c.now());
  c.advance(1000);
  assert.equal(sent.length, 0, "a short pause after a complete sentence is still a thinking window");
  c.advance(2000);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].pieces, 2);
  assert.match(sent[0].text, /^Hmm, let me think Mainly the fees/);
});

test("speech starting again cancels a pending send; an unfinished sentence waits longer", () => {
  const { c, h, sent } = setup();
  h.piece("I switched because", 1000, c.now());
  c.advance(4000);
  assert.equal(sent.length, 0);
  h.speechStart();
  c.advance(20_000);
  assert.equal(sent.length, 0, "while they speak, nothing is sent however long it takes");
  h.piece("the branch near me closed.", 1500, c.now());
  c.advance(3000);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "I switched because the branch near me closed.");
});

test("'that's all' sends at once; 'I'm done' sends what was said; the cap stops any wait", () => {
  const a = setup();
  a.h.piece("The price, that's all", 900, a.c.now());
  assert.equal(a.sent.length, 1);
  const b = setup();
  b.h.piece("It was okay I guess", 900, b.c.now());
  b.h.commitNow();
  assert.equal(b.sent.length, 1);
  const c = setup();
  c.h.piece("um", 400, c.c.now());
  c.c.advance(15_001);
  assert.equal(c.sent.length, 1, "never left hanging past the cap");
});

test("the model can extend the wait (still talking) or shorten it (finished); a stale answer is ignored", async () => {
  let resolve!: (v: Verdict) => void;
  const x = setup({ consult: () => new Promise<Verdict>((r) => { resolve = r; }), question: "What matters most to you?" });
  x.h.piece("The price", 800, x.c.now());
  resolve("continuing"); await Promise.resolve(); await Promise.resolve();
  x.c.advance(4000);
  assert.equal(x.sent.length, 0, "the model said they are still forming the answer");
  x.c.advance(4000);
  assert.equal(x.sent.length, 1);

  const y = setup({ consult: () => new Promise<Verdict>((r) => { resolve = r; }), question: "What matters most to you?" });
  y.h.piece("The price", 800, y.c.now());
  resolve("complete"); await Promise.resolve(); await Promise.resolve();
  y.c.advance(1200);
  assert.equal(y.sent.length, 1, "finished: sent after a short grace");

  const z = setup({ consult: () => new Promise<Verdict>((r) => { resolve = r; }), question: "What matters most to you?" });
  z.h.piece("The price", 800, z.c.now());
  z.h.speechStart();
  resolve("complete"); await Promise.resolve(); await Promise.resolve();
  z.c.advance(5000);
  assert.equal(z.sent.length, 0, "they spoke again: the old verdict does not send the half answer");
});

/* ------------------------------------------------------------ 2027-01-01 */

test("ROOT CAUSE — a transcript that arrives while the participant is already saying the next sentence does not end the answer", () => {
  const { c, h, sent } = setup();
  h.speechStart();                       // sentence 1 begins
  c.advance(3000);
  h.speechEnd(c.now());                  // …and ends; its audio goes to speech-to-text
  c.advance(1500);
  h.speechStart();                       // 1.5 s later they are talking again
  c.advance(1300);
  /* the first sentence's text comes back 2.8 s after it ended — longer than the wait for "a complete sentence" */
  h.piece("Mainly the fees, and the app crashed a lot when I tried to pay bills on Fridays.", 3000, 3000);
  assert.equal(sent.length, 0, "before the fix the answer was sent at this instant, mid-sentence");
  c.advance(20_000);
  assert.equal(sent.length, 0, "and nothing is sent while they are still speaking, however long");
  h.speechEnd(c.now());
  c.advance(900);
  h.piece("And nobody at the branch could tell me why, which is really what pushed me to look elsewhere in the end.", 20_000, c.now() - 900);
  assert.equal(sent.length, 0);
  c.advance(15_000);
  assert.equal(sent.length, 1, "one answer, after they had finished");
  assert.equal(sent[0].pieces, 2);
  assert.match(sent[0].text, /^Mainly the fees.*in the end\.$/);
});

test("the silence is measured from the end of the last speech: slow speech-to-text does not add a second wait", () => {
  const { c, h, sent } = setup();
  h.speechStart(); c.advance(4000); h.speechEnd(c.now());
  c.advance(4000);                       // the service took 4 s; the participant has been silent all that time
  h.piece("The fees were simply too high for what I was getting from them every single month.", 4000, c.now() - 4000);
  c.advance(50);
  assert.equal(sent.length, 1, "4 s of real silence already passed: the answer goes as soon as its words are known");
});

test("a capture that is dropped (paused mid-word) releases the hold instead of leaving it waiting for a piece that never comes", () => {
  const { c, h, sent } = setup();
  h.speechStart(); c.advance(2000); h.speechEnd(c.now());
  h.piece("I moved everything over to the new account within about a week of opening it.", 2000, c.now());
  h.speechStart();                       // they start a word…
  c.advance(500);
  h.speechAborted();                     // …and press pause: no audio will come for it
  c.advance(15_000);
  assert.equal(sent.length, 1, "before the fix the held answer stayed unsent until they spoke again");
});

test("a piece that never comes back as text is counted as unread after the backstop, and the answer is not held forever", () => {
  const c = clock();
  const sent: { text: string; unread: number }[] = [];
  const h = new TurnHold({ question: () => "Why?", commit: (text, i) => sent.push({ text, unread: i.unread }), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, pieceTimeoutMs: 30_000 });
  h.speechStart(); c.advance(2000); h.speechEnd(c.now());
  h.piece("It was mostly about the fees and how often they changed them without telling me.", 2000, c.now());
  h.speechStart(); c.advance(3000); h.speechEnd(c.now());   // this one's request is lost for good
  c.advance(29_000);
  assert.equal(sent.length, 0);
  c.advance(20_000);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].unread, 1, "the turn says a piece of speech is missing");
});

test("speech the service could not read is counted on the answer; a noise is not", () => {
  const { c, h, sent } = setup();
  const got: { unread: number }[] = [];
  const h2 = new TurnHold({ question: () => "Why?", commit: (_t, i) => got.push({ unread: i.unread }), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  h2.piece("The branch near my house closed and the next one is forty minutes away by bus.", 3000, c.now());
  h2.speechStart(); h2.piece("", 1500, c.now(), { unread: true });
  h2.speechStart(); h2.piece("", 300, c.now());
  c.advance(15_000);
  assert.deepEqual(got, [{ unread: 1 }]);
  void h; void sent;
});

test("this respondent's pace: after they have twice gone on after 3-second pauses, a finished-looking sentence waits longer than 3 seconds", () => {
  const pace: number[] = [];
  const c = clock();
  const sent: string[] = [];
  const mk = () => new TurnHold({ question: () => "Tell me about the last time you changed bank.", commit: (text) => sent.push(text), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, pace });
  const say = (h: TurnHold, text: string) => { h.speechStart(); c.advance(2500); h.speechEnd(c.now()); h.piece(text, 2500, c.now()); };
  /* a first answer in which they pause 3 s, twice, and carry on (each pause ends on an unfinished clause, so the engine was already waiting) */
  const h1 = mk();
  say(h1, "Well, it started when my salary account changed and,");
  c.advance(3000);
  say(h1, "the old bank wanted a minimum balance that I could not keep because,");
  c.advance(3000);
  say(h1, "my income is not the same every month. That's all.");
  c.advance(1000);
  assert.equal(sent.length, 1);
  assert.equal(pace.length, 2, "two pauses they came back from were measured");
  /* the next answer: a complete sentence, then the same 3 s pause — the words alone would send it at 2.6 s */
  const h2 = mk();
  say(h2, "The new bank has an app that shows every charge before it is taken from the account.");
  c.advance(3200);
  assert.equal(sent.length, 1, "not cut off at their usual pause");
  say(h2, "And that is the main thing I wanted from a bank, to be honest with you.");
  c.advance(15_000);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /shows every charge.*honest with you\.$/);
});

test("the study's shortest pause is a floor for every wait — except the respondent's own \"that's all\" and \"I'm done\"", () => {
  const c = clock();
  const sent: string[] = [];
  const mk = () => new TurnHold({ question: () => "Do you use the app?", commit: (text) => sent.push(text), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, minPauseMs: 6000 });
  const h = mk();
  h.piece("Yes I do.", 800, c.now());
  c.advance(5500);
  assert.equal(sent.length, 0, "a short answer to a closed question would have gone at 1.6 s");
  c.advance(600);
  assert.equal(sent.length, 1);
  const h2 = mk();
  h2.piece("Yes, every day. That's all.", 1500, c.now());
  c.advance(400);
  assert.equal(sent.length, 2, "their own word that they have finished is not delayed");
  const h3 = mk();
  h3.piece("Most days.", 700, c.now());
  h3.commitNow();
  assert.equal(sent.length, 3);
});

test("\"I'm done\" while a sentence is still being read waits for that sentence: it belongs to this answer", () => {
  const { c, h, sent } = setup();
  h.piece("The fees went up twice in one year,", 2000, c.now());
  h.speechStart(); c.advance(2000); h.speechEnd(c.now());
  h.commitNow();
  assert.equal(sent.length, 0);
  c.advance(1200);
  h.piece("and that was the moment I decided to leave.", 2000, c.now() - 1200);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /twice in one year, and that was the moment I decided to leave\.$/);
});

test("each held piece carries its language and a provisional English reading for the page; the commit names the answer's language", () => {
  const c = clock();
  const views: { parts: { text: string; english?: string | null }[] }[] = [];
  const done: { language: string | null }[] = [];
  const h = new TurnHold({ question: () => "Why?", commit: (_t, i) => done.push({ language: i.language }), onView: (v) => views.push({ parts: v.parts }), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  const a = h.piece("मैंने बैंक बदला क्योंकि charges बहुत ज़्यादा थे और किसी ने कुछ बताया भी नहीं।", 4000, c.now(), { language: "hi" });
  const b = h.piece("It was really frustrating for the whole family.", 2000, c.now(), { language: "en" });
  h.setEnglish(a, "I changed my bank because the charges were too high and nobody told me anything.");
  h.setEnglish(b, null);
  const last = views.at(-1)!;
  assert.equal(last.parts[0].english, "I changed my bank because the charges were too high and nobody told me anything.");
  assert.equal(last.parts[1].english, null);
  c.advance(15_000);
  assert.deepEqual(done, [{ language: "hi" }]);
});
