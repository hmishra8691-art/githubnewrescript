import { createHash } from "node:crypto";
import { SurveyDefinition } from "@rescript/schema";
import type { HistoryRecord, PeerRecord, QualityAssessment, ResponseRecord } from "./types.js";
import { assess, assessSurvey, resolveConfig } from "./engine.js";
import { ensureElementIds } from "@rescript/engine";

/**
 * Server-side glue between the engine and the `responses` table. Both the
 * runtime (on completion) and the Studio (recompute, dashboard) use this, so
 * the two never disagree about what a peer is or what gets stored.
 *
 * `db` is a Supabase client (service role). It is typed loosely on purpose:
 * this package has no Supabase dependency, and the calls are the plain
 * `.from().select()` chain.
 */

export const RESPONSE_COLUMNS =
  "id, session_id, respondent_id, status, is_test, answers, calculated, embedded, flags, started_at, completed_at, telemetry, ip_hash, device_hash, quality, review_status, review_reason, reviewed_by, reviewed_at";

/*
 * Only `system` out of `quality` ever gets read (by `sharedSignals` in
 * similarity.ts, for matrix/open-end/timing fingerprints) — never
 * `classification`, never the flags/categories/cluster/reasons/benchmarks
 * that make up the rest of a stored assessment. Fetching the whole blob for
 * up to `maxPeers` (3000 by default) rows on every completed interview was
 * the single largest egress line item in the platform: every completion
 * pulled several KB of flag text and score breakdowns per peer that nothing
 * downstream ever looked at. `quality->system` projects just that sub-object
 * at the database layer, and `review_status` is dropped outright — no rule
 * or scoring path reads `PeerRecord.reviewStatus` either.
 */
const PEER_COLUMNS = "session_id, respondent_id, status, answers, started_at, completed_at, ip_hash, device_hash, system:quality->system";

/** sha256(salt + value) — comparable, not reversible. */
export function hashIdentifier(salt: string, value: string | null | undefined): string | null {
  if (!value) return null;
  return createHash("sha256").update(`${salt}|${value}`).digest("hex").slice(0, 32);
}

/** The first hop of x-forwarded-for, or x-real-ip. */
export function clientIp(headers: { get(name: string): string | null }): string | null {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim() || null;
  return headers.get("x-real-ip") ?? headers.get("cf-connecting-ip") ?? null;
}

/** The device hash uses only coarse characteristics — never the full UA string. */
export function deviceHashFrom(salt: string, d: { browser?: string; os?: string; screen?: string; timezone?: string; language?: string; dpr?: number; platform?: string } | null | undefined): string | null {
  if (!d) return null;
  return hashIdentifier(salt, [d.browser, d.os, d.screen, d.timezone, d.language, d.dpr, d.platform].map((x) => x ?? "").join("|"));
}

export function rowToResponse(row: any): ResponseRecord {
  return {
    sessionId: row.session_id,
    respondentId: row.respondent_id ?? null,
    externalId: row.external_id ?? null,
    status: row.status,
    isTest: !!row.is_test,
    answers: row.answers ?? {},
    embedded: row.embedded ?? {},
    calculated: row.calculated ?? {},
    flags: row.flags ?? [],
    startedAt: row.started_at ?? null,
    completedAt: row.completed_at ?? null,
    // S1c: a row may hold only `{ scriptHealth }` (kept whatever the telemetry switches say) — that is not behavioural telemetry
    telemetry: row.telemetry && row.telemetry.v === 1 ? row.telemetry : null,
    ipHash: row.ip_hash ?? null,
    deviceHash: row.device_hash ?? null,
    userAgent: row.user_agent ?? null,
  };
}

export function rowToPeer(row: any): PeerRecord {
  return {
    sessionId: row.session_id,
    respondentId: row.respondent_id ?? null,
    status: row.status,
    answers: row.answers ?? {},
    startedAt: row.started_at ?? null,
    completedAt: row.completed_at ?? null,
    ipHash: row.ip_hash ?? null,
    deviceHash: row.device_hash ?? null,
    // `row.system` is the projected `quality->system` column; `row.quality?.system`
    // is a defensive fallback in case a caller ever hands this a full,
    // unprojected row (e.g. a future direct `.select("*")`) — cheap insurance,
    // never the expected path for `loadPeers`.
    system: row.system ?? row.quality?.system ?? null,
  };
}

