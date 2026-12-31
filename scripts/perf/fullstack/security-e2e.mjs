/**
 * SECURITY CHECKS THROUGH THE REAL ROUTES, AGAINST A REAL POSTGRES (audit roadmap phase 3, 2026-12-30).
 * Needs the stack of README.md plus Studio on :3000 pointed at the same stand-in. Throw-away database only.
 *   1. erasure: a respondent with an invitation, a finished response and rows in the tables that hang off them is
 *      erased by e-mail address through POST /api/surveys/<id>/erasure; afterwards EVERY public table is searched
 *      for the response id, the session id, the invitation id and the address.
 *   2. work limits: the 61st export request of one account inside five minutes is answered 429.
 *   3. body ceiling: a request declaring 11 MB is answered 413 by each app before any handler runs.
 */
import pg from "pg"; import { readFileSync } from "node:fs"; import assert from "node:assert/strict"; import { randomUUID } from "node:crypto";
const STUDIO = process.env.STUDIO_URL ?? "http://localhost:3000", RUNTIME = process.env.RUNTIME_URL ?? "http://localhost:3001";
const seed = JSON.parse(readFileSync("seed.json", "utf8")); const db = new pg.Client(); await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
let n = 0; const ok = (m) => { n++; console.log(`  ok  ${m}`); };

