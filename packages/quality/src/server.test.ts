import test from "node:test";
import { loadPeersCached, rememberAssessed, resetPeerCache, peerCacheMs } from "./server.js";
import assert from "node:assert/strict";
import { SurveyDefinition } from "@rescript/schema";
import { QualityConfig } from "@rescript/schema";
import { __clearDraftDefinitionCacheForTests, draftReadStats, loadDraftDefinition, __clearVersionDefinitionCacheForTests, assessAndStore, clientIp, deviceHashFrom, getCachedVersionDefinition, hashIdentifier, loadPeers, recomputeSurvey, resolveRunDefinition, rowToPeer, rowToResponse } from "./server.js";

/**
 * A minimal in-memory stand-in for the Supabase query builder: enough of the
 * `.from().select().eq().neq().order().limit()` chain to serve the server
 * glue, plus `.update().eq()` that mutates the rows. Every filter the glue
 * uses is implemented; anything else throws so a new call is noticed.
 */
function fakeDb(tables: Record<string, any[]>) {
  const calls: { table: string; op: string; args: any }[] = [];
  const builder = (table: string) => {
    let rows = tables[table] ?? [];
    let op = "select";
    let patch: any = null;
    const filters: ((r: any) => boolean)[] = [];
    let lim = Infinity; // like PostgREST: filters first, then the limit
    const apply = () => rows.filter((r) => filters.every((f) => f(r))).slice(0, lim);
    const b: any = {
      /*
       * Real PostgREST projects `col->path` (or `alias:col->path`) onto a
       * flat field, which is how `loadPeers` now asks for just
       * `quality->system` instead of the whole assessment blob. This stub
       * never dropped unselected fields anyway, so the only thing worth
       * emulating here is that flattening — enough to prove `rowToPeer`
       * reads the projected shape, not the nested one.
       */
      select(cols?: string) {
        op = op === "update" ? "update" : "select";
        if (typeof cols === "string" && cols.includes("->")) {
          const projections = cols.split(",").map((s) => s.trim())
            .map((spec) => spec.match(/^(?:(\w+):)?(\w+)->>?(\w+)$/))
            .filter((m): m is RegExpMatchArray => !!m)
            .map((m) => ({ alias: m[1] ?? m[3], col: m[2], path: m[3] }));
          if (projections.length) {
            rows = rows.map((r) => {
              const out = { ...r };
              for (const p of projections) out[p.alias] = r[p.col]?.[p.path] ?? null;
              return out;
            });
          }
        }
        return b;
      },
      update(p: any) { op = "update"; patch = p; return b; },
      insert(p: any) { calls.push({ table, op: "insert", args: p }); (tables[table] ??= []).push(p); return Promise.resolve({ data: p, error: null }); },
      eq(k: string, v: any) { filters.push((r) => r[k] === v); return b; },
      neq(k: string, v: any) { filters.push((r) => r[k] !== v); return b; },
      is(k: string, v: any) { filters.push((r) => (r[k] === undefined ? null : r[k]) === v); return b; },
      gt(k: string, v: any) { filters.push((r) => String(r[k]) > String(v)); return b; },
      gte(k: string, v: any) { filters.push((r) => r[k] != null && String(r[k]) >= String(v)); return b; },
      in(k: string, vs: any[]) { filters.push((r) => vs.includes(r[k])); return b; },
      not(k: string, _op: string, _v: any) { filters.push((r) => r[k] !== null && r[k] !== undefined); return b; },
      order(k: string, o?: { ascending?: boolean }) { rows = [...rows].sort((a, c) => (String(a[k]) < String(c[k]) ? -1 : 1) * (o?.ascending === false ? -1 : 1)); return b; },
      limit(n: number) { lim = n; return b; },
      maybeSingle() { calls.push({ table, op: "select", args: null }); return Promise.resolve({ data: apply()[0] ?? null, error: null }); },
      single() { calls.push({ table, op: "select", args: null }); return Promise.resolve({ data: apply()[0] ?? null, error: null }); },
      then(res: any, rej: any) {
        if (op === "update") {
          const hit = apply();
          for (const r of hit) Object.assign(r, patch);
          calls.push({ table, op: "update", args: { patch, n: hit.length } });
          return Promise.resolve({ data: hit, error: null }).then(res, rej);
        }
        calls.push({ table, op: "select", args: null });
        return Promise.resolve({ data: apply(), error: null }).then(res, rej);
      },
    };
    return b;
  };
  return { from: builder, calls, tables, rpc: async () => ({ data: null, error: null }) };
}

