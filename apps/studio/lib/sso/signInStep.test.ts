import assert from "node:assert/strict";
import { test } from "node:test";
import { looksLikeEmail, probeFor, signInView, submitStep, type SsoProbe } from "./signInStep.ts";

const none: SsoProbe = { email: "sarah@acme.example", sso: false, required: false };
const allowed: SsoProbe = { ...none, sso: true };
const required: SsoProbe = { ...none, sso: true, required: true };
const ID = "Sarah@Acme.example ";

test("an e-mail address and a User ID are told apart", () => {
  assert.equal(looksLikeEmail(" sarah@acme.example "), true);
  for (const v of ["USR-10001", "sarah", "sarah@acme", "a b@acme.example", ""]) assert.equal(looksLikeEmail(v), false, v);
});

test("an answer about one address says nothing about another", () => {
  assert.equal(probeFor(ID, required), required);
  assert.equal(probeFor("tom@other.example", required), null);
  assert.equal(probeFor(ID, null), null);
});

test("nothing known, a User ID, or no single sign-on: the password form as it always was", () => {
  const plain = { showPassword: true, primary: "password", offerSso: false, offerPasswordInstead: false };
  assert.deepEqual(signInView(ID, null, false), plain);
  assert.deepEqual(signInView("USR-10001", required, false), plain);
  assert.deepEqual(signInView(ID, none, false), plain);
});

test("single sign-on allowed: the password stays, with single sign-on offered beside it", () => {
  assert.deepEqual(signInView(ID, allowed, false), { showPassword: true, primary: "password", offerSso: true, offerPasswordInstead: false });
});

test("single sign-on required: no password box, the button goes to the organisation, and a way to a password remains", () => {
  assert.deepEqual(signInView(ID, required, false), { showPassword: false, primary: "sso", offerSso: false, offerPasswordInstead: true });
  assert.deepEqual(signInView(ID, required, true), { showPassword: true, primary: "password", offerSso: true, offerPasswordInstead: false }, "a break-glass account asking for the password box");
});

test("what the button does", () => {
  assert.equal(submitStep("USR-10001", "", null, false), "password", "a User ID is never asked about");
  assert.equal(submitStep(ID, "pw", null, false), "password", "a typed password is sent without asking first");
  assert.equal(submitStep(ID, "", null, false), "ask", "an address alone: ask where it signs in");
  assert.equal(submitStep(ID, "", none, false), "password", "no single sign-on: the server says the password is missing");
  assert.equal(submitStep(ID, "", allowed, false), "sso", "address only, single sign-on available: go");
  assert.equal(submitStep(ID, "pw", allowed, false), "password");
  assert.equal(submitStep(ID, "pw", required, false), "sso", "an autofilled password does not override the organisation's rule");
  assert.equal(submitStep(ID, "pw", required, true), "password", "unless the person asked for the password box");
  assert.equal(submitStep(ID, "", required, true), "sso");
});
