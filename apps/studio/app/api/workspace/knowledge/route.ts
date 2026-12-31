import { NextRequest, NextResponse } from "next/server";
import { votesFromLessons } from "@rescript/import";
import { audit, isFailure, requireUser } from "@/lib/guard";
import { importLessonStore, patternVoterKey, platformPatternStore } from "@/lib/import/lessonsServer";
import { setSharing } from "@/lib/import/platformPatterns";
import { workspaceAdminScope } from "@/lib/workspaceAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * A WORKSPACE'S PART IN SHARED IMPORT PATTERNS (audit roadmap phase 6; migration 0135).
 *
 *   GET   whether this workspace shares, how many of its settled choices would be counted, and exactly what a
 *         vote contains — so an administrator can see what leaves the workspace before switching it on
 *   POST  { share: boolean }  — on casts what the workspace has already settled; off withdraws every vote
 *
 * A workspace administrator only. What is shared is a kind of import question, a platform, and the choice: no
 * question text, no answers, no file, and not the workspace's id (votes are cast under a keyed hash of it).
 */
const headers = { "cache-control": "no-store" };

export async function GET(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const scope = await workspaceAdminScope(user, new URL(req.url).searchParams.get("workspace"));
  if (!scope.ok) return NextResponse.json({ error: "Only a workspace administrator can see this." }, { status: 403, headers });
  const lessons = (await importLessonStore(scope.workspaceId).list(scope.workspaceId)).lessons;
  const votes = votesFromLessons(lessons);
  return NextResponse.json({
    sharing: await platformPatternStore().sharing(scope.workspaceId),
    lessons: lessons.length, wouldShare: votes.length, whatIsShared: votes,
    canShare: !!patternVoterKey(),
  }, { headers });
}

export async function POST(req: NextRequest) {
  const user = await requireUser(req);
  if (isFailure(user)) return user.response;
  const body = (await req.json().catch(() => null)) as { share?: unknown; workspace?: unknown } | null;
  if (typeof body?.share !== "boolean") return NextResponse.json({ error: "Say { share: true } or { share: false }." }, { status: 400, headers });
  const scope = await workspaceAdminScope(user, typeof body.workspace === "string" ? body.workspace : null);
  if (!scope.ok) return NextResponse.json({ error: "Only a workspace administrator can change this." }, { status: 403, headers });
  const key = patternVoterKey();
  if (body.share && !key) return NextResponse.json({ error: "This server has no key to cast votes with, so nothing can be shared from it." }, { status: 503, headers });
  try {
    const lessons = (await importLessonStore(scope.workspaceId).list(scope.workspaceId)).lessons;
    const r = await setSharing(platformPatternStore(), scope.workspaceId, body.share, lessons, key);
    await audit({ req, action: "workspace.pattern_sharing", userId: user.userId, sessionId: user.sessionId, customerId: scope.workspaceId, entity: "workspace", entityId: scope.workspaceId, detail: { sharing: r.sharing, votes: r.votes, withdrawn: r.withdrawn } });
    return NextResponse.json({ ok: true, ...r }, { headers });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500, headers });
  }
}
