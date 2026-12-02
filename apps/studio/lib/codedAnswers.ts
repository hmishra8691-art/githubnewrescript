import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SurveyDefinition } from "@rescript/schema";
import { codedVariables, mergeCodedVariables, participantLinks, themesToCases, type CodedSegment, type CodedVariables, type InterviewLink, type QualCodebook, type QualExcerpt, type QualSegment } from "@rescript/analytics";
import { segmentsOf, sessionView, type SessionRow, type TranscriptRow } from "@/lib/qual/qualWorkspace";

/**
 * Q7 — CODED ANSWERS ON THE DATASET: the qualitative workspace's coding of open-ended answers (typed, voice and
 * recorded-video transcripts added as an "open-ended answers" source) read into variables for tables
 * (packages/analytics codedVariables.ts). The stamp is what the dataset cache keys on, so a new code or a new coded
 * source changes the columns on the next read. A database without the qualitative tables (migration 0065) simply
 * has no coded columns.
 */
export interface CodingStamp { version: number; sources: string[]; /** Q9: the interview participants linked to a survey response */ links?: string }

/**
 * Q9 — INTERVIEWS JOINED TO THE SURVEY CASES. A session participant can carry the respondent code of their survey
 * response (`caseCode`). For those people, the themes coded in their interview become 0/1 columns on their case
 * (`themesToCases`). A speaker is matched to a participant by label; a transcript whose session has one linked
 * participant is theirs whole. Nothing is guessed: a participant with no code is not joined.
 */
async function sessionLinks(db: SupabaseClient, surveyId: string): Promise<{ sessions: ReturnType<typeof sessionView>[]; key: string }> {
  const { data, error } = await db.from("qual_sessions").select("id, kind, title, scheduled_at, moderator, participants, consent, notes, observations, status, recording_media_id").eq("survey_id", surveyId).limit(500);
  if (error) return { sessions: [], key: "" };
  const sessions = ((data ?? []) as SessionRow[]).map(sessionView).filter((s) => s.participants.some((p) => p.caseCode));
  return { sessions, key: sessions.map((s) => `${s.id}:${s.participants.map((p) => `${p.label}=${p.caseCode ?? ""}`).join(",")}`).sort().join("|") };
}

export async function loadInterviewThemes(db: SupabaseClient, surveyId: string): Promise<(CodedVariables & { linked: number; themes: number; unlinkedSources: string[]; unknownCodes: string[] }) | null> {
  try {
    const { sessions } = await sessionLinks(db, surveyId);
    if (!sessions.length) return null;
    const [c, t] = await Promise.all([
      db.from("qual_codings").select("codebook, excerpts").eq("survey_id", surveyId).maybeSingle(),
      db.from("qual_transcripts").select("*").eq("survey_id", surveyId).in("session_id", sessions.map((s) => s.id)).limit(500),
    ]);
    if (c.error || t.error || !c.data) return null;
    const codes = [...new Set(sessions.flatMap((s) => s.participants.map((p) => p.caseCode).filter((x): x is string => !!x)))];
    const idOf = new Map<string, string>();
    for (let i = 0; i < codes.length; i += 200) {
      const { data } = await db.from("responses").select("id, respondent_code").eq("survey_id", surveyId).in("respondent_code", codes.slice(i, i + 200));
      for (const r of (data ?? []) as { id: string; respondent_code: string }[]) idOf.set(r.respondent_code, r.id);
    }
    const links: InterviewLink[] = [];
    const segments: QualSegment[] = [];
    for (const row of (t.data ?? []) as TranscriptRow[]) {
      const session = sessions.find((s) => s.id === row.session_id);
      if (!session || row.source === "open_ends") continue;
      const segs = segmentsOf(row, session.participants);
      segments.push(...segs);
      links.push(...participantLinks(row.id, session.participants, [...new Set(segs.filter((x) => x.role !== "moderator").map((x) => x.speaker ?? ""))], (code) => idOf.get(code)));
    }
    const coding = c.data as { codebook: QualCodebook; excerpts: QualExcerpt[] };
    const joined = themesToCases({ codebook: coding.codebook ?? { version: 0, method: "inductive", codes: [], themes: [], relationships: [] }, excerpts: Array.isArray(coding.excerpts) ? coding.excerpts : [] }, segments, links);
    return { ...joined, unknownCodes: codes.filter((x) => !idOf.has(x)) };
  } catch { return null; }
}

export async function codingStamp(db: SupabaseClient, surveyId: string): Promise<CodingStamp | null> {
  try {
    const [c, t] = await Promise.all([
      db.from("qual_codings").select("version").eq("survey_id", surveyId).maybeSingle(),
      db.from("qual_transcripts").select("id").eq("survey_id", surveyId).eq("source", "open_ends"),
    ]);
    const links = (await sessionLinks(db, surveyId)).key;
    if (c.error || t.error || !c.data || (!(t.data ?? []).length && !links)) return null;
    return { version: Number((c.data as { version: number }).version) || 0, sources: ((t.data ?? []) as { id: string }[]).map((r) => r.id).sort(), ...(links ? { links } : {}) };
  } catch { return null; }
}

export async function loadCodedVariables(db: SupabaseClient, surveyId: string, def: SurveyDefinition): Promise<CodedVariables | null> {
  try {
    const [c, t] = await Promise.all([
      db.from("qual_codings").select("codebook, excerpts").eq("survey_id", surveyId).maybeSingle(),
      db.from("qual_transcripts").select("id, segments").eq("survey_id", surveyId).eq("source", "open_ends").limit(50),
    ]);
    if (c.error || t.error || !c.data) return null;
    const segments: CodedSegment[] = [];
    for (const row of (t.data ?? []) as { id: string; segments: unknown }[]) {
      for (const s of Array.isArray(row.segments) ? (row.segments as { id?: string; responseId?: string; questionId?: string }[]) : []) {
        if (s && s.id && s.responseId && s.questionId) segments.push({ segmentId: String(s.id), responseId: String(s.responseId), questionId: String(s.questionId) });
      }
    }
    const coding = c.data as { codebook: QualCodebook; excerpts: QualExcerpt[] };
    return mergeCodedVariables(codedVariables(def, { codebook: coding.codebook ?? { version: 0, method: "inductive", codes: [], themes: [], relationships: [] }, excerpts: Array.isArray(coding.excerpts) ? coding.excerpts : [] }, segments), await loadInterviewThemes(db, surveyId));
  } catch { return null; }
}