/**
 * Peers for one assessment: the newest finished responses of the same survey
 * and mode (test vs live never mix), excluding the response itself. Screened
 * and terminated sessions are included — screener-gaming rules need them.
 */
export async function loadPeers(db: any, surveyId: string, isTest: boolean, excludeSessionId: string, maxPeers: number): Promise<PeerRecord[]> {
  const { data, error } = await db
    .from("responses")
    .select(PEER_COLUMNS)
    .eq("survey_id", surveyId)
    .eq("is_test", isTest)
    .is("deleted_at", null) // a binned (soft-deleted) response is not a peer (CLEAN-06)
    .neq("status", "in_progress")
    .neq("session_id", excludeSessionId)
    .order("started_at", { ascending: false })
    .limit(maxPeers);
  if (error) throw new Error(`loadPeers: ${error.message}`);
  return (data ?? []).map(rowToPeer);
}

/* ------------------------------------------------------------------ peers, remembered between completions
 *
 * Load test of 2026-12-30 (docs/LOAD-TEST-2026-12-30.md): reading up to `maxPeers` earlier responses WITH THEIR
 * ANSWERS on every completion was the first thing to give way — 448 ms a completion on a survey with 3,000
 * finished responses, against 60 ms when 50 are read, on the app server's one thread. A busy survey reads the
 * same rows again and again: between two completions only a handful are new.
 *
 * So one server instance remembers a survey's peers for a short time. Within that time a completion reads only
 * the responses that FINISHED since the last read (by `completed_at`, with a few seconds of overlap for clocks
 * that disagree), merges them in and keeps the newest `maxPeers` by start time — the same set the full read
 * returns. After the time is up the next completion reads everything again, so anything the short read cannot see
 * is corrected within that time:
 *     a response binned or restored, a response that left `in_progress` without a completion time,
 *     a completion stamped by a server whose clock is further behind than the overlap.
 * `rememberAssessed` puts a just-scored response's fingerprints into the remembered set, which is what a full
 * read would have fetched for it.
 *
 *   QUALITY_PEER_CACHE_MS   how long to remember (default 60000; 0 = read everything every time, as before)
 *
 * Nothing is shared between instances; each keeps its own, and at most PEER_CACHE_SURVEYS surveys.
 */
interface PeerCacheEntry { peers: PeerRecord[]; loadedAt: number; watermark: string | null; maxPeers: number }
const peerCache = new Map<string, PeerCacheEntry>();
const PEER_CACHE_SURVEYS = 12;
const WATERMARK_OVERLAP_MS = 5_000;
export const peerCacheMs = (env: Record<string, string | undefined> = process.env): number => {
  const n = Number(env.QUALITY_PEER_CACHE_MS ?? "60000");
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 600_000) : 60_000;
};
export const resetPeerCache = () => peerCache.clear();
const newestFirst = (a: PeerRecord, b: PeerRecord) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? ""));
const latestCompletion = (peers: PeerRecord[], floor: string | null): string | null =>
  peers.reduce<string | null>((m, p) => (p.completedAt && (!m || p.completedAt > m) ? p.completedAt : m), floor);

/**
 * `loadPeers`, remembering. Returns what `loadPeers` returns (see the note above for the bounded exceptions);
 * `how` says whether everything was read ("full"), only what finished since ("delta"), and how many rows came back.
 */
