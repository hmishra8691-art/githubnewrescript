import { NextRequest, NextResponse } from "next/server";
import { auditCategory, auditSeverity, describeEvent } from "@rescript/access";
import { sourceFromDetail } from "@/lib/auditWrite";
import { platformDb } from "@/lib/db";
import { audit, isFailure, requireUser } from "@/lib/guard";
import {
  actionsFor, describeChainCheck, filtersForRecord, logCsv, logFileName, logScopeFor, parseLogQuery,
  LOG_EXPORT_MAX, type LogEvent, type LogQuery, type LogScope,
} from "@/lib/securityLog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * THE WORKSPACE SECURITY LOG (2026-12-13; security plan P1).
 *
 *   GET                         one page of the caller's workspace, newest first
 *     ?view=security|all        the events a security review reads (default), or everything recorded
 *     ?category= ?action= ?actor= ?project= ?from= ?to=     filters (lib/securityLog.ts says what each accepts)
 *     ?before=<row id>          the next page
 *     ?format=csv               the same rows as a file, up to 10,000; the export is itself written to the log
 *     ?verify=1                 checks the workspace's chain of row seals and says what it found
 *     ?workspace=<id>|none      a platform administrator only: another workspace, or the rows that name none
 *
 * WHO. A workspace administrator (`profiles.workspace_admin`, migration 0126) for their own workspace; a platform
 * administrator for any. Everyone else is refused: a project's own activity is on its Activity tab.
 *
 * It needs migration 0126. Without it there is no workspace on most rows, no seal and no workspace administrator,
 * so the answer is a 503 that says so rather than a log that looks complete and is not.
 */

const SELECT = "id, customer_id, user_id, session_id, survey_id, action, entity, entity_id, ip_hash, detail, created_at, chain_seq, row_hash";
const MIGRATION = { error: "The security log needs migration 0126 applied to this database.", code: "migration_required" };
const missingMigration = (message: string) => /workspace_admin|chain_seq|row_hash|rescript_audit_verify|schema cache|does not exist/i.test(message);

type Row = {
  id: number; customer_id: string | null; user_id: string | null; session_id: string | null; survey_id: string | null;
  action: string; entity: string | null; entity_id: string | null; ip_hash: string | null;
  detail: Record<string, unknown> | null; created_at: string; chain_seq: number | null; row_hash: string | null;
};

/** One page of rows for a scope and a query, newest first. */
async function readRows(scope: Extract<LogScope, { ok: true }>, q: LogQuery, limit: number, before: number | null) {
  let sel = platformDb().from("audit_logs").select(SELECT).order("id", { ascending: false }).limit(limit);
  sel = scope.kind === "workspace" ? sel.eq("customer_id", scope.workspaceId) : sel.is("customer_id", null);
  const actions = actionsFor(q);
  if (actions) sel = sel.in("action", actions);
  if (q.actor) sel = sel.eq("user_id", q.actor);
  if (q.project) sel = sel.eq("survey_id", q.project);
  if (q.from) sel = sel.gte("created_at", q.from);
  if (q.to) sel = sel.lte("created_at", q.to);
  if (before) sel = sel.lt("id", before);
  return sel;
}

