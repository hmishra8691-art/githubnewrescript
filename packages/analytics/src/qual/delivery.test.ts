import { test } from "node:test";
import assert from "node:assert/strict";
import { DELIVERY_FORBIDDEN, DELIVERY_NOTE, deliverySignals, type DeliveryReport } from "./delivery.js";
import type { QualSegment, SegmentWord } from "./types.js";

/* a turn spoken at `wpm`, starting at `start`, with extra silence before the word indexes in `pauses` */
let n = 0;
function turn(speaker: string, role: "moderator" | "participant", text: string, start: number, wpm: number, pauses: Record<number, number> = {}, extra: Partial<QualSegment> = {}): QualSegment {
  const per = 60 / wpm;
  const words: SegmentWord[] = [];
  let t = start, c = 0;
  text.split(" ").forEach((w, i) => { t += pauses[i] ?? 0; words.push({ s: Math.round(t * 1000) / 1000, e: Math.round((t + per * 0.8) * 1000) / 1000, c0: c, c1: c + w.length }); t += per; c += w.length + 1; });
  return { id: `s${++n}`, sourceKind: "transcript", sourceId: "t1", index: n, speaker, role, start, end: words[words.length - 1].e, text, words, ...extra };
}
const SENT = "we looked at a few options before we chose this one for the family";
/** an interview: the moderator asks, P1 answers; `shape` customises P1's k-th answer */
function interview(shape: (k: number) => { wpm?: number; pauses?: Record<number, number>; wait?: number; text?: string; extra?: Partial<QualSegment> } = () => ({}), answers = 8): QualSegment[] {
  const out: QualSegment[] = [];
  let t = 0;
  for (let k = 0; k < answers; k++) {
    const q = turn("Moderator", "moderator", "and what happened after that then", t, 160); out.push(q);
    const o = shape(k);
    const a = turn("P1", "participant", o.text ?? SENT, q.end! + (o.wait ?? 0.6), o.wpm ?? 150, o.pauses, o.extra); out.push(a);
    t = a.end! + 0.5;
  }
  return out;
}
const kinds = (r: DeliveryReport) => r.observations.map((o) => o.kind);

test("an even interview gives no observations, and says what it measured", () => {
  const r = deliverySignals(interview());
  assert.deepEqual(r.observations, []);
  assert.deepEqual(r.measured, { turns: 8, of: 8, share: 100 });
  const p1 = r.speakers.find((s) => s.speaker === "P1")!;
  assert.equal(p1.enough, true);
  assert.ok(Math.abs(p1.wpm! - 152) <= 6, String(p1.wpm));
  assert.equal(p1.latency, 0.6);
  assert.equal(r.note, DELIVERY_NOTE);
  assert.deepEqual(r.caveats, []);
});

