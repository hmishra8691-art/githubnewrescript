import { NextRequest, NextResponse } from "next/server";
import { applyDecisions, mapCanonical, type CanonicalSurvey, type Decision } from "@rescript/import";
import { callerFrom, canSee, notFound } from "@/lib/import/sessionAccess";
import { importSessionStore } from "@/lib/import/sessionsServer";
import { importTestCases } from "@/lib/import/importTests";
import { isFailure, requireUser } from "@/lib/guard";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * REGRESSION TESTS FROM AN IMPORT (I9). POST → the import's equivalence scenarios as test cases for the project's
 * test suite: for each rule of the source that could be driven and behaves the same here, the answers that make it
 * hold (or not) and what the source says must then happen. Every case returned has been run once and passes on the
 * imported survey.
 *
 * Built from the session's stored model and the decisions made on it, for an import that makes a NEW survey (a
 * merge's question ids depend on the survey it was merged into, which this route does not hold). Nothing is saved
 * here: the cases go to the project through `/api/surveys/{id}/tests` (`create_many`), which runs each against that
 * project's own questionnaire before storing it.
 */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const authed = await requireUser(req);
  const store = importSessionStore(isFailure(authed) ? null : authed.customerId);
  const s = await store.get(params.id).catch(() => null);
  if (isFailure(authed) && !(s && s.customerId === null)) return authed.response;
  const caller = callerFrom(authed, !!s && s.customerId === null);
  if ("response" in caller) return caller.response;
  if (!s || !canSee(s, caller)) return notFound();
  if (s.into !== "new") return NextResponse.json({ error: "Tests are generated for an import that creates a survey. For an import merged into an existing survey, write the cases in the Tests tab." }, { status: 409 });
  if (!s.canonical) return NextResponse.json({ error: "This import's reconstructed model was not kept, so its tests cannot be generated: import the file again." }, { status: 410 });
  try {
    const decided = applyDecisions(s.canonical as CanonicalSurvey, ((s.decisions as Decision[]) ?? []).filter((d) => (d as { type: string }).type !== "answer"));
    const mapped = mapCanonical(decided.canonical, { surveyId: "import_preview", scope: s.scope });
    const tests = importTestCases(decided.canonical, mapped);
    return NextResponse.json({ ok: true, ...tests }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: `The tests could not be generated: ${(e as Error).message}` }, { status: 422 });
  }
}
