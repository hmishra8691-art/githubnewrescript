import { NextRequest, NextResponse } from "next/server";
import { PORTFOLIO_RATES } from "@rescript/import";
import { isFailure, requireUser } from "@/lib/guard";
import { PORTFOLIO_LIMITS, assessUploads, portfolioPlan, readEntries } from "@/lib/import/portfolio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * PORTFOLIO MIGRATION (I8): a folder of surveys assessed before any of them is imported.
 *
 *   POST multipart { file × up to 6 }   each file read and mapped with the importer: what it is, how much is in it,
 *                                       how it would come across (ready / review / rebuild / unreadable) and the
 *                                       minutes of checking at the stated rates. Answers { entries }.
 *   POST json { entries }               the entries planned together: duplicates, families of versions or waves,
 *                                       questions that recur, the hours and an order. Answers { plan, rates }.
 *
 * NOTHING IS CREATED, STORED OR CHARGED HERE, and no database is read: it is the free look before importing, like
 * the estimate a single import shows. Projects are then made through the ordinary import, one file at a time, so
 * each is charged and recorded as a single import is. Signed-in users only.
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });

export async function POST(req: NextRequest) {
  const authed = await requireUser(req);
  if (isFailure(authed)) return authed.response;
  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    const body = await req.json().catch(() => null) as { entries?: unknown } | null;
    const entries = readEntries(body?.entries);
    if ("error" in entries) return json({ error: entries.error }, 400);
    return json({ ok: true, plan: portfolioPlan(entries), rates: PORTFOLIO_RATES });
  }
  let form: FormData;
  try { form = await req.formData(); } catch { return json({ error: "Expected a multipart form with files, or JSON with entries." }, 400); }
  const files = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return json({ error: "Attach at least one file as “file”." }, 400);
  if (files.length > PORTFOLIO_LIMITS.filesPerRequest) return json({ error: `Send at most ${PORTFOLIO_LIMITS.filesPerRequest} files per request.` }, 413);
  const big = files.find((f) => f.size > PORTFOLIO_LIMITS.bytesPerFile);
  if (big) return json({ error: `${big.name} is ${(big.size / 1048576).toFixed(1)} MB; the limit is ${PORTFOLIO_LIMITS.bytesPerFile / 1048576} MB a file.` }, 413);
  if (files.reduce((n, f) => n + f.size, 0) > PORTFOLIO_LIMITS.bytesPerRequest) return json({ error: "These files are too large to read in one request: send fewer at a time." }, 413);
  const entries = await assessUploads(await Promise.all(files.map(async (f) => ({ name: f.name.slice(0, 300), bytes: new Uint8Array(await f.arrayBuffer()) }))));
  return json({ ok: true, entries });
}
