import { singleFlight } from "./singleFlight";
import { BoundedLru } from "./boundedLru";
import { stableStringify } from "@/lib/stableJson";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Condition, SurveyDefinition } from "@rescript/schema";
import {
  buildDataset, runAnalysis, variableMetadata, recommendCharts, adviseChart, DEFAULT_THEME, ANALYTICS_MAX_ROWS,
  withCodedVariables, withTextVariables, textVariableMetadata, unionVariableMetadata, definitionResolver, reviewAgainstSaved, surveyKnownNames, plannedAnalyses, runPlan, compactRun, compareRuns, nextMilestone, reportFromRun, withPlannedVariables, plannedHash, plannedIdOf, inputHashOf, runScopeOf,
  type ChartAdvice, type AnalysisDefinition, type AnalysisResult, type AnalyticsRow, type Dataset, type DatasetSpec, type ReportTheme, type SegmentDef, type VariableMeta, type AnalysisRun, type PlannedAnalysis, type ReportDefinition,
} from "@rescript/analytics";
import type { VersionedDefinition } from "@rescript/engine";
import { codingStamp, loadCodedVariables } from "./codedAnswers";
import { getCachedVersionDefinition } from "@rescript/quality/server";
import { loadQualityDefinition } from "./qualityDef";
import { ensurePlannedAnalyses as ensureCore } from "./analysisPlanCore";
import { cacheGet, surveyStamp, withResultCache } from "./resultCache";
import { readAllRows, stableOrder } from "./rowPaging";
import { insertRun, pickPrevious, runFromRow, type RunInsertDb, type StoredRun as StoredRunShape } from "./analyticsRunStore";

/**
 * THE ANALYTICS SERVICE — server-side aggregation (§38).
 *
 * Every analysis is computed HERE, from the response rows the platform already
 * stores, and only the RESULT (tables, chart series, tests, insights, bases)
 * travels to the browser. The browser never receives a response row. Rows are
 * streamed from `responses` in chunks exactly as `responseData.ts` does, using
 * the same environment / status / soft-delete rules, so the dataset an analyst
 * sees is the dataset the data grid shows.
 *
 * A built dataset is cached briefly per (survey, environment, statuses,
 * quality) so a researcher iterating on an analysis does not re-scan the table
 * on every run; the cache key includes the survey's `revision` and the newest
 * response `updated_at`, so new data or a definition change invalidates it.
 */

/*
 * `review_status` is READ, and that is finding 12 of the audit, not a column
 * added for completeness: without it the analytics dataset could not see the
 * researcher's own KEEP / REMOVE decisions, so the crosstabs disagreed with
 * the file delivered from the same study. The rule itself lives in
 * `inAnalyticsDataset` beside the exporters' `inDataset`.
 */
const COLUMNS = "id, version_id, session_id, respondent_code, respondent_id, status, is_test, answers, calculated, embedded, flags, seed, started_at, completed_at, quality, review_status, sample_source";
const CHUNK = 1000;
const MAX_ROWS = ANALYTICS_MAX_ROWS;

interface CacheEntry { at: number; stamp: string; rows: AnalyticsRow[]; bytes: number }
const rowCache = new Map<string, CacheEntry>();
const coldLoads = singleFlight<AnalyticsRow[]>();
const TTL_MS = 60_000;
/*
 * THE CACHE IS BOUNDED IN BYTES, NOT ENTRIES. Forty entries of a 250 000-row
 * survey is not "forty entries", it is the process. Each entry is charged its
 * serialised size (an over-estimate of the heap it holds, which is the safe
 * direction) and the oldest entries go until the budget fits; a single result
 * larger than the whole budget is served but never kept.
 */
