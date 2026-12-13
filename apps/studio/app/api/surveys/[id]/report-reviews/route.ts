import { NextRequest, NextResponse } from "next/server";
import { checkReview, reviewState, reviewThread } from "@rescript/analytics";
import { isFailure, requireProject } from "@/lib/guard";
import { MISSING_0120, REVIEW_COLUMNS, missing0120, publicReview, reviewsFor, toReview } from "@/lib/reportReviews";

export const dynamic = "force-dynamic";

/**
 * THE TEAM'S SIDE OF CLIENT REVIEWS (R7, migration 0120).
 *
 *   GET                                   every published report of this survey with where its current version
 *                                         stands (approved, changes requested, in review, not reviewed) and its thread
 *   POST  { reportId, body, parentId? }   a reply from the team, on the report's current published version
 *   PATCH { id, resolved }                mark a client's comment dealt with, or open again
 *
 * The team can reply and resolve. It cannot approve: the approval is the client's (the table refuses a team row
 * that is not a comment).
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "analytics.read");
  if (isFailure(gate)) return gate.response;
  const { data: reports, error } = await gate.db.from("analytics_reports").select("id, name, kind, published_version").eq("survey_id", params.id).is("deleted_at", null).not("published_version", "is", null).order("updated_at", { ascending: false }).limit(200);
  if (error) return json({ error: "The reports could not be read." }, 500);
  const list = (reports ?? []) as { id: string; name: string; kind: string; published_version: number }[];
  const got = await reviewsFor(gate.db, list.map((r) => r.id));
  if (got.error) return got.missing ? json({ reports: [], unavailable: MISSING_0120 }) : json({ error: "The reviews could not be read." }, 500);
  return json({
    reports: list.map((r) => {
      const rows = got.rows.filter((x) => x.reportId === r.id);
      return { id: r.id, name: r.name, kind: r.kind, version: r.published_version, state: reviewState(rows, r.published_version), thread: reviewThread(rows, r.published_version).map((t) => ({ ...publicReview(t), replies: t.replies.map(publicReview) })) };
    }),
  });
}

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "analytics.edit");
  if (isFailure(gate)) return gate.response;
  const body = (await req.json().catch(() => null)) as { reportId?: unknown; parentId?: unknown } | null;
  const reportId = typeof body?.reportId === "string" && UUID.test(body.reportId) ? body.reportId : null;
  if (!reportId) return json({ error: "Say which report the reply is on." }, 400);
  const checked = checkReview({ ...body, kind: "comment" }, { mayDecide: false, fromTeam: true });
  if (!checked.ok) return json({ error: checked.error }, 400);
  if (checked.parentId && !UUID.test(checked.parentId)) return json({ error: "That comment cannot be replied to." }, 400);
  const { data: rep } = await gate.db.from("analytics_reports").select("id, published_version").eq("id", reportId).eq("survey_id", params.id).is("deleted_at", null).maybeSingle();
  const version = (rep as { published_version?: number | null } | null)?.published_version;
  if (!rep || !version) return json({ error: "That report has no published version to reply on." }, 404);
  if (checked.parentId) {
    const { data: parent } = await gate.db.from("analytics_report_reviews").select("id").eq("id", checked.parentId).eq("report_id", reportId).eq("survey_id", params.id).maybeSingle();
    if (!parent) return json({ error: "That comment cannot be replied to." }, 400);
  }
  const { data, error } = await gate.db.from("analytics_report_reviews").insert({
    survey_id: params.id, report_id: reportId, report_version: version, kind: "comment", body: checked.body, block_id: checked.blockId, parent_id: checked.parentId,
    author_user_id: gate.user.userId, author_email: gate.user.email, author_name: gate.user.fullName?.slice(0, 200) || null, from_team: true,
  }).select(REVIEW_COLUMNS).single();
  if (error || !data) return json({ error: error && missing0120(error.message) ? MISSING_0120 : "The reply could not be saved." }, error && missing0120(error.message) ? 503 : 500);
  return json({ review: publicReview(toReview(data as never)) }, 201);
}

export async function PATCH(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireProject(req, params.id, "analytics.edit");
  if (isFailure(gate)) return gate.response;
  const body = (await req.json().catch(() => null)) as { id?: unknown; resolved?: unknown } | null;
  const id = typeof body?.id === "string" && UUID.test(body.id) ? body.id : null;
  if (!id || typeof body?.resolved !== "boolean") return json({ error: "Say which comment, and whether it is resolved." }, 400);
  const { data, error } = await gate.db.from("analytics_report_reviews").update({ resolved_at: body.resolved ? new Date().toISOString() : null, resolved_by: body.resolved ? gate.user.userId : null }).eq("id", id).eq("survey_id", params.id).eq("kind", "comment").select("id").maybeSingle();
  if (error) return json({ error: missing0120(error.message) ? MISSING_0120 : "The comment could not be updated." }, missing0120(error.message) ? 503 : 500);
  if (!data) return json({ error: "Unknown comment." }, 404);
  return json({ ok: true, id, resolved: body.resolved });
}
