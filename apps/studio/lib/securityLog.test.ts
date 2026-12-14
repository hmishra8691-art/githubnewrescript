import assert from "node:assert/strict";
import { test } from "node:test";
import { AUDIT_EVENTS, auditSeverity, describeEvent, isSecurityEvent, SECURITY_EVENT_LIST } from "@rescript/access";
import {
  actionsFor, csvCell, describeChainCheck, filtersForRecord, logCsv, logFileName, logScopeFor, parseLogQuery,
  LOG_CSV_HEADER, LOG_PAGE_MAX, type LogEvent,
} from "./securityLog.ts";

const A = "cccc0000-0000-4000-8000-00000000000a";
const B = "cccc0000-0000-4000-8000-00000000000b";
const q = (s: string) => parseLogQuery(new URLSearchParams(s));

test("who reads what: a workspace administrator reads their own workspace and no other", () => {
  const me = { customerId: A, isPlatformAdmin: false, isWorkspaceAdmin: true };
  assert.deepEqual(logScopeFor(me, null), { ok: true, kind: "workspace", workspaceId: A, via: "workspace_admin" });
  assert.deepEqual(logScopeFor(me, A.toUpperCase()), { ok: true, kind: "workspace", workspaceId: A, via: "workspace_admin" });
  const other = logScopeFor(me, B);
  assert.equal(other.ok, false);
  assert.equal(!other.ok && other.code, "other_workspace", "refused, not answered with their own");
  const none = logScopeFor(me, "none");
  assert.equal(!none.ok && none.status, 403, "the rows of no workspace are the platform's");
});

test("who reads what: everyone else is refused, and a platform administrator names the workspace", () => {
  const member = logScopeFor({ customerId: A, isPlatformAdmin: false, isWorkspaceAdmin: false }, null);
  assert.equal(!member.ok && member.code, "not_workspace_admin");
  const orphan = logScopeFor({ customerId: null, isPlatformAdmin: false, isWorkspaceAdmin: true }, null);
  assert.equal(!orphan.ok && orphan.code, "no_workspace");

  const admin = { customerId: A, isPlatformAdmin: true, isWorkspaceAdmin: false };
  assert.deepEqual(logScopeFor(admin, null), { ok: true, kind: "workspace", workspaceId: A, via: "platform_admin" });
  assert.deepEqual(logScopeFor(admin, B), { ok: true, kind: "workspace", workspaceId: B, via: "platform_admin" });
  assert.deepEqual(logScopeFor(admin, "none"), { ok: true, kind: "unassigned", via: "platform_admin" });
  const bad = logScopeFor(admin, "everything");
  assert.equal(!bad.ok && bad.status, 400);
  assert.deepEqual(logScopeFor({ ...admin, customerId: null }, null), { ok: true, kind: "unassigned", via: "platform_admin" });
});

test("the query: defaults, and a bare date as `to` means the end of that day", () => {
  const d = q("");
  assert.ok(d.ok);
  assert.deepEqual(d.ok && d.query, { view: "security", category: null, action: null, actor: null, project: null, from: null, to: null, before: null, limit: 100, format: "json" });
  const r = q("from=2026-12-01&to=2026-12-13&limit=99999&view=all&category=data&before=412");
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.query.from, "2026-12-01T00:00:00.000Z");
    assert.equal(r.query.to, "2026-12-13T23:59:59.999Z");
    assert.equal(r.query.limit, LOG_PAGE_MAX);
    assert.equal(r.query.before, 412);
  }
});

test("the query: what it does not understand is an error, never a silent default", () => {
  for (const bad of ["view=everything", "category=acess", "action=user.did_something", "actor=sarah", "project=12", "from=yesterday", "to=2026-13-40", "before=-1", "before=abc", "format=xlsx", "limit=many", "from=2026-12-13&to=2026-12-01"]) {
    const r = q(bad);
    assert.equal(r.ok, false, bad);
    assert.ok(!r.ok && r.error.length > 10, bad);
  }
});

