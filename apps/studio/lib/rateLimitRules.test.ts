import assert from "node:assert/strict";
import { test } from "node:test";
import { EXPENSIVE_BUCKETS, RATE_BUCKETS, expensiveBucketFor, tooManyMessage, tooManyWorkMessage, verdictFrom } from "./rateLimitRules.ts";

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

test("expensive work: model calls, imports, exports and analysis runs each count against their own bucket", () => {
  const b = (m: string, p: string) => expensiveBucketFor(m, p)?.bucket ?? null;
  for (const p of ["/api/ai/translate", "/api/ai/transcribe", "/api/copilot/turn", "/api/copilot/tasks", "/api/copilot/tasks/abc/retry", "/api/help/ask", "/api/designs/interpret", "/api/surveys/s1/qual/synthesis", "/api/surveys/s1/qual/ask", "/api/account/ai/test"]) assert.equal(b("POST", p), "work.ai", p);
  for (const p of ["/api/import/analyze", "/api/import/portfolio", "/api/localization/import", "/api/surveys/s1/import-data", "/api/surveys/s1/data/import", "/api/import/sessions/abc/intelligent"]) assert.equal(b("POST", p), "work.import", p);
  for (const p of ["/api/surveys/s1/export/xlsx", "/api/surveys/s1/export/survey", "/api/surveys/s1/qual/export", "/api/simulation/export", "/api/localization/export"]) { assert.equal(b("POST", p), "work.export", p); assert.equal(b("GET", p), "work.export", `${p} by GET: an export is work whatever the method`); }
  for (const p of ["/api/surveys/s1/analytics", "/api/surveys/s1/analytics/runs", "/api/surveys/s1/analytics/ask"]) assert.equal(b("POST", p), "work.analytics", p);
});

test("expensive work: ordinary requests, reads and look-alike paths are not counted", () => {
  const b = (m: string, p: string) => expensiveBucketFor(m, p);
  for (const [m, p] of [["POST", "/api/surveys/s1/draft"], ["POST", "/api/auth/login"], ["GET", "/api/copilot/tasks"], ["GET", "/api/surveys/s1/analytics/runs"], ["GET", "/api/ai/health"], ["POST", "/api/ai/health"],
    ["POST", "/api/surveys/s1/export-presets"], ["POST", "/api/import/sessions/abc/decisions"], ["POST", "/api/import/sessions"], ["POST", "/api/copilot/context"], ["POST", "/api/surveys/s1/analytics-tools"], ["POST", "/api/help/feedback"], ["DELETE", "/api/copilot/tasks/abc"]]) assert.equal(b(m, p), null, `${m} ${p}`);
});

test("expensive work: the limits are generous and the refusal speaks about the account, not the network", () => {
  for (const x of Object.values(EXPENSIVE_BUCKETS)) { assert.ok(x.limit >= 60 && x.windowSeconds === 300, x.bucket); assert.match(x.bucket, /^work\./); }
  assert.match(tooManyWorkMessage(30), /one account/);
  assert.match(tooManyWorkMessage(30), /30 seconds/);
  assert.match(tooManyWorkMessage(200), /4 minutes/);
  assert.doesNotMatch(tooManyWorkMessage(30), /network/);
});
