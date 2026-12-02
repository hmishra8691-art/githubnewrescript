import "server-only";
import { can } from "@rescript/access";
import { redactText } from "@rescript/analytics";
import { summaryCutFitted, type ClipOffer, type SummaryCut } from "@rescript/analytics/story";
import type { ProjectContext } from "@/lib/guard";
import type { Db } from "@/lib/db";
import { qualRefusal } from "@/lib/qual/qualAccess";
import { synthesisContext } from "@/lib/qual/synthesisContext";
import { listReels } from "@/lib/qual/synthesisStore";
import { insertSummary, type StoryDeps, type StoryRow } from "@/lib/storyEngine";

/**
 * THE TWO-MINUTE SUMMARY OF A STORY (R12), server side.
 *
 *   reelOffers      a highlight reel's quotes as offers for the summary, each with the participant's recorded
 *                   consent and whether the quote is timed in a recording. Needs the qualitative data (Data: View);
 *                   quotes are redacted with the project's settings unless the member has contact-detail access.
 *   planSummary     the cut, held to its length on screen with the report fonts (`summaryCutFitted`)
 *   createSummary   the cut saved as a NEW story report, so it is edited, checked, narrated and rendered like any
 *                   other and the full story is left as it was
 */
export type SummaryInput = { seconds?: number; reelId?: string | null; withoutConsent?: "card" | "skip" };
export type SummaryFail = { ok: false; status: number; error: string };

export async function reelOffers(db: Db, gate: ProjectContext, surveyId: string, reelId: string): Promise<{ ok: true; offers: ClipOffer[]; reel: string } | SummaryFail> {
  const refused = qualRefusal(gate.grant, "read");
  if (refused) return { ok: false, status: 403, error: `Adding quotes needs the qualitative data: ${refused.error}` };
  const [ctx, reels] = await Promise.all([synthesisContext(db, surveyId), listReels(db, surveyId)]);
  const reel = reels.find((r) => r.id === reelId);
  if (!reel) return { ok: false, status: 404, error: "No such highlight reel." };
  const pii = can(gate.grant, "responses.read_pii");
  const red = (t: string) => (pii ? t : redactText(t, { names: ctx.names }).text);
  const sessionOf = (sourceId: string) => { const t = ctx.full.transcripts.find((x) => x.id === sourceId); return { t, s: ctx.full.sessions.find((x) => x.id === t?.sessionId) }; };
  const offers: ClipOffer[] = reel.items.map((it) => {
    const { t, s } = sessionOf(it.snapshot.sourceId);
    const consent = (s?.consent ?? null) as { recording?: boolean } | null;
    return {
      excerptId: it.excerptId, quote: red(it.snapshot.quote),
      /* the speaker is only ever a key for "Participant N"; a name is never passed on */
      speaker: `${it.snapshot.sourceId}:${it.snapshot.speaker ?? ""}`,
      consent, hasMedia: !!(t?.mediaId ?? s?.recordingMediaId), timed: typeof it.snapshot.start === "number" && typeof it.snapshot.end === "number" && it.snapshot.end > it.snapshot.start,
    };
  });
  return { ok: true, offers, reel: reel.name };
}

export async function planSummary(db: Db, gate: ProjectContext, row: StoryRow, input: SummaryInput, deps: StoryDeps): Promise<{ ok: true; cut: SummaryCut & { videoSeconds: number; fitted: boolean }; reel: string | null } | SummaryFail> {
  let offers: ClipOffer[] = [], reel: string | null = null;
  if (input.reelId) { const r = await reelOffers(db, gate, row.survey_id, input.reelId); if (!r.ok) return r; offers = r.offers; reel = r.reel; }
  /* speakers stay "Participant N": showSpeakers is never set from here */
  const cut = summaryCutFitted(row.definition, deps.fonts().measurer, { seconds: input.seconds ?? 120, clips: offers, withoutConsent: input.withoutConsent ?? "card" });
  return { ok: true, cut, reel };
}

/** what the screen shows before anything is created: no story document, no quote the cut left out */
export const summaryView = (cut: SummaryCut & { videoSeconds: number; fitted: boolean }, reel: string | null) => ({
  target: cut.target, seconds: cut.seconds, videoSeconds: cut.videoSeconds, fitted: cut.fitted, reel,
  scenes: cut.scenes, dropped: cut.dropped,
  clips: cut.clips.map((c) => ({ mode: c.mode, shownAs: c.shownAs, seconds: c.seconds, speaker: c.speaker, reason: c.reason })),
  notes: cut.notes,
});

export async function createSummary(db: Db, gate: ProjectContext, row: StoryRow, input: SummaryInput, deps: StoryDeps): Promise<{ ok: true; id: string; view: ReturnType<typeof summaryView> } | SummaryFail> {
  const planned = await planSummary(db, gate, row, input, deps);
  if (!planned.ok) return planned;
  const saved = await insertSummary(db, row, planned.cut, { userId: gate.user.userId, reel: planned.reel });
  if (!saved.ok) return { ok: false, status: saved.status, error: saved.error };
  return { ok: true, id: saved.id, view: summaryView(planned.cut, planned.reel) };
}
