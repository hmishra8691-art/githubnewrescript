import assert from "node:assert/strict";
import { test } from "node:test";
import { canInvite, checkInviteEmail, expiryFrom, INVITE_DAYS, invitationStatus, isJoinOutcome, joinMessage } from "./invite.ts";

test("an invited address is trimmed and lower-cased; anything that is not an address is refused", () => {
  assert.deepEqual(checkInviteEmail("  Sarah@Acme.Example "), { ok: true, email: "sarah@acme.example" });
  for (const bad of ["", "sarah", "sarah@acme", "a b@acme.example", null, `${"x".repeat(320)}@a.example`]) assert.equal(checkInviteEmail(bad).ok, false, String(bad).slice(0, 20));
});

test("an invitation is open until it is used, withdrawn or out of time", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  const base = { accepted_at: null, revoked_at: null, expires_at: "2026-12-21T12:00:00Z" };
  assert.equal(invitationStatus(base, now), "open");
  assert.equal(invitationStatus({ ...base, expires_at: "2026-12-14T12:00:00Z" }, now), "expired", "the last instant is already too late");
  assert.equal(invitationStatus({ ...base, revoked_at: "2026-12-14T11:00:00Z" }, now), "revoked");
  assert.equal(invitationStatus({ ...base, accepted_at: "2026-12-14T11:00:00Z", expires_at: "2026-12-01T00:00:00Z" }, now), "accepted", "used stays used after its date");
  assert.equal(expiryFrom(now), "2026-12-21T12:00:00.000Z");
  assert.equal(INVITE_DAYS, 7);
});

test("each answer from the database has its own sentence, and only two of them are a success", () => {
  assert.deepEqual(joinMessage("joined", "Acme Research"), { ok: true, status: 200, message: "You have joined Acme Research." });
  assert.equal(joinMessage("already_member", null).message, "You are already a member of the workspace.");
  assert.equal(joinMessage("wrong_email", "Acme").status, 403);
  assert.match(joinMessage("owns_projects", "Acme").message, /was not moved/);
  assert.equal(joinMessage("owns_projects", "Acme").ok, false);
  assert.equal(joinMessage("invalid", "Acme").status, 410);
  assert.equal(isJoinOutcome("joined"), true);
  assert.equal(isJoinOutcome("moved"), false);
});

test("someone already in the workspace is not invited again", () => {
  assert.deepEqual(canInvite({ memberOfThisWorkspace: false }), { ok: true });
  assert.equal(canInvite({ memberOfThisWorkspace: true }).ok, false);
});
