/**
 * LIVE CAPTIONS AND THE TRANSCRIPT WHILE A SESSION RUNS (2026-12-10): what is kept and from whom, that a retried
 * caption is one caption, that the recording's transcription replaces the live text for the time it covers and
 * nothing else, that everyone in the room is sent the same lines with the right speaker, and what a finalized
 * transcript takes from captions when the recording gave nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { newRoomState, readScheduleInput, type LiveMember, type LiveRoomState } from "./room.js";
import { liveTranscriptLines, mergeLiveTranscript, standingCaptions, withCaptionFallback, type LiveTrack } from "./merge.js";
import { captionRefusal, joinStaff, joinWithInvite, memberAction, memoryLiveStore, readCaption, type LiveCaption, type LiveDeps, type LiveRoomRow } from "./service.js";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const START = Date.parse("2026-12-10T10:00:00.000Z");
let clock = START;
let n = 0;
const deps: LiveDeps = { now: () => new Date(clock).toISOString(), hash: sha, newToken: () => `tok_${(++n).toString().padStart(4, "0")}_${"x".repeat(24)}`, sleep: async () => {} };
const GUIDE = { kind: "focus_group", title: "G", objectives: ["o"], consent: { statement: "You agree.", recordingDisclosure: "Recorded.", dataUse: "Research." }, sections: [] };
const state = (patch: Partial<LiveRoomState> = {}, record = true): LiveRoomState => { const i = readScheduleInput({ title: "FG", scheduledAt: new Date(START).toISOString(), settings: { maxParticipants: 3, record } }); assert.ok(i.ok); return { ...newRoomState("r1", i.value, GUIDE), ...patch }; };
const member = (id: string, role: LiveMember["role"], extra: Partial<LiveMember> = {}): LiveMember => ({ id, roomId: "r1", role, handle: role === "moderator" ? "Moderator" : role === "observer" ? "Observer 1" : `P${id.slice(-1)}`, state: "admitted", recordingConsent: role !== "observer", media: { audio: true, video: true, screen: false }, mutedByModerator: false, joinedAt: new Date(START).toISOString(), ...extra } as LiveMember);
const MOD = member("m0", "moderator"), P1 = member("p1", "participant"), P2 = member("p2", "participant"), OBS = member("o1", "observer");
const cap = (memberId: string, at: number, text: string, seq = Math.floor(at * 10)): LiveCaption => ({ id: `c${memberId}${seq}`, roomId: "r1", memberId, seq, startMs: START + at * 1000, endMs: START + (at + 2) * 1000, text, at: "" });
const track = (memberId: string, seq: number, status: LiveTrack["status"], segments: { start: number; end: number; text: string }[] = []): LiveTrack => ({ id: `t${memberId}${seq}`, roomId: "r1", memberId, kind: "audio", seq, startMs: START + seq * 30_000, durationMs: 30_000, mediaId: `media-${memberId}-${seq}`, status, transcript: status === "transcribed" ? { text: segments.map((s) => s.text).join(" "), segments, model: "stt-1" } : status === "empty" ? { text: "" } : null } as LiveTrack);

test("a caption from a browser is kept in shape: a number, words, times near the server's now", () => {
  const now = START + 60_000;
  assert.deepEqual(readCaption({ seq: 12, text: "  hello   there ", startMs: now - 3000, endMs: now - 500 }, now), { seq: 12, startMs: now - 3000, endMs: now - 500, text: "hello there" });
  assert.equal(readCaption({ seq: -1, text: "x" }, now), "a caption needs its number");
  assert.equal(readCaption({ seq: 1, text: "   " }, now), "a caption needs words");
  /* a clock that is wrong (the future, an hour ago, an end before the start) is replaced by the server's */
  const future = readCaption({ seq: 1, text: "one two three", startMs: now + 60_000, endMs: now + 90_000 }, now);
  assert.ok(typeof future !== "string" && future.endMs === now && future.startMs < now && future.startMs >= now - 30_000);
  const old = readCaption({ seq: 1, text: "x", startMs: now - 3_600_000, endMs: now - 3_500_000 }, now);
  assert.ok(typeof old !== "string" && old.endMs === now);
  assert.equal((readCaption({ seq: 1, text: "a".repeat(5000), endMs: now }, now) as { text: string }).text.length, 2000);
});

