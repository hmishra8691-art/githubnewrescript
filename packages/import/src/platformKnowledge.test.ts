import { test } from "node:test";
import assert from "node:assert/strict";
import type { Clarification, Decision } from "./clarify.js";
import { applyLessons, type Lesson } from "./learning.js";
import { PROMOTION_RULES, applyPlatformPatterns, leadingChoice, promotable, shareableChoice, shareableKey, votesFromLessons, type PatternTally } from "./platformKnowledge.js";

const clar = (id: string, kind: Clarification["kind"], rec: Decision | null, alts: Decision[]): Clarification => ({
  id, kind, severity: "medium", location: "Q1", question: "?", why: "", refs: [], recommended: rec ? { label: "r", decision: rec } : null, alternatives: alts.map((d) => ({ label: "a", decision: d })),
} as unknown as Clarification);
const R = (id: string, mode: "all" | "fix_special" | "none"): Decision => ({ id, type: "randomize", questionId: "q1", mode });
const lesson = (key: string, choices: Record<string, number>, kind: Lesson["kind"] = "clarification"): Lesson => ({ key, kind, choices, seen: Object.values(choices).reduce((a, b) => a + b, 0) });
const tally = (o: Partial<PatternTally>): PatternTally => ({ key: "clarification:randomize_scope:qualtrics", kind: "clarification", status: "candidate", choices: {}, workspaces: 0, version: 0, ...o });

test("only a key and a choice made of short tokens may be shared: anything that could be a sentence is refused", () => {
  for (const k of ["clarification:randomize_scope:qualtrics", "type:qualtrics:TE.SL:text", "type:decipher:number:numeric"]) assert.ok(shareableKey(k), k);
  for (const k of ["clarification:randomize_scope", "clarification:how old are you:qualtrics", "type:qualtrics:Which brand do you prefer?:text", "note:x:y", "clarification:a:b:c", `type:qualtrics:${"x".repeat(49)}:text`, "type:qualtrics:TE\nSL:text", "", "clarification:randomize_scope:qual trics"]) assert.ok(!shareableKey(k), JSON.stringify(k));
  for (const c of ["randomize:fix_special", "embedded:url", "keep", "to:numeric", "carry_forward:selected"]) assert.ok(shareableChoice(c), c);
  for (const c of ["to:a number between 1 and 5", "", "a:b:c:d", "keep it as it is", "x@example.test"]) assert.ok(!shareableChoice(c), JSON.stringify(c));
});

test("a workspace votes only with what its own rule has settled, and never with a lesson that cannot be shared", () => {
  const votes = votesFromLessons([
    lesson("clarification:randomize_scope:qualtrics", { "randomize:fix_special": 3 }),
    lesson("clarification:embedded_source:qualtrics", { "embedded:url": 1 }),                      // seen once: not a habit
    lesson("clarification:or_and:qualtrics", { or_instead_of_and: 2, keep: 2 }),                    // split: not settled
    lesson("type:qualtrics:Free text about the brand:text", { "to:numeric": 4 }, "type_change"),    // not content-free
    lesson("type:qualtrics:TE.SL:text", { "to:numeric": 4 }, "type_change"),
  ]);
  assert.deepEqual(votes, [
    { key: "clarification:randomize_scope:qualtrics", kind: "clarification", choice: "randomize:fix_special" },
    { key: "type:qualtrics:TE.SL:text", kind: "type_change", choice: "to:numeric" },
  ]);
});

test("promotion needs three workspaces and three quarters of them on one choice; the reason is said when it is not met", () => {
  assert.deepEqual(PROMOTION_RULES, { minWorkspaces: 3, agreeAbove: 0.75 });
  assert.match(promotable(tally({})).why, /no workspace/);
  assert.match(promotable(tally({ choices: { "randomize:fix_special": 2 }, workspaces: 2 })).why, /2 of the 3 workspaces needed/);
  assert.match(promotable(tally({ choices: { "randomize:fix_special": 2, "randomize:all": 2 }, workspaces: 4 })).why, /disagree/);
  const ok = promotable(tally({ choices: { "randomize:fix_special": 3, "randomize:all": 1 }, workspaces: 4 }));
  assert.equal(ok.ok, true); assert.equal(ok.choice, "randomize:fix_special");
  assert.equal(promotable(tally({ key: "clarification:what is your name:qualtrics", choices: { keep: 5 }, workspaces: 5 })).ok, false);
  assert.equal(promotable(tally({ choices: { "to:a number between 1 and 5": 5 }, workspaces: 5 })).ok, false);
  assert.deepEqual(leadingChoice({ choices: { b: 2, a: 2 }, workspaces: 4 }), { choice: "a", workspaces: 2, share: 0.5 });
});

test("an approved pattern is offered first where the workspace has no history, says where it comes from, and decides nothing", () => {
  const cs = [clar("c1", "randomize_scope", R("c1", "all"), [R("c1", "fix_special"), R("c1", "none")])];
  const approved = tally({ status: "approved", approvedChoice: "randomize:fix_special", choices: { "randomize:fix_special": 4, "randomize:all": 1 }, workspaces: 5, version: 2 });
  const r = applyPlatformPatterns(cs, [approved], "qualtrics");
  assert.equal((r.clarifications[0]!.recommended!.decision as { mode: string }).mode, "fix_special");
  assert.equal((r.clarifications[0]!.alternatives[0]!.decision as { mode: string }).mode, "all", "the importer's own recommendation is the first alternative");
  assert.equal(r.clarifications[0]!.alternatives.length, 2);
  assert.match(r.clarifications[0]!.because ?? "", /Other workspaces that settled this question chose to shuffle and keep the special answers in place \(4 of 5\)/);
  assert.match(r.clarifications[0]!.because ?? "", /your own choices replace it/);
  assert.deepEqual(r.clarifications[0]!.shared, { workspaces: 4, of: 5, version: 2 });
  assert.deepEqual(r.used, [{ key: approved.key, choice: "randomize:fix_special", workspaces: 4, of: 5, version: 2 }]);
  /* another platform, a candidate, a rejected or a retired pattern: nothing is offered */
  assert.equal(applyPlatformPatterns(cs, [approved], "decipher").used.length, 0);
  for (const status of ["candidate", "rejected", "retired"] as const) assert.equal(applyPlatformPatterns(cs, [{ ...approved, status }], "qualtrics").used.length, 0, status);
  /* an approved choice this question does not offer: left alone */
  assert.equal(applyPlatformPatterns(cs, [{ ...approved, approvedChoice: "keep" }], "qualtrics").used.length, 0);
});

test("the workspace's own history always wins over a shared pattern", () => {
  const cs = [clar("c1", "randomize_scope", R("c1", "all"), [R("c1", "fix_special"), R("c1", "none")])];
  const own = applyLessons(cs, [lesson("clarification:randomize_scope:qualtrics", { "randomize:none": 3 })], "qualtrics");
  const approved = tally({ status: "approved", approvedChoice: "randomize:fix_special", choices: { "randomize:fix_special": 4 }, workspaces: 4, version: 1 });
  const r = applyPlatformPatterns(own.clarifications, [approved], "qualtrics");
  assert.equal((r.clarifications[0]!.recommended!.decision as { mode: string }).mode, "none");
  assert.equal(r.used.length, 0);
  assert.equal(r.clarifications[0]!.shared, undefined);
});
