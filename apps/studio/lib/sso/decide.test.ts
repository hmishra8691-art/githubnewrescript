import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOidcSettings, decideSsoSignIn, refusalMessage, safeReturnPath, settingsHash, type SsoFacts } from "./decide.ts";

const WS = "ws-acme", OTHER = "ws-other";
const facts = (over: Partial<SsoFacts> = {}): SsoFacts => ({
  connection: { id: "c1", workspaceId: WS, mode: "allowed" },
  verifiedDomains: ["acme.example"],
  identity: { subject: "sub-1", email: "sarah@acme.example", emailVerified: true },
  linked: null,
  byEmail: { userId: "u1", workspaceId: WS, status: "active", linkedSubject: null },
  ...over,
});
const why = (f: SsoFacts, p: "login" | "test" = "login") => { const d = decideSsoSignIn(f, p); return d.ok ? (d.create ? "create" : `ok:${d.userId}:${d.link ? "link" : "known"}`) : d.reason; };

test("a first sign-in finds the account by address and ties the provider's id to it", () => {
  assert.equal(why(facts()), "ok:u1:link");
});

test("a later sign-in goes by the provider's id, even when the address has changed", () => {
  const f = facts({ identity: { subject: "sub-1", email: "sarah.lee@acme.example", emailVerified: true }, linked: { userId: "u1", workspaceId: WS, status: "active" }, byEmail: null });
  assert.equal(why(f), "ok:u1:known");
});

test("one customer's provider cannot vouch for an address in a domain its workspace has not proved", () => {
  assert.equal(why(facts({ identity: { subject: "s", email: "ceo@victim.example", emailVerified: true }, byEmail: { userId: "u9", workspaceId: OTHER, status: "active", linkedSubject: null } })), "domain_not_verified");
  assert.equal(why(facts({ verifiedDomains: [] })), "domain_not_verified");
  assert.equal(why(facts({ identity: { subject: "s", email: "sarah@sub.acme.example", emailVerified: true } })), "domain_not_verified", "a subdomain is its own domain");
  assert.equal(why(facts({ identity: { subject: "s", email: "sarah@acme.example.evil.test", emailVerified: true } })), "domain_not_verified");
});

test("an account in another workspace is refused even when the domain is proved here", () => {
  assert.equal(why(facts({ byEmail: { userId: "u2", workspaceId: OTHER, status: "active", linkedSubject: null } })), "other_workspace");
  assert.equal(why(facts({ byEmail: { userId: "u2", workspaceId: null, status: "active", linkedSubject: null } })), "other_workspace");
  assert.equal(why(facts({ linked: { userId: "u2", workspaceId: OTHER, status: "active" } })), "other_workspace");
});

test("disabling someone in ResLens wins over the provider saying yes", () => {
  assert.equal(why(facts({ byEmail: { userId: "u1", workspaceId: WS, status: "disabled", linkedSubject: null } })), "disabled");
  assert.equal(why(facts({ linked: { userId: "u1", workspaceId: WS, status: "disabled" } })), "disabled");
});

test("no address, an unverified address, nobody with that address, a recycled address", () => {
  assert.equal(why(facts({ identity: { subject: "s", email: null, emailVerified: null } })), "no_email");
  assert.equal(why(facts({ identity: { subject: "s", email: "sarah@acme.example", emailVerified: false } })), "email_unverified");
  assert.equal(why(facts({ identity: { subject: "s", email: "sarah@acme.example", emailVerified: null } })), "ok:u1:link", "a provider that says nothing about verification is accepted: the domain is proved");
  assert.equal(why(facts({ byEmail: null })), "no_account");
  assert.equal(why(facts({ byEmail: { userId: "u1", workspaceId: WS, status: "active", linkedSubject: "sub-of-the-previous-sarah" } })), "identity_conflict");
  assert.equal(why(facts({ byEmail: { userId: "u1", workspaceId: WS, status: "active", linkedSubject: "sub-1" } })), "ok:u1:link");
});

test("switched off: nobody signs in, but an administrator can still test", () => {
  const off = facts({ connection: { id: "c1", workspaceId: WS, mode: "off" } });
  assert.equal(why(off), "sso_off");
  assert.equal(why(off, "test"), "ok:u1:link");
});

test("what a person is told does not say which addresses or workspaces exist", () => {
  const told = new Set((["sso_off", "no_email", "email_unverified", "domain_not_verified", "no_account", "other_workspace", "identity_conflict"] as const).map((r) => refusalMessage(r, "person")));
  assert.equal(told.size, 1, "one sentence for every reason that would reveal something");
  assert.match(refusalMessage("disabled", "person"), /has been disabled/);
  assert.match(refusalMessage("domain_not_verified", "administrator"), /Verify the domain first/);
  assert.match(refusalMessage("no_email", "administrator"), /Entra/);
});

