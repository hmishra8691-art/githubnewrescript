import { NextRequest, NextResponse } from "next/server";
import { coordinatedGroups, reconciliationFile, supplierScorecards } from "@rescript/quality";
import { can } from "@rescript/access";
import { audit, isFailure, requireProject } from "@/lib/guard";
import { loadSourceRows } from "@/lib/sourceQualityRows";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * A SURVEY'S RESPONSES BY SOURCE (Level 5 roadmap F9, F10, F12).
 *
 *   GET                  the coordinated groups (F9) and a scorecard per source (F10), from the stored assessments
 *   GET ?file=<source>   that source's reconciliation file (F12): the completes a reviewer rejected, each with its
 *                        reasons, and those held for review listed apart — CSV. Needs responses.export, and is
 *                        recorded in the activity log, because it leaves the platform.
 *
 * Read-only. Nothing is recomputed: a survey whose responses were never assessed has no groups and empty scorecards.
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "responses.read");
  if (isFailure(gate)) return gate.response;
  const file = new URL(req.url).searchParams.get("file");
  if (file !== null && !can(gate.grant, "responses.export")) return json({ error: "Your role can read responses but not export them; the reconciliation file is an export." }, 403);
  const loaded = await loadSourceRows(gate);
  if (loaded.error) return json({ error: loaded.error }, 500);
  if (file !== null) {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(file) || !loaded.rows.some((r) => r.source === file)) return json({ error: "No responses arrived through that source." }, 404);
    const rec = reconciliationFile(loaded.rows, file, { surveyCode: gate.survey.code || params.id, generatedAt: new Date().toISOString() });
    void audit({ req, action: "survey.exported", userId: gate.user.userId, sessionId: gate.user.sessionId, surveyId: params.id, customerId: gate.user.customerId, entity: "responses", entityId: params.id, detail: { format: "csv", kind: "reconciliation", source: file, rejected: rec.rejected, held: rec.held } });
    return new NextResponse(rec.csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${rec.fileName}"`, "cache-control": "no-store", "x-rejected": String(rec.rejected), "x-held": String(rec.held) } });
  }
  const groups = coordinatedGroups(loaded.rows);
  return json({ groups, scorecards: supplierScorecards(loaded.rows, groups), responses: loaded.rows.length, assessed: loaded.rows.filter((r) => r.assessment).length, truncated: loaded.truncated });
}
