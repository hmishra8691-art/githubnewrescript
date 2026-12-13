import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { clientDb, everyDatabase, platformDb, type Db } from "@/lib/db";
import { minBasesFor, protectSnapshot, restrictToRule, ruleForViewer, type AnalysisResult, type DrillVariants, type ReportDefinition, type ReportTheme, type ViewerRule } from "@rescript/analytics";
import { audit, isFailure, requireUser } from "@/lib/guard";
import { shareEventIsAudited } from "@/lib/auditWrite";
import { verifyPassword, hashPassword } from "@/lib/analytics";
import { needsRehash, tooManyGuesses, SHARE_GUESS_WINDOW_MS } from "@/lib/sharePassword";

/**
 * THE SHARE LINK'S GATE, IN ONE PLACE (moved out of the share route on 2026-12-02 so the routes beside it — ask,
 * reviews — pass through the same door and not a copy of it).
 *
 *   resolveShare    token → the published snapshot, after expiry, revocation, the allow-list and the password
 *   permittedView   what THIS viewer may receive of it: minimum-base protection, then the link's viewer rules
 *
 * Nothing here reaches responses or a live definition; see the share route's header.
 */
export type Resolved = {
  share_id: string; survey_id: string; report_id: string; report_name: string | null; permission: "viewer" | "download"; access: "private" | "users" | "link";
  requires_password: boolean; allowed_user_ids: string[]; allowed_emails: string[];
  version: number | null; definition: ReportDefinition | null; theme: ReportTheme | null; snapshot: Record<string, AnalysisResult> | null; dataset: Record<string, unknown> | null; published_at: string | null; status: string;
};

export const noStore = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };
export const deny = (message: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error: message, ...extra }, { status, headers: noStore });

/*
 * R3 — the share's viewer rules (migration 0109), or null when it has none or the column does not exist yet. A
 * malformed list is treated as "no one is opened anything" rather than as no rules: failing open would show every
 * segment to everyone.
 */
export async function viewerRulesOf(db: Db, shareId: string): Promise<ViewerRule[] | null> {
  const { data, error } = await db.from("analytics_shares").select("viewer_rules").eq("id", shareId).maybeSingle();
  if (error) return null;
  const raw = (data as { viewer_rules?: unknown } | null)?.viewer_rules;
  if (raw == null) return null;
  return Array.isArray(raw) ? (raw as ViewerRule[]) : [];
}

export async function resolveShare(req: NextRequest, token: string, password: string | null) {
  if (!token || token.length < 16 || token.length > 128) return { denied: deny("This link is not valid.", 404) };
  /* tenancy: a share link names no client, so each client database is asked for the token (the primary alone today) */
  let db: Db = clientDb(null);
  let r: Resolved | undefined;
  for (const target of everyDatabase()) {
    const { data, error } = await target.db.rpc("rescript_resolve_share", { p_token: token });
    if (error) return { denied: deny("The shared report could not be loaded.", 500) };
    const hit = (data as Resolved[] | null)?.[0];
    if (hit && hit.status !== "missing") { r = hit; db = target.db; break; }
    r ??= hit;
  }
  if (!r) return { denied: deny("This link is not valid.", 404) };
  const record = async (event: "view" | "download_pptx" | "download_xlsx" | "denied", user: { userId: string; email: string } | null) => {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "";
    const ipHash = ip ? createHash("sha256").update(ip).digest("hex").slice(0, 32) : null;
    await db.rpc("rescript_record_share_access", { p_share: r.share_id, p_event: event, p_user: user?.userId ?? null, p_email: user?.email ?? null, p_ip_hash: ipHash, p_agent: req.headers.get("user-agent") ?? "" });
    /*
     * The security log (2026-12-13): a link being opened, or refused, was counted on the share and absent from the
     * audit trail (`analytics.share_accessed` was in the vocabulary and written by nothing). It gets the first such
     * event from a viewer in 24 hours, not one per refresh. A viewer is the signed-in account, else the address
     * hash; a visitor with neither is recorded each time. Downloads are audited where they happen.
     */
    if (event !== "view" && event !== "denied") return;
    try {
      let sameViewer: number | null = null;
      if (user || ipHash) {
        const since = new Date(Date.now() - 24 * 3600_000).toISOString();
        let q = db.from("analytics_share_access").select("id", { count: "exact", head: true }).eq("share_id", r.share_id).eq("event", event).gte("created_at", since);
        q = user ? q.eq("viewer_user_id", user.userId) : q.eq("ip_hash", ipHash as string);
        const { count, error } = await q;
        sameViewer = error ? null : count ?? 0;
      }
      if (!shareEventIsAudited(sameViewer)) return;
      await audit({
        action: "analytics.share_accessed", userId: user?.userId ?? null, surveyId: r.survey_id,
        entity: "analytics", entityId: r.share_id, req,
        detail: { name: r.report_name, access: r.access, ...(user ? { viewer: user.email } : {}), ...(event === "denied" ? { denied: true } : {}) },
      });
    } catch (e) {
      console.error("[rescript:audit] share access not recorded", { error: (e as Error).message });
    }
  };
  if (r.status === "revoked") return { denied: deny("This shared report has been revoked by its owner.", 410, { status: "revoked" }) };
  if (r.status === "expired") return { denied: deny("This shared link has expired.", 410, { status: "expired" }) };
  if (r.status === "missing" || r.status === "unpublished") return { denied: deny("This report is not available.", 404, { status: r.status }) };
  // specific users: a signed-in platform user on the list
  let user: { userId: string; email: string } | null = null;
  /* "private" is what the sharing panel calls "Project members": a signed-in member of this survey's project can open it, nobody else (audit R-3 — it used to answer 403 to everyone, owners included) */
  if (r.access === "private") {
    const u = await requireUser(req);
    if (isFailure(u)) return { denied: deny("Sign in to view this report.", 401, { status: "sign_in", reportName: r.report_name }) };
    user = { userId: u.userId, email: u.email };
    const { data: role } = await platformDb().rpc("rescript_project_role", { p_user: u.userId, p_survey: r.survey_id });
    if (!role) { await record("denied", user); return { denied: deny("This report is shared with the project's members only.", 403, { status: "private", reportName: r.report_name }) }; }
  } else if (r.access === "users") {
    const u = await requireUser(req);
    if (isFailure(u)) { return { denied: deny("Sign in to view this report.", 401, { status: "sign_in", reportName: r.report_name }) }; }
    user = { userId: u.userId, email: u.email };
    const ok = r.allowed_user_ids.includes(u.userId) || r.allowed_emails.includes((u.email ?? "").toLowerCase());
    if (!ok) { await record("denied", user); return { denied: deny("This report has not been shared with your account.", 403, { status: "not_shared", reportName: r.report_name }) }; }
  } else {
    const u = await requireUser(req).catch(() => null);
    if (u && !isFailure(u)) user = { userId: u.userId, email: u.email };
  }
  if (r.requires_password) {
    /* a password may be guessed only so many times: wrong attempts are already recorded on the share, so count them (audit R-4) */
    if (password) {
      const since = new Date(Date.now() - SHARE_GUESS_WINDOW_MS).toISOString();
      const { count } = await db.from("analytics_share_access").select("id", { count: "exact", head: true }).eq("share_id", r.share_id).eq("event", "denied").gte("created_at", since);
      if (tooManyGuesses(count ?? 0)) return { denied: deny("Too many incorrect passwords. Try again in a few minutes.", 429, { status: "throttled", reportName: r.report_name }) };
    }
    const { data: sh } = await db.from("analytics_shares").select("password_hash").eq("id", r.share_id).single();
    if (!password || !sh?.password_hash || !(await verifyPassword(password, sh.password_hash))) {
      if (password) await record("denied", user);
      return { denied: deny(password ? "That password is not correct." : "This report is password protected.", 401, { status: "password", reportName: r.report_name }) };
    }
    if (needsRehash(sh.password_hash)) await db.from("analytics_shares").update({ password_hash: await hashPassword(password) }).eq("id", r.share_id);
  }
  return { r, record, user, db };
}


