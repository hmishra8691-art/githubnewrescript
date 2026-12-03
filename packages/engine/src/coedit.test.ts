import { test } from "node:test";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { draftWriteVerdict, reconcileStale } from "./coedit.js";

/* P7 — two editors, one draft: what a stale save becomes, and who may write. */
const base = () => SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "Study", version: "1.0", schemaVersion: 1, status: "draft" },
  questions: [
    { id: "q1", code: "Q1", variableName: "Q1", type: "single_select", text: "Do you own a car?", options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }] },
    { id: "q2", code: "Q2", variableName: "Q2", type: "numeric", text: "How old are you?" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q1", "q2"] }, { type: "end", id: "e", status: "complete" }],
});
type Def = ReturnType<typeof base>;
const edit = (from: Def, f: (d: Def) => void): Def => { const d = structuredClone(from); f(d); return SurveyDefinition.parse(d); };

test("both editors' changes survive a stale save, and the person is told what came in", () => {
  const mine = edit(base(), (d) => { d.questions[0]!.text = "Do you own or lease a car?"; });
  const server = edit(base(), (d) => { d.questions[1]!.required = true; d.questions.push({ ...d.questions[1]!, id: "q3", code: "Q3", variableName: "Q3", text: "Postcode?" }); (d.flow[0] as { questionIds: string[] }).questionIds.push("q3"); });
  const r = reconcileStale(base(), mine, server, "Ben");
  assert.equal(r.ok, true);
  assert.equal(r.def!.questions[0]!.text, "Do you own or lease a car?");
  assert.equal(r.def!.questions[1]!.required, true);
  assert.deepEqual(r.def!.questions.map((q) => q.id), ["q1", "q2", "q3"]);
  assert.equal(r.incoming, 2);
  assert.deepEqual(r.touched.sort(), ["Q2", "Q3"]);
  assert.equal(r.followed, false);
  assert.match(r.sentence, /^2 changes from Ben's copy merged into yours \(/);
});

test("the same thing changed by both: this editor's is kept and both values are reported", () => {
  const mine = edit(base(), (d) => { d.questions[0]!.text = "Mine"; });
  const server = edit(base(), (d) => { d.questions[0]!.text = "Theirs"; });
  const r = reconcileStale(base(), mine, server);
  assert.equal(r.def!.questions[0]!.text, "Mine");
  assert.deepEqual(r.conflicts.map((c) => [c.where, c.mine, c.theirs, c.kept]), [["Q1", "Mine", "Theirs", "mine"]]);
  assert.match(r.sentence, /1 thing was changed by both of you: yours is kept \(Q1 wording\)/);
});

test("an editor with nothing of its own simply follows; one already level changes nothing", () => {
  const server = edit(base(), (d) => { d.questions[0]!.text = "Theirs"; });
  const follow = reconcileStale(base(), base(), server, "Ana");
  assert.equal(follow.followed, true);
  assert.deepEqual(follow.def, server);
  assert.match(follow.sentence, /^1 change from Ana's copy shown here \(Q1\)\.$/);
  const level = reconcileStale(base(), server, server);
  assert.equal(level.incoming, 0);
  assert.equal(level.def, server);
});

test("a chain of saves by two editors converges on one survey holding every change", () => {
  /* A and B start level. A saves a1; B (stale) reconciles and saves; A (stale) reconciles; and so on */
  let server = base(), aBase = base(), bBase = base();
  let a = edit(aBase, (d) => { d.questions[0]!.text = "A1"; });
  let b = edit(bBase, (d) => { d.questions[1]!.text = "B1"; });
  server = a; aBase = a;                                    // A's save lands
  let r = reconcileStale(bBase, b, server); b = r.def!; server = b; bBase = b;   // B is refused, reconciles, saves
  a = edit(a, (d) => { d.questions[0]!.required = true; });
  r = reconcileStale(aBase, a, server); a = r.def!; server = a; aBase = a;       // A is refused, reconciles, saves
  r = reconcileStale(bBase, b, server); b = r.def!;                               // B follows
  assert.deepEqual(a, b);
  assert.equal(server.questions[0]!.text, "A1");
  assert.equal(server.questions[0]!.required, true);
  assert.equal(server.questions[1]!.text, "B1");
});

test("who may write the draft: the lock holder always; a second editor only with co-editing on and a live holder", () => {
  const held = { sessionId: "s-ana", userId: "ana", live: true };
  assert.deepEqual(draftWriteVerdict({ canEdit: true, lock: held, sessionId: "s-ana", coedit: false }), { allowed: true, as: "holder" });
  assert.deepEqual(draftWriteVerdict({ canEdit: true, lock: held, sessionId: "s-ben", coedit: false }), { allowed: false, reason: "locked_by_other" });
  assert.deepEqual(draftWriteVerdict({ canEdit: true, lock: held, sessionId: "s-ben", coedit: true }), { allowed: true, as: "co_editor" });
  assert.deepEqual(draftWriteVerdict({ canEdit: false, lock: held, sessionId: "s-ben", coedit: true }), { allowed: false, reason: "no_capability" }, "a viewer is not made an editor by the switch");
  assert.deepEqual(draftWriteVerdict({ canEdit: true, lock: null, sessionId: "s-ben", coedit: true }), { allowed: false, reason: "no_lock" }, "with nobody holding the lock, take it");
  assert.deepEqual(draftWriteVerdict({ canEdit: true, lock: { ...held, live: false }, sessionId: "s-ben", coedit: true }), { allowed: false, reason: "no_lock" });
});
