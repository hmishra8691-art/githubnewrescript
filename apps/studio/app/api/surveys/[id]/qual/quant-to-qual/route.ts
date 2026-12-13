import { NextRequest } from "next/server";
import { draftSegmentGuide, outcomeCandidates, proposeSegments, recontactVariable, segmentMembers } from "@rescript/analytics";
import { isFailure, requireProjectFor, requireUser } from "@/lib/guard";
import { buildFor, loadDefinition } from "@/lib/analytics";
import { loadInterviewThemes } from "@/lib/codedAnswers";
import { qualGuardCapability } from "@/lib/qual/qualAccess";
import { json, refuse, storeFailure } from "@/lib/qual/qualStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * QUANT TO QUAL (Q9): from the survey's results to interviews, and back.
 *
 *   GET                                        the ratings a group can be picked by, whether the survey asked
 *                                              permission to be contacted again, and where the join back stands
 *                                              (interviewed people linked to a survey response, themes joined)
 *   POST { action: "segments", outcome?, second?, minN? }
 *                                              the groups worth interviewing, each with its numbers and how many
 *                                              of them can be invited
 *   POST { action: "members", outcome?, segmentId }
 *                                              the respondent ids of that group's invitable people (those who said
 *                                              yes to being contacted again). Ids only: no names, no addresses.
 *                                              The scheduling route sends the invitations and needs contact-detail
 *                                              access; this does not
 *   POST { action: "guide", outcome?, segmentId, minutes? }
 *                                              a draft interview guide for that group. Nothing is saved: the screen
 *                                              puts it in the editor for the researcher to change and save
 *
 * Reading the qualitative data and the responses (Data: View). Live completes only.
 */
const DATA = { environment: "LIVE", dataset: "all" } as const;

type Gate = Exclude<Awaited<ReturnType<typeof requireProjectFor>>, { response: unknown }>;
async function dataset(gate: Gate, surveyId: string) {
  const loaded = await loadDefinition(gate.db, surveyId);
  if ("error" in loaded) return { response: json({ error: loaded.error }, loaded.status) };
  return { ds: await buildFor(gate.db, surveyId, loaded, { name: "quant to qual", kind: "frequency", dataset: DATA, variables: [] } as never) };
}

export async function GET(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const authed = await requireUser(req);
  if (isFailure(authed)) return authed.response;
  const gate = await requireProjectFor(authed, params.id, qualGuardCapability("read"));
  if (isFailure(gate)) return gate.response;
  const refused = refuse(gate, "read");
  if (refused) return refused;
  try {
    const got = await dataset(gate, params.id);
    if ("response" in got) return got.response;
    const { ds } = got;
    const joined = await loadInterviewThemes(gate.db, params.id);
    const rc = recontactVariable(ds);
    return json({
      ok: true, completes: ds.cases.length,
      outcomes: outcomeCandidates(ds).slice(0, 30).map((v) => ({ name: v.name, label: v.label })),
      recontact: rc ? { name: rc.name, label: rc.label } : null,
      join: joined ? { linked: joined.linked, themes: joined.themes, variables: joined.variables.map((v) => ({ name: v.name, label: v.label })), unlinkedSources: joined.unlinkedSources.length, unknownCodes: joined.unknownCodes } : { linked: 0, themes: 0, variables: [], unlinkedSources: 0, unknownCodes: [] },
    });
  } catch (e) { return storeFailure(e); }
}

export async function POST(req: NextRequest, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const authed = await requireUser(req);
  if (isFailure(authed)) return authed.response;
  const gate = await requireProjectFor(authed, params.id, qualGuardCapability("read"));
  if (isFailure(gate)) return gate.response;
  const refused = refuse(gate, "read");
  if (refused) return refused;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json({ error: "Send a JSON body with an action." }, 400);
  try {
    const got = await dataset(gate, params.id);
    if ("response" in got) return got.response;
    const { ds } = got;
    const name = (v: unknown) => (typeof v === "string" && ds.byName.has(v) ? v : undefined);
    const proposal = proposeSegments(ds, { outcome: name(body.outcome), second: name(body.second), minN: typeof body.minN === "number" ? Math.max(3, Math.min(200, Math.round(body.minN))) : undefined });
    if (body.action === "segments") {
      return json({ ok: true, outcome: proposal.outcome, notes: proposal.notes, segments: proposal.segments.map((s) => { const m = segmentMembers(ds, s); return { ...s, invitable: m.invitable.length, consent: m.consent, members: m.sentence }; }) });
    }
    const seg = proposal.segments.find((s) => s.id === body.segmentId);
    if (!seg) return json({ error: "That group is not one of the groups proposed for this rating. Load the groups again." }, 404);
    if (body.action === "members") {
      const m = segmentMembers(ds, seg);
      const respondentIds: string[] = [];
      let without = 0;
      for (let i = 0; i < m.invitable.length; i += 300) {
        const { data, error } = await gate.db.from("responses").select("id, respondent_id").eq("survey_id", params.id).in("id", m.invitable.slice(i, i + 300));
        if (error) throw new Error(error.message);
        for (const r of (data ?? []) as { id: string; respondent_id: string | null }[]) { if (r.respondent_id) respondentIds.push(r.respondent_id); else without++; }
      }
      const unique = [...new Set(respondentIds)];
      return json({ ok: true, segment: { id: seg.id, label: seg.label, n: seg.n }, sentence: m.sentence, respondentIds: unique, note: without ? `${without} of them answered through an open link, so there is no list entry to send an invitation to.` : undefined });
    }
    if (body.action === "guide") {
      const related = ds.variables.filter((v) => !v.hidden && !v.derived && v.role === "scale" && v.name !== proposal.outcome?.name && !v.nps).map((v) => v.itemLabel ?? v.label).slice(0, 4);
      const guide = draftSegmentGuide(seg, { outcomeLabel: proposal.outcome?.label ?? "the topic", related, minutes: typeof body.minutes === "number" ? body.minutes : 30 });
      return json({ ok: true, guide, note: "A draft from the survey's results. Nothing was saved: review it, change the wording, then save the survey." });
    }
    return json({ error: "action is segments, members or guide" }, 400);
  } catch (e) { return storeFailure(e); }
}
