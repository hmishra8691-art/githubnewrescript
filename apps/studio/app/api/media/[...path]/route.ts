import { NextRequest, NextResponse } from "next/server";
import { keyDb } from "@/lib/db";
import { isFailure, requireProject, requireUser } from "@/lib/guard";
import { mediaDbOrResponse } from "@/lib/mediaRoute";
import { freshUrl, MediaError, PLAYBACK_URL_SECONDS } from "@rescript/media";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * THE STABLE URL FOR A STORED OBJECT.
 *
 * `/api/media/<id>` is what a survey definition or an answer keeps for a
 * recording held in Cloudflare R2 — a signed URL there lives fifteen minutes
 * and cannot be baked into a document that lives for years. This route is
 * where the fifteen minutes start: it checks who is asking, mints a signed
 * URL from whichever store holds the object, and REDIRECTS. No bytes pass
 * through here; the browser's `<video>` follows the 302 to storage.
 *
 * ## Who may ask
 *
 * Anybody with `project.read` on the survey the object belongs to — the
 * same gate the survey itself is behind. A respondent's recording is the
 * most sensitive thing a project holds, and reading it is exactly what
 * reading the project's responses means.
 *
 * `?download=1` asks for a `Content-Disposition: attachment` URL, named for
 * the original file.
 */
export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ path: string[] }> }) {
  const params = await paramsPromise;
  /* `/api/media/<id>` or `/api/media/<id>/<file name>` — the name is for the browser, the id is what is looked up */
  const id = params.path?.[0] ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id) || (params.path?.length ?? 0) > 2) {
    return NextResponse.json({ error: "no such recording" }, { status: 404 });
  }
  /* the recording's client database, found by its id (tenancy) */
  const handle = await mediaDbOrResponse(() => keyDb("media", id));
  if ("response" in handle) return handle.response;

  /* the row first, for the survey to gate on — but nothing is minted yet */
  const { data: row } = await handle.db.from("media_objects")
    .select("id, survey_id, status, kind, shared, customer_id").eq("id", id).maybeSingle();
  if (!row) return NextResponse.json({ error: "no such recording" }, { status: 404 });

  /*
   * A SHARED library asset is readable by anyone in the customer, not only
   * by members of the survey it happened to be uploaded to — that is what
   * "shared" means, and a logo chosen from the library in survey B must load
   * for survey B's editors. Everything else gates on the owning survey as
   * before.
   */
  if (row.kind === "survey_asset" && row.shared) {
    const user = await requireUser(req);
    if (isFailure(user)) return user.response;
    if (!user.isPlatformAdmin && user.customerId !== row.customer_id) return NextResponse.json({ error: "no such recording" }, { status: 404 });
  } else {
    const gate = await requireProject(req, row.survey_id as string, "project.read");
    if (isFailure(gate)) return gate.response;
  }

  try {
    const download = req.nextUrl.searchParams.get("download") === "1";
    const { url } = await freshUrl(handle.db, id, { download, seconds: PLAYBACK_URL_SECONDS });
    return NextResponse.redirect(url, {
      status: 302,
      headers: {
        /* the redirect may be reused by this browser for a few minutes; the URL behind it is what expires */
        "cache-control": "private, max-age=300",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  } catch (e) {
    const status = e instanceof MediaError ? e.status : 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