export async function loadPeersCached(db: any, surveyId: string, isTest: boolean, excludeSessionId: string, maxPeers: number, opts: { ttlMs?: number; now?: number } = {}): Promise<{ peers: PeerRecord[]; how: "full" | "delta"; read: number }> {
  const ttl = opts.ttlMs ?? peerCacheMs();
  const now = opts.now ?? Date.now();
  if (ttl <= 0) { const peers = await loadPeers(db, surveyId, isTest, excludeSessionId, maxPeers); return { peers, how: "full", read: peers.length }; }
  const key = `${surveyId}|${isTest ? "t" : "l"}`;
  const hit = peerCache.get(key);
  if (hit && now - hit.loadedAt < ttl && hit.maxPeers >= maxPeers && hit.watermark) {
    const since = new Date(Date.parse(hit.watermark) - WATERMARK_OVERLAP_MS).toISOString();
    const { data, error } = await db
      .from("responses")
      .select(PEER_COLUMNS)
      .eq("survey_id", surveyId)
      .eq("is_test", isTest)
      .is("deleted_at", null)
      .neq("status", "in_progress")
      .gte("completed_at", since)
      .order("started_at", { ascending: false })
      .limit(maxPeers);
    if (error) throw new Error(`loadPeers: ${error.message}`);
    const fresh: PeerRecord[] = (data ?? []).map(rowToPeer);
    if (fresh.length < maxPeers) {
      const byId = new Map(hit.peers.map((p) => [p.sessionId, p]));
      /* a remembered fingerprint is kept when the row has none yet (it is scored a moment after it is stored) */
      for (const p of fresh) byId.set(p.sessionId, p.system ? p : { ...p, system: byId.get(p.sessionId)?.system ?? null });
      hit.peers = [...byId.values()].sort(newestFirst).slice(0, hit.maxPeers);
      hit.watermark = latestCompletion(fresh, hit.watermark);
      return { peers: hit.peers.filter((p) => p.sessionId !== excludeSessionId).slice(0, maxPeers), how: "delta", read: fresh.length };
    }
    /* more finished since the last read than the window holds: the remembered set is of no use — read everything */
  }
  /* everything, INCLUDING the response being scored: the next completion needs it as a peer */
  const { data, error } = await db
    .from("responses")
    .select(PEER_COLUMNS)
    .eq("survey_id", surveyId)
    .eq("is_test", isTest)
    .is("deleted_at", null)
    .neq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(maxPeers + 1);
  if (error) throw new Error(`loadPeers: ${error.message}`);
  const all: PeerRecord[] = (data ?? []).map(rowToPeer);
  peerCache.delete(key);
  peerCache.set(key, { peers: all, loadedAt: now, watermark: latestCompletion(all, null), maxPeers: maxPeers + 1 });
  while (peerCache.size > PEER_CACHE_SURVEYS) peerCache.delete(peerCache.keys().next().value as string);
  return { peers: all.filter((p) => p.sessionId !== excludeSessionId).slice(0, maxPeers), how: "full", read: all.length };
}

/** after a response is scored: its fingerprints join the remembered set, as a full read would have fetched them */
export function rememberAssessed(surveyId: string, isTest: boolean, sessionId: string, system: PeerRecord["system"]): void {
  const hit = peerCache.get(`${surveyId}|${isTest ? "t" : "l"}`);
  const p = hit?.peers.find((x) => x.sessionId === sessionId);
  if (p) p.system = system ?? null;
}

/** Prior assessments of the same external respondent in other surveys (longitudinal, opt-in). */
export async function loadHistory(db: any, respondentId: string | null | undefined, surveyId: string): Promise<HistoryRecord[]> {
  if (!respondentId) return [];
  const { data: me } = await db.from("respondents").select("external_id, survey_id").eq("id", respondentId).maybeSingle();
  if (!me?.external_id) return [];
  const { data: siblings } = await db.from("respondents").select("id, survey_id").eq("external_id", me.external_id).neq("survey_id", surveyId).limit(50);
  const ids = (siblings ?? []).map((s: any) => s.id);
  if (!ids.length) return [];
  const { data } = await db.from("responses").select("survey_id, completed_at, quality").in("respondent_id", ids).not("quality", "is", null).limit(50);
  return (data ?? [])
    .filter((r: any) => r.quality?.classification)
    .map((r: any) => ({
      surveyId: r.survey_id, completedAt: r.completed_at,
      qualityScore: r.quality.qualityScore, riskScore: r.quality.riskScore,
      classification: r.quality.classification, categories: r.quality.categories ?? {},
    }));
}

