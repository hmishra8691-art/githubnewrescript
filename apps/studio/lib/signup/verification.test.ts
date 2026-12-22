import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingGivesWay, PENDING_HOLD_MINUTES, isVerifyOutcome, mayResend, RESEND_ANSWER, UNVERIFIED_MESSAGE, VERIFY_HOURS, VERIFY_RESENDS, verificationRequired, verifyMessage } from "./verification.ts";

test("the address is proved only where the e-mail would really arrive", () => {
  assert.equal(verificationRequired({ configured: true, tier: "production" }), true);
  assert.equal(verificationRequired({ configured: false, tier: "production" }), false, "no mail provider: asking would make sign-up impossible");
  assert.equal(verificationRequired({ configured: true, tier: "staging" }), false, "staging redirects mail to one inbox or drops it");
  assert.equal(verificationRequired({ configured: true, tier: "development" }), false);
});

test("each answer to an opened link has its sentence; a link that is not good says only that", () => {
  assert.deepEqual(verifyMessage("verified"), { ok: true, status: 200, message: "Your e-mail address is confirmed. You can sign in now." });
  assert.equal(verifyMessage("already").ok, true);
  assert.equal(verifyMessage("invalid").status, 410);
  assert.match(verifyMessage("invalid").message, /expired or has already been used/);
  assert.equal(isVerifyOutcome("verified"), true);
  assert.equal(isVerifyOutcome("disabled"), false);
});

test("three links in a quarter of an hour, then no more", () => {
  assert.equal(VERIFY_RESENDS, 3);
  assert.deepEqual([0, 1, 2, 3, 9].map(mayResend), [true, true, true, false, false]);
  assert.equal(VERIFY_HOURS, 24);
});

test("what is said about a new link names no account, and what is said at sign-in tells the person what to do", () => {
  assert.doesNotMatch(RESEND_ANSWER, /@|no such|not found|does not exist/i);
  assert.match(RESEND_ANSWER, /^If that account is waiting/);
  assert.match(UNVERIFIED_MESSAGE, /open the link we sent/);
});

test("an unconfirmed account holds its address against another uninvited sign-up for ten minutes, no longer", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(PENDING_HOLD_MINUTES, 10);
  assert.equal(pendingGivesWay("2026-12-22T11:55:00Z", now), false, "five minutes old: it stays, and no second e-mail is sent");
  assert.equal(pendingGivesWay("2026-12-22T11:50:00Z", now), true, "ten minutes old: it gives way");
  assert.equal(pendingGivesWay("2026-12-20T00:00:00Z", now), true);
  assert.equal(pendingGivesWay(null, now), true, "an account with no date is not protected by it");
});
