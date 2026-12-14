import assert from "node:assert/strict";
import { test } from "node:test";
import { auditFailureMail, newOpsAlertState, opsAlertAddress, opsAlertDecision, OPS_ALERT_WINDOW_MS } from "./opsAlert.ts";

test("one message per kind per hour, and the next one says how many it stands for", () => {
  const s = newOpsAlertState();
  const t0 = 1_800_000_000_000;
  assert.deepEqual(opsAlertDecision(s, "audit_write", t0), { send: true, heldSinceLast: 0 });
  assert.deepEqual(opsAlertDecision(s, "audit_write", t0 + 1000), { send: false, heldSinceLast: 1 });
  assert.deepEqual(opsAlertDecision(s, "audit_write", t0 + OPS_ALERT_WINDOW_MS - 1), { send: false, heldSinceLast: 2 });
  assert.deepEqual(opsAlertDecision(s, "other", t0 + 1000), { send: true, heldSinceLast: 0 }, "another kind has its own hour");
  assert.deepEqual(opsAlertDecision(s, "audit_write", t0 + OPS_ALERT_WINDOW_MS), { send: true, heldSinceLast: 2 });
  assert.deepEqual(opsAlertDecision(s, "audit_write", t0 + 2 * OPS_ALERT_WINDOW_MS), { send: true, heldSinceLast: 0 });
});

test("the address: one well-formed address, or nothing", () => {
  assert.equal(opsAlertAddress({ OPS_ALERT_EMAIL: " ops@example.test " }), "ops@example.test");
  for (const bad of [undefined, "", "ops", "ops@", "a@b.test, c@d.test", "a@b.test;c@d.test", "a b@c.test"]) {
    assert.equal(opsAlertAddress({ OPS_ALERT_EMAIL: bad }), null, String(bad));
  }
});

test("the message says what was lost, where to look, and how many it stands for", () => {
  const m = auditFailureMail({ action: "responses.exported", userId: "u-1", surveyId: null, attempts: 2, error: "fetch failed", heldSinceLast: 0, at: new Date("2026-12-13T13:00:00Z") });
  assert.equal(m.subject, "Audit log: a row could not be written (responses.exported)");
  assert.match(m.text, /Event: {6}responses\.exported/);
  assert.match(m.text, /Project id: \(none\)/);
  assert.match(m.text, /Database: {3}fetch failed/);
  assert.match(m.text, /\[rescript:audit\] NOT RECORDED/);
  assert.match(m.text, /Further failures in the next hour are not mailed/);
  const held = auditFailureMail({ action: "user.logged_in", userId: null, surveyId: null, attempts: 2, error: "x".repeat(900), heldSinceLast: 3, at: new Date(0) });
  assert.match(held.text, /3 more failures were not mailed/);
  assert.ok(held.text.length < 1100, "a long database message is cut");
});