const def = SurveyDefinition.parse({
  meta: { id: "s", code: "S", title: "s", version: "1" },
  quality: { enabled: true, strictness: "standard" },
  questions: [
    { id: "q1", code: "Q1", variableName: "Q1", type: "single_select", text: "Pick", options: [{ code: "a", label: "A" }, { code: "b", label: "B" }, { code: "c", label: "C" }] },
    { id: "q2", code: "Q2", variableName: "Q2", type: "single_select", text: "Select B", options: [{ code: "a", label: "A" }, { code: "b", label: "B" }], attentionCheck: { expected: ["b"] } },
    { id: "q3", code: "Q3", variableName: "Q3", type: "long_text", text: "Why?" },
  ],
  flow: [{ type: "page", id: "p1", questionIds: ["q1", "q2", "q3"] }, { type: "end", id: "e", status: "complete" }],
});

test.beforeEach(() => resetPeerCache());

const row = (i: number, over: any = {}) => ({
  id: `id${i}`, survey_id: "S1", session_id: `sess${String(i).padStart(3, "0")}`, respondent_id: null, status: "complete", is_test: false,
  answers: { q1: ["a", "b", "c"][i % 3], q2: "b", q3: `Reason number ${i} about the product.` }, calculated: {}, embedded: {}, flags: [],
  started_at: new Date(1_700_000_000_000 + i * 60_000).toISOString(), completed_at: new Date(1_700_000_000_000 + i * 60_000 + 240_000).toISOString(),
  telemetry: null, ip_hash: `ip${i}`, device_hash: `dev${i}`, quality: null, review_status: null, ...over,
});

test("hashes: salted, comparable, not the raw value; device hash uses coarse fields only", () => {
  const h1 = hashIdentifier("salt:S1", "203.0.113.7");
  assert.equal(h1?.length, 32);
  assert.equal(h1, hashIdentifier("salt:S1", "203.0.113.7"));
  assert.notEqual(h1, hashIdentifier("salt:S2", "203.0.113.7"), "a different survey salt gives a different hash");
  assert.ok(!h1!.includes("203"));
  assert.equal(hashIdentifier("s", null), null);
  const d = { browser: "Chrome", os: "macOS", screen: "1440x900", timezone: "Europe/London", language: "en", dpr: 2, platform: "macOS" };
  assert.equal(deviceHashFrom("s", d), deviceHashFrom("s", { ...d, viewport: "800x600", locale: "en-GB" } as any), "viewport / locale do not change the device hash");
  assert.notEqual(deviceHashFrom("s", d), deviceHashFrom("s", { ...d, screen: "1920x1080" }));
  assert.equal(clientIp({ get: (n) => (n === "x-forwarded-for" ? "198.51.100.4, 10.0.0.1" : null) }), "198.51.100.4");
  assert.equal(clientIp({ get: (n) => (n === "x-real-ip" ? "198.51.100.9" : null) }), "198.51.100.9");
  assert.equal(clientIp({ get: () => null }), null);
});

test("row mapping: telemetry, hashes and the compact system record travel; in-progress rows are not peers; peers carry quality->system, never the full assessment", async () => {
  const rows = [row(0), row(1, { status: "in_progress" }), row(2, { quality: { system: { SYSTEM_TOTAL_DURATION: 240 }, classification: "CLEAN", flags: [{ ruleId: "x" }] } })];
  const db = fakeDb({ responses: rows });
  const peers = await loadPeers(db, "S1", false, "sess000", 100);
  assert.deepEqual(peers.map((p) => p.sessionId), ["sess002"], "excludes self and in-progress");
  assert.equal(peers[0].system?.SYSTEM_TOTAL_DURATION, 240, "quality->system is projected onto the row");
  assert.ok(!("classification" in peers[0]), "the rest of the assessment (classification, flags, ...) is never fetched for a peer");
  const r = rowToResponse(rows[0]);
  assert.equal(r.ipHash, "ip0"); assert.equal(r.deviceHash, "dev0"); assert.equal(r.status, "complete");
  assert.equal(rowToPeer(rows[1]).status, "in_progress");
});