/** Assess one stored response against its peers and write the assessment back. */
export async function assessAndStore(db: any, def: SurveyDefinition, row: any): Promise<QualityAssessment> {
  const config = resolveConfig(def);
  const response = rowToResponse(row);
  const { peers } = await loadPeersCached(db, row.survey_id, !!row.is_test, row.session_id, config.maxPeers);
  const history = config.privacy.longitudinal ? await loadHistory(db, row.respondent_id, row.survey_id) : [];
  const a = assess({ def, response, peers, history });
  await db.from("responses").update({ quality: a, quality_computed_at: a.computedAt }).eq("id", row.id);
  rememberAssessed(row.survey_id, !!row.is_test, row.session_id, a.system);
  return a;
}

/** Rows fetched per keyset page by the survey-wide recompute. */
export const RECOMPUTE_PAGE_SIZE = 1000;

/**
 * Recompute every finished, not-deleted response of a survey (after settings
 * change, or to backfill), with final cluster ids. Returns counts by
 * classification.
 *
 * EVERY row is read: the rows are paged by keyset on the primary key (`id`),
 * so neither a row cap (`maxPeers` used to cut the recompute at the newest
 * 3,000, leaving older rows on stale settings without a word) nor a
 * server-side row limit can drop any. `total` is the number of rows read and
 * `assessed` the number recomputed — they are equal, and a caller can check
 * that. Soft-deleted rows are neither re-assessed nor used as peers (CLEAN-06).
 */
export async function recomputeSurvey(db: any, def: SurveyDefinition, surveyId: string, isTest: boolean, pageSize: number = RECOMPUTE_PAGE_SIZE): Promise<{ assessed: number; total: number; pages: number; byClass: Record<string, number> }> {
  const rows: any[] = [];
  let after: string | null = null;
  let pages = 0;
  for (;;) {
    let q = db
      .from("responses")
      .select(RESPONSE_COLUMNS + ", survey_id")
      .eq("survey_id", surveyId)
      .eq("is_test", isTest)
      .is("deleted_at", null)
      .neq("status", "in_progress");
    if (after !== null) q = q.gt("id", after);
    const { data, error } = await q.order("id", { ascending: true }).limit(pageSize);
    if (error) throw new Error(`recomputeSurvey: ${error.message}`);
    const page = (data ?? []) as any[];
    if (!page.length) break;
    pages++;
    rows.push(...page);
    after = page[page.length - 1].id as string;
    if (pages > 10_000) throw new Error("recomputeSurvey: paging did not terminate");
  }
  // arrival order, oldest first — a stable order keeps the run deterministic
  const responses = rows.map(rowToResponse).sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? "") || a.sessionId.localeCompare(b.sessionId));
  const history = new Map<string, HistoryRecord[]>();
  const sa = assessSurvey(def, responses, history);
  const byClass: Record<string, number> = {};
  // write in batches of 50
  const entries = [...sa.bySession.entries()];
  for (let i = 0; i < entries.length; i += 50) {
    await Promise.all(entries.slice(i, i + 50).map(([sid, a]) => {
      byClass[a.classification] = (byClass[a.classification] ?? 0) + 1;
      return db.from("responses").update({ quality: a, quality_computed_at: a.computedAt }).eq("survey_id", surveyId).eq("session_id", sid);
    }));
  }
  return { assessed: entries.length, total: rows.length, pages, byClass };
}

/* --------------------------------------------------- the immutable version cache */

