import { NextRequest, NextResponse } from "next/server";
import { diffReport, normalizeReportDefinition, type ReportLike } from "@rescript/analytics";
import { platformDb } from "@/lib/db";
import { audit, isFailure, requireProject } from "@/lib/guard";
import { MISSING_0121, missing0121, recordSave } from "@/lib/reportRevisions";

export const dynamic = "force-dynamic";

/**
 * A REPORT'S SAVE HISTORY (R11, migration 0121).
 *
 *   GET  ?report=<id>                 the saves of this report's draft, newest first: what changed, who, when
 *   GET  ?report=<id>&revision=<n>    that revision's definition, and how it differs from the report now
 *   POST { reportId, revision }       bring that revision back. It is saved as a NEW revision (kind restore), so
 *                                     restoring is itself undoable and nothing in the history is rewritten
 *
 * Published versions are a different thing (analytics_report_versions) and are not touched from here.
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "analytics.read");
  if (isFailure(gate)) return gate.response;
  const sp = new URL(req.url).searchParams;
  const reportId = sp.get("report") ?? "";
  if (!UUID.test(reportId)) return json({ error: "Say which report." }, 400);
  const { data: rep } = await gate.db.from("analytics_reports").select("id, name, definition, updated_at").eq("id", reportId).eq("survey_id", params.id).is("deleted_at", null).maybeSingle();
  if (!rep) return json({ error: "Unknown report." }, 404);
  const one = sp.get("revision");
  if (one !== null) {
    const n = Number(one);
    if (!Number.isInteger(n) || n < 1) return json({ error: "Unknown revision." }, 404);
    const { data, error } = await gate.db.from("analytics_report_revisions").select("revision, name, definition, summary, kind, created_at").eq("report_id", reportId).eq("survey_id", params.id).eq("revision", n).maybeSingle();
    if (error) return json({ error: missing0121(error.message) ? MISSING_0121 : "The revision could not be read." }, missing0121(error.message) ? 503 : 500);
    if (!data) return json({ error: "Unknown revision." }, 404);
    const d = data as { revision: number; name: string | null; definition: ReportLike; summary: string; kind: string; created_at: string };
    /* what restoring it would do to the report as it is now */
    return json({ revision: d.revision, name: d.name, kind: d.kind, summary: d.summary, at: d.created_at, definition: d.definition, restoring: diffReport((rep as { definition: ReportLike }).definition, d.definition).summary });
  }
  const { data, error } = await gate.db.from("analytics_report_revisions").select("revision, name, summary, kind, restored_from, row_updated_at, created_by, created_at").eq("report_id", reportId).eq("survey_id", params.id).order("revision", { ascending: false }).limit(200);
  if (error) return missing0121(error.message) ? json({ revisions: [], unavailable: MISSING_0121 }) : json({ error: "The history could not be read." }, 500);
  const rows = (data ?? []) as { revision: number; name: string | null; summary: string; kind: string; restored_from: number | null; row_updated_at: string; created_by: string | null; created_at: string }[];
  const ids = [...new Set(rows.map((r) => r.created_by).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length) { const { data: people } = await platformDb().from("profiles").select("id, full_name").in("id", ids); for (const p of (people ?? []) as { id: string; full_name: string | null }[]) names.set(p.id, p.full_name ?? ""); }
  const current = Date.parse((rep as { updated_at: string }).updated_at);
  return json({ revisions: rows.map((r) => ({ revision: r.revision, kind: r.kind, summary: r.summary, by: r.created_by ? names.get(r.created_by) || "A member" : null, mine: r.created_by === gate.user.userId, at: r.created_at, restoredFrom: r.restored_from, current: Date.parse(r.row_updated_at) === current })) });
}

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "analytics.edit");
  if (isFailure(gate)) return gate.response;
  const body = (await req.json().catch(() => null)) as { reportId?: unknown; revision?: unknown } | null;
  const reportId = typeof body?.reportId === "string" && UUID.test(body.reportId) ? body.reportId : null;
  const n = Number(body?.revision);
  if (!reportId || !Number.isInteger(n) || n < 1) return json({ error: "Say which report and which revision." }, 400);
  const db = gate.db;
  const { data: cur } = await db.from("analytics_reports").select("id, name, definition, updated_at").eq("id", reportId).eq("survey_id", params.id).is("deleted_at", null).maybeSingle();
  if (!cur) return json({ error: "Unknown report." }, 404);
  const { data: rev, error } = await db.from("analytics_report_revisions").select("revision, name, definition").eq("report_id", reportId).eq("survey_id", params.id).eq("revision", n).maybeSingle();
  if (error) return json({ error: missing0121(error.message) ? MISSING_0121 : "The revision could not be read." }, missing0121(error.message) ? 503 : 500);
  if (!rev) return json({ error: "Unknown revision." }, 404);
  const c = cur as { name: string; definition: ReportLike; updated_at: string }, r = rev as { name: string | null; definition: ReportLike };
  const definition = normalizeReportDefinition(r.definition);
  const name = (typeof definition.title === "string" && definition.title) || r.name || c.name;
  /* guarded by the stamp just read: a save that lands in between is not overwritten by the restore */
  const { data: saved, error: e2 } = await db.from("analytics_reports").update({ definition, name, updated_by: gate.user.userId, updated_at: new Date().toISOString() }).eq("id", reportId).eq("survey_id", params.id).eq("updated_at", c.updated_at).select("*").maybeSingle();
  if (e2) return json({ error: "The revision could not be restored." }, 500);
  if (!saved) return json({ error: "Someone saved this report while you were restoring. Open the history again.", code: "stale" }, 409);
  const s = saved as { name: string; definition: ReportLike; updated_at: string };
  const rec = await recordSave(db, { surveyId: params.id, reportId, userId: gate.user.userId, kind: "restore", restoredFrom: n, before: { name: c.name, definition: c.definition, updatedAt: c.updated_at }, after: { name: s.name, definition: s.definition, updatedAt: s.updated_at } });
  void audit({ req, action: "analytics.report_modified", userId: gate.user.userId, sessionId: gate.user.sessionId, surveyId: params.id, customerId: gate.user.customerId, entity: "analytics", entityId: reportId, detail: { name: s.name, restored: n } });
  return json({ item: saved, revision: rec.revision, restored: n });
}
