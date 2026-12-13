import { computeFrame, investigate, runAnalysis, infographicDashboard, isReportFormat, checkViewerRules, mergeReport, type ReportLike, type ViewerRule } from "@rescript/analytics";
import { recordSave, revisionAt } from "@/lib/reportRevisions";
import { shareView } from "@/lib/shareView";
import { computeReport } from "@/lib/reportCompute";
import { publishReportWith } from "@/lib/reportPublishCore";
import { NextRequest, NextResponse } from "next/server";
import { clientDb, platformDb, surveyDb, type Db } from "@/lib/db";
import { assertNotReadOnly, getMeter, projectContext, projectLookup, recordUsage } from "@/lib/metering";
import type { Environment } from "@rescript/billing";
import type { AuditEvent, Capability } from "@rescript/access";
import { can, capabilitiesOf } from "@rescript/access";
import { buildReproducible, zipReproducible, buildCsv, buildPdf, buildPptx, buildXlsx, checkPdf, ExportUnsupportedError, isEmbeddableImage, renderReport, REPORT_MIME } from "@rescript/analytics/export";
import {
  DEFAULT_THEME, BUILT_IN_REPORT_TEMPLATES, applyTemplate, describeTemplate,
  type AnalysisDefinition, type AnalysisResult, type ChartSpec, type DatasetSpec, type ReportDefinition, type ReportTemplate, type ReportTheme, BUILT_IN_DASHBOARD_TEMPLATES, applyDashboardTemplate, dashboardAsTemplate, describeDashboardTemplate, templateKind, plannedAnalyses, reportAnalysisIds, failedResult, checkSnapshot, normalizeReportDefinition, draftReport, regenerateScene, storyHtml, variableMetadata, parseAskOps, parseUndo, analysisReadiness, type StoryDefinition } from "@rescript/analytics";
import { TextFrame as TextFrameSchema, type SurveyDefinition } from "@rescript/schema";
import { audit, isFailure, requireEditRight, requireProject, type ProjectContext } from "@/lib/guard";
import { builderItems, modelInterpretation, narrateStory, parseBrief } from "@/lib/analyticsBuilder";
import { applyOps, askContext, datasetFrom, propose as proposeAsk, undoRecords } from "@/lib/analyticsAsk";
import { buildFor, resolveSaved, compute, hashPassword, loadDefinition, loadTheme, newToken, variablesPayload, runPlanFor, latestRun, listRuns, runById, dueMilestone, ensurePlannedAnalyses, draftFindingsReport } from "@/lib/analytics";
import { applyPlan, editPlan, planPayload } from "@/lib/analysisPlanService";
import { cataloguePayload } from "@/lib/analyticsCatalogue";
import { overviewPayload } from "@/lib/analyticsOverview";
import { interpretPayload } from "@/lib/analyticsInterpret";
import { selectionReport, type SelectionItem } from "@/lib/analyticsSelection";
import { modelJobsGET, modelJobsPOST } from "@/lib/modelJobs";
import { advancedGET, advancedInterpretationsFor, advancedPOST } from "@/lib/advancedModels";

/**
 * The environment a report is built from.
 *
 * A deck is LIVE only when everything in it is: an analysis over test data,
 * or a mixed report, is test work. Nothing is the same as unknown, and
 * unknown is TEST — the side of this question that cannot overcharge anyone.
 */
function environmentOf(envs: (string | null | undefined)[]): Environment {
  const seen = new Set(envs.filter(Boolean));
  return seen.size === 1 && seen.has("LIVE") ? "LIVE" : "TEST";
}

export const dynamic = "force-dynamic";
export const maxDuration = 300; // 2026-11-07: 5× the old limit — no AI request fails at an arbitrary 60 s

/**
 * THE ANALYTICS API — one router for the module (§32, §33, §38).
 *
 *   GET  variables                    dictionary-derived variable metadata + dataset counts
 *   GET  plan                         THE ANALYSIS PLAN as Data Analytics shows it: items, variables, hypotheses, the latest run and apply, the plan's report and dashboard
 *   PUT  plan                         edit the plan with analysis actions (add / update / remove / reorder), saved to the draft definition
 *   POST plan/apply                   APPLY the plan: saved analyses, run, charts, dashboard, findings report — idempotent
 *   GET  plan/latest · plan/runs      the analysis runs; POST plan/run · plan/report
 *   POST run                          compute an AnalysisDefinition server-side → AnalysisResult
 *   GET  text-frames                  the plan's text frames (open-ended answers as variables by rule) with each one's report on the dataset
 *   POST text-frames/preview          what a frame would give, before saving (saving is PUT plan with set_text_frame)
 *   POST reproduce                    one analysis as a zip to re-run outside the tool (data, codebook, numbers, script); needs responses.export too
 *   POST investigate                  the analysis agent: { question | outcome, dataset } → the steps taken, what each found, the answer; nothing is written
 *   GET  home                         recent analyses / reports / shares for the landing page
 *   GET|POST  analyses|charts|segments|themes|reports|shares
 *   GET|PUT|DELETE  <collection>/<id>
 *   GET  analyses/<id>/versions       definition versions (§17)
 *   POST analyses/<id>/duplicate      a copy of the analysis ("<name> (copy)", version 1)
 *   POST analyses/reorder             { ids: [...] } — the researcher's own order of the rail
 *   POST reports/<id>/publish         freeze a version: definition + theme + computed snapshot (§34, §35)
 *   GET  reports/<id>/versions
 *   GET  reports/<id>/results         live results for every analysis a report references
 *   PATCH shares/<id>                 revoke / change expiry, access, permission (§22)
 *   GET  shares/<id>/access           access history
 *   POST export                       PowerPoint / Excel of a report (published version or live) or one analysis
 *   GET  report-templates             built-in + workspace report shapes (§36)
 *   POST report-templates             save this report's shape as a template
 *   DELETE report-templates/<id>      remove a workspace template
 *   POST reports/<id>/apply-template  lay a template over a report, keeping filled blocks
 *
 * Every branch passes `requireProject` with the analytics capability the action
 * needs; the role → capability table lives in `@rescript/access`, so a viewer
 * that tampers with the UI still gets 403 here. Responses never leave this
 * process: only computed results do.
 */

const COLLECTIONS = {
  analyses: { table: "analytics_analyses", read: "analytics.read", write: "analytics.edit", created: "analytics.analysis_created", modified: "analytics.analysis_modified", deleted: "analytics.analysis_deleted" },
  charts: { table: "analytics_charts", read: "analytics.read", write: "analytics.edit", created: "analytics.chart_created", modified: "analytics.chart_modified", deleted: "analytics.chart_modified" },
  segments: { table: "analytics_segments", read: "analytics.read", write: "analytics.edit", created: null, modified: null, deleted: null },
  themes: { table: "analytics_themes", read: "analytics.read", write: "analytics.edit", created: null, modified: null, deleted: null },
  reports: { table: "analytics_reports", read: "analytics.read", write: "analytics.edit", created: "analytics.report_created", modified: "analytics.report_modified", deleted: "analytics.report_modified" },
  shares: { table: "analytics_shares", read: "analytics.read", write: "analytics.publish", created: "analytics.report_shared", modified: "analytics.report_shared", deleted: "analytics.share_revoked" },
} as const;
type Collection = keyof typeof COLLECTIONS;

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const bad = (msg: string, status = 400) => json({ error: msg }, status);
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function gate(req: NextRequest, surveyId: string, cap: Capability) {
  return requireProject(req, surveyId, cap);
}
/** the survey and workspace a theme may be read from */
const themeScope = (ctx: ProjectContext) => ({ surveyId: ctx.surveyId, customerId: ctx.user.customerId ?? ctx.survey.customer_id ?? null });

