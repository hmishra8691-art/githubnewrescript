/**
 * SHARED IMPORT PATTERNS THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES (audit roadmap phase 6, 2026-12-31).
 * Needs the stack of README.md with Studio on :3000 pointed at the stand-in, migration 0135 applied, and
 * INTEGRATIONS_SECRET_KEY set for Studio (any test key). Throw-away database only.
 * Four workspaces settle one kind of import question; the script walks the gate: nothing leaves a workspace that
 * has not opted in, two workspaces are not enough, a lesson that could carry a sentence is never shared, the
 * approval is refused and then given, a workspace that opts out takes its vote with it, and the platform's tables
 * are searched for every workspace id and for the planted sentence.
 */
import pg from "pg"; import assert from "node:assert/strict"; import { randomUUID } from "node:crypto";
const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000";
const db = new pg.Client(); await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0; const ok = (m) => { n++; console.log(`  ok  ${m}`); };
const KEY = "clarification:randomize_scope:qualtrics", SENTENCE = "type:qualtrics:Which brand do you prefer most:text";

await q("delete from public.platform_patterns"); 
const mkUser = async (role, customerId) => { const id = randomUUID(); await q("insert into auth.users (id, email) values ($1, $2)", [id, `${id.slice(0, 8)}@example.test`]); await q("insert into public.profiles (id, email, full_name, role, status, customer_id) values ($1, $2, 'Test', $3, 'active', $4) on conflict (id) do update set role = $3, status = 'active', customer_id = $4", [id, `${id.slice(0, 8)}@example.test`, role, customerId]); return { id, sid: (await q("insert into public.user_sessions (user_id) values ($1) returning id", [id]))[0].id }; };
const ws = []; for (const name of ["a", "b", "c", "d"]) ws.push((await q("insert into public.customers (slug, name) values ($1, $2) returning id", [`pat-${name}-${Date.now()}`, `Pattern workspace ${name}`]))[0].id);
const lesson = (c, key, choice) => q("insert into public.import_lessons (customer_id, key, kind, choices, seen) values ($1, $2, $3, $4, 3)", [c, key, key.startsWith("type:") ? "type_change" : "clarification", JSON.stringify({ [choice]: 3 })]);
for (const c of ws.slice(0, 3)) await lesson(c, KEY, "randomize:fix_special");
await lesson(ws[2], SENTENCE, "to:numeric");
await lesson(ws[3], KEY, "randomize:all");
const admin = await mkUser("platform_admin", ws[0]); const member = await mkUser("researcher", ws[0]);
await q("update public.profiles set workspace_admin = false where id = $1", [member.id]);   // this database makes a workspace's first account its administrator
const call = async (who, method, path, body) => { const r = await fetch(STUDIO + path, { method, headers: { cookie: `rescript_session=${who.sid}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); let json = null; try { json = await r.json(); } catch {} return { status: r.status, json }; };
const patterns = async () => (await call(admin, "GET", "/api/platform/patterns")).json.patterns;

let r = await call(admin, "GET", `/api/workspace/knowledge?workspace=${ws[2]}`);
assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.sharing, false); assert.equal(r.json.lessons, 2); assert.equal(r.json.wouldShare, 1);
assert.deepEqual(r.json.whatIsShared, [{ key: KEY, kind: "clarification", choice: "randomize:fix_special" }]); ok("a workspace sees exactly what a vote would contain before switching sharing on; a lesson keyed by a sentence is not in it");
assert.deepEqual(await patterns(), []); ok("with nobody opted in, the platform holds no pattern");

for (const c of ws.slice(0, 2)) { r = await call(admin, "POST", "/api/workspace/knowledge", { share: true, workspace: c }); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.votes, 1); }
let p = (await patterns())[0]; assert.equal(p.workspaces, 2); assert.equal(p.gate.ok, false); assert.match(p.gate.why, /2 of the 3/);
r = await call(admin, "POST", "/api/platform/patterns", { key: KEY, action: "approve", choice: "randomize:fix_special" }); assert.equal(r.status, 409); ok("two workspaces: a candidate, and its approval is refused");

r = await call(admin, "POST", "/api/workspace/knowledge", { share: true, workspace: ws[2] }); assert.equal(r.json.votes, 1);
assert.equal((await patterns()).length, 1); ok("the third workspace votes; its sentence-keyed lesson created no pattern");
r = await call(admin, "POST", "/api/platform/patterns", { key: KEY, action: "approve", choice: "randomize:all" }); assert.equal(r.status, 409); ok("approving a choice the workspaces did not settle on is refused");
r = await call(admin, "POST", "/api/platform/patterns", { key: KEY, action: "approve", choice: "randomize:fix_special", note: "reviewed" }); assert.equal(r.status, 200, JSON.stringify(r.json));
p = (await patterns())[0]; assert.equal(p.status, "approved"); assert.equal(p.approvedChoice, "randomize:fix_special"); assert.equal(p.version, 1); ok("three workspaces agree: approved, version 1");

r = await call(admin, "POST", "/api/workspace/knowledge", { share: true, workspace: ws[3] }); p = (await patterns())[0];
assert.equal(p.workspaces, 4); assert.deepEqual(p.choices, { "randomize:fix_special": 3, "randomize:all": 1 }); ok("a fourth workspace that chose differently is counted as it chose");
r = await call(admin, "POST", "/api/workspace/knowledge", { share: false, workspace: ws[0] }); assert.equal(r.json.withdrawn, 1);
p = (await patterns())[0]; assert.equal(p.workspaces, 3); assert.equal(p.choices["randomize:fix_special"], 2); ok("a workspace that switches sharing off takes its vote with it");

/* what the platform's tables hold */
const dump = JSON.stringify([await q("select * from public.platform_patterns"), await q("select * from public.platform_pattern_votes")]);
for (const c of ws) assert.ok(!dump.includes(c), "a workspace id is in the platform's tables");
assert.ok(!/brand|prefer/i.test(dump), "the sentence reached the platform's tables"); assert.ok(!dump.includes(admin.id) || dump.includes('"decided_by"'));
const voters = await q("select voter from public.platform_pattern_votes"); assert.ok(voters.every((v) => /^[0-9a-f]{32}$/.test(v.voter))); ok("the platform's tables hold no workspace id and no text from a workspace: votes are under a keyed hash");

r = await call(member, "POST", "/api/workspace/knowledge", { share: true }); assert.equal(r.status, 403);
r = await call(member, "GET", "/api/platform/patterns"); assert.equal(r.status, 403);
r = await call(member, "POST", "/api/platform/patterns", { key: KEY, action: "retire" }); assert.equal(r.status, 403); ok("an ordinary member can neither switch sharing nor see or decide patterns");

const log = await q("select action, detail from public.audit_logs where action in ('workspace.pattern_sharing', 'platform.pattern_decided') order by created_at");
assert.ok(log.filter((l) => l.action === "workspace.pattern_sharing").length >= 5 && log.some((l) => l.action === "platform.pattern_decided" && l.detail.status === "approved")); ok("each switch and the approval are in the audit log");

r = await call(admin, "POST", "/api/platform/patterns", { key: KEY, action: "retire" }); assert.equal(r.json.status, "retired"); ok("an approved pattern can be withdrawn");
await q("delete from public.user_sessions where id = any($1)", [[admin.sid, member.sid]]); await db.end();
console.log(`patterns e2e: ${n} checks pass`);