export type ResolvedShare = Exclude<Awaited<ReturnType<typeof resolveShare>>, { denied: NextResponse }>;

/** what this viewer may receive: the frozen answers, protected and restricted, or the refusal to send */
export async function permittedView(res: ResolvedShare, token: string): Promise<{ denied: NextResponse } | { results: Record<string, AnalysisResult> | null; variants: { filters: { id: string; name: string }[]; results: Record<string, Record<string, AnalysisResult>> } | null; drill: DrillVariants | null; scopeLabel: string | null }> {
  const { r, record, user, db } = res;
  /*
   * §36 — the frozen viewer-filter results, if this version has any.
   *
   * Read through `rescript_resolve_share_variants`, which is keyed on the
   * TOKEN rather than on a report or a version — so this route still cannot
   * name a version it was not issued against, and a revoked or expired share
   * gets nothing, exactly as with `rescript_resolve_share`. The reason it is
   * a second function and not a wider first one is that widening the first
   * would mean dropping a function every live share link depends on.
   *
   * A database without migration 0014 answers with an error, which is simply
   * "no variants" — a shared report without filter buttons, not a broken one.
   */
  let variants: { filters: { id: string; name: string }[]; results: Record<string, Record<string, AnalysisResult>> } | null = null;
  let drill: DrillVariants | null = null;
  /* R2 — every frozen answer is protected again on the way out, so a version published before the minimum base existed is covered too */
  const bases = minBasesFor(r.definition ?? {});
  if ((r.definition?.viewerFilters ?? []).length || r.definition?.drillDown) {
    const got = await db.rpc("rescript_resolve_share_variants", { p_token: token });
    const v = got.data as { filters?: { id: string; name: string }[]; results?: Record<string, Record<string, AnalysisResult>>; drill?: DrillVariants } | null;
    if (v?.results && v.filters?.length) variants = { filters: v.filters, results: Object.fromEntries(Object.entries(v.results).map(([k, rs]) => [k, protectSnapshot(rs, bases.variants).results])) };
    if (v?.drill?.results) drill = { ...v.drill, results: Object.fromEntries(Object.entries(v.drill.results).map(([k, rs]) => [k, protectSnapshot(rs, bases.variants).results])) };
  }
  /* R3 — a share with viewer rules sends each signed-in viewer only the part a rule opens to them */
  let mainResults = bases.main && r.snapshot ? protectSnapshot(r.snapshot, bases.main).results : r.snapshot;
  let scopeLabel: string | null = null;
  const rules = await viewerRulesOf(db, r.share_id);
  if (rules) {
    const pick = ruleForViewer(rules, user?.email);
    if ("denied" in pick) { if (user) await record("denied", user); return { denied: deny(pick.denied, user ? 403 : 401, { status: user ? "no_segment" : "sign_in", reportName: r.report_name }) }; }
    const got = restrictToRule({ results: mainResults ?? {}, filters: variants?.filters ?? [], filterResults: variants?.results ?? null, drill }, pick.rule);
    if ("missing" in got) return { denied: deny(got.missing, 409, { status: "segment_missing", reportName: r.report_name }) };
    mainResults = got.view.results; variants = got.view.filterResults ? { filters: got.view.filters, results: got.view.filterResults } : null; drill = got.view.drill ? { ...drill!, ...got.view.drill } : null; scopeLabel = got.view.scopeLabel;
  }
  return { results: mainResults, variants, drill, scopeLabel };
}