function log(ctx: ProjectContext, action: AuditEvent | null, entityId: string | null, detail: Record<string, unknown>) {
  if (!action) return;
  void audit({ action, userId: ctx.user.userId, sessionId: ctx.user.sessionId, surveyId: ctx.surveyId, customerId: ctx.user.customerId, entity: "analytics", entityId, detail });
}

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string; path?: string[] }> }) {
  const params = await paramsPromise;
  const [head, itemId, action] = params.path ?? [];
  /* chunked model runs (HB): lib/modelJobs.ts, migration 0066 */
  if (head === "models") return modelJobsGET(req, params.id, itemId);
  /* the plan's advanced models: live state, reading, re-run — lib/advancedModels.ts (2026-10-22) */
  if (head === "advanced") return advancedGET(req, params.id);
  const surveyId = params.id;
  /* the survey's client database (tenancy); people's names are read from platformDb */
  const db = await surveyDb(surveyId);

  /*
   * WHAT THIS MEMBER MAY DO HERE (the Apply audit, 2026-10-17). The /analytics page asked
   * `can(role, …)` with the bare role from the survey list, so a CUSTOM member — whose
   * capabilities live in the membership's per-module permissions, not the role — was told
   * "no analytics access" even with Data Analytics: Edit, and could never apply. The same
   * membership the routes authorise against (`ctx.grant`) answers here.
   */
  if (head === "access") {
    const ctx = await gate(req, surveyId, "project.read"); if (isFailure(ctx)) return ctx.response;
    return json({ role: ctx.role, capabilities: capabilitiesOf(ctx.grant) });
  }
  if (head === "variables") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    return json(await variablesPayload(db, surveyId, loaded));
  }
  /* THE EXECUTIVE OVERVIEW (Analytics upgrade M2): the run read for a non-statistician, who answered, data quality, the gated summary */
  if (head === "overview" && !itemId) {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const env = req.nextUrl.searchParams.get("environment");
    const dataset: DatasetSpec = { environment: env === "TEST" || env === "ALL" ? env : "LIVE", dataset: req.nextUrl.searchParams.get("dataset") === "clean" ? "clean" : "all" };
    return json(await overviewPayload(db, surveyId, loaded, dataset, ctx.user, { narrative: req.nextUrl.searchParams.get("narrative") === "1" }));
  }
  /* THE ARCHITECT'S EXPLORER (Analytics Architect Mode): every analysis, chart, hypothesis, theme, report and dashboard, with research labels */
  if (head === "catalogue" && !itemId) {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const env = req.nextUrl.searchParams.get("environment");
    const dataset: DatasetSpec = { environment: env === "TEST" || env === "ALL" ? env : "LIVE", dataset: req.nextUrl.searchParams.get("dataset") === "clean" ? "clean" : "all" };
    return json(await cataloguePayload(db, surveyId, loaded, dataset));
  }
  /* OPEN TEXT TO NUMBERS (M9): the plan's text frames, each with its report on this dataset, and the open-ended questions a frame can read */
  if (head === "text-frames" && !itemId) {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const env = req.nextUrl.searchParams.get("environment");
    const dataset: DatasetSpec = { environment: env === "TEST" || env === "ALL" ? env : "LIVE", dataset: req.nextUrl.searchParams.get("dataset") === "clean" ? "clean" : "all" };
    const frames = (loaded.def as SurveyDefinition).research?.analysisPlan?.textFrames ?? [];
    const ds = await buildFor(db, surveyId, loaded, { name: "text frames", kind: "descriptive", dataset, variables: [] });
    return json({ frames, reports: frames.map((f) => computeFrame(ds, f).report), textVariables: ds.variables.filter((v) => v.role === "text" && !v.derived && !v.hidden).map((v) => ({ name: v.name, label: v.label, questionCode: v.questionCode ?? null })), revision: loaded.revision ?? null, n: ds.cases.length });
  }
  /* THE ANALYSIS PLAN in Data Analytics: everything the workspace shows, from stored data */
  if (head === "plan" && !itemId) {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const env = req.nextUrl.searchParams.get("environment");
    const dataset: DatasetSpec = { environment: env === "TEST" || env === "ALL" ? env : "LIVE", dataset: req.nextUrl.searchParams.get("dataset") === "clean" ? "clean" : "all" };
    return json(await planPayload(db, surveyId, loaded, dataset));
  }
  /* the analysis runs (research-intelligence Phase 5): the latest, the list, and what milestone is due */
  if (head === "plan" && itemId === "latest") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const env = req.nextUrl.searchParams.get("environment");
    const run = await latestRun(db, surveyId, env === "TEST" || env === "ALL" || env === "LIVE" ? env : undefined);
    const loaded = await loadDefinition(db, surveyId);
    const due = "error" in loaded ? null : await dueMilestone(db, surveyId, loaded.def as SurveyDefinition);
    return json({ run, due });
  }
  if (head === "plan" && itemId === "runs") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    return json({ runs: await listRuns(db, surveyId) });
  }
  if (head === "home") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const [a, c, r, s] = await Promise.all([
      db.from("analytics_analyses").select("id, name, kind, version, updated_at, updated_by").eq("survey_id", surveyId).is("deleted_at", null).order("updated_at", { ascending: false }).limit(12),
      db.from("analytics_charts").select("id, name, analysis_id, spec, updated_at").eq("survey_id", surveyId).is("deleted_at", null).order("updated_at", { ascending: false }).limit(12),
      db.from("analytics_reports").select("id, name, kind, mode, published_version, updated_at").eq("survey_id", surveyId).is("deleted_at", null).order("updated_at", { ascending: false }).limit(12),
      db.from("analytics_shares").select("id, report_id, access, permission, expires_at, revoked_at, view_count, created_at").eq("survey_id", surveyId).is("revoked_at", null).order("created_at", { ascending: false }).limit(12),
    ]);
    return json({ analyses: a.data ?? [], charts: c.data ?? [], reports: r.data ?? [], shares: s.data ?? [] });
  }
  /*
   * §36 — REPORT TEMPLATES. A separate branch rather than a COLLECTIONS entry
   * because the table is keyed on the CUSTOMER and not on a survey (like
   * `analytics_themes`, and for the same reason: a house report shape belongs
   * to the workspace, not to whichever study it was first drawn in). The
   * generic collection paths all scope by `survey_id`, and bending them would
   * put a survey predicate on the one table that must not have one.
   *
   * The built-ins are returned alongside the workspace's own, so the picker
   * has something in it on the first day — a template feature with an empty
   * library is a template feature nobody uses.
   */
  if (head === "report-templates") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const { data, error } = await db
      .from("analytics_report_templates")
      .select("id, name, description, template, created_at, updated_at")
      .eq("customer_id", ctx.user.customerId ?? "")
      .is("deleted_at", null)
      .order("name", { ascending: true });
    if (error) {
      if (/analytics_report_templates|does not exist|schema cache/i.test(error.message)) {
        return json({ templates: BUILT_IN_REPORT_TEMPLATES, available: false, note: "Saving your own report templates needs migration 0014." });
      }
      return bad(error.message, 500);
    }
    /*
     * §42 — one gallery, two kinds. A stored template written before
     * dashboards had templates carries no `kind`, and every one of those is a
     * report: `templateKind` reads a missing value that way, which is what
     * keeps the existing library working.
     */
    const saved = (data ?? []).map((t) => {
      const stored = (t.template as Record<string, unknown>) ?? {};
      return {
        id: t.id as string,
        name: t.name as string,
        description: (t.description as string) ?? undefined,
        builtIn: false,
        ...stored,
        kind: templateKind(stored as { kind?: string }),
        blocks: (stored as { blocks?: unknown[] }).blocks ?? [],
      };
    });
    return json({ templates: [...BUILT_IN_REPORT_TEMPLATES.map((t) => ({ ...t, kind: "report" as const })), ...BUILT_IN_DASHBOARD_TEMPLATES, ...saved], available: true });
  }

  if (head && head in COLLECTIONS) {
    const coll = COLLECTIONS[head as Collection];
    const ctx = await gate(req, surveyId, coll.read); if (isFailure(ctx)) return ctx.response;
    if (!itemId) {
      let q = db.from(coll.table).select("*").eq("survey_id", surveyId).order(head === "shares" ? "created_at" : "updated_at", { ascending: false });
      if (head !== "shares") q = q.is("deleted_at", null);
      // the Analyses rail: arranged analyses first, in their order; the rest newest first
      if (head === "analyses") q = db.from(coll.table).select("*").eq("survey_id", surveyId).is("deleted_at", null).order("position", { ascending: true, nullsFirst: false }).order("updated_at", { ascending: false });
      if (head === "themes") {
        // themes are shared across the customer (§11): the survey's own plus the workspace's
        q = db.from(coll.table).select("*").is("deleted_at", null).or(`survey_id.eq.${surveyId}${ctx.user.customerId ? `,customer_id.eq.${ctx.user.customerId}` : ""}`).order("updated_at", { ascending: false });
      }
      const kind = req.nextUrl.searchParams.get("kind"); if (kind && (head === "segments" || head === "reports")) q = q.eq("kind", kind);
      const analysisId = req.nextUrl.searchParams.get("analysisId"); if (analysisId && head === "charts") q = q.eq("analysis_id", analysisId);
      const { data, error } = await q; if (error) return bad(error.message, 500);
      /*
       * A share's TOKEN is the link. Listing shares is a read capability so a
       * viewer can see what is out there; the link itself is for whoever may
       * create one — a viewer without export rights could otherwise lift a
       * "download" link and take the deck through it.
       */
      const canLink = head === "shares" ? !isFailure(await gate(req, surveyId, "analytics.publish")) : true;
      return json({ items: (data ?? []).map((row) => head === "shares" ? shareView(row, canLink) : row) });
    }
    if (!isUuid(itemId)) return bad("Unknown item.", 404);
    if (action === "versions" && (head === "analyses" || head === "reports")) {
      const table = head === "analyses" ? "analytics_analysis_versions" : "analytics_report_versions";
      const col = head === "analyses" ? "analysis_id" : "report_id";
      const cols = head === "analyses" ? "id, version, definition, summary, created_by, created_at" : "id, version, note, published_by, published_at, dataset, theme";
      const { data, error } = await db.from(table).select(cols).eq(col, itemId).eq("survey_id", surveyId).order("version", { ascending: false });
      if (error) return bad(error.message, 500);
      return json({ versions: data ?? [] });
    }
    if (action === "results" && head === "reports") {
      const { data: report } = await db.from("analytics_reports").select("*").eq("id", itemId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
      if (!report) return bad("Unknown report.", 404);
      const version = req.nextUrl.searchParams.get("version");
      if (version) {
        const { data: v } = await db.from("analytics_report_versions").select("*").eq("report_id", itemId).eq("version", Number(version)).maybeSingle();
        if (!v) return bad("Unknown version.", 404);
        return json({ mode: "snapshot", version: v.version, definition: v.definition, theme: v.theme, results: v.snapshot, dataset: v.dataset, publishedAt: v.published_at });
      }
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      const results = await computeReport(db, surveyId, loaded, report.definition as ReportDefinition);
      return json({ mode: "live", definition: report.definition, theme: await loadTheme(db, report.theme_id, themeScope(ctx)), results, computedAt: new Date().toISOString() });
    }
    if (action === "access" && head === "shares") {
      /* who opened a link, by email: for the people who manage links, not everyone who can read the project (audit R-10) */
      const g = await gate(req, surveyId, "analytics.publish"); if (isFailure(g)) return g.response;
      const { data, error } = await db.from("analytics_share_access").select("id, viewer_user_id, viewer_email, event, created_at").eq("share_id", itemId).eq("survey_id", surveyId).order("created_at", { ascending: false }).limit(200);
      if (error) return bad(error.message, 500);
      return json({ events: data ?? [] });
    }
    const { data, error } = await db.from(coll.table).select("*").eq("id", itemId).eq("survey_id", surveyId).maybeSingle();
    if (error) return bad(error.message, 500);
    if (!data || (head !== "shares" && data.deleted_at)) return bad("Unknown item.", 404);
    return json({ item: head === "shares" ? shareView(data, !isFailure(await gate(req, surveyId, "analytics.publish"))) : data });
  }
  return bad("Unknown analytics endpoint.", 404);
}


