import { NextRequest, NextResponse } from "next/server";
import { aiInterviewDeps, errorResponse } from "@/lib/aiInterview/runtimeDeps";
import { provisionalEnglish } from "@/lib/aiInterview/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST { sessionToken, text, language? } — the provisional English reading of words the respondent has just said and
 * the page is still holding: `{ status: ok | not_needed | unavailable, english? }`. Nothing is written; the reading
 * that is kept is made from the whole answer when its turn is recorded (lib/aiInterview/service.ts). Metered like
 * any model call of the interview. 409 when the study does not show respondents an English reading.
 */
export async function POST(req: NextRequest) {
  let body: { sessionToken?: unknown; text?: unknown; language?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }
  try {
    const out = await provisionalEnglish(await aiInterviewDeps({ session: body.sessionToken }), { sessionToken: String(body.sessionToken ?? ""), text: body.text, language: body.language });
    return NextResponse.json({ ok: true, ...out }, { headers: { "cache-control": "no-store" } });
  } catch (e) { return errorResponse(e); }
}