test("whose captions are kept: the people whose recordings are — live, recorded, in the room, consented; never an observer", () => {
  const row = (s: LiveRoomState): LiveRoomRow => ({ id: "r1", surveyId: "s", customerId: null, state: s, version: 0, rev: 0, qualSessionId: null, transcriptId: null });
  const live = row(state({ status: "live", startedAt: new Date(START).toISOString() }));
  assert.equal(captionRefusal(live, P1), null); assert.equal(captionRefusal(live, MOD), null);
  assert.equal(captionRefusal(live, OBS), "observer");
  assert.equal(captionRefusal(live, { ...P1, recordingConsent: false }), "no_consent");
  assert.equal(captionRefusal(live, { ...P1, state: "waiting" }), "not_in_room");
  assert.equal(captionRefusal(row(state({ status: "open" })), P1), "not_live");
  assert.equal(captionRefusal(row(state({ status: "ended" })), P1), "not_live");
  assert.equal(captionRefusal(row(state({ status: "live" }, false)), P1), "not_recorded");
});

test("the transcript so far: live captions at once, each with its speaker and time, in order", () => {
  const room = state({ status: "live", startedAt: new Date(START).toISOString() });
  const lines = liveTranscriptLines({ room, members: [MOD, P1, P2, OBS], tracks: [], captions: [cap("p1", 12, "It is too expensive."), cap("m0", 3, "Welcome everyone."), cap("m0", 5.5, "What do you think of the price?"), cap("p2", 18, "I think it is fair."), cap("o1", 20, "an observer is never heard")] });
  assert.deepEqual(lines.map((l) => [l.speaker, l.role, l.start, l.source, l.text]), [
    ["Moderator", "moderator", 3, "live", "Welcome everyone. What do you think of the price?"],
    ["P1", "participant", 12, "live", "It is too expensive."],
    ["P2", "participant", 18, "live", "I think it is fair."],
  ]);
  assert.equal(new Set(lines.map((l) => l.id)).size, 3);
  assert.equal(lines[1].memberId, "p1");
});

test("the recording's transcription replaces the live text for the time its chunk covers — and only there", () => {
  const room = state({ status: "live", startedAt: new Date(START).toISOString() });
  const captions = [cap("p1", 5, "it is to expensive"), cap("p1", 20, "for what we get"), cap("p1", 40, "and the speed is poor"), cap("p2", 8, "I disagree")];
  /* P1's first chunk (0–30 s) is transcribed; the second (30–60 s) is still uploading; P2 has none yet */
  const tracks = [track("p1", 0, "transcribed", [{ start: 5, end: 8, text: "It is too expensive" }, { start: 20, end: 23, text: "for what we get." }]), track("p1", 1, "uploading")];
  assert.deepEqual(standingCaptions(captions, tracks).map((c) => c.text), ["and the speed is poor", "I disagree"]);
  const lines = liveTranscriptLines({ room, members: [MOD, P1, P2], tracks, captions });
  assert.deepEqual(lines.map((l) => [l.speaker, l.start, l.source, l.text]), [
    ["P1", 5, "recording", "It is too expensive"],
    ["P2", 8, "live", "I disagree"],
    ["P1", 20, "recording", "for what we get."],
    ["P1", 40, "live", "and the speed is poor"],
  ]);
  /* a chunk the provider heard nothing in settles its stretch too: a caption there was the recogniser's invention */
  assert.deepEqual(standingCaptions(captions, [track("p1", 0, "empty")]).map((c) => c.text), ["and the speed is poor", "I disagree"]);
  /* a failed chunk settles nothing: the caption stands */
  assert.equal(standingCaptions(captions, [track("p1", 0, "failed")]).length, 4);
});

test("a finalized transcript keeps captions where the recording gave nothing, and says which turns they are", () => {
  const room = state({ status: "ended", startedAt: new Date(START).toISOString(), endedAt: new Date(START + 90_000).toISOString() });
  const tracks = [track("m0", 0, "transcribed", [{ start: 2, end: 5, text: "Welcome." }]), track("p1", 0, "failed"), track("p2", 0, "transcribed", [{ start: 15, end: 18, text: "I think it is fair." }])];
  const captions = [cap("m0", 2, "welcome"), cap("p1", 9, "It is too expensive."), cap("p2", 15, "i think its fair")];
  const input = { room, members: [MOD, P1, P2], tracks, captions };
  const plain = mergeLiveTranscript(input);
  assert.deepEqual(plain.segments.map((s) => s.speaker), ["Moderator", "P2"], "the recording alone loses P1");
  const tr = withCaptionFallback(plain, input);
  assert.deepEqual(tr.segments.map((s) => [s.id, s.speaker, s.start, s.text]), [["l1", "Moderator", 2, "Welcome."], ["l2", "P1", 9, "It is too expensive."], ["l3", "P2", 15, "I think it is fair."]]);
  assert.deepEqual(tr.meta.captions?.segments, ["l2"]);
  assert.ok(tr.meta.media.l1 && tr.meta.media.l3 && !tr.meta.media.l2, "clips still point at the recordings they came from");
  assert.match(tr.meta.warnings.join(" "), /1 turn is from live captions/);
  assert.equal(withCaptionFallback(plain, { ...input, captions: [] }), plain, "no captions: nothing changes");
});