export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string; path?: string[] }> }) {
  const params = await paramsPromise;
  const [head, itemId, action] = params.path ?? [];
  const surveyId = params.id;
  const db = await surveyDb(surveyId);
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  /* chunked model runs (HB): lib/modelJobs.ts, migration 0066 */
  if (head === "models") return modelJobsPOST(req, surveyId, itemId, action, body);
  if (head === "advanced") return advancedPOST(req, surveyId, itemId, body);

  /*
   * APPLY THE ANALYSIS PLAN (Data Analytics → Analysis plan). Validates the
   * plan against the survey, makes or refreshes the saved analyses (one per
   * planned id — never twice), runs them when responses exist, and keeps the
   * charts, the dashboard and the findings report current. `analytics.edit`,
   * like every other write to the analytics tables.
   */
  if (head === "plan" && itemId === "apply") {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const env = body.environment === "TEST" || body.environment === "ALL" ? body.environment : "LIVE";
    const r = await applyPlan(db, surveyId, loaded, { dataset: { environment: env as DatasetSpec["environment"], dataset: body.dataset === "clean" ? "clean" : "all" }, userId: ctx.user.userId, replaceReport: body.replaceReport === true });
    if (!r.ok) return json({ error: r.error, warnings: r.warnings ?? [] }, r.status);
    log(ctx, "analytics.plan_run", r.runId ?? r.applyId ?? null, { applied: true, status: r.summary?.status, n: r.summary?.n, analyses: r.summary?.items.length, created: r.summary?.counts.created, updated: r.summary?.counts.updated, charts: r.summary?.counts.charts, report: r.report?.action, dashboard: r.dashboard?.action });
    return json(r);
  }
  /*
   * AN INFOGRAPHIC FROM THE FINDINGS (IM9). The latest run's findings that hold, as a one-screen dashboard: a
   * pictogram per share ("7 in 10"), a KPI tile per other finding, every tile tied to its analysis so it moves with
   * the data. Saved as a dashboard like any other (analytics.edit); nothing about a finding that does not hold.
   */
  if (head === "infographic") {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const run = await latestRun(db, surveyId);
    if (!run) return bad("No analysis run yet — run the plan first, then ask for the infographic.");
    const title = `${(loaded.def.research?.objective ?? loaded.def.meta.title).slice(0, 80)} — at a glance`;
    const ig = infographicDashboard(run.findings, { title });
    if (!ig.used) return bad("No finding holds in the latest run — an infographic would have nothing true to show yet.");
    const { data, error } = await db.from("analytics_reports").insert({ survey_id: surveyId, kind: "dashboard", name: title.slice(0, 160), definition: ig.dashboard, theme_id: null, mode: "live", created_by: ctx.user.userId, updated_by: ctx.user.userId }).select("id").single();
    if (error || !data) return bad(`The infographic could not be saved: ${error?.message ?? "no row"}`, 500);
    log(ctx, "analytics.report_created", String(data.id), { infographic: true, used: ig.used, skipped: ig.skipped });
    return json({ ok: true, dashboardId: String(data.id), used: ig.used, skipped: ig.skipped }, 201);
  }
  /* run the whole plan now and keep the findings */
  if (head === "plan" && itemId === "run") {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const env = body.environment === "TEST" || body.environment === "ALL" ? body.environment : "LIVE";
    const r = await runPlanFor(db, surveyId, loaded, { environment: env as DatasetSpec["environment"], dataset: body.dataset === "clean" ? "clean" : "all", trigger: typeof body.trigger === "string" && body.trigger.trim() ? body.trigger.trim().slice(0, 40) : "manual", primaries: body.primaries === true, userId: ctx.user.userId });
    if (r.error && !r.stored) return bad(r.error, r.run.items.length ? 500 : 400);
    log(ctx, "analytics.plan_run", r.stored?.id ?? null, { trigger: r.run.trigger, n: r.run.n, analyses: r.run.items.length, findings: r.run.findings.length });
    return json({ run: r.stored, results: Object.fromEntries(r.run.items.map((it) => [it.definition.options?.planned ?? it.definition.name, it.result])) }, 201);
  }
  /* draft the findings report from a run (the latest, or one by id) */
  if (head === "plan" && itemId === "report") {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const run = typeof body.runId === "string" && isUuid(body.runId) ? await runById(db, surveyId, body.runId) : await latestRun(db, surveyId);
    if (!run) return bad("No analysis run to report on yet — run the plan first (Findings tab), or wait for the fieldwork milestone.");
    const r = await draftFindingsReport(db, surveyId, loaded, run, { userId: ctx.user.userId, ...(typeof body.title === "string" && body.title.trim() ? { title: body.title.trim().slice(0, 160) } : {}) });
    if (!r.report) return bad(r.error ?? "The report could not be saved.", 500);
    log(ctx, "analytics.report_created", String(r.report.id), { name: r.report.name, fromRun: run.id, blocks: r.definition.blocks.length });
    return json({ report: r.report }, 201);
  }
  /*
   * THE REPORT BUILDER. `draft` reads the saved analyses and their computed
   * results and returns a proposed report (and story) for REVIEW — nothing is
   * written; the person creates it from the response. `scene` rebuilds one
   * story scene from its analysis as it is now. `story` renders the story of a
   * saved report as one self-contained animated HTML file, optionally narrated.
   */
  if (head === "report-builder") {
    if (itemId === "draft") {
      const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      const brief = parseBrief(body.brief);
      /* hypothesis-wise findings read the survey's own hypotheses, never the request's (2026-10-17) */
      if (brief.sections?.includes("hypotheses")) brief.hypotheses = ((loaded.def as SurveyDefinition).research?.hypotheses ?? []).map((text, i) => ({ label: `H${i + 1}`, text }));
      if (!brief.objective && !brief.keyQuestions.length) return bad("State the objective or at least one key question — the report is built around what you want to learn.");
      const { items, truncated } = await builderItems(db, surveyId, loaded, brief.analysisIds);
      if (!items.length) return bad("This survey has no saved analyses yet. Create the analyses first (the Analysis tab can create them from the analysis plan), then build the report.", 409);
      const model = await modelInterpretation(ctx.user, surveyId, brief, items, { ask: body.interpretation === true, fake: body.fake, db });
      /* the advanced models (HB, latent class, SEM, …) each get their own gated reading in the report (2026-10-22) */
      const advancedInterpretations = await advancedInterpretationsFor(ctx.user, surveyId, brief, items, { ask: body.interpretation === true && model.status !== "no_model", fake: body.fake, db });
      const draft = draftReport(brief, items, variableMetadata(loaded.def as SurveyDefinition).filter((v) => !v.hidden), { story: body.story === true, interpretation: model.interpretation, advancedInterpretations });
      return json({ ...draft, model: { status: model.status, detail: model.detail }, truncated, analysesRead: items.length });
    }
    if (itemId === "scene") {
      const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
      const reportId = typeof body.reportId === "string" ? body.reportId : "";
      const sceneId = typeof body.sceneId === "string" ? body.sceneId : "";
      if (!isUuid(reportId) || !sceneId) return bad("reportId and sceneId are required.");
      const { data: report } = await db.from("analytics_reports").select("definition").eq("id", reportId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
      const story = (report?.definition as ReportDefinition | undefined)?.story;
      if (!story) return bad("This report has no story.", 404);
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      const old = story.scenes.find((s) => s.id === sceneId);
      if (!old) return bad("That scene is no longer in the story.", 404);
      const ids = [...new Set(story.scenes.map((s) => s.analysisId).filter((x): x is string => !!x && isUuid(x)))];
      const { items } = await builderItems(db, surveyId, loaded, ids.length ? ids : undefined);
      const vars = variableMetadata(loaded.def as SurveyDefinition).filter((v) => !v.hidden);
      if (old.source === "model") {
        /* a model-written scene is asked for again, through the same number gate */
        const brief = { objective: story.brief?.objective ?? "", audience: story.audience, tone: story.tone, keyQuestions: story.brief?.keyQuestions ?? [] };
        const m = await modelInterpretation(ctx.user, surveyId, brief, items, { ask: true, fake: body.fake, db });
        const pool = old.title === "Suggested next steps" ? [m.interpretation?.recommendations.join(" ") ?? ""] : (m.interpretation?.implications ?? []);
        const text = pool.find((t) => t && t !== old.text);
        if (!text) return bad(`${m.detail} No different sentence passed the number check, so the scene is unchanged.`, 409);
        return json({ scene: { ...old, text, narration: text } });
      }
      const r = regenerateScene(story, sceneId, items, vars);
      if ("error" in r) return bad(r.error, 409);
      return json({ scene: r.scene });
    }
    if (itemId === "story") {
      const ctx = await gate(req, surveyId, "analytics.export"); if (isFailure(ctx)) return ctx.response;
      /* the same read-only gate every other export passes (audit R-6) */
      const storyBlocked = await assertNotReadOnly(getMeter(), projectLookup(ctx), "export"); if (storyBlocked) return storyBlocked;
      const reportId = typeof body.reportId === "string" ? body.reportId : "";
      if (!isUuid(reportId)) return bad("reportId is required.");
      const { data: report } = await db.from("analytics_reports").select("name, definition").eq("id", reportId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
      const story = (report?.definition as ReportDefinition | undefined)?.story as StoryDefinition | undefined;
      if (!story?.scenes?.length) return bad("This report has no story to export. Build one with the report builder first.", 404);
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      const results = await computeReport(db, surveyId, loaded, { story } as never);
      /* never hand back a story that would play blank: the same check publish and export use */
      const check = checkSnapshot({ story }, results as never);
      if (!check.ok) return json({ error: `The story cannot be exported yet: ${check.problems.join(" ")}`, code: "story_blank", problems: check.problems }, 409);
      const narration = body.narration === true ? await narrateStory(ctx.user, surveyId, story) : null;
      const html = storyHtml(story, { results, audio: narration?.audio });
      const notes = [narration ? narration.message : "Exported without narration.", `${story.scenes.filter((s) => !s.hidden).length} scenes, from the latest computed results.`];
      log(ctx, "analytics.report_modified", reportId, { storyExport: true, narrated: narration?.narrated ?? 0 });
      return new NextResponse(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "content-disposition": `attachment; filename="${String(report?.name ?? "story").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60) || "story"}-story.html"`, "cache-control": "no-store", "x-rescript-export-notes": encodeURIComponent(JSON.stringify(notes)) } });
    }
    return bad("Unknown report-builder endpoint.", 404);
  }
  /*
   * INTELLIGENT MODE FOR ANALYTICS — words → a reviewable proposal → applied item by item.
   *   intelligent/propose  { request, dataset, model? }   read-only; writes nothing
   *   intelligent/apply    { request, dataset, ops }      each op validated again, executed, undo records returned
   *   intelligent/undo     { records }                    reverses what apply recorded, unless changed since
   * Needs analytics.edit throughout; the browser's copy of a proposal is rebuilt field by field and re-validated.
   */
  if (head === "intelligent") {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    const dataset = datasetFrom(body.dataset);
    if (itemId === "propose") {
      const request = typeof body.request === "string" ? body.request.trim().slice(0, 1200) : "";
      if (!request) return bad("Say what you want done, for example: “cross-tabs of satisfaction by age and gender”.");
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      /* what the person has open (Phase 5): only an id that is a uuid is read, and the proposal finds it among this survey's analyses or ignores it */
      const focusId = typeof (body.focus as { analysisId?: unknown } | undefined)?.analysisId === "string" ? (body.focus as { analysisId: string }).analysisId : "";
      return json(await proposeAsk(db, ctx.user, surveyId, loaded, request, dataset, { model: body.model !== false, fake: body.fake, ...(isUuid(focusId) ? { focus: { analysisId: focusId } } : {}) }));
    }
    if (itemId === "apply") {
      const request = typeof body.request === "string" ? body.request.trim().slice(0, 1200) : "";
      const { ops, rejected } = parseAskOps(body.ops);
      if (!ops.length) return bad(rejected[0] ?? "There is nothing to apply.");
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      const applied = await applyOps(db, surveyId, loaded.version ?? null, ctx.user.userId, ops, dataset, request, (needResults) => askContext(db, surveyId, loaded, dataset, { results: needResults }));
      for (const a of applied) if (a.status === "done") log(ctx, a.undo?.kind === "removed_analysis" ? "analytics.analysis_deleted" : a.undo?.kind === "chart_changed" ? "analytics.chart_modified" : "analytics.analysis_created", a.createdId ?? (a.undo && "id" in a.undo ? a.undo.id : null), { name: a.name, intelligent: true, request: request.slice(0, 300) });
      return json({ applied, rejected });
    }
    if (itemId === "undo") {
      const records = parseUndo(body.records);
      if (!records.length) return bad("There is nothing to undo.");
      const undone = await undoRecords(db, surveyId, ctx.user.userId, records);
      log(ctx, "analytics.analysis_modified", null, { intelligent: true, undo: records.length, restored: undone.filter((u) => u.status === "undone").length });
      return json({ undone });
    }
    return bad("Unknown intelligent endpoint.", 404);
  }
  /* THE SELECTION AS A REPORT DEFINITION (M6): what "Save as report" saves — built the same way an export is, saved through the ordinary reports route */
  if (head === "selection" && itemId === "definition") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const items = (Array.isArray(body.selection) ? body.selection as unknown[] : []).filter((x): x is SelectionItem => !!x && typeof x === "object" && typeof (x as SelectionItem).key === "string").slice(0, 200);
    if (!items.length) return bad("The selection is empty.");
    const title = String(body.title ?? "").trim() || `${ctx.survey.title} — selection`;
    const sel = await selectionReport(db, surveyId, loaded, items, { title, subtitle: ctx.survey.title, interpretations: body.interpretations !== false, author: ctx.user.fullName || undefined });
    return json({ definition: sel.report, skipped: sel.skipped, analyses: Object.keys(sel.results).length });
  }
  /* DUAL-LAYER INTERPRETATION (M5): the engine's statistical and plain readings of one result; the model's implications through the gate when asked */
  if (head === "interpret") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const out = await interpretPayload(db, surveyId, loaded, ctx.user, { analysisId: typeof body.analysisId === "string" ? body.analysisId : undefined, definition: body.definition as AnalysisDefinition | undefined, model: body.model === true, fake: body.fake });
    if ("error" in out) return bad(out.error, out.status);
    return json(out);
  }
  /* M9: what a text frame would give on this dataset, before it is saved. Computes; writes nothing. The uncoded answers it returns are respondents' words, so it is for those who can read the analytics */
  if (head === "text-frames" && itemId === "preview") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const spec = body.dataset as DatasetSpec | undefined;
    if (!spec || !["TEST", "LIVE", "ALL"].includes(spec.environment)) return bad("dataset.environment must be TEST, LIVE or ALL.");
    const parsed = TextFrameSchema.safeParse(body.frame);
    if (!parsed.success) return bad(`The frame cannot be read: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "frame"}: ${i.message}`).join("; ")}`, 422);
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const ds = await buildFor(db, surveyId, loaded, { name: "text frame preview", kind: "descriptive", dataset: spec, variables: [] });
    return json({ report: computeFrame(ds, parsed.data).report, n: ds.cases.length });
  }
  /* THE ANALYSIS AGENT (M6): one question followed step by step on the dataset; computes, writes nothing. The analyses it names are saved through the ordinary analyses route */
  if (head === "investigate") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const spec = body.dataset as DatasetSpec | undefined;
    if (!spec || !["TEST", "LIVE", "ALL"].includes(spec.environment)) return bad("dataset.environment must be TEST, LIVE or ALL.");
    const question = typeof body.question === "string" ? body.question.slice(0, 400) : "", outcome = typeof body.outcome === "string" ? body.outcome.slice(0, 80) : "";
    if (!question.trim() && !outcome) return bad("Ask a question, or name the variable to investigate.");
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    try {
      const ds = await buildFor(db, surveyId, loaded, { name: "investigation", kind: "descriptive", dataset: spec, variables: [] });
      const maxSteps = Math.max(2, Math.min(20, Number(body.maxSteps) || 12));
      return json({ investigation: investigate(ds, outcome ? { outcome, question } : { question }, { dataset: spec, maxSteps }) });
    } catch (e) { const ref = Math.random().toString(36).slice(2, 8); console.error(`[analytics] investigate failed (${ref}):`, e); return bad(`The investigation could not be run (ref ${ref}).`, 500); }
  }
  if (head === "run") {
    const ctx = await gate(req, surveyId, "analytics.read"); if (isFailure(ctx)) return ctx.response;
    const def = body.definition as AnalysisDefinition | undefined;
    if (!def || !def.kind || !def.dataset) return bad("A definition with kind and dataset is required.");
    if (!["TEST", "LIVE", "ALL"].includes(def.dataset.environment)) return bad("dataset.environment must be TEST, LIVE or ALL.");
    /* the ONE readiness rule the builder's Run button reads (the Apply audit, 2026-10-17): an incomplete definition is refused with what is missing, never computed into a wall of warnings */
    const ready = analysisReadiness({ ...def, variables: Array.isArray(def.variables) ? def.variables : [] });
    if (!ready.ready) return json({ error: ready.missing.join(" "), code: "incomplete_definition", missing: ready.missing }, 422);
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    try {
      const result = await compute(db, surveyId, loaded, { ...def, name: def.name || def.kind }, { fresh: body.fresh === true });
      return json({ result });
    } catch (e) { const ref = Math.random().toString(36).slice(2, 8); console.error(`[analytics] run failed (${ref}):`, e); return bad(`The analysis could not be computed. Check that its variables exist in this survey and have answers, then try again. (ref ${ref})`, 500); }
  }

  /*
   * THE REPRODUCIBLE EXPORT (M8): one analysis as a folder to re-run outside the tool — the cases it was computed on,
   * the codebook, the analysis and its provenance, the numbers shown, and a script that recomputes them. It carries
   * respondent-level answers (for the variables the analysis uses; no respondent ids), so it needs the right to export
   * responses as well as reports, and is recorded as a response export.
   */
  if (head === "reproduce") {
    const ctx = await gate(req, surveyId, "analytics.export"); if (isFailure(ctx)) return ctx.response;
    if (!can(ctx.grant, "responses.export")) return bad("This export contains respondent-level answers. Your role can download reports but not export responses; ask the project owner for that permission.", 403);
    const blocked = await assertNotReadOnly(getMeter(), projectLookup(ctx), "export");
    if (blocked) return blocked;
    const def = body.definition as AnalysisDefinition | undefined;
    if (!def || !def.kind || !def.dataset || !["TEST", "LIVE", "ALL"].includes(def.dataset.environment)) return bad("A definition with kind and dataset is required.");
    const ready = analysisReadiness({ ...def, variables: Array.isArray(def.variables) ? def.variables : [] });
    if (!ready.ready) return json({ error: ready.missing.join(" "), code: "incomplete_definition", missing: ready.missing }, 422);
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    try {
      /* saved filters and segments resolved, and the survey version stamped, as an ordinary run does (lib/analytics compute) */
      const resolved = await resolveSaved(db, surveyId, { ...def, name: def.name || def.kind });
      const runDef: AnalysisDefinition = { ...resolved, surveyVersion: resolved.surveyVersion ?? loaded.version ?? undefined };
      /* computed here, on the dataset that is written out: the numbers and the rows cannot be from different moments */
      const ds = await buildFor(db, surveyId, loaded, runDef);
      const pkg = buildReproducible(runDef, ds, runAnalysis(runDef, ds), { title: runDef.name });
      const buf = await zipReproducible(pkg);
      const file = `${String(runDef.name).replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60) || "analysis"}_reproduce.zip`;
      void audit({ req, action: "responses.exported", userId: ctx.user.userId, sessionId: ctx.user.sessionId, surveyId: ctx.surveyId, customerId: ctx.user.customerId, entity: "analytics", entityId: typeof body.analysisId === "string" ? body.analysisId : null, detail: { via: "reproducible_export", analysis: runDef.name, kind: runDef.kind, rows: pkg.rows, columns: pkg.columns.filter((c) => c !== "case"), scripted: pkg.scripted, environment: def.dataset.environment } });
      return new NextResponse(new Uint8Array(buf), { status: 200, headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${file}"`, "cache-control": "no-store", "x-rescript-repro": encodeURIComponent(JSON.stringify({ scripted: pkg.scripted, checks: pkg.checks.length, rows: pkg.rows, notes: pkg.notes })) } });
    } catch (e) { const ref = Math.random().toString(36).slice(2, 8); console.error(`[analytics] reproducible export failed (${ref}):`, e); return bad(`The reproducible export could not be built (ref ${ref}).`, 500); }
  }

  if (head === "export") {
    /*
     * A failure while computing or building the file is answered in words
     * (and logged here, without the request's data), not as a bare 500 —
     * "Export failed (500)" told the researcher nothing.
     */
    try {
    const ctx = await gate(req, surveyId, "analytics.export"); if (isFailure(ctx)) return ctx.response;
    if (body.format != null && !isReportFormat(body.format)) return bad(`Unknown export format “${String(body.format)}” — use pptx, docx, xlsx, pdf or csv.`);
    const format = (body.format === "xlsx" || body.format === "pdf" || body.format === "csv" || body.format === "docx" ? body.format : "pptx") as "pptx" | "xlsx" | "pdf" | "csv" | "docx";
    /*
     * METERING: report generation respects READ_ONLY (unless exports are
     * allowed) and is recorded as REPORT_GENERATION — against the environment
     * of the data it reports on, not against "LIVE" because the researcher
     * happened to be signed in. A deck built from pilot data is test work.
     */
    const blocked = await assertNotReadOnly(getMeter(), projectLookup(ctx), "export");
    if (blocked) return blocked;
    /* which environment this deck is built from — filled in by whichever
       branch below resolves the analysis, and TEST until one does */
    let exportEnv: Environment = "TEST";
    const settings = (body.settings as Record<string, unknown>) ?? {};
    const themeId = (body.themeId as string | null) ?? null;
    let report: ReportDefinition & { author?: string; date?: string }; let results: Record<string, AnalysisResult>; let reportId: string | null = null; let analysisId: string | null = null; let reportVersion: number | null = null; let themeSrc: unknown = null; let name = "";
    let skippedNotes: string[] = [];
    if (Array.isArray(body.selection)) {
      /* THE UNIFIED SELECTION (M6): catalogue keys from any mode → one report, computed now */
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      const items = (body.selection as unknown[]).filter((x): x is SelectionItem => !!x && typeof x === "object" && typeof (x as SelectionItem).key === "string").slice(0, 200);
      if (!items.length) return bad("The selection is empty.");
      name = String(body.title ?? "").trim() || `${ctx.survey.title} — selection`;
      const sel = await selectionReport(db, surveyId, loaded, items, { title: name, subtitle: ctx.survey.title, interpretations: body.interpretations !== false, author: ctx.user.fullName || undefined });
      report = sel.report; results = sel.results;
      skippedNotes = sel.skipped.map((x) => `${x.key}: ${x.reason}`);
      const ids = Object.keys(results);
      if (ids.length) { const { data: defs } = await db.from("analytics_analyses").select("definition").in("id", ids); exportEnv = environmentOf((defs ?? []).map((d) => (d.definition as AnalysisDefinition)?.dataset?.environment)); }
    } else if (typeof body.reportId === "string" && isUuid(body.reportId)) {
      const { data: r } = await db.from("analytics_reports").select("*").eq("id", body.reportId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
      if (!r) return bad("Unknown report.", 404);
      reportId = r.id; name = r.name;
      const useVersion = typeof body.version === "number" ? body.version : r.mode === "snapshot" ? r.published_version : null;
      if (useVersion != null) {
        const { data: v } = await db.from("analytics_report_versions").select("*").eq("report_id", r.id).eq("version", useVersion).maybeSingle();
        if (!v) return bad("That report version does not exist.", 404);
        report = v.definition as ReportDefinition; results = v.snapshot as Record<string, AnalysisResult>; reportVersion = v.version; themeSrc = v.theme;
      } else {
        const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
        report = r.definition as ReportDefinition; results = await computeReport(db, surveyId, loaded, report);
      }
      if (!themeId && !themeSrc) themeSrc = await loadTheme(db, r.theme_id, themeScope(ctx));
      const ids = Object.keys(results);
      if (ids.length) {
        const { data: defs } = await db.from("analytics_analyses").select("definition").in("id", ids);
        exportEnv = environmentOf((defs ?? []).map((d) => (d.definition as AnalysisDefinition)?.dataset?.environment));
      }
    } else if (typeof body.analysisId === "string" && isUuid(body.analysisId)) {
      const { data: a } = await db.from("analytics_analyses").select("*").eq("id", body.analysisId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
      if (!a) return bad("Unknown analysis.", 404);
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      analysisId = a.id; name = a.name;
      exportEnv = environmentOf([(a.definition as AnalysisDefinition)?.dataset?.environment]);
      const result = await compute(db, surveyId, loaded, { ...(a.definition as AnalysisDefinition), id: a.id, name: a.name });
      results = { [a.id]: result };
      const chart = (body.chart as ChartSpec | undefined) ?? { type: result.recommendedCharts[0] ?? "bar_vertical", options: {} };
      report = { title: a.name, subtitle: ctx.survey.title, mode: "live", blocks: [{ id: "c", type: "chart", analysisId: a.id, chart }, ...result.tables.map((t, i) => ({ id: `t${i}`, type: "table" as const, analysisId: a.id, tableId: t.id }))] };
    } else if (body.definition && typeof body.definition === "object") {
      // ad-hoc: export an unsaved analysis
      const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
      const def = body.definition as AnalysisDefinition; name = def.name || def.kind;
      exportEnv = environmentOf([def.dataset?.environment]);
      const result = await compute(db, surveyId, loaded, def);
      results = { adhoc: result };
      const chart = (body.chart as ChartSpec | undefined) ?? { type: result.recommendedCharts[0] ?? "bar_vertical", options: {} };
      report = { title: name, subtitle: ctx.survey.title, mode: "live", blocks: [{ id: "c", type: "chart", analysisId: "adhoc", chart }, ...result.tables.map((t, i) => ({ id: `t${i}`, type: "table" as const, analysisId: "adhoc", tableId: t.id }))] };
    } else return bad("reportId, analysisId or definition is required.");
    const theme = themeId ? await loadTheme(db, themeId, themeScope(ctx)) : (themeSrc as ReportTheme | null) ?? DEFAULT_THEME;
    const meta = { survey: ctx.survey.title, generatedBy: ctx.user.fullName || ctx.user.email };
    /*
     * §43 — pictures the client rendered for blocks PowerPoint cannot draw
     * (maps). Every one is checked before it goes near the deck: a PNG or
     * JPEG data URI, within a size cap, and no more than a sensible number of
     * them. An export is a document the customer forwards, not a channel for
     * arbitrary bytes, so anything failing the check is dropped and the slide
     * falls back to the chart it would have drawn anyway.
     */
    const images: Record<string, string> = {};
    const sent = (body.images ?? {}) as Record<string, unknown>;
    for (const [blockId, uri] of Object.entries(sent).slice(0, 40)) {
      if (typeof blockId === "string" && blockId.length <= 64 && isEmbeddableImage(uri)) images[blockId] = uri;
    }
    /*
     * What is about to be exported is checked BEFORE it is built. A deck of
     * empty charts is not an export, it is a file that looks like one: when no
     * analysis in the report has a respondent, or every one failed, say so
     * instead of returning a "successful" download. Blocks whose analysis is
     * missing or failed are named in `x-rescript-export-notes`, so the success
     * message can say what the file does not contain.
     */
    const check = checkSnapshot(report, results);
    check.problems.push(...skippedNotes);
    const withData = reportAnalysisIds(report).filter((id) => results[id] && !results[id].error && (results[id].base?.n ?? 0) > 0);
    if (reportAnalysisIds(report).length && !withData.length && body.allowEmpty !== true) return NextResponse.json({ error: `Nothing to export. ${check.problems.join(" ") || "No analysis in this report has any respondents in its selected data."}`, problems: check.problems }, { status: 409 });
    let buf: Buffer;
    try {
      if (format === "pdf") { buf = await buildPdf({ report: { ...report, author: report.author ?? ctx.user.fullName }, results, theme, meta, settings: settings as never }); const pc = checkPdf(buf); if (!pc.ok) throw new Error(`the built PDF failed its check: ${pc.problems.join("; ")}`); }
      /* R1: Word from the same report model, through the one renderer (chart blocks are their data tables, or the picture the client drew) */
      else if (format === "docx") { buf = (await renderReport("docx", { report: { ...report, author: report.author ?? ctx.user.fullName }, results, theme, meta, images })).bytes; }
      else if (format === "csv") { buf = Buffer.from(buildCsv({ report, results }), "utf8"); if (buf.length < 10) throw new Error("the built CSV is empty"); }
      else {
        buf = format === "pptx" ? await buildPptx({ report: { ...report, author: report.author ?? ctx.user.fullName }, results, theme, settings: settings as never, meta, images }) : await buildXlsx({ report, results, theme, settings: settings as never, meta: { Survey: ctx.survey.title, "Generated by": ctx.user.fullName || ctx.user.email } });
        if (!buf || buf.length < 1500 || buf.subarray(0, 2).toString("latin1") !== "PK") throw new Error("the built file is empty or not a valid Office document");
      }
    } catch (e) {
      /* a known reason (a dashboard with nothing chosen yet) is told as it is */
      if (e instanceof ExportUnsupportedError) return bad(e.message, 422);
      /* the cause goes to the server log with a reference; the person gets a sentence they can act on and the reference to quote */
      const ref = Math.random().toString(36).slice(2, 8);
      console.error(`[analytics] export (${format}) failed (${ref}):`, e);
      log(ctx, "analytics.export_failed", reportId ?? analysisId, { name, format, ref });
      return bad(`The export could not be built. Nothing was downloaded. Try again, or export a single analysis; if it keeps failing quote reference ${ref} to support.`, 500);
    }
    const { error: historyError } = await db.from("analytics_exports").insert({ survey_id: surveyId, report_id: reportId, analysis_id: analysisId, format, settings, report_version: reportVersion, bytes: buf.length, created_by: ctx.user.userId });
    /* the download stands without its history row, but a refused row is logged (before 0108, PDF and CSV rows were refused here silently) */
    if (historyError) console.warn("[rescript:analytics] export history not recorded", JSON.stringify({ surveyId, format, error: historyError.message }));
    void recordUsage(getMeter(), projectContext(ctx, exportEnv), { eventType: "REPORT_GENERATION", quantity: 1, metadata: { format, bytes: buf.length, reportId, analysisId, environment: exportEnv } });
    log(ctx, "analytics.export_generated", reportId ?? analysisId, { name, format, version: reportVersion });
    const filename = `${(name || "analytics").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_") || "analytics"}.${format}`;
    const mime = { pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pdf: "application/pdf", csv: "text/csv; charset=utf-8", docx: REPORT_MIME.docx }[format];
    return new NextResponse(new Uint8Array(buf), { status: 200, headers: { ...(check.problems.length ? { "x-rescript-export-notes": encodeURIComponent(JSON.stringify(check.problems)) } : {}), "content-type": mime, "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" } });
    } catch (e) {
      /* anything that escapes the build above (computing, loading, the database) is answered in a sentence with a reference — the cause goes to the log, never to the screen */
      const ref = Math.random().toString(36).slice(2, 8);
      console.error("[rescript:analytics] export failed", JSON.stringify({ ref, surveyId, reportId: body.reportId ?? null, analysisId: body.analysisId ?? null, format: body.format ?? "pptx", error: (e as Error)?.message ?? String(e), stack: (e as Error)?.stack?.split("\n").slice(0, 6).join(" | ") }));
      return bad(`The export could not be built. Nothing was downloaded. Try again, or export a single analysis; if it keeps failing quote reference ${ref} to support.`, 500);
    }
  }

  /*
   * R3 — VIEWER RULES ON A SHARE LINK (migration 0109): which part of the data each signed-in viewer may see.
   *   POST shares/<id>/viewer-rules { rules: ViewerRule[] | null }   null removes them (everyone sees everything frozen)
   * Checked against the version the link shows, so a rule can only open an answer that was frozen.
   */
  if (head === "shares" && itemId && action === "viewer-rules") {
    const ctx = await gate(req, surveyId, "analytics.publish"); if (isFailure(ctx)) return ctx.response;
    if (!isUuid(itemId)) return bad("Unknown share.", 404);
    const { data: sh } = await db.from("analytics_shares").select("id, report_id, report_version, revoked_at").eq("id", itemId).eq("survey_id", surveyId).maybeSingle();
    if (!sh) return bad("Unknown share.", 404);
    if (sh.revoked_at) return bad("This link has been revoked.", 409);
    let rules: ViewerRule[] | null = null;
    if (body.rules !== null) {
      const { data: rep } = await db.from("analytics_reports").select("published_version").eq("id", sh.report_id).maybeSingle();
      const version = sh.report_version ?? rep?.published_version;
      const { data: v } = version ? await db.from("analytics_report_versions").select("definition").eq("report_id", sh.report_id).eq("version", version).maybeSingle() : { data: null };
      if (!v) return bad("The report this link shows has no published version.", 409);
      const checked = checkViewerRules(body.rules, v.definition as ReportDefinition);
      if (checked.problems.length) return NextResponse.json({ error: `Not saved. ${checked.problems.join(" ")}`, problems: checked.problems }, { status: 400 });
      if (!checked.rules.length) return bad("Give at least one rule, or send rules: null to remove them.");
      rules = checked.rules;
    }
    const { error } = await db.from("analytics_shares").update({ viewer_rules: rules }).eq("id", itemId).eq("survey_id", surveyId);
    if (error) return bad(/viewer_rules/.test(error.message) ? "Viewer rules need migration 0109, which has not been applied to this database." : error.message, /viewer_rules/.test(error.message) ? 503 : 500);
    log(ctx, "analytics.share_viewer_rules", itemId, { rules: rules?.length ?? 0 });
    return json({ ok: true, rules });
  }

  if (head === "reports" && itemId && action === "publish") {
    const ctx = await gate(req, surveyId, "analytics.publish"); if (isFailure(ctx)) return ctx.response;
    if (!isUuid(itemId)) return bad("Unknown report.", 404);
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    /* the publish itself lives in lib/reportPublishCore.ts, shared with a schedule that republishes on refresh */
    const out = await publishReportWith(db, {
      compute: (definition, filters, condition) => computeReport(db, surveyId, loaded, definition, filters, condition ?? null),
      theme: (themeId) => loadTheme(db, themeId, themeScope(ctx)),
      source: { version: loaded.version, revision: loaded.revision },
    }, { surveyId, reportId: itemId, userId: ctx.user.userId, note: typeof body.note === "string" ? body.note : null, force: body.force === true });
    if (!out.ok) return out.problems ? NextResponse.json({ error: out.error, problems: out.problems, canForce: out.canForce }, { status: out.status }) : bad(out.error, out.status);
    log(ctx, "analytics.report_published", itemId, { name: out.name, version: out.version, mode: out.mode, viewerFilters: out.viewerFilters, drillValues: out.drillValues, withheld: out.withheld.length });
    return json({ version: out.version, publishedAt: out.publishedAt, viewerFilters: out.viewerFilters, drillValues: out.drillValues, minBase: out.minBase, withheld: out.withheld });
  }

  /*
   * §36 — save the shape of THIS report as a reusable template, or lay a
   * template over a report.
   *
   *   POST report-templates                   { name, description?, fromReportId? | template? }
   *   POST reports/<id>/apply-template        { templateId }
   */
  if (head === "report-templates" && !itemId) {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    const name = String(body.name ?? "").trim();
    if (!name) return bad("A template needs a name.");
    if (!ctx.user.customerId) return bad("A template belongs to a workspace, and this session has none.", 409);

    let template: ReportTemplate | null = null;
    if (typeof body.fromReportId === "string" && isUuid(body.fromReportId)) {
      const { data: r } = await db.from("analytics_reports").select("definition, theme_id, kind").eq("id", body.fromReportId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
      if (!r) return bad("Unknown report.", 404);
      /*
       * §42 — a dashboard's shape is a different shape. `dashboardAsTemplate`
       * keeps the canvas layout and the scenery and drops the analyses, the
       * same bargain the report branch below makes with its blocks.
       */
      if (r.kind === "dashboard") {
        template = {
          ...dashboardAsTemplate(name, r.definition as never, typeof body.description === "string" ? body.description : undefined),
          themeId: (r.theme_id as string) ?? null,
        } as unknown as ReportTemplate;
      }
      const def = r.definition as ReportDefinition;
      /*
       * The STRUCTURE is saved, not the study: every analysis reference is
       * stripped, and the block's title becomes the placeholder. A template
       * that carried analysis ids would point at another survey's analyses
       * the moment it was reused, which is the one thing a template must
       * never do.
       */
      if (!template) template = {
        name,
        description: typeof body.description === "string" ? body.description : undefined,
        themeId: (r.theme_id as string) ?? null,
        exportDefaults: def.exportDefaults,
        blocks: (def.blocks ?? []).map((b) => {
          if (b.type === "chart" || b.type === "table" || b.type === "kpi") {
            const { analysisId, ...rest } = b as Record<string, unknown>;
            return { ...rest, placeholder: (b as { title?: string }).title ?? b.type } as never;
          }
          if (b.type === "insights" || b.type === "executive_summary") {
            const { analysisIds, ...rest } = b as Record<string, unknown>;
            return { ...rest, placeholder: (b as { title?: string }).title ?? b.type } as never;
          }
          /*
           * §37 — a panel grid's panels are the one other place a real
           * analysis id lives. Stripped the same way, per panel, so saving a
           * tracker snapshot's shape never hands the next survey a pointer
           * into this one's analyses.
           */
          if (b.type === "panel_grid") {
            return { ...b, panels: b.panels.map((pnl) => ({ ...pnl, analysisId: "" })) } as never;
          }
          return b as never;
        }),
      };
    } else if (body.template && typeof body.template === "object") {
      template = { ...(body.template as ReportTemplate), name };
    }
    if (!template) return bad("Say which report to save the shape of, or supply a template.");
    /*
     * §42 — a dashboard's shape is its widgets, its canvas layout and its
     * scenery, not blocks. `dashboardAsTemplate` strips the analyses the same
     * way the report path does: a template is a shape, not a study.
     */
    const savingDashboard = templateKind(template as { kind?: string }) === "dashboard";
    if (savingDashboard) {
      const widgets = (template as unknown as { widgets?: unknown[] }).widgets ?? [];
      if (!widgets.length) return bad("That dashboard has no widgets, so there is no shape to save.");
    } else if (!template.blocks?.length) {
      return bad("That report has no blocks, so there is no shape to save.");
    }

    const { data, error } = await db.from("analytics_report_templates").insert({
      customer_id: ctx.user.customerId,
      name,
      description: template.description ?? null,
      template: savingDashboard
        ? { ...dashboardAsTemplate(name, { widgets: (template as unknown as { widgets?: never[] }).widgets ?? [], hero: (template as unknown as { hero?: never }).hero, bands: (template as unknown as { bands?: never[] }).bands }) }
        : { kind: "report", blocks: template.blocks, themeId: template.themeId ?? null, exportDefaults: template.exportDefaults ?? null },
      source_survey_id: surveyId,
      created_by: ctx.user.userId,
    }).select("id, name").single();

    if (error) {
      if (/analytics_report_templates|does not exist|schema cache/i.test(error.message)) {
        return bad("Saving report templates needs migration 0014.", 503);
      }
      if (/duplicate|unique/i.test(error.message)) {
        return bad(`This workspace already has a report template called “${name}”.`, 409);
      }
      return bad(error.message, 500);
    }
    log(ctx, "analytics.report_created", data.id, { name, template: true, kind: savingDashboard ? "dashboard" : "report", shape: savingDashboard ? describeDashboardTemplate(template as never) : describeTemplate(template) });
    return json({ template: { id: data.id, name: data.name, builtIn: false, kind: savingDashboard ? "dashboard" : "report", blocks: template.blocks ?? [] } }, 201);
  }

  if (head === "reports" && itemId && action === "apply-template") {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    if (!isUuid(itemId)) return bad("Unknown report.", 404);
    const templateId = String(body.templateId ?? "");
    if (!templateId) return bad("templateId is required.");

    let template: (ReportTemplate & { kind?: string; widgets?: unknown[] }) | null =
      BUILT_IN_REPORT_TEMPLATES.find((t) => t.id === templateId)
      ?? (BUILT_IN_DASHBOARD_TEMPLATES.find((t) => t.id === templateId) as never)
      ?? null;
    if (!template) {
      if (!isUuid(templateId)) return bad("Unknown template.", 404);
      const { data: t } = await db.from("analytics_report_templates").select("id, name, description, template").eq("id", templateId).eq("customer_id", ctx.user.customerId ?? "").is("deleted_at", null).maybeSingle();
      if (!t) return bad("Unknown template.", 404);
      template = { id: t.id as string, name: t.name as string, description: (t.description as string) ?? undefined, ...((t.template as object) ?? {}), blocks: ((t.template as { blocks?: never[] })?.blocks ?? []) };
    }

    const { data: r } = await db.from("analytics_reports").select("definition, name, theme_id, kind").eq("id", itemId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
    if (!r) return bad("Unknown report.", 404);

    /*
     * §42 — a report template over a dashboard would replace its widgets with
     * blocks it cannot draw, and the other way round is just as bad. The two
     * shapes share a gallery, so the mismatch is refused here rather than
     * left to produce a definition nothing can render.
     */
    const wantKind = r.kind === "dashboard" ? "dashboard" : "report";
    const gotKind = templateKind(template as { kind?: string });
    if (wantKind !== gotKind) {
      return bad(`That is a ${gotKind} template, and this is a ${wantKind}. Pick a ${wantKind} template.`, 409);
    }

    if (wantKind === "dashboard") {
      const definition = applyDashboardTemplate(template as never, r.definition as never);
      const { error } = await db.from("analytics_reports").update({
        definition,
        ...(definition.themeId ? { theme_id: definition.themeId } : {}),
        updated_by: ctx.user.userId,
      }).eq("id", itemId);
      if (error) return bad(error.message, 500);
      log(ctx, "analytics.report_modified", itemId, { appliedTemplate: template.name, shape: describeDashboardTemplate(template as never) });
      return json({ definition });
    }

    /*
     * Applying a template never discards finished work: `applyTemplate`
     * carries every block that already points at an analysis into the new
     * shape, and appends anything the shape had no room for. Choosing a
     * template at four in the afternoon must not be the action a person
     * cannot undo.
     */
    const definition = applyTemplate(template, r.definition as ReportDefinition);
    const { error } = await db.from("analytics_reports").update({
      definition,
      ...(definition.themeId ? { theme_id: definition.themeId } : {}),
      updated_by: ctx.user.userId,
    }).eq("id", itemId);
    if (error) return bad(error.message, 500);
    log(ctx, "analytics.report_modified", itemId, { name: r.name, appliedTemplate: template.name, blocks: definition.blocks.length });
    return json({ definition, appliedTemplate: template.name });
  }

  if (head === "analyses" && itemId === "reorder") {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    const ids = Array.isArray(body.ids) ? (body.ids as unknown[]).filter((x): x is string => typeof x === "string" && isUuid(x)) : [];
    if (!ids.length) return bad("ids are required.");
    // every id has to be one of this survey's analyses; positions are dense from 0 in the order given
    const { data: mine } = await db.from("analytics_analyses").select("id").eq("survey_id", surveyId).is("deleted_at", null).in("id", ids);
    const ok = new Set((mine ?? []).map((r) => r.id as string));
    let pos = 0;
    for (const id of ids) { if (!ok.has(id)) continue; const { error } = await db.from("analytics_analyses").update({ position: pos++, updated_by: ctx.user.userId }).eq("id", id).eq("survey_id", surveyId); if (error) return bad(error.message, 500); }
    return json({ ok: true, ordered: pos });
  }
  /*
   * THE PLANNED ANALYSES, CREATED. The analysis framework was written in the
   * definition before fieldwork (research.analysisPlan); this turns it into
   * saved analyses through the same bridge the engine's plan is checked with
   * (`plannedAnalyses`). An item already created from the same planned id is
   * not created twice — `options.planned` carries the plan item's id — so the
   * button can be pressed again after the plan grows.
   */
  if (head === "analyses" && itemId === "from-plan" && !action) {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const env = body.environment === "TEST" || body.environment === "ALL" ? body.environment : "LIVE";
    const dataset: DatasetSpec = { environment: env as DatasetSpec["environment"], dataset: body.dataset === "clean" ? "clean" : "all" };
    const ensured = await ensurePlannedAnalyses(db, surveyId, loaded, dataset, ctx.user.userId, { primaries: body.primaries === true });
    if (!ensured.planned) return bad("Nothing is planned yet — plan the analysis in Intelligent mode (Analysis tab) first.");
    if (ensured.error) return bad(ensured.error, 500);
    for (const data of ensured.created) log(ctx, "analytics.analysis_created", String(data.id), { name: data.name, kind: data.kind, fromPlan: String((data.definition as AnalysisDefinition)?.options?.planned ?? "") });
    return json({ created: ensured.created, skipped: ensured.skipped, planned: ensured.planned, blocked: ensured.blocked, duplicates: ensured.duplicates }, 201);
  }
  if (head === "analyses" && itemId && action === "duplicate") {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    if (!isUuid(itemId)) return bad("Unknown item.", 404);
    const { data: src } = await db.from("analytics_analyses").select("*").eq("id", itemId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
    if (!src) return bad("Unknown item.", 404);
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : `${src.name} (copy)`;
    /* a copy is the researcher's own: it must not carry the planned id, or the plan would take it for its analysis */
    const { planned: _p, plannedHash: _h, plannedReads: _r, ...options } = ((src.definition as AnalysisDefinition).options ?? {}) as Record<string, unknown>;
    void _p; void _h; void _r;
    const definition = { ...(src.definition as AnalysisDefinition), name, options };
    const row = { survey_id: surveyId, name, kind: src.kind, definition, version: 1, folder: src.folder ?? null, tags: src.tags ?? [], position: null, created_by: ctx.user.userId, updated_by: ctx.user.userId };
    const { data, error } = await db.from("analytics_analyses").insert(row).select("*").single();
    if (error) return bad(error.message, 500);
    await db.from("analytics_analysis_versions").insert({ analysis_id: data.id, survey_id: surveyId, version: 1, definition, summary: `Duplicated from “${src.name}”`, created_by: ctx.user.userId });
    log(ctx, "analytics.analysis_created", data.id, { name, kind: data.kind, duplicatedFrom: itemId });
    return json({ item: data }, 201);
  }
  if (head && head in COLLECTIONS && !itemId) {
    const coll = COLLECTIONS[head as Collection];
    const ctx = await gate(req, surveyId, coll.write); if (isFailure(ctx)) return ctx.response;
    const now = { created_by: ctx.user.userId, updated_by: ctx.user.userId };
    let row: Record<string, unknown>;
    if (head === "analyses") {
      const def = body.definition as AnalysisDefinition | undefined; const name = String(body.name ?? def?.name ?? "").trim();
      if (!def?.kind || !name) return bad("name and definition are required.");
      row = { survey_id: surveyId, name, kind: def.kind, definition: { ...def, name }, version: 1, folder: body.folder ?? null, tags: Array.isArray(body.tags) ? body.tags : [], ...now };
    } else if (head === "charts") {
      const spec = body.spec as ChartSpec | undefined; const analysisId = body.analysisId as string | undefined;
      if (!spec?.type || !analysisId || !isUuid(analysisId)) return bad("analysisId and spec are required.");
      row = { survey_id: surveyId, analysis_id: analysisId, name: String(body.name ?? spec.name ?? spec.options?.title ?? "Chart"), spec, theme_id: body.themeId ?? null, ...now };
    } else if (head === "segments") {
      if (!body.condition || !body.name) return bad("name and condition are required.");
      row = { survey_id: surveyId, kind: body.kind === "filter" ? "filter" : "segment", name: String(body.name), description: body.description ?? null, color: body.color ?? null, condition: body.condition, ...now };
    } else if (head === "themes") {
      if (!body.theme || !body.name) return bad("name and theme are required.");
      row = { survey_id: body.scope === "survey" ? surveyId : null, customer_id: body.scope === "survey" ? null : ctx.user.customerId, name: String(body.name), theme: { ...(body.theme as object), name: body.name }, is_default: !!body.isDefault, ...now };
    } else if (head === "reports") {
      if (!body.name) return bad("name is required.");
      const kind = body.kind === "dashboard" ? "dashboard" : "report";
      const definition = (body.definition ? normalizeReportDefinition(body.definition as object) : null) ?? (kind === "dashboard" ? { title: body.name, widgets: [], crossFilter: true } : { title: body.name, mode: body.mode === "snapshot" ? "snapshot" : "live", blocks: [{ id: "cover", type: "cover", title: body.name }] });
      row = { survey_id: surveyId, kind, name: String(body.name), definition, theme_id: body.themeId ?? null, mode: body.mode === "snapshot" ? "snapshot" : "live", ...now };
    } else {
      // shares (§18, §21): a report must be PUBLISHED before it can be shared — a link only ever reaches a version
      const reportId = body.reportId as string | undefined;
      if (!reportId || !isUuid(reportId)) return bad("reportId is required.");
      const { data: r } = await db.from("analytics_reports").select("id, name, published_version").eq("id", reportId).eq("survey_id", surveyId).is("deleted_at", null).maybeSingle();
      if (!r) return bad("Unknown report.", 404);
      if (!r.published_version) return bad("Publish the report before sharing it — a share link always points at a published version.", 409);
      const access = body.access === "users" ? "users" : body.access === "private" ? "private" : "link";
      const permission = body.permission === "download" ? "download" : "viewer";
      const emails = Array.isArray(body.emails) ? (body.emails as string[]).map((e) => e.trim().toLowerCase()).filter((e) => /.+@.+\..+/.test(e)) : [];
      let userIds: string[] = Array.isArray(body.userIds) ? (body.userIds as string[]).filter(isUuid) : [];
      if (emails.length) { const { data: profiles } = await platformDb().from("profiles").select("id, email").in("email", emails); userIds = [...new Set([...userIds, ...(profiles ?? []).map((p) => p.id as string)])]; }
      row = { survey_id: surveyId, report_id: reportId, token: newToken(), access, permission, report_version: body.pinVersion ? r.published_version : null, password_hash: typeof body.password === "string" && body.password ? await hashPassword(body.password) : null, expires_at: body.expiresAt ?? null, allowed_user_ids: userIds, allowed_emails: emails, label: body.label ?? null, created_by: ctx.user.userId };
    }
    const { data, error } = await db.from(coll.table).insert(row).select("*").single();
    if (error) return bad(error.message, 500);
    if (head === "analyses") await db.from("analytics_analysis_versions").insert({ analysis_id: data.id, survey_id: surveyId, version: 1, definition: data.definition, summary: "Created", created_by: ctx.user.userId });
    log(ctx, coll.created, data.id, head === "shares" ? { name: (await db.from("analytics_reports").select("name").eq("id", data.report_id).maybeSingle()).data?.name, access: data.access, permission: data.permission, expires: data.expires_at } : { name: data.name, kind: data.kind });
    return json({ item: head === "shares" ? { ...data, password_hash: undefined, has_password: !!data.password_hash } : data }, 201);
  }
  return bad("Unknown analytics endpoint.", 404);
}

/** Decide whether a definition change is a real analysis change (new version) or only cosmetic (§17). */
function analysisChanged(a: AnalysisDefinition, b: AnalysisDefinition): boolean {
  // `options.formatting` is how the table LOOKS (heat, counts, decimals) — not what it computes
  const opts = (d: AnalysisDefinition) => { const { formatting: _f, ...rest } = (d.options ?? {}) as Record<string, unknown>; void _f; return rest; };
  const pick = (d: AnalysisDefinition) => JSON.stringify({ kind: d.kind, dataset: d.dataset, variables: d.variables, rows: d.rows, columns: d.columns, layers: d.layers, measure: d.measure, filter: d.filter, filterIds: d.filterIds, segments: d.segments, weighting: d.weighting, options: opts(d) });
  return pick(a) !== pick(b);
}

export async function PUT(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string; path?: string[] }> }) {
  const params = await paramsPromise;
  const [head, itemId] = params.path ?? [];
  const surveyId = params.id;
  /*
   * EDIT THE ANALYSIS PLAN from Data Analytics. The plan is part of the
   * survey definition, so this is a survey edit: `survey.edit` and the edit
   * lock, exactly as the Studio's autosave requires, and the same
   * revision-guarded write — never the analytics capability alone.
   */
  if (head === "plan" && !itemId) {
    const gateEdit = await requireEditRight(req, surveyId, "survey.edit"); if (isFailure(gateEdit)) return gateEdit.response;
    const db = gateEdit.db;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const loaded = await loadDefinition(db, surveyId); if ("error" in loaded) return bad(loaded.error, loaded.status);
    const r = await editPlan(db, surveyId, loaded, { actions: body.actions, baseRevision: typeof body.baseRevision === "number" ? body.baseRevision : null, userId: gateEdit.user.userId });
    if (!r.ok) return json({ error: r.error, results: r.results ?? [], ...(r.conflict ? { conflict: true, revision: r.revision } : {}) }, r.status);
    void audit({ req, action: "survey.modified", userId: gateEdit.user.userId, sessionId: gateEdit.user.sessionId, surveyId, customerId: gateEdit.user.customerId, detail: { summary: `analysis plan edited in Data Analytics: ${r.results.filter((x) => x.ok).map((x) => x.description).join("; ").slice(0, 400)}`, fromRevision: loaded.revision } });
    return json(r);
  }
  if (!head || !(head in COLLECTIONS) || !itemId || !isUuid(itemId) || head === "shares") return bad("Unknown analytics endpoint.", 404);
  const coll = COLLECTIONS[head as Collection];
  const ctx = await gate(req, surveyId, coll.write); if (isFailure(ctx)) return ctx.response;
  const db = ctx.db;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const { data: cur } = await db.from(coll.table).select("*").eq("id", itemId).is("deleted_at", null).maybeSingle();
  /*
   * THE ITEM HAS TO BELONG TO SOMEBODY, AND THAT SOMEBODY HAS TO BE YOU.
   *
   * The test used to be `cur.survey_id && cur.survey_id !== surveyId`. Every
   * collection table has a NOT NULL `survey_id` except `analytics_themes`
   * (0011), where a WORKSPACE theme is stored with `survey_id: null` — so for
   * exactly those rows the condition short-circuited to false, the row was
   * accepted whatever workspace it belonged to, and the update ran by `id`
   * alone through the service-role client, which RLS does not backstop. The
   * response returns the whole row, so it was a cross-tenant read as well as a
   * write. The sibling DELETE already carries this scope; the PUT did not.
   */
  const ownedByProject = cur?.survey_id === surveyId;
  const ownedByWorkspace = cur != null && cur.survey_id == null
    && !!ctx.user.customerId && cur.customer_id === ctx.user.customerId;
  if (!cur || !(ownedByProject || ownedByWorkspace)) return bad("Unknown item.", 404);
  const patch: Record<string, unknown> = { updated_by: ctx.user.userId };
  /*
   * OPTIMISTIC CONCURRENCY (audit R-8). A client that says which version of the
   * row it was editing (`expectedUpdatedAt`) is refused when someone else has
   * saved since, instead of silently overwriting their work. The check is
   * repeated on the write itself (below), so two saves that both pass this
   * read cannot both win.
   */
  let expected = typeof body.expectedUpdatedAt === "string" ? Date.parse(body.expectedUpdatedAt) : NaN;
  const currentStamp = typeof cur.updated_at === "string" ? (cur.updated_at as string) : null;
  /*
   * TWO PEOPLE IN ONE REPORT (R11). A report saved on an older copy is no longer refused outright: when the save
   * history (0121) still holds the copy this client opened, the two sets of edits are merged block by block
   * (mergeReport). Changes to different blocks both survive. A change to the same block is a CONFLICT, answered
   * 409 with each one named; the client sends the save again with `resolve: "mine" | "theirs"`. Without the
   * history the old refusal below stands. The write is still guarded by the stamp read here.
   */
  let merged: { mine: string; theirs: string; notes: string[]; resolved: string | null } | null = null;
  if (head === "reports" && body.definition && Number.isFinite(expected) && currentStamp && Date.parse(currentStamp) !== expected) {
    const base = await revisionAt(db, itemId, body.expectedUpdatedAt as string);
    if (base) {
      const resolve = body.resolve === "mine" || body.resolve === "theirs" ? body.resolve : null;
      const m = mergeReport(base, normalizeReportDefinition(body.definition) as ReportLike, cur.definition as ReportLike, resolve ?? "mine");
      if (!m.clean && !resolve) return json({ error: `Someone else changed the same part of this report: ${m.conflicts.map((c) => c.what).join(" ")} Choose whose version to keep.`, code: "conflict", conflicts: m.conflicts, mine: m.mine, theirs: m.theirs, currentUpdatedAt: currentStamp }, 409);
      body.definition = m.merged;
      if (typeof (m.merged as { title?: unknown }).title === "string" && (m.merged as { title: string }).title) body.name = (m.merged as { title: string }).title;
      merged = { mine: m.mine, theirs: m.theirs, notes: m.notes, resolved: m.clean ? null : resolve };
      expected = Date.parse(currentStamp);
    }
  }
  if (Number.isFinite(expected) && currentStamp && Date.parse(currentStamp) !== expected) return json({ error: "Someone else saved this since you opened it. Reload it to see their changes before saving yours.", code: "stale", currentUpdatedAt: currentStamp }, 409);
  patch.updated_at = new Date().toISOString();
  let detail: Record<string, unknown> = { name: body.name ?? cur.name };
  if (head === "analyses") {
    if (typeof body.name === "string") patch.name = body.name.trim();
    if (body.folder !== undefined) patch.folder = body.folder;
    if (Array.isArray(body.tags)) patch.tags = body.tags;
    if (body.position === null || typeof body.position === "number") patch.position = body.position;
    if (body.definition) {
      const next = { ...(body.definition as AnalysisDefinition), name: (patch.name as string) ?? cur.name };
      if (analysisChanged(cur.definition as AnalysisDefinition, next)) {
        const version = (cur.version as number) + 1;
        patch.version = version; patch.kind = next.kind;
        const { error: versionError } = await db.from("analytics_analysis_versions").insert({ analysis_id: itemId, survey_id: surveyId, version, definition: next, summary: typeof body.summary === "string" ? body.summary : "Definition changed", created_by: ctx.user.userId });
        if (versionError) return bad(`The change was not saved: its version history entry could not be written (${versionError.message}).`, 500);
        detail = { ...detail, version };
      }
      patch.definition = next;
    }
  } else if (head === "charts") {
    if (typeof body.name === "string") patch.name = body.name;
    if (body.spec) { patch.spec = body.spec; patch.style_version = (cur.style_version as number) + 1; }
    if (body.themeId !== undefined) patch.theme_id = body.themeId;
  } else if (head === "segments") {
    for (const k of ["name", "description", "color", "condition", "kind"]) if (body[k] !== undefined) patch[k] = body[k];
  } else if (head === "themes") {
    if (typeof body.name === "string") patch.name = body.name;
    if (body.theme) patch.theme = { ...(body.theme as object), name: (patch.name as string) ?? cur.name };
    if (body.isDefault !== undefined) patch.is_default = !!body.isDefault;
  } else if (head === "reports") {
    if (typeof body.name === "string") patch.name = body.name;
    if (body.definition) patch.definition = normalizeReportDefinition(body.definition);
    if (body.themeId !== undefined) patch.theme_id = body.themeId;
    if (body.mode === "live" || body.mode === "snapshot") patch.mode = body.mode;
  }
  /* the scope is repeated on the write, not only checked before it: the read
     above and the update below are two statements, and the one that changes
     the row is the one that has to be safe */
  let q = db.from(coll.table).update(patch).eq("id", itemId);
  q = ownedByProject ? q.eq("survey_id", surveyId) : q.eq("customer_id", ctx.user.customerId ?? "");
  if (Number.isFinite(expected) && currentStamp) q = q.eq("updated_at", currentStamp);
  const { data, error } = await q.select("*").maybeSingle();
  if (error) return bad(error.message, 500);
  if (!data) return json({ error: "Someone else saved this while you were saving. Reload it to see their changes before saving yours.", code: "stale" }, 409);
  log(ctx, coll.modified, itemId, merged ? { ...detail, merged: true } : detail);
  /* R11 — the save history: what this save changed, and the copy the next person's edits can be merged from */
  if (head === "reports" && patch.definition && ownedByProject) {
    const rec = await recordSave(db, { surveyId, reportId: itemId, userId: ctx.user.userId, kind: merged ? "merge" : "save", before: { name: (cur.name as string) ?? null, definition: cur.definition as ReportLike, updatedAt: currentStamp }, after: { name: (data.name as string) ?? null, definition: data.definition as ReportLike, updatedAt: data.updated_at as string } });
    return json({ item: data, revision: rec.revision, ...(merged ? { merged } : {}) });
  }
  return json({ item: data });
}

export async function PATCH(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string; path?: string[] }> }) {
  const params = await paramsPromise;
  const [head, itemId] = params.path ?? [];
  const surveyId = params.id;
  if (head !== "shares" || !itemId || !isUuid(itemId)) return bad("Unknown analytics endpoint.", 404);
  const ctx = await gate(req, surveyId, "analytics.publish"); if (isFailure(ctx)) return ctx.response;
  const db = ctx.db;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const { data: cur } = await db.from("analytics_shares").select("*, analytics_reports(name)").eq("id", itemId).eq("survey_id", surveyId).maybeSingle();
  if (!cur) return bad("Unknown share.", 404);
  const patch: Record<string, unknown> = {};
  const name = (cur as { analytics_reports?: { name?: string } }).analytics_reports?.name;
  if (body.revoke === true) {
    patch.revoked_at = new Date().toISOString(); patch.revoked_by = ctx.user.userId;
  } else {
    if (body.access === "users" || body.access === "private" || body.access === "link") patch.access = body.access;
    if (body.permission === "download" || body.permission === "viewer") patch.permission = body.permission;
    if (body.expiresAt !== undefined) patch.expires_at = body.expiresAt;
    if (body.pinVersion !== undefined) patch.report_version = body.pinVersion === null ? null : Number(body.pinVersion);
    if (body.password !== undefined) patch.password_hash = body.password ? await hashPassword(String(body.password)) : null;
    if (Array.isArray(body.emails)) {
      const emails = (body.emails as string[]).map((e) => e.trim().toLowerCase()).filter((e) => /.+@.+\..+/.test(e));
      const { data: profiles } = emails.length ? await platformDb().from("profiles").select("id, email").in("email", emails) : { data: [] };
      patch.allowed_emails = emails; patch.allowed_user_ids = [...new Set([...(Array.isArray(body.userIds) ? (body.userIds as string[]).filter(isUuid) : []), ...(profiles ?? []).map((p) => p.id as string)])];
    }
    if (body.label !== undefined) patch.label = body.label;
    if (body.reshare === true) { patch.revoked_at = null; patch.revoked_by = null; patch.token = newToken(); }
  }
  const { data, error } = await db.from("analytics_shares").update(patch).eq("id", itemId).select("*").single();
  if (error) return bad(error.message, 500);
  log(ctx, body.revoke ? "analytics.share_revoked" : "analytics.report_shared", itemId, { name, access: data.access, permission: data.permission, expires: data.expires_at, reshared: !!body.reshare });
  return json({ item: { ...data, password_hash: undefined, has_password: !!data.password_hash } });
}

