import { NextRequest, NextResponse } from "next/server";
import { sessionForMedia } from "@/lib/aiSession";
import { surveyDb } from "@/lib/db";
import { mediaDbOrResponse } from "@/lib/mediaRoute";
import { relayUpload, MediaError, stageLogger } from "@rescript/media";
import { RELAY_MAX_BYTES } from "@rescript/storage/upload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * A RESPONDENT'S SMALL FILE, CARRIED TO STORAGE BY THE RUNTIME (2027-01-01).
 *
 * The fallback for a browser that cannot PUT to the store itself — see the Studio's route of the same name and
 * `RELAY_MAX_BYTES`. Gated exactly as `ticket`, `parts` and `confirm` are: a live session, and a media row that
 * session opened. The body is the file; the header carries the session and the upload's id.
 *
 * This is not the retired `/api/upload`: that took any file from anyone with no session. This takes only the
 * bytes of an upload a session has already been granted, no larger than was declared for it.
 */
export async function POST(req: NextRequest) {
  const ctx = readContext(req.headers.get("x-upload-context"));
  const gate = await sessionForMedia(ctx);
  if ("response" in gate) return gate.response;
  if (!gate.row) return NextResponse.json({ error: "a preview does not store files" }, { status: 403 });

  const mediaId = String(ctx.mediaId ?? "").trim();
  if (!mediaId) return NextResponse.json({ error: "mediaId required" }, { status: 400 });
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > RELAY_MAX_BYTES) {
    return NextResponse.json({ error: `a file sent this way can be at most ${Math.round(RELAY_MAX_BYTES / 1024 / 1024)} MB` }, { status: 413 });
  }

  const handle = await mediaDbOrResponse(() => surveyDb(gate.row!.surveyId));
  if ("response" in handle) return handle.response;
  const log = stageLogger(`session:${gate.row.sessionId.slice(0, 8)}`);

  try {
    const { data: owned } = await handle.db.from("media_objects").select("id, session_id, kind").eq("id", mediaId).maybeSingle();
    if (!owned || owned.session_id !== gate.row.sessionId) return NextResponse.json({ error: "no such upload" }, { status: 404 });
    const bytes = new Uint8Array(await req.arrayBuffer());
    const out = await relayUpload(handle.db, mediaId, bytes);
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
