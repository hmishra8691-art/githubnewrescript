import { NextRequest, NextResponse } from "next/server";
import { portalShelf, type PortalShare, type ReportTheme } from "@rescript/analytics";
import { everyDatabase } from "@/lib/db";
import { isFailure, requireUser } from "@/lib/guard";
import { reviewsFor } from "@/lib/reportReviews";

export const dynamic = "force-dynamic";

/**
 * THE CLIENT PORTAL'S SHELF (R7). GET → every report shared BY NAME with the person signed in, across the client
 * databases, with where each stands in review.
 *
 * What is listed is decided by `portalShelf`: a link addressed to this user id or this email, not revoked, not
 * expired, with a published version. The two queries below are only a first cut by the same allow-list; nothing
 * else about a project is read, and no snapshot is read at all (the report opens through its own link and gate).
 */
type ShareRow = { id: string; token: string; survey_id: string; report_id: string; access: PortalShare["access"]; permission: PortalShare["permission"]; allowed_user_ids: string[] | null; allowed_emails: string[] | null; revoked_at: string | null; expires_at: string | null; report_version: number | null };
const COLS = "id, token, survey_id, report_id, access, permission, allowed_user_ids, allowed_emails, revoked_at, expires_at, report_version";

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const email = (user.email ?? "").trim().toLowerCase();
  const shares: PortalShare[] = [];
  const reviews = [];
  let unavailable = false;
  for (const target of everyDatabase()) {
    const db = target.db;
    const [byId, byEmail] = await Promise.all([
      db.from("analytics_shares").select(COLS).eq("access", "users").is("revoked_at", null).contains("allowed_user_ids", [user.userId]).limit(300),
      email ? db.from("analytics_shares").select(COLS).eq("access", "users").is("revoked_at", null).contains("allowed_emails", [email]).limit(300) : Promise.resolve({ data: [], error: null }),
    ]);
    if (byId.error || byEmail.error) return NextResponse.json({ error: "Your reports could not be loaded." }, { status: 500, headers: { "cache-control": "no-store" } });
    const rows = [...new Map([...(byId.data ?? []), ...(byEmail.data ?? [])].map((s) => [(s as ShareRow).id, s as ShareRow])).values()];
    if (!rows.length) continue;
    const reportIds = [...new Set(rows.map((s) => s.report_id))], surveyIds = [...new Set(rows.map((s) => s.survey_id))];
    const [{ data: reps }, { data: vers }, { data: survs }] = await Promise.all([
      db.from("analytics_reports").select("id, name, kind, published_version").in("id", reportIds).is("deleted_at", null),
      db.from("analytics_report_versions").select("report_id, version, theme, published_at").in("report_id", reportIds),
      db.from("surveys").select("id, title").in("id", surveyIds),
    ]);
    const repOf = new Map(((reps ?? []) as { id: string; name: string; kind: "report" | "dashboard"; published_version: number | null }[]).map((x) => [x.id, x]));
    const verOf = new Map(((vers ?? []) as { report_id: string; version: number; theme: ReportTheme | null; published_at: string }[]).map((x) => [`${x.report_id}:${x.version}`, x]));
    const titleOf = new Map(((survs ?? []) as { id: string; title: string | null }[]).map((x) => [x.id, x.title]));
    for (const s of rows) {
      const rep = repOf.get(s.report_id);
      if (!rep) continue;
      const version = s.report_version ?? rep.published_version;
      const v = version ? verOf.get(`${s.report_id}:${version}`) : undefined;
      const logo = v?.theme?.logoUrl;
      shares.push({
        shareId: s.id, token: s.token, surveyId: s.survey_id, reportId: s.report_id, reportName: rep.name, reportKind: rep.kind, access: s.access, permission: s.permission,
        allowedUserIds: s.allowed_user_ids ?? [], allowedEmails: s.allowed_emails ?? [], revokedAt: s.revoked_at, expiresAt: s.expires_at,
        version: v ? version : null, publishedAt: v?.published_at ?? null,
        from: titleOf.get(s.survey_id) || "Reports", projectTitle: titleOf.get(s.survey_id) ?? null,
        /* only an https logo is passed on; anything else is left out rather than loaded on the client's page */
        logoUrl: typeof logo === "string" && /^https:\/\//.test(logo) ? logo : null,
        color: typeof v?.theme?.colors?.primary === "string" && /^#[0-9a-f]{3,8}$/i.test(v.theme.colors.primary) ? v.theme.colors.primary : null,
      });
    }
    const got = await reviewsFor(db, reportIds);
    if (got.missing) unavailable = true; else reviews.push(...got.rows);
  }
  const shelf = portalShelf(shares, { userId: user.userId, email }, reviews);
  return NextResponse.json({
    name: user.fullName, count: shelf.count, waiting: shelf.waiting, reviewsAvailable: !unavailable,
    groups: shelf.groups.map((g) => ({ from: g.from, logoUrl: g.logoUrl, color: g.color, reports: g.entries.map((e) => ({ name: e.share.reportName, kind: e.share.reportKind, href: `/share/${e.share.token}`, version: e.share.version, publishedAt: e.share.publishedAt, canDownload: e.share.permission === "download", status: unavailable ? null : e.state?.status ?? null, sentence: unavailable ? null : e.state?.sentence ?? null, openComments: e.state?.openComments ?? 0 })) })),
  }, { headers: { "cache-control": "no-store" } });
}
