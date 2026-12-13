import { NextRequest, NextResponse } from "next/server";
import { checkReview, reviewState, reviewThread } from "@rescript/analytics";
import { audit, notifyProject } from "@/lib/guard";
import { platformDb } from "@/lib/db";
import { deny, noStore, resolveShare } from "@/lib/shareResolve";
import { MISSING_0120, REVIEWS_PER_HOUR, REVIEW_COLUMNS, missing0120, publicReview, reviewsFor, toReview } from "@/lib/reportReviews";

export const dynamic = "force-dynamic";

/**
 * A CLIENT'S REVIEW OF A SHARED REPORT (R7, migration 0120).
 *
 *   GET   the review state of the version this link shows, and its comments (to a signed-in viewer)
 *   POST  { kind: comment | approve | request_changes, body, blockId?, parentId? }
 *
 * Both pass through the share link's own gate first (`resolveShare`: expiry, revocation, allow-list, password).
 * Writing needs a signed-in viewer, because a review has an author. Approving or asking for changes needs more:
 * a link addressed to named people (`access = users`), which that gate has already matched to this person. A
 * review is recorded against the VERSION the link shows, so an approval is of exactly what was frozen.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
  const res = await resolveShare(req, params.token, req.headers.get("x-share-password"));
  if ("denied" in res) return res.denied;
  const { r, user, db } = res;
  const version = r.version ?? 0;
  if (!user) return NextResponse.json({ signedIn: false, canComment: false, canDecide: false, version, state: null, thread: [] }, { headers: noStore });
  const got = await reviewsFor(db, [r.report_id]);
  if (got.error) return got.missing ? NextResponse.json({ signedIn: true, canComment: false, canDecide: false, version, state: null, thread: [], unavailable: MISSING_0120 }, { headers: noStore }) : deny("The comments could not be loaded.", 500);
  return NextResponse.json({
    signedIn: true, canComment: true, canDecide: r.access === "users", version,
    state: reviewState(got.rows, version),
    thread: reviewThread(got.rows, version).map((t) => ({ ...publicReview(t), mine: t.authorId === user.userId, replies: t.replies.map((x) => ({ ...publicReview(x), mine: x.authorId === user.userId })) })),
  }, { headers: noStore });
}

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
  const body = await req.json().catch(() => null);
  const res = await resolveShare(req, params.token, req.headers.get("x-share-password"));
  if ("denied" in res) return res.denied;
  const { r, user, db } = res;
  if (!user) return deny("Sign in to comment on or approve this report.", 401, { status: "sign_in" });
  if (!r.version) return deny("This report has no published version to review.", 409);
  const checked = checkReview(body, { mayDecide: r.access === "users", fromTeam: false });
  if (!checked.ok) return deny(checked.error, 400);
  if (checked.parentId && !UUID.test(checked.parentId)) return deny("That comment cannot be replied to.", 400);
  const since = new Date(Date.now() - 3_600_000).toISOString();
  const recent = await db.from("analytics_report_reviews").select("id", { count: "exact", head: true }).eq("report_id", r.report_id).eq("author_user_id", user.userId).gte("created_at", since);
  if (recent.error) return deny(missing0120(recent.error.message) ? MISSING_0120 : "The review could not be saved.", missing0120(recent.error.message) ? 503 : 500);
  if ((recent.count ?? 0) >= REVIEWS_PER_HOUR) return deny("That is a lot of comments in an hour. Try again later.", 429);
  if (checked.parentId) {
    const { data: parent } = await db.from("analytics_report_reviews").select("id").eq("id", checked.parentId).eq("report_id", r.report_id).eq("report_version", r.version).maybeSingle();
    if (!parent) return deny("That comment cannot be replied to.", 400);
  }
  const { data: prof } = await platformDb().from("profiles").select("full_name").eq("id", user.userId).maybeSingle();
  const name = ((prof as { full_name?: string } | null)?.full_name ?? "").slice(0, 200) || null;
  const { data, error } = await db.from("analytics_report_reviews").insert({
    survey_id: r.survey_id, report_id: r.report_id, share_id: r.share_id, report_version: r.version, kind: checked.kind, body: checked.body,
    block_id: checked.blockId, parent_id: checked.parentId, author_user_id: user.userId, author_email: user.email ?? null, author_name: name, from_team: false,
  }).select(REVIEW_COLUMNS).single();
  if (error || !data) return deny("The review could not be saved.", 500);
  const detail = { name: r.report_name, version: r.version, kind: checked.kind, reviewer: name ?? user.email };
  void audit({ req, action: "analytics.report_reviewed", userId: user.userId, surveyId: r.survey_id, entity: "analytics", entityId: r.report_id, detail });
  /* the team hears about a decision; a comment is in the thread when they look */
  if (checked.kind !== "comment") void notifyProject({ surveyId: r.survey_id, action: "analytics.report_reviewed", exceptUserId: user.userId, detail });
  const got = await reviewsFor(db, [r.report_id]);
  return NextResponse.json({ review: { ...publicReview(toReview(data as never)), mine: true }, state: reviewState(got.rows, r.version) }, { status: 201, headers: noStore });
}