/** Names for the actors and projects of a set of rows: one lookup each, not one per row. */
async function decorate(rows: Row[]): Promise<LogEvent[]> {
  const db = platformDb();
  const userIds = [...new Set(rows.map((r) => r.user_id).filter(Boolean))] as string[];
  const surveyIds = [...new Set(rows.map((r) => r.survey_id).filter(Boolean))] as string[];
  const people = new Map<string, { name: string | null; code: string | null }>();
  const projects = new Map<string, { code: string | null; title: string | null }>();
  for (let i = 0; i < userIds.length; i += 200) {
    const { data } = await db.from("profiles").select("id, full_name, user_code").in("id", userIds.slice(i, i + 200));
    for (const p of data ?? []) people.set(p.id, { name: p.full_name ?? null, code: p.user_code ?? null });
  }
  for (let i = 0; i < surveyIds.length; i += 200) {
    const { data } = await db.from("surveys").select("id, code, title").in("id", surveyIds.slice(i, i + 200));
    for (const s of data ?? []) projects.set(s.id, { code: s.code ?? null, title: s.title ?? null });
  }
  return rows.map((r) => {
    const who = r.user_id ? people.get(r.user_id) : undefined;
    const proj = r.survey_id ? projects.get(r.survey_id) : undefined;
    return {
      id: r.id, at: r.created_at, action: r.action,
      text: describeEvent({
        id: r.id, action: r.action, entity: r.entity, entityId: r.entity_id, surveyId: r.survey_id, userId: r.user_id,
        actorName: who?.name ?? null, actorUserCode: who?.code ?? null, detail: r.detail, createdAt: r.created_at,
      }),
      category: auditCategory(r.action), severity: auditSeverity(r.action),
      actorName: who?.name ?? null, actorCode: who?.code ?? null, actorId: r.user_id,
      /* a project that has since been deleted keeps its id here and has no name to show */
      projectCode: proj?.code ?? null, projectTitle: proj?.title ?? (r.survey_id ? "(deleted project)" : null), projectId: r.survey_id,
      sessionId: r.session_id, ...sourceFromDetail(r.detail), ipHash: r.ip_hash, seq: r.chain_seq, hash: r.row_hash,
    };
  });
}

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;

  const db = platformDb();
  /* read on its own: `requireUser` must keep working on a database the migration has not reached */
  const flag = await db.from("profiles").select("workspace_admin").eq("id", user.userId).maybeSingle();
  if (flag.error) {
    return NextResponse.json(missingMigration(flag.error.message) ? MIGRATION : { error: flag.error.message }, { status: missingMigration(flag.error.message) ? 503 : 500 });
  }

  const url = new URL(req.url);
  const scope = logScopeFor(
    { customerId: user.customerId, isPlatformAdmin: user.isPlatformAdmin, isWorkspaceAdmin: flag.data?.workspace_admin === true },
    url.searchParams.get("workspace"),
  );
  if (!scope.ok) return NextResponse.json({ error: scope.error, code: scope.code }, { status: scope.status });
  const workspaceId = scope.kind === "workspace" ? scope.workspaceId : null;

  let workspaceName: string | null = null;
  if (workspaceId) {
    const { data: ws } = await db.from("customers").select("name").eq("id", workspaceId).maybeSingle();
    workspaceName = ws?.name ?? null;
  }
  const scopeView = { workspaceId, workspaceName, via: scope.via };

  /* ---- the chain check */
  if (url.searchParams.get("verify") === "1") {
    const { data, error } = await db.rpc("rescript_audit_verify", { p_customer: workspaceId, p_max: 200000 });
    if (error) return NextResponse.json(missingMigration(error.message) ? MIGRATION : { error: error.message }, { status: missingMigration(error.message) ? 503 : 500 });
    const r = (Array.isArray(data) ? data[0] : data) as { checked: number; first_seq: number | null; last_seq: number | null; unsealed: number; broken_at: number | null; reason: string | null } | null;
    const check = {
      checked: Number(r?.checked ?? 0), firstSeq: r?.first_seq ?? null, lastSeq: r?.last_seq ?? null,
      unsealed: Number(r?.unsealed ?? 0), brokenAt: r?.broken_at ?? null, reason: r?.reason ?? null,
    };
    return NextResponse.json({ scope: scopeView, check, ...describeChainCheck(check) }, { headers: { "cache-control": "no-store" } });
  }

  const parsed = parseLogQuery(url.searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const q = parsed.query;

  /* ---- the file */
  if (q.format === "csv") {
    const rows: Row[] = [];
    let before: number | null = q.before;
    while (rows.length < LOG_EXPORT_MAX) {
      const { data, error } = await readRows(scope, q, Math.min(1000, LOG_EXPORT_MAX - rows.length), before);
      if (error) return NextResponse.json(missingMigration(error.message) ? MIGRATION : { error: error.message }, { status: missingMigration(error.message) ? 503 : 500 });
      const page = (data ?? []) as unknown as Row[];
      rows.push(...page);
      if (page.length < 1000) break;
      before = page[page.length - 1].id;
    }
    const truncated = rows.length >= LOG_EXPORT_MAX;
    const events = await decorate(rows);
    /* taking a copy of the log is itself an event in it */
    await audit({ req,
      action: "audit.exported", userId: user.userId, sessionId: user.sessionId, customerId: workspaceId,
      entity: "audit_log", entityId: workspaceId,
      detail: { rows: events.length, truncated, filters: filtersForRecord(q) },
    });
    return new NextResponse(logCsv(events), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${logFileName(new Date())}"`,
        "cache-control": "no-store",
        "x-rescript-rows": String(events.length),
        "x-rescript-truncated": truncated ? "1" : "0",
      },
    });
  }

  /* ---- one page */
  const { data, error } = await readRows(scope, q, q.limit, q.before);
  if (error) return NextResponse.json(missingMigration(error.message) ? MIGRATION : { error: error.message }, { status: missingMigration(error.message) ? 503 : 500 });
  const rows = (data ?? []) as unknown as Row[];
  const events = await decorate(rows);
  return NextResponse.json({
    scope: scopeView,
    query: { ...filtersForRecord(q), limit: q.limit },
    events,
    nextBefore: rows.length === q.limit ? rows[rows.length - 1].id : null,
  }, { headers: { "cache-control": "no-store" } });
}