/**
 * A published version's `definition` can never change again once cut — a
 * database trigger (`survey_versions_immutable`, migration 0012) enforces it.
 * That makes a version's parsed definition safe to hold in memory for the
 * life of the process: there is no invalidation to get wrong, because there
 * is nothing to invalidate.
 *
 * Before this cache, `resolveRunDefinition` re-fetched and re-validated the
 * whole survey JSON from Postgres on EVERY save of a live session — every
 * "Next" click, for the entire survey — just to read a handful of quality
 * config flags. A 100-page survey saved a hundred times over meant a hundred
 * multi-hundred-KB reads and a hundred full Zod parses, for content that
 * cannot have changed since the first read. `loadDeployment` /
 * `loadTestBuild` in the runtime (session start, on every page load) hit the
 * same version for the same reason and are the other callers.
 *
 * Only the immutable VERSION path is cached here. A test session's autosaved
 * DRAFT is deliberately never cached — it changes on every autosave, and
 * "the latest saved state" is the whole point of a test link.
 */
const VERSION_CACHE_LIMIT = 300;
const versionDefinitionCache = new Map<string, SurveyDefinition>();

function cacheGet(versionId: string): SurveyDefinition | undefined {
  const hit = versionDefinitionCache.get(versionId);
  if (hit) {
    // touch for a simple recency order — Map preserves insertion order, so
    // delete+re-set moves this key to the "most recently used" end
    versionDefinitionCache.delete(versionId);
    versionDefinitionCache.set(versionId, hit);
  }
  return hit;
}

function cacheSet(versionId: string, def: SurveyDefinition): void {
  versionDefinitionCache.set(versionId, def);
  if (versionDefinitionCache.size > VERSION_CACHE_LIMIT) {
    const oldest = versionDefinitionCache.keys().next().value;
    if (oldest !== undefined) versionDefinitionCache.delete(oldest);
  }
}

/**
 * Load and parse one published version's definition, from memory when this
 * process has already resolved that `versionId`. Returns null on a missing
 * row or a definition that fails schema validation — exactly what callers
 * already treated a failed fetch as: assessment/telemetry config unavailable,
 * the response's answers still save regardless.
 *
 * The returned object is shared across every caller that asks for the same
 * `versionId` in this process. Nothing on the read path (quota checks,
 * quality assessment, sample-source resolution, rendering) mutates a
 * definition in place — every one of those is a pure read — so sharing the
 * reference is safe and is the whole point: it is what avoids re-parsing.
 */
export async function getCachedVersionDefinition(db: any, versionId: string): Promise<SurveyDefinition | null> {
  const cached = cacheGet(versionId);
  if (cached) return cached;
  const { data: ver } = await db.from("survey_versions").select("definition").eq("id", versionId).single();
  if (!ver) return null;
  const parsed = SurveyDefinition.safeParse(ver.definition);
  if (!parsed.success) return null;
  const def = ensureElementIds(parsed.data).def;
  cacheSet(versionId, def);
  return def;
}

/** Test-only escape hatch — a suite that reuses a versionId across cases needs a clean slate. */
export function __clearVersionDefinitionCacheForTests(): void {
  versionDefinitionCache.clear();
}

/* ------------------------------------------------------------ the draft a test session runs */

/*
 * THE DRAFT, READ ONCE PER CHANGE (2026-12-11).
 *
 * Every save, list-fill, balance and assessment call of a TEST session asked the database for the survey's whole
 * draft definition — 107 KB on average on production, 2 MB at the largest — to read a few settings from it. That
 * one read ran 249,412 times between 31 August and 11 December and was, by the audit's estimate, about 8 GB a
 * month: more than the hosting plan's whole egress allowance.
 *
 * A draft only changes through `rescript_save_draft`, which bumps `surveys.revision` and stamps
 * `draft_updated_at` in the same statement. So a process that has already parsed a survey's draft asks for those
 * two values only (a few bytes) and downloads the draft again only when either has moved. A survey this process
 * has not seen costs one read, as before.
 *
 * It is never served from memory when the answer cannot be trusted: a row without `draft_updated_at` (a draft
 * written before that column, or cleared — clearing sets it to null) is read in full every time, and so is a
 * draft that did not parse. The cached object is shared between callers, as a version's is: nothing on these
 * paths changes a definition in place.
 */