const CACHE_BUDGET_BYTES = 256 * 1024 * 1024;
let cacheBytes = 0;
function remember(key: string, entry: Omit<CacheEntry, "bytes">) {
  let bytes = 0;
  for (const r of entry.rows) bytes += JSON.stringify(r).length * 2 + 64;
  const old = rowCache.get(key); if (old) { cacheBytes -= old.bytes; rowCache.delete(key); }
  if (bytes > CACHE_BUDGET_BYTES) return;
  while (cacheBytes + bytes > CACHE_BUDGET_BYTES && rowCache.size) {
    const oldest = [...rowCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (!oldest) break;
    cacheBytes -= oldest[1].bytes; rowCache.delete(oldest[0]);
  }
  rowCache.set(key, { ...entry, bytes }); cacheBytes += bytes;
}
/** for tests and diagnostics */
export function rowCacheStats() { return { entries: rowCache.size, bytes: cacheBytes, budget: CACHE_BUDGET_BYTES }; }

/*
 * THE STAMP IS ASKED ONCE PER REPORT, NOT ONCE PER WIDGET.
 *
 * `dataStamp` is a COUNT(*) over `responses`. It was called before the row
 * cache was consulted, so a ten-widget report issued ten exact counts to
 * discover ten times that nothing had changed — and a published report with
 * viewer filters multiplied that again. Two seconds is shorter than any
 * render and far shorter than the row cache's own minute, so this cannot make
 * the dataset staler than it already was; it only stops the same question
 * being asked ten times in one breath.
 */
/*
 * Bounded (ANALYTICS-11): one entry per survey × environment ever reported on
 * used to live for the life of the instance. 500 most-recently-used keys is
 * far more than are live inside one 2-second window. The stamp stays per
 * environment, not per status / date range — a new partial invalidates a
 * completes-only cache too, which costs a recompute and is never stale.
 */
const stampCache = new BoundedLru<string, { at: number; stamp: string }>(500);
const STAMP_TTL_MS = 2_000;

async function dataStamp(db: SupabaseClient, surveyId: string, spec: DatasetSpec): Promise<string> {
  const key = `${surveyId}:${spec.environment}`;
  const hit = stampCache.get(key);
  if (hit && Date.now() - hit.at < STAMP_TTL_MS) return hit.stamp;
  const fresh = await computeStamp(db, surveyId, spec);
  stampCache.set(key, { at: Date.now(), stamp: fresh });
  return fresh;
}

/** the data stamp (count and last change of the responses) — what a stored findings document records it was made from (2026-10-18, artifacts) */
export const datasetStamp = (db: SupabaseClient, surveyId: string, spec: DatasetSpec): Promise<string> => dataStamp(db, surveyId, spec);

async function computeStamp(db: SupabaseClient, surveyId: string, spec: DatasetSpec): Promise<string> {
  let q = db.from("responses").select("updated_at", { count: "exact", head: false }).eq("survey_id", surveyId).is("deleted_at", null).order("updated_at", { ascending: false }).limit(1);
  if (spec.environment === "TEST") q = q.eq("is_test", true);
  else if (spec.environment === "LIVE") q = q.eq("is_test", false);
  const { data, count } = await q;
  return `${count ?? 0}:${data?.[0]?.updated_at ?? ""}`;
}

/** Stream every response row the dataset spec admits (chunked; never all-at-once). */
export async function loadRows(db: SupabaseClient, surveyId: string, spec: DatasetSpec): Promise<AnalyticsRow[]> {
  const statuses = spec.statuses?.length ? spec.statuses : ["complete"];
  const key = JSON.stringify([surveyId, spec.environment, statuses, spec.dataset, spec.qualityClasses ?? [], spec.from ?? "", spec.to ?? ""]);
  const stamp = await dataStamp(db, surveyId, spec);
  const hit = rowCache.get(key);
  if (hit && hit.stamp === stamp && Date.now() - hit.at < TTL_MS) return hit.rows;
  /* the same cold load, asked for at the same moment, is one load (audit F-1) */
  return coldLoads(`${key}|${stamp}`, async () => {
  const { rows, truncated } = await readAllRows<AnalyticsRow>((from, to, columns) => {
    let q = db.from("responses").select(columns).eq("survey_id", surveyId).is("deleted_at", null).in("status", statuses);
    if (spec.environment === "TEST") q = q.eq("is_test", true);
    else if (spec.environment === "LIVE") q = q.eq("is_test", false);
    if (spec.from) q = q.gte("started_at", spec.from);
    if (spec.to) q = q.lte("started_at", spec.to);
    /*
     * The dataset rule is applied in `buildDataset`, not here: one rule, one
     * place (audit finding 12). The cost is reading rows that are then dropped,
     * which is what `MAX_ROWS` bounds. The order never ties (F-5), so a page
     * boundary cannot lose or repeat a response.
     */
    return stableOrder(q, "started_at").range(from, to);
  }, { chunk: CHUNK, max: MAX_ROWS, columns: COLUMNS });
  /*
   * TRUNCATION IS RECORDED, NOT SWALLOWED — and only when it happened. A
   * survey with 300,000 responses used to produce a report computed on the
   * first 250,000 that looked complete; a survey of exactly 250,000 used to be
   * flagged although nothing was left out (F-5). The read asks for one row past
   * the limit, so the flag means rows were left out.
   *
   * A side table rather than a field, so the array stays a plain
   * `AnalyticsRow[]` for its one caller and for the row cache's byte accounting.
   */
  if (truncated) truncatedRows.add(rows);
  remember(key, { at: Date.now(), stamp, rows });
  return rows;
  });
}

/** Row sets that hit MAX_ROWS, so the dataset built from them can say so. */
const truncatedRows = new WeakSet<AnalyticsRow[]>();
export function wasTruncated(rows: AnalyticsRow[]): boolean { return truncatedRows.has(rows); }

export interface LoadedContext {
  def: SurveyDefinition;
  version: string | null;
  revision: number | null;
  customerId: string | null;
  /** the version row the definition came from, when it came from one (R7) */
  versionId?: string | null;
  /** where the definition came from: the autosaved draft, or the current version when there is no draft */
  source?: "draft" | "version";
  /** when the draft was last autosaved (draft source only) */
  draftUpdatedAt?: string | null;
}

export async function loadDefinition(db: SupabaseClient, surveyId: string): Promise<LoadedContext | { error: string; status: number }> {
  const loaded = await loadQualityDefinition(db, surveyId, "draft");
  if ("error" in loaded) {
    const v = await loadQualityDefinition(db, surveyId, "version");
    if ("error" in v) return v;
    return { def: v.def, version: v.version, revision: v.revision, customerId: v.customerId, versionId: v.versionId, source: "version", draftUpdatedAt: null };
  }
  return { def: loaded.def, version: loaded.version, revision: loaded.revision, customerId: loaded.customerId, versionId: loaded.versionId, source: loaded.source, draftUpdatedAt: loaded.draftUpdatedAt };
}

/** Resolve saved filter / segment ids into the definition's inline conditions. */
export async function resolveSaved(db: SupabaseClient, surveyId: string, def: AnalysisDefinition): Promise<AnalysisDefinition> {
  const ids = [...(def.filterIds ?? []), ...((def.segments ?? []).filter((s) => !s.condition && s.id).map((s) => s.id))];
  if (!ids.length) return def;
  const { data } = await db.from("analytics_segments").select("id, name, kind, condition, color, description").eq("survey_id", surveyId).in("id", ids).is("deleted_at", null);
  const byId = new Map((data ?? []).map((r) => [r.id as string, r]));
  let filter = def.filter ?? null;
  const filters = (def.filterIds ?? []).map((id) => byId.get(id)?.condition as Condition | undefined).filter(Boolean) as Condition[];
  if (filters.length) filter = filter ? { type: "group", op: "and", children: [filter, ...filters] } as Condition : filters.length === 1 ? filters[0] : ({ type: "group", op: "and", children: filters } as Condition);
  const segments: SegmentDef[] | undefined = def.segments?.map((s) => { const saved = byId.get(s.id); return saved ? { id: s.id, name: s.name || (saved.name as string), condition: (s.condition ?? saved.condition) as Condition, color: s.color ?? (saved.color as string | undefined) } : s; });
  return { ...def, filter, segments };
}

/*
 * THE DATASET IS CACHED, NOT JUST THE ROWS.
 *
 * The row cache saved the cheap half. `buildDataset` is the expensive half —
 * it rebuilds the whole variable dictionary and then runs `rowToState` +
 * `flattenVariables` for every respondent, and `flattenVariables` walks the
 * questionnaire twice per case. A ten-widget dashboard did that ten times
 * over the same rows to produce ten identical `Case[]`.
 *
 * Safe to share because nothing downstream writes to it: no runner assigns to
 * `ds.*` or to a case, `filterDataset` returns `{...ds, cases}` over a fresh
 * array, and the one mutation in the package — `applyWeighting`, which sets
 * `c.weight` on the case objects themselves — happens inside `buildDataset`,
 * before the entry is stored. That mutation is exactly why `weighting` is
 * part of the key: two analyses weighting the same survey differently must
 * never be handed the same case objects.
 *
 * Keyed on the data stamp as well, so a new response invalidates it the same
 * way it invalidates the rows.
 */
interface DatasetEntry { at: number; key: string; ds: Dataset }
const datasetCache = new Map<string, DatasetEntry>();
const DATASET_TTL_MS = 60_000;
const DATASET_CACHE_MAX = 8;

/** for tests and diagnostics */
export function datasetCacheStats() { return { entries: datasetCache.size, max: DATASET_CACHE_MAX }; }

export async function buildFor(db: SupabaseClient, surveyId: string, ctx: LoadedContext, def: AnalysisDefinition): Promise<Dataset> {
  const [stamp, coding] = await Promise.all([dataStamp(db, surveyId, def.dataset), codingStamp(db, surveyId)]);
  const key = JSON.stringify([
    surveyId, stamp, def.dataset, def.weighting ?? null,
    ctx.versionId ?? ctx.version ?? null, ctx.revision ?? null, coding,
  ]);
  const hit = datasetCache.get(key);
  if (hit && Date.now() - hit.at < DATASET_TTL_MS) return hit.ds;

  const rows = await loadRows(db, surveyId, def.dataset);
  const versioned = await resolveAnalyticsVersions(db, rows, ctx);
  const built = buildDataset(ctx.def, rows, { spec: def.dataset, weighting: def.weighting ?? null, versioned });
  /*
   * THE PLAN'S OWN VARIABLES, ON EVERY DATASET (Research Engine audit, Phase
   * 1). Derived variables and segments were computed only inside `runPlan`,
   * so a saved analysis naming BRAND_TRUST_SCORE — including the ones the
   * findings report's charts point at — ran on a dataset without that column
   * and warned "not in this survey's dictionary". They are added here, where
   * every path builds its dataset, and `runPlan`'s own pass then finds them
   * present and adds nothing. A warning the computation raises (a box with no
   * ordered scale, a segment too small to read) is kept on the dataset.
   */
  const planned = withPlannedVariables(ctx.def as SurveyDefinition, built);
  /* Q7: open-ended answers coded in the qualitative workspace (typed, voice or video transcripts) as columns */
  const coded = coding ? await loadCodedVariables(db, surveyId, ctx.def as SurveyDefinition) : null;
  const withCoded = coded ? withCodedVariables(planned.dataset, coded) : planned.dataset;
  /* M9: the plan's text frames — open-ended answers as variables by rule, computed here so every table, test, model and export of an analysis sees them */
  const texted = withTextVariables(ctx.def as SurveyDefinition, withCoded);
  const ds = texted.dataset;
  if (planned.warnings.length || texted.warnings.length) ds.warnings = [...(ds.warnings ?? []), ...planned.warnings, ...texted.warnings];
  if (wasTruncated(rows)) ds.truncatedAt = MAX_ROWS;
  /* every result computed from this dataset records what the data was and which questionnaire it was read through (audit S-14) */
  ds.dataVersion = stamp; ds.surveyVersion = surveyStamp(ctx);

  /*
   * Bounded by entry count rather than bytes, unlike the row cache — a
   * `Dataset` holds the same rows again in a shape whose heap size
   * `JSON.stringify` would badly misjudge, and eight datasets is already an
   * unusual number for one process to be serving at once.
   */
  datasetCache.set(key, { at: Date.now(), key, ds });
  while (datasetCache.size > DATASET_CACHE_MAX) {
    const oldest = [...datasetCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (!oldest) break;
    datasetCache.delete(oldest[0]);
  }
  return ds;
}

/**
 * R7 — READ EACH RESPONSE THROUGH THE VERSION IT WAS COLLECTED UNDER.
 *
 * The export was fixed first, and until this existed the platform disagreed
 * with itself: the delivered CSV read each response through its own
 * questionnaire, and the crosstab on the screen beside it read every response
 * through the current one. Same study, two numbers, and whichever a
 * researcher quotes the other one contradicts.
 *
 * Returns `undefined` for a single-version study, which is every study until
 * somebody cuts a second version — so the common path allocates nothing and
 * behaves exactly as it did.
 */
async function resolveAnalyticsVersions(
  db: SupabaseClient,
  rows: AnalyticsRow[],
  ctx: LoadedContext,
): Promise<{ variables: VariableMeta[]; defFor: (row: AnalyticsRow) => SurveyDefinition } | undefined> {
  const ids = [...new Set(rows.map((r) => r.version_id).filter((v): v is string => !!v))];
  /*
   * Nothing to reconcile: no version on the rows at all, or every row under
   * the one the context already holds.
   */
  if (ids.length === 0) return undefined;
  if (ids.length === 1 && ctx.versionId && ids[0] === ctx.versionId) return undefined;

  const { data } = await db.from("survey_versions").select("id, version").in("id", ids);
  const numbers = new Map((data ?? []).map((v: { id: string; version: string }) => [v.id, String(v.version)]));

  const versions: VersionedDefinition[] = [];
  for (const id of ids) {
    const def = await getCachedVersionDefinition(db, id);
    if (def) versions.push({ versionId: id, version: numbers.get(id) ?? "?", def });
  }
  /*
   * The context's own definition joins the union. For a live study that is
   * the current version; for a draft-backed context it is what the analyst
   * is looking at, and leaving it out would drop a variable they can see in
   * the builder from the list they can analyse.
   */
  if (ctx.versionId && !versions.some((v) => v.versionId === ctx.versionId)) {
    versions.push({ versionId: ctx.versionId, version: ctx.version ?? "?", def: ctx.def });
  }
  if (!versions.length) return undefined;

  const union = unionVariableMetadata(versions);
  if (!union.mixed) return undefined;

  const resolve = definitionResolver(versions, ctx.def);
  return { variables: union.variables, defFor: (row) => resolve(row.version_id) };
}

export type ComputeOutput = AnalysisResult & { recommendations: ReturnType<typeof recommendCharts>; advice?: ChartAdvice; /** where it came from when it was not computed now */ fromCache?: "memory" | "store" };

/**
 * Compute one analysis — or find it already computed. The result is a function of its inputs (the definition, the
 * dataset, the data at this moment, the questionnaire version, the engine version), and `inputHashOf` names them: the
 * same hash is the same numbers, so it is looked up before anything is loaded (memory, then the persisted cache of
 * migration 0052) and stored after. A new response, an edit or a new engine version is a different hash.
 */
export async function compute(db: SupabaseClient, surveyId: string, ctx: LoadedContext, definition: AnalysisDefinition, opts: { fresh?: boolean } = {}): Promise<ComputeOutput> {
  const def = await resolveSaved(db, surveyId, definition);
  const runDef: AnalysisDefinition = { ...def, surveyVersion: def.surveyVersion ?? ctx.version ?? undefined };
  const dataVersion = await dataStamp(db, surveyId, def.dataset);
  const key = inputHashOf(runDef, { dataVersion, surveyVersion: surveyStamp(ctx) });
  return withResultCache<ComputeOutput>(db, surveyId, key, async () => {
    const ds = await buildFor(db, surveyId, ctx, def);
    const result = runAnalysis(runDef, ds);
    /* the chart to open on is chosen from WHAT WAS ASKED (multi-select, scale, numeric…), not only from the shape of the numbers */
    try {
      const advice = adviseChart(def, result, [...ds.byName.values()]);
      return { ...result, recommendations: advice.alternatives, advice };
    } catch (e) {
      console.error("[analytics] chart advice failed, using shape-based recommendations:", e);
      return { ...result, recommendations: recommendCharts(result) };
    }
  }, (cached) => ({ ...cached, name: runDef.name }), opts);
}

/**
 * THE KEY A MODEL JOB'S RESULT IS CACHED UNDER (2026-10-22, one place): the definition as compute() runs it and
 * its input hash. The job service stores a finished HB run under it, and the plan's run looks it up with it — so
 * a finished job is what the next run of the plan reads, and a change in the data (a new response) is a new key.
 */
export async function modelInputKey(db: SupabaseClient, surveyId: string, ctx: LoadedContext, definition: AnalysisDefinition): Promise<{ def: AnalysisDefinition; key: string }> {
  const resolved = await resolveSaved(db, surveyId, definition);
  const def: AnalysisDefinition = { ...resolved, surveyVersion: resolved.surveyVersion ?? ctx.version ?? undefined };
  const dataVersion = await dataStamp(db, surveyId, def.dataset);
  return { def, key: inputHashOf(def, { dataVersion, surveyVersion: surveyStamp(ctx) }) };
}

/** Variable picker payload: dictionary-derived metadata, grouped by question, plus dataset counts. */
export async function variablesPayload(db: SupabaseClient, surveyId: string, ctx: LoadedContext) {
  const coded = (await codingStamp(db, surveyId)) ? await loadCodedVariables(db, surveyId, ctx.def as SurveyDefinition) : null;
  const own = variableMetadata(ctx.def);
  /* M9: the variables the plan's text frames make are offered like any other */
  const variables: VariableMeta[] = [...own.filter((v) => !v.hidden), ...(coded?.variables ?? []), ...textVariableMetadata(ctx.def as SurveyDefinition, own)];
  const counts = await Promise.all((["LIVE", "TEST"] as const).map(async (env) => {
    let q = db.from("responses").select("id", { count: "exact", head: true }).eq("survey_id", surveyId).is("deleted_at", null).eq("status", "complete");
    q = env === "TEST" ? q.eq("is_test", true) : q.eq("is_test", false);
    const { count } = await q;
    return [env, count ?? 0] as const;
  }));
  return { variables, counts: Object.fromEntries(counts), surveyVersion: ctx.version, revision: ctx.revision };
}

/**
 * A theme is the survey's own or its workspace's — never another customer's.
 * The lookup is scoped the way the themes list is, because this runs through
 * the service role where RLS is not there to catch an id from elsewhere.
 */
export async function loadTheme(db: SupabaseClient, themeId: string | null | undefined, scope?: { surveyId: string; customerId: string | null }): Promise<ReportTheme> {
  if (!themeId) return DEFAULT_THEME;
  let q = db.from("analytics_themes").select("theme, name").eq("id", themeId).is("deleted_at", null);
  if (scope) q = q.or(`survey_id.eq.${scope.surveyId}${scope.customerId ? `,customer_id.eq.${scope.customerId}` : ""}`);
  const { data } = await q.maybeSingle();
  return data ? ({ ...(data.theme as ReportTheme), name: data.name as string, id: themeId }) : DEFAULT_THEME;
}

export function newToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64url");
}

/** share-link passwords: scrypt, with the old SHA-256 form still verifiable (audit R-4; the code lives in sharePassword.ts, testable alone) */
export { hashSharePassword as hashPassword, verifySharePassword as verifyPassword } from "./sharePassword";


/* ------------------------------------------------------------ analysis runs (research-intelligence Phase 5) */

/** a stored run: the compact form plus its row id (the shape and the row reader live in `analyticsRunStore.ts`, testable without the server chain) */
export type StoredRun = StoredRunShape;
const rowToRun = runFromRow;

/** The most recent run of this survey's plan, or null. */
export async function latestRun(db: SupabaseClient, surveyId: string, environment?: DatasetSpec["environment"]): Promise<StoredRun | null> {
  let q = db.from("analytics_runs").select("*").eq("survey_id", surveyId).order("computed_at", { ascending: false }).limit(1);
  if (environment) q = q.eq("environment", environment);
  const { data, error } = await q;
  if (error || !data?.length) return null;
  return rowToRun(data[0] as Record<string, unknown>);
}

export async function runById(db: SupabaseClient, surveyId: string, id: string): Promise<StoredRun | null> {
  const { data } = await db.from("analytics_runs").select("*").eq("id", id).eq("survey_id", surveyId).maybeSingle();
  return data ? rowToRun(data as Record<string, unknown>) : null;
}

export async function listRuns(db: SupabaseClient, surveyId: string, limit = 20): Promise<StoredRun[]> {
  const { data } = await db.from("analytics_runs").select("id, survey_id, trigger, environment, n, computed_at, verdicts, warnings, survey_version").eq("survey_id", surveyId).order("computed_at", { ascending: false }).limit(limit);
  return (data ?? []).map((r) => rowToRun({ ...(r as Record<string, unknown>), items: [], findings: [] }));
}

/**
 * RUN THE PLAN on the survey's responses and keep the findings. The planned
 * analyses (plus any saved analyses in the "Planned" folder, so a
 * researcher's refinement runs too) all share one dataset spec, so the
 * dataset is built once; the full results are returned to the caller and
 * only the compact run is stored.
 */
/** the latest run before `before` on the same environment and dataset kind — the "last wave" a run is compared with (Phase 8) */
export async function previousRun(db: SupabaseClient, surveyId: string, spec: DatasetSpec, before: string): Promise<StoredRun | null> {
  const { data } = await db.from("analytics_runs").select("*").eq("survey_id", surveyId).eq("environment", spec.environment).lt("computed_at", before).order("computed_at", { ascending: false }).limit(12);
  return pickPrevious((data ?? []) as Record<string, unknown>[], spec.dataset);
}

export async function runPlanFor(db: SupabaseClient, surveyId: string, ctx: LoadedContext, opts: { environment?: DatasetSpec["environment"]; dataset?: "all" | "clean"; trigger?: string; primaries?: boolean; userId?: string | null;
  /** planned ids not to run — the apply leaves out items that read a variable the survey no longer has */
  exclude?: Set<string>;
  /** do not store a run made on zero completes (the apply asks for this: an empty run is not a finding) */
  skipEmpty?: boolean } = {}): Promise<{ run: AnalysisRun; stored: StoredRun | null; error?: string }> {
  const spec: DatasetSpec = { environment: opts.environment ?? "LIVE", dataset: opts.dataset ?? "all" };
  const planned = plannedAnalyses(ctx.def as SurveyDefinition, spec, { primaries: opts.primaries ?? false }).filter((p) => !opts.exclude?.has(String(p.definition.options?.planned ?? "")));
  /*
   * Saved refinements of the plan: an analysis the researcher edited keeps
   * its planned id (`options.planned`), so the saved one replaces the
   * engine's. Any saved analysis counts, whichever folder it was moved to —
   * the planned id is the link, not the folder (Data Analytics → Analysis
   * plan keeps that id stable through edits and applies).
   */
  const { data: saved } = await db.from("analytics_analyses").select("id, definition, tags, folder").eq("survey_id", surveyId).is("deleted_at", null);
  const items: PlannedAnalysis[] = planned.map((p) => {
    const wanted = String(p.definition.options?.planned ?? "—");
    const candidates = (saved ?? []).filter((r) => plannedIdOf(r.definition as AnalysisDefinition) === wanted);
    const mine = candidates.find((r) => r.folder === "Planned") ?? candidates[0];
    return mine ? { ...p, definition: { ...(mine.definition as AnalysisDefinition), id: String(mine.id), dataset: spec } } : p;
  });
  if (!items.length) return { run: { computedAt: new Date().toISOString(), trigger: opts.trigger ?? "manual", environment: spec.environment, n: 0, items: [], findings: [], verdicts: [], warnings: [] }, stored: null, error: "Nothing is planned yet — plan the analysis in Intelligent mode (Analysis tab) first." };
  /*
   * ONE DATASET PER WEIGHTING (audit ANALYTICS-07). The run's own dataset is unweighted — the run's n, discoveries
   * and KPIs describe the respondents, not a weighting scheme — and each item that carries a weighting runs on the
   * dataset built for exactly that weighting. It used to be built once from the FIRST item's weighting, so a weighting
   * on any later item was silently ignored and the first item's applied to every other.
   */
  const ds = await buildFor(db, surveyId, ctx, { ...items[0].definition, weighting: null, dataset: spec });
  const weightedSets = new Map<string, Dataset>();
  for (const it of items) {
    if (!it.definition.weighting) continue;
    const key = stableStringify(it.definition.weighting);
    if (!weightedSets.has(key)) weightedSets.set(key, await buildFor(db, surveyId, ctx, { ...it.definition, dataset: spec }));
  }
  const datasetFor = (p: PlannedAnalysis): Dataset | undefined => (p.definition.weighting ? weightedSets.get(stableStringify(p.definition.weighting)) : undefined);
  /*
   * A HIERARCHICAL BAYES ITEM RUNS AS A BACKGROUND JOB (2026-10-22, migration 0066): the plan's run never waits on
   * its chains. A finished job's result is in the result cache under the item's input hash (modelInputKey) — the run
   * reads it from there; otherwise the item is "running as a job" in this run, and the Apply starts the job.
   */
  const precomputed = new Map<PlannedAnalysis, AnalysisResult>();
  for (const it of items) {
    if (it.definition.kind !== "hb") continue;
    try {
      const { key } = await modelInputKey(db, surveyId, ctx, it.definition);
      const hit = await cacheGet<AnalysisResult>(db, surveyId, key);
      if (hit && !hit.payload.error) precomputed.set(it, hit.payload);
    } catch (e) { console.error("[analytics] HB result lookup failed:", e); }
  }
  const run = runPlan(ctx.def as SurveyDefinition, ds, { items, trigger: opts.trigger ?? "manual", ...(weightedSets.size ? { datasetFor } : {}), ...(precomputed.size ? { precomputed: (p: PlannedAnalysis) => precomputed.get(p) } : {}) });
  if (opts.skipEmpty && run.n === 0) return { run, stored: null };
  /* Phase 8: what moved since the previous comparable run — same environment, same dataset kind — is attached to the run before it is stored */
  const prev = await previousRun(db, surveyId, spec, run.computedAt);
  if (prev) run.since = compareRuns({ ...run }, prev);
  /* Phase 4: the corrections, the data advice and the discoveries go in the columns migration 0048 adds — a database without them still keeps the run */
  /* what the run was computed on — environment, statuses, quality rule, n in scope of n total, the items' weightings and filters — goes with it (audit OR-03) */
  const ins = await insertRun(db as unknown as RunInsertDb, surveyId, compactRun(run), spec, { surveyVersion: ctx.version ?? null, userId: opts.userId ?? null, scope: runScopeOf(ds, items) });
  if (!ins.stored) return { run, stored: null, error: ins.error };
  return { run, stored: ins.stored };
}

/**
 * WHEN THE PLAN RUNS BY ITSELF: the fieldwork milestone this survey has
 * reached and not yet run for — or null. The target is the project's
 * supplier total; the field window is the project's own.
 */
export async function dueMilestone(db: SupabaseClient, surveyId: string, def: SurveyDefinition, now = new Date()): Promise<string | null> {
  if (!def.research?.analysisPlan || def.research.analysisPlan.autoRun === false) return null;
  const [{ count }, proj, targets, runs] = await Promise.all([
    db.from("responses").select("id", { count: "exact", head: true }).eq("survey_id", surveyId).is("deleted_at", null).eq("status", "complete").eq("is_test", false),
    db.from("surveys").select("fieldwork_to").eq("id", surveyId).maybeSingle(),
    db.from("sample_sources").select("target_completes").eq("survey_id", surveyId),
    db.from("analytics_runs").select("trigger").eq("survey_id", surveyId).eq("environment", "LIVE"),
  ]);
  const target = (targets.data ?? []).reduce((t, r) => t + (Number((r as { target_completes?: unknown }).target_completes) || 0), 0) || null;
  return nextMilestone((runs.data ?? []).map((r) => String((r as { trigger: string }).trigger)), { completes: count ?? 0, target, fieldEnd: (proj.data?.fieldwork_to as string | null) ?? null, now: now.toISOString() });
}


/* ------------------------------------------------------------ the plan's saved analyses */

/**
 * The saved analyses behind the plan — one per planned item, in the
 * "Planned" folder, tagged with their hypotheses, never created twice
 * (the planned id in `options.planned` is the identity). Used by
 * "Create the planned analyses" and by the findings report, whose charts
 * must point at saved analyses to be drawn.
 */
export async function ensurePlannedAnalyses(db: SupabaseClient, surveyId: string, ctx: LoadedContext, dataset: DatasetSpec, userId: string | null, opts: { primaries?: boolean } = {}) {
  return ensureCore(db, surveyId, ctx, dataset, userId, opts);
}

/* ------------------------------------------------------------ the findings report (research-intelligence Phase 6) */

/**
 * DRAFT THE REPORT from a run: the planned analyses are saved (so every
 * chart points at a result the researcher can open), the project's fieldwork
 * dates and client go on the cover and the methodology, and the report is
 * stored in `analytics_reports` as a live draft to edit, publish and export.
 */
/** the cover and methodology facts a findings report takes from the project: the client and the fieldwork dates */
export async function reportFacts(db: SupabaseClient, surveyId: string, def: SurveyDefinition): Promise<{ client?: string; fieldwork?: { from?: string; to?: string } }> {
  const proj = await db.from("surveys").select("fieldwork_from, fieldwork_to, client_name").eq("id", surveyId).maybeSingle();
  return {
    ...(def.research?.brief?.client ?? proj.data?.client_name ? { client: String(def.research?.brief?.client ?? proj.data?.client_name) } : {}),
    ...(proj.data?.fieldwork_from || proj.data?.fieldwork_to ? { fieldwork: { ...(proj.data?.fieldwork_from ? { from: String(proj.data.fieldwork_from).slice(0, 10) } : {}), ...(proj.data?.fieldwork_to ? { to: String(proj.data.fieldwork_to).slice(0, 10) } : {}) } } : {}),
  };
}

/** Is there already a maintained findings report — the one Apply keeps, or one drafted from a run — so the milestone cron need not make another? (audit P-12) */
export async function hasFindingsReport(db: SupabaseClient, surveyId: string): Promise<boolean> {
  const { data } = await db.from("analytics_reports").select("definition").eq("survey_id", surveyId).eq("kind", "report").is("deleted_at", null);
  return (data ?? []).some((r) => { const k = ((r as { definition?: { origin?: { kind?: string } } }).definition?.origin?.kind); return k === "analysis_plan" || k === "findings_run"; });
}

export async function draftFindingsReport(db: SupabaseClient, surveyId: string, ctx: LoadedContext, run: StoredRun, opts: { userId?: string | null; title?: string } = {}): Promise<{ report: Record<string, unknown> | null; definition: ReportDefinition; error?: string }> {
  // the report's saved analyses read the same dataset the run did (a clean run is not reported on "all")
  const spec: DatasetSpec = { environment: run.environment, dataset: run.dataset?.dataset ?? "all" };
  const ensured = await ensurePlannedAnalyses(db, surveyId, ctx, spec, opts.userId ?? null);
  if (ensured.error && ensured.planned && !ensured.byPlanned.size) return { report: null, definition: null as never, error: `The planned analyses could not be saved, so the report would have no charts: ${ensured.error}` };
  const facts = await reportFacts(db, surveyId, ctx.def as SurveyDefinition);
  const definition = reportFromRun(ctx.def as SurveyDefinition, run as never, {
    analysisIdFor: (planned) => (planned ? ensured.byPlanned.get(planned) : undefined),
    ...(opts.title ? { title: opts.title } : {}),
    ...facts,
  });
  definition.origin = { kind: "findings_run", appliedAt: new Date().toISOString(), runId: (run as { id?: string | null }).id ?? null };
  const { data, error } = await db.from("analytics_reports").insert({ survey_id: surveyId, kind: "report", name: definition.title.slice(0, 160), definition, theme_id: null, mode: "live", created_by: opts.userId ?? null, updated_by: opts.userId ?? null }).select("*").single();
  if (error) return { report: null, definition, error: error.message };
  return { report: data as Record<string, unknown>, definition };
}
