import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDomain, newDomainToken } from "./domainCheck.ts";

const token = "t".repeat(43);
const err = (code: string) => Object.assign(new Error(code), { code });

test("the lookup asks for the verification name and recognises the record", async () => {
  const asked: string[] = [];
  const r = await checkDomain("acme.com", token, async (n) => { asked.push(n); return [["v=spf1 -all"], [`reslens-verify=${token}`]]; });
  assert.deepEqual(asked, ["_reslens-verify.acme.com"]);
  assert.deepEqual(r, { outcome: "proved", error: null });
});

test("no record, and a record with another value, are both absent, each with its own sentence", async () => {
  for (const code of ["ENOTFOUND", "ENODATA"]) {
    const r = await checkDomain("acme.com", token, async () => { throw err(code); });
    assert.equal(r.outcome, "absent", code);
    assert.match(r.error!, /No TXT record was found at _reslens-verify\.acme\.com/);
  }
  const empty = await checkDomain("acme.com", token, async () => []);
  assert.equal(empty.outcome, "absent");
  const wrong = await checkDomain("acme.com", token, async () => [["reslens-verify=someone-elses-token"]]);
  assert.equal(wrong.outcome, "absent");
  assert.match(wrong.error!, /its value is not the one shown here/);
});

test("a lookup that fails is unknown, never absent", async () => {
  for (const code of ["ESERVFAIL", "ETIMEOUT", "ECONNREFUSED", "EREFUSED"]) {
    const r = await checkDomain("acme.com", token, async () => { throw err(code); });
    assert.equal(r.outcome, "unknown", code);
    assert.match(r.error!, /Nothing was changed/);
  }
});

test("a token is 43 URL-safe characters and never the same twice", () => {
  const a = newDomainToken(), b = newDomainToken();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
});
