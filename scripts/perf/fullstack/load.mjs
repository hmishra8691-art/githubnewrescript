/**
 * RESPONDENT LOAD THROUGH THE WHOLE STACK, WITH INTEGRITY CHECKS (audit roadmap phase 2, 2026-12-30).
 * See README.md in this folder. Each virtual respondent loads the survey page, starts a session, saves every page
 * and completes. One final save in ten is sent twice at once; one in twenty is followed by a stale save. Afterwards
 * the database is read directly: every acknowledged final present once with the status sent, no session with two
 * rows, quota counts equal to completes, nothing complete but uncounted, no stale save that changed a row.
 * It reads and writes the database named by PG* — a throw-away one only.
 *   node load.mjs --vus 250 --think 2000 --duration 60 --ramp 15 [--url http://localhost:3001]
 */
import { performance } from "node:perf_hooks"; import pg from "pg"; import { createRequire } from "node:module"; import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url"; import { dirname, resolve } from "node:path";
const REPO = process.env.RESCRIPT_REPO ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const require = createRequire(REPO + "/"); const t = require("./packages/templates/dist/index.js");
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const URL_ = arg("url", "http://localhost:3001"), VUS = +arg("vus", 100), THINK = +arg("think", 2000), DURATION = +arg("duration", 60) * 1000, RAMP = +arg("ramp", 10) * 1000;
const seed = JSON.parse(readFileSync("seed.json", "utf8")); const def = JSON.parse(readFileSync("def.json", "utf8"));
const db = new pg.Pool({ max: 3 });
const pools = {}; for (let r = 1; r <= 5; r++) { pools[r] = []; for (let s = 0; s < 6; s++) { const sim = t.simulateRespondent(def, { seed: 100 + s, answers: { q_consent: 1, q_region: r } }); const st = sim.state; pools[r].push({ pages: sim.pages.length, end: sim.endStatus ?? "complete", answers: st.answers, calculated: st.calculated, embedded: st.embedded, stepIndex: st.stepIndex }); } }
const call = async (method, path, body) => { const t0 = performance.now(); try { const r = await fetch(`${URL_}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) }); const text = await r.text(); return { ok: r.ok, status: r.status, ms: performance.now() - t0, text }; } catch (e) { return { ok: false, status: e.name === "TimeoutError" ? "timeout" : "error", ms: performance.now() - t0, text: "" }; } };
const lat = { page: [], start: [], save: [], final: [] }, errors = {}; const err = (k) => { errors[k] = (errors[k] ?? 0) + 1; };
const acked = [], started = [], unknownFinal = [], dupSent = [], staleSent = []; let iter = 0, requests = 0, maxConn = 0, quotaFullAtStart = 0;
const deadline = performance.now() + DURATION, t0 = performance.now();
const poll = setInterval(async () => { try { const n = +(await db.query("select count(*) n from pg_stat_activity where datname = current_database() and state <> 'idle'")).rows[0].n; maxConn = Math.max(maxConn, n); } catch {} }, 500);
async function respondent(vu) {
  await new Promise((r) => setTimeout(r, (vu / VUS) * RAMP));
  while (performance.now() < deadline) {
    const n = iter++; const region = (n % 5) + 1; const iv = pools[region][n % 6];
    const pg0 = await call("GET", "/s/loadco/load60"); requests++; lat.page.push(pg0.ms); if (!pg0.ok) { err(`page ${pg0.status}`); await new Promise((r) => setTimeout(r, 500)); continue; }
    const counts = (await db.query("select count from public.quota_counts where survey_id = $1 and quota_id = 'qt_region' and cell_id = $2 and not is_test", [seed.surveyId, `r${region}`])).rows[0]?.count ?? 0;
    const full = region === 1 && counts >= seed.limit; if (full) quotaFullAtStart++;
    const st = await call("POST", "/api/session/start", { client: "loadco", study: "load60", mode: "live", urlParams: { src: "loadtest" } }); requests++; lat.start.push(st.ms);
    if (!st.ok) { err(`start ${st.status}`); await new Promise((r) => setTimeout(r, 500)); continue; }
    const sessionId = JSON.parse(st.text).session.sessionId; started.push(sessionId);
    const pages = full ? 2 : iv.pages; const end = full ? "quota_full" : iv.end;
    for (let k = 1; k <= pages; k++) {
      const final = k === pages;
      const body = { sessionId, seq: k, stepIndex: final ? iv.stepIndex : k, status: final ? end : "in_progress", completed: final, answers: iv.answers, calculated: iv.calculated, embedded: iv.embedded, flags: [] };
      const dup = final && n % 10 === 0;
      const [r, r2] = await Promise.all([call("POST", "/api/session/save", body), dup ? call("POST", "/api/session/save", body) : null]); requests += dup ? 2 : 1;
      (final ? lat.final : lat.save).push(r.ms);
      if (dup) dupSent.push(sessionId);
      if (!r.ok && !(r2 && r2.ok)) { err(`${final ? "final" : "save"} ${r.status}`); if (final) unknownFinal.push(sessionId); break; }
      if (final) {
        acked.push({ sessionId, region, end });
        if (n % 20 === 3) { staleSent.push(sessionId); await call("POST", "/api/session/save", { ...body, seq: 1, stepIndex: 1, status: "in_progress", completed: false, answers: { q_consent: 1 } }); requests++; }
      }
      if (THINK && !final) await new Promise((res) => setTimeout(res, THINK * (0.5 + Math.random())));
    }
  }
}
await Promise.all(Array.from({ length: VUS }, (_, i) => respondent(i))); clearInterval(poll);
const secs = (performance.now() - t0) / 1000;
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]); };
const sum = (xs) => ({ n: xs.length, p50: pct(xs, 50), p95: pct(xs, 95), p99: pct(xs, 99), max: xs.length ? Math.round(Math.max(...xs)) : null });
await new Promise((r) => setTimeout(r, 3000));
// ---- integrity
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const ids = acked.map((a) => a.sessionId);
const rows = await q("select session_id, status, count(*)::int n from public.responses where session_id = any($1) group by 1, 2", [ids]);
const byId = new Map(); for (const r of rows) byId.set(r.session_id, [...(byId.get(r.session_id) ?? []), r]);
let missing = 0, wrongStatus = 0, dupRows = 0; for (const a of acked) { const rs = byId.get(a.sessionId); if (!rs) { missing++; continue; } if (rs.length > 1 || rs[0].n > 1) dupRows++; if (rs[0].status !== a.end) wrongStatus++; }
const globalDup = +(await q("select count(*) n from (select session_id from public.responses where survey_id = $1 group by 1 having count(*) > 1) x", [seed.surveyId]))[0].n;
const cells = await q("select c.cell_id, c.count::int counted, (select count(*)::int from public.responses r where r.survey_id = $1 and r.status = 'complete' and not r.is_test and r.deleted_at is null and r.answers->>'q_region' = substr(c.cell_id, 2)) completes from public.quota_counts c where c.survey_id = $1 and c.quota_id = 'qt_region' and not c.is_test order by 1", [seed.surveyId]);
const stale = staleSent.length ? await q("select count(*)::int n from public.responses where session_id = any($1) and (status <> 'complete' or (answers->>'q_region') is null)", [staleSent]) : [{ n: 0 }];
const dupCounted = dupSent.length ? await q("select count(*)::int n from public.responses where session_id = any($1) and status = 'complete' and quota_cells is null", [dupSent]) : [{ n: 0 }];
const unk = unknownFinal.length ? await q("select status, count(*)::int n from public.responses where session_id = any($1) group by 1", [unknownFinal]) : [];
const shim = await (await fetch("http://127.0.0.1:54321/__stats")).json().catch(() => null);
console.log(JSON.stringify({ vus: VUS, thinkMs: THINK, seconds: Math.round(secs), requests, rps: Math.round(requests / secs), started: started.length, finalsAcknowledged: acked.length, completesAcknowledged: acked.filter((a) => a.end === "complete").length, quotaFullAtStart, errors, latencyMs: { page: sum(lat.page), start: sum(lat.start), save: sum(lat.save), final: sum(lat.final) }, dbBusyConnectionsMax: maxConn,
  integrity: { acknowledgedButMissing: missing, acknowledgedWrongStatus: wrongStatus, duplicateRowsAmongAcknowledged: dupRows, sessionsWithMoreThanOneRow: globalDup, quotaCells: cells, quotaMismatch: cells.filter((c) => c.counted !== c.completes).length, region1OverLimit: Math.max(0, (cells.find((c) => c.cell_id === "r1")?.counted ?? 0) - seed.limit), duplicateFinalsSent: dupSent.length, completeButNeverCounted: dupCounted[0].n, staleSavesSent: staleSent.length, staleSavesThatChangedARow: stale[0].n, finalsWithNoAnswer: unknownFinal.length, thoseRowsNow: unk },
  shim: shim && { requests: shim.requests, errors: shim.errors, byStatus: shim.byStatus, unsupported: shim.unsupported, maxWaiting: shim.maxWaiting } }));
await db.end();
