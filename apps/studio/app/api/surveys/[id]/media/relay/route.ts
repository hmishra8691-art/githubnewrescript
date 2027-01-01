import { NextRequest, NextResponse } from "next/server";
import { surveyDb } from "@/lib/db";
import { isFailure, requireEditRight } from "@/lib/guard";
import { mediaDbOrResponse } from "@/lib/mediaRoute";
import { relayUpload, MediaError, stageLogger } from "@rescript/media";
import { RELAY_MAX_BYTES } from "@rescript/storage/upload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * A SMALL FILE, CARRIED TO STORAGE BY THE APPLICATION (2027-01-01).
 *
 * The browser normally PUTs straight to the store (`ticket` → store → `confirm`). That request is cross-origin
 * and only works from the origins the bucket's CORS policy lists; when it cannot be made, the uploader sends a
 * file of `RELAY_MAX_BYTES` or less here instead, and this route writes it with the server's credentials.
 *
 * The row was created by `ticket`, under the same right this route asks for, so nothing about the file is taken
 * from this request except its bytes: the body is the file, and the header names the upload it belongs to.
 * `confirm` still decides whether it is stored.
 */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const gate = await requireEditRight(req, params.id, "survey.edit");
  if (isFailure(gate)) return gate.response;

  const ctx = readContext(req.headers.get("x-upload-context"));
  const mediaId = String(ctx.mediaId ?? "").trim();
  if (!mediaId) return NextResponse.json({ error: "mediaId required" }, { status: 400 });
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > RELAY_MAX_BYTES) {
    return NextResponse.json({ error: `a file sent this way can be at most ${Math.round(RELAY_MAX_BYTES / 1024 / 1024)} MB` }, { status: 413 });
  }

  const handle = await mediaDbOrResponse(() => surveyDb(params.id));
  if ("response" in handle) return handle.response;
  const log = stageLogger(`survey:${params.id}`);

  try {
    const { data: owned } = await handle.db.from("media_objects").select("id, kind, survey_id").eq("id", mediaId).maybeSingle();
    if (!owned || owned.survey_id !== params.id) return NextResponse.json({ error: "no such upload" }, { status: 404 });
    const bytes = new Uint8Array(await req.arrayBuffer());
    const out = await relayUpload(handle.db, mediaId, bytes);
    /* `via: "relay"` is worth a line every time: it means browsers on this address cannot reach the store themselves */
    log("upload_completed", { via: "relay", mediaId, kind: owned.kind, bytes: out.bytes, origin: req.headers.get("origin") });
    return NextResponse.json({ ok: true, mediaId, etag: out.etag, bytes: out.bytes });
  } catch (e) {
    if (e instanceof MediaError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

function readContext(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try { const v = JSON.parse(decodeURIComponent(raw)); return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; }
}