test("assessAndStore writes the assessment onto the row and returns it", async () => {
  const rows = Array.from({ length: 12 }, (_, i) => row(i));
  // the response under test: failed the attention check
  rows[0].answers = { ...rows[0].answers, q2: "a" };
  const db = fakeDb({ responses: rows });
  const a = await assessAndStore(db, def, rows[0]);
  assert.ok(a.flags.some((f) => f.ruleId === "attention.failed"));
  assert.notEqual(a.classification, "CLEAN");
  assert.equal(rows[0].quality.classification, a.classification, "stored on the row");
  assert.ok(rows[0].quality_computed_at);
  const upd = db.calls.find((c) => c.op === "update");
  assert.ok(upd && upd.args.n === 1);
});

test("recomputeSurvey assesses every finished response, stamps shared cluster ids, and reports counts", async () => {
  const rows = Array.from({ length: 14 }, (_, i) => row(i, { answers: { q1: ["a", "b", "c"][i % 3], q2: "b", q3: `Distinct reason ${i} about ${["price", "service", "style", "speed", "colour", "size", "range"][i % 7]}.` } }));
  // a ring of 4 on one device with identical answers and text
  for (let i = 10; i < 14; i++) rows[i] = row(i, { device_hash: "ring", ip_hash: "ringip", answers: { q1: "c", q2: "b", q3: "The dealer near my office gave me a very fair trade-in price and free servicing." } });
  const db = fakeDb({ responses: rows });
  const res = await recomputeSurvey(db, def, "S1", false);
  assert.equal(res.assessed, 14);
  const ring = rows.slice(10);
  const ids = new Set(ring.map((r) => r.quality.system.SYSTEM_CLUSTER_ID));
  assert.equal(ids.size, 1, `one cluster id across the ring: ${[...ids]}`);
  assert.ok([...ids][0]);
  for (const r of ring) assert.ok(["SUSPICIOUS", "HIGHLY_SUSPICIOUS", "CRITICAL"].includes(r.quality.classification), r.quality.reasons.join(" | "));
  for (const r of rows.slice(0, 10)) assert.equal(r.quality.system.SYSTEM_CLUSTER_ID, null, r.quality.reasons.join(" | "));
  assert.ok((res.byClass.CLEAN ?? 0) >= 8, JSON.stringify(res.byClass));
});

test("resolveRunDefinition: a test session is graded with the draft it ran, a live session with its version, ?v= with the requested version", async () => {
  __clearVersionDefinitionCacheForTests(); // this test reuses versionId "V1" against a fresh survey_versions table
  const versionDef = { ...def, quality: { ...def.quality, enabled: false, strictness: "standard" } };
  const draftDef = { ...def, quality: { ...def.quality, enabled: true, strictness: "strict" } };
  const db = fakeDb({
    surveys: [{ id: "S1", draft_definition: draftDef, revision: 120 }, { id: "S2", draft_definition: null, revision: 7 }, { id: "S3", draft_definition: { meta: "broken" }, revision: 9 }],
    survey_versions: [{ id: "V1", definition: versionDef }],
  });
  // test session, no ?v= → the draft (strict, enabled) — what the test link served
  const t = await resolveRunDefinition(db, { survey_id: "S1", version_id: "V1", is_test: true }, { source: "draft", versionId: "V1", revision: 120 });
  assert.equal(t.source, "draft"); assert.equal(t.def?.quality.strictness, "strict"); assert.equal(t.def?.quality.enabled, true); assert.equal(t.revision, 120); assert.equal(t.versionId, "V1");
  // an old runner sends no hint: still the draft
  const t2 = await resolveRunDefinition(db, { survey_id: "S1", version_id: "V1", is_test: true }, undefined);
  assert.equal(t2.source, "draft");
  // ?v= requested → the version, even though a draft exists
  const r = await resolveRunDefinition(db, { survey_id: "S1", version_id: "V1", is_test: true }, { source: "requested", versionId: "V1" });
  assert.equal(r.source, "version"); assert.equal(r.def?.quality.enabled, false); assert.match(r.note ?? "", /requested/);
  // live session → the version it is recorded against, whatever the draft says
  const l = await resolveRunDefinition(db, { survey_id: "S1", version_id: "V1", is_test: false }, undefined);
  assert.equal(l.source, "version"); assert.equal(l.def?.quality.strictness, "standard");
  // no draft → the version
  const n = await resolveRunDefinition(db, { survey_id: "S2", version_id: "V1", is_test: true }, { source: "current" });
  assert.equal(n.source, "version"); assert.equal(n.note, undefined);
  // a draft that does not parse → the version, with the reason
  const b = await resolveRunDefinition(db, { survey_id: "S3", version_id: "V1", is_test: true }, { source: "draft" });
  assert.equal(b.source, "version"); assert.match(b.note ?? "", /draft does not parse/);
  // the hint cannot point at a definition the survey does not own: only the row's version is loaded
  const x = await resolveRunDefinition(db, { survey_id: "S1", version_id: "V1", is_test: true }, { source: "requested", versionId: "SOMEBODY_ELSES" });
  assert.equal(x.versionId, "V1");

  // five of the calls above (r, l, n, b, x) resolved to the "version" source for the
  // SAME versionId — that must be ONE database read, not five, because a published
  // version's definition can never change (migration 0012's immutability trigger)
  const versionReads = db.calls.filter((c) => c.table === "survey_versions" && c.op === "select").length;
  assert.equal(versionReads, 1, `V1's definition should be read from the database once and served from memory after that, got ${versionReads} reads`);
});

