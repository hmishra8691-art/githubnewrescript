import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionsToEndOnRequire, canRemoveBreakGlass, canRequireSso, passwordRefusalMessage, passwordRule, usableBreakGlass, type BreakGlassCandidate, type PasswordFacts } from "./required.ts";

const facts = (over: Partial<PasswordFacts> = {}): PasswordFacts => ({ mode: "required", email: "sarah@acme.example", verifiedDomains: ["acme.example"], breakGlass: false, guestsMayUsePassword: true, ...over });

test("off, allowed, and a workspace with no connection: passwords work for everyone", () => {
  for (const mode of ["off", "allowed", null] as const) assert.deepEqual(passwordRule(facts({ mode })), { allowed: true, breakGlass: false, guest: false, twoStep: false });
  assert.deepEqual(passwordRule(facts({ mode: "allowed", breakGlass: true })), { allowed: true, breakGlass: false, guest: false, twoStep: true },
    "a break-glass account is asked for two-step sign-in from the day it is chosen (that is how it sets it up), but is not the emergency route until SSO is required");
});

test("required: an account in the workspace's domain cannot use a password", () => {
  assert.deepEqual(passwordRule(facts()), { allowed: false, reason: "sso_required" });
  assert.deepEqual(passwordRule(facts({ email: "SARAH@Acme.Example" })), { allowed: false, reason: "sso_required" });
});

test("required: a break-glass account keeps its password, and the sign-in is marked as the emergency route", () => {
  assert.deepEqual(passwordRule(facts({ breakGlass: true })), { allowed: true, breakGlass: true, guest: false, twoStep: true });
  assert.deepEqual(passwordRule(facts({ breakGlass: true, email: "consultant@elsewhere.example" })), { allowed: true, breakGlass: true, guest: false, twoStep: true });
});

test("required: an account outside the workspace's domains follows the workspace's choice for guests", () => {
  const guest = { email: "consultant@elsewhere.example" };
  assert.deepEqual(passwordRule(facts(guest)), { allowed: true, breakGlass: false, guest: true, twoStep: false });
  assert.deepEqual(passwordRule(facts({ ...guest, guestsMayUsePassword: false })), { allowed: false, reason: "guest_refused" });
  assert.deepEqual(passwordRule(facts({ email: "sarah@sub.acme.example" })), { allowed: true, breakGlass: false, guest: true, twoStep: false }, "a subdomain the workspace has not verified is outside");
  assert.deepEqual(passwordRule(facts({ email: null, guestsMayUsePassword: false })), { allowed: false, reason: "guest_refused" });
  assert.deepEqual(passwordRule(facts({ verifiedDomains: [] })), { allowed: true, breakGlass: false, guest: true, twoStep: false }, "with no verified domain nobody can use SSO, so nobody is held to it");
});

test("what a refused person is told names the way in, or who to ask", () => {
  assert.match(passwordRefusalMessage("sso_required"), /Sign in with single sign-on/);
  assert.match(passwordRefusalMessage("guest_refused"), /Ask the workspace's administrator/);
});

const cand = (over: Partial<BreakGlassCandidate> = {}): BreakGlassCandidate => ({ userId: "u1", name: "Sarah Lee", status: "active", workspaceAdmin: true, breakGlass: true, hasTwoStep: true, ...over });

test("a break-glass account that would work: an active workspace administrator with two-step sign-in", () => {
  assert.equal(usableBreakGlass(cand()), true);
  for (const bad of [{ breakGlass: false }, { workspaceAdmin: false }, { status: "disabled" }, { hasTwoStep: false }]) assert.equal(usableBreakGlass(cand(bad)), false, JSON.stringify(bad));
});

test("before \"required\": a verified domain, a test that passed with these settings, and a break-glass account that would work", () => {
  const ready = { verifiedDomains: 1, testedWithCurrentSettings: true, candidates: [cand()] };
  assert.deepEqual(canRequireSso(ready), { ok: true });
  const why = (o: Partial<typeof ready>) => { const r = canRequireSso({ ...ready, ...o }); return r.ok ? "ok" : r.error; };
  assert.match(why({ verifiedDomains: 0 }), /Verify at least one e-mail domain/);
  assert.match(why({ testedWithCurrentSettings: false }), /Run a test sign-in first/);
  assert.match(why({ candidates: [] }), /Choose at least one break-glass account/);
  assert.match(why({ candidates: [cand({ breakGlass: false })] }), /Choose at least one break-glass account/);
  assert.match(why({ candidates: [cand({ hasTwoStep: false })] }), /Sarah Lee has not set up two-step sign-in/);
  assert.match(why({ candidates: [cand({ workspaceAdmin: false })] }), /is not a workspace administrator/);
  assert.match(why({ candidates: [cand({ status: "disabled" })] }), /is disabled/);
  assert.equal(why({ candidates: [cand({ hasTwoStep: false }), cand({ userId: "u2", name: "Tom" })] }), "ok", "one that works is enough");
});

test("the last break-glass account that works cannot be removed while single sign-on is required", () => {
  const two = [cand(), cand({ userId: "u2" })];
  assert.deepEqual(canRemoveBreakGlass("required", two, "u1"), { ok: true });
  const last = canRemoveBreakGlass("required", [cand(), cand({ userId: "u2", hasTwoStep: false })], "u1");
  assert.equal(last.ok, false);
  assert.match(!last.ok ? last.error : "", /last break-glass account that would work/);
  assert.deepEqual(canRemoveBreakGlass("allowed", [cand()], "u1"), { ok: true }, "while passwords still work there is nothing to protect");
  assert.deepEqual(canRemoveBreakGlass(null, [cand()], "u1"), { ok: true });
});

test("switching to \"required\" ends the sessions of exactly the people it now holds to single sign-on", () => {
  const m = (userId: string, email: string | null, o: { status?: string; breakGlass?: boolean } = {}) => ({ userId, email, status: o.status ?? "active", breakGlass: o.breakGlass ?? false });
  const members = [
    m("actor", "admin@acme.example"), m("sarah", "Sarah@Acme.example"), m("glass", "tom@acme.example", { breakGlass: true }),
    m("guest", "consultant@elsewhere.example"), m("off", "old@acme.example", { status: "disabled" }), m("none", null), m("sub", "x@sub.acme.example"),
  ];
  assert.deepEqual(sessionsToEndOnRequire(members, ["acme.example"], "actor"), ["sarah"]);
  assert.deepEqual(sessionsToEndOnRequire(members, [], "actor"), [], "with no verified domain nobody is held to it");
  assert.deepEqual(sessionsToEndOnRequire(members, ["acme.example"], "someone-else"), ["actor", "sarah"], "the administrator is spared only when they are the one switching");
});
