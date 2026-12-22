import assert from "node:assert/strict";
import { test } from "node:test";
import { checkRules, describeRuleChanges, rulesDocument, rulesOf, type PolicyFacts, type SignInRules } from "./signInRules.ts";

/* the platform's own rules: the built-in defaults */
const PLATFORM_POLICY: PolicyFacts = {
  session: { heartbeatSeconds: 30, idleAfterSeconds: 300, staleAfterSeconds: 900, absoluteLifetimeSeconds: 43200, allowForceTakeover: true },
  throttle: { windowSeconds: 900, maxAttemptsPerAccount: 8, maxAttemptsPerSource: 25, lockoutSeconds: 900 },
  mfa: { require: "admins" }, workspace: { defaultRole: "editor" },
};
const platform = rulesOf(PLATFORM_POLICY);
const ask = (o: Partial<SignInRules> = {}): SignInRules => ({ ...platform, ...o });
const fields = (r: SignInRules, p = platform) => checkRules(r, p).map((x) => x.field);

test("the policy is shown in minutes and hours", () => {
  assert.deepEqual(platform, { idleMinutes: 5, releaseMinutes: 15, maxHours: 12, twoStep: "admins", lockoutAfter: 8, lockoutMinutes: 15, baselineRole: "editor" });
  assert.equal(rulesOf({ ...PLATFORM_POLICY, mfa: { require: "off" } }).twoStep, "admins", "\"off\" still means administrators: they need it whatever is stored");
});

test("the platform's own rules, unchanged, are always acceptable", () => {
  assert.deepEqual(checkRules(platform, platform), []);
});

test("a workspace may be stricter in every direction", () => {
  assert.deepEqual(checkRules(ask({ idleMinutes: 2, releaseMinutes: 5, maxHours: 1, twoStep: "everyone", lockoutAfter: 3, lockoutMinutes: 60 }), platform), []);
  assert.deepEqual(checkRules(ask({ maxHours: 8 }), platform), []);
});

test("a workspace may never be looser than the platform, and is told the platform's figure", () => {
  assert.deepEqual(fields(ask({ idleMinutes: 6 })), ["idleMinutes"]);
  assert.deepEqual(fields(ask({ releaseMinutes: 16 })), ["releaseMinutes"]);
  assert.deepEqual(fields(ask({ maxHours: 13 })), ["maxHours"]);
  assert.deepEqual(fields(ask({ lockoutAfter: 9 })), ["lockoutAfter"], "more wrong passwords is looser");
  assert.deepEqual(fields(ask({ lockoutMinutes: 14 })), ["lockoutMinutes"], "a shorter lock is looser");
  assert.match(checkRules(ask({ maxHours: 24 }), platform)[0].error, /ends every session after 12 hours\. A workspace can make that shorter, not longer/);
  assert.match(checkRules(ask({ lockoutAfter: 50 }), platform)[0].error, /after 8 wrong passwords\. A workspace can allow fewer, not more/);
  const strictPlatform = rulesOf({ ...PLATFORM_POLICY, mfa: { require: "everyone" } });
  assert.deepEqual(fields(ask({ twoStep: "admins" }), strictPlatform), ["twoStep"], "two-step for everyone cannot be relaxed by a workspace");
  assert.deepEqual(fields(ask({ twoStep: "everyone" }), strictPlatform), []);
});

test("every problem is reported at once, each against its own field", () => {
  assert.deepEqual(fields(ask({ idleMinutes: 60, maxHours: 99, lockoutAfter: 100, lockoutMinutes: 1 })).sort(), ["idleMinutes", "lockoutAfter", "lockoutMinutes", "maxHours"]);
});

test("values that would lock the workspace out, or make no sense, are refused", () => {
  assert.deepEqual(fields(ask({ idleMinutes: 1 })), ["idleMinutes"]);
  assert.deepEqual(fields(ask({ idleMinutes: 5, releaseMinutes: 4 })), ["releaseMinutes"], "below the minimum");
  assert.match(checkRules(ask({ idleMinutes: 5, releaseMinutes: 4 }), platform)[0].error, /cannot be less than 5/);
  const p = rulesOf({ ...PLATFORM_POLICY, session: { ...PLATFORM_POLICY.session, idleAfterSeconds: 1800, staleAfterSeconds: 3600 } });
  assert.match(checkRules({ ...p, idleMinutes: 20, releaseMinutes: 10 }, p)[0].error, /cannot be released before it is idle/);
  assert.deepEqual(fields(ask({ maxHours: 0.5 })), ["maxHours"]);
  assert.deepEqual(fields(ask({ lockoutAfter: 2 })), ["lockoutAfter"]);
  assert.deepEqual(fields(ask({ lockoutMinutes: 2000 })), ["lockoutMinutes"]);
  assert.deepEqual(fields(ask({ idleMinutes: Number.NaN })), ["idleMinutes"]);
  assert.deepEqual(fields(ask({ twoStep: "off" as never })), ["twoStep"], "two-step cannot be switched off from here");
  assert.deepEqual(fields(ask({ baselineRole: "owner" })), ["baselineRole"]);
  assert.deepEqual(fields(ask({ baselineRole: "platform_admin" })), ["baselineRole"]);
});