test("the service: a caption is stored once, wakes the room, and everyone admitted is sent the same lines; a participant without consent is not kept", async () => {
  clock = START; n = 0;
  const store = memoryLiveStore();
  const input = readScheduleInput({ title: "FG", scheduledAt: new Date(START).toISOString(), settings: { maxParticipants: 2, record: true } });
  assert.ok(input.ok);
  const rid = await store.insertRoom({ surveyId: "s1", customerId: null, state: newRoomState("x", input.value, GUIDE) });
  const link = (id: string, v: number) => `link_${id.replace(/[^\w]/g, "")}_${v}`.padEnd(30, "x");
  const inv1 = await store.insertInvite({ roomId: rid, role: "participant" }, (id, v) => sha(link(id, v)));
  const invO = await store.insertInvite({ roomId: rid, role: "observer", label: "Client" }, (id, v) => sha(link(id, v)));
  const j1 = await joinWithInvite(store, { invite: link(inv1.id, 1), consent: { agree: true, recording: true } }, deps);
  const jo = await joinWithInvite(store, { invite: link(invO.id, 1), consent: { confidentiality: true } }, deps);
  const jm = await joinStaff(store, (await store.room(rid))!, { role: "moderator", userId: "u1", name: "Asha" }, deps);
  const T = { p1: String(j1.body.token), o: String(jo.body.token), m: String(jm.body.token) };
  const act = (t: string, b: Record<string, unknown>) => memberAction(store, { token: t, ...b }, deps);
  await act(T.m, { action: "op", op: { op: "open" } });
  await act(T.m, { action: "op", op: { op: "admit_all" } });
  /* before the session is live nothing is kept */
  const early = await act(T.p1, { action: "caption", seq: 1, text: "testing", endMs: clock });
  assert.deepEqual([early.status, early.body.kept, early.body.reason], [200, false, "not_live"]);
  await act(T.m, { action: "op", op: { op: "start" } });
  const started = Date.parse((await store.room(rid))!.state.startedAt!);
  clock = started + 6000;
  const rev0 = (await store.room(rid))!.rev;
  assert.equal((await act(T.m, { action: "caption", seq: 30, text: "What do you think of the price?", startMs: clock - 3000, endMs: clock })).body.kept, true);
  assert.ok((await store.room(rid))!.rev > rev0, "the room's long-polls wake");
  clock = started + 12_000;
  const first = await act(T.p1, { action: "caption", seq: 90, text: "It is to expensive", startMs: clock - 2500, endMs: clock });
  assert.equal(first.body.kept, true);
  /* the same number again (a retry after a lost reply) is the same caption, with the words it now has */
  await act(T.p1, { action: "caption", seq: 90, text: "It is too expensive.", startMs: clock - 2500, endMs: clock });
  assert.equal((await store.captions(rid)).length, 2);
  /* an observer is never captioned */
  assert.equal((await act(T.o, { action: "caption", seq: 1, text: "psst", endMs: clock })).body.reason, "observer");
  const lines = (r: { body: Record<string, unknown> }) => (r.body.transcript as { speaker: string; text: string; source: string; start: number }[]).map((l) => `${l.speaker}@${Math.round(l.start)}: ${l.text} [${l.source}]`);
  const want = ["Moderator@3: What do you think of the price? [live]", "P1@10: It is too expensive. [live]"];
  for (const t of [T.p1, T.m, T.o]) assert.deepEqual(lines(await act(t, { action: "view" })), want);
  /* P1's chunk is transcribed: everyone now sees the recording's text for it */
  const p1 = String(j1.body.memberId);
  const tr = await store.upsertTrack({ roomId: rid, memberId: p1, kind: "audio", seq: 0, startMs: started, durationMs: 30_000, mediaId: "m1", mimeType: "audio/webm" });
  await store.updateTrack(tr.id, { status: "transcribed", transcript: { text: "It's too expensive for the speed.", segments: [{ start: 9.4, end: 12, text: "It's too expensive for the speed." }] } });
  assert.deepEqual(lines(await act(T.o, { action: "view" })), ["Moderator@3: What do you think of the price? [live]", "P1@9: It's too expensive for the speed. [recording]"]);
  /* someone still in the waiting room is sent no transcript */
  const inv2 = await store.insertInvite({ roomId: rid, role: "participant" }, (id, v) => sha(link(id, v)));
  const j2 = await joinWithInvite(store, { invite: link(inv2.id, 1), consent: { agree: true, recording: true } }, deps);
  assert.equal((await act(String(j2.body.token), { action: "view" })).body.transcript, undefined);
});