test("which events a view selects", () => {
  assert.equal(actionsFor({ view: "all", category: null, action: null }), null, "everything: no restriction");
  const sec = actionsFor({ view: "security", category: null, action: null })!;
  assert.deepEqual(sec, [...SECURITY_EVENT_LIST]);
  assert.ok(sec.includes("user.login_failed") && sec.includes("responses.exported") && sec.includes("account.workspace_admin_granted"));
  assert.ok(!sec.includes("survey.saved") && !sec.includes("lock.acquired") && !sec.includes("comment.created"), "editing is not a security event");
  const data = actionsFor({ view: "security", category: "data", action: null })!;
  assert.ok(data.includes("responses.exported") && !data.includes("user.logged_in") && !data.includes("analytics.chart_created"));
  assert.deepEqual(actionsFor({ view: "security", category: null, action: "user.logged_in" }), ["user.logged_in"]);
  assert.deepEqual(actionsFor({ view: "security", category: null, action: "survey.saved" }), [], "an event outside the view selects nothing");
  assert.deepEqual(actionsFor({ view: "all", category: "identity", action: "survey.saved" }), [], "nor one outside the category");
});

test("the vocabulary: every security event is in the list, reads as a sentence, and attention is a subset", () => {
  assert.ok(SECURITY_EVENT_LIST.length >= 40 && SECURITY_EVENT_LIST.length < AUDIT_EVENTS.length);
  for (const e of AUDIT_EVENTS) {
    const text = describeEvent({ id: 1, action: e, entity: null, entityId: null, userId: "u", actorName: "Sarah Lee", detail: {}, createdAt: "2026-12-13T00:00:00Z" });
    assert.ok(!text.endsWith(`— ${e}`), `${e} has no sentence of its own`);
    assert.ok(!/undefined|null/.test(text), `${e}: ${text}`);
    if (auditSeverity(e) === "attention") assert.ok(isSecurityEvent(e), `${e} asks for attention but is not in the security log`);
  }
  for (const e of ["user.password_reset_requested", "user.password_reset_completed", "account.workspace_admin_granted", "account.workspace_admin_revoked", "audit.exported", "audit.purged"]) {
    assert.ok(isSecurityEvent(e), e);
  }
  assert.equal(describeEvent({ id: 1, action: "audit.purged", entity: null, entityId: null, userId: null, detail: { rows: 12, before: "2025-12-01T00:00:00Z" }, createdAt: "x" }),
    "The system removed 12 security log rows older than 2025-12-01");
  assert.equal(describeEvent({ id: 1, action: "account.workspace_admin_granted", entity: null, entityId: null, userId: "u", actorName: "Root", detail: { targetName: "Sarah Lee" }, createdAt: "x" }),
    "Root made Sarah Lee a workspace administrator");
});

test("the export: quoting, and a cell a spreadsheet would run as a formula is disarmed", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell('He said "hi", twice'), '"He said ""hi"", twice"');
  assert.equal(csvCell("=HYPERLINK(\"http://x\")"), "\"'=HYPERLINK(\"\"http://x\"\")\"");
  for (const lead of ["+1", "-1", "@SUM(A1)", "\tx"]) assert.ok(csvCell(lead).startsWith("'"), lead);
  assert.equal(csvCell(42), "42");

  const e: LogEvent = {
    id: 7, at: "2026-12-13T10:01:41.000Z", action: "user.logged_in", text: "Sarah Lee signed in", category: "identity", severity: "normal",
    actorName: "=cmd|' /C calc'!A0", actorCode: "USR-10001", actorId: "u1", projectCode: null, projectTitle: "Study, wave 2", projectId: null,
    sessionId: null, device: "Chrome on macOS", country: "IN", ipHash: "ab12", seq: 3, hash: "ff00",
  };
  const file = logCsv([e, { ...e, id: 8, severity: "attention", actorName: "Sarah Lee" }]);
  assert.ok(file.startsWith("﻿"));
  const lines = file.slice(1).split("\r\n");
  assert.equal(lines.length, 4, "header, two rows, a final line end");
  assert.equal(lines[0], LOG_CSV_HEADER.join(","));
  assert.ok(lines[1].includes(",'=cmd|' /C calc'!A0,"), "the name is kept, with the apostrophe in front");
  assert.ok(lines[1].includes(',"Study, wave 2",'));
  assert.ok(lines[2].includes(",identity,yes,Sarah Lee,"));
  assert.ok(lines[2].includes(",Chrome on macOS,IN,ab12,3,ff00"), "the source sits beside the address hash");
  assert.equal(lines[1].split(",").length >= LOG_CSV_HEADER.length, true);
  assert.equal(logFileName(new Date("2026-12-13T23:59:00Z")), "security-log-2026-12-13.csv");
});

test("the export record names the filters and nothing else", () => {
  const r = q("view=all&category=data&from=2026-12-01&limit=5&before=9&format=csv");
  assert.ok(r.ok);
  assert.deepEqual(r.ok && filtersForRecord(r.query), { view: "all", category: "data", from: "2026-12-01T00:00:00.000Z" });
});