test("getCachedVersionDefinition: caches per versionId, and a schema failure is not cached (never silently sticks)", async () => {
  __clearVersionDefinitionCacheForTests();
  const db = fakeDb({ survey_versions: [{ id: "V-good", definition: def }, { id: "V-bad", definition: { meta: "broken" } }] });
  const a = await getCachedVersionDefinition(db, "V-good");
  const b = await getCachedVersionDefinition(db, "V-good");
  assert.ok(a && b);
  assert.equal(a, b, "the exact same parsed object is returned from cache — no re-parse");
  assert.equal(db.calls.filter((c) => c.table === "survey_versions").length, 1);

  const bad1 = await getCachedVersionDefinition(db, "V-bad");
  const bad2 = await getCachedVersionDefinition(db, "V-bad");
  assert.equal(bad1, null); assert.equal(bad2, null);
});

test("CLEAN-06: soft-deleted responses are not peers and are not re-assessed by a recompute", async () => {
  const rows = Array.from({ length: 12 }, (_, i) => row(i));
  rows[3] = row(3, { deleted_at: "2026-10-01T00:00:00Z" });
  rows[4] = row(4, { deleted_at: "2026-10-01T00:00:00Z" });
  const db = fakeDb({ responses: rows });
  const peers = await loadPeers(db, "S1", false, "sess000", 100);
  assert.ok(!peers.some((p) => p.sessionId === "sess003" || p.sessionId === "sess004"), "binned rows are not peers");
  assert.equal(peers.length, 9, "12 rows - self - 2 binned");
  const res = await recomputeSurvey(db, def, "S1", false);
  assert.equal(res.assessed, 10);
  assert.equal(res.total, 10);
  assert.equal(rows[3].quality, null, "a binned row keeps whatever it had — it is not re-assessed");
  assert.equal(rows[4].quality, null);
  assert.ok(rows.filter((_, i) => i !== 3 && i !== 4).every((r) => r.quality), "every live row was assessed");
});

test("CLEAN-07: the recompute pages over every row — a survey larger than maxPeers is fully recomputed, and the count says so", async () => {
  const small = SurveyDefinition.parse({ ...(def as any), quality: { enabled: true, strictness: "standard", maxPeers: 50 } });
  assert.equal(small.quality.maxPeers, 50);
  const rows = Array.from({ length: 130 }, (_, i) => row(i, { answers: { q1: ["a", "b", "c"][i % 3], q2: "b", q3: `Distinct reason ${i} about ${["price", "service", "style", "speed", "colour", "size", "range"][i % 7]} number ${i * 7}.` } }));
  // some in-progress rows and a test row never count
  rows.push(row(500, { status: "in_progress" }), row(501, { is_test: true }));
  const db = fakeDb({ responses: rows });
  const res = await recomputeSurvey(db, small, "S1", false, 40);
  assert.equal(res.total, 130, "all 130 finished live rows read (the old cap stopped at maxPeers = 50)");
  assert.equal(res.assessed, 130);
  assert.equal(res.pages, 4, "40 + 40 + 40 + 10");
  assert.equal(Object.values(res.byClass).reduce((a, b) => a + b, 0), 130);
  const oldest = rows.slice(0, 20);
  assert.ok(oldest.every((r) => r.quality?.configHash), "the OLDEST rows were recomputed too, not left on stale settings");
  assert.equal(rows[130].quality, null, "in-progress rows untouched");
  assert.equal(rows[131].quality, null, "test rows untouched by a live recompute");
});

