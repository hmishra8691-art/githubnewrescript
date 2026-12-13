import assert from "node:assert/strict";
import { test } from "node:test";
import { addressHashOf, shareEventIsAudited, sourceFromDetail, sourceOf, writeAuditRow } from "./auditWrite.ts";

const req = (h: Record<string, string>) => ({ headers: { get: (n: string) => h[n.toLowerCase()] ?? null } });
const noSleep = { sleep: async () => {} };

test("a row the database accepts is written once", async () => {
  let calls = 0;
  assert.deepEqual(await writeAuditRow(async () => { calls++; return { error: null }; }, noSleep), { ok: true, attempts: 1 });
  assert.equal(calls, 1);
});

test("a refused row is tried once more, and a second refusal is reported with the database's words", async () => {
  let calls = 0;
  const slept: number[] = [];
  const r = await writeAuditRow(async () => { calls++; return { error: { message: "duplicate key value violates unique constraint" } }; }, { sleep: async (ms) => { slept.push(ms); } });
  assert.deepEqual(r, { ok: false, attempts: 2, error: "duplicate key value violates unique constraint" });
  assert.equal(calls, 2);
  assert.deepEqual(slept, [150], "one short wait between the two tries, none after the last");
});

test("a refusal followed by success is a success on the second try", async () => {
  let calls = 0;
  const r = await writeAuditRow(async () => (++calls === 1 ? { error: { message: "timeout" } } : { error: null }), noSleep);
  assert.deepEqual(r, { ok: true, attempts: 2 });
});

test("a thrown error is caught, retried and never thrown on", async () => {
  let calls = 0;
  const r = await writeAuditRow(async () => { calls++; throw new Error("fetch failed"); }, noSleep);
  assert.deepEqual(r, { ok: false, attempts: 2, error: "fetch failed" });
  assert.equal(calls, 2);
});

test("where a request came from: browser, system and the reported country; never invented", () => {
  const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  assert.deepEqual(sourceOf(req({ "user-agent": ua, "x-vercel-ip-country": "in" })), { device: "Chrome on macOS", country: "IN" });
  assert.deepEqual(sourceOf(req({ "user-agent": ua })), { device: "Chrome on macOS" }, "no header, no country");
  for (const bad of ["", "IND", "1N", "XX", "<script>"]) {
    assert.equal("country" in sourceOf(req({ "user-agent": ua, "x-vercel-ip-country": bad })), false, bad);
  }
  assert.deepEqual(sourceOf(req({})), { device: "Unknown device" });
});

test("the address is stored only as a salted hash", () => {
  const a = addressHashOf(req({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }), "s1");
  assert.match(a!, /^[0-9a-f]{24}$/);
  assert.equal(a, addressHashOf(req({ "x-real-ip": "203.0.113.7" }), "s1"), "the first forwarded address is the caller");
  assert.notEqual(a, addressHashOf(req({ "x-forwarded-for": "203.0.113.7" }), "s2"), "another salt, another hash");
  assert.equal(addressHashOf(req({}), "s1"), null);
});

test("the source shown in the log: new rows, older sign-in rows, and rows with neither", () => {
  assert.deepEqual(sourceFromDetail({ source: { device: "Chrome on macOS", country: "IN" } }), { device: "Chrome on macOS", country: "IN" });
  assert.deepEqual(sourceFromDetail({ device: "Safari on iOS", identifierKind: "email" }), { device: "Safari on iOS", country: null });
  assert.deepEqual(sourceFromDetail({ source: { device: "Edge on Windows", country: "india" } }), { device: "Edge on Windows", country: null });
  assert.deepEqual(sourceFromDetail({ format: "csv" }), { device: null, country: null });
  assert.deepEqual(sourceFromDetail(null), { device: null, country: null });
});

test("a shared report: the first view from a viewer in a day is audited, a refresh is not", () => {
  assert.equal(shareEventIsAudited(1), true);
  assert.equal(shareEventIsAudited(0), true);
  assert.equal(shareEventIsAudited(2), false);
  assert.equal(shareEventIsAudited(40), false);
  assert.equal(shareEventIsAudited(null), true, "when the count could not be read, record rather than drop");
});