test("the chain check, in words: says what was found and what the check cannot find", () => {
  const ok = describeChainCheck({ checked: 320, firstSeq: 4, lastSeq: 323, unsealed: 0, brokenAt: null, reason: null });
  assert.equal(ok.ok, true);
  assert.match(ok.text, /320 rows checked \(positions 4–323\)/);
  assert.match(ok.text, /cannot find rows removed from the very end/);
  const broken = describeChainCheck({ checked: 1, firstSeq: 1, lastSeq: 1, unsealed: 0, brokenAt: 2, reason: "row changed after it was written" });
  assert.equal(broken.ok, false);
  assert.match(broken.text, /position 2: row changed after it was written\. 1 row before it/);
  assert.equal(describeChainCheck({ checked: 0, firstSeq: null, lastSeq: null, unsealed: 0, brokenAt: null, reason: null }).text, "There are no rows to check yet.");
  assert.equal(describeChainCheck({ checked: 5, firstSeq: 1, lastSeq: 5, unsealed: 2, brokenAt: null, reason: "rows without a seal" }).ok, false);
});

test("sentences that were wrong in the first export from production", () => {
  const row = (action: string, detail: Record<string, unknown>) => describeEvent({ id: 1, action, entity: null, entityId: null, userId: "u", actorName: "Sarah Lee", detail, createdAt: "x" });
  assert.equal(row("responses.exported", { format: "json", dataset: { kind: "all" }, include: "live" }), "Sarah Lee exported response data as JSON (all responses)");
  assert.equal(row("responses.exported", { format: "xlsx", dataset: { kind: "custom", exclude: ["SPEEDER", "BOT"] } }), "Sarah Lee exported response data as XLSX (all but 2 quality classes)");
  assert.equal(row("responses.exported", { format: "api", dataset: "clean" }), "Sarah Lee exported response data as API (the clean dataset)");
  assert.equal(row("responses.exported", { format: "csv" }), "Sarah Lee exported response data as CSV");
  assert.equal(row("responses.exported", { format: "json", dataset: { kind: "clean" }, via: "data_tab" }), "Sarah Lee opened the response data in the Data tab (the clean dataset)");
  assert.equal(row("project.deleted", { code: "ST-12", title: "Brand tracker" }), "Sarah Lee deleted the project “Brand tracker” (ST-12)");
  assert.equal(row("project.deleted", {}), "Sarah Lee deleted a project");
});

test("sentences for the two events that were never written", () => {
  const row = (action: string, detail: Record<string, unknown>, who: string | null = "Sarah Lee") => describeEvent({ id: 1, action, entity: null, entityId: null, userId: who ? "u" : null, actorName: who, detail, createdAt: "x" });
  assert.equal(row("session.expired", { device: "Chrome on macOS", lastSeenAt: "2026-12-13T09:41:07.123Z" }), "Sarah Lee's session expired (Chrome on macOS); last active 2026-12-13 09:41 UTC");
  assert.equal(row("session.expired", {}), "Sarah Lee's session expired");
  assert.equal(row("analytics.share_accessed", { name: "Wave 2", viewer: "client@example.test" }, null), "The shared report “Wave 2” was opened by client@example.test");
  assert.equal(row("analytics.share_accessed", { name: "Wave 2" }, null), "The shared report “Wave 2” was opened by a visitor");
  assert.equal(row("analytics.share_accessed", { name: "Wave 2", denied: true }, null), "The shared report “Wave 2” was refused to a visitor");
});

test("a failed sign-in says for whom and why", () => {
  const row = (detail: Record<string, unknown>) => describeEvent({ id: 1, action: "user.login_failed", entity: null, entityId: null, userId: null, detail, createdAt: "x" });
  assert.equal(row({ identifier: "sarah@example.test", reason: "bad_password" }), "A failed sign-in attempt for sarah@example.test (wrong password)");
  assert.equal(row({ identifier: "sarah@example.test", reason: "bad_mfa_code" }), "A failed sign-in attempt for sarah@example.test (right password, wrong two-step code)");
  assert.equal(row({ identifier: "nobody", reason: "unknown_account" }), "A failed sign-in attempt for nobody (no such account)");
  assert.equal(row({ reason: "bad_mfa_code" }), "A failed sign-in attempt for an account (right password, wrong two-step code)", "the row already on production");
  assert.equal(row({ identifier: "x", reason: "something_new" }), "A failed sign-in attempt for x");
});
