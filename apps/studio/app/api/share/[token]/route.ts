import { NextRequest, NextResponse } from "next/server";
import { buildPptx, buildXlsx, buildStoryPptx, ExportUnsupportedError } from "@rescript/analytics/export";
import { composeReport, type StoryReport } from "@rescript/analytics/story";
import { loadReportFonts } from "@rescript/reportvideo";
import { join } from "node:path";
import { DEFAULT_THEME, minBasesFor, protectSnapshot, ruleForViewer, type AnalysisResult, type DrillVariants } from "@rescript/analytics";
import { audit } from "@/lib/guard";
import { deny, noStore, permittedView, resolveShare, viewerRulesOf } from "@/lib/shareResolve";
import { assertNotReadOnly, getMeter } from "@/lib/metering";
import { tooManyDownloads, SHARE_DOWNLOAD_WINDOW_MS } from "@/lib/sharePassword";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * THE PUBLIC DOOR (§18–§21, §33–§35).
 *
 * A share token resolves — through `rescript_resolve_share`, a security-definer
 * function that returns the PUBLISHED SNAPSHOT and nothing else — to a frozen
 * report version: its definition, theme and computed results. That is all a
 * viewer can ever receive here. There is no code path from a token to
 * `responses`, to a live analysis definition, or to any write.
 *
 *   GET  /api/share/<token>                     the snapshot (401 until the password — sent in the x-share-password header, never the URL — is right)
 *   POST /api/share/<token>  { format }         PowerPoint / Excel of the same snapshot, if the share permits downloads
 *                                               (a shared STORY: PowerPoint built from the story document itself)
 *
 * `access = users` additionally requires a signed-in platform user on the
 * allow-list (matched by user id, or by the email on their profile). Every
 * view and download is recorded on the share for the owner's access history.
 */

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
  const password = req.headers.get("x-share-password");
  const res = await resolveShare(req, params.token, password);
  if ("denied" in res) return res.denied;
  const { r, record, user, db } = res;
  await record("view", user);

  /* §36, R2, R3 — the frozen answers this viewer may receive: protected by the minimum base, restricted by the link's viewer rules (lib/shareResolve) */
  const permitted = await permittedView(res, params.token);
  if ("denied" in permitted) return permitted.denied;
  const { results: mainResults, variants, drill, scopeLabel } = permitted;
  // ONLY the snapshot leaves: no analysis ids that could be used elsewhere, no dataset spec beyond its summary
  const definition = r.definition!;
  return NextResponse.json({
    report: { name: r.report_name, title: definition.title, subtitle: definition.subtitle, blocks: definition.blocks, story: (definition as { story?: unknown }).story ?? null, storyDoc: (definition as { storyDoc?: unknown }).storyDoc ?? null, viewerSegments: definition.viewerSegments ?? [], branding: definition.branding ?? {}, widgets: (definition as unknown as { widgets?: unknown[] }).widgets ?? null, crossFilter: (definition as unknown as { crossFilter?: boolean }).crossFilter ?? false, /* §41 — the scenery travels with the dashboard, or a shared one loses its banner */ hero: (definition as unknown as { hero?: unknown }).hero ?? null, bands: (definition as unknown as { bands?: unknown[] }).bands ?? null },
    theme: r.theme ?? DEFAULT_THEME,
    results: mainResults,
    /* R3 — the segment this viewer is restricted to, when the link has viewer rules */
    scope: scopeLabel,
    /* the filters this viewer may switch to, and the answer for each — no ids they could use elsewhere */
    viewerFilters: variants?.filters ?? [],
    filterResults: variants?.results ?? null,
    /* the drill-down: its label, the values and the answer for each — never the variable's other values */
    drill: drill ? { label: drill.label, values: drill.values, results: drill.results } : null,
    version: r.version, publishedAt: r.published_at, mode: "snapshot",
    /* a restricted viewer is not told the whole sample size */
    dataset: r.dataset ? { responses: scopeLabel ? undefined : (r.dataset as { responses?: number }).responses, surveyVersion: (r.dataset as { surveyVersion?: string }).surveyVersion, computedAt: (r.dataset as { computedAt?: string }).computedAt } : null,
    permission: r.permission,
  }, { headers: noStore });
}

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
  const body = (await req.json().catch(() => ({}))) as { format?: string; password?: string; settings?: Record<string, unknown> };
  const res = await resolveShare(req, params.token, body.password ?? req.headers.get("x-share-password"));
  if ("denied" in res) return res.denied;
  const { r, record, user, db } = res;
  if (r.permission !== "download") return deny("Downloads are not enabled for this shared report.", 403, { status: "no_download" });
  /* a public link must not be a free build farm (audit R-2): a ceiling per share per hour, and the owner's read-only wallet applies to a viewer's download as it does to the owner's */
  const since = new Date(Date.now() - SHARE_DOWNLOAD_WINDOW_MS).toISOString();
  const { count: recentDownloads } = await db.from("analytics_share_access").select("id", { count: "exact", head: true }).eq("share_id", r.share_id).in("event", ["download_pptx", "download_xlsx"]).gte("created_at", since);
  if (tooManyDownloads(recentDownloads ?? 0)) return deny("This report has been downloaded a lot in the last hour. Try again later.", 429, { status: "throttled" });
  const { data: owner } = await db.from("surveys").select("customer_id").eq("id", r.survey_id).maybeSingle();
  const blocked = await assertNotReadOnly(getMeter(), { customerId: (owner?.customer_id as string | null) ?? "sandbox", surveyId: r.survey_id }, "export");
  if (blocked) return deny("Downloads are paused for this report. Ask its owner.", 423, { status: "read_only" });
  const format = body.format === "xlsx" ? "xlsx" : "pptx";
  /* R2 — the download carries the same protection as the page */
  const mainBase = minBasesFor(r.definition ?? {}).main;
  let results = mainBase ? protectSnapshot(r.snapshot ?? {}, mainBase).results : r.snapshot ?? {};
  /* R3 — a restricted viewer downloads only their own segment */
  const rules = await viewerRulesOf(db, r.share_id);
  if (rules) {
    const pick = ruleForViewer(rules, user?.email);
    if ("denied" in pick) return deny(pick.denied, user ? 403 : 401, { status: user ? "no_segment" : "sign_in" });
    if (pick.rule.sees.kind !== "all") {
      const vBase = minBasesFor(r.definition ?? {}).variants;
      const got = await db.rpc("rescript_resolve_share_variants", { p_token: params.token });
      const v = got.data as { results?: Record<string, Record<string, AnalysisResult>>; drill?: DrillVariants } | null;
      const seg = pick.rule.sees.kind === "filter" ? v?.results?.[pick.rule.sees.filterId] : v?.drill?.results?.[String(pick.rule.sees.value)];
      if (!seg) return deny("The part of this report opened to you was not in the published version. Ask the person who shared it to publish again.", 409, { status: "segment_missing" });
      results = protectSnapshot(seg, vBase).results;
    }
  }
  const report = r.definition!, theme = r.theme ?? DEFAULT_THEME;
  const storyDoc = (report as { storyDoc?: StoryReport }).storyDoc ?? null;
  if (storyDoc && format === "xlsx") return NextResponse.json({ error: "A story has no workbook. Download the PowerPoint or the page instead.", status: "nothing_to_export" }, { status: 422, headers: noStore });
  // a viewer may pick what to include, never restyle or recompute
  const include = body.settings?.include && typeof body.settings.include === "object" ? (body.settings.include as Record<string, boolean>) : undefined;
  const settings = include ? { include } : undefined;
  /* a build that fails is answered in a sentence (and logged with a reference), never an unhandled 500 the viewer sees as "Download not permitted" */
  let buf: Buffer;
  try {
    if (storyDoc) {
      /* a shared story is built from the story document the version froze — not from report blocks, which a story does not have */
      const fonts = loadReportFonts(join(process.cwd(), "public", "report-fonts"));
      const composed = composeReport(storyDoc, fonts.measurer, "pptx");
      buf = await buildStoryPptx({ report: storyDoc, pages: composed.pages, version: r.version ?? undefined });
    } else buf = format === "pptx"
      ? await buildPptx({ report: { ...report, date: r.published_at?.slice(0, 10) }, results, theme, settings: settings as never, meta: { dataset: `Published snapshot v${r.version}` } })
      : await buildXlsx({ report, results, theme, settings: settings as never, meta: { "Report version": r.version, "Published at": r.published_at, Mode: "snapshot" } });
  } catch (e) {
    if (e instanceof ExportUnsupportedError) return NextResponse.json({ error: e.message, status: "nothing_to_export" }, { status: 422, headers: noStore });
    const ref = Math.random().toString(36).slice(2, 8);
    console.error(`[rescript:share] download (${format}) failed (${ref}):`, e);
    return NextResponse.json({ error: `The download could not be built. Nothing was downloaded. Try again, or ask the owner of the report; quote reference ${ref}.`, status: "build_failed" }, { status: 500, headers: noStore });
  }
  await record(format === "pptx" ? "download_pptx" : "download_xlsx", user);
  await db.from("analytics_exports").insert({ survey_id: r.survey_id, report_id: r.report_id, format, settings: settings ?? {}, report_version: r.version, bytes: buf.length, created_by: user?.userId ?? null, share_id: r.share_id });
  void audit({ req, action: "analytics.report_downloaded", userId: user?.userId ?? null, surveyId: r.survey_id, entity: "analytics", entityId: r.share_id, detail: { name: r.report_name, format, version: r.version, viewer: user?.email ?? "share link" } });
  const filename = `${(r.report_name ?? "report").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_") || "report"}_v${r.version}.${format}`;
  return new NextResponse(new Uint8Array(buf), { status: 200, headers: { ...noStore, "content-type": format === "pptx" ? "application/vnd.openxmlformats-officedocument.presentationml.presentation" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${filename}"` } });
}
