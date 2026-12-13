import { NextRequest } from "next/server";
import { isFailure, requireProjectFor, requireUser } from "@/lib/guard";
import { loadQualityDefinition } from "@/lib/qualityDef";
import { qualGuardCapability } from "@/lib/qual/qualAccess";
import { loadDiary } from "@/lib/qual/diaryLoad";
import { json, refuse, storeFailure } from "@/lib/qual/qualStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * DIARIES AND MISSIONS (Q10). GET → the diary's plan, what would stop it running, every participant by day (done,
 * late, missed, open, to come), and who has an entry waiting now.
 *
 * The plan is read from the survey's current saved VERSION, which is what participants are given; where there is
 * none yet, from the draft (`planFrom` says which). Participants appear under a code and their respondent id: no
 * name, no address. Read-only: this sends nothing and changes nothing.
 */
export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const authed = await requireUser(req);
  if (isFailure(authed)) return authed.response;
  const gate = await requireProjectFor(authed, params.id, qualGuardCapability("read"));
  if (isFailure(gate)) return gate.response;
  const refused = refuse(gate, "read");
  if (refused) return refused;
  try {
    let loaded = await loadQualityDefinition(gate.db, params.id, "version");
    if ("error" in loaded) loaded = await loadQualityDefinition(gate.db, params.id, "draft");
    if ("error" in loaded) return json({ error: loaded.error }, loaded.status);
    const view = await loadDiary(gate.db, params.id, loaded.def, Date.now());
    return json({ ok: true, planFrom: loaded.source === "version" ? "version" : "draft", ...view });
  } catch (e) { return storeFailure(e); }
}
