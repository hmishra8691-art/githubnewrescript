import { NextRequest, NextResponse } from "next/server";
import { askSnapshot, blockTitles } from "@rescript/analytics";
import { deny, noStore, permittedView, resolveShare } from "@/lib/shareResolve";

export const dynamic = "force-dynamic";

/**
 * ASK THE DASHBOARD (R8). POST /api/share/<token>/ask { question } → the analysis in the published snapshot that
 * answers it: a sentence, the table, the chart data, the base and the test.
 *
 * It passes through the same gate as the report itself (`resolveShare`: expiry, revocation, allow-list, password)
 * and answers only from what this viewer may already see (`permittedView`: minimum base, viewer rules). Nothing is
 * computed and nothing is read but the snapshot, so a question is no way to a number the page would not show. No
 * model is called and nothing is stored.
 */
export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ token: string }> }) {
  const params = await paramsPromise;
  const body = (await req.json().catch(() => ({}))) as { question?: unknown };
  const res = await resolveShare(req, params.token, req.headers.get("x-share-password"));
  if ("denied" in res) return res.denied;
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return deny("Type a question about this report.", 400, { status: "empty_question" });
  if (question.length > 400) return deny("That question is too long. Ask it in a sentence.", 400, { status: "too_long" });
  const permitted = await permittedView(res, params.token);
  if ("denied" in permitted) return permitted.denied;
  const definition = res.r.definition!;
  if ((definition as { storyDoc?: unknown }).storyDoc) return deny("A story has no tables to ask about. Open the report it was written from.", 422, { status: "story" });
  const answer = askSnapshot(question, { results: permitted.results ?? {}, filters: permitted.variants?.filters ?? [], filterResults: permitted.variants?.results ?? null, drill: permitted.drill ? { label: permitted.drill.label, values: permitted.drill.values, results: permitted.drill.results } : null }, { titles: blockTitles(definition as never) });
  /* the analysis id stays on the server, as it does on the page */
  const { resultId: _id, others, ...rest } = answer;
  void _id;
  return NextResponse.json({ ...rest, others: others.map((o) => o.title), viewerScope: permitted.scopeLabel, version: res.r.version }, { headers: noStore });
}