export async function DELETE(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string; path?: string[] }> }) {
  const params = await paramsPromise;
  const [head, itemId] = params.path ?? [];
  const surveyId = params.id;

  /*
   * §36 — remove a workspace report template. Soft, like every other
   * analytics delete, and scoped to the workspace rather than the survey: a
   * template is not owned by the study it happened to be saved from, so it
   * cannot be deleted through one either. A built-in is not deletable at all
   * — it is code, not a row.
   */
  if (head === "report-templates" && itemId) {
    const ctx = await gate(req, surveyId, "analytics.edit"); if (isFailure(ctx)) return ctx.response;
    if (!isUuid(itemId)) return bad("A built-in template cannot be removed.", 400);
    /* a workspace's template lives in that workspace's client database */
    const db2 = clientDb(ctx.user.customerId);
    const { error } = await db2.from("analytics_report_templates")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", itemId).eq("customer_id", ctx.user.customerId ?? "");
    if (error) return bad(error.message, 500);
    log(ctx, "analytics.report_modified", itemId, { templateRemoved: true });
    return json({ ok: true });
  }

  if (!head || !(head in COLLECTIONS) || !itemId || !isUuid(itemId)) return bad("Unknown analytics endpoint.", 404);
  const coll = COLLECTIONS[head as Collection];
  const ctx = await gate(req, surveyId, coll.write); if (isFailure(ctx)) return ctx.response;
  const db = ctx.db;
  if (head === "shares") {
    const { data, error } = await db.from("analytics_shares").update({ revoked_at: new Date().toISOString(), revoked_by: ctx.user.userId }).eq("id", itemId).eq("survey_id", surveyId).select("id, report_id").single();
    if (error) return bad(error.message, 500);
    log(ctx, "analytics.share_revoked", itemId, { reportId: data.report_id });
    return json({ ok: true });
  }
  const { data, error } = await db.from(coll.table).update({ deleted_at: new Date().toISOString(), updated_by: ctx.user.userId }).eq("id", itemId).or(`survey_id.eq.${surveyId}${head === "themes" && ctx.user.customerId ? `,customer_id.eq.${ctx.user.customerId}` : ""}`).select("id, name").single();
  if (error) return bad(error.message, 500);
  if (head === "analyses") await db.from("analytics_charts").update({ deleted_at: new Date().toISOString() }).eq("analysis_id", itemId);
  log(ctx, coll.deleted, itemId, { name: data.name, deleted: true });
  return json({ ok: true });
}
