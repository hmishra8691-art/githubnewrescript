import { diffReport, type ReportLike } from "@rescript/analytics";
/* the database client is handed in by the route; this file opens none, so the tests run it over an in-memory one */
type Db = import("@supabase/supabase-js").SupabaseClient;

/**
 * A REPORT'S SAVE HISTORY (R11, migration 0121): written on each save, read to merge two people's edits and to
 * show or restore an earlier save. Everything here degrades to "no history" when 0121 is not applied: a save still
 * saves, and a save on an older copy is refused as it was before.
 */
export const KEEP_REVISIONS = 200;
export const MISSING_0121 = "The save history is not available yet: migration 0121 (analytics_report_revisions) has not been applied.";
export const missing0121 = (m: string) => /analytics_report_revisions/.test(m) && /(does not exist|relation|schema cache)/i.test(m);

/** the definition a client opened: the revision recorded with that row stamp, or null when history does not reach it */
export async function revisionAt(db: Db, reportId: string, stamp: string): Promise<ReportLike | null> {
  if (!stamp || Number.isNaN(Date.parse(stamp))) return null;
  const { data, error } = await db.from("analytics_report_revisions").select("definition").eq("report_id", reportId).eq("row_updated_at", stamp).order("revision", { ascending: false }).limit(1).maybeSingle();
  if (error || !data) return null;
  return (data as { definition: ReportLike }).definition;
}

export interface RevisionInput { surveyId: string; reportId: string; name: string | null; definition: ReportLike; rowUpdatedAt: string; kind: "baseline" | "save" | "merge" | "restore"; summary: string; userId: string | null; restoredFrom?: number | null }
async function insert(db: Db, r: RevisionInput): Promise<number | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: last, error: e1 } = await db.from("analytics_report_revisions").select("revision").eq("report_id", r.reportId).order("revision", { ascending: false }).limit(1).maybeSingle();
    if (e1) return null;
    const revision = ((last as { revision?: number } | null)?.revision ?? 0) + 1;
    const { error } = await db.from("analytics_report_revisions").insert({ survey_id: r.surveyId, report_id: r.reportId, revision, name: r.name?.slice(0, 300) ?? null, definition: r.definition, summary: r.summary.slice(0, 1000), kind: r.kind, restored_from: r.restoredFrom ?? null, row_updated_at: r.rowUpdatedAt, created_by: r.userId });
    if (!error) return revision;
    /* two saves numbered themselves at once: number again, once */
    if (!/duplicate|unique/i.test(error.message)) { if (!missing0121(error.message)) console.error("[rescript:report-history] a revision was not recorded:", error.message); return null; }
  }
  return null;
}

/**
 * Record a save. `before` is the row as it was (its definition and stamp): if history does not hold that state yet
 * it is written first as the baseline, so the next person who saves on it can be merged. Never throws: the report
 * is already saved when this runs, and a missing history row must not turn that into an error.
 */
export async function recordSave(db: Db, a: { surveyId: string; reportId: string; userId: string; before: { name: string | null; definition: ReportLike; updatedAt: string | null }; after: { name: string | null; definition: ReportLike; updatedAt: string }; kind: "save" | "merge" | "restore"; restoredFrom?: number | null }): Promise<{ revision: number | null; summary: string }> {
  const summary = a.kind === "restore" ? `Restored revision ${a.restoredFrom}.` : diffReport(a.before.definition, a.after.definition).summary;
  try {
    if (a.before.updatedAt && !(await revisionAt(db, a.reportId, a.before.updatedAt))) {
      await insert(db, { surveyId: a.surveyId, reportId: a.reportId, name: a.before.name, definition: a.before.definition, rowUpdatedAt: a.before.updatedAt, kind: "baseline", summary: "The report as it was when its history began.", userId: null });
    }
    if (a.kind === "save" && summary === "No change.") return { revision: null, summary };
    const revision = await insert(db, { surveyId: a.surveyId, reportId: a.reportId, name: a.after.name, definition: a.after.definition, rowUpdatedAt: a.after.updatedAt, kind: a.kind, summary, userId: a.userId, restoredFrom: a.restoredFrom });
    if (revision && revision > KEEP_REVISIONS) await db.from("analytics_report_revisions").delete().eq("report_id", a.reportId).lte("revision", revision - KEEP_REVISIONS);
    return { revision, summary };
  } catch (e) {
    console.error("[rescript:report-history] a revision was not recorded:", e);
    return { revision: null, summary };
  }
}