const DRAFT_CACHE_LIMIT = 40;
const draftCache = new Map<string, { revision: number; stamp: string; def: SurveyDefinition }>();
/** how the draft was read, for the tests and for anyone measuring: whole downloads, small checks, answers from memory */
export const draftReadStats = { full: 0, checks: 0, fromMemory: 0 };
export function __clearDraftDefinitionCacheForTests(): void { draftCache.clear(); draftReadStats.full = 0; draftReadStats.checks = 0; draftReadStats.fromMemory = 0; }

const revisionOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const stampOf = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export async function loadDraftDefinition(db: any, surveyId: string): Promise<{ def: SurveyDefinition | null; revision: number | null; note?: string }> {
  const held = draftCache.get(surveyId);
  if (held) {
    draftReadStats.checks++;
    const { data: now } = await db.from("surveys").select("revision, draft_updated_at").eq("id", surveyId).maybeSingle();
    if (now && revisionOf(now.revision) === held.revision && stampOf(now.draft_updated_at) === held.stamp) {
      draftReadStats.fromMemory++;
      draftCache.delete(surveyId); draftCache.set(surveyId, held); // most recently used last
      return { def: held.def, revision: held.revision };
    }
    draftCache.delete(surveyId);
  }
  draftReadStats.full++;
  const { data: survey } = await db.from("surveys").select("draft_definition, revision, draft_updated_at").eq("id", surveyId).maybeSingle();
  if (!survey?.draft_definition) return { def: null, revision: null };
  const parsed = SurveyDefinition.safeParse(survey.draft_definition);
  if (!parsed.success) return { def: null, revision: null, note: `draft does not parse: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
  const revision = revisionOf(survey.revision), stamp = stampOf(survey.draft_updated_at);
  if (revision != null && stamp) {
    draftCache.set(surveyId, { revision, stamp, def: parsed.data });
    if (draftCache.size > DRAFT_CACHE_LIMIT) { const oldest = draftCache.keys().next().value; if (oldest !== undefined) draftCache.delete(oldest); }
  }
  return { def: parsed.data, revision };
}

/* ------------------------------------------------------------ which definition ran */

/** The runner's description of the build a TEST session is running (see runtime `TestBuildInfo`). */
export interface RunBuildHint { source?: unknown; versionId?: unknown; revision?: unknown }

export interface ResolvedRunDefinition {
  def: SurveyDefinition | null;
  /** where the definition came from */
  source: "draft" | "version";
  /** the version the response row is recorded against */
  versionId: string;
  /** the survey row's revision when the draft was used */
  revision: number | null;
  /** why the version was used although a draft exists (diagnostics) */
  note?: string;
}

/**
 * Which definition is a session running — the one its quality assessment
 * (and its telemetry switches) must come from.
 *
 * A LIVE session runs the version its deployment pinned; the response row
 * records that version, so it is loaded.
 *
 * A TEST session runs the latest saved state (`decideTestBuild`): the
 * autosaved DRAFT whenever one exists, though the row can only record the
 * draft's base version. Grading it with that version's settings meant the
 * tester ran the draft's questionnaire while the engine used the previous
 * version's quality settings — a check switched on in the draft never fired,
 * and if the version had quality off nothing was assessed at all. So a test
 * session resolves the way the link did: the requested version when the
 * runner says one was asked for (`?v=`), otherwise the draft, otherwise the
 * version on the row. The hint only chooses between the survey's own stored
 * definitions; a draft that does not parse falls back to the version and says so.
 */
export async function resolveRunDefinition(
  db: any,
  existing: { survey_id: string; version_id: string; is_test: boolean },
  hint: RunBuildHint | null | undefined,
): Promise<ResolvedRunDefinition> {
  const requested = hint && typeof hint === "object" && hint.source === "requested";
  let note: string | undefined;
  if (existing.is_test && !requested) {
    const draft = await loadDraftDefinition(db, existing.survey_id);
    if (draft.def) return { def: draft.def, source: "draft", versionId: existing.version_id, revision: draft.revision };
    if (draft.note) note = draft.note;
  } else if (existing.is_test && requested) {
    note = "a specific version was requested with ?v=";
  }
  const def = await getCachedVersionDefinition(db, existing.version_id);
  return { def, source: "version", versionId: existing.version_id, revision: null, note };
}