test("the members' baseline role has no floor: it is the workspace's own decision", () => {
  for (const role of [null, "viewer", "reviewer", "editor"]) assert.deepEqual(checkRules(ask({ baselineRole: role }), platform), [], String(role));
});

test("what changed is said in words, with what it was", () => {
  assert.deepEqual(describeRuleChanges(platform, platform), []);
  assert.deepEqual(describeRuleChanges(platform, ask({ maxHours: 8, twoStep: "everyone", baselineRole: null })), [
    "longest session 8 hours (was 12)", "two-step sign-in required for everyone (was administrators only)", "members' baseline role none (was editor)",
  ]);
  assert.deepEqual(describeRuleChanges(platform, ask({ lockoutAfter: 5, lockoutMinutes: 30, idleMinutes: 2 })), ["idle after 2 minutes (was 5)", "locked after 5 wrong passwords (was 8)", "locked for 30 minutes (was 15)"]);
});

test("only what differs from the built-in defaults is stored, and nothing when nothing differs", () => {
  assert.deepEqual(rulesDocument(platform, PLATFORM_POLICY, {}), { policy: { workspace: { defaultRole: "editor" } }, rejected: [] });
  const strict = rulesDocument(ask({ maxHours: 8, twoStep: "everyone", lockoutAfter: 5, baselineRole: null }), PLATFORM_POLICY, {});
  assert.deepEqual(strict.policy, { session: { absoluteLifetimeSeconds: 28800 }, throttle: { maxAttemptsPerAccount: 5 }, mfa: { require: "everyone" }, workspace: { defaultRole: null } });
  assert.deepEqual(strict.rejected, []);
});

test("values this page does not show are carried, not dropped", () => {
  const current: PolicyFacts = { ...PLATFORM_POLICY, session: { ...PLATFORM_POLICY.session, heartbeatSeconds: 20, allowForceTakeover: false }, throttle: { ...PLATFORM_POLICY.throttle, maxAttemptsPerSource: 10 } };
  const doc = rulesDocument(ask({ maxHours: 6 }), current, {}).policy;
  assert.deepEqual(doc.session, { heartbeatSeconds: 20, absoluteLifetimeSeconds: 21600, allowForceTakeover: false });
  assert.deepEqual(doc.throttle, { maxAttemptsPerSource: 10 });
});

test("where the platform overrides a section, the workspace writes its own in full, or the platform's would show through", () => {
  /* the platform has loosened the lock to 20 attempts; this workspace keeps the built-in 8 */
  const platformRaw = { throttle: { maxAttemptsPerAccount: 20 }, session: { absoluteLifetimeSeconds: 86400 } };
  const doc = rulesDocument(platform, PLATFORM_POLICY, platformRaw).policy;
  assert.deepEqual(doc.throttle, { windowSeconds: 900, maxAttemptsPerAccount: 8, maxAttemptsPerSource: 25, lockoutSeconds: 900 });
  assert.equal((doc.session as { absoluteLifetimeSeconds: number }).absoluteLifetimeSeconds, 43200);
  assert.equal(rulesDocument(platform, PLATFORM_POLICY, { throttle: {} }).policy.throttle, undefined, "an empty section overrides nothing");
});

test("the floor holds in seconds too: a platform figure that is not a whole number of minutes cannot be rounded past", () => {
  /* the platform: idle after 90 seconds (shown as "2 minutes"), lock for 100 seconds (shown as "2 minutes") */
  const odd: PolicyFacts = { ...PLATFORM_POLICY, session: { ...PLATFORM_POLICY.session, idleAfterSeconds: 90 }, throttle: { ...PLATFORM_POLICY.throttle, lockoutSeconds: 100 }, mfa: { require: "everyone" } };
  const shown = rulesOf(odd);
  assert.deepEqual([shown.idleMinutes, shown.lockoutMinutes], [2, 2]);
  const doc = rulesDocument({ ...shown, twoStep: "admins" }, odd, {}, odd).policy;
  assert.equal((doc.session as { idleAfterSeconds: number }).idleAfterSeconds, 90, "not 120");
  assert.equal((doc.throttle as { lockoutSeconds: number }).lockoutSeconds, 120, "a longer lock than the platform's is fine");
  assert.deepEqual(doc.mfa, { require: "everyone" }, "and two-step for everyone is kept whatever was sent");
});
