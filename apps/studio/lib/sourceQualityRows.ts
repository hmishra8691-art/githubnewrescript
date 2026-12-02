import "server-only";
import type { SourceRow, QualityAssessment } from "@rescript/quality";
import type { ProjectContext } from "@/lib/guard";

/**
 * THE ROWS BEHIND GROUPS, SCORECARDS AND RECONCILIATION (Phase 3: F9, F10, F12, F8): every live, finished,
 * not-binned response with its stored assessment and the reviewer's decision, joined to the panel entry it arrived
 * through (panel_entries.session_ref → the source's key and participant id). Read in pages; capped, and the cap is
 * reported, never silent. The assessment is the stored one — nothing is recomputed here.
 */
const CHUNK = 1000, MAX_ROWS = 50_000;
export async function loadSourceRows(gate: ProjectContext): Promise<{ rows: SourceRow[]; truncated: boolean; error?: string }> {
  const db = gate.db, id = gate.surveyId;
  const rows: SourceRow[] = [];
  let truncated = false;
  for (let start = 0; ; start += CHUNK) {
    if (start >= MAX_ROWS) { truncated = true; break; }
    const { data, error } = await db.from("responses")
      .select("session_id, status, started_at, completed_at, quality, review_status, reviewed_at, is_test, challenges:telemetry->challenges")
      .eq("survey_id", id).is("deleted_at", null).eq("is_test", false).neq("status", "in_progress")
      .order("started_at", { ascending: false }).order("id", { ascending: false }).range(start, start + CHUNK - 1);
    if (error) return { rows: [], truncated: false, error: error.message };
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      const ch = Array.isArray(r.challenges) ? (r.challenges as { passed?: unknown }[]).map((c) => ({ passed: c?.passed === true })) : null;
      rows.push({ sessionId: String(r.session_id), source: null, pid: null, status: String(r.status ?? ""), isTest: false, startedAt: (r.started_at as string | null) ?? null, completedAt: (r.completed_at as string | null) ?? null, reviewStatus: (r.review_status as string | null) ?? null, reviewedAt: (r.reviewed_at as string | null) ?? null, assessment: (r.quality as QualityAssessment | null) ?? null, ...(ch ? { challenges: ch } : {}) });
    }
    if ((data ?? []).length < CHUNK) break;
  }
  /* where each came from */
  const bySession = new Map(rows.map((r) => [r.sessionId, r]));
  for (let start = 0; start < MAX_ROWS; start += CHUNK) {
    const { data, error } = await db.from("panel_entries").select("panel_key, pid, session_ref").eq("survey_id", id).eq("is_test", false).not("session_ref", "is", null).order("id", { ascending: true }).range(start, start + CHUNK - 1);
    if (error) break; /* a database without panels (before 0072): every response is a direct one */
    for (const e of (data ?? []) as { panel_key: string; pid: string | null; session_ref: string | null }[]) {
      const r = e.session_ref ? bySession.get(e.session_ref) : undefined;
      if (r) { r.source = e.panel_key; r.pid = e.pid && e.pid.trim() ? e.pid : null; }
    }
    if ((data ?? []).length < CHUNK) break;
  }
  return { rows, truncated };
}
