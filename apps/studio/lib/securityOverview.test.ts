import assert from "node:assert/strict";
import { test } from "node:test";
import { ruleLines, securityIssues, securityNavItems, type SecurityOverview } from "./securityOverview.ts";

const rules: SecurityOverview["rules"] = { idleMinutes: 15, releaseMinutes: 30, maxHours: 12, oneSessionAtATime: true, twoStep: "admins", lockoutAfter: 5, lockoutMinutes: 15, baselineRole: "editor" };
type W = NonNullable<SecurityOverview["workspace"]>;
const ws = (o: Partial<W> = {}): SecurityOverview => ({
  admin: true, rules,
  workspace: {
    id: "ws-1", name: "Acme Research",
    sso: { mode: "allowed", configured: true, testedWithCurrentSettings: true, verifiedDomains: 1, pendingDomains: 0, failingDomains: 0, createAccounts: false },
    members: { total: 5, admins: 2, deactivated: 0, openInvitations: 0 }, breakGlass: { usable: 1 }, attention7d: 0, ...o,
  },
});
const member: SecurityOverview = { admin: false, workspace: null, rules };
const sso = (o: Partial<NonNullable<W["sso"]>>) => ({ mode: "allowed" as const, configured: true, testedWithCurrentSettings: true, verifiedDomains: 1, pendingDomains: 0, failingDomains: 0, createAccounts: false, ...o });

test("someone who administers no workspace gets one card, for their own sign-in, and no doors that would not open", () => {
  const items = securityNavItems(member, "workspace");
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].title, items[0].href, items[0].active, items[0].status], ["Sign-in & sessions", "/security", true, { text: "Your account", tone: "neutral" }]);
  assert.deepEqual(securityIssues(member), []);
});

test("an administrator gets four cards in a fixed order, one of them active", () => {
  const items = securityNavItems(ws(), "members");
  assert.deepEqual(items.map((i) => i.area), ["workspace", "log", "members", "sso"]);
  assert.deepEqual(items.map((i) => i.href), ["/security", "/security/audit", "/security/members", "/security/sso"]);
  assert.deepEqual(items.map((i) => i.active), [false, false, true, false]);
  assert.deepEqual(items.map((i) => i.testid), ["security-nav-workspace", "security-log-link", "security-members-link", "security-sso-link"]);
  for (const i of items) assert.ok(i.title && i.subtitle && i.status.text, i.area);
});

test("before the facts arrive there is one card saying so, never a guess", () => {
  assert.deepEqual(securityNavItems(null, "sso").map((i) => i.status.text), ["Loading"]);
  assert.deepEqual(securityNavItems("own-account-only", "sso").map((i) => `${i.title}:${i.status.text}`), ["Sign-in & sessions:Your account"], "and when the server could not say, only the reader's own page");
});

test("each card's status says what is true now", () => {
  const status = (o: SecurityOverview) => Object.fromEntries(securityNavItems(o, "workspace").map((i) => [i.area, `${i.status.tone}:${i.status.text}`]));
  assert.deepEqual(status(ws()), { workspace: "ok:All clear", log: "ok:Nothing flagged", members: "neutral:5 members", sso: "ok:On" });
  assert.equal(status(ws({ members: { total: 1, admins: 1, deactivated: 0, openInvitations: 2 } })).members, "neutral:1 member · 2 invited");
  assert.equal(status(ws({ attention7d: 3 })).log, "warn:3 to review");
  assert.equal(status(ws({ attention7d: null })).log, "neutral:Open", "a log that could not be counted is not called clean");
  assert.equal(status(ws({ sso: null })).sso, "neutral:Not set up");
  assert.equal(status(ws({ sso: sso({ configured: false, mode: "off" }) })).sso, "neutral:Not set up");
  assert.equal(status(ws({ sso: sso({ mode: "required" }) })).sso, "ok:Required");
  assert.equal(status(ws({ sso: sso({ mode: "off" }) })).sso, "neutral:Off");
  assert.equal(status(ws({ sso: sso({ mode: "off", verifiedDomains: 0, pendingDomains: 1 }) })).sso, "warn:Waiting for DNS");
  assert.equal(status(ws({ sso: sso({ mode: "off", testedWithCurrentSettings: false }) })).sso, "warn:Not tested");
});

test("what needs attention is named, with the page that fixes it, and colours the first card", () => {
  assert.deepEqual(securityIssues(ws()), []);
  const lockout = ws({ sso: sso({ mode: "required" }), breakGlass: { usable: 0 } });
  assert.deepEqual(securityIssues(lockout).map((i) => `${i.area}:${i.tone}`), ["sso:error"]);
  assert.match(securityIssues(lockout)[0].text, /no break-glass account would work/);
  assert.deepEqual(securityNavItems(lockout, "workspace")[0].status, { text: "1 to review", tone: "error" });

  assert.match(securityIssues(ws({ sso: sso({ verifiedDomains: 0 }) }))[0].text, /no e-mail domain is verified/);
  assert.match(securityIssues(ws({ sso: sso({ failingDomains: 1 }) }))[0].text, /DNS record for a verified domain is missing/);
  assert.match(securityIssues(ws({ members: { total: 3, admins: 0, deactivated: 0, openInvitations: 0 } }))[0].text, /no active administrator/);
  const one = securityIssues(ws({ members: { total: 3, admins: 1, deactivated: 0, openInvitations: 0 } }));
  assert.deepEqual(one.map((i) => `${i.area}:${i.tone}`), ["members:warn"]);
  assert.deepEqual(securityIssues(ws({ members: { total: 1, admins: 1, deactivated: 0, openInvitations: 0 } })), [], "a workspace of one is not told to find a second administrator");
  const many = ws({ attention7d: 1, members: { total: 3, admins: 1, deactivated: 0, openInvitations: 0 } });
  assert.equal(securityIssues(many).length, 2);
  assert.match(securityIssues(many)[1].text, /^1 event in the security log in the last 7 days is marked for review/);
  assert.deepEqual(securityNavItems(many, "workspace")[0].status, { text: "2 to review", tone: "warn" });
  assert.deepEqual(securityIssues(ws({ sso: sso({ mode: "required" }), breakGlass: null })), [], "break-glass that could not be read is not reported as missing");
});

test("the sign-in rules are sentences built from the policy's own numbers", () => {
  const lines = Object.fromEntries(ruleLines(rules).map((l) => [l.label, l.value]));
  assert.equal(lines["Idle time"], "Quiet after 15 minutes, released after 30 minutes without activity");
  assert.equal(lines["Longest session"], "12 hours, however active");
  assert.equal(lines["Two-step sign-in"], "Required for administrators");
  assert.equal(lines["Wrong passwords"], "The account locks for 15 minutes after 5 failed attempts");
  assert.match(lines["Members' baseline role"], /^Editor on every project/);
  const other = Object.fromEntries(ruleLines({ ...rules, idleMinutes: 1, maxHours: 1, twoStep: "everyone", oneSessionAtATime: false, baselineRole: null, lockoutAfter: 1 }).map((l) => [l.label, l.value]));
  assert.match(other["Idle time"], /^Quiet after 1 minute,/);
  assert.equal(other["Longest session"], "1 hour, however active");
  assert.equal(other["Two-step sign-in"], "Required for everyone");
  assert.equal(other["Sessions"], "More than one device at a time");
  assert.match(other["Wrong passwords"], /after 1 failed attempt$/);
  assert.match(other["Members' baseline role"], /^None/);
});