test("CLEAN-03: quality is on at standard strictness when the definition says nothing; an explicit enabled:false is kept", () => {
  const bare = SurveyDefinition.parse({ meta: { id: "n", code: "N", title: "n", version: "1" }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });
  assert.equal(bare.quality.enabled, true);
  assert.equal(bare.quality.strictness, "standard");
  assert.equal(QualityConfig.parse({}).enabled, true);
  assert.equal(QualityConfig.parse({ enabled: false }).enabled, false, "an explicit off survives");
  const off = SurveyDefinition.parse({ meta: { id: "n", code: "N", title: "n", version: "1" }, quality: { enabled: false }, questions: [], flow: [{ type: "end", id: "e", status: "complete" }] });
  assert.equal(off.quality.enabled, false);
});

/* a surveys table that records which columns each read asked for, and how many bytes of definition it sent back */
function countingDb(rows: any[]) {
  const reads: string[] = [];
  let definitionBytes = 0;
  const db = { from: (_t: string) => ({ select: (cols: string) => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () => {
    reads.push(cols);
    const row = rows.find((r) => r.id === id);
    if (!row) return { data: null };
    const out: Record<string, unknown> = {};
    for (const c of cols.split(",").map((x) => x.trim())) out[c] = row[c] ?? null;
    if ("draft_definition" in out && out.draft_definition) definitionBytes += JSON.stringify(out.draft_definition).length;
    return { data: out };
  } }) }) }) };
  return { db, reads, bytes: () => definitionBytes };
}

test("the draft is downloaded once and then only its revision and time are asked for, until it changes", async () => {
  __clearDraftDefinitionCacheForTests();
  const row: any = { id: "S1", draft_definition: def, revision: 5, draft_updated_at: "2026-12-11T10:00:00Z" };
  const { db, reads, bytes } = countingDb([row]);
  const first = await loadDraftDefinition(db, "S1");
  assert.equal(first.revision, 5); assert.ok(first.def);
  const one = bytes();
  for (let i = 0; i < 50; i++) { const again = await loadDraftDefinition(db, "S1"); assert.equal(again.def, first.def, "the same parsed draft"); assert.equal(again.revision, 5); }
  assert.equal(bytes(), one, "fifty more calls sent no definition");
  assert.deepEqual(draftReadStats, { full: 1, checks: 50, fromMemory: 50 });
  assert.equal(reads.filter((c) => c.includes("draft_definition")).length, 1);
  assert.equal(reads.filter((c) => c === "revision, draft_updated_at").length, 50);

  /* a save: the revision and the time move together — the next call downloads the new draft */
  row.draft_definition = { ...def, meta: { ...def.meta, title: "Edited" } }; row.revision = 6; row.draft_updated_at = "2026-12-11T10:05:00Z";
  const after = await loadDraftDefinition(db, "S1");
  assert.equal(after.def?.meta.title, "Edited"); assert.equal(after.revision, 6);
  assert.equal(draftReadStats.full, 2);
  /* and that one is held in turn */
  await loadDraftDefinition(db, "S1");
  assert.equal(draftReadStats.full, 2);
});