test("a turn much slower or faster than the participant's own usual is observed, with both numbers", () => {
  const r = deliverySignals(interview((k) => (k === 3 ? { wpm: 80 } : k === 6 ? { wpm: 230 } : {})));
  assert.deepEqual(kinds(r), ["slower", "faster"]);
  const slow = r.observations[0];
  assert.match(slow.text, /^Slower than this participant's usual pace: \d+ words a minute against \d+\.$/);
  const t = r.turns.find((x) => x.segmentId === slow.segmentId)!;
  assert.deepEqual(slow.numbers, [t.wpm, r.speakers.find((s) => s.speaker === "P1")!.wpm]);
  /* a speaker who is always slow is not observed: the comparison is with themselves */
  assert.deepEqual(deliverySignals(interview(() => ({ wpm: 85 }))).observations, []);
});

test("a long silence inside a turn, and a long wait before one, are reported in seconds", () => {
  const r = deliverySignals(interview((k) => (k === 2 ? { pauses: { 5: 3.2, 9: 0.9 } } : k === 5 ? { wait: 4.1 } : {})));
  const pause = r.observations.find((o) => o.kind === "long_pause")!;
  assert.match(pause.text, /^A 3\.[23] second silence inside the turn, at \d:\d\d \(2 pauses of 0\.7 seconds or more in all\)\.$/);
  const late = r.observations.find((o) => o.kind === "late_start")!;
  assert.match(late.text, /^4\.1 seconds of silence before the turn began; this participant's usual is 0\.6\.$/);
  /* a pause slows the turn too, and that is reported as what it is */
  assert.ok(kinds(r).every((k) => ["long_pause", "late_start", "slower"].includes(k)), kinds(r).join());
});

test("filler words and repeats are counted from the words, against the participant's usual", () => {
  const filled = "um we we looked at uh a few options um before we uh chose this";
  const r = deliverySignals(interview((k) => (k === 4 ? { text: filled } : {})));
  const o = r.observations.find((x) => x.kind === "more_fillers")!;
  assert.match(o.text, /^More filler words and repeats than this participant's usual: 5 in 15 words \(33\.3 per 100 against 0\)\.$/);
  const t = r.turns.find((x) => x.segmentId === o.segmentId)!;
  assert.equal(t.fillers, 4);
  assert.equal(t.repeats, 1);
  /* a language without a list: fillers are not counted, and that is said */
  const other = deliverySignals(interview((k) => (k === 4 ? { text: filled } : {})), { language: "ja" });
  assert.equal(other.fillersCounted, false);
  assert.ok(other.caveats.some((c) => /Filler words are not counted for “ja”/.test(c)));
});

test("what cannot be measured is not guessed: stale timings, no timings, short turns, too few turns, overlap", () => {
  const stale = deliverySignals(interview((k) => (k === 1 ? { wpm: 60, extra: { wordsStale: true } } : {})));
  assert.deepEqual(stale.observations, []);
  assert.ok(stale.caveats.some((c) => /1 turn was corrected after transcription and could not be measured/.test(c)));
  const none = deliverySignals(interview().map((s) => ({ ...s, words: undefined })));
  assert.equal(none.measured.turns, 0);
  assert.ok(none.caveats.some((c) => /no word timings, so nothing can be measured/.test(c)));
  const short = deliverySignals(interview((k) => (k === 0 ? { text: "yes I think so", wpm: 40 } : {})));
  assert.deepEqual(kinds(short), []);
  assert.match(short.turns.find((t) => !t.measured && t.role === "participant")!.why!, /4 timed words, under the 8 needed/);
  const few = deliverySignals(interview((k) => (k === 1 ? { wpm: 70, pauses: { 4: 2.6 } } : {}), 3));
  assert.deepEqual(kinds(few), ["long_pause"], "no usual to compare pace with, but the silence is still a fact");
  assert.ok(few.caveats.some((c) => /P1: fewer than 5 measured turns/.test(c)));
  /* an interpolated word is not used for a pause */
  const approx = interview((k) => (k === 2 ? { pauses: { 5: 3 } } : {}));
  const seg = approx.filter((s) => s.role === "participant")[2]; seg.words![5].a = 1;
  assert.ok(!kinds(deliverySignals(approx)).includes("long_pause"));
  /* overlapping turns have no "silence before" */
  const over = interview((k) => (k === 2 ? { wait: -1 } : {}));
  const rep = deliverySignals(over);
  assert.ok(!kinds(rep).includes("late_start"));
  assert.ok(rep.caveats.some((c) => /overlap/.test(c)));
});

test("moderators are measured but never observed; no sentence names a feeling or judges honesty", () => {
  const segs = interview((k) => (k % 2 ? { wpm: 70, pauses: { 3: 4 }, wait: 6, text: "um uh I I er we we looked um at uh a few options erm before" } : {}));
  segs.filter((s) => s.role === "moderator")[2].words!.forEach((w) => { w.s += 5; w.e += 5; });
  const r = deliverySignals(segs);
  assert.ok(r.observations.length >= 6);
  assert.ok(r.observations.every((o) => o.speaker === "P1"));
  for (const o of r.observations) { assert.ok(!DELIVERY_FORBIDDEN.test(o.text), o.text); assert.ok(o.numbers.length > 0 && o.numbers.every((x) => o.text.includes(String(x))), o.text); }
  for (const w of ["She sounded nervous here", "probably lying", "an honest answer", "seemed confident", "an emotional moment"]) assert.ok(DELIVERY_FORBIDDEN.test(w), w);
});
