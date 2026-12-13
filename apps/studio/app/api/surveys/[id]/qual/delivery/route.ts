import { NextRequest } from "next/server";
import { deliverySignals } from "@rescript/analytics";
import { isFailure, requireProjectFor, requireUser } from "@/lib/guard";
import { qualGuardCapability } from "@/lib/qual/qualAccess";
import { hasPii, json, refuse, storeFailure, UUID } from "@/lib/qual/qualStore";
import { redactWorkspace } from "@/lib/qual/qualWorkspace";
import { synthesisContext } from "@/lib/qual/synthesisContext";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * DELIVERY SIGNALS (Q12). GET ?transcript=<id> → pace, silences and filler words of each participant turn, each
 * compared with that participant's own other turns (`deliverySignals`). Measurements only: no emotion, no
 * truthfulness.
 *
 * A member with contact-detail access has the word timings in the workspace and the screen measures there. A
 * member without it reads redacted text with the timings removed, so the measuring is done here, on the stored
 * transcript, and only NUMBERS leave: no text, and speakers under the labels that member already sees.
 */
export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const authed = await requireUser(req);
  if (isFailure(authed)) return authed.response;
  const gate = await requireProjectFor(authed, params.id, qualGuardCapability("read"));
  if (isFailure(gate)) return gate.response;
  const refused = refuse(gate, "read");
  if (refused) return refused;
  const id = new URL(req.url).searchParams.get("transcript") ?? "";
  if (!UUID.test(id)) return json({ error: "Which transcript? Pass transcript." }, 400);
  try {
    const ctx = await synthesisContext(gate.db, params.id);
    const t = ctx.full.transcripts.find((x) => x.id === id);
    if (!t) return json({ error: "No such transcript." }, 404);
    if (t.source === "open_ends") return json({ error: "Open-ended answers were typed, not spoken: there is nothing to measure." }, 422);
    const report = deliverySignals(t.segments, { language: t.language });
    /* the speaker labels this member sees elsewhere (a name on the redaction list becomes "Participant N") */
    const shown = hasPii(gate) ? t : redactWorkspace(ctx.full, ctx.names).transcripts.find((x) => x.id === id)!;
    const label = new Map(shown.segments.map((s) => [s.id, s.speaker ?? "Speaker"]));
    const rename = new Map(t.segments.map((s) => [s.speaker ?? "Speaker", label.get(s.id) ?? "Speaker"]));
    return json({
      ok: true,
      report: {
        ...report,
        turns: report.turns.map((x) => ({ ...x, speaker: label.get(x.segmentId) ?? "Speaker" })),
        speakers: report.speakers.map((x) => ({ ...x, speaker: rename.get(x.speaker) ?? "Speaker" })),
        observations: report.observations.map((x) => ({ ...x, speaker: label.get(x.segmentId) ?? "Speaker" })),
        caveats: report.caveats.map((c) => { let out = c; for (const [from, to] of rename) if (from !== to) out = out.split(from).join(to); return out; }),
      },
    });
  } catch (e) { return storeFailure(e); }
}