test("the draft is never served from memory when that cannot be trusted", async () => {
  __clearDraftDefinitionCacheForTests();
  /* no draft_updated_at (an old row): read in full each time */
  const old: any = { id: "S1", draft_definition: def, revision: 3 };
  const a = countingDb([old]);
  await loadDraftDefinition(a.db, "S1"); await loadDraftDefinition(a.db, "S1");
  assert.equal(draftReadStats.full, 2); assert.equal(draftReadStats.fromMemory, 0);

  /* the time moved but the revision did not (or the other way round): downloaded again */
  __clearDraftDefinitionCacheForTests();
  const row: any = { id: "S2", draft_definition: def, revision: 8, draft_updated_at: "2026-12-11T10:00:00Z" };
  const b = countingDb([row]);
  await loadDraftDefinition(b.db, "S2");
  row.draft_updated_at = "2026-12-11T11:00:00Z"; row.draft_definition = { ...def, meta: { ...def.meta, title: "Same revision, later" } };
  assert.equal((await loadDraftDefinition(b.db, "S2")).def?.meta.title, "Same revision, later");
  row.revision = 9; row.draft_definition = { ...def, meta: { ...def.meta, title: "Later revision, same time" } };
  assert.equal((await loadDraftDefinition(b.db, "S2")).def?.meta.title, "Later revision, same time");

  /* the draft was cleared: nothing is returned, and nothing stale either */
  row.draft_definition = null; row.draft_updated_at = null;
  const gone = await loadDraftDefinition(b.db, "S2");
  assert.equal(gone.def, null);
  /* a draft that does not parse is reported and not held */
  __clearDraftDefinitionCacheForTests();
  const bad: any = { id: "S3", draft_definition: { meta: "broken" }, revision: 1, draft_updated_at: "2026-12-11T10:00:00Z" };
  const c = countingDb([bad]);
  const r1 = await loadDraftDefinition(c.db, "S3"); await loadDraftDefinition(c.db, "S3");
  assert.equal(r1.def, null); assert.match(r1.note ?? "", /draft does not parse/);
  assert.equal(draftReadStats.full, 2);
  /* a survey that does not exist */
  assert.deepEqual(await loadDraftDefinition(c.db, "nope"), { def: null, revision: null });
});

test("two surveys do not share a draft, and the oldest is dropped past the limit", async () => {
  __clearDraftDefinitionCacheForTests();
  const rows = Array.from({ length: 45 }, (_, i) => ({ id: `S${i}`, draft_definition: { ...def, meta: { ...def.meta, title: `T${i}` } }, revision: 1, draft_updated_at: "2026-12-11T10:00:00Z" }));
  const { db } = countingDb(rows);
  for (const r of rows) assert.equal((await loadDraftDefinition(db, r.id)).def?.meta.title, r.draft_definition.meta.title);
  assert.equal(draftReadStats.full, 45);
  await loadDraftDefinition(db, "S44"); // held
  assert.equal(draftReadStats.full, 45);
  await loadDraftDefinition(db, "S0"); // dropped when the 41st arrived: downloaded again
  assert.equal(draftReadStats.full, 46);
});

/* ------------------------------------------------------------------ peers remembered between completions */

test("remembered peers: every completion in a run gets exactly what a full read would give, while reading only what finished since", async () => {
  const table: any[] = Array.from({ length: 40 }, (_, i) => row(i));
  const db = fakeDb({ responses: table });
  const T0 = 1_800_000_000_000;
  const first = await loadPeersCached(db, "S1", false, "sess039", 25, { ttlMs: 60_000, now: T0 });
  assert.equal(first.how, "full");
  assert.deepEqual(first.peers.map((p) => p.sessionId), (await loadPeers(db, "S1", false, "sess039", 25)).map((p) => p.sessionId));
  const reads: number[] = [];
  for (let i = 40; i < 70; i++) {
    table.push(row(i, i % 7 === 0 ? { status: "screened" } : {}));
    const got = await loadPeersCached(db, "S1", false, `sess${String(i).padStart(3, "0")}`, 25, { ttlMs: 60_000, now: T0 + (i - 39) * 1000 });
    const want = await loadPeers(db, "S1", false, `sess${String(i).padStart(3, "0")}`, 25);
    assert.equal(got.how, "delta");
    assert.deepEqual(got.peers.map((p) => p.sessionId), want.map((p) => p.sessionId), `completion ${i}`);
    reads.push(got.read);
  }
  assert.ok(Math.max(...reads) <= 2, `each short read returns the new response and at most the one in the overlap, not the window: ${reads.join(",")}`);
});

test("remembered peers: test and live never mix, in-progress rows never appear, and the response itself is excluded but kept for the next one", async () => {
  const table: any[] = [row(0), row(1, { is_test: true }), row(2, { status: "in_progress", completed_at: null })];
  const db = fakeDb({ responses: table });
  const a = await loadPeersCached(db, "S1", false, "sess000", 10, { ttlMs: 60_000, now: 1 });
  assert.deepEqual(a.peers.map((p) => p.sessionId), []);
  table.push(row(3));
  const b = await loadPeersCached(db, "S1", false, "sess003", 10, { ttlMs: 60_000, now: 2 });
  assert.deepEqual(b.peers.map((p) => p.sessionId), ["sess000"], "the first response is a peer of the second");
  const t = await loadPeersCached(db, "S1", true, "none", 10, { ttlMs: 60_000, now: 3 });
  assert.deepEqual(t.peers.map((p) => p.sessionId), ["sess001"]);
});