/* a signed-in platform administrator */
const uid = randomUUID(); const mail = `admin.${uid.slice(0, 8)}@example.test`;
const cust = (await q("select customer_id from public.surveys where id = $1", [seed.surveyId]))[0].customer_id;
await q("insert into auth.users (id, email) values ($1, $2)", [uid, mail]);
await q("insert into public.profiles (id, email, full_name, role, status, customer_id) values ($1, $2, 'Load Admin', 'platform_admin', 'active', $3) on conflict (id) do update set role = 'platform_admin', status = 'active', customer_id = $3, email = $2", [uid, mail, cust]);
const sid = (await q("insert into public.user_sessions (user_id) values ($1) returning id", [uid]))[0].id;
const call = async (base, method, path, body, headers = {}) => { const r = await fetch(base + path, { method, headers: { cookie: `rescript_session=${sid}`, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined }); const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {} return { status: r.status, json, text }; };

/* 1 — erasure */
const email = `erase.me.${Date.now()}@example.test`; const session = `erase${Date.now()}`;
const rid = (await q("insert into public.respondents (survey_id, email) values ($1, $2) returning id", [seed.surveyId, email]))[0].id;
const respId = (await q("insert into public.responses (survey_id, version_id, session_id, status, respondent_id, answers, completed_at) values ($1, $2, $3, 'complete', $4, $5, now()) returning id", [seed.surveyId, seed.versionId, session, rid, JSON.stringify({ q_consent: 1, q_region: 3, q5: `write to ${email}` })]))[0].id;
const keep = (await q("insert into public.responses (survey_id, version_id, session_id, status, answers, completed_at) values ($1, $2, $3, 'complete', '{}', now()) returning id", [seed.surveyId, seed.versionId, `keep${Date.now()}`]))[0].id;
/* rows beside the response and the invitation, in the tables the erasure must clear */
const planted = [];
const plant = async (label, sql, params) => { try { await db.query(sql, params); planted.push(label); } catch (e) { console.log(`      could not plant ${label}: ${e.message.slice(0, 120)}`); } };
const proj = (await q("insert into public.recruitment_projects (customer_id, survey_id, required_completes, budget_amount) values ($1, $2, 10, 0) returning id", [cust, seed.surveyId]).catch((e) => { console.log("      no recruitment project:", e.message.slice(0, 120)); return [{}]; }))[0].id;
if (proj) await plant("quota_holds", "insert into public.quota_holds (session_id, recruitment_project_id) values ($1, $2)", [session, proj]);
await plant("balance_claims", "insert into public.balance_claims (survey_id, balance_key, session_id, arms) values ($1, 'k', $2, '{a}')", [seed.surveyId, session]);
const trust = (await q("insert into public.respondent_trust_ids (customer_id, trust_id) values ($1, $2) returning id", [cust, `rtid_${randomUUID().replace(/-/g, "").slice(0, 24)}`]).catch((e) => { console.log("      no trust id:", e.message.slice(0, 120)); return [{}]; }))[0].id;
if (trust) await plant("participation_ledger", "insert into public.participation_ledger (customer_id, survey_id, trust_id, response_id) values ($1, $2, $3, $4)", [cust, seed.surveyId, trust, respId]);
await plant("listfill_allocations", "insert into public.listfill_allocations (survey_id, session_id, list_fill_id, slot, option_code) values ($1, $2, 'lf', 1, '1')", [seed.surveyId, session]);
await plant("response_reviews", "insert into public.response_reviews (response_id, survey_id, decision) values ($1, $2, 'KEEP')", [respId, seed.surveyId]);
await plant("response_edits", "insert into public.response_edits (response_id, survey_id, action) values ($1, $2, 'edit')", [respId, seed.surveyId]);
await plant("mail_deliveries", "insert into public.mail_deliveries (kind, to_email, subject, survey_id) values ('respondent_invitation', $1, 'Invitation', $2)", [email, seed.surveyId]);
console.log(`      planted beside the response and the invitation: ${planted.join(", ") || "nothing"}`);
const dry = await call(STUDIO, "POST", `/api/surveys/${seed.surveyId}/erasure`, { identifier: { kind: "email", value: email }, dryRun: true });
assert.equal(dry.status, 200, dry.text.slice(0, 300)); assert.equal(dry.json.responses, 1); assert.equal(dry.json.invitations, 1); ok("erasure: a dry run finds the one response and the one invitation, and removes nothing");
assert.equal((await q("select count(*)::int n from public.responses where id = $1", [respId]))[0].n, 1);
const wrong = await call(STUDIO, "POST", `/api/surveys/${seed.surveyId}/erasure`, { identifier: { kind: "email", value: email }, confirm: { responses: 5, invitations: 1 } });
assert.notEqual(wrong.status, 200); assert.equal((await q("select count(*)::int n from public.responses where id = $1", [respId]))[0].n, 1); ok("erasure: a confirmation with the wrong counts is refused and removes nothing");
const done = await call(STUDIO, "POST", `/api/surveys/${seed.surveyId}/erasure`, { identifier: { kind: "email", value: email }, confirm: { responses: 1, invitations: 1 } });
assert.equal(done.status, 200, done.text.slice(0, 400)); assert.equal(done.json.verified, true, JSON.stringify(done.json).slice(0, 400)); ok(`erasure: the route reports it verified (${JSON.stringify(done.json.removed)})`);
/* search everything */
const left = [];
for (const { t, c } of await q("select table_name t, column_name c from information_schema.columns where table_schema = 'public' and column_name in ('response_id', 'session_id', 'respondent_id') order by 1, 2")) {
  const v = c === "response_id" ? respId : c === "session_id" ? session : rid;
  const k = (await q(`select count(*)::int n from public."${t}" where "${c}"::text = $1`, [v]))[0].n; if (k) left.push(`${t}.${c}=${k}`);
}
for (const { t, c, d } of await q("select c.table_name t, c.column_name c, c.data_type d from information_schema.columns c join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE' where c.table_schema = 'public' and c.data_type in ('text', 'character varying', 'jsonb', 'json', 'citext')")) {
  const k = (await q(`select count(*)::int n from public."${t}" where "${c}"::text ilike $1`, [`%${email}%`]))[0].n; if (k) left.push(`${t}.${c} holds the address ×${k}`);
}
if ((await q("select count(*)::int n from public.responses where id = $1 or session_id = $2", [respId, session]))[0].n) left.push("responses");
if ((await q("select count(*)::int n from public.respondents where id = $1", [rid]))[0].n) left.push("respondents");
console.log(`      left anywhere in the database: ${left.join("; ") || "nothing"}`);
assert.deepEqual(left, [], "something of the erased person remains"); ok("erasure: no table holds the response id, the session id, the invitation id or the address");
assert.equal((await q("select count(*)::int n from public.responses where id = $1", [keep]))[0].n, 1); ok("erasure: another respondent's response is untouched");
const rec = await q("select detail from public.audit_logs where survey_id = $1 and action = 'privacy.erasure' order by created_at desc limit 1", [seed.surveyId]);
assert.ok(rec.length && !JSON.stringify(rec[0].detail).includes(email)); ok("erasure: the record of the request exists and does not contain the address");

/* 2 — work limits */
await q("delete from public.request_rate_events where bucket like 'work.%'");
const codes = []; for (let i = 0; i < 62; i++) codes.push((await call(STUDIO, "GET", `/api/surveys/${seed.surveyId}/export/xlsx`)).status);
assert.ok(codes.slice(0, 60).every((c) => c !== 429), `the first 60 are not limited: ${[...new Set(codes.slice(0, 60))]}`); assert.equal(codes[60], 429); assert.equal(codes[61], 429); ok(`work limits: 60 export requests pass the limiter (answered ${[...new Set(codes.slice(0, 60))].join("/")}), the 61st and 62nd are 429`);
const other = await call(STUDIO, "GET", `/api/surveys/${seed.surveyId}`); assert.notEqual(other.status, 429); ok("work limits: the same account's ordinary requests are not affected");
await q("delete from public.request_rate_events where bucket like 'work.%'");

/* 3 — body ceiling */
const INTERVIEWS = process.env.INTERVIEWS_URL ?? "";
for (const [name, base, path] of [["Studio", STUDIO, `/api/surveys/${seed.surveyId}/draft`], ["respondent app", RUNTIME, "/api/session/save"], ...(INTERVIEWS ? [["Interviews app", INTERVIEWS, "/api/health"]] : [])]) {
  const big = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", cookie: `rescript_session=${sid}` }, body: "x".repeat(11 * 1024 * 1024) });
  assert.equal(big.status, 413, `${name}: ${big.status}`); assert.equal((await big.json()).code, "body_too_large");
  const small = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", cookie: `rescript_session=${sid}` }, body: "{}" }); assert.notEqual(small.status, 413);
  ok(`body ceiling: ${name} answers 413 to 11 MB and not to a small request`);
}
await q("delete from public.user_sessions where id = $1", [sid]); await db.end();
console.log(`security e2e: ${n} checks pass`);
