import assert from "node:assert/strict";
import { test } from "node:test";
import { domainOfEmail, graceDaysLeft, nextDomainState, parseDomain, txtProves, txtRecordFor, SSO_DOMAIN_GRACE_MS, type DomainState } from "./domains.ts";

const dom = (s: unknown) => { const r = parseDomain(s); return r.ok ? r.domain : `refused: ${r.error}`; };

test("a domain as people paste it is reduced to the domain", () => {
  assert.equal(dom("acme.com"), "acme.com");
  assert.equal(dom("  ACME.Com. "), "acme.com");
  assert.equal(dom("@acme.com"), "acme.com");
  assert.equal(dom("sarah@research.acme.co.uk"), "research.acme.co.uk");
  assert.equal(dom("https://www.acme.com/about?x=1"), "www.acme.com");
  assert.equal(dom("acme.com:443"), "acme.com");
  assert.equal(dom("bücher.example"), "xn--bcher-kva.example", "an internationalised name is stored in its ASCII form");
});

test("what is not a domain an organisation owns is refused with a sentence", () => {
  for (const bad of ["", "   ", "localhost", "acme", "acme..com", "-acme.com", "acme-.com", "ac me.com", "192.168.1.1", "a".repeat(64) + ".com", "exa_mple.com"]) {
    assert.match(dom(bad), /^refused: /, JSON.stringify(bad));
  }
  assert.match(dom("gmail.com"), /public mailbox provider/);
  assert.match(dom("someone@outlook.com"), /public mailbox provider/);
  assert.match(dom(null), /^refused: Enter your e-mail domain/);
});

test("the domain of an address", () => {
  assert.equal(domainOfEmail("Sarah.Lee@Acme.COM"), "acme.com");
  assert.equal(domainOfEmail("a@b@acme.com"), null, "two @ is not one address");
  for (const bad of ["", "acme.com", "@acme.com", "sarah@", "sarah@localhost", "sarah lee@acme.com", null]) assert.equal(domainOfEmail(bad), null, String(bad));
});

test("the record to publish, and what proves it", () => {
  const token = "k3Jd9".repeat(9);
  assert.deepEqual(txtRecordFor("acme.com", token), { name: "_reslens-verify.acme.com", type: "TXT", value: `reslens-verify=${token}` });
  assert.equal(txtProves([[`reslens-verify=${token}`]], token), true);
  assert.equal(txtProves([["v=spf1 include:_spf.example ~all"], [`reslens-verify=${token}`]], token), true, "among other records");
  assert.equal(txtProves([[`reslens-verify=${token.slice(0, 20)}`, token.slice(20)]], token), true, "a value split into chunks is joined");
  assert.equal(txtProves([[` "reslens-verify=${token}" `]], token), true, "quotes a DNS panel added are ignored");
  assert.equal(txtProves([`reslens-verify=${token}`], token), true, "a resolver that returns plain strings");
  assert.equal(txtProves([[`reslens-verify=${token}x`]], token), false, "a longer value is not the token");
  assert.equal(txtProves([[`reslens-verify=${token.toUpperCase()}`]], token), false, "the token is compared exactly");
  assert.equal(txtProves([[token]], token), false, "the bare token without its prefix");
  assert.equal(txtProves([], token), false);
});

const T0 = new Date("2026-12-14T00:00:00Z");
const days = (n: number) => new Date(T0.getTime() + n * 24 * 3600_000);
const pending: DomainState = { status: "pending", verifiedAt: null, failingSince: null };
const verified: DomainState = { status: "verified", verifiedAt: T0.toISOString(), failingSince: null };

test("a claim is verified when the record is read, and waits otherwise", () => {
  assert.deepEqual(nextDomainState(pending, "proved", T0), { status: "verified", verifiedAt: T0.toISOString(), failingSince: null, event: "verified" });
  assert.deepEqual(nextDomainState(pending, "absent", T0), { ...pending, event: null });
  assert.deepEqual(nextDomainState(pending, "unknown", T0), { ...pending, event: null });
});

test("a verified domain that loses its record has seven days, then lapses", () => {
  const d1 = nextDomainState(verified, "absent", days(1));
  assert.deepEqual(d1, { status: "verified", verifiedAt: T0.toISOString(), failingSince: days(1).toISOString(), event: null });
  assert.equal(graceDaysLeft(d1, days(1)), 7);
  const d5 = nextDomainState(d1, "absent", days(5));
  assert.equal(d5.status, "verified");
  assert.equal(d5.failingSince, days(1).toISOString(), "the clock keeps its start");
  assert.equal(graceDaysLeft(d5, days(5)), 3);
  const almost = nextDomainState(d5, "absent", new Date(days(1).getTime() + SSO_DOMAIN_GRACE_MS - 1));
  assert.equal(almost.status, "verified");
  const d8 = nextDomainState(d5, "absent", days(8));
  assert.deepEqual(d8, { status: "lapsed", verifiedAt: T0.toISOString(), failingSince: days(1).toISOString(), event: "lost" });
  assert.equal(graceDaysLeft(d8, days(8)), null);
});

test("the record coming back clears the clock; after a lapse it verifies again", () => {
  const failing = nextDomainState(verified, "absent", days(1));
  assert.deepEqual(nextDomainState(failing, "proved", days(2)), { status: "verified", verifiedAt: T0.toISOString(), failingSince: null, event: "recovered" });
  assert.deepEqual(nextDomainState(verified, "proved", days(2)), { ...verified, event: null }, "nothing to report when nothing was wrong");
  const lapsed: DomainState = { status: "lapsed", verifiedAt: T0.toISOString(), failingSince: days(1).toISOString() };
  assert.deepEqual(nextDomainState(lapsed, "proved", days(20)), { status: "verified", verifiedAt: days(20).toISOString(), failingSince: null, event: "verified" });
  assert.deepEqual(nextDomainState(lapsed, "absent", days(20)), { ...lapsed, event: null });
});

test("a name server that does not answer is not evidence the record is gone", () => {
  assert.deepEqual(nextDomainState(verified, "unknown", days(30)), { ...verified, event: null });
  const failing = nextDomainState(verified, "absent", days(1));
  const later = nextDomainState(failing, "unknown", days(30));
  assert.equal(later.status, "verified", "an unanswered check never lapses a domain, even past the grace period");
  assert.equal(later.failingSince, days(1).toISOString());
});