test("remembered peers: a scored response's fingerprints join the set; a later row without them does not erase them", async () => {
  const table: any[] = [row(0), row(1)];
  const db = fakeDb({ responses: table });
  await loadPeersCached(db, "S1", false, "sess001", 10, { ttlMs: 60_000, now: 1 });
  rememberAssessed("S1", false, "sess001", { SYSTEM_TOTAL_DURATION: 77 } as never);
  table.push(row(2));
  const got = await loadPeersCached(db, "S1", false, "sess002", 10, { ttlMs: 60_000, now: 2 });
  assert.equal(got.how, "delta");
  assert.equal(got.peers.find((p) => p.sessionId === "sess001")?.system?.SYSTEM_TOTAL_DURATION, 77);
});

test("remembered peers: what the short read cannot see is corrected when the time is up", async () => {
  const table: any[] = [row(0), row(1), row(2)];
  const db = fakeDb({ responses: table });
  await loadPeersCached(db, "S1", false, "sess002", 10, { ttlMs: 60_000, now: 0 });
  table[0].deleted_at = "2026-12-30T00:00:00Z";                                 // binned after it was remembered
  table.push(row(3, { status: "abandoned", completed_at: null }));              // left in_progress with no completion time
  const within = await loadPeersCached(db, "S1", false, "sess002", 10, { ttlMs: 60_000, now: 30_000 });
  assert.deepEqual(within.peers.map((p) => p.sessionId).sort(), ["sess000", "sess001"], "within the time: the binned one lingers, the abandoned one is not seen");
  const after = await loadPeersCached(db, "S1", false, "sess002", 10, { ttlMs: 60_000, now: 61_000 });
  assert.equal(after.how, "full");
  assert.deepEqual(after.peers.map((p) => p.sessionId).sort(), ["sess001", "sess003"]);
});

test("remembered peers: 0 switches it off; more new responses than the window holds forces a full read; the setting is bounded", async () => {
  const table: any[] = Array.from({ length: 6 }, (_, i) => row(i));
  const db = fakeDb({ responses: table });
  assert.equal((await loadPeersCached(db, "S1", false, "x", 4, { ttlMs: 0, now: 1 })).how, "full");
  assert.equal((await loadPeersCached(db, "S1", false, "x", 4, { ttlMs: 0, now: 2 })).how, "full");
  await loadPeersCached(db, "S1", false, "x", 4, { ttlMs: 60_000, now: 3 });
  for (let i = 6; i < 14; i++) table.push(row(i));
  const burst = await loadPeersCached(db, "S1", false, "x", 4, { ttlMs: 60_000, now: 4 });
  assert.equal(burst.how, "full");
  assert.deepEqual(burst.peers.map((p) => p.sessionId), (await loadPeers(db, "S1", false, "x", 4)).map((p) => p.sessionId));
  assert.equal(peerCacheMs({}), 60_000);
  assert.equal(peerCacheMs({ QUALITY_PEER_CACHE_MS: "0" }), 0);
  assert.equal(peerCacheMs({ QUALITY_PEER_CACHE_MS: "nonsense" }), 60_000);
  assert.equal(peerCacheMs({ QUALITY_PEER_CACHE_MS: "99999999" }), 600_000);
});

test("a peer's comparable answers are remembered per answers object and per definition, and equal a fresh conversion", async () => {
  const { comparable, comparablePeer } = await import("./similarity.js");
  const def = { questions: [{ id: "q1", type: "single_select", options: [], rows: [], columns: [] }, { id: "q2", type: "multi_select", options: [], rows: [], columns: [] }] } as unknown as SurveyDefinition;
  const answers = { q1: 2, q2: [2, 1] };
  const first = comparablePeer(def, answers);
  assert.deepEqual(first, comparable(def, answers));
  assert.equal(comparablePeer(def, answers), first, "the same object the second time");
  const def2 = JSON.parse(JSON.stringify(def)) as SurveyDefinition;
  const other = comparablePeer(def2, answers);
  assert.notEqual(other, first, "another definition object: converted again");
  assert.deepEqual(other, first);
});
