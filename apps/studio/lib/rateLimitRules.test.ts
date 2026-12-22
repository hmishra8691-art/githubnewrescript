import assert from "node:assert/strict";
import { test } from "node:test";
import { RATE_BUCKETS, tooManyMessage, verdictFrom } from "./rateLimitRules.ts";

test("only a clear \"over the limit\" from the database refuses a request", () => {
  assert.deepEqual(verdictFrom({ allowed: true, hits: 3, retry_after_seconds: 0 }, null), { allowed: true });
  assert.deepEqual(verdictFrom({ allowed: false, hits: 61, retry_after_seconds: 42 }, null), { allowed: false, retryAfterSeconds: 42 });
  assert.deepEqual(verdictFrom({ allowed: false, retry_after_seconds: 12.2 }, null), { allowed: false, retryAfterSeconds: 13 });
});

test("when the count cannot be taken the request is allowed: a broken limiter must not lock sign-in", () => {
  assert.deepEqual(verdictFrom(null, { message: "relation \"request_rate_events\" does not exist" }), { allowed: true }, "no migration yet");
  assert.deepEqual(verdictFrom({ allowed: false, retry_after_seconds: 30 }, { message: "timeout" }), { allowed: true }, "an error outranks whatever came with it");
  for (const odd of [null, undefined, "false", 0, [], {}]) assert.deepEqual(verdictFrom(odd, null), { allowed: true }, JSON.stringify(odd));
});

test("a wait the database did not state sensibly becomes a minute, and never more than an hour", () => {
  assert.deepEqual(verdictFrom({ allowed: false }, null), { allowed: false, retryAfterSeconds: 60 });
  assert.deepEqual(verdictFrom({ allowed: false, retry_after_seconds: -5 }, null), { allowed: false, retryAfterSeconds: 60 });
  assert.deepEqual(verdictFrom({ allowed: false, retry_after_seconds: 999999 }, null), { allowed: false, retryAfterSeconds: 3600 });
});

test("the limits leave room for an office behind one address, and each bucket has its own name", () => {
  assert.ok(RATE_BUCKETS.ssoStart.limit >= 60, "sixty look-ups in five minutes from one network");
  assert.ok(RATE_BUCKETS.inviteLookup.limit <= RATE_BUCKETS.ssoStart.limit, "guessing tokens gets less room than asking about an address");
  assert.equal(new Set(Object.values(RATE_BUCKETS).map((b) => b.bucket)).size, Object.keys(RATE_BUCKETS).length, "no two share a counter");
  assert.deepEqual([RATE_BUCKETS.signup.limit, RATE_BUCKETS.signup.windowSeconds], [10, 3600], "ten new accounts an hour from one network address");
  for (const b of Object.values(RATE_BUCKETS)) assert.ok(b.windowSeconds <= 3600, "the database keeps an hour of history");
  assert.equal(tooManyMessage(42), "Too many requests from this network just now. Try again in 42 seconds.");
  assert.equal(tooManyMessage(200), "Too many requests from this network just now. Try again in 4 minutes.");
});
