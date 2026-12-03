import { NextRequest, NextResponse } from "next/server";
import { aiProviderName } from "@rescript/ai";
import { isFailure, requireUser } from "@/lib/guard";
import { CONTINUITY_MAX_BYTES, continuityAnswer, earlierWave, readDefinition, readFixes } from "@/lib/import/continuity";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * TRACKER CONTINUITY (I7). POST multipart:
 *   file         the earlier wave: its data file (CSV or Excel, with a codebook sheet when there is one) or its
 *                questionnaire in any format the importer reads
 *   definition   the survey being checked, as the editor holds it (JSON)
 *   apply?       a JSON list of the fixes to apply, taken from a report this route gave
 *
 * Answers the report: each earlier variable matched to the survey's, continuous / review / break with the reason,
 * the mechanical fixes, and the crosswalk. With `apply`, also the survey with those fixes made (through the engine's
 * rename and recode) and the report run again; the editor puts that definition in place, so it is an ordinary,
 * undoable edit.
 *
 * NOTHING IS READ FROM OR WRITTEN TO A DATABASE, and nothing is kept: the answer is computed from the two things
 * sent. That is why it needs a signed-in user and no project. The sandbox (no account, stand-in AI provider) may
 * call it for its own in-browser survey, as it may the import analysis.
 */
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "cache-control": "no-store" } });

export async function POST(req: NextRequest) {
  const authed = await requireUser(req);
  let form: FormData;
  try { form = await req.formData(); } catch { return isFailure(authed) ? authed.response : json({ error: "Expected a multipart form with a file." }, 400); }
  if (isFailure(authed) && !(form.get("surveyId") === "sandbox" && aiProviderName() === "fake")) return authed.response;

  const file = form.get("file");
  if (!(file instanceof Blob) || file.size === 0) return json({ error: "Attach the earlier wave as “file”." }, 400);
  if (file.size > CONTINUITY_MAX_BYTES) return json({ error: `The file is ${(file.size / 1048576).toFixed(1)} MB; the limit is ${CONTINUITY_MAX_BYTES / 1048576} MB.` }, 413);
  const def = readDefinition(form.get("definition"));
  if ("error" in def) return json({ error: def.error }, 400);
  const fixes = form.has("apply") ? readFixes(form.get("apply")) : undefined;
  if (fixes && "error" in fixes) return json({ error: fixes.error }, 400);
  try {
    const wave = await earlierWave(new Uint8Array(await file.arrayBuffer()), (file as File).name || "earlier wave");
    if ("error" in wave) return json({ error: wave.error }, 422);
    return json(continuityAnswer(wave, def, fixes));
  } catch (e) { return json({ error: `The earlier wave could not be compared: ${(e as Error).message}` }, 422); }
}