test("the provider's details as typed", () => {
  assert.deepEqual(checkOidcSettings({ issuer: " https://acme.okta.com/ ", clientId: " 0oa1 ", clientSecret: " s " }, false), { ok: true, issuer: "https://acme.okta.com", clientId: "0oa1", clientSecret: "s" });
  assert.deepEqual(checkOidcSettings({ issuer: "https://login.microsoftonline.com/tenant-id/v2.0", clientId: "abc" }, true), { ok: true, issuer: "https://login.microsoftonline.com/tenant-id/v2.0", clientId: "abc", clientSecret: undefined }, "an empty secret keeps the stored one");
  for (const [bad, re] of [
    [{ issuer: "", clientId: "a", clientSecret: "s" }, /Enter the issuer/],
    [{ issuer: "http://acme.okta.com", clientId: "a", clientSecret: "s" }, /https:\/\//],
    [{ issuer: "acme.okta.com", clientId: "a", clientSecret: "s" }, /web address/],
    [{ issuer: "https://u:p@acme.okta.com", clientId: "a", clientSecret: "s" }, /address only/],
    [{ issuer: "https://acme.okta.com?x=1", clientId: "a", clientSecret: "s" }, /address only/],
    [{ issuer: "https://acme.okta.com/.well-known/openid-configuration", clientId: "a", clientSecret: "s" }, /without the/],
    [{ issuer: "https://acme.okta.com", clientId: "", clientSecret: "s" }, /client ID/],
    [{ issuer: "https://acme.okta.com", clientId: "a" }, /client secret/],
  ] as const) {
    const r = checkOidcSettings(bad, false);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(!r.ok ? r.error : "", re);
  }
});

test("the settings fingerprint changes with anything a test depends on, and never holds the secret", () => {
  const base = { protocol: "oidc", issuer: "https://a", clientId: "c", secretSetAt: "2026-12-14T00:00:00Z" };
  const h = settingsHash(base);
  assert.match(h, /^[0-9a-f]{32}$/);
  assert.equal(settingsHash({ ...base }), h);
  for (const change of [{ issuer: "https://b" }, { clientId: "d" }, { secretSetAt: "2026-12-15T00:00:00Z" }, { protocol: "saml" }]) assert.notEqual(settingsHash({ ...base, ...change }), h, JSON.stringify(change));
});

test("after sign-in the browser goes to a path inside this app, or the front page", () => {
  assert.equal(safeReturnPath("/studio/abc?tab=flow"), "/studio/abc?tab=flow");
  for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", null, "/api/auth/logout", "/login?next=/", "/x\r\nSet-Cookie: a=b", "/" + "a".repeat(600)]) assert.equal(safeReturnPath(bad), "/", String(bad));
});

/* ---------------------------------------------------------------- patch 4: accounts created on first sign-in */
const creating = (over: Partial<SsoFacts> = {}): SsoFacts => facts({ connection: { id: "c1", workspaceId: WS, mode: "allowed", createAccounts: true }, byEmail: null, ...over });

test("someone new, vouched for by the workspace's provider in a verified domain, gets an account when the workspace creates them", () => {
  assert.equal(why(creating()), "create");
  assert.equal(why(creating({ connection: { id: "c1", workspaceId: WS, mode: "required", createAccounts: true } })), "create");
  assert.equal(why(facts({ byEmail: null })), "no_account", "not unless the workspace switched it on");
  assert.equal(why(creating({ connection: { id: "c1", workspaceId: WS, mode: "allowed", createAccounts: false } })), "no_account");
});

test("creating accounts opens no door the other checks keep shut", () => {
  assert.equal(why(creating({ connection: { id: "c1", workspaceId: WS, mode: "off", createAccounts: true } })), "sso_off");
  assert.equal(why(creating({ identity: { subject: "s", email: "ceo@victim.example", emailVerified: true, name: null } })), "domain_not_verified", "never for an address outside the workspace's proved domains");
  assert.equal(why(creating({ identity: { subject: "s", email: "new@sub.acme.example", emailVerified: true, name: null } })), "domain_not_verified");
  assert.equal(why(creating({ identity: { subject: "s", email: null, emailVerified: null, name: null } })), "no_email");
  assert.equal(why(creating({ identity: { subject: "s", email: "new@acme.example", emailVerified: false, name: null } })), "email_unverified");
  assert.equal(why(creating({ verifiedDomains: [] })), "domain_not_verified");
});

test("an address that already has an account is never created again, wherever that account is", () => {
  assert.equal(why(creating({ byEmail: { userId: "u1", workspaceId: WS, status: "active", linkedSubject: null } })), "ok:u1:link", "the existing account is used");
  assert.equal(why(creating({ byEmail: { userId: "u9", workspaceId: OTHER, status: "active", linkedSubject: null } })), "other_workspace", "an account in another workspace is not pulled in, and no second one is made");
  assert.equal(why(creating({ byEmail: { userId: "u1", workspaceId: WS, status: "disabled", linkedSubject: null } })), "disabled", "a disabled account is not replaced by a fresh one");
  assert.equal(why(creating({ byEmail: { userId: "u1", workspaceId: WS, status: "active", linkedSubject: "someone-else" } })), "identity_conflict");
  assert.equal(why(creating({ linked: { userId: "u1", workspaceId: WS, status: "disabled" } })), "disabled", "nor is someone the provider id already names");
});

test("a test sign-in for an address with no account passes when accounts would be created, and creates nothing", () => {
  const d = decideSsoSignIn(creating(), "test");
  assert.deepEqual(d, { ok: true, create: true, userId: null, link: true });
  assert.equal(why(facts({ byEmail: null }), "test"), "no_account");
});
