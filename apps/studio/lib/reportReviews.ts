import "server-only";
import type { ReviewRow } from "@rescript/analytics";
import type { Db } from "@/lib/db";

/** the stored rows of `analytics_report_reviews` (0120), as the portal's review logic reads them */
export const REVIEW_COLUMNS = "id, report_id, report_version, kind, body, block_id, parent_id, author_user_id, author_email, author_name, from_team, resolved_at, created_at";
type Stored = { id: string; report_id: string; report_version: number; kind: ReviewRow["kind"]; body: string; block_id: string | null; parent_id: string | null; author_user_id: string | null; author_email: string | null; author_name: string | null; from_team: boolean; resolved_at: string | null; created_at: string };
export const toReview = (r: Stored): ReviewRow => ({ id: r.id, reportId: r.report_id, version: r.report_version, kind: r.kind, body: r.body, blockId: r.block_id, parentId: r.parent_id, authorId: r.author_user_id, authorEmail: r.author_email, authorName: r.author_name, fromTeam: r.from_team, resolvedAt: r.resolved_at, createdAt: r.created_at });

export const MISSING_0120 = "Comments and approvals are not available yet: migration 0120 (analytics_report_reviews) has not been applied.";
export const missing0120 = (m: string) => /analytics_report_reviews/.test(m) && /(does not exist|relation|schema cache)/i.test(m);

export async function reviewsFor(db: Db, reportIds: string[]): Promise<{ rows: ReviewRow[]; missing: boolean; error: string | null }> {
  if (!reportIds.length) return { rows: [], missing: false, error: null };
  const { data, error } = await db.from("analytics_report_reviews").select(REVIEW_COLUMNS).in("report_id", reportIds).order("created_at", { ascending: true }).limit(2000);
  if (error) return { rows: [], missing: missing0120(error.message), error: error.message };
  return { rows: ((data ?? []) as Stored[]).map(toReview), missing: false, error: null };
}

/** what a viewer sees of a review: no user ids, and an email only as the name of last resort */
export const publicReview = (r: ReviewRow) => ({ id: r.id, version: r.version, kind: r.kind, body: r.body, blockId: r.blockId ?? null, parentId: r.parentId ?? null, who: r.authorName?.trim() || (r.fromTeam ? "Research team" : r.authorEmail) || "A reviewer", fromTeam: r.fromTeam, resolved: !!r.resolvedAt, at: r.createdAt });

/** at most this many reviews by one person on one report in an hour */
export const REVIEWS_PER_HOUR = 30;
