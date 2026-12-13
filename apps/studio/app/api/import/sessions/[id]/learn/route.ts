import { NextRequest, NextResponse } from "next/server";
import { SurveyDefinition } from "@rescript/schema";
import { callerFrom, canSee, notFound } from "@/lib/import/sessionAccess";
import { importSessionStore } from "@/lib/import/sessionsServer";
import { importLessonStore } from "@/lib/import/lessonsServer";
import { learnFromEdits } from "@/lib/import/lessons";
import { isFailure, requireProjectFor, requireUser } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * LEARN FROM THE CORRECTIONS MADE SINCE AN IMPORT (I11). POST { definition } — the survey as the editor holds it.
 *
 * For an applied import that created a project: the project's FIRST version (the survey exactly as the import made
 * it) is set beside the survey as it is now, and each question whose type was changed is added to the workspace's
 * tallies, keyed by the platform and the source's own question type. The questions left as they were are counted
 * too, so one correction does not become a rule. Once per import.
 *
 * The caller must be able to read the project. What is kept is the pattern and the counts, never the questions.
 */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const authed = await requireUser(req);
  if (isFailure(authed)) return authed.response;
  const store = importSessionStore(authed.customerId);
  const s = await store.get(params.id).catch(() => null);
  const caller = callerFrom(authed, false);
  if ("response" in caller) return caller.response;
  if (!s || s.customerId === null || !canSee(s, caller)) return notFound();
  if (!s.surveyId) return NextResponse.json({ error: "This import has no project to compare with." }, { status: 409 });
  const gate = await requireProjectFor(authed, s.surveyId, "project.read");
  if (isFailure(gate)) return gate.response;
  if (s.reportDigest.editsLearnedAt) return NextResponse.json({ ok: true, already: true, learnedAt: s.reportDigest.editsLearnedAt, changes: [], learned: 0 });
  let body: { definition?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "bad json" }, { status: 400 }); }
  const current = SurveyDefinition.safeParse(body.definition);
  if (!current.success) return NextResponse.json({ error: "Send the survey as it is now as “definition”." }, { status: 400 });
  /* the survey exactly as the import created it */
  const { data: first } = await gate.db.from("survey_versions").select("definition").eq("survey_id", s.surveyId).order("created_at", { ascending: true }).limit(1).maybeSingle();
  const imported = first ? SurveyDefinition.safeParse(first.definition) : null;
  if (!imported?.success) return NextResponse.json({ error: "The project's first version could not be read, so its corrections cannot be worked out." }, { status: 410 });
  const r = await learnFromEdits(importLessonStore(s.customerId), s, imported.data, current.data, authed.userId);
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
  if (r.available && r.learned > 0) await store.update(s.id, { reportDigest: { ...s.reportDigest, editsLearnedAt: new Date().toISOString() } });
  return NextResponse.json({ ok: true, already: false, ...r }, { headers: { "cache-control": "no-store" } });
}
